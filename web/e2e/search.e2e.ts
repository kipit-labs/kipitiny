import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { newApp, newProject } from "./steps";

/** Opens the search: with the keyboard, or from the sidebar on a phone. */
async function search(page: Page, phone: boolean) {
  if (phone) {
    await page.getByRole("button", { name: "Toggle sidebar" }).click();
    await page.getByRole("button", { name: "Search", exact: true }).click();
  } else await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search" });
  await expect(dialog.getByRole("combobox", { name: "Search" })).toBeFocused();
  return dialog;
}

test("search finds a service, its logs, a project and a page", async ({ page, account, phone }) => {
  const shop = account.project("shop");
  await newProject(page, shop);
  await newApp(page, "web", "traefik/whoami:v1.10");
  const service = new URL(page.url()).pathname;

  await page.goto("/backups");
  await expect(page.getByRole("heading", { name: "Backups", level: 1 })).toBeVisible();
  let dialog = await search(page, phone);
  await page.keyboard.type(`${shop} web`);
  await expect(dialog.getByRole("option")).toHaveText([new RegExp(`^web${shop}not deployed`)]);
  await dialog.getByRole("option").click();
  await expect(page).toHaveURL(service);
  await expect(dialog).toBeHidden();

  dialog = await search(page, phone);
  await page.keyboard.type(`${shop} lo`);
  await expect(dialog.getByRole("option", { name: "web › Logs" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${service}?tab=logs`);
  await expect(page.getByRole("tabpanel", { name: "Logs" })).toBeVisible();

  dialog = await search(page, phone);
  await page.keyboard.type(shop);
  await dialog.getByRole("option", { name: new RegExp(`^${shop}`) }).click();
  await expect(page.getByRole("heading", { name: shop, level: 1 })).toBeVisible();

  dialog = await search(page, phone);
  await page.keyboard.type("nothing like it");
  await expect(dialog.getByText("Nothing matches.")).toBeVisible();
  await dialog.getByRole("combobox", { name: "Search" }).fill("account");
  await dialog.getByRole("option", { name: "Account" }).click();
  await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
});

test("the search's preview deploys a service and opens its sections from the keyboard", async ({ page, account, phone }) => {
  test.skip(phone, "no preview on a phone");
  const shop = account.project("shop");
  await newProject(page, shop);
  await newApp(page, "web", "traefik/whoami:v1.10");
  const service = new URL(page.url()).pathname;

  let dialog = await search(page, phone);
  await page.keyboard.type(`${shop} web`);
  const preview = dialog.getByRole("region", { name: "Preview" });
  await expect(preview.getByText("traefik/whoami:v1.10")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(preview.getByRole("link", { name: "Logs" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${service}?tab=terminal`);

  // The arrows too: right goes in, but from inside the text; left comes back.
  dialog = await search(page, phone);
  const input = dialog.getByRole("combobox", { name: "Search" });
  await page.keyboard.type(`${shop} web`);
  await expect(preview.getByText("traefik/whoami:v1.10")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(input).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(preview.getByRole("link", { name: "Logs" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(preview.getByRole("link", { name: "Terminal" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(input).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${service}?tab=logs`);

  dialog = await search(page, phone);
  await page.keyboard.type(`${shop} web`);
  await preview.getByRole("button", { name: "Deploy" }).click();
  await expect(page).toHaveURL(`${service}?tab=deployments`);
  await expect(page.getByRole("main").getByText("1/1")).toBeVisible({ timeout: 90_000 });

  // A form in a dialog isn't left behind, and closing gives the page back.
  await search(page, phone);
  await page.keyboard.press("Tab"); // from the preview too
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Compose" }).click();
  const compose = page.getByRole("dialog");
  await expect(compose).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeHidden();
});
