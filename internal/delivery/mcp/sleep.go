package mcp

import (
	"context"
	"time"

	"github.com/kipit-labs/kipitiny/internal/usecase/identity"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type setSleepIn struct {
	Project string `json:"project" jsonschema:"the project's name or ID"`
	After   string `json:"after" jsonschema:"idle time before the project sleeps, as a duration (30m, 2h; 5 minutes to 30 days); 0 turns sleep mode off"`
	Scope   string `json:"scope,omitempty" jsonschema:"all: the whole project sleeps and wakes together, databases too; apps: each app on a domain sleeps and wakes on its own, the other services keep running; omitted keeps the current one (all at first)"`
}

type setSleepOut struct {
	SleepAfterSeconds int    `json:"sleepAfterSeconds"`
	Scope             string `json:"scope"`
}

func (t *tools) setSleep(ctx context.Context, _ *mcp.CallToolRequest, in setSleepIn) (*mcp.CallToolResult, setSleepOut, error) {
	out, err := mutate(ctx, t.c, "set_sleep", in.Project, func() (setSleepOut, error) {
		p, err := t.project(ctx, in.Project, identity.PermSettings)
		if err != nil {
			return setSleepOut{}, err
		}
		secs := 0
		if in.After != "0" && in.After != "" {
			d, err := time.ParseDuration(in.After)
			if err != nil {
				return setSleepOut{}, err
			}
			secs = int(d.Seconds())
		}
		v, err := t.c.SetProjectSleep(ctx, p.ID, secs, in.Scope)
		return setSleepOut{SleepAfterSeconds: v.SleepAfterSeconds, Scope: v.SleepScope}, err
	})
	return nil, out, err
}
