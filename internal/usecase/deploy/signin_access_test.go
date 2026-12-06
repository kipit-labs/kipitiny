package deploy

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// An app is linked for some groups only, then opened to everyone, and back: the provider keeps who may sign in.
func TestSignInAccess(t *testing.T) {
	root := identity.WithActor(context.Background(), identity.Actor{Kind: "user", Name: "root", Role: domain.RoleAdmin})
	w := newSignInWorld(t)
	c := w.c
	w.idp.groups = []string{"family", "friends"}
	only := func(groups ...string) domain.SignInAccess {
		return domain.SignInAccess{Restricted: true, AllowedGroups: groups}
	}
	if gs, err := c.SignInGroups(root, w.kipitid.ID); err != nil || !reflect.DeepEqual(gs, w.idp.groups) {
		t.Errorf("groups = %v, %v", gs, err)
	}
	_, err := c.SignInAccess(root, w.chat.ID)
	isErr(t, "access of an app not linked", err, domain.ErrNotFound)
	isErr(t, "changing it", c.SetSignInAccess(root, w.chat.ID, only("family")), domain.ErrNotFound)

	// Groups the provider doesn't have, or given without restricting, make no client.
	for name, a := range map[string]domain.SignInAccess{"an unknown group": only("family", "work"), "groups for everyone": {AllowedGroups: []string{"family"}}} {
		req := kipitRequest(w.kipitid.ID)
		req.SignInAccess = a
		_, err := c.LinkSignIn(root, w.chat.ID, req)
		isErr(t, name, err, ErrInvalid)
		if name == "an unknown group" && !strings.Contains(err.Error(), "family, friends") {
			t.Errorf("%s doesn't say which there are: %v", name, err)
		}
	}
	if len(w.idp.clients) != 0 {
		t.Fatalf("kipitid made %v", w.idp.clients)
	}

	req := kipitRequest(w.kipitid.ID)
	req.SignInAccess = only("family")
	if _, err := c.LinkSignIn(root, w.chat.ID, req); err != nil {
		t.Fatal(err)
	}
	linker := identity.Actor{Kind: "user", Name: "carol", Role: domain.RoleMember, Features: []string{string(identity.FeatureSignIn)},
		Grants: map[string][]string{w.appsPrj.ID: {string(identity.PermView), string(identity.PermEnv)}}}
	for _, want := range []domain.SignInAccess{only("family"), {AllowedGroups: []string{}}, only("family", "friends"), only()} {
		ctx := identity.WithActor(root, linker)
		if err := c.SetSignInAccess(ctx, w.chat.ID, want); err != nil {
			t.Fatalf("set %+v: %v", want, err)
		}
		if a, err := c.SignInAccess(ctx, w.chat.ID); err != nil || a.Restricted != want.Restricted || len(a.AllowedGroups) != len(want.AllowedGroups) {
			t.Errorf("access = %+v, %v, want %+v", a, err, want)
		}
	}
	isErr(t, "an unknown group later", c.SetSignInAccess(root, w.chat.ID, only("work")), ErrInvalid)

	// The app's env alone lets no one open it to more of the provider's people, nor read its groups.
	linker.Features = nil
	member := identity.WithActor(root, linker)
	isErr(t, "without the provider", c.SetSignInAccess(member, w.chat.ID, domain.SignInAccess{}), domain.ErrNotFound)
	_, err = c.SignInGroups(member, w.kipitid.ID)
	isErr(t, "its groups", err, domain.ErrNotFound)
	if a, err := c.SignInAccess(member, w.chat.ID); err != nil || !a.Restricted {
		t.Errorf("reading it = %+v, %v", a, err)
	}
	viewer := identity.WithActor(root, identity.Actor{Kind: "user", Name: "bob", Role: domain.RoleMember, Features: []string{string(identity.FeatureSignIn)},
		Grants: map[string][]string{w.appsPrj.ID: {string(identity.PermView)}}})
	isErr(t, "a viewer of the app", c.SetSignInAccess(viewer, w.chat.ID, domain.SignInAccess{}), identity.ErrForbidden)
	_, err = c.SignInAccess(viewer, w.chat.ID)
	isErr(t, "a viewer reading it", err, identity.ErrForbidden)

	w.idp.down = true
	if err := c.SetSignInAccess(root, w.chat.ID, domain.SignInAccess{}); err == nil || errors.Is(err, ErrInvalid) {
		t.Errorf("kipitid down: %v", err)
	}
}
