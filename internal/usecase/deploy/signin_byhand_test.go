package deploy

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// An app links to a provider entered by hand with the client the person made there: the manager asks the provider
// nothing, fills the entries, and forgets them when unlinking, without force.
func TestSignInByHand(t *testing.T) {
	ctx := identity.WithActor(context.Background(), identity.Actor{Kind: "user", Name: "root", Role: domain.RoleAdmin})
	w := newSignInWorld(t)
	c := w.c
	const issuer = "https://auth.example.com/application/o/chat/" // its slash is part of it
	p, err := c.store.CreateSignInProvider(ctx, domain.SignInProvider{Name: "Authentik", Issuer: issuer})
	if err != nil {
		t.Fatal(err)
	}
	req := kipitRequest(p.ID)
	req.Profile, req.Callback, req.ClientID, req.ClientSecret = "oidc", "/cb", "made-there", "its-secret"

	for name, edit := range map[string]func(*SignInRequest){
		"no client ID":      func(r *SignInRequest) { r.ClientID = "" },
		"no secret":         func(r *SignInRequest) { r.ClientSecret = "" },
		"two lines":         func(r *SignInRequest) { r.ClientSecret = "a\nb" },
		"as a kipit app":    func(r *SignInRequest) { r.Profile, r.Callback = "kipit", "" },
		"for some groups":   func(r *SignInRequest) { r.Restricted, r.AllowedGroups = true, []string{"family"} },
		"for admins only":   func(r *SignInRequest) { r.Restricted = true },
		"a client, kipitid": func(r *SignInRequest) { r.ProviderID = w.kipitid.ID },
	} {
		r := req
		edit(&r)
		_, err := c.LinkSignIn(ctx, w.chat.ID, r)
		isErr(t, name, err, ErrInvalid)
	}
	if err := c.CheckSignInInstall(ctx, p.ID, domain.SignInAccess{}); !errors.Is(err, ErrInvalid) || !strings.Contains(err.Error(), "install the app first") {
		t.Errorf("installing with it = %v", err)
	}

	// Without the feature, a member who may change the app's env has no such provider; with it they do.
	grants := map[string][]string{w.appsPrj.ID: {string(identity.PermView), string(identity.PermEnv)}}
	member := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "alice", Role: domain.RoleMember, Grants: grants})
	_, err = c.LinkSignIn(member, w.chat.ID, req)
	isErr(t, "a member without the feature", err, identity.ErrForbidden)
	if ps, _ := c.SignInProviders(member); len(ps) != 0 {
		t.Errorf("they see %+v", ps)
	}
	linker := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "carol", Role: domain.RoleMember, Features: []string{string(identity.FeatureSignIn)}, Grants: grants})
	_, err = c.AddSignInProvider(linker, "Mine", issuer)
	isErr(t, "a member adding a provider", err, identity.ErrForbidden)
	isErr(t, "a member deleting it", c.DeleteSignInProvider(linker, p.ID), identity.ErrForbidden)

	v, err := c.LinkSignIn(linker, w.chat.ID, req)
	if err != nil || v.ClientID != "made-there" || v.Provider.Name != "Authentik" || v.Provider.Kind != "oidc" {
		t.Fatalf("link = %+v, %v", v, err)
	}
	app, _ := c.store.GetService(ctx, w.chat.ID)
	if app.Env["CHAT_OIDC_ISSUER"] != issuer || app.Env["CHAT_OIDC_CLIENT_ID"] != "made-there" || app.Env["CHAT_OIDC_CLIENT_SECRET"] != "its-secret" || len(app.Secrets) != 1 {
		t.Errorf("app after linking: %v %v", app.Env, app.Secrets)
	}
	if v, err := c.SignInOf(ctx, w.chat.ID); err != nil || v == nil || v.Provider.Issuer != issuer {
		t.Errorf("its link = %+v, %v", v, err)
	}
	for _, ref := range []string{"Authentik", p.ID} {
		if got, err := c.FindSignInProvider(ctx, ref); err != nil || len(got.Apps) != 1 || got.Apps[0].Name != "chat" {
			t.Errorf("provider %s = %+v, %v", ref, got, err)
		}
	}
	svcs, _ := c.store.ListAllServices(ctx)
	if topo, err := c.topoSignIns(ctx, svcs); err != nil || topo[w.chat.ID] == nil || topo[w.chat.ID].Name != "Authentik" {
		t.Errorf("on the map: %+v, %v", topo, err)
	}
	if topo, _ := c.topoSignIns(member, svcs); topo[w.chat.ID] != nil {
		t.Errorf("a member without the feature sees %+v", topo[w.chat.ID])
	}
	isErr(t, "restricting it", c.SetSignInAccess(ctx, w.chat.ID, domain.SignInAccess{Restricted: true}), ErrInvalid)
	isErr(t, "deleting it in use", c.DeleteSignInProvider(ctx, p.ID), ErrInvalid)

	if err := c.UnlinkSignIn(ctx, w.chat.ID, false); err != nil {
		t.Fatal(err)
	}
	if app, _ = c.store.GetService(ctx, w.chat.ID); len(app.Env) != 1 || len(app.Secrets) != 0 {
		t.Errorf("app after unlinking: %v %v", app.Env, app.Secrets)
	}
	if err := c.DeleteSignInProvider(ctx, p.ID); err != nil {
		t.Error(err)
	}
	if len(w.idp.clients) != 0 {
		t.Errorf("kipitid was asked: %v", w.idp.clients)
	}
}
