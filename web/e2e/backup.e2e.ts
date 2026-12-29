import type { Page } from "@playwright/test";

import { PASSWORD, adminAPI, expect, otherPage, test } from "./fixtures";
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
  // The daily schedule the form offered.
  await expect(page.getByRole("tabpanel", { name: "Backups" }).getByText("Daily at 03:00 UTC → Local disk")).toBeVisible();
  await expect(page.getByText("keep 7 daily, 4 weekly, 6 monthly")).toBeVisible();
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
  const confirm = page.getByRole("alertdialog", { name: /^Restore the backup of .*\d:\d\d/ });
  await expect(confirm.getByText("Anything newer is lost.")).toBeVisible();
  await confirm.getByRole("textbox").fill("db");
  await confirm.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("Restore started")).toBeVisible();
  const progress = page.getByRole("region", { name: "Restore progress" });
  await expect(progress).toBeInViewport({ ratio: 1 });
  await expect(progress.getByText("Restored", { exact: true })).toBeVisible({ timeout: 60_000 });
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

test("a database whose daily backup can't be scheduled is there all the same", async ({ page, account }) => {
  await page.route("**/api/services/*/schedules", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 500, json: { error: "disk full" } }) : route.fallback(),
  );
  await newProject(page, account.project("shop"));
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^Redis/ }).click();
  const form = page.getByRole("dialog", { name: "New Redis database" });
  await form.getByLabel("Name").fill("cache");
  await form.getByRole("button", { name: "Create & deploy" }).click();
  await expect(page.getByText("cache is created, but not its daily backup")).toBeVisible();
  await expect(page.getByRole("heading", { name: "cache", level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByText("healthy", { exact: true })).toBeVisible({ timeout: 90_000 });
});

test("schedule backups with a preset, then on a cron of one's own", async ({ page, account }) => {
  await newProject(page, account.project("shop"));
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^PostgreSQL/ }).click();
  const form = page.getByRole("dialog", { name: "New PostgreSQL database" });
  await form.getByLabel("Name").fill("db");
  await form.getByRole("switch", { name: "Back up every day" }).click();
  await form.getByRole("button", { name: "Create & deploy" }).click();
  await expect(page.getByRole("main").getByText("healthy", { exact: true })).toBeVisible({ timeout: 90_000 });
  await page.getByRole("tab", { name: "Backups" }).click();
  const backups = page.getByRole("tabpanel", { name: "Backups" });
  await expect(backups.getByText("No schedule: this service is only backed up manually.")).toBeVisible();

  await backups.getByRole("button", { name: "Add schedule" }).click();
  const create = page.getByRole("dialog", { name: "New backup schedule" });
  await expect(create.getByRole("combobox", { name: "Storage" })).toContainText("Local disk");
  await create.getByRole("combobox", { name: "When" }).click();
  await page.getByRole("option", { name: "every 6 hours" }).click();
  await expect(create.getByRole("textbox", { name: "Cron expression" })).toHaveCount(0);
  await create.getByRole("button", { name: "Add schedule" }).click();
  await expect(create).toBeHidden();
  await expect(backups.getByText("Every 6 hours")).toBeVisible();

  await backups.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit backup schedule" });
  await edit.getByRole("combobox", { name: "When" }).click();
  await page.getByRole("option", { name: "on a custom schedule" }).click();
  // The list takes the focus back as it closes: typed before, the cron is lost.
  await expect(edit.getByRole("combobox", { name: "When" })).toBeFocused();
  await edit.getByRole("textbox", { name: "Cron expression" }).fill("15 2 * * 1");
  await edit.getByRole("spinbutton", { name: "Daily" }).fill("14");
  await edit.getByRole("switch", { name: "Test every backup" }).click();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(backups.getByText("keep 14 daily, 4 weekly, 6 monthly")).toBeVisible();
  await expect(backups.getByText("restore-tested")).toHaveCount(0);

  // Reopened, a cron that is no preset's shows as it is.
  await backups.getByRole("button", { name: "Edit" }).click();
  await expect(edit.getByRole("combobox", { name: "When" })).toContainText("on a custom schedule");
  await expect(edit.getByRole("textbox", { name: "Cron expression" })).toHaveValue("15 2 * * 1");
});

test("a member who can't schedule backups isn't offered one with a new database", async ({ page, account, browser, baseURL, errors }) => {
  await newProject(page, account.project("shop"));
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const username = `${account.username}-dev`;
  const api = await adminAPI(baseURL);
  const { token } = await (await api.post("/api/invites", { data: { role: "member", features: [], grants: { [id]: ["settings", "deploy"] } } })).json();
  const member = await otherPage(browser, errors);
  try {
    expect((await member.request.post("/api/auth/invite/accept", { data: { token, username, password: PASSWORD } })).ok()).toBeTruthy();
    await member.goto(`/projects/${id}`);
    await member.getByRole("main").getByRole("button", { name: "New service" }).first().click();
    await member.getByRole("button", { name: /^PostgreSQL/ }).click();
    const form = member.getByRole("dialog", { name: "New PostgreSQL database" });
    await expect(form.getByRole("button", { name: "Create & deploy" })).toBeVisible();
    await expect(form.getByRole("switch", { name: "Back up every day" })).toHaveCount(0);
  } finally {
    await member.context().close();
    const users: { id: string; username: string }[] = await (await api.get("/api/users")).json();
    for (const u of users.filter((u) => u.username === username)) expect((await api.delete(`/api/users/${u.id}`)).ok()).toBeTruthy();
    await api.dispose();
  }
});
