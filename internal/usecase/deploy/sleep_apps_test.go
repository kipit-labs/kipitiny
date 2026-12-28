package deploy

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

// sleepDaemon is a Docker daemon with one container per service, whose
// Traefik counts the requests given.
type sleepDaemon struct {
	domain.ContainerRuntime
	mu       sync.Mutex
	cts      []domain.Container
	requests map[string]int // service ID ->
	log      []string       // "stop web", "start web"
}

func (d *sleepDaemon) ListContainers(_ context.Context, labels map[string]string) ([]domain.Container, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if labels[domain.LabelComponent] == network.TraefikComponent {
		return []domain.Container{{ID: "traefik", State: domain.StateRunning}}, nil
	}
	var out []domain.Container
	for _, ct := range d.cts {
		if ct.Labels[domain.LabelService] == labels[domain.LabelService] {
			out = append(out, ct)
		}
	}
	return out, nil
}

func (d *sleepDaemon) Exec(_ context.Context, _ string, o domain.ExecOptions) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	for id, n := range d.requests {
		fmt.Fprintf(o.Stdout, "traefik_router_requests_total{router=\"kipitiny-%s-1a2b3c4d@docker\"} %d\n", strings.ToLower(id), n)
	}
	return nil
}

func (d *sleepDaemon) set(id, verb, state string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	for i := range d.cts {
		if d.cts[i].ID == id {
			d.cts[i].State = state
			d.log = append(d.log, verb+" "+d.cts[i].Names[0][1:])
		}
	}
	return nil
}

func (d *sleepDaemon) StopContainer(_ context.Context, id string, _ *int) error {
	return d.set(id, "stop", domain.StateExited)
}

func (d *sleepDaemon) StartContainer(_ context.Context, id string) error {
	return d.set(id, "start", domain.StateRunning)
}

// did returns what happened since the last call.
func (d *sleepDaemon) did() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	s := strings.Join(d.log, ", ")
	d.log = nil
	return s
}

// appsAsleepAlone is a project whose apps sleep on their own: web and admin
// have a domain, admin calls api (a domain too), worker and db have none.
type appsAsleepAlone struct {
	*testCore
	t   *testing.T
	d   *sleepDaemon
	p   domain.Project
	ids map[string]string
}

func newAppsAsleepAlone(t *testing.T) *appsAsleepAlone {
	t.Helper()
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	d := &sleepDaemon{requests: map[string]int{}}
	c.dk = d
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "shop", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	e := &appsAsleepAlone{testCore: c, t: t, d: d, ids: map[string]string{}}
	for _, s := range []domain.Service{
		{Name: "web", Kind: domain.ServiceKindApp, Domain: "shop.example.com", Port: 80},
		{Name: "admin", Kind: domain.ServiceKindApp, Domain: "admin.example.com", Port: 80, DependsOn: []domain.Dependency{{Service: "api"}, {Service: "db"}}},
		{Name: "api", Kind: domain.ServiceKindApp, Domain: "api.example.com", Port: 80},
		{Name: "worker", Kind: domain.ServiceKindApp},
		{Name: "db", Kind: domain.ServiceKindPostgres},
	} {
		s.ProjectID, s.Image, s.Replicas = p.ID, "x", 1
		s, err := c.store.CreateService(ctx, s)
		if err != nil {
			t.Fatal(err)
		}
		dep, err := c.store.CreateDeployment(ctx, domain.Deployment{ServiceID: s.ID, Status: domain.DeploymentSucceeded})
		if err != nil {
			t.Fatal(err)
		}
		if err := c.store.SetCurrentDeployment(ctx, s.ID, dep.ID); err != nil {
			t.Fatal(err)
		}
		e.ids[s.Name] = s.ID
		d.requests[s.ID] = 1
		d.cts = append(d.cts, domain.Container{ID: s.ID, Names: []string{"/" + s.Name}, State: domain.StateRunning,
			Labels: map[string]string{domain.LabelService: s.ID, domain.LabelDeploy: dep.ID}})
	}
	if e.p, err = c.SetProjectSleep(ctx, p.ID, 600, domain.SleepApps); err != nil {
		t.Fatal(err)
	}
	return e
}

func (e *appsAsleepAlone) svc(name string) domain.Service {
	e.t.Helper()
	s, err := e.store.GetService(context.Background(), e.ids[name])
	if err != nil {
		e.t.Fatal(err)
	}
	return s
}

// asleep are the names of the services asleep.
func (e *appsAsleepAlone) asleep() string {
	var out []string
	for _, name := range slices.Sorted(maps.Keys(e.ids)) {
		if e.svc(name).Sleeping {
			out = append(out, name)
		}
	}
	return strings.Join(out, " ")
}

// idle makes the services idle for longer than the project's idle time.
func (e *appsAsleepAlone) idle(names ...string) {
	e.sleep.mu.Lock()
	defer e.sleep.mu.Unlock()
	for _, n := range names {
		e.sleep.lastActive[e.ids[n]] = time.Now().Add(-time.Hour)
	}
}

func (e *appsAsleepAlone) tick() {
	e.t.Helper()
	if err := e.sleepIdle(context.Background()); err != nil {
		e.t.Fatal(err)
	}
}

func (e *appsAsleepAlone) want(step, asleep, did string) {
	e.t.Helper()
	if got := e.asleep(); got != asleep {
		e.t.Errorf("%s: asleep %q, want %q", step, got, asleep)
	}
	if got := e.d.did(); got != did {
		e.t.Errorf("%s: did %q, want %q", step, got, did)
	}
}

func TestAppsSleepAlone(t *testing.T) {
	e := newAppsAsleepAlone(t)
	e.tick()
	e.want("just turned on", "", "")

	// Only the idle app sleeps; services a request can't wake never do.
	e.idle("web", "worker", "db")
	e.tick()
	e.want("web idle", "web", "stop web")

	// A call from admin to api doesn't go through Traefik.
	e.idle("api")
	e.tick()
	e.want("api idle, admin in use", "web", "")
	e.idle("api", "admin")
	e.tick()
	e.want("both idle", "admin api web", "stop admin, stop api")

	// A visit wakes the app alone.
	if !e.Starting(e.svc("web"), e.p) {
		t.Error("a sleeping app's visitor gets the starting page")
	}
	e.ops.Wait()
	e.want("visit of web", "admin api", "start web")
	if !e.Starting(e.svc("web"), e.p) {
		t.Error("just woken, still starting")
	}
	e.tick()
	e.want("just woken", "admin api", "")

	// With what it depends on, which is starting too.
	e.Starting(e.svc("admin"), e.p)
	e.ops.Wait()
	e.want("visit of admin", "", "start api, start admin")
	if !e.Starting(e.svc("api"), e.p) {
		t.Error("woken for another app, api is starting")
	}
}

func TestAppsSleepRequestsKeepAwake(t *testing.T) {
	e := newAppsAsleepAlone(t)
	e.tick()
	e.idle("web", "admin")
	e.d.requests[e.ids["admin"]]++
	e.tick()
	e.want("a request to admin", "web", "stop web")
}

func TestAppsSleepBusy(t *testing.T) {
	e := newAppsAsleepAlone(t)
	e.tick()
	unlock, err := e.LockService(e.ids["admin"]) // being deployed
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := e.store.SetServiceStopped(ctx, e.ids["admin"], true); err != nil {
		t.Fatal(err)
	}
	e.idle("web", "api")
	e.tick()
	e.want("a dependent being deployed", "web", "stop web")
	unlock()
	e.tick()
	e.want("the dependent stopped", "api web", "stop api")
}

func TestAppsSleepWakeFor(t *testing.T) {
	ctx := context.Background()
	e := newAppsAsleepAlone(t)
	e.idle("web", "api", "admin")
	e.tick()
	e.d.did()
	// The database is awake: a backup or a query wakes nothing.
	if err := e.WakeFor(ctx, e.svc("db")); err != nil {
		t.Fatal(err)
	}
	e.want("the database needed", "admin api web", "")
	// A stopped service about to start needs what it depends on.
	if err := e.store.SetServiceStopped(ctx, e.ids["admin"], true); err != nil {
		t.Fatal(err)
	}
	if err := e.WakeFor(ctx, e.svc("admin")); err != nil {
		t.Fatal(err)
	}
	e.want("admin needed", "web", "start api")

	// Losing its domain, an app can no longer be woken by a request.
	web := e.svc("web")
	web.Domain = ""
	if _, err := e.store.UpdateService(ctx, web); err != nil {
		t.Fatal(err)
	}
	e.tick()
	e.want("web without a domain", "", "start web")
}

func TestAppsSleepMaintenance(t *testing.T) {
	ctx := context.Background()
	e := newAppsAsleepAlone(t)
	if _, err := e.SetServiceMaintenance(ctx, e.ids["web"], domain.MaintenanceOn); err != nil {
		t.Fatal(err)
	}
	e.idle("web", "admin", "api")
	e.tick()
	e.want("web in maintenance", "admin api", "stop admin, stop api")

	// Asleep, then in maintenance: visits don't wake it until it's over.
	if _, err := e.SetServiceMaintenance(ctx, e.ids["api"], domain.MaintenanceOn); err != nil {
		t.Fatal(err)
	}
	if page := e.MaintenancePage(ctx, e.ids["api"], ""); page.Starting || !strings.Contains(string(page.Body), "down for maintenance") {
		t.Errorf("asleep and in maintenance: %s", page.Body)
	}
	e.ops.Wait()
	e.tick()
	e.want("api asleep in maintenance", "admin api", "")
	if _, err := e.SetServiceMaintenance(ctx, e.ids["api"], domain.MaintenanceInherit); err != nil {
		t.Fatal(err)
	}
	if page := e.MaintenancePage(ctx, e.ids["api"], ""); !page.Starting {
		t.Error("maintenance over: a visit wakes it")
	}
	e.ops.Wait()
	e.want("api visited", "admin", "start api")
}

// One app in maintenance keeps the whole project up, databases too, and the
// idle time starts over when it ends: its visits weren't counted.
func TestProjectSleepMaintenance(t *testing.T) {
	ctx := context.Background()
	e := newAppsAsleepAlone(t)
	if _, err := e.SetProjectSleep(ctx, e.p.ID, 600, domain.SleepAll); err != nil {
		t.Fatal(err)
	}
	idle := func() {
		e.sleep.mu.Lock()
		defer e.sleep.mu.Unlock()
		e.sleep.lastActive[e.p.ID] = time.Now().Add(-time.Hour)
	}
	project := func(on bool) {
		if _, err := e.SetMaintenance(ctx, e.p.ID, MaintenanceInput{Enabled: on}); err != nil {
			t.Fatal(err)
		}
	}
	apps := func(mode string, names ...string) {
		for _, n := range names {
			if _, err := e.SetServiceMaintenance(ctx, e.ids[n], mode); err != nil {
				t.Fatal(err)
			}
		}
	}

	project(true)
	idle()
	e.tick()
	e.want("project in maintenance", "", "")
	idle()
	if err := e.putToSleep(ctx, e.p.ID); err != nil { // turned on since the tick's read
		t.Fatal(err)
	}
	e.want("checked again under the locks", "", "")

	project(false)
	apps(domain.MaintenanceOn, "web")
	idle()
	e.tick()
	e.want("one app in maintenance", "", "")
	apps(domain.MaintenanceInherit, "web")
	e.tick()
	e.want("maintenance just over", "", "")

	// Every app stays open: the project's mode applies to none.
	project(true)
	apps(domain.MaintenanceOff, "web", "admin", "api")
	idle()
	e.tick()
	e.want("no app in maintenance", "admin api db web worker", "stop admin, stop api, stop web, stop worker, stop db")

	// Already asleep: it stays so.
	apps(domain.MaintenanceInherit, "web")
	e.tick()
	e.want("asleep, then in maintenance", "admin api db web worker", "")
}

// An app alone starts its idle time over too when its maintenance ends.
func TestAppsSleepAfterMaintenance(t *testing.T) {
	ctx := context.Background()
	e := newAppsAsleepAlone(t)
	for _, mode := range []string{domain.MaintenanceOn, domain.MaintenanceInherit} {
		if _, err := e.SetServiceMaintenance(ctx, e.ids["web"], mode); err != nil {
			t.Fatal(err)
		}
		if mode == domain.MaintenanceOn {
			e.idle("web")
		}
		e.tick()
		e.want("maintenance "+mode, "", "")
	}
}

func TestSleepScopeChange(t *testing.T) {
	ctx := context.Background()
	e := newAppsAsleepAlone(t)
	e.idle("web")
	e.tick()
	e.want("web idle", "web", "stop web")
	if p, err := e.SetProjectSleep(ctx, e.p.ID, 900, ""); err != nil || p.SleepScope != domain.SleepApps {
		t.Fatalf("scope omitted: %+v, %v", p, err)
	}
	e.want("another idle time", "web", "")
	if _, err := e.SetProjectSleep(ctx, e.p.ID, 900, domain.SleepAll); err != nil {
		t.Fatal(err)
	}
	e.want("the whole project", "", "start web")
	// As before scopes existed: every service, databases last.
	e.sleep.mu.Lock()
	e.sleep.lastActive[e.p.ID] = time.Now().Add(-time.Hour)
	e.sleep.mu.Unlock()
	e.tick()
	e.want("project idle", "admin api db web worker", "stop admin, stop api, stop web, stop worker, stop db")
	if _, err := e.SetProjectSleep(ctx, e.p.ID, 900, "some"); !errors.Is(err, ErrInvalid) {
		t.Errorf("unknown scope: %v", err)
	}
}

func TestAppsSleepBlocker(t *testing.T) {
	ports := []domain.PublishedPort{{HostPort: 25565, ContainerPort: 25565}}
	web := domain.Service{Name: "web", Kind: domain.ServiceKindApp, Domain: "a.example.com", Port: 80}
	game := domain.Service{Name: "game", Kind: domain.ServiceKindApp, PublishedPorts: ports}
	both := web
	both.PublishedPorts = ports
	for name, tc := range map[string]struct {
		svcs []domain.Service
		ok   bool
	}{
		"published ports elsewhere":    {[]domain.Service{web, game}, true},
		"only an app reached directly": {[]domain.Service{both, game}, false},
	} {
		if err := appsSleepBlocker(tc.svcs); (err == nil) != tc.ok || err != nil && !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}

	// Services whose traffic goes around Traefik fit in: they stay awake.
	e := newAppsAsleepAlone(t)
	if err := e.validateIn(context.Background(), domain.Service{Name: "agent", Kind: domain.ServiceKindApp, Image: "x", Replicas: 1, HostNetwork: true}, e.p, nil); err != nil {
		t.Errorf("a host network service: %v", err)
	}
}
