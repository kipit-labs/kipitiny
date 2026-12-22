package deploy

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// Who may sign in to a linked app is kept by the provider, whose admins may change it too: the manager asks it each
// time and stores nothing.

// CheckSignInProvider fails unless the caller may link apps to provider providerID, and it has the groups of access.
func (c *Deployer) CheckSignInProvider(ctx context.Context, providerID string, access domain.SignInAccess) error {
	p, err := c.usableProvider(ctx, providerID)
	if err != nil {
		return err
	}
	if p.byHand() && (access.Restricted || len(access.AllowedGroups) > 0) {
		return fmt.Errorf("%w: who may sign in is chosen at %s, not here", ErrInvalid, p.Name)
	}
	if len(access.AllowedGroups) == 0 {
		return nil
	}
	if !access.Restricted {
		return fmt.Errorf("%w: groups only go with restricted: without it, everyone may sign in", ErrInvalid)
	}
	groups, err := c.providerGroups(ctx, p.ID)
	if err != nil {
		return err
	}
	for _, g := range access.AllowedGroups {
		if !slices.Contains(groups, g) {
			have := "it has none"
			if len(groups) > 0 {
				have = "it has " + strings.Join(groups, ", ")
			}
			return fmt.Errorf("%w: %s has no group %q: %s", ErrInvalid, p.Name, g, have)
		}
	}
	return nil
}

// CheckSignInInstall is CheckSignInProvider for an app being installed: its client at a provider entered by hand can't
// be made before its domain is known, so it is linked afterwards.
func (c *Deployer) CheckSignInInstall(ctx context.Context, providerID string, access domain.SignInAccess) error {
	if p, err := c.usableProvider(ctx, providerID); err == nil && p.byHand() {
		return fmt.Errorf("%w: install the app first, then link it to %s with the client you make there", ErrInvalid, p.Name)
	}
	return c.CheckSignInProvider(ctx, providerID, access)
}

// SignInGroups are the groups of provider providerID an app can be restricted to.
func (c *Deployer) SignInGroups(ctx context.Context, providerID string) ([]string, error) {
	p, err := c.usableProvider(ctx, providerID)
	if err != nil {
		return nil, err
	}
	return c.providerGroups(ctx, p.ID)
}

func (c *Deployer) providerGroups(ctx context.Context, id string) ([]string, error) {
	idp, _, err := c.identityProvider(ctx, id)
	if err != nil {
		return nil, err
	}
	return idp.Groups(ctx)
}

// SignInAccess is who may sign in to linked app serviceID.
func (c *Deployer) SignInAccess(ctx context.Context, serviceID string) (domain.SignInAccess, error) {
	link, err := c.signInLink(ctx, serviceID)
	if err != nil {
		return domain.SignInAccess{}, err
	}
	idp, _, err := c.identityProvider(ctx, link.ProviderID)
	if err != nil {
		return domain.SignInAccess{}, err
	}
	return idp.Access(ctx, link.ClientID)
}

// SetSignInAccess changes who may sign in to linked app serviceID. The caller may use the provider too: letting more
// people in gives a kipit app their profiles.
func (c *Deployer) SetSignInAccess(ctx context.Context, serviceID string, access domain.SignInAccess) error {
	link, err := c.signInLink(ctx, serviceID)
	if err != nil {
		return err
	}
	if err := c.CheckSignInProvider(ctx, link.ProviderID, access); err != nil {
		return err
	}
	idp, _, err := c.identityProvider(ctx, link.ProviderID)
	if err != nil {
		return err
	}
	return idp.SetAccess(ctx, link.ClientID, access)
}

// signInLink is the link of app serviceID, whose env the caller may change.
func (c *Deployer) signInLink(ctx context.Context, serviceID string) (domain.SignIn, error) {
	app, err := c.store.GetService(ctx, serviceID)
	if err != nil {
		return domain.SignIn{}, err
	}
	if err := identity.Check(ctx, app.ProjectID, identity.PermEnv); err != nil {
		return domain.SignIn{}, err
	}
	return c.store.GetSignIn(ctx, serviceID)
}
