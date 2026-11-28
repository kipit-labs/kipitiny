import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { newApp, newProject } from "./steps";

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

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Where an element is, once it has finished sliding in. */
async function settled(el: Locator): Promise<Box> {
  await el.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)));
  return (await el.boundingBox())!;
}

/** The toast saying title, once it has slid in. */
async function toast(page: Page, title: string): Promise<Box> {
  const t = page.getByRole("region", { name: /^Notifications/ }).getByRole("listitem").filter({ hasText: title });
  // Sonner mounts the toast first, then slides it in.
  await expect(t).toHaveAttribute("data-mounted", "true");
  return settled(t);
}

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
