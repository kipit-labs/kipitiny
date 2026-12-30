package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

func TestAuthStateSSORequired(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	if _, err := c.store.CreateUser(ctx, domain.User{Username: "admin", Role: domain.RoleAdmin}); err != nil {
		t.Fatal(err)
	}
	if st, err := c.AuthState(ctx, ""); err != nil || st.SetupRequired || st.SSORequired {
		t.Fatalf("before: %+v %v", st, err)
	}
	if err := c.store.SetSetting(ctx, "sso_required", "true"); err != nil {
		t.Fatal(err)
	}
	if st, _ := c.AuthState(ctx, ""); !st.SSORequired || st.SSO == nil {
		t.Errorf("signed out, SSO required: %+v", st)
	}
}

// The signed-in user's avatar comes from their id at kipitid, never from their subject at another provider.
func TestAuthStateAvatarID(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{SetupToken: "setup"})
	if err := c.InitAuth(ctx); err != nil {
		t.Fatal(err)
	}
	u, session, err := c.Setup(ctx, "setup", "ana", "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	link := func(name, subject string, discovery map[string]any) (*httptest.Server, domain.SSOIdentity) {
		t.Helper()
		var srv *httptest.Server
		srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			doc := map[string]any{"issuer": srv.URL}
			for k, v := range discovery {
				doc[k] = v
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(doc)
		}))
		t.Cleanup(srv.Close)
		p, err := c.store.CreateSSOProvider(ctx, domain.SSOProvider{Name: name, Issuer: srv.URL, ClientID: "client"})
		if err != nil {
			t.Fatal(err)
		}
		i, err := c.store.CreateSSOIdentity(ctx, domain.SSOIdentity{UserID: u.ID, ProviderID: p.ID, Subject: subject})
		if err != nil {
			t.Fatal(err)
		}
		return srv, i
	}
	check := func(when string, want any) {
		t.Helper()
		st, err := c.AuthState(ctx, session)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(st)
		var got struct{ User map[string]any }
		_ = json.Unmarshal(b, &got)
		if got.User["username"] != "ana" || got.User["avatarId"] != want {
			t.Errorf("%s: user = %v, want avatarId %v", when, got.User, want)
		}
	}

	kipitid := map[string]any{"kipitid_changes_endpoint": "https://id.example.com/api/v1/changes"}
	check("not linked", nil)
	link("Other", "ana@example.com", nil)
	check("another provider", nil)
	down, i := link("Down", "person-0", kipitid)
	down.Close()
	check("kipitid down", nil)
	if err := c.store.DeleteSSOIdentity(ctx, u.ID, i.ID); err != nil {
		t.Fatal(err)
	}
	_, i = link("kipitid", "person-1", kipitid)
	check("kipitid", "person-1")
	if err := c.UnlinkSSOIdentity(identity.WithActor(ctx, identity.Actor{Kind: "user", UserID: u.ID, Role: u.Role}), i.ID); err != nil {
		t.Fatal(err)
	}
	check("unlinked", nil)
}
