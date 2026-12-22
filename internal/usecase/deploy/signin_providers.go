package deploy

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// provisionSecret is the env entry of a kipitid that lets the manager make its clients.
const provisionSecret = "KIPITID_PROVISION_SECRET"

// SetIdentityProviders sets how the manager reaches a provider: at baseURL, with its credential.
func (c *Deployer) SetIdentityProviders(f func(baseURL, secret string) domain.IdentityProvider) {
	c.newProvider = f
}

// providerKind is the kind of sign-in provider svc is, "" when none.
func providerKind(svc domain.Service) string {
	if svc.Kind == domain.ServiceKindApp && svc.Env[provisionSecret] != "" {
		return "kipitid"
	}
	return ""
}

// mayUseProvider fails unless the caller may link apps to a provider of project projectID: the manager reads its
// credential for them, so they hold the feature, or may read its env.
func mayUseProvider(ctx context.Context, projectID string) error {
	if identity.CheckFeature(ctx, identity.FeatureSignIn) == nil {
		return nil
	}
	return identity.Check(ctx, projectID, identity.PermEnv)
}

// SignInProviders lists the providers the caller may link apps to, with their apps.
func (c *Deployer) SignInProviders(ctx context.Context) ([]SignInProvider, error) {
	svcs, err := c.store.ListAllServices(ctx)
	if err != nil {
		return nil, err
	}
	links, err := c.store.ListSignIns(ctx, "")
	if err != nil {
		return nil, err
	}
	out := []SignInProvider{}
	if mayUseByHand(ctx) == nil {
		ps, err := c.store.ListSignInProviders(ctx)
		if err != nil {
			return nil, err
		}
		for _, p := range ps {
			view := byHandView(p)
			if view.Apps, err = c.signInApps(ctx, p.ID, links, svcs); err != nil {
				return nil, err
			}
			out = append(out, view)
		}
	}
	for _, s := range svcs {
		if providerKind(s) == "" || mayUseProvider(ctx, s.ProjectID) != nil {
			continue
		}
		p, _, err := c.providerView(ctx, s)
		if err != nil { // its password manager is down: the others still work
			c.log.Warn("sign-in: read a provider", "provider", s.Name, "err", err)
			continue
		}
		if p.preview { // a preview's copy of a provider signs in no app
			continue
		}
		if p.Apps, err = c.signInApps(ctx, s.ID, links, svcs); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, nil
}

// signInApps are the apps of svcs linked to provider providerID that the caller may see.
func (c *Deployer) signInApps(ctx context.Context, providerID string, links []domain.SignIn, svcs []domain.Service) ([]SignInApp, error) {
	var out []SignInApp
	for _, l := range links {
		i := slices.IndexFunc(svcs, func(s domain.Service) bool { return s.ID == l.ServiceID })
		if l.ProviderID != providerID || i < 0 || !identity.Visible(ctx, svcs[i].ProjectID) {
			continue
		}
		project, err := c.store.GetProject(ctx, svcs[i].ProjectID)
		if err != nil {
			return nil, err
		}
		out = append(out, SignInApp{SignIn: l, Name: svcs[i].Name, ProjectID: project.ID, ProjectName: project.Name})
	}
	return out, nil
}

// FindSignInProvider is the provider named ref (project/service, the name of one entered by hand, or its ID) among those the caller may link apps to.
func (c *Deployer) FindSignInProvider(ctx context.Context, ref string) (SignInProvider, error) {
	ps, err := c.SignInProviders(ctx)
	if err != nil {
		return SignInProvider{}, err
	}
	names := make([]string, len(ps))
	for i, p := range ps {
		names[i] = p.Name
		if !p.byHand() {
			names[i] = p.ProjectName + "/" + p.Name
		}
		if ref == p.ID || ref == names[i] {
			return p, nil
		}
	}
	if len(names) == 0 {
		return SignInProvider{}, fmt.Errorf("%w: no sign-in provider %s: you have none to link apps to", domain.ErrNotFound, ref)
	}
	return SignInProvider{}, fmt.Errorf("%w: no sign-in provider %s; there is %s", domain.ErrNotFound, ref, strings.Join(names, ", "))
}

// signInProvider is provider id, a service or one entered by hand.
func (c *Deployer) signInProvider(ctx context.Context, id string) (SignInProvider, error) {
	if p, err := c.store.GetSignInProvider(ctx, id); !errors.Is(err, domain.ErrNotFound) {
		return byHandView(p), err
	}
	s, err := c.store.GetService(ctx, id)
	if err != nil {
		return SignInProvider{}, err
	}
	view, _, err := c.providerView(ctx, s)
	return view, err
}

// providerView is provider p as listed, and its env resolved.
func (c *Deployer) providerView(ctx context.Context, p domain.Service) (SignInProvider, map[string]string, error) {
	project, err := c.store.GetProject(ctx, p.ProjectID)
	if err != nil {
		return SignInProvider{}, nil, err
	}
	env, err := c.resolvedEnv(ctx, project, p)
	if err != nil {
		return SignInProvider{}, nil, err
	}
	return SignInProvider{ID: p.ID, Name: p.Name, ProjectID: p.ProjectID, ProjectName: project.Name, Kind: providerKind(p),
		Issuer: strings.TrimSuffix(env["KIPITID_APP_URL"], "/"), preview: project.ParentID != ""}, env, nil
}

// resolvedEnv is svc's env with its references filled.
func (c *Deployer) resolvedEnv(ctx context.Context, project domain.Project, svc domain.Service) (map[string]string, error) {
	src, err := c.envSources(ctx, project, svc)
	if err != nil {
		return nil, err
	}
	return resolveEnv(svc.Env, src), nil
}

// identityProvider is how the manager calls provider id: one entered by hand is never called; a service, on this server, at its address on the proxy network; on
// another, at its public URL.
func (c *Deployer) identityProvider(ctx context.Context, id string) (domain.IdentityProvider, SignInProvider, error) {
	if p, err := c.store.GetSignInProvider(ctx, id); !errors.Is(err, domain.ErrNotFound) {
		return byHand{}, byHandView(p), err
	}
	p, err := c.store.GetService(ctx, id)
	if err != nil {
		return nil, SignInProvider{}, err
	}
	view, env, err := c.providerView(ctx, p)
	if err != nil {
		return nil, view, err
	}
	if view.Kind == "" || env[provisionSecret] == "" {
		return nil, view, fmt.Errorf("%w: %s isn't a sign-in provider: it has no %s", ErrInvalid, p.Name, provisionSecret)
	}
	if view.Issuer == "" {
		return nil, view, fmt.Errorf("%w: %s has no KIPITID_APP_URL, the issuer apps need", ErrInvalid, p.Name)
	}
	base := view.Issuer
	if p.ServerID == domain.LocalServerID && p.Port > 0 {
		cts, err := c.ServiceContainers(ctx, p)
		if err != nil {
			return nil, view, err
		}
		for _, ct := range cts {
			if ip := ct.Networks[domain.ProxyNetwork].IP; ct.State == domain.StateRunning && ip.IsValid() {
				base = "http://" + ip.String() + ":" + strconv.Itoa(p.Port)
				break
			}
		}
	}
	return c.newProvider(base, env[provisionSecret]), view, nil
}

// usableProvider is provider providerID, which the caller may link apps to.
func (c *Deployer) usableProvider(ctx context.Context, providerID string) (SignInProvider, error) {
	if p, err := c.store.GetSignInProvider(ctx, providerID); !errors.Is(err, domain.ErrNotFound) {
		return byHandView(p), errors.Join(err, mayUseByHand(ctx))
	}
	p, err := c.store.GetService(ctx, providerID)
	if errors.Is(err, domain.ErrNotFound) {
		return SignInProvider{}, fmt.Errorf("%w: no sign-in provider %s", ErrInvalid, providerID)
	} else if err != nil {
		return SignInProvider{}, err
	}
	if err := mayUseProvider(ctx, p.ProjectID); err != nil {
		return SignInProvider{}, err
	}
	if providerKind(p) == "" {
		return SignInProvider{}, fmt.Errorf("%w: %s isn't a sign-in provider: it has no %s", ErrInvalid, p.Name, provisionSecret)
	}
	return SignInProvider{ID: p.ID, Name: p.Name, Kind: providerKind(p)}, nil
}
