package mcp

import (
	"context"
	"fmt"

	"github.com/kipit-labs/kipitiny/internal/usecase/deploy"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

type setMaintenanceIn struct {
	Project  string            `json:"project" jsonschema:"the project's name or ID"`
	Enabled  *bool             `json:"enabled,omitempty" jsonschema:"maintenance mode: every visitor of the project's apps gets the page while the replicas keep running; omitted keeps it"`
	AllowIPs *[]string         `json:"allow_ips,omitempty" jsonschema:"IPs or CIDR ranges that still reach the apps in maintenance mode; omitted keeps them, empty removes them"`
	Title    *string           `json:"title,omitempty" jsonschema:"the default page's heading; empty restores \"We'll be back soon\"; omitted keeps it"`
	Message  *string           `json:"message,omitempty" jsonschema:"the default page's text; empty restores the default; omitted keeps it"`
	HTML     *string           `json:"html,omitempty" jsonschema:"a whole HTML document served instead of the default page (max 64 KiB); empty restores the default page; omitted keeps it"`
	Apps     map[string]string `json:"apps,omitempty" jsonschema:"maintenance mode of single apps, by service name: on or off whatever the project's, or inherit to follow it; apps left out keep theirs"`
	// The starting page of a project waking from sleep.
	StartingTitle   *string `json:"starting_title,omitempty" jsonschema:"the default starting page's heading (shown while the project wakes from sleep); empty restores \"Starting…\"; omitted keeps it"`
	StartingMessage *string `json:"starting_message,omitempty" jsonschema:"the default starting page's text; empty restores the default; omitted keeps it"`
	StartingHTML    *string `json:"starting_html,omitempty" jsonschema:"a whole HTML document served while the project wakes (max 64 KiB; the manager makes it reload every 3 s); empty restores the default; omitted keeps it"`
}

type setMaintenanceOut struct {
	domain.Maintenance
	// Apps are the apps with a mode of their own.
	Apps map[string]string `json:"apps,omitempty"`
}

func (t *tools) setMaintenance(ctx context.Context, _ *mcp.CallToolRequest, in setMaintenanceIn) (*mcp.CallToolResult, setMaintenanceOut, error) {
	out, err := mutate(ctx, t.c, "set_maintenance", in.Project, func() (setMaintenanceOut, error) {
		p, err := t.project(ctx, in.Project, identity.PermDeploy)
		if err != nil {
			return setMaintenanceOut{}, err
		}
		ids := map[string]string{}
		for name := range in.Apps {
			svc, err := t.service(ctx, p.Name+"/"+name, identity.PermDeploy)
			if err != nil {
				return setMaintenanceOut{}, err
			}
			ids[name] = svc.ID
		}
		m := p.Maintenance
		v := deploy.MaintenanceInput{Enabled: m.Enabled, AllowIPs: m.AllowIPs, Title: m.Title, Message: m.Message, HTML: m.HTML, Starting: m.Starting}
		for dst, src := range map[*string]*string{&v.Starting.Title: in.StartingTitle, &v.Starting.Message: in.StartingMessage, &v.Starting.HTML: in.StartingHTML} {
			if src != nil {
				*dst = *src
			}
		}
		if in.Enabled != nil {
			v.Enabled = *in.Enabled
		}
		if in.AllowIPs != nil {
			v.AllowIPs = *in.AllowIPs
		}
		if in.Title != nil {
			v.Title = *in.Title
		}
		if in.Message != nil {
			v.Message = *in.Message
		}
		if in.HTML != nil {
			v.HTML = *in.HTML
		}
		for name, mode := range in.Apps {
			if _, err := t.c.SetServiceMaintenance(ctx, ids[name], mode); err != nil {
				return setMaintenanceOut{}, fmt.Errorf("%s: %w", name, err)
			}
		}
		if p, err = t.c.SetMaintenance(ctx, p.ID, v); err != nil {
			return setMaintenanceOut{}, err
		}
		out := setMaintenanceOut{Maintenance: p.Maintenance, Apps: map[string]string{}}
		svcs, err := t.c.ListServices(ctx, p.ID)
		for _, s := range svcs {
			if s.MaintenanceMode != domain.MaintenanceInherit {
				out.Apps[s.Name] = s.MaintenanceMode
			}
		}
		return out, err
	})
	return nil, out, err
}
