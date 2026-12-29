import { DatabaseSync } from "node:sqlite";

import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { firstDeploy, newApp, newProject, sidebar, toast } from "./steps";

test("turn sleep mode on and off, once an app has a domain", async ({ page, account }) => {
  await newProject(page, account.project("idle"));
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const app = async (data: object) => {
    const res = await page.request.post(`/api/projects/${id}/services`, { data: { kind: "app", image: "traefik/whoami:v1.10", replicas: 1, ...data } });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  await app({ name: "worker" });

  await page.goto(`/projects/${id}?tab=settings`);
  const main = page.getByRole("main");
  const idle = main.getByRole("switch", { name: "Sleep mode" });
  const minutes = main.getByRole("spinbutton", { name: "Minutes without visits" });
  const startingPage = main.getByText("Visitors see this page while the project wakes up.");
  const save = page.getByRole("button", { name: "Save sleep mode" });
  await expect(main.getByText("Can't sleep: no app has a domain")).toBeVisible();
  await expect(idle).toBeDisabled();

  await app({ name: "web", port: 80, domain: `${account.username}-idle.localhost` });
  await page.reload();
  await expect(idle).toBeEnabled();
  await expect(idle).not.toBeChecked();
  await expect(minutes).toHaveCount(0);
  await expect(startingPage).toHaveCount(0);

  await idle.click();
  await expect(main.getByRole("radio", { name: "Whole project" })).toBeChecked();
  await expect(minutes).toHaveValue("30");
  await save.click();
  await toast(page, "Sleep mode on");
  await expect(startingPage).toBeVisible();
  await page.reload();
  await expect(idle).toBeChecked();
  await expect(minutes).toHaveValue("30");

  await idle.click();
  await expect(minutes).toHaveCount(0);
  await save.click();
  await toast(page, "Sleep mode off");
  await expect(startingPage).toHaveCount(0);
  await page.reload();
  await expect(idle).not.toBeChecked();
});

/** Puts a deployed service to sleep as the manager leaves it once idle (5 minutes at least): stopped, and marked asleep. */
async function fallAsleep(page: Page, id: string) {
  const res = await page.request.post(`/api/services/${id}/stop`);
  expect(res.ok(), await res.text()).toBeTruthy();
  const db = new DatabaseSync("e2e-data/kipitiny.db", { timeout: 5_000 });
  expect(db.prepare("UPDATE services SET stopped = 0, sleeping = 1 WHERE id = ?").run(id).changes).toBe(1);
  db.close();
}

test("an asleep app says so on its page and its project's, and wakes from both", async ({ page, account }) => {
  const project = account.project("idle");
  await newProject(page, project);
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  await newApp(page, "web", "traefik/whoami:v1.10");
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const set = async (path: string, data: object) => {
    const res = await page.request.fetch(path, { method: path.endsWith("/sleep") ? "PUT" : "PATCH", data });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  await set(`/api/services/${id}`, { port: 80, domain: `${account.username}-idle.localhost` });
  await set(`/api/projects/${projectId}/sleep`, { sleepAfterSeconds: 1800 });
  await firstDeploy(page);

  const main = page.getByRole("main");
  const asleep = main.getByRole("status").filter({ hasText: "Asleep: the next visit starts it." });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Restart")).toBeVisible();
  await expect(asleep).toHaveCount(0);

  await fallAsleep(page, id);
  await expect(asleep).toBeVisible({ timeout: 15_000 }); // the page's next refresh
  for (const name of ["Restart", "Start", "Stop"]) await expect(button(name)).toHaveCount(0);
  await button("Wake").click();
  await expect(asleep).toHaveCount(0);
  await expect(main.getByText("1/1")).toBeVisible();
  await expect(button("Restart")).toBeVisible();

  await fallAsleep(page, id);
  await sidebar(page, "Projects");
  await main.getByRole("link", { name: project, exact: true }).click();
  await asleep.getByRole("link", { name: "Sleep settings" }).click();
  await expect(main.getByRole("switch", { name: "Sleep mode" })).toBeInViewport();
  await asleep.getByRole("button", { name: "Wake now" }).click();
  await expect(asleep).toHaveCount(0);
  await main.getByRole("tab", { name: "Services", exact: true }).click();
  await expect(main.getByRole("link", { name: /^web/ })).toContainText("running", { timeout: 30_000 }); // once its healthcheck passes
});
