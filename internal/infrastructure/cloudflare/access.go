package cloudflare

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"

	cf "github.com/kipit-labs/kipitiny/internal/domain/cloudflare"
)

// AccessApps lists the account's Access applications.
func (c *Client) AccessApps(ctx context.Context, accountID string) ([]cf.AccessApp, error) {
	raw, err := list[json.RawMessage](ctx, c, "/accounts/"+accountID+"/access/apps", url.Values{"per_page": {"100"}})
	if err != nil {
		return nil, err
	}
	apps := make([]cf.AccessApp, 0, len(raw))
	for _, r := range raw {
		var a cf.AccessApp
		if err := json.Unmarshal(r, &a.Raw); err != nil {
			return nil, fmt.Errorf("cloudflare: decode an Access application: %w", err)
		}
		// Other kinds of application shape these differently: only their
		// name and domain matter then.
		if err := json.Unmarshal(r, &a); err != nil {
			a.ID, _ = a.Raw["id"].(string)
			a.Name, _ = a.Raw["name"].(string)
			a.Domain, _ = a.Raw["domain"].(string)
			a.Policies = nil
		}
		apps = append(apps, a)
	}
	return apps, nil
}

// CreateAccessApp makes a self-hosted application and returns its ID.
func (c *Client) CreateAccessApp(ctx context.Context, accountID string, a cf.AccessApp) (string, error) {
	var res struct {
		ID string `json:"id"`
	}
	body := map[string]any{"type": "self_hosted", "name": a.Name, "domain": a.Domain, "policies": a.Policies}
	if _, err := c.do(ctx, http.MethodPost, "/accounts/"+accountID+"/access/apps", body, &res); err != nil {
		return "", err
	}
	if res.ID == "" {
		return "", fmt.Errorf("cloudflare: the Access application for %s came back without an ID", a.Domain)
	}
	return res.ID, nil
}

// UpdateAccessApp replaces the name, domain and policies of an application,
// keeping its other settings.
func (c *Client) UpdateAccessApp(ctx context.Context, accountID string, a cf.AccessApp) error {
	body := map[string]any{}
	for k, v := range a.Raw {
		switch k {
		case "id", "uid", "aud", "created_at", "updated_at", "self_hosted_domains", "destinations":
		default:
			body[k] = v
		}
	}
	body["type"], body["name"], body["domain"], body["policies"] = "self_hosted", a.Name, a.Domain, a.Policies
	_, err := c.do(ctx, http.MethodPut, "/accounts/"+accountID+"/access/apps/"+a.ID, body, nil)
	return err
}

func (c *Client) DeleteAccessApp(ctx context.Context, accountID, id string) error {
	_, err := c.do(ctx, http.MethodDelete, "/accounts/"+accountID+"/access/apps/"+id, nil, nil)
	return err
}

// AccessGroups lists the account's Access groups.
func (c *Client) AccessGroups(ctx context.Context, accountID string) ([]cf.AccessGroup, error) {
	return list[cf.AccessGroup](ctx, c, "/accounts/"+accountID+"/access/groups", url.Values{"per_page": {"100"}})
}
