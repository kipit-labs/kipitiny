package deploy

import (
	"context"
	"errors"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

func TestShowSecret(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "shop"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.SetProjectEnv(ctx, p.ID, map[string]string{"HOST": "db", "PASS": "project-secret"}, []string{"PASS"}); err != nil {
		t.Fatal(err)
	}
	svc, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "web", Kind: domain.ServiceKindApp, Image: "nginx", Replicas: 1,
		Env: map[string]string{"TOKEN": "service-secret", "MODE": "prod"}, Secrets: []string{"TOKEN"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.SavePreviewSettings(ctx, domain.PreviewSettings{ProjectID: p.ID, Env: map[string]string{"PASS": "preview-secret"},
		Secrets: []string{"PASS"}, Inherit: []string{}}); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name, id, key, want, audited string
		show                         func(context.Context, string, string) (string, error)
	}{
		{"service", svc.ID, "TOKEN", "service-secret", "shop/web TOKEN", c.ServiceSecret},
		{"project", p.ID, "PASS", "project-secret", "shop PASS", c.ProjectSecret},
		{"previews", p.ID, "PASS", "preview-secret", "shop (previews) PASS", c.PreviewSecret},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got, err := tc.show(ctx, tc.id, tc.key); err != nil || got != tc.want {
				t.Fatalf("got %q, %v, want %q", got, err, tc.want)
			}
			log, err := c.store.ListAudit(ctx, domain.AuditFilter{Limit: 1})
			if err != nil || len(log) != 1 || log[0].Action != "show secret" || log[0].Target != tc.audited {
				t.Errorf("audit log: %+v, %v, want %q", log, err, tc.audited)
			}
			// Neither a name nobody saved, nor a variable: those are readable already.
			for _, key := range []string{"NOPE", "MODE", "HOST"} {
				if _, err := tc.show(ctx, tc.id, key); !errors.Is(err, domain.ErrNotFound) {
					t.Errorf("%s: got %v, want ErrNotFound", key, err)
				}
			}
		})
	}
}

// A secret renamed without its value would be saved as the mask itself, and the real value lost.
func TestMergeEnvRefusesStrayMask(t *testing.T) {
	old := map[string]string{"KEY": "k"}
	if env, _, err := mergeEnv(map[string]string{"RENAMED": identity.SecretMask}, []string{"RENAMED"}, old, []string{"KEY"}); !errors.Is(err, ErrInvalid) {
		t.Errorf("got %v, %v, want ErrInvalid", env, err)
	}
	// One already saved that way doesn't stop other changes.
	old = map[string]string{"LOST": identity.SecretMask}
	if _, _, err := mergeEnv(map[string]string{"LOST": identity.SecretMask, "A": "1"}, []string{}, old, nil); err != nil {
		t.Error(err)
	}
}
