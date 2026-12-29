---
title: Sign-in providers
description: Apps signing in with a kipitid of the server, or any OpenID Connect provider
order: 23
---

> An app can sign in with a [kipitid](https://github.com/kipit-labs/kipitid) running on the server: kipitiny makes the app's OpenID Connect client there and fills the app's settings, so there is nothing to copy between them. Any other OpenID Connect provider (Authentik, Keycloak, Zitadel, Pocket ID…) works too, [entered by hand](#any-other-provider): you make each app's client there.

## Providers

A kipitid is a provider as soon as it runs: it is an app service whose environment has `KIPITID_PROVISION_SECRET`: the **kipitid** template generates it. The secret lets kipitiny make and delete the clients of the apps it links, and nothing else: kipitid only deletes the clients it made this way. It needs kipitid 0.8.0 or later: an older one refuses the link and says to update it.

kipitiny reaches it at its address on the proxy network when it runs on this server, else at its public URL (`KIPITID_APP_URL`), which is also the issuer the apps get.

**Integrations › Sign-in providers** lists them with the apps signing in with each, whatever their project; without one yet, it installs a kipitid. The kipitid itself is a service like any other, in its own project: its backups, logs and deploys are there.

### Any other provider

**Integrations › Sign-in providers › Add a provider** (`POST /api/sign-in-providers` with `name` and `issuer`), for admins. The issuer is the URL the provider gives, kept to the letter, the last `/` included; kipitiny reads its `/.well-known/openid-configuration` before adding it. It can run anywhere, on this server too.

kipitiny can't make clients there, so linking an app differs:

- the form shows the redirect URI. Make a client with it at the provider, then paste its client ID and secret (`clientId` and `clientSecret` in the API and MCP, with the `oidc` profile);
- who can sign in is chosen at the provider;
- unlinking the app, or deleting it, leaves the client there: delete it yourself;
- a template can't be linked while it installs: install it, then link it from its page;
- a kipit app only signs in with it: people, friends and groups are synced by a kipitid only.

Linking to one needs the **Sign-in providers** [feature](/docs/users#server-features), besides the **env** permission on the app. On the **Map**, its apps carry its name; it has no place of its own there.

To change its name or issuer, unlink its apps, delete it and add it again. These providers are for apps: the ones people sign in to kipitiny itself with are in [Single sign-on](/docs/users#single-sign-on).

## Linking an app

- **Installing a template** that signs in with a provider (kipitrek, kipitfit, kipitchat, kipitshare): pick the provider in the form's **Sign-in** (`sign_in` in MCP's `install_template`, `signIn` in the API). With one provider, it is picked already. The app is linked before its first deploy; if that fails, it is installed with its own accounts, the form says so and the manager's log says why.
- **An app already running:** **Link an app** in **Sign-in providers**, the **Sign-in** card of the app's **Overview** tab, or a line drawn from the app's pink dot to the provider on the **Map**. All three know the apps of those templates, by their image or icon, and ask for the settings of [any other app](#any-other-app). `link_sign_in` (MCP) and `PUT /api/services/{id}/sign-in` take them too.

Linking:

1. makes the app's client at the kipitid: for a **kipit** app (one of the kipit apps, synced with kipitid's people), from the app's URL; for any other (**oidc**: Grafana, Immich…), with the redirect URI `https://<app domain><callback>`. Its client ID is the app's name (its project's, for a service called `app`), or `<name>-2`… when taken;
2. writes the issuer, the client ID and the secret into the app's env entries (the secret as a write-only entry);
3. redeploys the app.

The app needs a domain. Linking needs the **env** permission on the app, and either the **Sign-in providers** [feature](/docs/users#server-features) or the **env** permission on the provider's project. Members don't have the feature by default: a linked kipit app receives the profile of everyone who may sign in to it.

On the **Map**, providers stand next to Traefik, outside their project. Each linked app carries its provider's name; select the app or the provider to see the lines between them, which stay when you close its details. A provider's details list its apps.

### Any other app

An app that signs in with OpenID Connect and reads its settings from its environment can be linked too. Its documentation gives what the form asks for:

- the **callback path**, where the provider sends people back. The form shows the whole redirect URI;
- the **variables** that take the issuer, the client ID and the client secret;
- if it has one, the variable that turns its **own sign-in off**, as `NAME=value`.

For example, [Miniflux](https://miniflux.app/docs/howto.html#oauth2-oidc), running at `rss.example.com`:

1. Linking fills three variables and nothing else, so first add the ones that never change in its **Environment** tab: `OAUTH2_PROVIDER=oidc`, `OAUTH2_REDIRECT_URL=https://rss.example.com/oauth2/oidc/callback` and `OAUTH2_USER_CREATION=1`, which lets new people in.
2. In its **Sign-in** card, **Link to a provider**, then:

   | Field | Value |
   |---|---|
   | Callback path | `/oauth2/oidc/callback` |
   | Issuer variable | `OAUTH2_OIDC_DISCOVERY_ENDPOINT` |
   | Client ID variable | `OAUTH2_CLIENT_ID` |
   | Client secret variable | `OAUTH2_CLIENT_SECRET` |
   | Own sign-in off | `DISABLE_LOCAL_AUTH=true` |

3. **Link** makes the client and redeploys Miniflux.

Some apps need more care:

- **An app that wants the provider's URLs one by one** (Grafana): set them by hand from the provider's `<issuer>/.well-known/openid-configuration`, and give any unused name, such as `OIDC_ISSUER`, as the issuer variable.
- **An app set up in its own admin pages** (Immich, Nextcloud) can't be linked: the client secret is never shown. Make its client in the provider's admin pages and copy it to the app's.

## Who can sign in

**Who can sign in**, when installing or linking an app, is everyone the provider knows, or **Only some groups**. Change it any time from the app's **Sign-in** card, without a redeploy.

The groups are kipitid's, shared by its apps (`family`, `friends`…): add them and choose who is in them in kipitid's **Admin › Groups**. Its admins can always sign in. This needs a kipitid with shared groups: an older one says to update it.

- A **kipit** app only receives the people who may sign in to it. Someone who loses access is signed out of it at its next sync, and their data stays.
- Any other app refuses them at their next sign-in: a session the app already gave them lasts until it ends there.
- Groups only count for people signing in with the provider. With accounts of its own, the app is open to those too: turn them off with **Only sign in with…**.

kipitid keeps the choice and its admins can change it there; kipitiny shows what kipitid says. Changing it needs the same permissions as linking. In MCP, it is `groups` in `link_sign_in`, `sign_in_groups` in `install_template`, and `set_sign_in_access`; in the API, `restricted` and `allowedGroups` when linking, `signInAccess` when installing, and `PUT /api/services/{id}/sign-in/access`.

## The provider as the only way in

**Only sign in with…** turns the app's own passwords and sign-up off, so opening the app goes to the provider. It is on by default when installing, and off when linking an app already in use: accounts that exist only in the app are locked out. Change it any time from the app's **Sign-in** card, which redeploys it.

The app then needs no admin of its own: a kipit app's admins are kipitid's, once signed in with a second factor. The install form then leaves out what only the app's own accounts need, such as the setup token. If the link fails during the install, the app keeps its own accounts and prints a setup token in its logs.

It is an entry of the app's environment (`KIPITCHAT_LOCAL_LOGIN=false`), given as `onlyEnv` with `only` to the API and MCP (`signInOnly`, `sign_in_only` when installing). Unlinking removes it: without it or a provider, no one could sign in.

## Unlinking

**Unlink** in the app's **Sign-in** card, deleting its line on the map, `unlink_sign_in` (MCP) or `DELETE /api/services/{id}/sign-in` deletes the client at the provider, removes the three entries and redeploys the app. If the provider doesn't answer, nothing changes: try again once it's up, or use **Unlink anyway** (`force` in MCP, `?force=true` in the API) when it is gone for good.

**A kipit app is only unlinked by force.** Once kipitchat, kipitshare, kipitfit or kipitrek (from 2.4.0) has synced kipitid's people, it refuses to start without kipitid (its log says `this database holds kipitid's people`, or for kipitrek `this database holds the people and friendships of kipitid`), even if no one has signed in yet: its redeploy fails, and the version left running can't sign anyone in. So its **Sign-in** card asks you to type the app's name, the API and MCP need `force`, and the map refuses. Linking it again to the same kipitid brings it back. Forced while kipitid doesn't answer, the client stays there: delete it in kipitid's **Admin › Apps**.

To run a kipit app without kipitid for good and keep its people, [take it off kipitid](#leaving-kipitid) before unlinking it.

While linked, the three entries (marked **Set by sign-in** in the **Environment** tab) and the app's domain can't change: the client is bound to them. To change the domain, unlink (by force for a kipit app, which is down in between), change it, then link again.

Deleting an app deletes its client too (if the provider is down, the client stays: delete it in kipitid's **Admin › Apps**). A provider, or a project holding one, can't be deleted while apps that stay sign in with it: unlink them first.

## Leaving kipitid

A kipit app can leave kipitid and keep everyone, with what they own, as accounts of its own. A command of the app does it, before you unlink it. **kipitfit** has it from 0.15.0 on, **kipitrek** from 2.4.0, **kipitchat** from 0.7.0 and **kipitshare** from 0.9.0. It asks kipitid nothing, so it works even when kipitid is gone.

kipitiny has no button for this: the command must run while the app is stopped, and the apps' images have no shell, so neither a [scheduled job](/docs/jobs) nor the app's terminal can run it. You run it once from the server's terminal.

1. Check that the app runs a version with the command. If not, change its image and deploy it.
2. **Stop** the app, then **back up** its data and wait for the backup to succeed: the `data` volume from the app's **Backups** tab, or for kipitrek its `db` database from that service's **Backups** tab. Leave `db` running, the command connects to it. Leave the app linked: the command reads the provider from its settings.
3. Open the terminal of the server the app runs on (**Infrastructure › Servers**, or SSH). Run this with your project's name in place of `kipitfit` (the name starts with `<project>-<service>-1-`), and the email of the person who will be admin. They must have signed in to the app before.

   ```sh
   APP=$(docker ps -aq -f name=^kipitfit-app-1- | head -n 1)
   docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$APP" |
     docker run --rm --env-file /dev/stdin --volumes-from "$APP" \
       --network "kipitiny-$(docker inspect -f '{{index .Config.Labels "kipitiny.project"}}' "$APP")" \
       "$(docker inspect -f '{{.Config.Image}}' "$APP")" leave-kipitid ana@example.com
   ```

   It starts a one-off container of the app's latest version with its volume, environment and project network, and removes it afterwards. Keep the link it prints. If it is refused or interrupted, nothing changed.
4. **Unlink** the app in its **Sign-in** card. The card warns that the app won't start without kipitid: that no longer holds once the command succeeded.
5. **Deploy** the app. Don't use **Start**: it would start the old container, whose settings still name kipitid, and connect the app to it again. If that happens, stop the app and start over from step 3.
6. The admin opens the link within 24 hours and chooses a password. Running the command again gives a new link.
7. On the app's **People** page, in its admin pages, everyone marked *Pending* has no way in yet: *Password link* makes theirs.

Everyone who signed in with kipitid is signed out, and kipitid's other admins become members. What each app keeps, and how to come back, is in its README: [kipitfit](https://github.com/kipit-labs/kipitfit#readme), [kipitrek](https://github.com/kipit-labs/kipitrek#readme), [kipitchat](https://github.com/kipit-labs/kipitchat#readme), [kipitshare](https://github.com/kipit-labs/kipitshare#readme). On kipitshare, everyone in kipitid is listed as *Pending*, those it kept out too: give a link only to who should reach every file.
