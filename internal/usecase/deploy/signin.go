package deploy

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// Sign-in providers: an app signs in with a kipitid the manager runs, or any OpenID Connect provider entered by hand.
// Linking makes the app's client at a kipitid, or takes the one the person made at another provider, and writes its
// issuer, client ID and secret into the app's env; unlinking deletes the entries, and the client at a kipitid.

// SignInProvider is what apps can sign in with: a service, or, with no project, a provider entered by hand.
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
// making the provider its only way in, as NAME=value, if it has one; Only sets it. The access is who may sign in to it.
type SignInRequest struct {
	ProviderID  string `json:"providerId"`
	Profile     string `json:"profile"`
	Callback    string `json:"callback"`
	IssuerEnv   string `json:"issuerEnv"`
	ClientIDEnv string `json:"clientIdEnv"`
	SecretEnv   string `json:"secretEnv"`
	OnlyEnv     string `json:"onlyEnv"`
	Only        bool   `json:"only"`
	// The client made at a provider entered by hand; the manager makes its own at a kipitid.
	ClientID     string `json:"clientId,omitempty"`
	ClientSecret string `json:"clientSecret,omitempty"`
	domain.SignInAccess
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
	view, err := c.signInProvider(ctx, link.ProviderID)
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
	if err := c.CheckSignInProvider(ctx, req.ProviderID, req.SignInAccess); err != nil {
		return SignInView{}, err
	}
	appURL := c.appURLs([]domain.Service{app})[app.Name]
	if appURL == "" {
		return SignInView{}, fmt.Errorf("%w: %s needs a domain and a port to sign in", ErrInvalid, app.Name)
	}
	idp, view, err := c.identityProvider(ctx, req.ProviderID)
	if err != nil {
		return SignInView{}, err
	}
	if err := req.checkClient(view); err != nil {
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
	cl := domain.OIDCClient{ID: req.ClientID, Secret: req.ClientSecret}
	if !view.byHand() {
		if cl, err = idp.CreateClient(ctx, domain.ClientRequest{Profile: req.Profile, ClientID: name, Name: name, AppURL: appURL,
			RedirectURIs: []string{appURL + req.Callback}, Access: req.SignInAccess}); err != nil {
			return SignInView{}, err
		}
	}
	actor, _ := identity.ActorFrom(ctx)
	link, err := c.store.CreateSignIn(ctx, domain.SignIn{ServiceID: app.ID, ProviderID: view.ID, ClientID: cl.ID, Profile: req.Profile,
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

// UnlinkSignIn deletes app serviceID's client at its provider and the env entries the link set, and redeploys it. A
// kipit app is unlinked only with force: once it synced the provider's people, it doesn't start without it. With force,
// a provider that can't delete the client (gone for good, its secret removed) doesn't stop it either. The client at a
// provider entered by hand stays: the person deletes it.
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
	idp, p, err := c.identityProvider(ctx, link.ProviderID)
	if link.Profile == "kipit" && !force {
		return fmt.Errorf("%w: this app holds its provider's people: once unlinked it won't start until linked again. Unlink it with force if that's wanted", ErrInvalid)
	}
	if err == nil {
		err = idp.DeleteClient(ctx, link.ClientID)
	}
	if err != nil {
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

// checkClient checks the client given for provider p: one made by hand, or none where the manager makes it.
func (r SignInRequest) checkClient(p SignInProvider) error {
	switch {
	case !p.byHand() && r.ClientID+r.ClientSecret != "":
		return fmt.Errorf("%w: the client is made at %s: give no client ID or secret", ErrInvalid, p.Name)
	case !p.byHand():
	case r.Profile != "oidc":
		return fmt.Errorf("%w: only a kipitid syncs its people with a kipit app: link it to %s as oidc", ErrInvalid, p.Name)
	case r.ClientID == "" || r.ClientSecret == "" || strings.ContainsAny(r.ClientID+r.ClientSecret, "\r\n\x00"):
		return fmt.Errorf("%w: make the app's client at %s, then give its client ID and secret", ErrInvalid, p.Name)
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
			deletes = append(deletes, func() {
				idp, p, err := c.identityProvider(ctx, l.ProviderID)
				if err == nil {
					err = idp.DeleteClient(ctx, l.ClientID)
				}
				if err != nil {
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
