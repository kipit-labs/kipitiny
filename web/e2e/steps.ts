import type { Locator, Page } from "@playwright/test";

import { expect } from "./fixtures";

/** The folding group of the sidebar each page opened by the tests is in. */
const groups: Record<string, string> = {
  Cleanup: "Infrastructure",
  "Sign-in providers": "Connections",
  "Status page": "Alerts",
  Users: "Access",
  "API tokens & MCP": "Access",
  "Audit log": "Access",
};

/** Clicks a link of a sidebar group once the group is open: a click while it slides scrolls to the link, then misses it. */
export async function clickInGroup(link: Locator) {
  await link.evaluate((e) => Promise.allSettled(document.getAnimations().flatMap((a) => (a.effect instanceof KeyframeEffect && a.effect.target?.contains(e) ? [a.finished] : []))));
  await link.click();
}

/** Follows a sidebar link, opening the sidebar first where it's collapsed (on a phone), then the group it's in. */
export async function sidebar(page: Page, name: string | RegExp) {
  const nav = page.getByRole("link", { name, exact: true, disabled: false }).or(page.getByRole("button", { name }));
  const group = page.getByRole("button", { name: groups[String(name)] ?? "Infrastructure", exact: true });
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  // The layout first: counting links on a page still loading would collapse a desktop's open sidebar.
  await expect(toggle).toBeVisible();
  if (!(await nav.or(group).filter({ visible: true }).count())) await toggle.click();
  if (groups[String(name)] && (await group.getAttribute("aria-expanded")) === "false") await group.click();
  await clickInGroup(nav.filter({ visible: true }).first());
}

/** The picker a phone has instead of the menu at a service's side. */
const picker = (within: Page | Locator) => within.getByRole("combobox", { name: "Section" });

/** Opens a section of the open service, or a tab of the open project. */
export async function openTab(page: Page, name: string, within: Page | Locator = page) {
  const tab = within.getByRole("tab", { name, exact: true });
  await expect(picker(within).or(tab).first()).toBeVisible();
  if (await picker(within).isVisible()) {
    await picker(within).click();
    await page.getByRole("option", { name, exact: true }).click();
    // Text typed while the section still renders is lost.
    await expect(page.getByRole("option")).toHaveCount(0);
  } else await tab.click();
}

/** The names of the open service's sections, or of the open project's tabs, in order. */
export async function tabNames(page: Page) {
  const tabs = page.getByRole("main").getByRole("tablist").first().getByRole("tab");
  await expect(picker(page).or(tabs).first()).toBeVisible();
  if (!(await picker(page).isVisible())) return tabs.allInnerTexts();
  await picker(page).click();
  const names = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  return names;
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
