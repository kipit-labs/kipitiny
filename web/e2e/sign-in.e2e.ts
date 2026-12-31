import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Locator } from "@playwright/test";

import { expect, test as base } from "./fixtures";
import { sidebar, toast } from "./steps";

type Kipitid = {
  /** Its URL, which the manager next to this process reaches. */
  url: string;
  /** The clients it has, by ID. */
  clients: Set<string>;
  /** Who may sign in to the last client made or changed. */
  access: { restricted?: boolean; allowedGroups?: string[] };
  /** The last client asked for. */
  lastClient?: { profile: string; redirectURIs?: string[] };
};

// A kipitid's provision API, served from the test's own process: the outside service, as git.e2e.ts's forge.
const test = base.extend<{ kipitid: Kipitid }>({
  kipitid: async ({}, use) => {
    const clients = new Set<string>();
    const kipitid: Kipitid = { url: "", clients, access: {} };
    const server = createServer(async (req, res) => {
      const id = req.url?.split("/api/provision/clients/")[1];
      if (req.headers.authorization !== "Bearer e2e-provision") return res.writeHead(401).end();
      if (req.method === "DELETE" && id) {
        clients.delete(decodeURIComponent(id));
        return res.writeHead(204).end();
      }
      const answer = (status: number, data: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
      if (req.url === "/api/provision/groups") return answer(200, ["family", "friends"]);
      if (req.method === "GET") return answer(200, { restricted: false, allowedGroups: [], ...kipitid.access });
      let body = "";
      for await (const chunk of req) body += chunk;
      const asked = JSON.parse(body);
      const { clientId, restricted, allowedGroups } = asked;
      kipitid.access = { restricted, allowedGroups };
      if (req.method === "PUT") return answer(200, kipitid.access);
      kipitid.lastClient = asked;
      clients.add(clientId);
      answer(201, { clientId, clientSecret: "e2e-secret" });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    kipitid.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await use(kipitid);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  },
});

test("link an app kipitiny doesn't know, with the settings its documentation gives", async ({ page, account, kipitid }) => {
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(path, { data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const [id, rss] = [account.project("id"), account.project("rss")];
  const app = { name: "app", kind: "app", image: "traefik/whoami:v1.10", replicas: 1 };
  const idProject = await post("/api/projects", { name: id });
  await post(`/api/projects/${idProject.id}/services`, { ...app, env: { KIPITID_APP_URL: kipitid.url, KIPITID_PROVISION_SECRET: "e2e-provision" } });
  const rssProject = await post("/api/projects", { name: rss });
  const svc = await post(`/api/projects/${rssProject.id}/services`, { ...app, port: 80, domain: `${rss}.localhost`, env: { CLIENT_ID: "by-hand" } });

  await page.goto(`/services/${svc.id}`);
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Link to a provider" }).click();
  await main.getByRole("combobox", { name: "Provider" }).click();
  await page.getByRole("option", { name: new RegExp(`^${id} `) }).click();

  // What is missing or wrong is said by its field, and nothing is linked.
  const callback = main.getByRole("textbox", { name: "Callback path" });
  await callback.fill("oauth2/callback");
  await main.getByRole("button", { name: "Link", exact: true }).click();
  await expect(callback).toHaveAccessibleDescription("A path of the app, starting with /");
  await expect(main.getByRole("textbox", { name: "Issuer variable" })).toHaveAccessibleDescription("Required");
  expect([...kipitid.clients]).toEqual([]);

  await callback.fill("/oauth2/callback");
  await expect(main.getByText(`https://${rss}.localhost/oauth2/callback`)).toBeVisible();
  await main.getByRole("textbox", { name: "Issuer variable" }).fill("ISSUER");
  await main.getByRole("textbox", { name: "Client ID variable" }).fill("CLIENT_ID");
  await main.getByRole("textbox", { name: "Client secret variable" }).fill("CLIENT_SECRET");
  await expect(main.getByText("already set by hand")).toBeVisible();
  await expect(main.getByRole("checkbox", { name: `Only sign in with ${id}` })).toBeHidden();
  await main.getByRole("textbox", { name: "Own sign-in off" }).fill("LOCAL_AUTH=false");
  await main.getByRole("checkbox", { name: `Only sign in with ${id}` }).click();
  await main.getByRole("button", { name: "Link", exact: true }).click();
  await expect(main.getByRole("switch", { name: `Only sign in with ${id}` })).toBeChecked();
  expect(kipitid.lastClient).toMatchObject({ profile: "oidc", redirectURIs: [`https://${rss}.localhost:8443/oauth2/callback`] });
  await toast(page, `${rss} is linked to ${id}`);
  await page.getByRole("tab", { name: "Environment" }).click();
  await expect(main.getByText("Set by sign-in")).toHaveCount(3);

  // Not a kipit app: it runs without its provider, so a plain confirmation unlinks it.
  await page.getByRole("tab", { name: "Overview" }).click();
  await main.getByRole("button", { name: "Unlink" }).click();
  await page.getByRole("alertdialog", { name: `Unlink ${rss} from ${id}?` }).getByRole("button", { name: "Unlink" }).click();
  await expect(main.getByRole("button", { name: "Link to a provider" })).toBeVisible();
  expect([...kipitid.clients]).toEqual([]);

  // The providers page asks for the same settings. Loaded anew: on a phone, the toasts of the link and the unlink cover its card.
  await page.goto("/sign-in-providers");
  await main.getByRole("group", { name: id, exact: true }).getByRole("button", { name: "Link an app" }).click();
  const dialog = page.getByRole("dialog", { name: `Link an app to ${id}` });
  await dialog.getByRole("combobox", { name: "App" }).click();
  await page.getByRole("option", { name: new RegExp(`^${rss} `) }).click();
  await expect(dialog.getByRole("textbox", { name: "Callback path" })).toBeVisible();
});

test("add a provider kipitiny doesn't run, link an app with the client made there, then forget it", async ({ page, account }) => {
  const server = createServer((req, res) => {
    if (req.url !== "/.well-known/openid-configuration") return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const [name, chat] = [account.project("idp"), account.project("chat")];
  const project = await (await page.request.post("/api/projects", { data: { name: chat } })).json();
  const svc = await (
    await page.request.post(`/api/projects/${project.id}/services`, {
      data: { name: "app", kind: "app", image: "traefik/whoami:v1.10", replicas: 1, icon: "kipitchat", port: 80, domain: `${chat}.localhost` },
    })
  ).json();

  await sidebar(page, "Sign-in providers");
  const main = page.getByRole("main");
  await page.getByRole("button", { name: "Add a provider" }).click();
  const adding = page.getByRole("dialog", { name: "Add a sign-in provider" });
  await adding.getByLabel("Name").fill(name);
  await adding.getByLabel("Issuer URL").fill(`${issuer}/typo`);
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("couldn't read the issuer's OpenID configuration")).toBeVisible();
  await adding.getByLabel("Issuer URL").fill(issuer);
  await adding.getByRole("button", { name: "Add", exact: true }).click();
  await expect(adding).toBeHidden();

  // The app's page gives the redirect URI to register there, and takes the client made with it.
  await page.goto(`/services/${svc.id}`);
  await main.getByRole("combobox", { name: "Provider" }).click();
  await page.getByRole("option", { name: new RegExp(`^${name} `) }).click();
  await expect(main.getByText(`https://${chat}.localhost/api/auth/oidc/callback`)).toBeVisible();
  await expect(main.getByRole("combobox", { name: "Who can sign in" })).toBeHidden();
  await main.getByRole("button", { name: "Link", exact: true }).click();
  await expect(main.getByRole("textbox", { name: "Client ID" })).toHaveAccessibleDescription("Required");
  await main.getByRole("textbox", { name: "Client ID" }).fill("made-there");
  await main.getByLabel("Client secret").fill("its-secret");
  await main.getByRole("button", { name: "Link", exact: true }).click();
  await expect(main.getByText("made-there")).toBeVisible();
  await toast(page, `${chat} is linked to ${name}`);
  const { env } = await (await page.request.get(`/api/services/${svc.id}`)).json();
  expect(env).toMatchObject({ KIPITCHAT_OIDC_ISSUER: issuer, KIPITCHAT_OIDC_CLIENT_ID: "made-there" });

  // In use, it can't be deleted.
  await main.getByRole("link", { name, exact: true }).click();
  const card = main.getByRole("group", { name, exact: true });
  await expect(card.getByRole("link", { name: chat, exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Delete" })).toBeDisabled();

  // Unlinking says what is left to do there.
  await card.getByRole("link", { name: chat, exact: true }).click();
  await main.getByRole("button", { name: "Unlink" }).click();
  const unlinking = page.getByRole("alertdialog", { name: `Unlink ${chat} from ${name}?` });
  await expect(unlinking.getByText(`delete the client made-there at ${name} yourself`)).toBeVisible();
  await unlinking.getByRole("button", { name: "Unlink" }).click();
  await expect(main.getByRole("button", { name: "Link", exact: true })).toBeVisible();
  await toast(page, `${chat} no longer signs in with ${name}`);

  await sidebar(page, "Sign-in providers");
  await card.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog", { name: `Delete ${name}?` }).getByRole("button", { name: "Delete" }).click();
  await expect(card).toBeHidden();
  await new Promise((resolve) => server.close(resolve));
});

test("link an app to a sign-in provider, make it the only way in, then unlink it and link it from the providers page", async ({ page, account, kipitid }) => {
  const pick = async (where: Locator, field: string, option: string) => {
    await where.getByRole("combobox", { name: field }).click();
    await page.getByRole("option", { name: option }).click();
  };
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(path, { data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const [id, chat] = [account.project("id"), account.project("chat")];
  const app = { name: "app", kind: "app", image: "traefik/whoami:v1.10", replicas: 1 };
  const idProject = await post("/api/projects", { name: id });
  const provider = await post(`/api/projects/${idProject.id}/services`, {
    ...app,
    env: { KIPITID_APP_URL: kipitid.url, KIPITID_PROVISION_SECRET: "e2e-provision" },
  });
  const chatProject = await post("/api/projects", { name: chat });
  // The icon says it's a kipitchat, whose template knows how it signs in.
  const svc = await post(`/api/projects/${chatProject.id}/services`, { ...app, icon: "kipitchat", port: 80, domain: `${chat}.localhost` });
  await post(`/api/services/${svc.id}/deploy`, {});

  // A new app is offered the provider too, and its own accounts.
  await page.goto("/projects");
  await page.getByRole("main").getByRole("button", { name: "From a template" }).first().click();
  await page.getByRole("dialog", { name: "App templates" }).getByRole("button", { name: /^kipitchat/ }).click();
  const form = page.getByRole("dialog", { name: "kipitchat" });
  await form.getByRole("combobox", { name: "Sign-in" }).click();
  await expect(page.getByRole("option", { name: "Its own accounts" })).toBeVisible();
  await page.getByRole("option", { name: new RegExp(`^${id} `) }).click();
  await expect(form.getByRole("checkbox", { name: `Only sign in with ${id}` })).toBeChecked();
  // What only its own accounts need is asked only with them.
  const token = form.getByLabel("Setup token");
  await expect(form.getByLabel("Server's public IPv4")).toBeVisible();
  await expect(token).toBeHidden();
  await expect(form.getByText("create the admin account")).toBeHidden();
  await form.getByRole("checkbox", { name: `Only sign in with ${id}` }).click();
  await expect(token).toBeVisible();
  await expect(form.getByText("create the admin account")).toBeVisible();
  await pick(form, "Who can sign in", "Only some groups");
  await expect(form.getByRole("group", { name: "Groups that can sign in" }).getByRole("checkbox", { name: "friends" })).toBeVisible();
  await page.keyboard.press("Escape");

  // The app is linked from its page, for the family.
  await page.goto(`/services/${svc.id}`);
  const main = page.getByRole("main");
  await expect(page.getByRole("button", { name: "Deploy", exact: true })).toBeEnabled({ timeout: 90_000 });
  await main.getByRole("combobox", { name: "Provider" }).click();
  await page.getByRole("option", { name: new RegExp(`^${id} `) }).click();
  await pick(main, "Who can sign in", "Only some groups");
  await main.getByRole("checkbox", { name: "family" }).click();
  await main.getByRole("button", { name: "Link", exact: true }).click();
  await expect(main.getByRole("button", { name: "Unlink" })).toBeVisible();
  expect([...kipitid.clients]).toEqual([chat]);
  expect(kipitid.access).toEqual({ restricted: true, allowedGroups: ["family"] });

  // With no group picked, only admins get in: the card says so before and after saving.
  const save = main.getByRole("button", { name: "Save who can sign in" });
  const family = main.getByRole("checkbox", { name: "family" });
  await expect(family).toBeChecked();
  await toast(page, `${chat} is linked to ${id}`);
  await family.click();
  await expect(main.getByText(`No group picked: only ${id}'s admins can sign in.`)).toBeVisible();
  await save.click();
  await toast(page, `Only ${id}'s admins can sign in to ${chat}`);
  expect(kipitid.access).toEqual({ restricted: true, allowedGroups: [] });

  // Family and friends are let in, then everyone.
  await expect(save).toBeHidden();
  await family.click();
  await main.getByRole("checkbox", { name: "friends" }).click();
  await save.click();
  await expect(save).toBeHidden();
  await toast(page, `Only the groups you picked can sign in to ${chat}`);
  expect(kipitid.access).toEqual({ restricted: true, allowedGroups: ["family", "friends"] });
  await pick(main, "Who can sign in", `Everyone in ${id}`);
  await save.click();
  await expect(save).toBeHidden();
  await toast(page, `Everyone in ${id} can sign in to ${chat}`);
  expect(kipitid.access).toEqual({ restricted: false, allowedGroups: [] });

  // Its three entries can't be edited; the only way in is the switch's.
  const only = main.getByRole("switch", { name: `Only sign in with ${id}` });
  await expect(only).not.toBeChecked();
  await expect(only).toBeEnabled({ timeout: 30_000 }); // linking redeploys the app, which holds it meanwhile
  await only.click();
  await expect(only).toBeChecked();
  await toast(page, `${id} is the only way in`);
  await page.getByRole("tab", { name: "Environment" }).click();
  await expect(main.getByText("Set by sign-in")).toHaveCount(3);
  await expect(main.getByRole("textbox", { name: "Name of KIPITCHAT_LOCAL_LOGIN" })).toBeVisible();
  await expect(main.getByRole("textbox", { name: "Name of KIPITCHAT_OIDC_ISSUER" })).toHaveCount(0);

  // The provider lists it, and leads back to it.
  await page.goto(`/services/${provider.id}`);
  await main.getByRole("link", { name: chat, exact: true }).click();

  await expect(only).toBeChecked();
  await expect(only).toBeEnabled({ timeout: 30_000 });
  const deploys = async (): Promise<{ status: string }[]> => (await page.request.get(`/api/services/${svc.id}/deployments`)).json();
  const before = (await deploys()).length;
  await main.getByRole("button", { name: "Unlink" }).click();
  // A kipit app won't start without its provider: its name is typed to unlink it.
  const unlinking = page.getByRole("alertdialog", { name: `Unlink ${chat} from ${id}?` });
  await expect(unlinking.getByRole("button", { name: "Unlink anyway" })).toBeDisabled();
  await unlinking.getByRole("textbox", { name: `Type "${chat}" to confirm` }).fill(chat);
  await unlinking.getByRole("button", { name: "Unlink anyway" }).click();
  await expect(main.getByRole("button", { name: "Link", exact: true })).toBeVisible();
  expect([...kipitid.clients]).toEqual([]);
  await toast(page, `${chat} no longer signs in with ${id}`);
  await page.getByRole("tab", { name: "Environment" }).click();
  await expect(main.getByText("No variables or secrets yet.")).toBeVisible();

  // The providers page links apps of every project, once unlinking has redeployed this one: until then it is refused, and
  // the app's page may not know of that deploy yet.
  await expect.poll(async () => (await deploys()).slice(0, -before).map((d) => d.status), { timeout: 30_000 }).toEqual(["succeeded"]);
  // An image that can't be pulled: linking redeploys the app, and fails.
  const broken = await page.request.patch(`/api/services/${svc.id}`, { data: { image: "127.0.0.1:1/none:1" } });
  expect(broken.ok(), await broken.text()).toBeTruthy();
  await sidebar(page, "Sign-in providers");
  const card = main.getByRole("group", { name: id, exact: true });
  await expect(card.getByText("No app signs in with it yet.")).toBeVisible();
  await card.getByRole("button", { name: "Link an app" }).click();
  const dialog = page.getByRole("dialog", { name: `Link an app to ${id}` });
  await dialog.getByRole("combobox", { name: "App" }).click();
  await page.getByRole("option", { name: new RegExp(`^${chat} `) }).click();
  await dialog.getByRole("button", { name: "Link", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByRole("link", { name: chat, exact: true })).toBeVisible();
  expect([...kipitid.clients]).toEqual([chat]);
  await toast(page, `${chat} is linked to ${id}`);

  // On the map, the app carries its provider's name and the provider says how many apps it has.
  await sidebar(page, "Map");
  await expect(main.getByTitle(`Signs in with ${id}`)).toBeVisible();
  await expect(main.getByTitle("Sign-in provider, for every project").filter({ hasText: "1 app" }).first()).toBeVisible();

  // Selecting the app draws its line and says who it signs in with; the line stays once its sheet is closed.
  // Clicked through the DOM: with the projects of other tests on the map, a node may sit under the minimap.
  await main.getByTitle(`Signs in with ${id}`).dispatchEvent("click");
  const panel = main.getByRole("complementary", { name: chat });
  await expect(panel.getByRole("definition").getByRole("link", { name: id, exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toBeHidden();
  const line = main.getByRole("group", { name: `Edge from svc:${svc.id} to svc:${provider.id}` });
  await expect(line).toBeAttached();

  // The provider's panel leads to its apps.
  await main.getByText(id, { exact: true }).first().dispatchEvent("click");
  await main.getByRole("complementary", { name: id }).getByRole("definition").getByRole("link", { name: chat, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/services/${svc.id}`));

  // The app's page says the link isn't in use: its redeploy failed.
  const failed = main.getByRole("alert").filter({ hasText: `no one can sign in with ${id}` });
  await expect(failed).toBeVisible({ timeout: 30_000 });
  await failed.getByRole("link", { name: "See the deployment" }).click();
  await expect(page.getByRole("tab", { name: "Deployments" })).toHaveAttribute("aria-selected", "true");
});
