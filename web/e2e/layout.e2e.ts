import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { firstDeploy, newApp, newProject, overlaps, settled, toast } from "./steps";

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
  await expect(page).toHaveTitle("Projects · kipitiny");
  const shop = account.project("shop");
  await newProject(page, shop);
  await expect(page).toHaveTitle(`${shop} · kipitiny`);
  await newApp(page, "web", "traefik/whoami:v1.10");
  await expect(page).toHaveTitle(`web · ${shop} · kipitiny`);

  test.skip(phone, "no Tab key");
  await page.reload();
  await expect(page.getByRole("heading", { name: "web", level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveTitle(`web · ${shop} · kipitiny`);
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

  await page.getByRole("main").getByRole("link", { name: shop, exact: true }).click();
  await expect(page.getByRole("heading", { name: shop, level: 1 })).toBeVisible();
  await page.goto(`${new URL(page.url()).pathname}?tab=settings`);
  await expect(page.getByRole("tab", { name: "Settings" })).toBeInViewport({ ratio: 1 });
});

/** Opens the container settings of a new, undeployed app, with its working directory set to dir. */
async function workingDir(page: Page, project: string, dir: string) {
  await newProject(page, project);
  await newApp(page, "web", "traefik/whoami:v1.10");
  await page.getByRole("tab", { name: "Settings" }).click();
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
  await expect(page.getByText("no space left on device")).toBeVisible();
  await expect(page.getByRole("button", { name: "Update now" })).toBeVisible();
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
  await page.getByRole("dialog", { name: "Update to 99.0.0?" }).getByRole("button", { name: "Update now" }).click();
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
