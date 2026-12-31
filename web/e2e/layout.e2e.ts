import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { clickInGroup, firstDeploy, newApp, newProject, openTab, overlaps, settled, toast } from "./steps";

test("on a phone the sidebar opens on demand and no page scrolls sideways", async ({ page, phone, account: _ }) => {
  test.skip(!phone, "phone layout");
  const backups = page.getByRole("link", { name: "Backups", exact: true, disabled: false });
  await expect(backups).toBeHidden();
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await backups.click();
  await expect(page.getByRole("heading", { name: "Backups", level: 1 })).toBeVisible();
  await expect(backups).toBeHidden();

  for (const path of ["/projects", "/backups", "/account", "/tokens", "/users"]) {
    await page.goto(path);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(width, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
  }
});

test("the browser's tab names the page, and the keyboard skips the sidebar", async ({ page, account, phone }) => {
  await expect(page).toHaveTitle("Projects");
  const shop = account.project("shop");
  await newProject(page, shop);
  await expect(page).toHaveTitle(shop);
  await newApp(page, "web", "traefik/whoami:v1.10");
  await expect(page).toHaveTitle(`web, ${shop}`);

  test.skip(phone, "no Tab key");
  await page.reload();
  await expect(page.getByRole("heading", { name: "web", level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveTitle(`web, ${shop}`);
});

test("on a phone an app's page leads back to its project, and a linked tab is in view", async ({ page, account, phone }) => {
  test.skip(!phone, "phone layout");
  const shop = account.project("shop");
  await newProject(page, shop);
  await newApp(page, "web", "traefik/whoami:v1.10");
  await firstDeploy(page);
  const width = page.viewportSize()!.width;
  // Every action on one line, clear of the edge.
  const buttons = await Promise.all((await page.getByRole("main").getByRole("button", { name: /^(Compose|Restart|Stop|Deploy)$/ }).all()).map((b) => settled(b)));
  expect(buttons).toHaveLength(4);
  expect(new Set(buttons.map((b) => b.y)).size).toBe(1);
  expect(Math.max(...buttons.map((b) => b.x + b.width))).toBeLessThanOrEqual(width - 8);

  // An app's own sections are in a picker, on the one a link names.
  await page.goto(`${new URL(page.url()).pathname}?tab=logs`);
  await expect(page.getByRole("combobox", { name: "Section" })).toHaveText("Logs");

  await page.getByRole("main").getByRole("link", { name: shop, exact: true }).click();
  await expect(page.getByRole("heading", { name: shop, level: 1 })).toBeVisible();
  await page.goto(`${new URL(page.url()).pathname}?tab=settings`);
  await expect(page.getByRole("tab", { name: "Settings" })).toBeInViewport({ ratio: 1 });
});

/** Opens the container settings of a new, undeployed app, with its working directory set to dir. */
async function workingDir(page: Page, project: string, dir: string) {
  await newProject(page, project);
  await newApp(page, "web", "traefik/whoami:v1.10");
  await openTab(page, "Settings");
  await page.getByRole("tab", { name: "Advanced" }).click();
  await page.getByLabel("Working directory").fill(dir);
  await page.getByRole("button", { name: "Save container settings" }).click();
}

test("on a phone a toast leaves the page's actions free", async ({ page, phone, account }) => {
  test.skip(!phone, "phone layout");
  await workingDir(page, account.project("toast"), "/app");
  const box = await toast(page, "Container settings saved");
  const deploy = await settled(page.getByRole("button", { name: "Deploy", exact: true }));
  expect(overlaps(box, deploy), `toast ${JSON.stringify(box)} covers Deploy ${JSON.stringify(deploy)}`).toBe(false);
});

test("on a phone a failed save's toast leaves the save bar free", async ({ page, phone, account }) => {
  test.skip(!phone, "phone layout");
  await workingDir(page, account.project("toast"), "app");
  const box = await toast(page, "Couldn't save the container settings");
  const bar = await settled(page.getByRole("region", { name: "Unsaved changes" }));
  expect(overlaps(box, bar), `toast ${JSON.stringify(box)} covers the save bar ${JSON.stringify(bar)}`).toBe(false);
});

// The update itself needs a published version and a manager in a container: its state is added to the real status.
test("the sidebar follows the download of an update", async ({ page, phone, account: _ }) => {
  let update: object | null = { updating: true };
  await page.route("**/api/status", async (route) => {
    if (!update) return route.abort(); // the manager is being replaced
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ response, json: { ...status, update: { ...status.update, latest: "99.0.0", available: true, canApply: true, ...update } } });
  });
  await page.reload();
  if (phone) await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await expect(page.getByText("Updating to 99.0.0")).toBeVisible();

  update = { updating: true, download: { bytes: 4 * 1024 ** 2, totalBytes: 16 * 1024 ** 2 } };
  const bar = page.getByRole("progressbar", { name: "Image download" });
  await expect(bar).toHaveAttribute("aria-valuenow", "25");
  await expect(page.getByText("Downloading 99.0.0")).toBeVisible();

  update = { updating: true, download: { bytes: 12 * 1024 ** 2, totalBytes: 16 * 1024 ** 2 } };
  await expect(bar).toHaveAttribute("aria-valuenow", "75");

  update = null;
  await expect(page.getByText("Updating to 99.0.0")).toBeVisible();
  await expect(bar).toBeHidden();

  update = { updating: false, error: "update to 99.0.0 failed: no space left on device" };
  await page.getByRole("link", { name: /^Update failed/ }).click();
  await expect(page.getByRole("main").getByText("no space left on device")).toBeVisible();
});

test("the sidebar offers an update, whose dialog asks about what it does first", async ({ page, phone, account: _ }) => {
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = await response.json();
    const notices = [{ version: "99.0.0", level: "warning", text: "Traefik restarts once." }];
    await route.fulfill({ response, json: { ...status, update: { ...status.update, latest: "99.0.0", available: true, canApply: true, notices } } });
  });
  const checks = [
    { id: "docker", state: "ok", detail: "It answers" },
    { id: "backup", state: "warn", detail: "The last manager backup is 4 days old" },
  ];
  await page.route("**/api/update/preflight", (route) => route.fulfill({ json: { ready: true, checks } }));
  await page.reload();
  if (phone) await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await page.getByRole("button", { name: /^Update available/ }).click();
  const dialog = page.getByRole("dialog", { name: "Update to 99.0.0" });
  await expect(dialog.getByText("No recent manager backup")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "1 other check passed" })).toBeVisible();
  const update = dialog.getByRole("button", { name: "Update now" });
  await expect(update).toBeDisabled();
  await dialog.getByRole("checkbox", { name: "Now is a good time for this" }).click();
  await expect(update).toBeEnabled();
  await dialog.getByRole("link", { name: "Back up first" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/backups\?tab=manager/);
});

test("the sidebar's groups fold, and the shown page's is open", async ({ page, phone, account: _ }) => {
  test.skip(phone, "a phone's sidebar closes at each page");
  const access = page.getByRole("button", { name: "Access", exact: true });
  const users = page.getByRole("link", { name: "Users", exact: true, disabled: false }); // not the breadcrumb
  await expect(access).toHaveAttribute("aria-expanded", "false");
  await expect(users).toHaveCount(0);
  await access.click();
  await clickInGroup(users);
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
  await page.reload();
  await expect(users).toBeVisible();
  await access.click();
  await expect(users).toHaveCount(0);
});

test("a service's menu folds to icons, and stays so", async ({ page, phone, account }) => {
  test.skip(phone, "a phone has a picker instead");
  await newProject(page, account.project("menu"));
  await newApp(page, "web", "traefik/whoami:v1.10");
  const logs = page.getByRole("tab", { name: "Logs", exact: true });
  // The text stays in the page, faded out, so that the menu can slide.
  const shows = async (text: boolean) => {
    await expect(logs.getByText("Logs")).toHaveCSS("opacity", text ? "1" : "0");
    await expect.poll(async () => (await logs.boundingBox())!.width > 40).toBe(text);
  };
  await shows(true);
  await page.getByRole("button", { name: "Fold menu", exact: true }).click();
  await shows(false);
  await page.reload();
  await shows(false);
  await logs.click();
  await expect(page.getByRole("tabpanel", { name: "Logs" })).toBeVisible();
  await page.getByRole("button", { name: "Unfold menu" }).click();
  await shows(true);
});

test("the About page updates the manager and follows it, like the sidebar", async ({ page, phone, account: _ }) => {
  let update: object = {};
  await page.route("**/api/status", async (route) => {
    const response = await route.fetch();
    const status = await response.json();
    await route.fulfill({ response, json: { ...status, update: { ...status.update, latest: "99.0.0", available: true, canApply: true, ...update } } });
  });
  await page.route("**/api/update/preflight", (route) => route.fulfill({ json: { ready: true, checks: [{ id: "docker", state: "ok", detail: "It answers" }] } }));
  let started = 0;
  await page.route("**/api/update", (route) => {
    started++;
    update = { updating: true, download: { bytes: 4 * 1024 ** 2, totalBytes: 16 * 1024 ** 2 } };
    return route.fulfill({ status: 202, json: { current: "dev", available: true, canApply: true, ...update } });
  });

  await page.goto("/about");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Update now" }).click();
  await page.getByRole("dialog", { name: "Update to 99.0.0" }).getByRole("button", { name: "Update now" }).click();
  const bar = page.getByRole("progressbar", { name: "Image download" });
  await expect(main.getByRole("progressbar", { name: "Image download" })).toHaveAttribute("aria-valuenow", "25");
  await expect(main.getByRole("button", { name: "Update now" })).toHaveCount(0);
  expect(started).toBe(1);

  // The sidebar shows the same download; on a phone it's closed, and the page follows on its own.
  update = { updating: true, download: { bytes: 12 * 1024 ** 2, totalBytes: 16 * 1024 ** 2 } };
  if (phone) await expect(bar).toHaveAttribute("aria-valuenow", "75");
  else {
    await expect(bar).toHaveCount(2);
    for (const b of await bar.all()) await expect(b).toHaveAttribute("aria-valuenow", "75");
  }

  update = { updating: false, error: "update to 99.0.0 failed: no space left on device" };
  await expect(main.getByText("no space left on device")).toBeVisible();
  await expect(main.getByRole("button", { name: "Update now" })).toBeVisible();
});

test("the sidebar shrinks to icons, whose groups open beside it, and stays so", async ({ page, phone, account: _ }) => {
  test.skip(phone, "a phone's sidebar is a sheet");
  const side = page.locator("[data-sidebar=sidebar]");
  const width = async () => Math.round((await settled(side)).width);
  await expect(side.getByRole("link", { name: "Projects" })).toBeVisible();
  expect(await width()).toBeGreaterThan(150);
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await expect.poll(width).toBeLessThan(80);

  // The names stay for screen readers, and show on hover.
  await side.getByRole("link", { name: "Map" }).hover();
  await expect(page.getByRole("tooltip", { name: "Map" })).toBeVisible();
  await side.getByRole("button", { name: "Access", exact: true }).click();
  const group = page.getByRole("dialog");
  await group.getByRole("link", { name: "Users" }).click();
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
  await expect(group).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
  await expect.poll(width).toBeLessThan(80);
});
