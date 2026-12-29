---
title: Sleep mode
description: Stop rarely used projects when nobody uses them and start them on the next request
order: 17
---

A small server can host many projects that are rarely used: staging, demos,
previews, side projects. Sleep mode stops every service of a project after a
while without traffic, databases and workers too, and starts them again on
the next request, so an idle project costs no memory. Or it stops only the
[apps on a domain](#each-app-alone), each on its own.

## Turning it on

In the project's *Settings*, turn on **Sleep mode**. It sleeps after 30
minutes without visits, or what you set (5 minutes to 30 days). It applies right away, without a deploy, and isn't part
of compose files, so a git-linked project keeps it across syncs. Agents use
the `set_sleep` MCP tool, the API `PUT /api/projects/{id}/sleep` with
`sleepAfterSeconds` (and `scope`, `all` or `apps`, for [what
sleeps](#each-app-alone)).

A request through Traefik is what wakes a project, so it needs at least one
app with a domain and a container port, and no service whose traffic goes
around Traefik:

- apps with [published ports](/docs/services);
- apps on the host network.

When it can't sleep, the settings say why.

Calls between services on the project network don't go through Traefik
either: they neither keep the project awake nor wake it. Since the whole
project sleeps and wakes together, that's only a concern for traffic from
outside the project.

## How it works

- Every minute the manager reads each server's Traefik request counters. A
  project whose apps' counters didn't move for its idle time is put to
  sleep: its apps stop, then its databases (containers are kept, so waking
  is a plain start). A stopped service stays as it is.
- The next visitor of any of its apps gets a **Starting…** page while the
  project starts: databases first, then the apps once their databases are
  ready, each after the services it `depends_on` in its
  [compose file](/docs/compose) (at most two minutes per service; jobs that
  already ran aren't run again). It reloads to the app as soon as a replica is ready, or says the
  app couldn't start after two minutes. API calls (requests that don't
  accept HTML) get `503 Service Unavailable` with `Retry-After` instead, so
  clients retry.
- Background workers and cron daemons inside the project don't run while
  it sleeps. Keep sleep for projects where that's fine, or use
  [scheduled jobs](/docs/jobs) instead.
- A deploy, a rollback, a start, a database backup or restore, a data query,
  a terminal and a [scheduled job](/docs/jobs) wake the project (a job keeps
  it awake while it runs). It falls asleep again after its idle
  time. A stop wins: a stopped service stays stopped, requests don't wake
  it.
- While one of its apps is in [maintenance
  mode](/docs/domains#maintenance-page), an awake project doesn't fall asleep,
  since maintenance keeps the replicas running. Its idle time starts once
  maintenance ends.
- A sleeping service raises no "down" alert, and its [uptime
  check](/docs/monitoring#uptime-checks) pauses. While the app is awake the
  check's requests count like any other: with an idle time longer than the
  check's interval, it never falls asleep.
- After a manager restart, every project counts as just used: none falls
  asleep before its full idle time.

## Each app alone

Pick **Each app alone** instead of **Whole project** when the project does work
nobody requests (a worker, a queue, a bot) or has an app that is always in use
next to one that rarely is. Then:

- each app with a domain and a container port sleeps after the project's idle
  time without a request *to it*, and its next request starts it again. The
  idle time is the same for all of them;
- everything else keeps running: databases, workers, apps without a domain,
  with published ports or on the host network. They don't prevent the others
  from sleeping;
- waking an app starts nothing else, except the sleeping apps it
  [`depends_on`](/docs/compose), directly or not: they start before it. A
  deploy, a start, a terminal or a [scheduled job](/docs/jobs) of the app wakes
  the same ones. A backup or a query of a database wakes nothing: it never
  slept.

Calls between services don't go through Traefik, so they can't wake an app.
Declare them with `depends_on` in the compose file: an app stays up while a
running service depends on it, and sleeps once that one does. An app that is
called without it being declared may be asleep when the call comes.

An app in [maintenance mode](/docs/domains#maintenance-page) doesn't fall
asleep, since maintenance keeps the replicas running. One that was already
asleep stays so, and visits don't wake it, until maintenance ends or you start
or deploy it.

The settings list which services sleep and which keep running. Changing what
sleeps starts everything that is asleep. [Previews](/docs/previews) sleep
whole.

## Seeing it

The project's settings say **Awake** or **Asleep**; its services and the canvas
show it too; `get_app_status` reports `sleeping`. The pages of an asleep project
and of its services have a **Wake now** button, for people with the *deploy*
permission.

The first request after a sleep waits for the project to start: a few
seconds for most, longer for heavy apps or databases. Keep sleep for projects
where that's fine.

## The starting page

Once sleep mode is on, change it in the project's *Settings*, under
**Starting page**, like the [maintenance
page](/docs/domains#maintenance-page): a title and a message, or a whole
HTML document of your own (up to 64 KiB). The manager adds a `Refresh: 3`
header, so a custom page reloads too without any script. **Open the saved
page** shows it without waking the project. Agents set it with the
`set_maintenance` MCP tool (`starting_title`, `starting_message`,
`starting_html`), the API with `starting` in `PUT
/api/projects/{id}/maintenance`. Like the maintenance page, it isn't part of
compose files.
