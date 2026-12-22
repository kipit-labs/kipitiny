package network

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/domain/cloudflare"
	cfapi "github.com/kipit-labs/kipitiny/internal/infrastructure/cloudflare"
)

// fakeAccess adds an account's Access applications to fakeCloudflare. calls
// records every write, DNS and tunnel ones too, in order.
type fakeAccess struct {
	*fakeCloudflare
	mu    sync.Mutex
	apps  map[string]map[string]any
	fail  int // HTTP status of the Access calls, 0 when they work
	n     int
	calls []string
}

func (f *fakeAccess) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Method != http.MethodGet {
		f.calls = append(f.calls, r.Method+" "+r.URL.Path)
	}
	ok := func(v any) {
		b, _ := json.Marshal(v)
		fmt.Fprintf(w, `{"success":true,"result":%s}`, b)
	}
	apps, isAccess := strings.CutPrefix(r.URL.Path, "/accounts/acc/access/apps")
	switch {
	case r.URL.Path == "/zones":
		ok([]map[string]any{{"id": "z1", "name": "example.com", "account": map[string]string{"id": "acc"}}})
	case r.URL.Path == "/accounts/acc/access/groups":
		ok([]map[string]string{{"id": "g1", "name": "Staff"}})
	case !isAccess:
		f.fakeCloudflare.ServeHTTP(w, r)
	case f.fail != 0:
		w.WriteHeader(f.fail)
		fmt.Fprint(w, `{"success":false,"errors":[{"message":"no"}]}`)
	case r.Method == http.MethodGet:
		list := []map[string]any{}
		for _, a := range f.apps {
			list = append(list, a)
		}
		ok(list)
	case r.Method == http.MethodDelete:
		delete(f.apps, apps[1:])
		ok(map[string]string{})
	default:
		var a map[string]any
		if err := json.NewDecoder(r.Body).Decode(&a); err != nil {
			http.Error(w, `{"success":false}`, http.StatusBadRequest)
			return
		}
		id := strings.TrimPrefix(apps, "/")
		if id == "" {
			f.n++
			id = fmt.Sprintf("app%d", f.n)
		}
		a["id"] = id
		f.apps[id] = a
		ok(a)
	}
}

// include is who app lets in, as Cloudflare holds it.
func (f *fakeAccess) include(app string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	b, _ := json.Marshal(f.apps[app]["policies"])
	var ps []cloudflare.AccessPolicy
	_ = json.Unmarshal(b, &ps)
	if len(ps) != 1 || ps[0].Decision != "allow" {
		return "policies: " + string(b)
	}
	b, _ = json.Marshal(ps[0].Include)
	return string(b)
}

func newTestAccess(t *testing.T) (*Network, *fakeAccess, domain.Service) {
	t.Helper()
	ctx := context.Background()
	fake := &fakeAccess{fakeCloudflare: &fakeCloudflare{records: map[string]cloudflare.Record{}, ingress: map[string][]any{}}, apps: map[string]map[string]any{}}
	srv := httptest.NewServer(fake)
	t.Cleanup(srv.Close)
	old := cfapi.BaseURL
	t.Cleanup(func() { cfapi.BaseURL = old })
	cfapi.BaseURL = srv.URL
	tok := base64.StdEncoding.EncodeToString([]byte(`{"a":"acc","t":"tid","s":"x"}`))
	c := newTestNetwork(t, config.Config{Tunnel: config.Tunnel{Token: tok}, Traefik: config.Traefik{Enabled: true}})
	if err := c.store.SetSetting(ctx, cfTokenSetting, "cf-token"); err != nil {
		t.Fatal(err)
	}
	c.saveZoneNames(ctx, []cloudflare.Zone{{Name: "example.com"}})
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "a", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	svc, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, ServerID: domain.LocalServerID, Name: "web", Kind: domain.ServiceKindApp, Image: "x", Replicas: 1,
		Domain: "shop.example.com", Port: 80, Access: domain.Access{Cloudflare: &domain.CloudflareAccess{Emails: []string{"ada@example.com"}}}})
	if err != nil {
		t.Fatal(err)
	}
	return c, fake, svc
}

func TestSyncAccess(t *testing.T) {
	ctx := context.Background()
	c, fake, svc := newTestAccess(t)
	fake.apps["hand"] = map[string]any{"id": "hand", "name": "Mine", "domain": "admin.example.com", "type": "self_hosted"}
	sync := func() {
		t.Helper()
		fake.calls = nil
		if err := c.syncDNS(ctx); err != nil {
			t.Fatal(err)
		}
	}

	sync()
	if got := fake.include("app1"); got != `[{"email":{"email":"ada@example.com"}}]` {
		t.Fatalf("policy = %s", got)
	}
	if len(fake.calls) != 3 || fake.calls[0] != "POST /accounts/acc/access/apps" {
		t.Errorf("the hostname must be protected before it is routed: %v", fake.calls)
	}
	if v := c.AccessOf(ctx, svc); v.Unavailable != "" || v.Status == nil || v.Status.State != "synced" || len(v.Groups) != 1 {
		t.Errorf("view = %+v", v)
	}
	sync()
	if len(fake.calls) != 0 {
		t.Errorf("nothing changed: %v", fake.calls)
	}

	// What someone opens in Cloudflare is closed again; other settings stay.
	fake.apps["app1"]["allowed_idps"] = []string{"idp"}
	fake.apps["app1"]["policies"] = append(fake.apps["app1"]["policies"].([]any), map[string]any{"decision": "bypass", "include": []any{map[string]any{"everyone": map[string]any{}}}})
	sync()
	if got := fake.include("app1"); got != `[{"email":{"email":"ada@example.com"}}]` || fake.apps["app1"]["allowed_idps"] == nil {
		t.Errorf("after a bypass: %s, %v", got, fake.apps["app1"])
	}
	delete(fake.apps, "app1")
	sync()
	if got := fake.include("app2"); got != `[{"email":{"email":"ada@example.com"}}]` {
		t.Errorf("deleted in Cloudflare: %s", got)
	}

	// The domain moves: the old one stays protected while the running app
	// still answers on it.
	dep, err := c.store.CreateDeployment(ctx, domain.Deployment{ServiceID: svc.ID, Image: "x", Status: domain.DeploymentSucceeded, Config: svc})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.SetCurrentDeployment(ctx, svc.ID, dep.ID); err != nil {
		t.Fatal(err)
	}
	svc.Domain = "new.example.com"
	if svc, err = c.store.UpdateService(ctx, svc); err != nil {
		t.Fatal(err)
	}
	sync()
	if len(fake.apps) != 3 {
		t.Errorf("both domains: %v", fake.apps)
	}
	if err := c.store.SetCurrentDeployment(ctx, svc.ID, ""); err != nil {
		t.Fatal(err)
	}
	sync()
	if _, ok := fake.apps["app2"]; ok || len(fake.apps) != 2 {
		t.Errorf("the old domain's application stays: %v", fake.apps)
	}

	if err := c.store.DeleteService(ctx, svc.ID); err != nil {
		t.Fatal(err)
	}
	sync()
	if _, ok := fake.apps["hand"]; !ok || len(fake.apps) != 1 {
		t.Errorf("only the manager's own go: %v", fake.apps)
	}
	if last := fake.calls[len(fake.calls)-1]; !strings.HasPrefix(last, "DELETE /accounts/acc/access/apps/") {
		t.Errorf("the protection must go last: %v", fake.calls)
	}
}

func TestEnsureAccess(t *testing.T) {
	ctx := context.Background()
	c, fake, svc := newTestAccess(t)

	fake.fail = http.StatusForbidden
	if err := c.EnsureAccess(ctx, svc); !errors.Is(err, domain.ErrInvalid) || !strings.Contains(err.Error(), "Access: Apps and Policies › Edit") {
		t.Fatalf("a token without the permission: %v", err)
	}
	fake.fail = 0
	fake.apps["hand"] = map[string]any{"id": "hand", "name": "Mine", "domain": "SHOP.example.com", "type": "self_hosted"}
	if err := c.EnsureAccess(ctx, svc); err == nil || !strings.Contains(err.Error(), "didn't create (Mine)") || len(fake.apps) != 1 {
		t.Fatalf("someone else's application: %v", err)
	}
	delete(fake.apps, "hand")
	if err := c.EnsureAccess(ctx, svc); err != nil || fake.include("app1") != `[{"email":{"email":"ada@example.com"}}]` {
		t.Fatalf("%v, %v", err, fake.apps)
	}

	// In place, Cloudflare being down stops no deploy; other people do.
	fake.fail = http.StatusInternalServerError
	if err := c.EnsureAccess(ctx, svc); err != nil {
		t.Errorf("in place: %v", err)
	}
	svc.Access.Cloudflare = &domain.CloudflareAccess{EmailDomains: []string{"example.com"}}
	if err := c.EnsureAccess(ctx, svc); err == nil {
		t.Error("a change Cloudflare never took passed")
	}
	fake.fail = 0
	if err := c.EnsureAccess(ctx, svc); err != nil || fake.include("app1") != `[{"email_domain":{"domain":"example.com"}}]` || len(fake.apps) != 1 {
		t.Errorf("%v, %v", err, fake.apps)
	}

	// Another app of the domain is as protected as this one.
	if err := c.EnsureAccess(ctx, domain.Service{ID: "other", ServerID: domain.LocalServerID, Domain: svc.Domain}); err != nil {
		t.Errorf("shared domain: %v", err)
	}
	if fake.include("app1") != `[{"email":{"email":"ada@example.com"}}]` {
		t.Errorf("shared domain: %s", fake.include("app1"))
	}

	c.cfg.Tunnel.Token = ""
	if err := c.EnsureAccess(ctx, svc); err == nil {
		t.Error("deployed on public ports")
	}
}

func TestCheckAccess(t *testing.T) {
	ctx := context.Background()
	c, _, svc := newTestAccess(t)
	if err := c.CheckDomain(ctx, svc, svc.ServerID, nil); err != nil {
		t.Fatal(err)
	}
	other := svc
	other.ID, other.Routes = "other", []domain.Route{{Paths: []string{"/api"}}}
	if err := c.CheckDomain(ctx, other, svc.ServerID, []domain.Service{svc}); err != nil {
		t.Errorf("same people: %v", err)
	}
	other.Access.Cloudflare = &domain.CloudflareAccess{Emails: []string{"eve@example.com"}}
	if err := c.CheckDomain(ctx, other, svc.ServerID, []domain.Service{svc}); err == nil {
		t.Error("two apps disagree on who a domain lets in")
	}
	elsewhere := svc
	elsewhere.Domain = "shop.example.org"
	if err := c.CheckDomain(ctx, elsewhere, svc.ServerID, nil); err == nil {
		t.Error("a domain outside the account")
	}
	remote, err := c.store.CreateServer(ctx, domain.Server{Name: "w1", Kind: domain.ServerSSH, Host: "w1", Port: 22, TunnelToken: base64.StdEncoding.EncodeToString([]byte(`{"a":"acc","t":"tid2","s":"x"}`))})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.CheckDomain(ctx, svc, remote.ID, nil); err != nil {
		t.Errorf("another server's tunnel: %v", err)
	}
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "b", ServerID: remote.ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "far", Kind: domain.ServiceKindApp, Image: "x", Replicas: 1, Domain: "far.example.com", Port: 80, Access: svc.Access}); err != nil {
		t.Fatal(err)
	}
	if hosts, err := c.ProtectedHosts(ctx, domain.LocalServerID); err != nil || !hosts["shop.example.com"] || len(hosts) != 1 {
		t.Errorf("hosts = %v, %v", hosts, err)
	}
	if _, err := c.SetServerNetwork(ctx, remote.ID, ServerNetwork{}); err == nil || !strings.Contains(err.Error(), "far.example.com") {
		t.Errorf("the tunnel left while Access needs it: %v", err)
	}
	c.cfg.Tunnel.Token = ""
	if err := c.CheckDomain(ctx, svc, domain.LocalServerID, nil); err == nil || !strings.Contains(err.Error(), "tunnel") {
		t.Errorf("public ports: %v", err)
	}
}

func TestValidateAccess(t *testing.T) {
	ok := NormalizeAccess(domain.Access{Cloudflare: &domain.CloudflareAccess{Emails: []string{" Ada@Example.com", "ada@example.com", ""}, EmailDomains: []string{"@example.com"}}})
	if err := ValidateAccess(ok); err != nil || len(ok.Cloudflare.Emails) != 1 || ok.Cloudflare.EmailDomains[0] != "example.com" {
		t.Errorf("%+v: %v", ok.Cloudflare, err)
	}
	for _, bad := range []domain.CloudflareAccess{{}, {Emails: []string{"ada"}}, {Emails: []string{"Ada <ada@example.com>"}}, {EmailDomains: []string{"*"}}, {Groups: []string{"everyone"}}} {
		if err := ValidateAccess(domain.Access{Cloudflare: &bad}); err == nil {
			t.Errorf("%+v passed", bad)
		}
	}
}
