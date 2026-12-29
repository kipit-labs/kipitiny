package deploy

import (
	"context"
	"slices"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// appliesLive reports whether a setting (as changedFields names it) of a
// service of kind applies without a deploy: scaling, the icon, analytics,
// sleep mode and the start order.
func appliesLive(field string, kind domain.ServiceKind) bool {
	switch field {
	case "replicas", "icon", "tags", "anonymize", "analytics", "sleepAfter", "dependsOn", "networks":
		return true
	case "files":
		return kind.IsDatabase() // init scripts run on an empty database only
	}
	return false
}

// pending reports whether svc's domain, port or routes differ from what its
// running deployment routes, and whether any setting waits for a deploy: a
// stopped service's too, which starts as it was deployed.
func (c *Deployer) pending(ctx context.Context, svc domain.Service) (route, deploy bool) {
	if svc.CurrentDeploymentID == "" || svc.Preview == "only" {
		return false, false
	}
	d, err := c.store.GetDeployment(ctx, svc.CurrentDeploymentID)
	if err != nil || d.Config.ID == "" { // older deployments didn't keep their config
		return false, false
	}
	fields := waitingFields(d, svc)
	route = svc.Kind == domain.ServiceKindApp && !svc.Stopped && slices.ContainsFunc(fields, isRoute)
	return route, len(fields) > 0
}

func (c *Deployer) routePending(ctx context.Context, svc domain.Service) bool {
	route, _ := c.pending(ctx, svc)
	return route
}

func isRoute(field string) bool { return field == "domain" || field == "port" || field == "routes" }

// waitingFields names the settings of svc that its running deployment d
// doesn't have and only a deploy applies.
func waitingFields(d domain.Deployment, svc domain.Service) []string {
	was := d.Config
	// Which variables are secrets changes nothing in the containers.
	was.Image, was.Secrets = d.ServiceImage, svc.Secrets
	was.Middlewares.BasicAuth = slices.Clone(was.Middlewares.BasicAuth)
	for i, u := range was.Middlewares.BasicAuth {
		if u.Ref != "" { // hashed from the password fetched at the deploy
			was.Middlewares.BasicAuth[i].Hash = ""
		}
	}
	return slices.DeleteFunc(changedFields(was, svc), func(f string) bool {
		if d.ServiceImage == "" {
			// Deployed before it was kept: neither the image nor references to
			// an app renamed since can be told from a change. Who gets in can.
			return !isRoute(f) && f != "middlewares"
		}
		// Cloudflare Access applies when saved; a backup and a preview read theirs.
		return appliesLive(f, svc.Kind) || f == "access" || f == "preBackup" || f == "preview"
	})
}
