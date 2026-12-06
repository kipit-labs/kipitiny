package deploy

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// Sign-in providers: an app signs in with an OpenID Connect provider the manager runs (kipitid for now). Linking makes
// the app's client at the provider and writes its issuer, client ID and secret into the app's env; unlinking deletes
// the client and the entries.

// SignInProvider is a service apps can sign in with.
type SignInProvider struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ProjectID   string `json:"projectId"`
	ProjectName string `json:"projectName"`
	Kind        string `json:"kind"`
	Issuer      string `json:"issuer"`
	// Apps sign in with it, those the caller may see; listed by SignInProviders only.
	Apps    []SignInApp `json:"apps,omitempty"`
	preview bool
}

// SignInRequest links an app: to which provider, as what, and the env entries to fill. Callback is where an oidc
// app's provider sends people back, a path on the app's URL; a kipit app's paths are known. OnlyEnv is the app's entry
// making the provider its only way in, as NAME=value, if it has one; Only sets it.
type SignInRequest struct {
	ProviderID  string `json:"providerId"`
	Profile     string `json:"profile"`
	Callback    string `json:"callback"`
	IssuerEnv   string `json:"issuerEnv"`
	ClientIDEnv string `json:"clientIdEnv"`
	SecretEnv   string `json:"secretEnv"`
	OnlyEnv     string `json:"onlyEnv"`
	Only        bool   `json:"only"`
}

// SignInView is an app's link, with its provider.
type SignInView struct {
	domain.SignIn
	Provider SignInProvider `json:"provider"`
}

// SignInApp is an app signing in with a provider.
type SignInApp struct {
	domain.SignIn
	Name        string `json:"name"`
	ProjectID   string `json:"projectId"`
	ProjectName string `json:"projectName"`
}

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

// FindSignInProvider is the provider named ref (project/service, or its ID) among those the caller may link apps to.
func (c *Deployer) FindSignInProvider(ctx context.Context, ref string) (SignInProvider, error) {
	ps, err := c.SignInProviders(ctx)
	if err != nil {
		return SignInProvider{}, err
	}
	names := make([]string, len(ps))
	for i, p := range ps {
		names[i] = p.ProjectName + "/" + p.Name
		if ref == p.ID || ref == names[i] {
			return p, nil
		}
	}
	if len(names) == 0 {
		return SignInProvider{}, fmt.Errorf("%w: no sign-in provider %s: you have none to link apps to", domain.ErrNotFound, ref)
	}
	return SignInProvider{}, fmt.Errorf("%w: no sign-in provider %s; there is %s", domain.ErrNotFound, ref, strings.Join(names, ", "))
}

func (c *Deployer) signInProvider(ctx context.Context, s domain.Service) (SignInProvider, error) {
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

// identityProvider is how the manager calls provider p: on this server, at its address on the proxy network; on
// another, at its public URL.
func (c *Deployer) identityProvider(ctx context.Context, p domain.Service) (domain.IdentityProvider, SignInProvider, error) {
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

// SignInOf is app serviceID's link, nil without one.
func (c *Deployer) SignInOf(ctx context.Context, serviceID string) (*SignInView, error) {
	app, err := c.store.GetService(ctx, serviceID)
	if err != nil {
		return nil, err
	}
	if err := identity.Check(ctx, app.ProjectID, identity.PermEnv); err != nil {
		return nil, err
	}
	link, err := c.store.GetSignIn(ctx, serviceID)
	if errors.Is(err, domain.ErrNotFound) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	p, err := c.store.GetService(ctx, link.ProviderID)
	if err != nil {
		return nil, err
	}
	view, err := c.signInProvider(ctx, p)
	return &SignInView{SignIn: link, Provider: view}, err
}

// LinkSignIn links app serviceID to req's provider and redeploys it.
func (c *Deployer) LinkSignIn(ctx context.Context, serviceID string, req SignInRequest) (SignInView, error) {
	unlock, err := c.mgr.LockService(serviceID)
	if err != nil {
		return SignInView{}, err
	}
	defer unlock()
	app, err := c.signInApp(ctx, serviceID)
	if err != nil {
		return SignInView{}, err
	}
	if _, err := c.store.GetSignIn(ctx, serviceID); err == nil {
		return SignInView{}, fmt.Errorf("%w: %s already signs in with a provider: unlink it first", domain.ErrConflict, app.Name)
	} else if !errors.Is(err, domain.ErrNotFound) {
		return SignInView{}, err
	}
	if err := req.check(); err != nil {
		return SignInView{}, err
	}
	if err := c.CheckSignInProvider(ctx, req.ProviderID); err != nil {
		return SignInView{}, err
	}
	p, err := c.store.GetService(ctx, req.ProviderID)
	if err != nil {
		return SignInView{}, err
	}
	appURL := c.appURLs([]domain.Service{app})[app.Name]
	if appURL == "" {
		return SignInView{}, fmt.Errorf("%w: %s needs a domain and a port to sign in", ErrInvalid, app.Name)
	}
	idp, view, err := c.identityProvider(ctx, p)
	if err != nil {
		return SignInView{}, err
	}
	name := app.Name
	if name == "app" { // what templates call it: it would name every app the same at the provider
		project, err := c.store.GetProject(ctx, app.ProjectID)
		if err != nil {
			return SignInView{}, err
		}
		name = project.Name
	}
	cl, err := idp.CreateClient(ctx, domain.ClientRequest{Profile: req.Profile, ClientID: name, Name: name, AppURL: appURL,
		RedirectURIs: []string{appURL + req.Callback}})
	if err != nil {
		return SignInView{}, err
	}
	actor, _ := identity.ActorFrom(ctx)
	link, err := c.store.CreateSignIn(ctx, domain.SignIn{ServiceID: app.ID, ProviderID: p.ID, ClientID: cl.ID, Profile: req.Profile,
		IssuerEnv: req.IssuerEnv, ClientIDEnv: req.ClientIDEnv, SecretEnv: req.SecretEnv, OnlyEnv: req.OnlyEnv, CreatedBy: actor.Name})
	if err == nil {
		app.Env = maps.Clone(app.Env)
		if app.Env == nil {
			app.Env = map[string]string{}
		}
		app.Env[req.IssuerEnv], app.Env[req.ClientIDEnv], app.Env[req.SecretEnv] = view.Issuer, cl.ID, cl.Secret
		if name, value, _ := strings.Cut(req.OnlyEnv, "="); req.Only {
			app.Env[name] = value
		}
		if !slices.Contains(app.Secrets, req.SecretEnv) {
			app.Secrets = append(slices.Clone(app.Secrets), req.SecretEnv)
		}
		if _, err = c.store.UpdateService(ctx, app); err != nil {
			err = errors.Join(err, c.store.DeleteSignIn(ctx, app.ID))
		}
	}
	if err != nil {
		if derr := idp.DeleteClient(ctx, cl.ID); derr != nil {
			c.log.Warn("sign-in: delete the client of a failed link", "app", app.Name, "client", cl.ID, "err", derr)
		}
		return SignInView{}, err
	}
	return SignInView{SignIn: link, Provider: view}, c.redeploy(app)
}

// UnlinkSignIn deletes app serviceID's client at its provider and the env entries the link set, and redeploys it. With
// force, a provider that can't delete the client (gone for good, its secret removed) doesn't stop it.
func (c *Deployer) UnlinkSignIn(ctx context.Context, serviceID string, force bool) error {
	unlock, err := c.mgr.LockService(serviceID)
	if err != nil {
		return err
	}
	defer unlock()
	app, err := c.signInApp(ctx, serviceID)
	if err != nil {
		return err
	}
	link, err := c.store.GetSignIn(ctx, serviceID)
	if err != nil {
		return err
	}
	p, err := c.store.GetService(ctx, link.ProviderID)
	if err != nil {
		return err
	}
	if err := c.deleteClient(ctx, p, link.ClientID); err != nil {
		if !force {
			return fmt.Errorf("%s didn't delete the client, nothing changed: %w", p.Name, err)
		}
		c.log.Warn("sign-in: unlinked, the provider kept the client", "app", app.Name, "provider", p.Name, "client", link.ClientID, "err", err)
	}
	app.Env = maps.Clone(app.Env)
	onlyName, _, _ := strings.Cut(link.OnlyEnv, "=") // left, the app would have no way in
	for _, k := range []string{link.IssuerEnv, link.ClientIDEnv, link.SecretEnv, onlyName} {
		delete(app.Env, k)
	}
	app.Secrets = slices.DeleteFunc(slices.Clone(app.Secrets), func(k string) bool { return k == link.SecretEnv })
	if _, err := c.store.UpdateService(ctx, app); err != nil {
		return err
	}
	if err := c.store.DeleteSignIn(ctx, app.ID); err != nil {
		return err
	}
	return c.redeploy(app)
}

// signInApp is app serviceID, which the caller may link or unlink.
func (c *Deployer) signInApp(ctx context.Context, serviceID string) (domain.Service, error) {
	app, err := c.store.GetService(ctx, serviceID)
	if err != nil {
		return app, err
	}
	if err := identity.Check(ctx, app.ProjectID, identity.PermEnv); err != nil {
		return app, err
	}
	if app.Kind != domain.ServiceKindApp {
		return app, fmt.Errorf("%w: only apps sign in with a provider", ErrInvalid)
	}
	return app, c.mgr.CheckGitOwned(ctx, app.ProjectID)
}

// redeploy deploys app again, if it runs, for its new env.
func (c *Deployer) redeploy(app domain.Service) error {
	if app.Stopped || app.CurrentDeploymentID == "" {
		return nil
	}
	return c.mgr.GoBackground(func() { c.deployInOrder(nil, []string{app.ID}, "", nil) })
}

func (r SignInRequest) check() error {
	switch r.Profile {
	case "kipit":
	case "oidc":
		if !strings.HasPrefix(r.Callback, "/") || strings.ContainsAny(r.Callback, "?# ") {
			return fmt.Errorf("%w: an oidc app's callback is a path on its URL, like /login/generic_oauth", ErrInvalid)
		}
	default:
		return fmt.Errorf("%w: profile is kipit or oidc", ErrInvalid)
	}
	keys := []string{r.IssuerEnv, r.ClientIDEnv, r.SecretEnv}
	if r.OnlyEnv != "" || r.Only {
		name, value, _ := strings.Cut(r.OnlyEnv, "=")
		if value == "" {
			return fmt.Errorf("%w: onlyEnv is the entry making the provider the only way in, like KIPITCHAT_LOCAL_LOGIN=false", ErrInvalid)
		}
		keys = append(keys, name)
	}
	for _, k := range keys {
		if !envKeyRe.MatchString(k) {
			return fmt.Errorf("%w: invalid env name %q", ErrInvalid, k)
		}
	}
	if len(slices.Compact(slices.Sorted(slices.Values(keys)))) != len(keys) {
		return fmt.Errorf("%w: the issuer, client ID, secret and the only way in go in different entries", ErrInvalid)
	}
	return nil
}

// SignInCleanup is for svcs about to be deleted together: refused while an app outside them signs in with one. The
// returned func deletes their apps' clients, to call once they are gone: deleted before, a deletion that fails
// halfway would leave a running app no one can sign in to. Best effort: a provider down keeps the client.
func (c *Deployer) SignInCleanup(ctx context.Context, svcs ...domain.Service) (func(), error) {
	links, err := c.store.ListSignIns(ctx, "")
	if err != nil {
		return nil, err
	}
	going := func(id string) bool {
		return slices.ContainsFunc(svcs, func(s domain.Service) bool { return s.ID == id })
	}
	var deletes []func()
	for _, l := range links {
		switch {
		case going(l.ProviderID) && !going(l.ServiceID):
			app, err := c.store.GetService(ctx, l.ServiceID)
			if err != nil {
				return nil, err
			}
			name := app.Name
			if identity.Check(ctx, app.ProjectID, identity.PermView) != nil {
				name = "an app of another project"
			}
			return nil, fmt.Errorf("%w: %s signs in with this provider: unlink it first", ErrInvalid, name)
		case going(l.ServiceID) && !going(l.ProviderID):
			p, err := c.store.GetService(ctx, l.ProviderID)
			if err != nil {
				return nil, err
			}
			deletes = append(deletes, func() {
				if err := c.deleteClient(ctx, p, l.ClientID); err != nil {
					c.log.Warn("sign-in: the provider kept the client of a deleted app", "provider", p.Name, "client", l.ClientID, "err", err)
				}
			})
		}
	}
	return func() {
		for _, f := range deletes {
			f()
		}
	}, nil
}

func (c *Deployer) deleteClient(ctx context.Context, p domain.Service, clientID string) error {
	idp, _, err := c.identityProvider(ctx, p)
	if err != nil {
		return err
	}
	return idp.DeleteClient(ctx, clientID)
}

// CheckSignInProvider fails unless the caller may link apps to provider providerID.
func (c *Deployer) CheckSignInProvider(ctx context.Context, providerID string) error {
	p, err := c.store.GetService(ctx, providerID)
	if errors.Is(err, domain.ErrNotFound) {
		return fmt.Errorf("%w: no sign-in provider %s", ErrInvalid, providerID)
	} else if err != nil {
		return err
	}
	if err := mayUseProvider(ctx, p.ProjectID); err != nil {
		return err
	}
	if providerKind(p) == "" {
		return fmt.Errorf("%w: %s isn't a sign-in provider: it has no %s", ErrInvalid, p.Name, provisionSecret)
	}
	return nil
}

// checkSignInChange refuses a change to a linked app that would break its link: the env entries the link set, and
// its domain, which the client at the provider is bound to.
func (c *Deployer) checkSignInChange(ctx context.Context, old, svc domain.Service) error {
	link, err := c.store.GetSignIn(ctx, old.ID)
	if errors.Is(err, domain.ErrNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	for _, k := range []string{link.IssuerEnv, link.ClientIDEnv, link.SecretEnv} {
		if svc.Env[k] != old.Env[k] {
			return fmt.Errorf("%w: %s is set by the app's sign-in link: unlink it to change it", ErrInvalid, k)
		}
	}
	if svc.Domain != old.Domain || svc.Port != old.Port && svc.Port == 0 {
		return fmt.Errorf("%w: the app's sign-in client is bound to its domain: unlink it, change the domain, and link it again", ErrInvalid)
	}
	return nil
}
