package kipitid

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// fake is a kipitid's provision API: secret "key"; status/answer set what it says to the next call.
func fake(t *testing.T, status int, answer string) (*Client, *[]map[string]any) {
	t.Helper()
	var got []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		call := map[string]any{"method": r.Method, "path": r.URL.Path, "auth": r.Header.Get("Authorization")}
		var body map[string]any
		if json.NewDecoder(r.Body).Decode(&body) == nil {
			call["body"] = body
		}
		got = append(got, call)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(answer))
	}))
	t.Cleanup(srv.Close)
	return New(srv.URL, "key"), &got
}

func TestCreateClient(t *testing.T) {
	ctx := context.Background()
	c, got := fake(t, http.StatusCreated, `{"clientId":"chat-2","clientSecret":"s3cret"}`)
	cl, err := c.CreateClient(ctx, domain.ClientRequest{Profile: "kipit", ClientID: "chat", Name: "chat", AppURL: "https://chat.example.com"})
	if err != nil || cl != (domain.OIDCClient{ID: "chat-2", Secret: "s3cret"}) {
		t.Fatalf("create = %+v, %v", cl, err)
	}
	want := map[string]any{"method": "POST", "path": "/api/provision/clients", "auth": "Bearer key",
		"body": map[string]any{"profile": "kipit", "clientId": "chat", "name": "chat", "appUrl": "https://chat.example.com"}}
	if !reflect.DeepEqual((*got)[0], want) {
		t.Errorf("sent %v", (*got)[0])
	}

	if _, err := c.CreateClient(ctx, domain.ClientRequest{Profile: "oidc", ClientID: "grafana", Name: "Grafana", AppURL: "https://g.example.com",
		RedirectURIs: []string{"https://g.example.com/login/generic_oauth"}}); err != nil {
		t.Fatal(err)
	}
	body := (*got)[1]["body"].(map[string]any)
	if body["appUrl"] != nil || !reflect.DeepEqual(body["redirectURIs"], []any{"https://g.example.com/login/generic_oauth"}) ||
		!reflect.DeepEqual(body["postLogoutRedirectURIs"], []any{"https://g.example.com/"}) {
		t.Errorf("oidc body %v", body)
	}
}

func TestDeleteClient(t *testing.T) {
	c, got := fake(t, http.StatusNoContent, "")
	if err := c.DeleteClient(context.Background(), "a b"); err != nil {
		t.Fatal(err)
	}
	if (*got)[0]["method"] != "DELETE" || (*got)[0]["path"] != "/api/provision/clients/a b" {
		t.Errorf("sent %v", (*got)[0])
	}
}

// kipitid's refusals become the manager's errors, saying what to do.
func TestErrors(t *testing.T) {
	for name, c := range map[string]struct {
		status int
		answer string
		want   error
	}{
		"no provision API": {404, `{"code":"not_found","error":"not found"}`, domain.ErrInvalid},
		"wrong secret":     {401, `{"code":"provision_refused","error":"…"}`, domain.ErrInvalid},
		"taken":            {409, `{"code":"client_taken","error":"an app already has this id"}`, domain.ErrConflict},
		"bad request":      {400, `{"code":"invalid_app_url","error":"an app's URL is https://<host>"}`, domain.ErrInvalid},
		"down":             {502, `bad gateway`, nil},
	} {
		cl, _ := fake(t, c.status, c.answer)
		_, err := cl.CreateClient(context.Background(), domain.ClientRequest{Profile: "kipit"})
		if err == nil || (c.want != nil && !errors.Is(err, c.want)) || (c.want == nil && errors.Is(err, domain.ErrInvalid)) {
			t.Errorf("%s: %v", name, err)
		}
	}
	// A DELETE's 404 is not "no provision API" (kipitid answers 204 for a client gone; 404 only when it's off).
	cl, _ := fake(t, 404, `{"code":"not_found","error":"not found"}`)
	if err := cl.DeleteClient(context.Background(), "x"); err == nil {
		t.Error("delete with the API off: no error")
	}
	followed := false
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { followed = true }))
	t.Cleanup(target.Close)
	redirect := httptest.NewServer(http.RedirectHandler(target.URL, http.StatusTemporaryRedirect))
	t.Cleanup(redirect.Close)
	if _, err := New(redirect.URL, "k").CreateClient(context.Background(), domain.ClientRequest{}); err == nil || followed {
		t.Errorf("a redirect: err = %v, followed = %v", err, followed)
	}
	if _, err := New("http://127.0.0.1:1", "k").CreateClient(context.Background(), domain.ClientRequest{}); err == nil {
		t.Error("kipitid unreachable: no error")
	}
}

// Who may sign in: sent with a client only when restricted (an older kipitid refuses fields it doesn't know), read
// from the client, changed on its own route.
func TestAccess(t *testing.T) {
	ctx := context.Background()
	c, got := fake(t, http.StatusOK, `{"id":"chat","restricted":true,"allowedGroups":["family"],"name":"chat"}`)
	family := domain.SignInAccess{Restricted: true, AllowedGroups: []string{"family"}}
	if a, err := c.Access(ctx, "chat"); err != nil || !reflect.DeepEqual(a, family) {
		t.Errorf("access = %+v, %v", a, err)
	}
	if err := c.SetAccess(ctx, "chat", family); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"method": "PUT", "path": "/api/provision/clients/chat/access", "auth": "Bearer key",
		"body": map[string]any{"restricted": true, "allowedGroups": []any{"family"}}}
	if !reflect.DeepEqual((*got)[1], want) {
		t.Errorf("sent %v", (*got)[1])
	}
	if _, err := c.CreateClient(ctx, domain.ClientRequest{Profile: "kipit", Access: family}); err != nil {
		t.Fatal(err)
	}
	if body := (*got)[2]["body"].(map[string]any); body["restricted"] != true || !reflect.DeepEqual(body["allowedGroups"], []any{"family"}) {
		t.Errorf("a restricted client: %v", body)
	}

	c, got = fake(t, http.StatusOK, `["family","friends"]`)
	if gs, err := c.Groups(ctx); err != nil || !reflect.DeepEqual(gs, []string{"family", "friends"}) || (*got)[0]["path"] != "/api/provision/groups" {
		t.Errorf("groups = %v, %v, asked %v", gs, err, *got)
	}
	c, _ = fake(t, http.StatusNotFound, `{"code":"not_found","error":"not found"}`)
	if _, err := c.Groups(ctx); !errors.Is(err, domain.ErrInvalid) || !strings.Contains(err.Error(), "update it") {
		t.Errorf("groups of an older kipitid: %v", err)
	}
	// A route kipitid doesn't have asks for a session before anything else.
	old, _ := fake(t, http.StatusUnauthorized, `{"code":"signed_out","error":"sign in first"}`)
	if _, err := old.Groups(ctx); !errors.Is(err, domain.ErrInvalid) || !strings.Contains(err.Error(), "update it") {
		t.Errorf("a kipitid without the route: %v", err)
	}
	if _, err := old.CreateClient(ctx, domain.ClientRequest{Profile: "kipit"}); !errors.Is(err, domain.ErrInvalid) || !strings.Contains(err.Error(), "update it") {
		t.Errorf("a kipitid without the provision API: %v", err)
	}
	_, err := c.Access(ctx, "chat")
	for _, err := range []error{err, c.SetAccess(ctx, "chat", family)} {
		if !errors.Is(err, domain.ErrInvalid) || !strings.Contains(err.Error(), "link it again") {
			t.Errorf("a client gone at kipitid: %v", err)
		}
	}
}
