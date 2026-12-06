---
title: Sign-in providers
description: Apps signing in with a kipitid of the server, linked in one step
order: 23
---

> An app can sign in with a [kipitid](https://github.com/kipit-labs/kipitid) running on the server: kipitiny makes the app's OpenID Connect client there and fills the app's settings, so there is nothing to copy between them. kipitid is the only kind of provider for now.

## Providers

A provider is an app service whose environment has `KIPITID_PROVISION_SECRET`: the **kipitid** template generates it. The secret lets kipitiny make and delete the clients of the apps it links, and nothing else: kipitid only deletes the clients it made this way. It needs a kipitid newer than 0.7.0, with the provision API: an older one refuses the link and says to update it.

kipitiny reaches it at its address on the proxy network when it runs on this server, else at its public URL (`KIPITID_APP_URL`), which is also the issuer the apps get.

## Linking an app

- **Installing a template** that signs in with a provider (kipitrek, kipitfit, kipitchat, kipitshare): give the provider as `sign_in` (MCP `install_template`) or `signIn` (API). The app is linked before its first deploy; if that fails, it is installed unlinked and the manager's log says why.
- **An app already running:** `link_sign_in` (MCP) or `PUT /api/services/{id}/sign-in`, with the provider, the profile and the three env entries to fill.

Linking:

1. makes the app's client at the provider: for a **kipit** app (one of the kipit apps, synced with kipitid's people), from the app's URL; for any other (**oidc**: Grafana, Immich…), with the redirect URI `https://<app domain><callback>`. Its client ID is the app's name, or `<name>-2`… when taken;
2. writes the issuer, the client ID and the secret into the app's env entries (the secret as a write-only entry);
3. redeploys the app.

The app needs a domain. Linking needs the **env** permission on the app and on the provider's project, since kipitiny uses the provider's secret.

## Unlinking

`unlink_sign_in` (MCP) or `DELETE /api/services/{id}/sign-in` deletes the client at the provider, removes the three entries and redeploys the app. If the provider doesn't answer, nothing changes: try again once it's up, or pass `force` (`?force=true`) when it is gone for good. People who signed in to a kipit app through kipitid keep their account there, without a password: they need a reset to sign in again.

While linked, the three entries and the app's domain can't change: the client is bound to them. Unlink, change the domain, link again.

Deleting an app deletes its client too (if the provider is down, the client stays: delete it in kipitid's **Admin › Apps**). A provider, or a project holding one, can't be deleted while apps that stay sign in with it: unlink them first.
