package deploy

import (
	"context"
	"fmt"
	"net/http"
	"slices"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// ServiceSecret returns the stored value of a service's secret, which every
// other read masks: someone asked to see that one. The audit log says who.
func (c *Deployer) ServiceSecret(ctx context.Context, id, key string) (string, error) {
	svc, err := c.store.GetService(ctx, id)
	if err != nil {
		return "", err
	}
	p, err := c.store.GetProject(ctx, svc.ProjectID)
	if err != nil {
		return "", err
	}
	return c.showSecret(ctx, p.Name+"/"+svc.Name, key, svc.Env, svc.Secrets)
}

// ProjectSecret is ServiceSecret for a project's shared secrets.
func (c *Deployer) ProjectSecret(ctx context.Context, id, key string) (string, error) {
	p, err := c.store.GetProject(ctx, id)
	if err != nil {
		return "", err
	}
	return c.showSecret(ctx, p.Name, key, p.Env, p.Secrets)
}

// PreviewSecret is ServiceSecret for the secrets a project's previews get.
func (c *Deployer) PreviewSecret(ctx context.Context, id, key string) (string, error) {
	p, err := c.store.GetProject(ctx, id)
	if err != nil {
		return "", err
	}
	ps, err := c.PreviewSettings(ctx, id)
	if err != nil {
		return "", err
	}
	return c.showSecret(ctx, p.Name+" (previews)", key, ps.Env, ps.Secrets)
}

func (c *Deployer) showSecret(ctx context.Context, owner, key string, env map[string]string, secrets []string) (string, error) {
	v, ok := env[key]
	if !ok || !slices.Contains(secrets, key) {
		return "", fmt.Errorf("%w: no secret named %s", domain.ErrNotFound, key)
	}
	c.mgr.Audit(ctx, "show secret", owner+" "+key, http.StatusOK, nil)
	return v, nil
}
