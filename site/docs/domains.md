---
title: Domains and HTTPS
description: HTTPS for the manager, Cloudflare Tunnel and Cloudflare DNS
order: 11
---

## HTTPS for the manager

Set `KIPITINY_DOMAIN=kipitiny.example.com` (DNS pointing at the server) and the
manager's Traefik routes that domain to the UI with a Let's Encrypt certificate,
like any app. In a container, the manager attaches itself to the proxy network,
so port 3000 no longer needs to be published: drop it from the compose file or
bind it to `127.0.0.1` for SSH-tunnel access. Run on the host, the manager is
reached through `host.docker.internal`, so it must listen on the Docker bridge
(the default `:3000` does).

### Limiting who reaches the manager

`KIPITINY_ALLOW_FROM=10.99.0.0/16` (comma-separated CIDRs or IPs) lets only
those clients reach the manager's domain, UI, API and MCP alike: a VPN range,
an office IP. Others get `403`, while the apps on the same Traefik stay
public. Traefik checks the address the connection comes from, so:

- Behind a Cloudflare Tunnel or a proxied record every request comes from
  Cloudflare, and nobody matches: use it only on a domain that reaches the
  server directly.
- Over a VPN, the domain must resolve to the server's VPN address for its
  clients (the VPN's DNS, or a hosts entry); keep the public record, which
  Let's Encrypt needs to renew the certificate.
- Callers outside the list stop working: CI running `kipitiny deploy`, git
  push webhooks (the branch is still checked on its interval). Remote
  servers keep working: the path they read their configuration from
  (`/api/pages/`) stays open.

## Path routes

By default an app gets its whole domain. With `routes` in its
[`x-kipitiny`](/docs/compose#x-kipitiny-per-service) block, only the listed
path prefixes reach it, each over its own scheme and container port:

```yaml
services:
  server:
    image: ghcr.io/example/server:1.4.0
    expose: ["80"]
    x-kipitiny:
      domain: app.example.com
      routes:
        - paths: [/my.api.Service/]
          scheme: h2c
        - paths: [/api, /ws]
```

In the UI, the same rows are under *Settings › Networking › Domain*: path
prefixes separated by spaces or commas, the scheme and an optional port.

- **gRPC** needs `scheme: h2c`: Traefik then talks HTTP/2 to the container
  without TLS. Streams that stay open longer than a minute also need
  [`KIPITINY_TRAEFIK_READ_TIMEOUT=0`](/docs/configuration): Traefik
  otherwise cuts them after 60 s. h2c paths go without the retry
  Traefik otherwise adds during rollouts, which would hold a bidirectional
  stream back: gRPC clients reconnect on their own.
- **WebSockets** work on the default `http` scheme.
- While the app is down, its paths show the maintenance page below.

### One domain, several services

Services of the same project can share a domain: each one lists its paths in
`routes`, and at most one has no `routes` and takes every other path. Without
such a catch-all, other paths get a 404. Two services can't list the same
path, and a domain belongs to one project.

```yaml
services:
  dashboard:
    image: ghcr.io/example/dashboard:2.1.0
    expose: ["80"]
    x-kipitiny:
      domain: app.example.com   # everything else
  server:
    image: ghcr.io/example/server:1.4.0
    expose: ["80"]
    ports: ["3478:3478/udp"]
    x-kipitiny:
      domain: app.example.com
      routes:
        - paths: [/my.api.Service/]
          scheme: h2c
        - paths: [/api, /ws]
```

- The domain has one DNS record. When any of its services publishes ports,
  the record points straight at the server, never through Cloudflare's proxy,
  for all of them. Behind a [Cloudflare Tunnel](#cloudflare-tunnel-no-open-ports)
  that can't work, so a service with published ports can't share its domain
  with services serving HTTP there.
- Middlewares (basic auth, IP allowlist…) apply to each service's own paths.
  [Analytics](/docs/analytics) count a domain through one of its services.
- [Previews](/docs/previews) give the services sharing a domain one preview
  domain too.

## Maintenance page

When an app's domain has no replica to answer (stopped, crashed, or a deploy
whose replica never got ready), visitors get a plain page saying the app will
be back soon, with the project's name, instead of Traefik's bare 404 or 502.
It answers `503` with `Retry-After`, so search engines come back later instead
of indexing it, and uptime checks still see the app as down. Replies the app
sends itself, including its own 503s, pass through unchanged.

The page belongs to the project: every app of the project shows the same one.
Change it in the project's *Settings › Maintenance*: a title and a message, or
a whole HTML document of your own (up to 64 KiB; inline its styles and images,
or load them from another site, since the app is down). **Open the saved page**
shows it.

**Maintenance mode** in the same card sends every visitor of every app of the
project to the page while the replicas keep running, e.g. during a long
migration or manual work. IPs or ranges listed under *Still reach the apps*
get the apps as usual (through each app's access settings), to check them
before reopening. It applies within seconds and restarts nothing; agents turn
it on with the `set_maintenance` MCP tool, or call
`PUT /api/projects/{id}/maintenance`. It is not part of compose files, so git
projects set it there too, and a sync keeps it.

**One app alone**: in a project with several apps on a domain, the card lists
them. Each follows the project unless you set it to **On** (that app alone is
in maintenance) or **Off** (it stays open while the project is in maintenance).
The page and the allowed IPs stay the project's. Apps that
[share a domain](#one-domain-several-services) by path are independent too.
Agents pass `apps` to `set_maintenance` (`{"web": "on"}`), the API is
`PUT /api/services/{id}/maintenance` with `mode`: `inherit`, `on` or `off`. The
canvas marks the apps in maintenance. [Previews](/docs/previews) don't take
these modes from their project.

Visits don't wake an [asleep](/docs/sleep) app that is in maintenance.

The manager serves these pages through each server's Traefik: there is no
extra container. Remote servers fetch them from the manager's domain, so they
need `KIPITINY_DOMAIN`; without it their apps keep Traefik's own errors.

## Cloudflare Tunnel (no open ports)

To keep ports 80/443 closed, let traffic come in through a
[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/):

1. In Cloudflare Zero Trust, create a tunnel (Networks → Tunnels, type
   *cloudflared*) and copy its token.
2. Either connect Cloudflare in *Settings* (below), which adds each service's
   hostname to the tunnel, or add public hostnames yourself: `example.com` and
   `*.example.com`, both with service **HTTPS** `kipitiny-traefik:443`, and
   under TLS enable **No TLS Verify** and **Match SNI to Host**. Check that DNS
   has a proxied `* CNAME <tunnel-id>.cfargotunnel.com` record, and add it if
   the dashboard didn't.
3. Paste the token in *Infrastructure › Servers › Network* (globe button), or start
   the manager with `KIPITINY_CLOUDFLARE_TUNNEL_TOKEN=<token>` for its own
   server (with `KIPITINY_DOMAIN`), and publish no port in the compose file.

The manager then runs `kipitiny-cloudflared` next to Traefik, and Traefik
publishes no ports and requests no Let's Encrypt certificates: Cloudflare
serves the public certificate, and Traefik's own certificate only protects the
hop from cloudflared. Service domains need no per-app setup as long as they
match a hostname of the tunnel. Cloudflare's free certificate covers one level
of subdomain (`app.example.com`, not `a.b.example.com`).

Each server can have its own tunnel (one token per server; create one tunnel
per server): the manager runs cloudflared on every server with a token, and
those servers publish no ports. With Cloudflare connected, each app's hostname
points at the tunnel of the server running it. Apps deployed before switching keep working, but redeploy them to drop
their Let's Encrypt labels (Traefik logs a "nonexistent certificate resolver"
error until then).

## Cloudflare DNS

List your domains in *Infrastructure › Domains & DNS* and connect Cloudflare
there with an API token (*My Profile › API Tokens*) allowed
**Zone › Zone › Read** and **Zone › DNS › Edit**, plus **Account › Cloudflare
Tunnel › Edit** with a tunnel (and more for [Access](#cloudflare-access)). Connecting adds the token's zones to the list,
so you don't type them in; a zone whose SSL/TLS mode is Full or Full (strict)
comes in **Proxied**. For every service domain in one of the token's
zones, the manager then keeps the DNS record in sync:

- an **A** record to the server's public IP (detected, or set under
  *Infrastructure › Servers*), proxied if the domain is marked **Proxied**;
- behind the tunnel, a proxied **CNAME** to it, and the tunnel's route to
  Traefik.

Records are synced seconds after a domain changes and every ten minutes; the
refresh button on the Cloudflare card (or the `sync_dns` MCP tool) syncs them
right away and detects public IPs again. Records are created, updated and
removed as services come and go; they carry
the comment `managed by kipitiny`, and records without it are never changed (a
service whose name already has one shows a DNS conflict). Certificates for these
domains come from Let's Encrypt through the Cloudflare DNS challenge, so they
work behind the proxy too; Traefik gets the token for that. Proxied domains
need the zone's SSL/TLS mode on **Full (strict)**. Services deployed before
connecting keep their certificate settings until their next deploy.

Cloudflare's free certificate covers the zone and one level under it
(`*.example.com`): a proxied name deeper than that, like `api.dev.example.com`,
gets a TLS error at Cloudflare's edge (the browser shows a blank error page).
The service shows a DNS warning then: pick a single-level name
(`api-dev.example.com`), turn off **Proxied** for its domain, or order an
advanced certificate in Cloudflare. Behind a tunnel, records are always
proxied, so only the first and last options work.

DNS follows a domain change right away, but Traefik routes the new domain
after the service's next deploy: until then the service shows in yellow, with a
**Deploy now** button.

## Cloudflare Access

[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/)
makes visitors sign in at Cloudflare, with a code sent by email or an identity
provider of your account, before any request reaches the server. That suits
staging, previews and admin tools.

Turn it on in an app's *Settings › Access › Cloudflare Access*, with who gets in:
emails, whole email domains, or Access groups of the account (`set_cloudflare_access` in
MCP, `x-kipitiny.access` in a [compose file](/docs/compose)). It applies right
away, for every path of the domain. It needs:

- the server behind a [Cloudflare Tunnel](#cloudflare-tunnel-no-open-ports). With public
  ports, anyone who knows the server's address would go around Cloudflare, so
  kipitiny refuses Access there, and refuses to remove the tunnel of a server
  whose apps use it;
- the domain in a zone of the connected account, and
  **Account › Access: Apps and Policies › Edit** on the API token. To pick groups,
  also **Account › Access: Organizations, Identity Providers, and Groups › Read**.

The manager keeps one Access application per domain, named
`<domain> (managed by kipitiny)`. Every sync puts back the people set here, removes
other policies from it, and leaves its other settings alone (identity providers,
session length…). It follows the domain when it changes, and is deleted with the
app. Applications you made yourself are never touched: a domain that already has
one can't turn Access on here.

A protected app is never up without it: turning Access on, and each deploy, fail
if Cloudflare doesn't have the application. The [previews](/docs/previews) of a
protected app are protected the same way, each on its own domain.

- Webhooks, mobile apps and API clients can't sign in, so they are stopped. To let
  one path through, add your own Access application for that path
  (`app.example.com/webhook`) in Cloudflare, with a *Bypass* policy.
- Access guards the domain, not the app's published host ports: those are reached
  at the server's address. Bind them to `127.0.0.1`, or don't publish any.
- An [uptime check](/docs/monitoring) of the domain gets Cloudflare's sign-in page, so
  it stays up even when the app is down.
- Disconnecting Cloudflare leaves the applications in place, still protecting.
- If you take `KIPITINY_CLOUDFLARE_TUNNEL_TOKEN` out of the configuration, the
  protected domains of that server show the maintenance page.

For local testing use a `*.localhost` domain and alternate ports, e.g.
`KIPITINY_HTTP_PORT=8081 KIPITINY_HTTPS_PORT=8443`, then
`curl -k https://app.localhost:8443` (Traefik serves its default self-signed cert).
