// Package kipitid makes and deletes OpenID Connect clients at a kipitid, through its provision API
// (/api/provision/clients, KIPITID_PROVISION_SECRET as the bearer token).
package kipitid

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

const groupsPath = "/api/provision/groups"

// Client is a kipitid's provision API.
type Client struct {
	BaseURL string // where the manager reaches kipitid: its address on the proxy network, or its public URL
	Secret  string // its KIPITID_PROVISION_SECRET
	HTTP    *http.Client
}

var _ domain.IdentityProvider = (*Client)(nil)

// New is a client of the kipitid at baseURL.
func New(baseURL, secret string) *Client { return &Client{BaseURL: baseURL, Secret: secret} }

// CreateClient makes the client req asks for.
func (c *Client) CreateClient(ctx context.Context, req domain.ClientRequest) (domain.OIDCClient, error) {
	body := map[string]any{"profile": req.Profile, "clientId": req.ClientID, "name": req.Name}
	if req.Profile == "kipit" {
		body["appUrl"] = req.AppURL
	} else {
		body["redirectURIs"] = req.RedirectURIs
		body["postLogoutRedirectURIs"] = []string{req.AppURL + "/"}
	}
	if req.Access.Restricted { // a kipitid without shared groups refuses fields it doesn't know
		body["restricted"], body["allowedGroups"] = true, req.Access.AllowedGroups
	}
	var out struct{ ClientID, ClientSecret string }
	if err := c.do(ctx, http.MethodPost, "/api/provision/clients", body, &out); err != nil {
		return domain.OIDCClient{}, err
	}
	return domain.OIDCClient{ID: out.ClientID, Secret: out.ClientSecret}, nil
}

// DeleteClient deletes client id; kipitid answers 204 for one already gone.
func (c *Client) DeleteClient(ctx context.Context, id string) error {
	return c.do(ctx, http.MethodDelete, "/api/provision/clients/"+url.PathEscape(id), nil, nil)
}

// Access is who may sign in to client id.
func (c *Client) Access(ctx context.Context, id string) (domain.SignInAccess, error) {
	a := domain.SignInAccess{AllowedGroups: []string{}}
	err := c.do(ctx, http.MethodGet, "/api/provision/clients/"+url.PathEscape(id), nil, &a)
	return a, err
}

// SetAccess changes who may sign in to client id.
func (c *Client) SetAccess(ctx context.Context, id string, a domain.SignInAccess) error {
	return c.do(ctx, http.MethodPut, "/api/provision/clients/"+url.PathEscape(id)+"/access", a, nil)
}

// Groups are kipitid's shared groups.
func (c *Client) Groups(ctx context.Context) ([]string, error) {
	groups := []string{}
	err := c.do(ctx, http.MethodGet, groupsPath, nil, &groups)
	return groups, err
}

func (c *Client) do(ctx context.Context, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.Secret)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	hc := c.HTTP
	if hc == nil {
		// No redirects: the URL comes from a service's env, and must not lead the manager elsewhere.
		hc = &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	res, err := hc.Do(req)
	if err != nil {
		return fmt.Errorf("kipitid: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		return answerErr(res)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(res.Body).Decode(out)
}

// answerErr turns kipitid's error answer ({code, message}) into the manager's errors.
func answerErr(res *http.Response) error {
	var e struct{ Code, Error string }
	_ = json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&e)
	// A kipitid asks for a session on a route it doesn't have, rather than answer 404.
	noRoute := res.StatusCode == http.StatusUnauthorized && e.Code == "signed_out"
	switch {
	case res.Request.URL.Path == groupsPath && (noRoute || res.StatusCode == http.StatusNotFound):
		return fmt.Errorf("%w: this kipitid has no groups shared by apps: update it", domain.ErrInvalid)
	case noRoute:
		return fmt.Errorf("%w: this kipitid is too old for it: update it", domain.ErrInvalid)
	case res.StatusCode == http.StatusNotFound && e.Code == "not_found" && res.Request.Method == http.MethodPost:
		return fmt.Errorf("%w: kipitid has no provision API: update it and set KIPITID_PROVISION_SECRET", domain.ErrInvalid)
	case res.StatusCode == http.StatusNotFound && res.Request.Method != http.MethodDelete:
		return fmt.Errorf("%w: kipitid doesn't have this app's client any more: unlink the app, then link it again", domain.ErrInvalid)
	case res.StatusCode == http.StatusUnauthorized:
		return fmt.Errorf("%w: kipitid refused its KIPITID_PROVISION_SECRET", domain.ErrInvalid)
	case res.StatusCode == http.StatusConflict:
		return fmt.Errorf("%w: kipitid: %s", domain.ErrConflict, e.Error)
	case res.StatusCode < 500 && e.Error != "":
		return fmt.Errorf("%w: kipitid: %s", domain.ErrInvalid, e.Error)
	}
	return errors.New("kipitid: " + res.Status)
}
