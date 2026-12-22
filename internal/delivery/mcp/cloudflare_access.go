package mcp

import (
	"context"
	"fmt"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/app"
	"github.com/kipit-labs/kipitiny/internal/usecase/deploy"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

type cloudflareAccessIn struct {
	Service      string   `json:"service" jsonschema:"the app as project/service, or its ID"`
	Emails       []string `json:"emails,omitempty" jsonschema:"email addresses let in"`
	EmailDomains []string `json:"emailDomains,omitempty" jsonschema:"let in every address of these domains, e.g. example.com"`
	Groups       []string `json:"groups,omitempty" jsonschema:"IDs of Access groups of the Cloudflare account; the result lists them"`
	Off          bool     `json:"off,omitempty" jsonschema:"stop protecting the app: anyone reaches it. Not with emails, emailDomains or groups. Ask the person first"`
}

func (t *tools) setCloudflareAccess(ctx context.Context, _ *mcp.CallToolRequest, in cloudflareAccessIn) (*mcp.CallToolResult, network.AccessView, error) {
	out, err := mutate(ctx, t.c, "set_cloudflare_access", in.Service, func() (network.AccessView, error) {
		svc, err := t.service(ctx, in.Service, identity.PermDomains)
		if err != nil {
			return network.AccessView{}, err
		}
		people := len(in.Emails)+len(in.EmailDomains)+len(in.Groups) > 0
		if in.Off == people { // both, or neither: never open an app by omission
			return network.AccessView{}, fmt.Errorf("%w: give either who to let in, or off", app.ErrInvalid)
		}
		access := domain.Access{}
		if people {
			access.Cloudflare = &domain.CloudflareAccess{Emails: in.Emails, EmailDomains: in.EmailDomains, Groups: in.Groups}
		}
		if _, err := t.c.UpdateService(ctx, svc.ID, deploy.ServicePatch{Access: &access}); err != nil {
			return network.AccessView{}, err
		}
		return t.c.ServiceAccess(ctx, svc.ID)
	})
	return nil, out, friendly(err)
}
