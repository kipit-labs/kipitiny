package network

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/mail"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/domain/cloudflare"
)

// Cloudflare Access asks an app's visitors to sign in at Cloudflare, before
// their requests reach the server. It only holds behind a tunnel: with public
// ports, whoever knows the server's address goes around it.
//
// The manager keeps one application per hostname. It is made before the app
// is deployed (EnsureAccess), so a protected app is never up without it, and
// kept in line by the DNS sync.

const (
	maxAccessRules = 100
	// cfAccessSetting holds the applications the manager made, by hostname.
	cfAccessSetting = "cloudflare_access_apps"
	accessTimeout   = 30 * time.Second
)

var accessGroupRe = regexp.MustCompile(`^[0-9a-fA-F-]{32,36}$`)

// accessApp is an application the manager made, and the hash of who it lets in.
type accessApp struct {
	Account string `json:"account"`
	ID      string `json:"id"`
	Hash    string `json:"hash"`
}

// accessWant is who may reach a hostname.
type accessWant struct {
	domain.CloudflareAccess
	serverID string
}

// AccessView is an app's Cloudflare Access, as its settings show it.
type AccessView struct {
	Cloudflare *domain.CloudflareAccess `json:"cloudflare"`
	// Unavailable is why it can't be turned on, empty when it can.
	Unavailable string `json:"unavailable,omitempty"`
	// Groups are the account's Access groups; GroupsError why they can't be
	// listed.
	Groups      []cloudflare.AccessGroup `json:"groups"`
	GroupsError string                   `json:"groupsError,omitempty"`
	// Status is the application's state as of the last sync.
	Status *DNSStatus `json:"status,omitempty"`
}

// NormalizeAccess trims, lowercases and sorts who may come in.
func NormalizeAccess(a domain.Access) domain.Access {
	if a.Cloudflare == nil {
		return a
	}
	clean := func(in []string) []string {
		var out []string
		for _, v := range in {
			if v = strings.ToLower(strings.TrimSpace(v)); v != "" {
				out = append(out, v)
			}
		}
		slices.Sort(out)
		return slices.Compact(out)
	}
	cf := domain.CloudflareAccess{Emails: clean(a.Cloudflare.Emails), Groups: clean(a.Cloudflare.Groups)}
	for _, d := range clean(a.Cloudflare.EmailDomains) {
		cf.EmailDomains = append(cf.EmailDomains, strings.TrimPrefix(d, "@"))
	}
	return domain.Access{Cloudflare: &cf}
}

// SameAccess reports whether a and b let the same people in.
func SameAccess(a, b domain.Access) bool {
	return (a.Cloudflare == nil) == (b.Cloudflare == nil) && (a.Cloudflare == nil || SpecHash(a.Cloudflare) == SpecHash(b.Cloudflare))
}

// ValidateAccess checks the people an app's Cloudflare Access lets in.
func ValidateAccess(a domain.Access) error {
	cf := a.Cloudflare
	if cf == nil {
		return nil
	}
	switch n := len(cf.Emails) + len(cf.EmailDomains) + len(cf.Groups); {
	case n == 0:
		return fmt.Errorf("%w: Cloudflare Access needs at least one email, email domain or group to let in", domain.ErrInvalid)
	case n > maxAccessRules:
		return fmt.Errorf("%w: Cloudflare Access takes at most %d emails, email domains and groups; use an Access group", domain.ErrInvalid, maxAccessRules)
	}
	for _, e := range cf.Emails {
		if p, err := mail.ParseAddress(e); err != nil || p.Address != e {
			return fmt.Errorf("%w: %q is not an email address", domain.ErrInvalid, e)
		}
	}
	for _, d := range cf.EmailDomains {
		if !domain.ValidDomain(d) {
			return fmt.Errorf("%w: %q is not an email domain (e.g. example.com)", domain.ErrInvalid, d)
		}
	}
	for _, g := range cf.Groups {
		if !accessGroupRe.MatchString(g) {
			return fmt.Errorf("%w: %q is not the ID of an Access group", domain.ErrInvalid, g)
		}
	}
	return nil
}

// checkAccess refuses Cloudflare Access where it wouldn't hold.
func (c *Network) checkAccess(ctx context.Context, s domain.Service, serverID string) error {
	if s.Access.Cloudflare == nil {
		return nil
	}
	if why := c.accessUnavailable(ctx, s, serverID); why != "" {
		return fmt.Errorf("%w: Cloudflare Access: %s", domain.ErrInvalid, why)
	}
	return nil
}

func (c *Network) accessUnavailable(ctx context.Context, s domain.Service, serverID string) string {
	switch {
	case s.Domain == "" || !HTTPRouted(s):
		return "the app needs a domain and a container port"
	case !c.ViaTunnel(ctx, serverID):
		return "the app's server must receive its traffic through a Cloudflare tunnel; with public ports, anyone knowing its address would go around it"
	case s.Access.Cloudflare != nil && c.accessKept(ctx, s.Domain, *s.Access.Cloudflare):
		return "" // in place, whether or not Cloudflare is still connected
	case !c.onCloudflare(ctx, s.Domain):
		return s.Domain + " must be in a zone of the connected Cloudflare account (Domains & DNS)"
	}
	return ""
}

// AccessOf is svc's Cloudflare Access with what its settings need.
func (c *Network) AccessOf(ctx context.Context, svc domain.Service) AccessView {
	v := AccessView{Cloudflare: svc.Access.Cloudflare, Groups: []cloudflare.AccessGroup{}}
	if v.Unavailable = c.accessUnavailable(ctx, svc, svc.ServerID); v.Unavailable != "" {
		return v
	}
	s := c.cf(ctx)
	s.mu.Lock()
	if st, ok := s.access[svc.Domain]; ok && v.Cloudflare != nil {
		v.Status = &st
	}
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, accessTimeout)
	defer cancel()
	cf := c.newDNS(c.cfToken(ctx))
	account, err := accessAccount(ctx, cf, svc.Domain)
	if err == nil {
		var groups []cloudflare.AccessGroup
		if groups, err = cf.AccessGroups(ctx, account); err == nil {
			v.Groups = append(v.Groups, groups...)
		}
	}
	switch {
	case cloudflare.Forbidden(err):
		v.GroupsError = "the Cloudflare token can't list the account's groups (it needs Account › Access: Organizations, Identity Providers, and Groups › Read)"
	case err != nil:
		v.GroupsError = err.Error()
	}
	return v
}

// accessAccount is the Cloudflare account of host's zone.
func accessAccount(ctx context.Context, cf DNS, host string) (string, error) {
	zones, err := cf.Zones(ctx)
	if err != nil {
		return "", err
	}
	z, ok := cloudflare.ZoneFor(zones, host)
	if !ok || z.Account.ID == "" {
		return "", fmt.Errorf("%s is in no zone the Cloudflare token can read", host)
	}
	return z.Account.ID, nil
}

// EnsureAccess makes sure Cloudflare protects svc's domain as set on svc (or
// on another app sharing the domain), and fails otherwise: nothing may be
// deployed there before.
func (c *Network) EnsureAccess(ctx context.Context, svc domain.Service) error {
	wants, err := c.wantedAccess(ctx, &svc)
	if err != nil {
		return err
	}
	w, ok := wants[svc.Domain]
	if !ok {
		return nil
	}
	if !c.ViaTunnel(ctx, svc.ServerID) {
		return fmt.Errorf("%w: %s uses Cloudflare Access, but its server has no Cloudflare tunnel anymore", domain.ErrInvalid, svc.Domain)
	}
	c.dns.syncing.Lock()
	defer c.dns.syncing.Unlock()
	if c.accessKept(ctx, svc.Domain, w.CloudflareAccess) {
		return nil
	}
	token := c.cfToken(ctx)
	if token == "" {
		return fmt.Errorf("%w: %s uses Cloudflare Access, but Cloudflare isn't connected", domain.ErrInvalid, svc.Domain)
	}
	ctx, cancel := context.WithTimeout(ctx, accessTimeout)
	defer cancel()
	cf := c.newDNS(token)
	account, err := accessAccount(ctx, cf, svc.Domain)
	if err != nil {
		return accessError(err)
	}
	apps, err := cf.AccessApps(ctx, account)
	if err != nil {
		return accessError(err)
	}
	return accessError(c.applyAccess(ctx, cf, account, svc.Domain, w.CloudflareAccess, apps))
}

// accessError tells what to do about a failed Access call.
func accessError(err error) error {
	switch {
	case err == nil:
		return nil
	case cloudflare.Forbidden(err):
		return fmt.Errorf("%w: the Cloudflare token can't manage Access (it needs Account › Access: Apps and Policies › Edit)", domain.ErrInvalid)
	case errors.Is(err, domain.ErrInvalid):
		return err
	}
	return fmt.Errorf("%w: Cloudflare Access: %s", domain.ErrInvalid, err.Error())
}

// wantedAccess is who may reach each protected hostname, with svc in place of
// its stored version.
func (c *Network) wantedAccess(ctx context.Context, svc *domain.Service) (map[string]accessWant, error) {
	svcs, err := c.store.ListAllServices(ctx)
	if err != nil {
		return nil, err
	}
	if svc != nil {
		svcs = append(slices.DeleteFunc(svcs, func(s domain.Service) bool { return s.ID == svc.ID }), *svc)
	}
	wants := map[string]accessWant{}
	for _, s := range svcs {
		if s.Domain != "" && s.Access.Cloudflare != nil {
			wants[s.Domain] = accessWant{*s.Access.Cloudflare, s.ServerID}
		}
	}
	return wants, nil
}

// ProtectedHosts are the hostnames Cloudflare Access protects on a server.
func (c *Network) ProtectedHosts(ctx context.Context, serverID string) (map[string]bool, error) {
	wants, err := c.wantedAccess(ctx, nil)
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	for host, w := range wants {
		if w.serverID == serverID {
			out[host] = true
		}
	}
	return out, nil
}

func (c *Network) accessApps(ctx context.Context) map[string]accessApp {
	out := map[string]accessApp{}
	if v, err := c.store.GetSetting(ctx, cfAccessSetting); err == nil {
		_ = json.Unmarshal([]byte(v), &out)
	}
	return out
}

func (c *Network) saveAccessApps(ctx context.Context, apps map[string]accessApp) error {
	b, _ := json.Marshal(apps)
	return c.store.SetSetting(ctx, cfAccessSetting, string(b))
}

// accessKept reports whether the application of host lets exactly a in, as of
// the last time the manager looked.
func (c *Network) accessKept(ctx context.Context, host string, a domain.CloudflareAccess) bool {
	app, ok := c.accessApps(ctx)[host]
	return ok && app.Hash == SpecHash(a)
}

// applyAccess makes the account hold host's application; apps are the ones it
// has. Applications the manager didn't make are left alone. The caller holds
// dns.syncing.
func (c *Network) applyAccess(ctx context.Context, cf DNS, account, host string, a domain.CloudflareAccess, apps []cloudflare.AccessApp) error {
	kept := c.accessApps(ctx)
	name := cloudflare.AccessAppName(host)
	app := cloudflare.AccessApp{Name: name, Domain: host}
	i := slices.IndexFunc(apps, func(x cloudflare.AccessApp) bool {
		return x.ID == kept[host].ID || x.Name == name && x.Covers(host)
	})
	if i < 0 {
		if j := slices.IndexFunc(apps, func(x cloudflare.AccessApp) bool { return x.Covers(host) }); j >= 0 {
			return fmt.Errorf("%w: %s already has a Cloudflare Access application kipitiny didn't create (%s): delete it in Cloudflare to let kipitiny manage it, or turn Cloudflare Access off here",
				domain.ErrInvalid, host, apps[j].Name)
		}
	} else {
		app = apps[i]
	}
	if i < 0 || !accessMatches(app, host, a) {
		// Not in place until Cloudflare says so.
		delete(kept, host)
		if i >= 0 {
			kept[host] = accessApp{Account: account, ID: app.ID}
		}
		if err := c.saveAccessApps(ctx, kept); err != nil {
			return err
		}
		app.Name, app.Domain, app.Policies = name, host, accessPolicies(app, a)
		var err error
		if i < 0 {
			c.log.Info("cloudflare access: protecting", "hostname", host)
			app.ID, err = cf.CreateAccessApp(ctx, account, app)
		} else {
			c.log.Info("cloudflare access: updating", "hostname", host)
			err = cf.UpdateAccessApp(ctx, account, app)
		}
		if err != nil {
			return err
		}
	}
	want := accessApp{Account: account, ID: app.ID, Hash: SpecHash(a)}
	if kept[host] == want {
		return nil
	}
	kept[host] = want
	return c.saveAccessApps(ctx, kept)
}

// accessPolicies is the one policy letting a in, in place of app's.
func accessPolicies(app cloudflare.AccessApp, a domain.CloudflareAccess) []cloudflare.AccessPolicy {
	p := cloudflare.AccessPolicy{Name: "Allowed people (" + cloudflare.ManagedComment + ")", Decision: "allow", Precedence: 1, Include: accessRules(a)}
	if i := slices.IndexFunc(app.Policies, func(x cloudflare.AccessPolicy) bool { return x.Name == p.Name }); i >= 0 {
		p.ID = app.Policies[i].ID
	}
	return []cloudflare.AccessPolicy{p}
}

func accessRules(a domain.CloudflareAccess) []cloudflare.AccessRule {
	var out []cloudflare.AccessRule
	for _, e := range a.Emails {
		out = append(out, cloudflare.AccessRule{Email: &cloudflare.AccessEmail{Email: e}})
	}
	for _, d := range a.EmailDomains {
		out = append(out, cloudflare.AccessRule{EmailDomain: &cloudflare.AccessEmailDomain{Domain: d}})
	}
	for _, g := range a.Groups {
		out = append(out, cloudflare.AccessRule{Group: &cloudflare.AccessGroupRef{ID: g}})
	}
	return out
}

// accessMatches reports whether app protects host for exactly a: another
// policy, even one added in Cloudflare, could let more people in.
func accessMatches(app cloudflare.AccessApp, host string, a domain.CloudflareAccess) bool {
	if !app.Covers(host) || len(app.Policies) != 1 || app.Policies[0].Decision != "allow" {
		return false
	}
	keys := func(rules []cloudflare.AccessRule) []string {
		out := make([]string, len(rules))
		for i, r := range rules {
			b, _ := json.Marshal(r)
			out[i] = strings.ToLower(string(b))
		}
		slices.Sort(out)
		return out
	}
	return slices.Equal(keys(app.Policies[0].Include), keys(accessRules(a)))
}

// syncAccess brings the applications of the protected hostnames in line. The
// returned function deletes the ones no longer wanted: it runs once their
// records and routes are gone. The caller holds dns.syncing.
func (c *Network) syncAccess(ctx context.Context, cf DNS, zones []cloudflare.Zone) (map[string]DNSStatus, func(), error) {
	wants, err := c.wantedAccess(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	type listed struct {
		apps []cloudflare.AccessApp
		err  error
	}
	accounts := map[string]listed{}
	appsOf := func(account string) ([]cloudflare.AccessApp, error) {
		l, ok := accounts[account]
		if !ok {
			l.apps, l.err = cf.AccessApps(ctx, account)
			accounts[account] = l
		}
		return l.apps, l.err
	}
	status := map[string]DNSStatus{}
	for _, host := range slices.Sorted(maps.Keys(wants)) {
		w := wants[host]
		z, ok := cloudflare.ZoneFor(zones, host)
		switch {
		case !c.ViaTunnel(ctx, w.serverID):
			err = errors.New("the server has no Cloudflare tunnel anymore, so visitors get the maintenance page")
		case !ok:
			err = errors.New(host + " is in no zone the Cloudflare token can read")
		default:
			var apps []cloudflare.AccessApp
			if apps, err = appsOf(z.Account.ID); err == nil {
				err = c.applyAccess(ctx, cf, z.Account.ID, host, w.CloudflareAccess, apps)
			}
		}
		if err = accessError(err); err != nil {
			c.log.Warn("cloudflare access", "hostname", host, "err", err)
			status[host] = DNSStatus{State: "error", Message: strings.TrimPrefix(err.Error(), domain.ErrInvalid.Error()+": ")}
			continue
		}
		status[host] = DNSStatus{State: "synced"}
	}
	return status, func() {
		kept := c.accessApps(ctx)
		n := len(kept)
		for host, app := range kept {
			if _, ok := wants[host]; ok || c.stillRouted(ctx, host) {
				continue
			}
			apps, err := appsOf(app.Account)
			if err == nil && slices.ContainsFunc(apps, func(x cloudflare.AccessApp) bool { return x.ID == app.ID }) {
				c.log.Info("cloudflare access: removing", "hostname", host)
				err = cf.DeleteAccessApp(ctx, app.Account, app.ID)
			}
			if err != nil {
				c.log.Warn("cloudflare access: remove", "hostname", host, "err", err) // again at the next sync
				continue
			}
			delete(kept, host)
		}
		if len(kept) != n {
			if err := c.saveAccessApps(ctx, kept); err != nil {
				c.log.Warn("cannot save the Cloudflare Access applications", "err", err)
			}
		}
	}, nil
}

// stillRouted reports whether a running app answers on host although its
// settings have another domain, until its next deploy.
func (c *Network) stillRouted(ctx context.Context, host string) bool {
	svcs, err := c.store.ListAllServices(ctx)
	if err != nil {
		return true
	}
	return slices.ContainsFunc(svcs, func(s domain.Service) bool {
		if s.Domain == host || s.CurrentDeploymentID == "" {
			return false
		}
		d, err := c.store.GetDeployment(ctx, s.CurrentDeploymentID)
		return err == nil && d.Config.Domain == host
	})
}

// checkTunnelRemoval refuses to open the public ports of a server whose apps
// Cloudflare Access protects.
func (c *Network) checkTunnelRemoval(ctx context.Context, sv domain.Server) error {
	if c.TunnelToken(sv) != "" {
		return nil
	}
	hosts, err := c.ProtectedHosts(ctx, sv.ID)
	if err != nil || len(hosts) == 0 {
		return err
	}
	return fmt.Errorf("%w: Cloudflare Access protects %s here, which only holds behind the tunnel: turn it off there first",
		domain.ErrInvalid, strings.Join(slices.Sorted(maps.Keys(hosts)), ", "))
}
