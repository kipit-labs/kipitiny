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
	if len(access.AllowedGroups) == 0 {
		return nil
	}
	if !access.Restricted {
		return fmt.Errorf("%w: groups only go with restricted: without it, everyone may sign in", ErrInvalid)
	}
	groups, err := c.providerGroups(ctx, p)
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

// SignInGroups are the groups of provider providerID an app can be restricted to.
func (c *Deployer) SignInGroups(ctx context.Context, providerID string) ([]string, error) {
	p, err := c.usableProvider(ctx, providerID)
	if err != nil {
		return nil, err
	}
	return c.providerGroups(ctx, p)
}

func (c *Deployer) providerGroups(ctx context.Context, p domain.Service) ([]string, error) {
	idp, _, err := c.identityProvider(ctx, p)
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
	p, err := c.store.GetService(ctx, link.ProviderID)
	if err != nil {
		return domain.SignInAccess{}, err
	}
	idp, _, err := c.identityProvider(ctx, p)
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
	p, err := c.store.GetService(ctx, link.ProviderID)
	if err != nil {
		return err
	}
	idp, _, err := c.identityProvider(ctx, p)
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
