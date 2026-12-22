package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	moby "github.com/moby/moby/client"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// fakeKipitid is the outside service of the sign-in journey: a kipitid's provision API, for the secret "provision".
func fakeKipitid(t *testing.T) (url string, clients func() []string) {
	var mu sync.Mutex
	ids, access := []string{}, domain.SignInAccess{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer provision" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Method == http.MethodDelete {
			ids = ids[:0]
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/groups") {
			_ = json.NewEncoder(w).Encode([]string{"family", "friends"})
			return
		}
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(access)
			return
		}
		if r.Method == http.MethodPut {
			_ = json.NewDecoder(r.Body).Decode(&access)
			return
		}
		var req struct {
			ClientID, AppURL string
			RedirectURIs     []string
			domain.SignInAccess
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		access = req.SignInAccess
		ids = append(ids, req.ClientID+" "+strings.Join(append(req.RedirectURIs, req.AppURL), ""))
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]string{"clientId": req.ClientID, "clientSecret": "s3cret"})
	}))
	t.Cleanup(srv.Close)
	return srv.URL, func() []string {
		mu.Lock()
		defer mu.Unlock()
		return append([]string{}, ids...)
	}
}

func TestAPISignInLink(t *testing.T) {
	a := newTestApp(t)
	admin := a.admin(t)
	issuer, clients := fakeKipitid(t)
	id := admin.project("id")
	var provider service
	admin.do(http.MethodPost, "/api/projects/"+id.ID+"/services", map[string]any{"name": "app", "kind": "app", "image": "traefik/whoami:v1.10",
		"replicas": 1, "env": map[string]string{"KIPITID_PROVISION_SECRET": "provision", "KIPITID_APP_URL": issuer}}, &provider, http.StatusCreated)
	chat := admin.project("chat")
	app := admin.deployed(chat.ID, `{"name": "app", "kind": "app", "image": "traefik/whoami:v1.10", "port": 80, "replicas": 1,
		"domain": "chat.localhost", "healthcheck": {"test": ["NONE"]}}`)

	// env is what the running container has, once its deploy for a change is done.
	env := func(what string, want map[string]string) {
		t.Helper()
		eventually(t, what, 2*time.Minute, func() bool {
			var ds []struct{ Status string }
			admin.do(http.MethodGet, "/api/services/"+app.ID+"/deployments", nil, &ds, http.StatusOK)
			cts, err := a.dk.ListContainers(t.Context(), map[string]string{domain.LabelService: app.ID})
			if err != nil {
				t.Fatal(err)
			}
			// The replaced replica is kept, stopped, to roll back to.
			cts = slices.DeleteFunc(cts, func(c domain.Container) bool { return c.State != domain.StateRunning })
			if ds[0].Status == string(domain.DeploymentRunning) || len(cts) != 1 {
				return false
			}
			got := containerEnv(t, a, cts[0].ID)
			for k, v := range want {
				if got[k] != v {
					return false
				}
			}
			return true
		})
	}

	link := map[string]any{"providerId": provider.ID, "profile": "kipit", "issuerEnv": "ISSUER", "clientIdEnv": "CLIENT", "secretEnv": "SECRET",
		"onlyEnv": "LOCAL_LOGIN=false", "only": true, "restricted": true, "allowedGroups": []string{"family"}}
	// Whoever sets the app's environment links it once given the providers, without access to the provider's project.
	tokenID, token := admin.tokenFor(chat.ID, "env")
	member := a.withToken(t, token)
	member.do(http.MethodPut, "/api/services/"+app.ID+"/sign-in", link, nil, http.StatusNotFound)
	admin.do(http.MethodPut, "/api/tokens/"+tokenID, map[string]any{"name": "ci", "restricted": true, "features": []string{"sign-in-providers"},
		"grants": map[string][]string{chat.ID: {"env"}}}, nil, http.StatusOK)
	member.do(http.MethodPut, "/api/services/"+app.ID+"/sign-in", link, nil, http.StatusOK)
	if got := clients(); len(got) != 1 || got[0] != "chat https://chat.localhost" {
		t.Errorf("clients at the provider: %q", got)
	}
	env("the linked app redeployed", map[string]string{"ISSUER": issuer, "CLIENT": "chat", "SECRET": "s3cret", "LOCAL_LOGIN": "false"})
	// Linked for the family; its friends are let in later, without a redeploy.
	var who domain.SignInAccess
	member.do(http.MethodGet, "/api/services/"+app.ID+"/sign-in/access", nil, &who, http.StatusOK)
	if !who.Restricted || !slices.Equal(who.AllowedGroups, []string{"family"}) {
		t.Errorf("who may sign in: %+v", who)
	}
	var groups []string
	member.do(http.MethodGet, "/api/sign-in-providers/"+provider.ID+"/groups", nil, &groups, http.StatusOK)
	who.AllowedGroups = groups
	member.do(http.MethodPut, "/api/services/"+app.ID+"/sign-in/access", who, nil, http.StatusNoContent)
	member.do(http.MethodGet, "/api/services/"+app.ID+"/sign-in/access", nil, &who, http.StatusOK)
	if !slices.Equal(who.AllowedGroups, []string{"family", "friends"}) {
		t.Errorf("who may sign in after: %+v", who)
	}
	admin.do(http.MethodPut, "/api/services/"+app.ID+"/sign-in", link, nil, http.StatusConflict)
	admin.do(http.MethodPatch, "/api/services/"+app.ID, map[string]any{"env": map[string]string{}}, nil, http.StatusBadRequest)

	var providers []struct {
		ID   string
		Apps []struct{ ServiceID, ProjectName string }
	}
	admin.do(http.MethodGet, "/api/sign-in-providers", nil, &providers, http.StatusOK)
	if len(providers) != 1 || providers[0].ID != provider.ID || len(providers[0].Apps) != 1 || providers[0].Apps[0].ServiceID != app.ID || providers[0].Apps[0].ProjectName != "chat" {
		t.Errorf("the providers: %+v", providers)
	}
	admin.do(http.MethodDelete, "/api/services/"+provider.ID, nil, nil, http.StatusBadRequest) // an app signs in with it

	admin.do(http.MethodDelete, "/api/services/"+app.ID+"/sign-in", nil, nil, http.StatusBadRequest) // a kipit app: only forced
	admin.do(http.MethodDelete, "/api/services/"+app.ID+"/sign-in?force=true", nil, nil, http.StatusNoContent)
	if got := clients(); len(got) != 0 {
		t.Errorf("clients left at the provider: %q", got)
	}
	env("the unlinked app redeployed", map[string]string{"ISSUER": "", "CLIENT": "", "SECRET": "", "LOCAL_LOGIN": ""})

	// Any other app, with its callback instead of a profile kipitid knows: unlinked without force.
	link = map[string]any{"providerId": provider.ID, "profile": "oidc", "callback": "/oauth2/callback", "issuerEnv": "OIDC_URL", "clientIdEnv": "OIDC_ID", "secretEnv": "OIDC_SECRET"}
	admin.do(http.MethodPut, "/api/services/"+app.ID+"/sign-in", link, nil, http.StatusOK)
	if got := clients(); len(got) != 1 || got[0] != "chat https://chat.localhost/oauth2/callback" {
		t.Errorf("clients at the provider: %q", got)
	}
	env("the app linked as oidc redeployed", map[string]string{"OIDC_URL": issuer, "OIDC_ID": "chat", "OIDC_SECRET": "s3cret"})
	admin.do(http.MethodDelete, "/api/services/"+app.ID+"/sign-in", nil, nil, http.StatusNoContent)
	if got := clients(); len(got) != 0 {
		t.Errorf("clients left at the provider: %q", got)
	}
	env("the app unlinked again redeployed", map[string]string{"OIDC_URL": "", "OIDC_ID": "", "OIDC_SECRET": ""})
}

// An app signs in with a provider kipitiny doesn't run, by the client made there.
func TestAPISignInByHand(t *testing.T) {
	a := newTestApp(t)
	admin := a.admin(t)
	var issuer string
	idp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"issuer": issuer, "authorization_endpoint": issuer + "/auth", "token_endpoint": issuer + "/token", "jwks_uri": issuer + "/keys"})
	}))
	t.Cleanup(idp.Close)
	issuer = idp.URL
	var provider struct{ ID string }
	admin.do(http.MethodPost, "/api/sign-in-providers", map[string]any{"name": "Authentik", "issuer": issuer}, &provider, http.StatusCreated)
	app := admin.deployed(admin.project("rss").ID, `{"name": "app", "kind": "app", "image": "traefik/whoami:v1.10", "port": 80, "replicas": 1,
		"domain": "rss.localhost", "healthcheck": {"test": ["NONE"]}}`)
	deployed := func() {
		t.Helper()
		eventually(t, "the app's deploy is over", 2*time.Minute, func() bool {
			var ds []struct{ Status string }
			admin.do(http.MethodGet, "/api/services/"+app.ID+"/deployments", nil, &ds, http.StatusOK)
			return ds[0].Status == string(domain.DeploymentSucceeded)
		})
	}
	link := map[string]any{"providerId": provider.ID, "profile": "oidc", "callback": "/cb", "issuerEnv": "ISSUER", "clientIdEnv": "CLIENT", "secretEnv": "SECRET"}
	admin.do(http.MethodPut, "/api/services/"+app.ID+"/sign-in", link, nil, http.StatusBadRequest)
	link["clientId"], link["clientSecret"] = "made-there", "its-secret"
	admin.do(http.MethodPut, "/api/services/"+app.ID+"/sign-in", link, nil, http.StatusOK)
	eventually(t, "the app runs with the client made at the provider", 2*time.Minute, func() bool {
		cts, err := a.dk.ListContainers(t.Context(), map[string]string{domain.LabelService: app.ID})
		if err != nil {
			t.Fatal(err)
		}
		return slices.ContainsFunc(cts, func(c domain.Container) bool {
			env := containerEnv(t, a, c.ID)
			return c.State == domain.StateRunning && env["ISSUER"] == issuer && env["CLIENT"] == "made-there" && env["SECRET"] == "its-secret"
		})
	})
	admin.do(http.MethodDelete, "/api/sign-in-providers/"+provider.ID, nil, nil, http.StatusBadRequest)
	// The deploy holds the app until its replica has stayed up.
	deployed()
	admin.do(http.MethodDelete, "/api/services/"+app.ID+"/sign-in", nil, nil, http.StatusNoContent)
	admin.do(http.MethodDelete, "/api/sign-in-providers/"+provider.ID, nil, nil, http.StatusNoContent)
	deployed() // before the project goes
}

func containerEnv(t *testing.T, a *testApp, id string) map[string]string {
	t.Helper()
	res, err := a.dk.ContainerInspect(t.Context(), id, moby.ContainerInspectOptions{})
	if err != nil {
		t.Fatal(err)
	}
	env := map[string]string{}
	for _, e := range res.Container.Config.Env {
		k, v, _ := strings.Cut(e, "=")
		env[k] = v
	}
	return env
}
