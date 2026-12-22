package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"path/filepath"
	"testing"

	"github.com/pressly/goose/v3"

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

// A provider entered by hand has a name of its own, takes links as a service does, and stays while an app uses it.
func TestSignInProviders(t *testing.T) {
	ctx := context.Background()
	s := open(t)
	p, err := s.CreateSignInProvider(ctx, domain.SignInProvider{Name: "Authentik", Issuer: "https://auth.example.com/"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateSignInProvider(ctx, domain.SignInProvider{Name: "Authentik", Issuer: "https://x"}); !errors.Is(err, domain.ErrConflict) {
		t.Errorf("the same name again = %v", err)
	}
	if ps, err := s.ListSignInProviders(ctx); err != nil || len(ps) != 1 || ps[0].Issuer != "https://auth.example.com/" {
		t.Errorf("list = %+v, %v", ps, err)
	}
	prj, _ := s.CreateProject(ctx, domain.Project{Name: "world"})
	app, err := s.CreateService(ctx, domain.Service{ProjectID: prj.ID, Name: "chat", Kind: domain.ServiceKindApp, Image: "nginx"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateSignIn(ctx, domain.SignIn{ServiceID: app.ID, ProviderID: p.ID, ClientID: "c", Profile: "oidc", IssuerEnv: "I", ClientIDEnv: "C", SecretEnv: "S"}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteSignInProvider(ctx, p.ID); !errors.Is(err, domain.ErrConflict) {
		t.Errorf("deleting it in use = %v", err)
	}
	if err := s.DeleteService(ctx, app.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteSignInProvider(ctx, p.ID); err != nil {
		t.Errorf("deleting it unused = %v", err)
	}
	if err := s.DeleteSignInProvider(ctx, p.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("deleting it again = %v", err)
	}
}

// Links made before providers could be entered by hand survive the migration, and going back drops only those to one.
func TestSignInProvidersMigration(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "k.db")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(ON)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	sub, _ := fs.Sub(migrations, "migrations")
	p, err := goose.NewProvider(goose.DialectSQLite3, db, sub)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 82); err != nil {
		t.Fatal(err)
	}
	exec := func(q string) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	row := func() (n int, only string) {
		t.Helper()
		if err := db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(MAX(only_env), '') FROM sign_ins`).Scan(&n, &only); err != nil {
			t.Fatal(err)
		}
		return n, only
	}
	exec(`INSERT INTO projects (id, name, server_id, created_at, updated_at) VALUES ('p', 'p', '` + domain.LocalServerID + `', '2026-01-01', '2026-01-01')`)
	for _, id := range []string{"id", "chat", "rss"} {
		exec(`INSERT INTO services (id, project_id, name, kind, image, server_id, created_at, updated_at) VALUES ('` + id + `', 'p', '` + id + `', 'app', 'x', '` + domain.LocalServerID + `', '2026-01-01', '2026-01-01')`)
	}
	exec(`INSERT INTO sign_ins VALUES ('chat', 'id', 'chat', 'kipit', 'I', 'C', 'S', 'ana', '2026-01-01T00:00:00Z', 'L=false')`)
	if _, err := p.UpTo(ctx, 83); err != nil {
		t.Fatal(err)
	}
	if n, only := row(); n != 1 || only != "L=false" {
		t.Errorf("after migrating: %d links, only %q", n, only)
	}
	exec(`INSERT INTO sign_in_providers VALUES ('hand', 'Authentik', 'https://a', '2026-01-01T00:00:00Z')`)
	exec(`INSERT INTO sign_ins VALUES ('rss', 'hand', 'rss', 'oidc', 'I', 'C', 'S', 'ana', '2026-01-01T00:00:00Z', '')`)
	if _, err := p.DownTo(ctx, 82); err != nil {
		t.Fatal(err)
	}
	if n, only := row(); n != 1 || only != "L=false" {
		t.Errorf("after going back: %d links, only %q", n, only)
	}
	if _, err := p.UpTo(ctx, 83); err != nil {
		t.Fatal(err)
	}
	exec(`DELETE FROM services WHERE id = 'id'`)
	if n, _ := row(); n != 0 {
		t.Errorf("deleting the provider service left %d links", n)
	}
}
