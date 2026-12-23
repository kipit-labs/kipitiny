package deploy

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

// Projects whose apps sleep on their own (domain.SleepApps): each app a
// request can wake sleeps after the project's idle time without one, and
// everything else keeps running.

// appSleeps reports whether a request through Traefik can wake svc alone, so
// that it may sleep on its own. A job runs once: waking would run it again.
func appSleeps(svc domain.Service) bool {
	return svc.Kind == domain.ServiceKindApp && network.HTTPRouted(svc) && len(svc.PublishedPorts) == 0 && !svc.HostNetwork && !isJob(svc)
}

// appsSleepBlocker is sleepBlocker for apps that sleep on their own.
func appsSleepBlocker(svcs []domain.Service) error {
	if !slices.ContainsFunc(svcs, appSleeps) {
		return fmt.Errorf("%w: no app of the project can sleep: it needs a domain and a container port, and neither published ports nor the host network, so that a request wakes it", ErrInvalid)
	}
	return nil
}

// running reports whether svc is meant to have running containers.
func running(svc domain.Service) bool {
	return svc.CurrentDeploymentID != "" && !svc.Stopped && !svc.Sleeping
}

// dependents are the services of svcs that name svc in depends_on.
func dependents(svcs []domain.Service, svc domain.Service) []domain.Service {
	var out []domain.Service
	for _, s := range svcs {
		if slices.ContainsFunc(s.DependsOn, func(d domain.Dependency) bool { return d.Service == svc.Name }) {
			out = append(out, s)
		}
	}
	return out
}

// needed reports whether a running service depends on svc: its calls don't go
// through Traefik, so they can't wake svc.
func needed(svcs []domain.Service, svc domain.Service) bool {
	return slices.ContainsFunc(dependents(svcs, svc), func(s domain.Service) bool { return running(s) && !isJob(s) })
}

// sleepIdleApps puts to sleep the apps of p that are idle, and wakes the ones
// asleep that no longer may be (their domain is gone, a running service now
// depends on them).
func (c *Deployer) sleepIdleApps(ctx context.Context, p domain.Project, svcs []domain.Service, counts map[string]float64, now time.Time) error {
	idle := map[string]bool{}
	for _, s := range svcs {
		last := c.sleep.observe(s.ID, counts[strings.ToLower(s.ID)], now)
		idle[s.ID] = now.Sub(last) >= time.Duration(p.SleepAfterSeconds)*time.Second
	}
	// Dependents first, so that a chain of idle apps sleeps at once.
	order := startOrder(svcs)
	slices.Reverse(order)
	var errs []error
	for _, s := range order {
		var err error
		switch may := appSleeps(s) && !needed(svcs, s); {
		case s.Sleeping && !may:
			err = c.wakeApp(ctx, s)
		case running(s) && may && idle[s.ID] && !s.InMaintenance(p):
			var slept bool
			slept, err = c.putAppToSleep(ctx, p.ID, s.ID)
			i := slices.IndexFunc(svcs, func(o domain.Service) bool { return o.ID == s.ID })
			svcs[i].Sleeping = slept
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", s.Name, err))
		}
	}
	return errors.Join(errs...)
}

// putAppToSleep is putToSleep for one app: it's left for next time while it, a
// service depending on it or a job of the project is busy, and while it's in
// maintenance mode, which promises that its replicas keep running.
func (c *Deployer) putAppToSleep(ctx context.Context, projectID, id string) (bool, error) {
	defer c.sleep.lock(projectID)()
	if c.mgr.JobRunningIn(projectID) {
		return false, nil
	}
	svcs, err := c.store.ListServices(ctx, projectID)
	if err != nil {
		return false, err
	}
	find := func() (domain.Service, bool) {
		i := slices.IndexFunc(svcs, func(s domain.Service) bool { return s.ID == id })
		if i < 0 {
			return domain.Service{}, false
		}
		return svcs[i], true
	}
	svc, ok := find()
	if !ok {
		return false, nil
	}
	for _, s := range append(dependents(svcs, svc), svc) {
		unlock, err := c.mgr.LockService(s.ID)
		if errors.Is(err, ErrBusy) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		defer unlock()
	}
	// Read again under the locks: a deploy may have just finished.
	p, err := c.store.GetProject(ctx, projectID)
	if err != nil {
		return false, err
	}
	if svcs, err = c.store.ListServices(ctx, projectID); err != nil {
		return false, err
	}
	svc, ok = find()
	if !ok || p.SleepAfterSeconds == 0 || p.SleepScope != domain.SleepApps ||
		!running(svc) || !appSleeps(svc) || needed(svcs, svc) || svc.InMaintenance(p) {
		return false, nil
	}
	// Record the desired state first: the reconciler must not undo it.
	if err := c.store.SetServicesSleeping(ctx, []string{svc.ID}, true); err != nil {
		return false, err
	}
	if err := c.stopReplicas(ctx, svc); err != nil {
		return true, err
	}
	c.log.Info("app asleep", "project", p.Name, "service", svc.Name, "idle", time.Duration(p.SleepAfterSeconds)*time.Second)
	return true, nil
}

// wakeApp wakes svc and the services it depends on, directly or not, and
// nothing else.
//
// shortcut: the project's lock is held while a dependency gets ready, so
// another app of the project visited meanwhile starts after it; lock per app
// if that gets slow.
func (c *Deployer) wakeApp(ctx context.Context, svc domain.Service) error {
	pick := func(svcs []domain.Service) []domain.Service { return withDependencies(svcs, svc) }
	svcs, err := c.store.ListServices(ctx, svc.ProjectID)
	if err != nil {
		return err
	}
	// Don't wait for another app of the project to wake when there's nothing
	// to do.
	if !slices.ContainsFunc(pick(svcs), func(s domain.Service) bool { return s.Sleeping }) {
		return nil
	}
	return c.wake(ctx, svc.ProjectID, pick)
}

// withDependencies returns svc and those of svcs it depends on, directly or
// not.
func withDependencies(svcs []domain.Service, svc domain.Service) []domain.Service {
	names := []string{svc.Name}
	for i := 0; i < len(names); i++ {
		for _, s := range svcs {
			if s.Name != names[i] {
				continue
			}
			for _, d := range s.DependsOn {
				if !slices.Contains(names, d.Service) {
					names = append(names, d.Service)
				}
			}
		}
	}
	var out []domain.Service
	for _, s := range svcs {
		if slices.Contains(names, s.Name) {
			out = append(out, s)
		}
	}
	return out
}

// markWaking records services woken now, whose visitors get the starting page.
func (s *sleepState) markWaking(ids []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.waking == nil {
		s.waking = map[string]time.Time{}
	}
	for _, id := range ids {
		s.waking[id] = time.Now()
	}
}
