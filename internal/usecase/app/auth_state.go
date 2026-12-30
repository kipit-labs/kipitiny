package app

import (
	"context"
	"errors"

	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
	"github.com/kipit-labs/kipitiny/internal/usecase/projects"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// SignedInUser is the user as only they see themselves.
type SignedInUser struct {
	domain.User
	// AvatarID draws their avatar as the other kipit apps do; empty unless they are linked to a kipitid.
	AvatarID string `json:"avatarId,omitempty"`
}

type AuthState struct {
	SetupRequired bool          `json:"setupRequired"`
	User          *SignedInUser `json:"user,omitempty"`
	// SSO lists the providers to sign in with; with SSORequired, the only
	// way to sign in.
	SSO         []identity.SSOButton `json:"sso"`
	SSORequired bool                 `json:"ssoRequired"`
	Branding    projects.Branding    `json:"branding"`
}

func (c *App) AuthState(ctx context.Context, sessionToken string) (AuthState, error) {
	n, err := c.store.CountUsers(ctx)
	if err != nil {
		return AuthState{}, err
	}
	if n == 0 {
		return AuthState{SetupRequired: true, SSO: []identity.SSOButton{}, Branding: c.Branding(ctx)}, nil
	}
	u, err := c.Authenticate(ctx, sessionToken)
	if errors.Is(err, identity.ErrUnauthorized) {
		return AuthState{SSO: c.SSOButtons(ctx), SSORequired: c.SSORequired(ctx), Branding: c.Branding(ctx)}, nil
	}
	if err != nil {
		return AuthState{}, err
	}
	return AuthState{User: &SignedInUser{User: u, AvatarID: c.KipitidSubject(ctx, u.ID)}, SSO: []identity.SSOButton{}, Branding: c.Branding(ctx)}, nil
}
