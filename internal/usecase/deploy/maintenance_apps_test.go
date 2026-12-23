package deploy

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
)

// TestAppMaintenance: an app's own mode wins over the project's, and apps
// sharing a domain each keep their paths.
func TestAppMaintenance(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	c.dk = &sleepDaemon{}
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "shop", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	create := func(s domain.Service) domain.Service {
		t.Helper()
		s.ProjectID, s.Image, s.Replicas = p.ID, "x", 1
		s, err := c.store.CreateService(ctx, s)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	web := create(domain.Service{Name: "web", Kind: domain.ServiceKindApp, Domain: "shop.example.com", Port: 80})
	api := create(domain.Service{Name: "api", Kind: domain.ServiceKindApp, Domain: "shop.example.com", Port: 80,
		Routes: []domain.Route{{Paths: []string{"/api", "/hooks"}}}})
	v2 := create(domain.Service{Name: "v2", Kind: domain.ServiceKindApp, Domain: "shop.example.com", Port: 80,
		Routes: []domain.Route{{Paths: []string{"/api/v2"}}}})
	worker := create(domain.Service{Name: "worker", Kind: domain.ServiceKindApp})

	token, err := c.ProviderToken(ctx, domain.LocalServerID)
	if err != nil {
		t.Fatal(err)
	}
	// rules are the maintenance routers' by service name.
	rules := func() map[string][]string {
		t.Helper()
		b, err := c.TraefikConfig(ctx, domain.LocalServerID, token)
		if err != nil {
			t.Fatal(err)
		}
		var d dynamicConfig
		if err := json.Unmarshal(b, &d); err != nil {
			t.Fatal(err)
		}
		out := map[string][]string{}
		for _, s := range []domain.Service{web, api, v2} {
			for _, k := range []string{"", "-p0", "-p1"} {
				if r, ok := d.HTTP.Routers["kipitiny-"+strings.ToLower(s.ID)+"-maintenance"+k]; ok {
					out[s.Name] = append(out[s.Name], r.Rule)
				}
			}
		}
		return out
	}
	want := func(step string, want map[string][]string) {
		t.Helper()
		got, _ := json.Marshal(rules())
		w, _ := json.Marshal(want)
		if string(got) != string(w) {
			t.Errorf("%s:\n got %s\nwant %s", step, got, w)
		}
	}
	set := func(s domain.Service, mode string) {
		t.Helper()
		if v, err := c.SetServiceMaintenance(ctx, s.ID, mode); err != nil || v.MaintenanceMode != mode {
			t.Fatalf("%s %s: %+v, %v", s.Name, mode, v.MaintenanceMode, err)
		}
	}
	const host = "Host(`shop.example.com`)"

	want("none", map[string][]string{})
	set(web, domain.MaintenanceOn)
	want("web alone", map[string][]string{"web": {host + " && !PathPrefix(`/api`) && !PathPrefix(`/api/v2`) && !PathPrefix(`/hooks`)"}})
	page := func(path string) string {
		return string(c.MaintenancePage(ctx, "", "https://shop.example.com"+path).Body)
	}
	if !strings.Contains(page("/cart"), "down for maintenance") || !strings.Contains(page("/api/orders"), "unavailable right now") {
		t.Error("the page isn't the one of the app serving the path")
	}
	set(web, domain.MaintenanceInherit)
	set(api, domain.MaintenanceOn)
	want("api alone", map[string][]string{"api": {host + " && PathPrefix(`/api`) && !PathPrefix(`/api/v2`)", host + " && PathPrefix(`/hooks`)"}})
	if !strings.Contains(page("/api/orders"), "down for maintenance") || !strings.Contains(page("/api/v2/x"), "unavailable right now") {
		t.Error("the page isn't the one of the longest path")
	}

	if _, err := c.SetMaintenance(ctx, p.ID, MaintenanceInput{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	set(api, domain.MaintenanceOff)
	want("the project without api", map[string][]string{
		"web": {host + " && !PathPrefix(`/api`) && !PathPrefix(`/hooks`)"}, "v2": {host + " && PathPrefix(`/api/v2`)"}})
	set(api, domain.MaintenanceInherit)
	want("the whole project, as before apps had a mode", map[string][]string{
		"web": {host}, "api": {host + " && PathPrefix(`/api`)", host + " && PathPrefix(`/hooks`)"}, "v2": {host + " && PathPrefix(`/api/v2`)"}})

	if _, err := c.SetServiceMaintenance(ctx, web.ID, "maybe"); !errors.Is(err, ErrInvalid) {
		t.Errorf("unknown mode: %v", err)
	}
	if _, err := c.SetServiceMaintenance(ctx, worker.ID, domain.MaintenanceOn); !errors.Is(err, ErrInvalid) {
		t.Errorf("an app without a domain: %v", err)
	}

	// A change of the service (a compose apply, a git sync) keeps its mode.
	set(web, domain.MaintenanceOff)
	web.Image, web.MaintenanceMode = "y", ""
	if _, err := c.store.UpdateService(ctx, web); err != nil {
		t.Fatal(err)
	}
	if s, _ := c.store.GetService(ctx, web.ID); s.Image != "y" || s.MaintenanceMode != domain.MaintenanceOff {
		t.Errorf("after an update: %q", s.MaintenanceMode)
	}
}

// TestOldSnapshotDecodes: deployments made when apps had their own page hold
// it as an object in their snapshot, which a rollback reads.
func TestOldSnapshotDecodes(t *testing.T) {
	var s domain.Service
	if err := json.Unmarshal([]byte(`{"name":"web","maintenance":{"enabled":true}}`), &s); err != nil || s.Name != "web" {
		t.Errorf("%+v, %v", s, err)
	}
}
