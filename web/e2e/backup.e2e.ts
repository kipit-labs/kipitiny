import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { newProject } from "./steps";

/** Runs SQL in the open database's console, in write mode when it changes data. */
async function sql(page: Page, query: string, write = false) {
  await page.getByRole("tab", { name: "Data" }).click();
  const panel = page.getByRole("tabpanel", { name: "Data" });
  await panel.getByRole("radio", { name: "Console" }).click();
  const writes = panel.getByRole("radio", { name: "Allow writes" });
  if (write !== (await writes.isChecked())) {
    if (write) {
      await writes.click();
      await page.getByRole("alertdialog", { name: "Allow writes?" }).getByRole("button", { name: "Allow writes" }).click();
    } else await panel.getByRole("radio", { name: "Read only" }).click();
  }
  await expect(writes).toBeChecked({ checked: write });
  await panel.getByRole("textbox", { name: "SQL" }).fill(query);
  await panel.getByRole("button", { name: /^Run/ }).click();
  return panel;
}

test("back up a database, lose a row, restore it", async ({ page, account }) => {
  await newProject(page, account.project("shop"));
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^PostgreSQL/ }).click();
  const form = page.getByRole("dialog", { name: "New PostgreSQL database" });
  await form.getByLabel("Name").fill("db");
  await form.getByRole("button", { name: "Create & deploy" }).click();
  await expect(page.getByRole("main").getByText("healthy", { exact: true })).toBeVisible({ timeout: 90_000 });

  await sql(page, "create table orders (item text); insert into orders values ('boots');", true);
  await expect(page.getByRole("tabpanel", { name: "Data" }).getByRole("button", { name: /^Run/ })).toBeEnabled();

  await page.getByRole("tab", { name: "Backups" }).click();
  await page.getByRole("button", { name: "Back up now" }).click();
  const backup = page.getByRole("dialog");
  await backup.getByRole("button", { name: /^Back up/ }).click();
  await expect(backup.getByRole("heading", { name: /^Backed up/ })).toBeVisible({ timeout: 60_000 });
  await backup.getByRole("button", { name: "Close" }).first().click();

  await sql(page, "delete from orders;", true);
  const lost = await sql(page, "select count(*) as left from orders;");
  await expect(lost.getByRole("cell", { name: "0", exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Backups" }).click();
  await page.getByRole("tabpanel", { name: "Backups" }).getByRole("link").first().click();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("textbox").fill("db");
  await confirm.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("Restore started")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /^succeeded/ })).toBeVisible({ timeout: 60_000 });

  await page.getByRole("definition").getByRole("link", { name: "db", exact: true }).click();
  const data = await sql(page, "select item from orders;");
  await expect(data.getByRole("cell", { name: "boots" })).toBeVisible();
});

test("go back to the moment before a row was lost", async ({ page, account }) => {
  await newProject(page, account.project("ledger"));
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^PostgreSQL/ }).click();
  const form = page.getByRole("dialog", { name: "New PostgreSQL database" });
  await form.getByLabel("Name").fill("db");
  await form.getByRole("button", { name: "Create & deploy" }).click();
  await expect(page.getByRole("main").getByText("healthy", { exact: true })).toBeVisible({ timeout: 90_000 });

  await page.getByRole("tab", { name: "Backups" }).click();
  const recovery = page.getByRole("region", { name: "Point-in-time recovery" });
  await recovery.getByRole("button", { name: "Turn on" }).click();
  await page.getByRole("dialog", { name: "Turn on point-in-time recovery" }).getByRole("button", { name: "Turn on" }).click();
  await expect(recovery.getByRole("button", { name: "Go back to…" })).toBeVisible({ timeout: 60_000 });

  await sql(page, "create table entries (item text); insert into entries values ('rent');", true);
  // The database's clock names the moment, to the second: the next one starts before anything is lost.
  const clock = await sql(page, "select pg_sleep(1.1), to_char(now() + interval '1 second', 'YYYY-MM-DD\"T\"HH24:MI:SS') || 'Z' as moment;");
  const moment = new Date((await clock.getByRole("cell", { name: /^\d{4}-\d\d-\d\dT/ }).textContent())!);
  await sql(page, "select pg_sleep(1.1); delete from entries;", true);
  await expect((await sql(page, "select count(*) as left from entries;")).getByRole("cell", { name: "0", exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Backups" }).click();
  await recovery.getByRole("button", { name: "Go back to…" }).click();
  const dialog = page.getByRole("dialog");
  const time = await page.evaluate((iso) => new Date(iso).toTimeString().slice(0, 8), moment.toISOString());
  await dialog.getByRole("textbox", { name: "Time" }).fill(time);
  await dialog.getByRole("button", { name: "Make the backup" }).click();
  await expect(dialog.getByRole("heading", { name: /^Backed up/ })).toBeVisible({ timeout: 90_000 });
  await dialog.getByRole("link", { name: "Open backup" }).click();

  await page.getByRole("button", { name: "Restore", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("textbox").fill("db");
  await confirm.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: /^succeeded/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("definition").getByRole("link", { name: "db", exact: true }).click();
  await expect((await sql(page, "select item from entries;")).getByRole("cell", { name: "rent" })).toBeVisible();
});
