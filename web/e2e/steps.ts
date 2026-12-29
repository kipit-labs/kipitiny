import type { Locator, Page } from "@playwright/test";

import { expect } from "./fixtures";

/** Follows a sidebar link, opening the sidebar first where it's collapsed (on a phone). */
export async function sidebar(page: Page, name: string | RegExp) {
  const nav = page.getByRole("link", { name, exact: true, disabled: false }).or(page.getByRole("button", { name }));
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  // The layout first: counting links on a page still loading would collapse a desktop's open sidebar.
  await expect(toggle).toBeVisible();
  if (!(await nav.filter({ visible: true }).count())) await toggle.click();
  await nav.filter({ visible: true }).first().click();
}

/** Creates a project from the Projects page and opens it. */
export async function newProject(page: Page, name: string) {
  await sidebar(page, "Projects");
  await page.getByRole("main").getByRole("button", { name: "New project" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}

/** Adds an app from a Docker image to the open project, deploys it and waits for the deploy to finish. */
export async function deployImage(page: Page, name: string, image: string) {
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^Docker image/ }).click();
  const form = page.getByRole("dialog", { name: "New app from a Docker image" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Image").fill(image);
  await form.getByRole("button", { name: "Create & deploy" }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByText("1/1")).toBeVisible({ timeout: 90_000 });
  // The replica runs before the deploy ends (it waits for the replica to stay up), and the deploy holds the service.
  await expect(page.getByRole("button", { name: "Deploy", exact: true })).toBeEnabled({ timeout: 30_000 });
}

/** Adds an app from a Docker image to the open project without deploying it, to set it up first. */
export async function newApp(page: Page, name: string, image: string) {
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^Docker image/ }).click();
  const form = page.getByRole("dialog", { name: "New app from a Docker image" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Image").fill(image);
  await form.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}

/** Deploys the open app for the first time and waits for the deploy to finish. */
export async function firstDeploy(page: Page) {
  await page.getByRole("button", { name: "Deploy", exact: true }).click();
  await expect(page.getByRole("main").getByText("1/1")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: "Deploy", exact: true })).toBeEnabled({ timeout: 30_000 });
}

export type Box = { x: number; y: number; width: number; height: number };

export const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Where an element is, once it has finished sliding in. */
export async function settled(el: Locator): Promise<Box> {
  await el.evaluate(async (e) => {
    // A cancelled animation rejects, and another one may have taken its place: look again.
    const run = () => Promise.allSettled(e.getAnimations({ subtree: true }).map((a) => a.finished));
    while ((await run()).some((r) => r.status === "rejected"));
  });
  return (await el.boundingBox())!;
}

/**
 * The toast saying title, once it has slid in. On a phone, wait for it before a click: sliding over what is clicked,
 * it gets the end of the click, which then does nothing.
 */
export async function toast(page: Page, title: string): Promise<Box> {
  const t = page.getByRole("region", { name: /^Notifications/ }).getByRole("listitem").filter({ hasText: title });
  // Sonner mounts the toast first, then slides it in.
  await expect(t).toHaveAttribute("data-mounted", "true");
  return settled(t);
}
