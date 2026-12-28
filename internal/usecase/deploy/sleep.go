package deploy

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/data"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

// sleepEvery is how often request counters are read: idle times are known to
// about that.
const sleepEvery = time.Minute

// sleepState knows when each sleep-enabled project, or each app of one whose
// apps sleep on their own, last got a request. Memory only: after a restart
// everything counts as just active, so nothing falls asleep at once.
type sleepState struct {
	mu         sync.Mutex
	lastActive map[string]time.Time   // project or service ID ->
	requests   map[string]float64     // project or service ID -> last counter sum
	waking     map[string]time.Time   // project or service ID -> when it was woken
	projects   map[string]*sync.Mutex // project ID -> held to fall asleep or wake
}

// lock serializes falling asleep and waking for a project.
func (s *sleepState) lock(projectID string) (unlock func()) {
	s.mu.Lock()
	if s.projects == nil {
		s.projects = map[string]*sync.Mutex{}
	}
	m, ok := s.projects[projectID]
	if !ok {
		m = &sync.Mutex{}
		s.projects[projectID] = m
	}
	s.mu.Unlock()
	m.Lock()
	return m.Unlock
}

// markActive records activity now (a request, a deploy, a start) of
// projects and services.
func (c *Deployer) markActive(ids ...string) {
	c.sleep.mu.Lock()
	defer c.sleep.mu.Unlock()
	if c.sleep.lastActive == nil {
		c.sleep.lastActive = map[string]time.Time{}
	}
	for _, id := range ids {
		c.sleep.lastActive[id] = time.Now()
	}
}

// setRunning records that a deployed service runs: neither stopped nor
// asleep, and active as of now, its project too.
func (c *Deployer) setRunning(ctx context.Context, svc domain.Service) error {
	if err := c.store.SetServiceStopped(ctx, svc.ID, false); err != nil {
		return err
	}
	c.markActive(svc.ProjectID, svc.ID)
	return nil
}

// observe takes a project's or an app's request counter: any change (Traefik
// restarted counts too) is activity. It returns when it was last active.
func (s *sleepState) observe(id string, requests float64, now time.Time) time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	// Each map on its own: markActive may have made lastActive alone.
	if s.lastActive == nil {
		s.lastActive = map[string]time.Time{}
	}
	if s.requests == nil {
		s.requests = map[string]float64{}
	}
	prev, seen := s.requests[id]
	s.requests[id] = requests
	last, ok := s.lastActive[id]
	if !ok || (seen && prev != requests) {
		last = now
		s.lastActive[id] = now
	}
	return last
}

// forget drops what no longer sleeps.
func (s *sleepState) forget(keep map[string]bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id := range s.lastActive {
		if !keep[id] {
			delete(s.lastActive, id)
			delete(s.requests, id)
		}
	}
}

// sleepBlocker says why a project's services keep it from sleeping: only a
// request through Traefik wakes it, so it needs an app with a domain, and
// no traffic may go around Traefik.
func sleepBlocker(svcs []domain.Service) error {
	routed := false
	for _, s := range svcs {
		switch {
		case len(s.PublishedPorts) > 0:
			return fmt.Errorf("%w: %s has published ports: their traffic can't wake the project", ErrInvalid, s.Name)
		case s.HostNetwork:
			return fmt.Errorf("%w: %s uses the host network: its traffic can't wake the project", ErrInvalid, s.Name)
		case network.HTTPRouted(s):
			routed = true
		}
	}
	if !routed {
		return fmt.Errorf("%w: only a project with an app on a domain can sleep: a request to it wakes the project", ErrInvalid)
	}
	return nil
}

// checkSleepServer refuses sleep mode where nothing can wake the project: a
// remote server reaches the manager's pages through KIPITINY_DOMAIN.
func (c *Deployer) checkSleepServer(ctx context.Context, project domain.Project) error {
	sv, err := c.store.GetServer(ctx, project.ServerID)
	if err != nil {
		return err
	}
	if sv.Kind != domain.ServerLocal && (c.cfg.Domain == "" || network.IsLocalDomain(c.cfg.Domain)) {
		return fmt.Errorf("%w: on a remote server, sleep mode needs the manager's domain (KIPITINY_DOMAIN): requests wake the project through its pages", ErrInvalid)
	}
	return nil
}

// checkProjectSleep checks that a project may sleep with these services.
func (c *Deployer) checkProjectSleep(ctx context.Context, project domain.Project, svcs []domain.Service) error {
	if s := project.SleepAfterSeconds; s < minSleepAfterSeconds || s > maxSleepAfterSeconds {
		return fmt.Errorf("%w: sleep after must be between %d minutes and %d days", ErrInvalid, minSleepAfterSeconds/60, maxSleepAfterSeconds/86400)
	}
	blocker := sleepBlocker
	if project.SleepScope == domain.SleepApps {
		blocker = appsSleepBlocker
	}
	if err := blocker(svcs); err != nil {
		return err
	}
	return c.checkSleepServer(ctx, project)
}

// SetProjectSleep sets a project's sleep mode: after sleepAfterSeconds
// without a request to its apps, every service stops, databases too, until
// the next request; or, with the scope SleepApps, each app on a domain on its
// own. An empty scope keeps the current one. 0 turns it off; that and a
// change of scope wake what sleeps.
func (c *Deployer) SetProjectSleep(ctx context.Context, projectID string, sleepAfterSeconds int, scope string) (domain.Project, error) {
	if scope != "" && scope != domain.SleepAll && scope != domain.SleepApps {
		return domain.Project{}, fmt.Errorf("%w: sleep scope must be all or apps", ErrInvalid)
	}
	p, err := c.store.GetProject(ctx, projectID)
	if err != nil {
		return domain.Project{}, err
	}
	was := p.SleepScope
	p.SleepAfterSeconds, p.SleepScope = sleepAfterSeconds, cmp.Or(scope, was)
	svcs, err := c.store.ListServices(ctx, projectID)
	if err != nil {
		return domain.Project{}, err
	}
	if sleepAfterSeconds != 0 {
		if err := c.checkProjectSleep(ctx, p, svcs); err != nil {
			return domain.Project{}, err
		}
	}
	if err := c.store.SetProjectSleep(ctx, projectID, sleepAfterSeconds, p.SleepScope); err != nil {
		return domain.Project{}, err
	}
	c.markActive(append(serviceIDs(svcs), projectID)...) // the idle time counts from now
	if sleepAfterSeconds == 0 || p.SleepScope != was {
		if err := c.wakeProject(ctx, projectID); err != nil {
			return domain.Project{}, err
		}
	}
	p, err = c.store.GetProject(ctx, projectID)
	return MaskedProject(p), err
}

// StartSleep puts projects with sleep mode to sleep once their apps got no
// request for their idle time.
func (c *Deployer) StartSleep() error {
	return c.mgr.GoLoop(func() {
		tick := time.NewTicker(sleepEvery)
		defer tick.Stop()
		for {
			select {
			case <-c.bg.Done():
				return
			case <-tick.C:
			}
			if err := c.sleepIdle(c.bg); err != nil && c.bg.Err() == nil {
				c.log.Warn("sleep check failed", "err", err)
			}
		}
	})
}

// sleepIdle reads each server's request counters once and puts idle
// projects to sleep. A server whose counters can't be read keeps its
// projects awake.
func (c *Deployer) sleepIdle(ctx context.Context) error {
	projects, err := c.store.ListProjects(ctx)
	if err != nil {
		return err
	}
	all, err := c.store.ListAllServices(ctx)
	if err != nil {
		return err
	}
	svcs := map[string][]domain.Service{}
	for _, s := range all {
		svcs[s.ProjectID] = append(svcs[s.ProjectID], s)
	}
	byServer := map[string][]domain.Project{}
	keep := map[string]bool{}
	for _, p := range projects {
		if p.SleepAfterSeconds != 0 && p.SleepScope == domain.SleepApps {
			keep[p.ID] = true
			for _, s := range svcs[p.ID] {
				keep[s.ID] = true
			}
			byServer[p.ServerID] = append(byServer[p.ServerID], p)
			continue
		}
		if p.SleepAfterSeconds == 0 || sleepBlocker(svcs[p.ID]) != nil {
			continue
		}
		keep[p.ID] = true
		awake, asleep := false, false
		for _, s := range svcs[p.ID] {
			asleep = asleep || s.Sleeping
			awake = awake || (!s.Sleeping && !s.Stopped && s.CurrentDeploymentID != "")
		}
		if awake && !asleep {
			byServer[p.ServerID] = append(byServer[p.ServerID], p)
		}
	}
	c.sleep.forget(keep)
	var errs []error
	for serverID, here := range byServer {
		counts, err := c.routerRequests(ctx, serverID)
		if err != nil {
			errs = append(errs, fmt.Errorf("server %s: %w", serverID, err))
			continue
		}
		now := time.Now()
		for _, p := range here {
			var requests float64
			for _, s := range svcs[p.ID] {
				requests += counts[strings.ToLower(s.ID)]
				if maintained(s, p) { // its visits aren't counted: the idle time starts once it's over
					c.markActive(p.ID, s.ID)
				}
			}
			last := c.sleep.observe(p.ID, requests, now)
			if p.SleepScope == domain.SleepApps {
				if err := c.sleepIdleApps(ctx, p, svcs[p.ID], counts, now); err != nil {
					errs = append(errs, fmt.Errorf("%s: %w", p.Name, err))
				}
				continue
			}
			if now.Sub(last) < time.Duration(p.SleepAfterSeconds)*time.Second {
				continue
			}
			if err := c.putToSleep(ctx, p.ID); err != nil {
				errs = append(errs, fmt.Errorf("%s: %w", p.Name, err))
			}
		}
	}
	return errors.Join(errs...)
}

// maintained reports whether svc's visitors get the maintenance page: a
// service without a domain has none, whatever the project's mode.
func maintained(svc domain.Service, p domain.Project) bool {
	return network.HTTPRouted(svc) && svc.InMaintenance(p)
}

// putToSleep marks the project's running services sleeping, then stops
// them, apps first so none loses its database while answering (containers
// are kept, so waking is a plain start). A project with a service being
// deployed or backed up, or an app in maintenance mode, which promises that
// its replicas keep running, is left for next time.
func (c *Deployer) putToSleep(ctx context.Context, projectID string) error {
	defer c.sleep.lock(projectID)()
	if c.mgr.JobRunningIn(projectID) { // it may need the project's databases
		return nil
	}
	svcs, err := c.store.ListServices(ctx, projectID)
	if err != nil {
		return err
	}
	for _, s := range svcs {
		unlock, err := c.mgr.LockService(s.ID)
		if errors.Is(err, ErrBusy) {
			return nil
		}
		if err != nil {
			return err
		}
		defer unlock()
	}
	p, err := c.store.GetProject(ctx, projectID)
	if err != nil || p.SleepAfterSeconds == 0 || p.SleepScope != domain.SleepAll {
		return err
	}
	// Read again under the locks: a deploy may have just finished.
	if svcs, err = c.store.ListServices(ctx, projectID); err != nil || sleepBlocker(svcs) != nil {
		return err
	}
	if slices.ContainsFunc(svcs, func(s domain.Service) bool { return maintained(s, p) }) {
		return nil
	}
	// Record the desired state first: the reconciler must not undo it.
	if err := c.store.SetServicesSleeping(ctx, serviceIDs(svcs), true); err != nil {
		return err
	}
	slices.SortStableFunc(svcs, func(a, b domain.Service) int { return cmpBool(a.Kind.IsDatabase(), b.Kind.IsDatabase()) })
	for _, svc := range svcs {
		if svc.Stopped || svc.CurrentDeploymentID == "" {
			continue
		}
		if err := c.stopReplicas(ctx, svc); err != nil {
			return err
		}
	}
	c.log.Info("project asleep", "project", p.Name, "idle", time.Duration(p.SleepAfterSeconds)*time.Second)
	return nil
}

// stopReplicas stops svc's running containers, keeping them.
func (c *Deployer) stopReplicas(ctx context.Context, svc domain.Service) error {
	cts, err := c.ActiveContainers(ctx, svc)
	if err != nil {
		return err
	}
	secs := int(data.StopTimeoutFor(svc).Seconds())
	dk := c.mgr.DockerFor(svc.ServerID)
	for _, ct := range cts {
		if ct.State != domain.StateRunning {
			continue
		}
		if err := dk.StopContainer(ctx, ct.ID, &secs); err != nil {
			return fmt.Errorf("stop %s: %w", ct.Names[0], err)
		}
	}
	return nil
}

func serviceIDs(svcs []domain.Service) []string {
	ids := make([]string, len(svcs))
	for i, s := range svcs {
		ids[i] = s.ID
	}
	return ids
}

// cmpBool orders false before true.
func cmpBool(a, b bool) int {
	switch {
	case a == b:
		return 0
	case a:
		return 1
	}
	return -1
}

// coldStart is how long the starting page waits for a woken app before it
// gives up and shows the usual "unavailable" page.
const coldStart = 2 * time.Minute

// Starting reports whether svc, of project p, is asleep or was woken less than
// coldStart ago, waking its project (or it alone, when apps sleep on their
// own) in the background when it sleeps: a visitor gets the starting page.
// Maintenance mode wins: nothing wakes.
func (c *Deployer) Starting(svc domain.Service, p domain.Project) bool {
	if svc.Stopped || svc.InMaintenance(p) {
		return false
	}
	key := p.ID
	if p.SleepScope == domain.SleepApps {
		key = svc.ID
	}
	now := time.Now()
	c.sleep.mu.Lock()
	woken, ok := c.sleep.waking[key]
	if svc.Sleeping && (!ok || now.Sub(woken) >= coldStart) {
		if c.sleep.waking == nil {
			c.sleep.waking = map[string]time.Time{}
		}
		woken, ok = now, true
		c.sleep.waking[key] = now
		_ = c.mgr.GoBackground(func() {
			if err := c.WakeFor(c.bg, svc); err != nil {
				c.log.Warn("wake failed", "service", svc.Name, "err", err)
			}
		})
	}
	c.sleep.mu.Unlock()
	return ok && now.Sub(woken) < coldStart
}

// wakeProject starts a sleeping project's services again, databases first,
// then apps after those they depend on, so they find them; the reconciler takes
// it from there. Waking an awake project does nothing. It takes no service
// lock: a deploy or a backup holding one wakes the project it needs.
func (c *Deployer) wakeProject(ctx context.Context, projectID string) error {
	return c.wake(ctx, projectID, func(svcs []domain.Service) []domain.Service { return svcs })
}

// wake is wakeProject for the services pick returns.
func (c *Deployer) wake(ctx context.Context, projectID string, pick func([]domain.Service) []domain.Service) error {
	defer c.sleep.lock(projectID)()
	svcs, err := c.store.ListServices(ctx, projectID)
	if err != nil {
		return err
	}
	svcs = slices.DeleteFunc(pick(svcs), func(s domain.Service) bool { return !s.Sleeping })
	if len(svcs) == 0 {
		return nil
	}
	ids := serviceIDs(svcs)
	c.markActive(append(ids, projectID)...)
	c.sleep.markWaking(ids)
	if err := c.store.SetServicesSleeping(ctx, ids, false); err != nil {
		return err
	}
	// In dependency order, each service awaited as the others need it.
	// shortcut: one service at a time, even those that don't depend on each
	// other; start them in parallel if waking gets slow.
	await := awaited(svcs)
	for _, svc := range startOrder(svcs) {
		cts, err := c.ActiveContainers(ctx, svc)
		if err != nil {
			return err
		}
		dk := c.mgr.DockerFor(svc.ServerID)
		for _, ct := range cts {
			if ct.State == domain.StateRunning || (isJob(svc) && completed(ct)) {
				continue // a job that already did its work stays done
			}
			if err := dk.StartContainer(ctx, ct.ID); err != nil {
				c.mgr.Kick() // the reconciler recreates what can't start
				c.log.Warn("wake: start failed", "container", ct.Names[0], "err", err)
			}
		}
		if cond := await[svc.Name]; cond != "" {
			for _, ct := range cts {
				if err := c.waitCondition(ctx, dk, ct.ID, svc, cond); err != nil {
					c.log.Warn("wake: dependency not ready, starting the next services anyway", "service", svc.Name, "err", err)
				}
			}
		}
	}
	c.mgr.Kick()
	c.log.Info("woken", "project", projectID, "services", len(svcs))
	return nil
}

// WakeFor wakes svc's project when svc sleeps, so its containers run; when
// apps sleep on their own, svc and those it depends on.
func (c *Deployer) WakeFor(ctx context.Context, svc domain.Service) error {
	cur, err := c.store.GetService(ctx, svc.ID)
	if err != nil {
		return err
	}
	p, err := c.store.GetProject(ctx, cur.ProjectID)
	if err != nil {
		return err
	}
	if p.SleepScope == domain.SleepApps {
		return c.wakeApp(ctx, cur)
	}
	if !cur.Sleeping {
		return nil
	}
	return c.wakeProject(ctx, svc.ProjectID)
}
