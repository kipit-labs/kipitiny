package deploy

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// Sign-in providers entered by hand: any OpenID Connect provider (Authentik, Keycloak, Pocket ID…), known by its
// issuer. People make each app's client there, and choose there who may sign in to it.

const kindByHand = "oidc"

func (p SignInProvider) byHand() bool { return p.Kind == kindByHand }

func byHandView(p domain.SignInProvider) SignInProvider {
	return SignInProvider{ID: p.ID, Name: p.Name, Kind: kindByHand, Issuer: p.Issuer}
}

// mayUseByHand fails unless the caller may link apps to the providers entered by hand, which belong to no project.
func mayUseByHand(ctx context.Context) error {
	return identity.CheckFeature(ctx, identity.FeatureSignIn)
}

// byHand is the API of a provider that has none the manager knows.
type byHand struct{}

func (byHand) CreateClient(context.Context, domain.ClientRequest) (domain.OIDCClient, error) {
	return domain.OIDCClient{}, errors.ErrUnsupported
}
func (byHand) DeleteClient(context.Context, string) error { return nil }
func (byHand) Access(context.Context, string) (domain.SignInAccess, error) {
	return domain.SignInAccess{AllowedGroups: []string{}}, nil
}
func (byHand) SetAccess(context.Context, string, domain.SignInAccess) error { return nil }
func (byHand) Groups(context.Context) ([]string, error)                     { return []string{}, nil }

// AddSignInProvider keeps the provider at issuer once its discovery document is read, so a typo shows up now.
func (c *Deployer) AddSignInProvider(ctx context.Context, name, issuer string) (SignInProvider, error) {
	if err := identity.RequireAdmin(ctx); err != nil {
		return SignInProvider{}, err
	}
	name, issuer = strings.TrimSpace(name), strings.TrimSpace(issuer)
	if name == "" || utf8.RuneCountInString(name) > 40 || strings.Contains(name, "/") {
		return SignInProvider{}, fmt.Errorf("%w: give the provider a name, without / (max 40 characters)", ErrInvalid)
	}
	u, err := url.Parse(issuer)
	if err != nil || u.Scheme != "https" && u.Scheme != "http" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return SignInProvider{}, fmt.Errorf("%w: the issuer is a URL, like https://auth.example.com/application/o/grafana/", ErrInvalid)
	}
	if err := c.mgr.CheckIssuer(ctx, issuer); err != nil {
		return SignInProvider{}, err
	}
	p, err := c.store.CreateSignInProvider(ctx, domain.SignInProvider{Name: name, Issuer: issuer})
	if errors.Is(err, domain.ErrConflict) {
		err = fmt.Errorf("%w: a provider named %s exists", ErrInvalid, name)
	}
	return byHandView(p), err
}

// DeleteSignInProvider forgets a provider entered by hand that no app signs in with.
func (c *Deployer) DeleteSignInProvider(ctx context.Context, id string) error {
	if err := identity.RequireAdmin(ctx); err != nil {
		return err
	}
	err := c.store.DeleteSignInProvider(ctx, id)
	if errors.Is(err, domain.ErrConflict) {
		return fmt.Errorf("%w: apps sign in with this provider: unlink them first", ErrInvalid)
	}
	return err
}
