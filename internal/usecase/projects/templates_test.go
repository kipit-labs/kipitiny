package projects

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

func TestInstallTemplateDryRun(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})

	// A new project: planned without being created.
	res, err := c.InstallTemplate(ctx, "beszel-hub", TemplateInstall{
		NewProject: &NewProject{Name: "beszel"}, Values: map[string]string{"DOMAIN": "beszel.example.com"}, DryRun: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(res.Plan.Create, []string{"hub"}) || res.ProjectID != "" {
		t.Fatalf("plan = %+v", res)
	}
	if ps, _ := c.store.ListProjects(ctx); len(ps) != 0 {
		t.Fatal("dry run created a project")
	}

	// Defaults fill what isn't given; a published port and a DNS-only domain.
	res, err = c.InstallTemplate(ctx, "minecraft", TemplateInstall{
		NewProject: &NewProject{Name: "minecraft"}, Values: map[string]string{"EULA": "true", "DOMAIN": "mc.example.com"}, DryRun: true,
	})
	if err != nil || !slices.Equal(res.Plan.Create, []string{"server"}) {
		t.Fatalf("minecraft plan = %+v, %v", res, err)
	}
	if _, err := c.InstallTemplate(ctx, "minecraft", TemplateInstall{NewProject: &NewProject{Name: "minecraft"}, DryRun: true}); !errors.Is(err, ErrInvalid) {
		t.Errorf("EULA not accepted: %v", err)
	}

	// An existing project.
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "ops", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	res, err = c.InstallTemplate(ctx, "beszel-agent", TemplateInstall{ProjectID: p.ID, Values: map[string]string{"KEY": "ssh-ed25519 AAAA"}, DryRun: true})
	if err != nil || !slices.Equal(res.Plan.Create, []string{"agent"}) {
		t.Fatalf("plan = %+v, %v", res, err)
	}

	// Only adds: a service of the same name is refused, not changed.
	if _, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "agent", Kind: domain.ServiceKindApp, Image: "nginx:1", Replicas: 1}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.InstallTemplate(ctx, "beszel-agent", TemplateInstall{ProjectID: p.ID, Values: map[string]string{"KEY": "k"}, DryRun: true}); !errors.Is(err, ErrInvalid) {
		t.Errorf("name taken: %v", err)
	}

	for name, in := range map[string]TemplateInstall{
		"no input":       {NewProject: &NewProject{Name: "beszel"}, DryRun: true},
		"bad domain":     {NewProject: &NewProject{Name: "beszel"}, Values: map[string]string{"DOMAIN": "nope"}, DryRun: true},
		"bad name":       {NewProject: &NewProject{Name: "Beszel"}, Values: map[string]string{"DOMAIN": "beszel.example.com"}, DryRun: true},
		"both targets":   {ProjectID: p.ID, NewProject: &NewProject{Name: "beszel"}, Values: map[string]string{"DOMAIN": "beszel.example.com"}},
		"unknown server": {NewProject: &NewProject{Name: "beszel", ServerID: "01NOPE"}, Values: map[string]string{"DOMAIN": "beszel.example.com"}},
	} {
		if _, err := c.InstallTemplate(ctx, "beszel-hub", in); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	// Sign-in: only a template declaring oidc, with a provider the caller may link to.
	chat := map[string]string{"DOMAIN": "chat.example.com", "PUBLIC_IP": "203.0.113.1", "SETUP_TOKEN": "t"}
	app, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "web", Kind: domain.ServiceKindApp, Image: "nginx"})
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct{ tpl, signIn string }{
		"a template without oidc": {"beszel-hub", app.ID},
		"an unknown provider":     {"kipitchat", "01NOPE"},
		"not a provider":          {"kipitchat", app.ID},
	} {
		in := TemplateInstall{NewProject: &NewProject{Name: "chat"}, Values: chat, SignIn: tc.signIn, DryRun: true}
		if tc.tpl == "beszel-hub" {
			in.Values = map[string]string{"DOMAIN": "beszel.example.com"}
		}
		if _, err := c.InstallTemplate(ctx, tc.tpl, in); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	app.Env = map[string]string{"KIPITID_PROVISION_SECRET": "k", "KIPITID_APP_URL": "https://id.example.com"}
	if _, err := c.store.UpdateService(ctx, app); err != nil {
		t.Fatal(err)
	}
	if _, err := c.InstallTemplate(ctx, "kipitchat", TemplateInstall{NewProject: &NewProject{Name: "chat"}, Values: chat, SignIn: app.ID, DryRun: true}); err != nil {
		t.Errorf("a provider: %v", err)
	}
	if _, err := c.InstallTemplate(ctx, "kipitchat", TemplateInstall{NewProject: &NewProject{Name: "chat"}, Values: chat, SignIn: app.ID, DryRun: true,
		SignInAccess: domain.SignInAccess{AllowedGroups: []string{"family"}}}); !errors.Is(err, ErrInvalid) {
		t.Errorf("groups without restricting: %v", err)
	}
	// What only the app's own accounts need isn't asked when the provider is the only way in.
	noToken := map[string]string{"DOMAIN": "chat.example.com", "PUBLIC_IP": "203.0.113.1"}
	for only, want := range map[bool]error{true: nil, false: ErrInvalid} {
		in := TemplateInstall{NewProject: &NewProject{Name: "chat"}, Values: noToken, SignIn: app.ID, SignInOnly: only, DryRun: true}
		if _, err := c.InstallTemplate(ctx, "kipitchat", in); !errors.Is(err, want) {
			t.Errorf("no setup token, only %v: %v", only, err)
		}
	}
	if _, err := c.InstallTemplate(ctx, "kipitchat", TemplateInstall{NewProject: &NewProject{Name: "chat"}, Values: noToken, SignInOnly: true, DryRun: true}); !errors.Is(err, ErrInvalid) {
		t.Errorf("no setup token and no provider: %v", err)
	}
	// Into a project, the link needs its env permission, which planning the app's own env checks.
	other, err := c.store.CreateProject(ctx, domain.Project{Name: "other", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	member := identity.WithActor(ctx, identity.Actor{Kind: "user", Name: "bob", Role: domain.RoleMember, Grants: map[string][]string{
		p.ID: {string(identity.PermView), string(identity.PermEnv)}, other.ID: {string(identity.PermView), string(identity.PermSettings)}}})
	in := TemplateInstall{ProjectID: other.ID, Values: chat, SignIn: app.ID, DryRun: true}
	if _, err := c.InstallTemplate(member, "kipitchat", in); !errors.Is(err, identity.ErrForbidden) {
		t.Errorf("without env on the project: %v", err)
	}
	// A project holding a provider in use stays whole.
	linked, err := c.store.CreateService(ctx, domain.Service{ProjectID: other.ID, Name: "chat", Kind: domain.ServiceKindApp, Image: "nginx"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.CreateSignIn(ctx, domain.SignIn{ServiceID: linked.ID, ProviderID: app.ID, ClientID: "chat", Profile: "kipit",
		IssuerEnv: "I", ClientIDEnv: "C", SecretEnv: "S"}); err != nil {
		t.Fatal(err)
	}
	if err := c.RemoveProject(ctx, p); !errors.Is(err, ErrInvalid) {
		t.Errorf("deleting a project with a provider in use: %v", err)
	}
	if _, err := c.store.GetService(ctx, app.ID); err != nil {
		t.Errorf("the provider after a refused deletion: %v", err)
	}
	if _, err := c.InstallTemplate(ctx, "nope", TemplateInstall{ProjectID: p.ID}); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("unknown template: %v", err)
	}
}
