package mcp

import (
	"context"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/kipit-labs/kipitiny/internal/usecase/deploy"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

type linkSignInIn struct {
	Service     string `json:"service" jsonschema:"the app as project/service, or its ID"`
	Provider    string `json:"provider" jsonschema:"the sign-in provider (a kipitid service) as project/service, or its ID"`
	Profile     string `json:"profile" jsonschema:"kipit for a kipit app (kipitrek, kipitfit, kipitchat, kipitshare: synced with kipitid's people), oidc for any other"`
	Callback    string `json:"callback,omitempty" jsonschema:"oidc only: the path on the app's URL its sign-in comes back to, e.g. /login/generic_oauth"`
	IssuerEnv   string `json:"issuerEnv" jsonschema:"the app's env entry taking the issuer, e.g. KIPITCHAT_OIDC_ISSUER"`
	ClientIDEnv string `json:"clientIdEnv" jsonschema:"the app's env entry taking the client ID"`
	SecretEnv   string `json:"secretEnv" jsonschema:"the app's env entry taking the client secret (write-only)"`
	OnlyEnv     string `json:"onlyEnv,omitempty" jsonschema:"the app's env entry turning its own sign-in off, as NAME=value, e.g. KIPITCHAT_LOCAL_LOGIN=false: unlinking removes it"`
	Only        bool   `json:"only,omitempty" jsonschema:"set onlyEnv: people sign in with the provider only, accounts made in the app are locked out"`
}

func (t *tools) linkSignIn(ctx context.Context, _ *mcp.CallToolRequest, in linkSignInIn) (*mcp.CallToolResult, deploy.SignInView, error) {
	out, err := mutate(ctx, t.c, "link_sign_in", in.Service, func() (deploy.SignInView, error) {
		svc, err := t.service(ctx, in.Service, identity.PermEnv)
		if err != nil {
			return deploy.SignInView{}, err
		}
		p, err := t.service(ctx, in.Provider, identity.PermEnv)
		if err != nil {
			return deploy.SignInView{}, err
		}
		return t.c.LinkSignIn(ctx, svc.ID, deploy.SignInRequest{ProviderID: p.ID, Profile: in.Profile, Callback: in.Callback,
			IssuerEnv: in.IssuerEnv, ClientIDEnv: in.ClientIDEnv, SecretEnv: in.SecretEnv, OnlyEnv: in.OnlyEnv, Only: in.Only})
	})
	return nil, out, friendly(err)
}

type unlinkSignInIn struct {
	Service string `json:"service" jsonschema:"the app as project/service, or its ID"`
	Force   bool   `json:"force,omitempty" jsonschema:"unlink even if the provider can't delete the client (it is gone for good)"`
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
