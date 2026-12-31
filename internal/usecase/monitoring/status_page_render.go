package monitoring

import (
	"bytes"
	"context"
	"fmt"
	"html/template"
	"math"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// What visitors read about an app: never why it is so.
const (
	statusUp          = "Operational"
	statusDown        = "Down"
	statusMaintenance = "Maintenance"
	statusUnknown     = "Not monitored"
)

type statusApp struct {
	Name, State, Uptime string
	Days                []statusDay
}

type statusDay struct{ Class, Label string }

type statusIncident struct {
	Name, Message, Start, Lasted string
	StartISO                     string
}

// StatusPageHTML is the public page, ErrNotFound when it is off. It holds
// the names and messages an admin wrote, and nothing else about the apps:
// no project, server, address or error.
func (c *Monitoring) StatusPageHTML(ctx context.Context) ([]byte, error) {
	c.status.mu.Lock()
	defer c.status.mu.Unlock()
	if time.Since(c.status.at) >= statusCache {
		// A visitor who leaves doesn't fail the render others wait for.
		body, err := c.renderStatusPage(context.WithoutCancel(ctx), time.Now().UTC())
		if err != nil {
			return nil, err
		}
		c.status.body, c.status.at = body, time.Now()
	}
	if c.status.body == nil {
		return nil, domain.ErrNotFound
	}
	return c.status.body, nil
}

// renderStatusPage returns nil when the page is off.
func (c *Monitoring) renderStatusPage(ctx context.Context, now time.Time) ([]byte, error) {
	v, err := c.StatusPage(ctx)
	if err != nil || !v.Enabled {
		return nil, err
	}
	names := map[string]string{}
	ids := []string{}
	for _, it := range v.Items {
		names[it.ServiceID] = it.Name
		ids = append(ids, it.ServiceID)
	}
	first := now.AddDate(0, 0, 1-statusDays)
	days, err := c.store.ListUptimeDays(ctx, ids, first)
	if err != nil {
		return nil, err
	}
	counts := map[string]domain.UptimeDay{}
	for _, d := range days {
		counts[d.ServiceID+d.Day] = d
	}
	apps := []statusApp{}
	states := map[string]int{}
	for _, it := range v.Items {
		a := statusApp{Name: it.Name}
		if a.State, err = c.statusOf(ctx, it.ServiceID); err != nil {
			return nil, err
		}
		states[a.State]++
		var checks, failures int
		for i := range statusDays {
			day := first.AddDate(0, 0, i)
			n := counts[it.ServiceID+day.Format(time.DateOnly)]
			checks, failures = checks+n.Checks, failures+n.Failures
			a.Days = append(a.Days, statusDay{Class: dayClass(n), Label: day.Format("2 Jan") + ": " + uptimeText(n.Checks, n.Failures)})
		}
		a.Uptime = uptimeText(checks, failures)
		apps = append(apps, a)
	}
	incidents := []statusIncident{}
	for _, i := range v.Incidents {
		s := statusIncident{Name: names[i.ServiceID], Message: i.Message, Start: i.StartedAt.UTC().Format("2 Jan 2006, 15:04 UTC"), StartISO: i.StartedAt.UTC().Format(time.RFC3339), Lasted: "Ongoing"}
		if i.EndedAt != nil {
			s.Lasted = "Lasted " + lasted(i.EndedAt.Sub(i.StartedAt))
		}
		incidents = append(incidents, s)
	}
	title := v.Title
	if title == "" {
		title = "Status"
	}
	summary, class := "All systems operational", "up"
	switch {
	case states[statusDown] > 0:
		summary, class = "Some systems are down", "down"
	case states[statusMaintenance] > 0:
		summary, class = "Maintenance in progress", "partial"
	case states[statusUp] == 0:
		summary, class = "Nothing is monitored right now", "none"
	}
	var b bytes.Buffer
	err = statusTmpl.Execute(&b, map[string]any{
		"Title": title, "Summary": summary, "Class": class, "Apps": apps, "Incidents": incidents,
		"Days": statusDays, "Updated": now.Format("2 Jan 2006, 15:04 UTC"),
	})
	return b.Bytes(), err
}

// statusOf is a published app's state. An app asleep is up: a visit wakes it.
func (c *Monitoring) statusOf(ctx context.Context, serviceID string) (string, error) {
	svc, err := c.store.GetService(ctx, serviceID)
	if err != nil {
		return "", err
	}
	p, err := c.store.GetProject(ctx, svc.ProjectID)
	if err != nil {
		return "", err
	}
	chk, err := c.store.GetUptimeCheck(ctx, serviceID)
	if err != nil {
		return "", err
	}
	_, problem := uptimeTarget(svc, chk)
	switch {
	case svc.InMaintenance(p):
		return statusMaintenance, nil
	case !chk.Enabled || problem != "" && !svc.Sleeping || len(chk.Recent) == 0:
		return statusUnknown, nil
	case chk.Down:
		return statusDown, nil
	}
	return statusUp, nil
}

func dayClass(d domain.UptimeDay) string {
	switch {
	case d.Checks == 0:
		return "none"
	case d.Failures == 0:
		return "up"
	case d.Failures*20 < d.Checks: // under 5 %
		return "partial"
	}
	return "down"
}

// uptimeText rounds down, so that 100% means no failed check.
func uptimeText(checks, failures int) string {
	if checks == 0 {
		return "no data"
	}
	pct := math.Floor(float64(checks-failures)/float64(checks)*10000) / 100
	return fmt.Sprintf("%g%% uptime", pct)
}

func lasted(d time.Duration) string {
	h, m := int(d.Hours()), int(d.Minutes())%60
	switch {
	case d < time.Minute:
		return "less than a minute"
	case h == 0:
		return fmt.Sprintf("%d min", m)
	case h < 24:
		return fmt.Sprintf("%d h %d min", h, m)
	}
	return fmt.Sprintf("%d d %d h", h/24, h%24)
}

// statusTmpl has no scripts and loads nothing (see its CSP in delivery/http).
var statusTmpl = template.Must(template.New("status").Parse(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>{{.Title}}</title>
    <style>
      :root {
        color-scheme: light dark;
        --bg: #fafafa; --card: #fff; --line: #e4e4e7; --fg: #18181b; --muted: #62626b;
        --up: #16a34a; --partial: #d97706; --down: #dc2626; --none: #d4d4d8;
        --up-text: #15803d; --partial-text: #b45309; --down-text: #b91c1c;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --bg: #09090b; --card: #131316; --line: #27272a; --fg: #fafafa; --muted: #a1a1aa;
          --up: #22c55e; --partial: #f59e0b; --down: #ef4444; --none: #3f3f46;
          --up-text: #4ade80; --partial-text: #fbbf24; --down-text: #f87171;
        }
      }
      * { box-sizing: border-box; }
      body { margin: 0; padding: 48px 16px; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere; }
      main { max-width: 48rem; margin: 0 auto; }
      h1 { margin: 0 0 20px; font-size: 1.75rem; line-height: 1.2; }
      h2 { margin: 40px 0 12px; font-size: 1.125rem; }
      h3 { margin: 0; font-size: 1rem; font-weight: 600; }
      p { margin: 0; }
      ul { list-style: none; margin: 0; padding: 0; }
      .summary, .list > li { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
      .summary { display: flex; align-items: center; gap: 10px; font-size: 1.125rem; font-weight: 600; }
      .summary::before { content: ""; flex: none; width: 12px; height: 12px; border-radius: 50%; background: var(--none); }
      .summary.up::before { background: var(--up); }
      .summary.partial::before { background: var(--partial); }
      .summary.down::before { background: var(--down); }
      .list { display: grid; gap: 12px; }
      .row { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 16px; }
      .muted { color: var(--muted); font-size: 0.875rem; }
      .state { font-size: 0.875rem; font-weight: 600; color: var(--muted); }
      .Operational { color: var(--up-text); }
      .Maintenance { color: var(--partial-text); }
      .Down { color: var(--down-text); }
      .days { display: flex; gap: 1px; height: 32px; margin: 12px 0 6px; }
      .days span { flex: 1; min-width: 1px; border-radius: 1px; background: var(--none); }
      .days .up { background: var(--up); }
      .days .partial { background: var(--partial); }
      .days .down { background: var(--down); }
      .message { margin-top: 8px; white-space: pre-line; }
      footer { margin-top: 40px; }
    </style>
  </head>
  <body>
    <main>
      <h1>{{.Title}}</h1>
      <p class="summary {{.Class}}">{{.Summary}}</p>
      {{if .Apps}}<h2>Services</h2>
      <ul class="list">{{range .Apps}}
        <li>
          <div class="row"><h3>{{.Name}}</h3><span class="state {{.State}}">{{.State}}</span></div>
          <div class="days" role="img" aria-label="Last {{$.Days}} days: {{.Uptime}}">{{range .Days}}<span class="{{.Class}}" title="{{.Label}}"></span>{{end}}</div>
          <div class="row muted"><span>{{$.Days}} days ago</span><span>{{.Uptime}}</span><span>Today</span></div>
        </li>{{end}}
      </ul>{{end}}
      <h2>Incidents</h2>
      {{if .Incidents}}<ul class="list">{{range .Incidents}}
        <li>
          <h3>{{.Name}} was unavailable</h3>
          <p class="muted"><time datetime="{{.StartISO}}">{{.Start}}</time>&emsp;{{.Lasted}}</p>{{if .Message}}
          <p class="message">{{.Message}}</p>{{end}}
        </li>{{end}}
      </ul>{{else}}<p class="muted">None in the last {{.Days}} days.</p>{{end}}
      <footer class="muted">Updated {{.Updated}}</footer>
    </main>
  </body>
</html>
`))
