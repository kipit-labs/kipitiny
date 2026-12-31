import { PASSWORD, adminAPI, expect, otherPage, test } from "./fixtures";
import { deployImage, newProject, openTab, sidebar, tabNames } from "./steps";

test("invite a member to view one project: they see only it, read-only", async ({ page, account, browser, baseURL, errors }) => {
  const other = account.project("other");
  await newProject(page, other);
  const shop = account.project("shop");
  await newProject(page, shop);
  await deployImage(page, "web", "traefik/whoami:v1.10");
  // An app and the database it uses: a line of the map.
  const web = new URL(page.url()).pathname.split("/").pop()!;
  const { projectId } = await (await page.request.get(`/api/services/${web}`)).json();
  const created = await page.request.post(`/api/projects/${projectId}/services`, { data: { name: "db", kind: "postgres" } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const db = (await created.json()).id;
  expect((await page.request.patch(`/api/services/${web}`, { data: { env: { DATABASE_URL: "{{ db.db.URL }}" } } })).ok()).toBeTruthy();
  const line = `Edge from svc:${web} to svc:${db}`;
  // A line that can be removed takes the focus.
  await page.goto("/map");
  await expect(page.getByRole("main").getByRole("group", { name: line })).toBeAttached();
  await page.goto("/backups");
  await expect(page.getByRole("main").getByRole("tab", { name: "Manager state" })).toBeVisible();

  await sidebar(page, "Users");
  await page.getByRole("main").getByRole("button", { name: "Invite user" }).click();
  const form = page.getByRole("dialog", { name: "Invite a user" });
  await expect(form.getByRole("radio", { name: /^Member/ })).toBeChecked();
  await form.getByRole("radiogroup", { name: `Access to ${shop}` }).getByRole("radio", { name: "View" }).click();
  // What may be seen on the server fits the dialog, on a phone too.
  const providers = form.getByRole("button", { name: /^Sign-in providers/ });
  await providers.scrollIntoViewIfNeeded();
  const [card, dialog] = [(await providers.boundingBox())!, (await form.boundingBox())!];
  expect(card.x + card.width).toBeLessThan(dialog.x + dialog.width);
  await form.getByRole("button", { name: "Create link" }).click();
  const link = (await page.getByRole("dialog", { name: "Invite link created" }).getByText(/\/invite#/).textContent())!;

  const username = `${account.username}-viewer`;
  const member = await otherPage(browser, errors);
  try {
    await member.goto(link);
    await expect(member.getByText(`You're invited to ${shop}.`)).toBeVisible();
    await member.getByLabel("Username").fill(username);
    await member.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await member.getByLabel("Confirm password").fill(PASSWORD);
    await member.getByRole("button", { name: "Create account" }).click();

    await expect(member.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    const main = member.getByRole("main");
    await expect(main.getByRole("link", { name: shop, exact: true })).toBeVisible();
    await expect(main.getByRole("link", { name: other, exact: true })).toHaveCount(0);
    await expect(main.getByRole("button", { name: "New project" })).toHaveCount(0);

    await main.getByRole("link", { name: shop, exact: true }).click();
    await expect(member.getByRole("heading", { name: shop, level: 1 })).toBeVisible();
    await main.getByRole("link", { name: "web" }).first().click();
    await expect(member.getByRole("heading", { name: "web", level: 1 })).toBeVisible();
    const sections = await tabNames(member);
    expect(sections).toContain("Logs");
    for (const action of ["Deploy", "Restart", "Stop"]) await expect(member.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    for (const section of ["Terminal", "Files", "Settings"]) expect(sections).not.toContain(section);
    await openTab(member, "Jobs");
    await expect(member.getByRole("tabpanel", { name: "Jobs" })).toBeVisible();
    await expect(member.getByRole("button", { name: "New job" })).toHaveCount(0);

    // The map shows the project and its service, without what changes them.
    await member.goto("/map");
    await main.getByRole("button", { name: "Lines", exact: true }).click();
    await expect(member.getByText("HTTP routing")).toBeVisible();
    await expect(member.getByText(/^Drag a card's bottom dot/)).toHaveCount(0);
    await member.keyboard.press("Escape");
    await main.getByText("web", { exact: true }).click({ button: "right" });
    const menu = member.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Logs" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /^(Terminal|Settings|Deploy|Restart|Stop)$/ })).toHaveCount(0);
    await member.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await main.getByText("web", { exact: true }).click();
    const details = main.getByRole("complementary", { name: "web" });
    await expect(details.getByRole("link", { name: "Open the full page" })).toBeVisible();
    await expect(details.getByRole("button", { name: /^(Deploy|Restart|Stop)$/ })).toHaveCount(0);
    await expect(main.getByRole("button", { name: `Add a service to ${shop}` })).toHaveCount(0);
    await expect(main.getByRole("img", { name: line })).toBeAttached();

    // The manager's own backups are for admins, and the storages for those who may see them.
    await member.goto("/backups?tab=manager");
    await expect(main.getByText("Last backup")).toBeVisible();
    await expect(main.getByRole("tab", { name: "Manager state" })).toHaveCount(0);
    await expect(main.getByRole("status", { name: "Loading" })).toHaveCount(0);
    await expect(main.getByText("Targets")).toHaveCount(0);
  } finally {
    await member.context().close();
    const api = await adminAPI(baseURL);
    const users: { id: string; username: string }[] = await (await api.get("/api/users")).json();
    for (const u of users.filter((u) => u.username === username)) expect((await api.delete(`/api/users/${u.id}`)).ok()).toBeTruthy();
    await api.dispose();
  }
});

test("a pending invite shows the date it expires, and is revoked after a confirmation", async ({ page, account, baseURL }) => {
  const email = `${account.username}@example.com`;
  const api = await adminAPI(baseURL);
  const res = await api.post("/api/invites", { data: { role: "admin" } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const { id, expiresAt }: { id: string; expiresAt: string } = await res.json();
  // Invites are the whole manager's: this one gets an email, which needs a provider, to be told from other tests'.
  await page.route("**/api/invites", async (route) => {
    const invites: { id: string }[] = await (await route.fetch()).json();
    await route.fulfill({ json: invites.map((i) => (i.id === id ? { ...i, email } : i)) });
  });

  await sidebar(page, "Users");
  const invite = page.getByRole("listitem").filter({ hasText: email });
  const date = await page.evaluate((iso) => new Date(iso).toLocaleDateString([], { dateStyle: "medium" }), expiresAt);
  await expect(invite).toContainText(`expires ${date}`);

  await invite.getByRole("button", { name: "Revoke" }).click();
  const revoke = page.getByRole("alertdialog", { name: "Revoke this invite?" });
  await revoke.getByRole("button", { name: "Cancel" }).click();
  await expect(revoke).toBeHidden();
  await expect(invite).toBeVisible();
  await invite.getByRole("button", { name: "Revoke" }).click();
  await revoke.getByRole("button", { name: "Revoke" }).click();
  await expect(revoke).toBeHidden();
  await expect(invite).toBeHidden();
  const left: { id: string }[] = await (await api.get("/api/invites")).json();
  expect(left.map((i) => i.id)).not.toContain(id);
  await api.dispose();
});

test("a member who may only see the settings finds nothing to press the server would refuse", async ({ account, browser, baseURL, errors }) => {
  const api = await adminAPI(baseURL);
  const created: string[] = [];
  const add = async (path: string, data: object) => {
    const res = await api.post(path, { data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    const body = await res.json();
    if (body.id) created.push(`${path}/${body.id}`);
    return body;
  };
  const name = `${account.username}-seen`;
  const username = `${account.username}-settings`;
  const member = await otherPage(browser, errors);
  try {
    await add("/api/networks", { name });
    const domain = `${name}.example.com`;
    await add("/api/domains", { name: domain });
    await add("/api/git-providers", { kind: "gitlab", name, clientId: "app", clientSecret: "secret" });
    await add("/api/notifications/channels", { kind: "discord", name, config: { webhookUrl: "https://discord.com/api/webhooks/1/x" }, events: [], enabled: true });
    const features = ["storage", "registries", "git-providers", "secret-providers", "servers", "networks", "domains", "notifications", "sign-in-providers"];
    const { token } = await (await api.post("/api/invites", { data: { role: "member", features, grants: {} } })).json();
    const joined = await member.request.post("/api/auth/invite/accept", { data: { token, username, password: PASSWORD } });
    expect(joined.ok(), `accept invite: ${await joined.text()}`).toBeTruthy();

    // As in a zone of Cloudflare, whose proxy an admin turns on and off.
    await member.route("**/api/domains", async (route) => {
      const domains: { name: string }[] = await (await route.fetch()).json();
      await route.fulfill({ json: domains.map((d) => (d.name === domain ? { ...d, cloudflare: true, proxied: true } : d)) });
    });

    const main = member.getByRole("main");
    const actions = main.getByRole("button", {
      name: /^(Add|Authorize|Check|Connect|Create|Delete|Disconnect|Edit|Encrypt|Find backups|Link|Remove|Save|Send|Show key|Sync|Terminal|Test)/,
    });
    // What each page shows once loaded, then none of its actions, nor an error for what only admins read.
    const pages: [string, string][] = [
      ["/servers", "the manager's own Docker"],
      ["/networks", name],
      ["/domains", domain],
      ["/map", "3D"],
      ["/storage", "Local disk"],
      ["/git-providers", name],
      ["/registries", "No private registries"],
      ["/password-managers", "No password manager connected"],
      ["/sign-in-providers", ""],
      ["/notifications", name],
      ["/about", "Last check"],
      ["/servers/local", "No project runs here yet."],
    ];
    for (const [path, shown] of pages) {
      await member.goto(path);
      await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(main.getByRole("status", { name: "Loading" })).toHaveCount(0);
      if (shown) await expect(main.getByText(shown, { exact: true }).first()).toBeVisible();
      await expect(actions, path).toHaveCount(0);
      await expect(main.getByText(/forbidden|admins only/i), path).toHaveCount(0);
      if (path === "/domains") await expect(main.getByRole("checkbox")).toHaveCount(0);
    }
    // Its settings are fields, saved by a bar that shows once they change.
    await expect(main.getByLabel("Cloudflare tunnel token")).toHaveCount(0);
  } finally {
    await member.context().close();
    for (const path of created) expect((await api.delete(path)).ok(), `delete ${path}`).toBeTruthy();
    const users: { id: string; username: string }[] = await (await api.get("/api/users")).json();
    for (const u of users.filter((u) => u.username === username)) expect((await api.delete(`/api/users/${u.id}`)).ok()).toBeTruthy();
    await api.dispose();
  }
});
