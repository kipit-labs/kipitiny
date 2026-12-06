package http

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// A member with the env permission links an app to the kipitid of the same project, reads the link from both sides
// and unlinks it, over HTTP with a token.
func TestSignInRoutes(t *testing.T) {
	t.Setenv("DOCKER_HOST", "unix:///nonexistent/docker.sock")
	ctx := context.Background()
	m := newMembers(t)
	clients, access := map[string]bool{}, `{"restricted":false}`
	idp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "POST":
			clients["chat"] = true
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"clientId":"chat","clientSecret":"s"}`))
		case "GET":
			if strings.HasSuffix(r.URL.Path, "/groups") {
				_, _ = w.Write([]byte(`["family"]`))
				return
			}
			_, _ = w.Write([]byte(access))
		case "PUT":
			b, _ := io.ReadAll(r.Body)
			access = string(b)
		case "DELETE":
			delete(clients, strings.TrimPrefix(r.URL.Path, "/api/provision/clients/"))
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	t.Cleanup(idp.Close)
	shop := m.shop[identity.IDProject]
	provider, err := m.st.CreateService(ctx, domain.Service{ProjectID: shop, ServerID: domain.LocalServerID, Name: "id", Kind: domain.ServiceKindApp,
		Image: "kipitid", Env: map[string]string{"KIPITID_APP_URL": idp.URL, "KIPITID_PROVISION_SECRET": "key"}})
	if err != nil {
		t.Fatal(err)
	}
	app, err := m.st.CreateService(ctx, domain.Service{ProjectID: shop, ServerID: domain.LocalServerID, Name: "chat", Kind: domain.ServiceKindApp,
		Image: "kipitchat", Domain: "chat.example.com", Port: 8080})
	if err != nil {
		t.Fatal(err)
	}
	tok := m.token(t, identity.PermView, identity.PermEnv)
	srv := httptest.NewServer(m.api)
	t.Cleanup(srv.Close)
	do := func(method, path, body string, want int, out any) {
		t.Helper()
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		if res.StatusCode != want {
			t.Fatalf("%s %s = %d %s, want %d", method, path, res.StatusCode, b, want)
		}
		if out != nil {
			if err := json.Unmarshal(b, out); err != nil {
				t.Fatal(err)
			}
		}
	}

	var ps []struct{ ID, Issuer string }
	do("GET", "/api/sign-in-providers", "", 200, &ps)
	if len(ps) != 1 || ps[0].ID != provider.ID || ps[0].Issuer != idp.URL {
		t.Fatalf("providers = %+v", ps)
	}
	link := `{"providerId":"` + provider.ID + `","profile":"kipit","issuerEnv":"I","clientIdEnv":"C","secretEnv":"S","onlyEnv":"L=false","only":true}`
	do("PUT", "/api/services/"+app.ID+"/sign-in", `{"providerId":"`+provider.ID+`","profile":"saml"}`, 400, nil)
	var v struct{ ClientID, OnlyEnv string }
	do("PUT", "/api/services/"+app.ID+"/sign-in", link, 200, &v)
	if v.ClientID != "chat" || v.OnlyEnv != "L=false" || !clients["chat"] {
		t.Errorf("link = %+v, kipitid has %v", v, clients)
	}
	do("PUT", "/api/services/"+app.ID+"/sign-in", link, 409, nil)
	var got struct {
		SignIn *struct{ ClientIDEnv string }
	}
	do("GET", "/api/services/"+app.ID+"/sign-in", "", 200, &got)
	if got.SignIn == nil || got.SignIn.ClientIDEnv != "C" {
		t.Errorf("get = %+v", got)
	}
	var linked []struct{ Apps []struct{ Name string } }
	do("GET", "/api/sign-in-providers", "", 200, &linked)
	if len(linked) != 1 || len(linked[0].Apps) != 1 || linked[0].Apps[0].Name != "chat" {
		t.Errorf("providers = %+v", linked)
	}
	var groups []string
	do("GET", "/api/sign-in-providers/"+provider.ID+"/groups", "", 200, &groups)
	if len(groups) != 1 || groups[0] != "family" {
		t.Errorf("groups = %v", groups)
	}
	do("GET", "/api/sign-in-providers/"+app.ID+"/groups", "", 400, nil)
	var who struct {
		Restricted    bool
		AllowedGroups []string
	}
	do("GET", "/api/services/"+app.ID+"/sign-in/access", "", 200, &who)
	if who.Restricted || who.AllowedGroups == nil {
		t.Errorf("access = %+v", who)
	}
	do("PUT", "/api/services/"+app.ID+"/sign-in/access", `{"restricted":true,"allowedGroups":["work"]}`, 400, nil)
	do("PUT", "/api/services/"+app.ID+"/sign-in/access", `{"restricted":true,"allowedGroups":["family"]}`, 204, nil)
	do("GET", "/api/services/"+app.ID+"/sign-in/access", "", 200, &who)
	if !who.Restricted || len(who.AllowedGroups) != 1 {
		t.Errorf("access after = %+v", who)
	}
	do("DELETE", "/api/services/"+app.ID+"/sign-in", "", 400, nil) // a kipit app: only forced
	do("DELETE", "/api/services/"+app.ID+"/sign-in?force=true", "", 204, nil)
	do("GET", "/api/services/"+app.ID+"/sign-in/access", "", 404, nil)
	do("GET", "/api/services/"+app.ID+"/sign-in", "", 200, &got)
	if got.SignIn != nil || len(clients) != 0 {
		t.Errorf("after unlinking: %+v, kipitid has %v", got, clients)
	}
	do("DELETE", "/api/services/"+app.ID+"/sign-in", "", 404, nil)
}
