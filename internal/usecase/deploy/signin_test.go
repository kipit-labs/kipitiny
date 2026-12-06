package deploy

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	kipitidclient "github.com/kipit-labs/kipitiny/internal/infrastructure/kipitid"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// fakeKipitid is a kipitid's provision API: secret "key", clients by ID; down makes it answer 502.
type fakeKipitid struct {
	mu      sync.Mutex
	clients map[string]map[string]any
	groups  []string
	down    bool
}

func (f *fakeKipitid) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	switch {
	case f.down:
		w.WriteHeader(http.StatusBadGateway)
	case r.Header.Get("Authorization") != "Bearer key":
		w.WriteHeader(http.StatusUnauthorized)
	case r.Method == "POST" && r.URL.Path == "/api/provision/clients":
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		id := b["clientId"].(string)
		for n := 2; f.clients[id] != nil; n++ {
			id = fmt.Sprintf("%s-%d", b["clientId"], n)
		}
		f.clients[id] = b
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]string{"clientId": id, "clientSecret": "secret-of-" + id})
	case r.Method == "GET" && r.URL.Path == "/api/provision/groups":
		_ = json.NewEncoder(w).Encode(f.groups)
	case r.Method == "GET":
		_ = json.NewEncoder(w).Encode(f.clients[strings.TrimPrefix(r.URL.Path, "/api/provision/clients/")])
	case r.Method == "PUT":
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/provision/clients/"), "/access")
		maps.Copy(f.clients[id], b)
	case r.Method == "DELETE" && strings.HasPrefix(r.URL.Path, "/api/provision/clients/"):
		delete(f.clients, strings.TrimPrefix(r.URL.Path, "/api/provision/clients/"))
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

type signInWorld struct {
	c              *testCore
	idp            *fakeKipitid
	issuer         string
	kipitid, chat  domain.Service
	world, appsPrj domain.Project
}

// newSignInWorld is a kipitid in project world, its provision secret a project secret, and app chat in project apps.
func newSignInWorld(t *testing.T) signInWorld {
	t.Helper()
	ctx := context.Background()
	c := newTestCore(t, config.Config{DataDir: t.TempDir()})
	idp := &fakeKipitid{clients: map[string]map[string]any{}}
	srv := httptest.NewServer(idp)
	t.Cleanup(srv.Close)
	c.SetIdentityProviders(func(base, secret string) domain.IdentityProvider { return kipitidclient.New(base, secret) })
	w := signInWorld{c: c, idp: idp, issuer: srv.URL}
	var err error
	if w.world, err = c.store.CreateProject(ctx, domain.Project{Name: "world", ServerID: domain.LocalServerID, Env: map[string]string{"KP": "key"}}); err != nil {
		t.Fatal(err)
	}
	if w.appsPrj, err = c.store.CreateProject(ctx, domain.Project{Name: "apps", ServerID: domain.LocalServerID}); err != nil {
		t.Fatal(err)
	}
	// No port: the manager calls it at its public URL, the fake's.
	if w.kipitid, err = c.store.CreateService(ctx, domain.Service{ProjectID: w.world.ID, ServerID: domain.LocalServerID, Name: "kipitid",
		Kind: domain.ServiceKindApp, Image: "kipitid", Env: map[string]string{"KIPITID_APP_URL": srv.URL + "/", provisionSecret: "{{ project.KP }}"}}); err != nil {
		t.Fatal(err)
	}
	if w.chat, err = c.store.CreateService(ctx, domain.Service{ProjectID: w.appsPrj.ID, ServerID: domain.LocalServerID, Name: "chat",
		Kind: domain.ServiceKindApp, Image: "kipitchat", Domain: "chat.example.com", Port: 8080, Replicas: 1, Env: map[string]string{"KEEP": "1"}}); err != nil {
		t.Fatal(err)
	}
	return w
}

func kipitRequest(providerID string) SignInRequest {
	return SignInRequest{ProviderID: providerID, Profile: "kipit", IssuerEnv: "CHAT_OIDC_ISSUER", ClientIDEnv: "CHAT_OIDC_CLIENT_ID",
		SecretEnv: "CHAT_OIDC_CLIENT_SECRET"}
}

// An app links to kipitid: its client is made there from the app's URL, its env gets the issuer, the client ID and
// the secret (a write-only entry), and the link lists on both sides. Unlinking deletes the client and the entries.
func TestSignInLink(t *testing.T) {
	ctx := identity.WithActor(context.Background(), identity.Actor{Kind: "user", Name: "root", Role: domain.RoleAdmin})
	w := newSignInWorld(t)
	c := w.c

	ps, err := c.SignInProviders(ctx)
	if err != nil || len(ps) != 1 || ps[0].ID != w.kipitid.ID || ps[0].Kind != "kipitid" || ps[0].Issuer != w.issuer || ps[0].ProjectName != "world" {
		t.Fatalf("providers = %+v, %v", ps, err)
	}
	if v, err := c.SignInOf(ctx, w.chat.ID); err != nil || v != nil {
		t.Errorf("before linking = %+v, %v", v, err)
	}

	v, err := c.LinkSignIn(ctx, w.chat.ID, kipitRequest(w.kipitid.ID))
	if err != nil || v.ClientID != "chat" || v.Provider.Name != "kipitid" {
		t.Fatalf("link = %+v, %v", v, err)
	}
	if got := w.idp.clients["chat"]; got["profile"] != "kipit" || got["appUrl"] != "https://chat.example.com" || got["name"] != "chat" {
		t.Errorf("asked kipitid for %v", got)
	}
	app, _ := c.store.GetService(ctx, w.chat.ID)
	if app.Env["CHAT_OIDC_ISSUER"] != w.issuer || app.Env["CHAT_OIDC_CLIENT_ID"] != "chat" || app.Env["CHAT_OIDC_CLIENT_SECRET"] != "secret-of-chat" ||
		app.Env["KEEP"] != "1" || !slices.Equal(app.Secrets, []string{"CHAT_OIDC_CLIENT_SECRET"}) {
		t.Errorf("app after linking: %v %v", app.Env, app.Secrets)
	}
	if v, err := c.SignInOf(ctx, w.chat.ID); err != nil || v == nil || v.Profile != "kipit" || v.SecretEnv != "CHAT_OIDC_CLIENT_SECRET" || v.Provider.Issuer != w.issuer {
		t.Errorf("its link = %+v, %v", v, err)
	}
	for _, ref := range []string{"world/kipitid", w.kipitid.ID} {
		if p, err := c.FindSignInProvider(ctx, ref); err != nil || len(p.Apps) != 1 || p.Apps[0].Name != "chat" || p.Apps[0].ProjectName != "apps" {
			t.Errorf("provider %s = %+v, %v", ref, p, err)
		}
	}
	if _, err := c.FindSignInProvider(ctx, "apps/chat"); !errors.Is(err, domain.ErrNotFound) || !strings.Contains(err.Error(), "world/kipitid") {
		t.Errorf("finding an app = %v", err)
	}
	_, err = c.LinkSignIn(ctx, w.chat.ID, kipitRequest(w.kipitid.ID))
	isErr(t, "linking again", err, domain.ErrConflict)
	// What the link set, and the domain its client is bound to, change only by unlinking.
	for name, patch := range map[string]ServicePatch{
		"its client ID":    {Env: map[string]string{"KEEP": "1", "CHAT_OIDC_ISSUER": w.issuer, "CHAT_OIDC_CLIENT_ID": "x", "CHAT_OIDC_CLIENT_SECRET": identity.SecretMask}},
		"its entries gone": {Env: map[string]string{"KEEP": "1"}},
		"its domain":       {Domain: ptr("talk.example.com")},
	} {
		_, err := c.UpdateService(ctx, w.chat.ID, patch)
		if !errors.Is(err, ErrInvalid) || !strings.Contains(err.Error(), "sign-in") {
			t.Errorf("changing %s = %v", name, err)
		}
	}
	if _, err := c.updateService(ctx, w.chat.ID, ServicePatch{Env: map[string]string{"KEEP": "2", "CHAT_OIDC_ISSUER": w.issuer,
		"CHAT_OIDC_CLIENT_ID": "chat", "CHAT_OIDC_CLIENT_SECRET": identity.SecretMask}, Secrets: []string{"CHAT_OIDC_CLIENT_SECRET"}}); err != nil {
		t.Errorf("changing another entry: %v", err)
	}
	err = c.DeleteService(ctx, w.kipitid.ID, "kipitid")
	if !errors.Is(err, ErrInvalid) || !strings.Contains(err.Error(), "chat") {
		t.Errorf("deleting the provider in use = %v", err)
	}

	// A kipit app holds kipitid's people and won't start without it: unlinking it is refused, unless forced.
	err = c.UnlinkSignIn(ctx, w.chat.ID, false)
	isErr(t, "unlinking a kipit app", err, ErrInvalid)
	if app, _ := c.store.GetService(ctx, w.chat.ID); len(w.idp.clients) != 1 || app.Env["CHAT_OIDC_CLIENT_ID"] != "chat" {
		t.Errorf("after a refused unlink: kipitid has %v, the app %v", w.idp.clients, app.Env)
	}
	if err := c.UnlinkSignIn(ctx, w.chat.ID, true); err != nil {
		t.Fatal(err)
	}
	if len(w.idp.clients) != 0 {
		t.Errorf("kipitid kept %v", w.idp.clients)
	}
	app, _ = c.store.GetService(ctx, w.chat.ID)
	if len(app.Env) != 1 || len(app.Secrets) != 0 {
		t.Errorf("app after unlinking: %v %v", app.Env, app.Secrets)
	}
	isErr(t, "unlinking again", c.UnlinkSignIn(ctx, w.chat.ID, false), domain.ErrNotFound)

	// Any OpenID Connect app: its redirect URI from its callback; a taken client ID gets the next one.
	w.idp.clients["chat"] = map[string]any{}
	req := kipitRequest(w.kipitid.ID)
	req.Profile, req.Callback = "oidc", "/login/generic_oauth"
	if v, err := c.LinkSignIn(ctx, w.chat.ID, req); err != nil || v.ClientID != "chat-2" {
		t.Fatalf("oidc link = %+v, %v", v, err)
	}
	if got := w.idp.clients["chat-2"]; got["redirectURIs"].([]any)[0] != "https://chat.example.com/login/generic_oauth" {
		t.Errorf("asked kipitid for %v", got)
	}
}

// Requests that make no sense, apps that can't sign in and providers that aren't are refused before kipitid is
// asked anything.
func TestSignInRefusals(t *testing.T) {
	ctx := identity.WithActor(context.Background(), identity.Actor{Kind: "user", Name: "root", Role: domain.RoleAdmin})
	w := newSignInWorld(t)
	c := w.c
	nodomain, _ := c.store.CreateService(ctx, domain.Service{ProjectID: w.appsPrj.ID, ServerID: domain.LocalServerID, Name: "bare",
		Kind: domain.ServiceKindApp, Image: "x"})
	db, _ := c.store.CreateService(ctx, domain.Service{ProjectID: w.appsPrj.ID, ServerID: domain.LocalServerID, Name: "db",
		Kind: domain.ServiceKindPostgres, Image: "postgres"})
	for name, tc := range map[string]struct {
		app  string
		edit func(*SignInRequest)
	}{
		"a bad profile":         {w.chat.ID, func(r *SignInRequest) { r.Profile = "saml" }},
		"oidc without callback": {w.chat.ID, func(r *SignInRequest) { r.Profile = "oidc" }},
		"oidc, a URL callback":  {w.chat.ID, func(r *SignInRequest) { r.Profile, r.Callback = "oidc", "https://x/cb" }},
		"a bad env name":        {w.chat.ID, func(r *SignInRequest) { r.SecretEnv = "1X" }},
		"the same entry twice":  {w.chat.ID, func(r *SignInRequest) { r.SecretEnv = r.IssuerEnv }},
		"only, without entry":   {w.chat.ID, func(r *SignInRequest) { r.Only = true }},
		"only, no value":        {w.chat.ID, func(r *SignInRequest) { r.OnlyEnv = "CHAT_LOCAL_LOGIN" }},
		"only, the issuer's":    {w.chat.ID, func(r *SignInRequest) { r.OnlyEnv = r.IssuerEnv + "=false" }},
		"not a provider":        {w.chat.ID, func(r *SignInRequest) { r.ProviderID = nodomain.ID }},
		"an unknown provider":   {w.chat.ID, func(r *SignInRequest) { r.ProviderID = "nope" }},
		"an app with no domain": {nodomain.ID, func(*SignInRequest) {}},
		"a database":            {db.ID, func(*SignInRequest) {}},
	} {
		r := kipitRequest(w.kipitid.ID)
		tc.edit(&r)
		_, err := c.LinkSignIn(ctx, tc.app, r)
		isErr(t, name, err, ErrInvalid)
	}
	if len(w.idp.clients) != 0 {
		t.Errorf("kipitid was asked: %v", w.idp.clients)
	}

	// A member who may change chat's env but not read kipitid's sees no provider and can't link to it.
	member := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "alice", Role: domain.RoleMember,
		Grants: map[string][]string{w.appsPrj.ID: {string(identity.PermView), string(identity.PermEnv)}}})
	if ps, err := c.SignInProviders(member); err != nil || len(ps) != 0 {
		t.Errorf("member's providers = %+v, %v", ps, err)
	}
	_, err := c.LinkSignIn(member, w.chat.ID, kipitRequest(w.kipitid.ID))
	isErr(t, "member linking to a provider they can't see", err, domain.ErrNotFound)
	_, err = c.FindSignInProvider(member, "world/kipitid")
	isErr(t, "member finding it", err, domain.ErrNotFound)
	// With the sign-in providers, they need nothing on kipitid's project: they see it, the apps they may see, and link.
	linker := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "carol", Role: domain.RoleMember, Features: []string{string(identity.FeatureSignIn)},
		Grants: map[string][]string{w.appsPrj.ID: {string(identity.PermView), string(identity.PermEnv)}}})
	if _, err := c.LinkSignIn(linker, w.chat.ID, kipitRequest(w.kipitid.ID)); err != nil {
		t.Fatalf("linking with the feature = %v", err)
	}
	if ps, err := c.SignInProviders(linker); err != nil || len(ps) != 1 || len(ps[0].Apps) != 1 {
		t.Errorf("providers with the feature = %+v, %v", ps, err)
	}
	stranger := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "dan", Role: domain.RoleMember, Features: []string{string(identity.FeatureSignIn)}})
	if ps, err := c.SignInProviders(stranger); err != nil || len(ps) != 1 || len(ps[0].Apps) != 0 {
		t.Errorf("providers of someone seeing no app = %+v, %v", ps, err)
	}
	if err := c.UnlinkSignIn(linker, w.chat.ID, true); err != nil {
		t.Fatal(err)
	}
	// Without the env permission on chat itself.
	viewer := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "bob", Role: domain.RoleMember,
		Grants: map[string][]string{w.appsPrj.ID: {string(identity.PermView)}, w.world.ID: {string(identity.PermEnv)}}})
	_, err = c.LinkSignIn(viewer, w.chat.ID, kipitRequest(w.kipitid.ID))
	isErr(t, "viewer linking", err, identity.ErrForbidden)
	_, err = c.SignInOf(viewer, w.chat.ID)
	isErr(t, "viewer reading the link", err, identity.ErrForbidden)
	isErr(t, "viewer unlinking", c.UnlinkSignIn(viewer, w.chat.ID, false), identity.ErrForbidden)

	// A provider with no secret set.
	delete(w.kipitid.Env, provisionSecret)
	w.kipitid.Env["X"] = "1"
	if _, err := c.store.UpdateService(ctx, w.kipitid); err != nil {
		t.Fatal(err)
	}
	if ps, _ := c.SignInProviders(ctx); len(ps) != 0 {
		t.Errorf("a kipitid without %s listed: %+v", provisionSecret, ps)
	}
}

// kipitid down: linking fails and changes nothing; unlinking fails and keeps the link; deleting the app goes on,
// leaving the client there.
func TestSignInProviderDown(t *testing.T) {
	ctx := identity.WithActor(context.Background(), identity.Actor{Kind: "user", Name: "root", Role: domain.RoleAdmin})
	w := newSignInWorld(t)
	c := w.c
	w.idp.down = true
	if _, err := c.LinkSignIn(ctx, w.chat.ID, kipitRequest(w.kipitid.ID)); err == nil {
		t.Fatal("link with kipitid down: no error")
	}
	if app, _ := c.store.GetService(ctx, w.chat.ID); len(app.Env) != 1 {
		t.Errorf("env changed: %v", app.Env)
	}
	if v, _ := c.SignInOf(ctx, w.chat.ID); v != nil {
		t.Errorf("a link kept: %+v", v)
	}

	w.idp.down = false
	req := kipitRequest(w.kipitid.ID)
	req.Profile, req.Callback = "oidc", "/cb"
	if _, err := c.LinkSignIn(ctx, w.chat.ID, req); err != nil {
		t.Fatal(err)
	}
	w.idp.down = true
	if err := c.UnlinkSignIn(ctx, w.chat.ID, false); err == nil {
		t.Fatal("unlink with kipitid down: no error")
	}
	if app, _ := c.store.GetService(ctx, w.chat.ID); app.Env["CHAT_OIDC_CLIENT_ID"] != "chat" {
		t.Errorf("env changed: %v", app.Env)
	}
	// Gone for good: force unlinks without it.
	if err := c.UnlinkSignIn(ctx, w.chat.ID, true); err != nil {
		t.Fatal(err)
	}
	if app, _ := c.store.GetService(ctx, w.chat.ID); len(app.Env) != 1 {
		t.Errorf("env after a forced unlink: %v", app.Env)
	}
}

func isErr(t *testing.T, what string, err, want error) {
	t.Helper()
	if !errors.Is(err, want) {
		t.Errorf("%s = %v, want %v", what, err, want)
	}
}

// Templates call their app's service "app": its client takes the project's name, or kipitid would list app, app-2…
func TestSignInClientName(t *testing.T) {
	ctx := context.Background()
	w := newSignInWorld(t)
	app, err := w.c.store.CreateService(ctx, domain.Service{ProjectID: w.appsPrj.ID, ServerID: domain.LocalServerID, Name: "app",
		Kind: domain.ServiceKindApp, Image: "kipitchat", Domain: "app.example.com", Port: 8080, Replicas: 1})
	if err != nil {
		t.Fatal(err)
	}
	if v, err := w.c.LinkSignIn(ctx, app.ID, kipitRequest(w.kipitid.ID)); err != nil || v.ClientID != "apps" || w.idp.clients["apps"]["name"] != "apps" {
		t.Errorf("link = %+v, %v, kipitid has %v", v, err, w.idp.clients)
	}
}

// The provider can be the only way in: the link sets the app's entry for it, which stays the person's to change, and
// unlinking removes it however it was set, or the app would be left with no way in.
func TestSignInOnly(t *testing.T) {
	ctx := context.Background()
	for name, only := range map[string]bool{"set by the link": true, "set later": false} {
		w := newSignInWorld(t)
		c := w.c
		req := kipitRequest(w.kipitid.ID)
		req.OnlyEnv, req.Only = "CHAT_LOCAL_LOGIN=false", only
		if v, err := c.LinkSignIn(ctx, w.chat.ID, req); err != nil || v.OnlyEnv != req.OnlyEnv {
			t.Fatalf("%s: link = %+v, %v", name, v, err)
		}
		app, _ := c.store.GetService(ctx, w.chat.ID)
		if v, set := app.Env["CHAT_LOCAL_LOGIN"]; set != only || only && v != "false" {
			t.Errorf("%s: env after linking %v", name, app.Env)
		}
		env := maps.Clone(app.Env)
		env["CHAT_LOCAL_LOGIN"] = "false"
		if _, err := c.updateService(ctx, w.chat.ID, ServicePatch{Env: env, Secrets: app.Secrets}); err != nil {
			t.Fatalf("%s: changing it: %v", name, err)
		}
		if err := c.UnlinkSignIn(ctx, w.chat.ID, true); err != nil {
			t.Fatal(err)
		}
		if app, _ = c.store.GetService(ctx, w.chat.ID); len(app.Env) != 1 {
			t.Errorf("%s: env after unlinking %v", name, app.Env)
		}
	}
}

// The map says what an app signs in with, unless the caller can't see the provider's project.
func TestSignInTopology(t *testing.T) {
	ctx := context.Background()
	w := newSignInWorld(t)
	if _, err := w.c.LinkSignIn(ctx, w.chat.ID, kipitRequest(w.kipitid.ID)); err != nil {
		t.Fatal(err)
	}
	svcs, err := w.c.store.ListAllServices(ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := TopoSignIn{ID: w.kipitid.ID, Name: "kipitid", ProjectName: "world"}
	if got, err := w.c.topoSignIns(ctx, svcs); err != nil || len(got) != 1 || *got[w.chat.ID] != want {
		t.Errorf("sign-ins = %v, %v", got, err)
	}
	outsider := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "bob", Role: domain.RoleMember,
		Grants: map[string][]string{w.appsPrj.ID: {string(identity.PermView)}}})
	if got, err := w.c.topoSignIns(outsider, svcs); err != nil || len(got) != 0 {
		t.Errorf("by someone who can't see the provider = %v, %v", got, err)
	}
	linker := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "carol", Role: domain.RoleMember, Features: []string{string(identity.FeatureSignIn)},
		Grants: map[string][]string{w.appsPrj.ID: {string(identity.PermView)}}})
	if got, err := w.c.topoSignIns(linker, svcs); err != nil || len(got) != 1 {
		t.Errorf("by someone who may link to it = %v, %v", got, err)
	}
}

// Deleting services: refused while an app staying signs in with one; the clients of the apps deleted go only once the
// returned func is called, and a provider down doesn't fail it.
func TestSignInCleanup(t *testing.T) {
	ctx := identity.WithActor(context.Background(), identity.Actor{Kind: "user", Name: "root", Role: domain.RoleAdmin})
	w := newSignInWorld(t)
	c := w.c
	if _, err := c.LinkSignIn(ctx, w.chat.ID, kipitRequest(w.kipitid.ID)); err != nil {
		t.Fatal(err)
	}
	_, err := c.SignInCleanup(ctx, w.kipitid)
	if !errors.Is(err, ErrInvalid) || !strings.Contains(err.Error(), "chat") {
		t.Errorf("deleting the provider = %v", err)
	}
	outsider := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "bob", Role: domain.RoleMember,
		Grants: map[string][]string{w.world.ID: {string(identity.PermView), string(identity.PermDelete)}}})
	if _, err := c.SignInCleanup(outsider, w.kipitid); !errors.Is(err, ErrInvalid) || strings.Contains(err.Error(), "chat") {
		t.Errorf("by someone who can't see the app = %v", err)
	}
	if done, err := c.SignInCleanup(ctx, w.kipitid, w.chat); err != nil {
		t.Errorf("deleting both = %v", err)
	} else if done(); len(w.idp.clients) != 1 {
		t.Error("a provider going too was called")
	}
	done, err := c.SignInCleanup(ctx, w.chat)
	if err != nil || len(w.idp.clients) != 1 {
		t.Fatalf("before the app is gone = %v, kipitid has %v", err, w.idp.clients)
	}
	if err := c.store.DeleteService(ctx, w.chat.ID); err != nil {
		t.Fatal(err)
	}
	w.idp.down = true
	done()
	w.idp.down = false
	if done(); len(w.idp.clients) != 0 {
		t.Errorf("kipitid kept %v", w.idp.clients)
	}
}

func ptr[T any](v T) *T { return &v }
