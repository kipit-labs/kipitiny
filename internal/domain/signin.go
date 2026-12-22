package domain

import (
	"context"
	"time"
)

// SignInRepository stores which apps sign in with which provider.
type SignInRepository interface {
	// GetSignIn is the link of app serviceID, ErrNotFound without one.
	GetSignIn(ctx context.Context, serviceID string) (SignIn, error)
	// ListSignIns lists the links to provider providerID, every link when "".
	ListSignIns(ctx context.Context, providerID string) ([]SignIn, error)
	CreateSignIn(ctx context.Context, s SignIn) (SignIn, error)
	DeleteSignIn(ctx context.Context, serviceID string) error

	ListSignInProviders(ctx context.Context) ([]SignInProvider, error)
	GetSignInProvider(ctx context.Context, id string) (SignInProvider, error)
	CreateSignInProvider(ctx context.Context, p SignInProvider) (SignInProvider, error)
	// DeleteSignInProvider is refused (ErrConflict) while an app signs in with it.
	DeleteSignInProvider(ctx context.Context, id string) error
}

// SignInProvider is an OpenID Connect provider entered by hand: the manager can't make clients there, people do.
type SignInProvider struct {
	ID        string    `bun:"id,pk" json:"id"`
	Name      string    `bun:"name" json:"name"`
	Issuer    string    `bun:"issuer" json:"issuer"`
	CreatedAt time.Time `bun:"created_at" json:"createdAt"`
}

// SignIn links an app to a sign-in provider (a kipitid the manager runs, or a SignInProvider): the client there, and the app's env entries the link set, which only unlinking changes.
type SignIn struct {
	ServiceID  string `bun:"service_id,pk" json:"serviceId"`
	ProviderID string `bun:"provider_id" json:"providerId"`
	ClientID   string `bun:"client_id" json:"clientId"`
	// Profile is what the app may do at the provider: kipit (a kipit app, synced with its people) or oidc.
	Profile string `bun:"profile" json:"profile"`
	// The app's env entries holding the issuer, the client ID and its secret.
	IssuerEnv   string `bun:"issuer_env" json:"issuerEnv"`
	ClientIDEnv string `bun:"client_id_env" json:"clientIdEnv"`
	SecretEnv   string `bun:"secret_env" json:"secretEnv"`
	// OnlyEnv is the entry making the provider the app's only way in, as NAME=value ("" when the app has none): the
	// person sets and removes it, unlinking removes it.
	OnlyEnv   string    `bun:"only_env" json:"onlyEnv,omitempty"`
	CreatedBy string    `bun:"created_by" json:"createdBy"`
	CreatedAt time.Time `bun:"created_at" json:"createdAt"`
}

// IdentityProvider is a sign-in provider's API for its clients, reached with the credential the manager holds for it.
type IdentityProvider interface {
	// CreateClient makes a client and returns it with its secret, shown this once.
	CreateClient(ctx context.Context, req ClientRequest) (OIDCClient, error)
	// DeleteClient deletes client id; one already gone is no error.
	DeleteClient(ctx context.Context, id string) error
	// Access is who may sign in to client id; SetAccess changes it.
	Access(ctx context.Context, id string) (SignInAccess, error)
	SetAccess(ctx context.Context, id string, a SignInAccess) error
	// Groups are the groups of people a client can be restricted to.
	Groups(ctx context.Context) ([]string, error)
}

// SignInAccess is who may sign in to an app: everyone the provider knows, or, restricted, its admins and the members
// of the allowed groups.
type SignInAccess struct {
	Restricted    bool     `json:"restricted"`
	AllowedGroups []string `json:"allowedGroups"`
}

// ClientRequest is the client an app needs: a kipit app is described by its URL, any other by its redirect URIs.
// ClientID is a wish: the provider may pick another when it is taken.
type ClientRequest struct {
	Profile      string
	ClientID     string
	Name         string
	AppURL       string
	RedirectURIs []string
	Access       SignInAccess
}

// OIDCClient is a client made at a provider.
type OIDCClient struct {
	ID, Secret string
}
