package monitoring

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

const (
	StatusPageSetting = "status_page"

	// statusDays and statusIncidents are how far back the page goes.
	statusDays      = 90
	statusIncidents = 20
	// statusCache is how long a rendered page is served: visitors can't make
	// the manager work more than once per statusCache.
	statusCache = 30 * time.Second

	maxStatusName    = 60
	maxStatusMessage = 2000
)

// StatusPageSettings are the public page showing visitors how some apps do.
type StatusPageSettings struct {
	Enabled bool `json:"enabled"`
	// Domain serves the page, and only it.
	Domain string `json:"domain"`
	// Title is the page's heading, "Status" when empty.
	Title string           `json:"title"`
	Items []StatusPageItem `json:"items"`
}

// StatusPageItem is an app on the page, through its uptime check. Name is
// what visitors read: required, so that no internal name gets published
// without someone choosing it.
type StatusPageItem struct {
	ServiceID string `json:"serviceId"`
	Name      string `json:"name"`
}

// StatusPageView is the settings with what an admin picks from.
type StatusPageView struct {
	StatusPageSettings
	// Checks are the apps with an uptime check.
	Checks []StatusPageCheck `json:"checks"`
	// Incidents are the last ones the page shows, newest first.
	Incidents []domain.Incident `json:"incidents"`
}

type StatusPageCheck struct {
	ServiceID string `json:"serviceId"`
	Project   string `json:"project"`
	Service   string `json:"service"`
	Domain    string `json:"domain"`
}

// statusPage is the rendered page, for statusCache. mu is held while
// rendering, so concurrent visitors wait for one render.
type statusPage struct {
	mu   sync.Mutex
	at   time.Time
	body []byte
}

func (c *Monitoring) statusSettings(ctx context.Context) (StatusPageSettings, error) {
	s := StatusPageSettings{Items: []StatusPageItem{}}
	v, err := c.store.GetSetting(ctx, StatusPageSetting)
	if errors.Is(err, domain.ErrNotFound) {
		return s, nil
	} else if err != nil {
		return s, err
	}
	return s, json.Unmarshal([]byte(v), &s)
}

// StatusDomain is the status page's domain, "" when it is off.
func (c *Monitoring) StatusDomain(ctx context.Context) string {
	s, err := c.statusSettings(ctx)
	if err != nil {
		c.log.Warn("read the status page's settings", "err", err)
	}
	if err != nil || !s.Enabled {
		return ""
	}
	return s.Domain
}

// StatusPage returns the settings, without the apps that lost their check.
func (c *Monitoring) StatusPage(ctx context.Context) (StatusPageView, error) {
	s, err := c.statusSettings(ctx)
	if err != nil {
		return StatusPageView{}, err
	}
	v := StatusPageView{StatusPageSettings: s, Checks: []StatusPageCheck{}}
	checks, err := c.store.ListUptimeChecks(ctx)
	if err != nil {
		return StatusPageView{}, err
	}
	for _, chk := range checks {
		svc, err := c.store.GetService(ctx, chk.ServiceID)
		if err != nil {
			return StatusPageView{}, err
		}
		p, err := c.store.GetProject(ctx, svc.ProjectID)
		if err != nil {
			return StatusPageView{}, err
		}
		v.Checks = append(v.Checks, StatusPageCheck{ServiceID: svc.ID, Project: p.Name, Service: svc.Name, Domain: svc.Domain})
	}
	slices.SortFunc(v.Checks, func(a, b StatusPageCheck) int {
		return strings.Compare(a.Project+"/"+a.Service, b.Project+"/"+b.Service)
	})
	v.Items = slices.DeleteFunc(v.Items, func(it StatusPageItem) bool {
		return !slices.ContainsFunc(v.Checks, func(c StatusPageCheck) bool { return c.ServiceID == it.ServiceID })
	})
	v.Incidents, err = c.statusIncidents(ctx, v.Items)
	return v, err
}

func (c *Monitoring) statusIncidents(ctx context.Context, items []StatusPageItem) ([]domain.Incident, error) {
	ids := make([]string, len(items))
	for i, it := range items {
		ids[i] = it.ServiceID
	}
	return c.store.ListIncidents(ctx, ids, time.Now().AddDate(0, 0, -statusDays), statusIncidents)
}

// SetStatusPage saves the settings; Traefik serves the page within seconds.
func (c *Monitoring) SetStatusPage(ctx context.Context, in StatusPageSettings) (StatusPageView, error) {
	in.Domain, in.Title = strings.ToLower(strings.TrimSpace(in.Domain)), strings.TrimSpace(in.Title)
	if err := c.checkStatusPage(ctx, &in); err != nil {
		return StatusPageView{}, err
	}
	b, err := json.Marshal(in)
	if err != nil {
		return StatusPageView{}, err
	}
	if err := c.store.SetSetting(ctx, StatusPageSetting, string(b)); err != nil {
		return StatusPageView{}, err
	}
	c.forgetStatusPage()
	c.mgr.KickDNS()
	return c.StatusPage(ctx)
}

func (c *Monitoring) checkStatusPage(ctx context.Context, in *StatusPageSettings) error {
	switch {
	case in.Enabled && in.Domain == "":
		return fmt.Errorf("%w: the status page needs a domain", domain.ErrInvalid)
	case in.Enabled && !c.cfg.Traefik.Enabled:
		return fmt.Errorf("%w: the status page is served through Traefik, which is off", domain.ErrInvalid)
	case len([]rune(in.Title)) > maxStatusName:
		return fmt.Errorf("%w: the title is longer than %d characters", domain.ErrInvalid, maxStatusName)
	}
	if in.Domain != "" {
		if err := c.checkOwnDomain(ctx, in.Domain); err != nil {
			return err
		}
		if a := c.Analytics(ctx); a.Enabled && a.Domain == in.Domain {
			return fmt.Errorf("%w: domain %q is the analytics server's", domain.ErrInvalid, in.Domain)
		}
	}
	items := []StatusPageItem{}
	for _, it := range in.Items {
		it.Name = strings.TrimSpace(it.Name)
		if it.Name == "" || len([]rune(it.Name)) > maxStatusName {
			return fmt.Errorf("%w: each app on the status page needs a public name of at most %d characters", domain.ErrInvalid, maxStatusName)
		}
		if slices.ContainsFunc(items, func(o StatusPageItem) bool { return o.ServiceID == it.ServiceID }) {
			return fmt.Errorf("%w: %s is on the status page twice", domain.ErrInvalid, it.Name)
		}
		if _, err := c.store.GetUptimeCheck(ctx, it.ServiceID); errors.Is(err, domain.ErrNotFound) {
			return fmt.Errorf("%w: %s has no uptime check", domain.ErrInvalid, it.Name)
		} else if err != nil {
			return err
		}
		items = append(items, it)
	}
	in.Items = items
	return nil
}

// checkOwnDomain checks a domain the manager serves something of its own at.
func (c *Monitoring) checkOwnDomain(ctx context.Context, d string) error {
	if !domain.ValidDomain(d) {
		return fmt.Errorf("%w: invalid domain %q", domain.ErrInvalid, d)
	}
	if d == c.cfg.Domain {
		return fmt.Errorf("%w: domain %q is the manager's own", domain.ErrInvalid, d)
	}
	svcs, err := c.store.ListAllServices(ctx)
	if err != nil {
		return err
	}
	for _, s := range svcs {
		if s.Domain == d {
			return fmt.Errorf("%w: domain %q is used by %s", domain.ErrInvalid, d, s.Name)
		}
	}
	return nil
}

// SetIncidentMessage sets what visitors read about an incident, "" for nothing.
func (c *Monitoring) SetIncidentMessage(ctx context.Context, id, message string) error {
	message = strings.TrimSpace(message)
	if len([]rune(message)) > maxStatusMessage {
		return fmt.Errorf("%w: the message is longer than %d characters", domain.ErrInvalid, maxStatusMessage)
	}
	if err := c.store.SetIncidentMessage(ctx, id, message); err != nil {
		return err
	}
	c.forgetStatusPage()
	return nil
}

func (c *Monitoring) forgetStatusPage() {
	c.status.mu.Lock()
	c.status.at = time.Time{}
	c.status.mu.Unlock()
}

// recordIncident opens or closes a service's incident.
func (c *Monitoring) recordIncident(ctx context.Context, serviceID string, down bool, at time.Time) error {
	if down {
		return c.store.OpenIncident(ctx, serviceID, at)
	}
	return c.store.CloseIncidents(ctx, serviceID, at)
}
