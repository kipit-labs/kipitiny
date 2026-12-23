package monitoring

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
)

// statusFixture is a manager with a checked, deployed app in a project.
func statusFixture(t *testing.T) (testMonitoring, domain.Project, domain.Service) {
	t.Helper()
	ctx := context.Background()
	cfg := config.Config{Domain: "manager.example.com"}
	cfg.Traefik.Enabled = true
	c := newTestMonitoring(t, cfg)
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "secret-project", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	svc, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "internal-api", Kind: domain.ServiceKindApp, Image: "nginx", Replicas: 1, Domain: "origin.example.com", Port: 80})
	if err != nil {
		t.Fatal(err)
	}
	dep, err := c.store.CreateDeployment(ctx, domain.Deployment{ServiceID: svc.ID, Status: domain.DeploymentSucceeded})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.SetCurrentDeployment(ctx, svc.ID, dep.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := c.SetUptime(ctx, svc.ID, UptimeInput{Path: "/hidden-path", Enabled: true}); err != nil {
		t.Fatal(err)
	}
	return c, p, svc
}

func TestStatusPageSettings(t *testing.T) {
	ctx := context.Background()
	c, p, svc := statusFixture(t)
	other, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "db", Kind: domain.ServiceKindPostgres, Image: "postgres", Replicas: 1})
	if err != nil {
		t.Fatal(err)
	}
	item := func(id, name string) []StatusPageItem { return []StatusPageItem{{ServiceID: id, Name: name}} }
	for what, in := range map[string]StatusPageSettings{
		"no domain":            {Enabled: true},
		"invalid domain":       {Domain: "a`) || Host(`b"},
		"the manager's domain": {Domain: "manager.example.com"},
		"an app's domain":      {Domain: "origin.example.com"},
		"no public name":       {Items: item(svc.ID, " ")},
		"no check":             {Items: item(other.ID, "Database")},
		"twice":                {Items: append(item(svc.ID, "API"), item(svc.ID, "API 2")...)},
		"long title":           {Title: strings.Repeat("a", maxStatusName+1)},
	} {
		if _, err := c.SetStatusPage(ctx, in); !errors.Is(err, domain.ErrInvalid) {
			t.Errorf("%s: %v", what, err)
		}
	}
	if _, err := c.StatusPageHTML(ctx); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("off: %v", err)
	}
	v, err := c.SetStatusPage(ctx, StatusPageSettings{Enabled: true, Domain: " Status.example.com ", Items: item(svc.ID, "Public API")})
	if err != nil || v.Domain != "status.example.com" || len(v.Checks) != 1 || v.Checks[0].Service != "internal-api" {
		t.Fatalf("save: %+v %v", v, err)
	}
	// Seen at once, not after the cache.
	if _, err := c.StatusPageHTML(ctx); err != nil {
		t.Errorf("on: %v", err)
	}
	if _, err := c.SetAnalytics(ctx, AnalyticsSettings{Domain: "status.example.com"}); !errors.Is(err, domain.ErrInvalid) {
		t.Errorf("analytics on the status page's domain: %v", err)
	}
	// An app that loses its check leaves the page.
	if err := c.DeleteUptime(ctx, svc.ID); err != nil {
		t.Fatal(err)
	}
	if v, err := c.StatusPage(ctx); err != nil || len(v.Items) != 0 {
		t.Errorf("after the check is gone: %+v %v", v, err)
	}
}

func TestStatusPageHTML(t *testing.T) {
	ctx := context.Background()
	c, p, svc := statusFixture(t)
	now := time.Now().UTC()
	if _, err := c.SetStatusPage(ctx, StatusPageSettings{Enabled: true, Domain: "status.example.com", Title: "Acme <status>", Items: []StatusPageItem{{ServiceID: svc.ID, Name: "Public API"}}}); err != nil {
		t.Fatal(err)
	}
	render := func() string {
		t.Helper()
		b, err := c.renderStatusPage(ctx, now)
		if err != nil {
			t.Fatal(err)
		}
		for _, private := range []string{"secret-project", "internal-api", "origin.example.com", "hidden-path", "503", "boom", svc.ID, p.ID, "nginx"} {
			if strings.Contains(string(b), private) {
				t.Errorf("the page shows %q", private)
			}
		}
		return string(b)
	}
	want := func(body string, texts ...string) {
		t.Helper()
		for _, s := range texts {
			if !strings.Contains(body, s) {
				t.Errorf("no %q in the page", s)
			}
		}
	}
	want(render(), "Acme &lt;status&gt;", "Public API", ">Not monitored</span>", "no data", "None in the last 90 days")

	r := &uptimeRun{}
	c.uptime.runs = map[string]*uptimeRun{svc.ID: r}
	result := func(ok bool) {
		t.Helper()
		if err := c.store.AddUptimeResult(ctx, svc.ID, now, ok, 0); err != nil {
			t.Fatal(err)
		}
		if err := c.store.SetUptimeRecent(ctx, svc.ID, []UptimeResult{{At: now, OK: ok, Status: 503, Error: "boom"}}); err != nil {
			t.Fatal(err)
		}
	}
	for range 3 {
		result(true)
	}
	want(render(), "All systems operational", ">Operational</span>", "Last 90 days: 100% uptime")

	result(false)
	if err := c.store.SetUptimeState(ctx, svc.ID, true, now); err != nil {
		t.Fatal(err)
	}
	if err := c.recordIncident(ctx, svc.ID, true, now.Add(-90*time.Minute)); err != nil {
		t.Fatal(err)
	}
	want(render(), "Some systems are down", ">Down</span>", "Last 90 days: 75% uptime", "Public API was unavailable", "Ongoing")

	v, err := c.StatusPage(ctx)
	if err != nil || len(v.Incidents) != 1 {
		t.Fatalf("incidents: %+v %v", v.Incidents, err)
	}
	if err := c.SetIncidentMessage(ctx, v.Incidents[0].ID, "Our host had <an outage>."); err != nil {
		t.Fatal(err)
	}
	if err := c.SetIncidentMessage(ctx, "nope", "x"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("unknown incident: %v", err)
	}
	if err := c.recordIncident(ctx, svc.ID, false, now); err != nil {
		t.Fatal(err)
	}
	if err := c.store.SetUptimeState(ctx, svc.ID, false, now); err != nil {
		t.Fatal(err)
	}
	want(render(), ">Operational</span>", "Lasted 1 h 30 min", "Our host had &lt;an outage&gt;.")

	if err := c.store.SetProjectMaintenance(ctx, p.ID, domain.Maintenance{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	want(render(), "Maintenance in progress", ">Maintenance</span>")
	// The app's own mode wins.
	if err := c.store.SetServiceMaintenance(ctx, svc.ID, domain.MaintenanceOff); err != nil {
		t.Fatal(err)
	}
	want(render(), "All systems operational", ">Operational</span>")
}

func TestStatusPageTexts(t *testing.T) {
	for want, got := range map[string]string{
		"99.99% uptime":      uptimeText(1_000_000, 1), // never 100% with a failure
		"100% uptime":        uptimeText(10, 0),
		"no data":            uptimeText(0, 0),
		"less than a minute": lasted(59 * time.Second),
		"5 min":              lasted(5*time.Minute + 10*time.Second),
		"2 d 3 h":            lasted(51 * time.Hour),
	} {
		if got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}
