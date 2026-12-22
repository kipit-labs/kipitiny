package mcp

import (
	"context"
	"fmt"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/app"
	"github.com/kipit-labs/kipitiny/internal/usecase/deploy"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

type linkSignInIn struct {
	Service      string   `json:"service" jsonschema:"the app as project/service, or its ID"`
	Provider     string   `json:"provider" jsonschema:"the sign-in provider: a kipitid service as project/service, one entered by hand by its name, or an ID"`
	Profile      string   `json:"profile" jsonschema:"kipit for a kipit app (kipitrek, kipitfit, kipitchat, kipitshare: synced with kipitid's people), oidc for any other"`
	Callback     string   `json:"callback,omitempty" jsonschema:"oidc only: the path on the app's URL its sign-in comes back to, e.g. /login/generic_oauth"`
	IssuerEnv    string   `json:"issuerEnv" jsonschema:"the app's env entry taking the issuer, e.g. KIPITCHAT_OIDC_ISSUER"`
	ClientIDEnv  string   `json:"clientIdEnv" jsonschema:"the app's env entry taking the client ID"`
	SecretEnv    string   `json:"secretEnv" jsonschema:"the app's env entry taking the client secret (write-only)"`
	OnlyEnv      string   `json:"onlyEnv,omitempty" jsonschema:"the app's env entry turning its own sign-in off, as NAME=value, e.g. KIPITCHAT_LOCAL_LOGIN=false: unlinking removes it"`
	Only         bool     `json:"only,omitempty" jsonschema:"set onlyEnv: people sign in with the provider only, accounts made in the app are locked out"`
	ClientID     string   `json:"clientId,omitempty" jsonschema:"only for a provider entered by hand, with profile oidc: the client the person made there, whose redirect URI is https://<app domain><callback>"`
	ClientSecret string   `json:"clientSecret,omitempty" jsonschema:"that client's secret"`
	Groups       []string `json:"groups,omitempty" jsonschema:"kipitid only: only the members of these groups of the provider (and its admins) may sign in; default: everyone. set_sign_in_access changes it"`
}

func (t *tools) linkSignIn(ctx context.Context, _ *mcp.CallToolRequest, in linkSignInIn) (*mcp.CallToolResult, deploy.SignInView, error) {
	out, err := mutate(ctx, t.c, "link_sign_in", in.Service, func() (deploy.SignInView, error) {
		svc, err := t.service(ctx, in.Service, identity.PermEnv)
		if err != nil {
			return deploy.SignInView{}, err
		}
		p, err := t.c.FindSignInProvider(ctx, in.Provider)
		if err != nil {
			return deploy.SignInView{}, err
		}
		return t.c.LinkSignIn(ctx, svc.ID, deploy.SignInRequest{ProviderID: p.ID, Profile: in.Profile, Callback: in.Callback,
			IssuerEnv: in.IssuerEnv, ClientIDEnv: in.ClientIDEnv, SecretEnv: in.SecretEnv, OnlyEnv: in.OnlyEnv, Only: in.Only, ClientID: in.ClientID, ClientSecret: in.ClientSecret, SignInAccess: groupAccess(in.Groups)})
	})
	return nil, out, friendly(err)
}

// groupAccess restricts an app to groups, none meaning everyone.
func groupAccess(groups []string) domain.SignInAccess {
	return domain.SignInAccess{Restricted: len(groups) > 0, AllowedGroups: groups}
}

type signInAccessIn struct {
	Service  string   `json:"service" jsonschema:"the linked app as project/service, or its ID"`
	Everyone bool     `json:"everyone,omitempty" jsonschema:"let everyone the provider knows sign in; not with groups"`
	Groups   []string `json:"groups,omitempty" jsonschema:"let only the members of these groups of the provider (and its admins) sign in, in place of the groups set before"`
}

func (t *tools) setSignInAccess(ctx context.Context, _ *mcp.CallToolRequest, in signInAccessIn) (*mcp.CallToolResult, domain.SignInAccess, error) {
	out, err := mutate(ctx, t.c, "set_sign_in_access", in.Service, func() (domain.SignInAccess, error) {
		access := groupAccess(in.Groups)
		svc, err := t.service(ctx, in.Service, identity.PermEnv)
		if err != nil {
			return access, err
		}
		if in.Everyone == access.Restricted { // both, or neither: never open an app to everyone by omission
			return access, fmt.Errorf("%w: give either everyone or groups", app.ErrInvalid)
		}
		return access, t.c.SetSignInAccess(ctx, svc.ID, access)
	})
	return nil, out, friendly(err)
}

type unlinkSignInIn struct {
	Service string `json:"service" jsonschema:"the app as project/service, or its ID"`
	Force   bool   `json:"force,omitempty" jsonschema:"unlink a kipit app, which then won't start until linked again, or any app whose provider can't delete the client (it is gone for good). Ask the person first"`
}

func (t *tools) unlinkSignIn(ctx context.Context, _ *mcp.CallToolRequest, in unlinkSignInIn) (*mcp.CallToolResult, deleted, error) {
	out, err := mutate(ctx, t.c, "unlink_sign_in", in.Service, func() (deleted, error) {
		svc, err := t.service(ctx, in.Service, identity.PermEnv)
		if err != nil {
			return deleted{}, err
		}
		return deleted{Deleted: in.Service + " sign-in"}, t.c.UnlinkSignIn(ctx, svc.ID, in.Force)
	})
	return nil, out, friendly(err)
}
