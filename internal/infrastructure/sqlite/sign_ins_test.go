package sqlite

import (
	"context"
	"errors"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// A link round-trips, lists by provider, is one per app, and goes with either service.
func TestSignIns(t *testing.T) {
	ctx := context.Background()
	s := open(t)
	p, _ := s.CreateProject(ctx, domain.Project{Name: "world"})
	svc := func(name string) domain.Service {
		t.Helper()
		v, err := s.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: name, Kind: domain.ServiceKindApp, Image: "nginx"})
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	id, chat, share := svc("kipitid"), svc("chat"), svc("share")

	link := domain.SignIn{ServiceID: chat.ID, ProviderID: id.ID, ClientID: "chat", Profile: "kipit", IssuerEnv: "I", ClientIDEnv: "C",
		SecretEnv: "S", OnlyEnv: "L=false", CreatedBy: "ana"}
	if _, err := s.CreateSignIn(ctx, link); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateSignIn(ctx, link); !errors.Is(err, domain.ErrConflict) {
		t.Errorf("a second link for the app = %v", err)
	}
	link.Profile = "saml"
	link.ServiceID = share.ID
	if _, err := s.CreateSignIn(ctx, link); err == nil {
		t.Error("an unknown profile is kept")
	}
	link.Profile = "oidc"
	if _, err := s.CreateSignIn(ctx, link); err != nil {
		t.Fatal(err)
	}
	got, err := s.GetSignIn(ctx, chat.ID)
	if err != nil || got.ClientID != "chat" || got.Profile != "kipit" || got.SecretEnv != "S" || got.OnlyEnv != "L=false" || got.CreatedBy != "ana" || got.CreatedAt.IsZero() {
		t.Errorf("get = %+v, %v", got, err)
	}
	if ls, err := s.ListSignIns(ctx, id.ID); err != nil || len(ls) != 2 {
		t.Errorf("by provider = %+v, %v", ls, err)
	}
	if ls, err := s.ListSignIns(ctx, chat.ID); err != nil || len(ls) != 0 {
		t.Errorf("by an app = %+v, %v", ls, err)
	}

	if err := s.DeleteSignIn(ctx, chat.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteSignIn(ctx, chat.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("delete again = %v", err)
	}
	if _, err := s.GetSignIn(ctx, chat.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("get deleted = %v", err)
	}
	// Deleting the provider drops its links.
	if err := s.DeleteService(ctx, id.ID); err != nil {
		t.Fatal(err)
	}
	if ls, err := s.ListSignIns(ctx, ""); err != nil || len(ls) != 0 {
		t.Errorf("after deleting the provider = %+v, %v", ls, err)
	}
}
