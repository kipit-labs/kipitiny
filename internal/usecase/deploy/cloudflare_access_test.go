package deploy

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/domain/cloudflare"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

// fakeAccess is a Cloudflare account with one zone, whose Access calls fail
// with err.
type fakeAccess struct {
	network.DNS
	err  error
	apps []cloudflare.AccessApp
}

func (f *fakeAccess) Zones(context.Context) ([]cloudflare.Zone, error) {
	z := cloudflare.Zone{ID: "z1", Name: "example.com"}
	z.Account.ID = "acc"
	return []cloudflare.Zone{z}, nil
}

func (f *fakeAccess) AccessApps(context.Context, string) ([]cloudflare.AccessApp, error) {
	return f.apps, f.err
}

func (f *fakeAccess) CreateAccessApp(_ context.Context, _ string, a cloudflare.AccessApp) (string, error) {
	a.ID = "app"
	f.apps = append(f.apps, a)
	return a.ID, nil
}

// An app is never saved or deployed as protected without Cloudflare having
// its application.
func TestCloudflareAccessGate(t *testing.T) {
	ctx := context.Background()
	cfg := config.Config{Tunnel: config.Tunnel{Token: base64.StdEncoding.EncodeToString([]byte(`{"a":"acc","t":"tid","s":"x"}`))}}
	c := newTestCore(t, cfg)
	cf := &fakeAccess{err: &cloudflare.APIError{Status: 403, Messages: []string{"no"}}}
	for k, v := range map[string]string{"cloudflare_api_token": "tok", "cloudflare_zones": `["example.com"]`} {
		if err := c.store.SetSetting(ctx, k, v); err != nil {
			t.Fatal(err)
		}
	}
	c.Network = network.New(ctx, c.cfg, c.store, func(string) network.DNS { return cf }, c, slog.New(slog.NewTextHandler(io.Discard, nil)))
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "shop", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	in := ServiceInput{Name: "web", Kind: domain.ServiceKindApp, Image: "nginx", Domain: "shop.example.com", Port: 80}
	web, err := c.CreateService(ctx, p.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	on := &domain.Access{Cloudflare: &domain.CloudflareAccess{Emails: []string{"Ada@example.com"}}}
	if _, err := c.updateService(ctx, web.ID, ServicePatch{Access: on}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("turned on without the application: %v", err)
	}
	if s, _ := c.store.GetService(ctx, web.ID); s.Access.Cloudflare != nil {
		t.Error("saved as protected")
	}

	// Created or applied from a file, it is protected by its deploy.
	in.Name, in.Domain, in.Access = "admin", "admin.example.com", *on
	admin, err := c.CreateService(ctx, p.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	err = c.deploy(ctx, p, admin.Service, domain.Deployment{}, io.Discard, func(string, ...any) {})
	if err == nil || !strings.Contains(err.Error(), "can't manage Access") {
		t.Fatalf("deployed unprotected: %v", err)
	}

	// Rolling back to before it was protected doesn't open it.
	before := admin.Service
	before.Access = domain.Access{}
	if err = c.deploy(ctx, p, before, domain.Deployment{}, io.Discard, func(string, ...any) {}); err == nil || !strings.Contains(err.Error(), "can't manage Access") {
		t.Fatalf("rolled back unprotected: %v", err)
	}

	cf.err = nil
	v, err := c.updateService(ctx, web.ID, ServicePatch{Access: on})
	if err != nil || len(cf.apps) != 1 || cf.apps[0].Domain != "shop.example.com" || v.Access.Cloudflare.Emails[0] != "ada@example.com" {
		t.Fatalf("%v, %+v", err, cf.apps)
	}
	if v, err = c.updateService(ctx, web.ID, ServicePatch{Image: new("nginx:2")}); err != nil || v.Access.Cloudflare == nil {
		t.Errorf("another change turned it off: %v", err)
	}

	// The tunnel gone from the configuration, the ports are public: closed.
	c.cfg.Tunnel.Token = ""
	token, err := c.ProviderToken(ctx, domain.LocalServerID)
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.TraefikConfig(ctx, domain.LocalServerID, token)
	if err != nil {
		t.Fatal(err)
	}
	var d dynamicConfig
	if err := json.Unmarshal(b, &d); err != nil {
		t.Fatal(err)
	}
	if r := d.HTTP.Routers["kipitiny-"+strings.ToLower(web.ID)+"-maintenance"]; r.Service != network.PagesService+"@file" {
		t.Errorf("open on public ports: %+v", d.HTTP.Routers)
	}
}
