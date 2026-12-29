import { expect, test } from "./fixtures";
import { deployImage, firstDeploy, newApp, newProject, toast } from "./steps";

test("deploy an app from an image, read its logs, then scale and rename it", async ({ page, account }) => {
  await newProject(page, account.project("shop"));
  await deployImage(page, "web", "traefik/whoami:v1.10");

  await page.getByRole("tab", { name: "Logs" }).click();
  await expect(page.getByRole("tabpanel", { name: "Logs" }).getByText(/Starting up on port 80/)).toBeVisible();

  await page.getByRole("tab", { name: "Deployments" }).click();
  await expect(page.getByRole("tabpanel", { name: "Deployments" }).getByRole("button", { name: /^traefik\/whoami:v1\.10 current/ })).toBeVisible();

  await page.getByRole("tab", { name: "Settings" }).click();
  const general = page.getByRole("tabpanel", { name: "General" });
  await general.getByRole("spinbutton", { name: "Replicas" }).fill("2");
  // Changed elsewhere meanwhile: shown, and not reverted by saving the replicas.
  const service = `/api/services/${new URL(page.url()).pathname.split("/").pop()}`;
  expect((await page.request.patch(service, { data: { stopGraceSeconds: 20 } })).ok()).toBeTruthy();
  await expect(general.getByRole("spinbutton", { name: "Stop grace period (s)" })).toHaveValue("20", { timeout: 15_000 });
  await expect(general.getByRole("spinbutton", { name: "Replicas" })).toHaveValue("2");
  const saved = page.waitForRequest((r) => r.method() === "PATCH" && r.url().endsWith(service));
  await page.getByRole("button", { name: "Save" }).click();
  expect((await saved).postDataJSON()).toEqual({ replicas: 2 });
  await general.getByRole("textbox", { name: "Name" }).fill("front");
  await general.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("heading", { name: "front", level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByText("2/2")).toBeVisible({ timeout: 60_000 });
});

test("an IP allowlist waits for a deploy, and the app's page says so until then", async ({ page, account }) => {
  await newProject(page, account.project("shop"));
  await newApp(page, "web", "traefik/whoami:v1.10");
  const service = `/api/services/${new URL(page.url()).pathname.split("/").pop()}`;
  expect((await page.request.patch(service, { data: { port: 80, domain: `${account.username}-shop.localhost` } })).ok()).toBeTruthy();
  await firstDeploy(page);
  const waiting = page.getByRole("status").filter({ hasText: "Changes waiting for a deploy" });
  await expect(waiting).toHaveCount(0);

  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Access" }).click();
  await page.getByRole("textbox", { name: "IP allowlist" }).fill("203.0.113.7");
  await page.getByRole("button", { name: "Save access" }).click();
  await toast(page, "Access settings saved");
  await expect(waiting).toBeVisible();

  await waiting.getByRole("button", { name: "Deploy now" }).click();
  await expect(page.getByRole("tabpanel", { name: "Deployments" })).toBeVisible();
  await expect.poll(async () => (await (await page.request.get(service)).json()).deployPending ?? false, { timeout: 60_000 }).toBe(false);
  await expect(page.getByRole("button", { name: "Deploy", exact: true })).toBeEnabled();
  await expect(waiting).toHaveCount(0);
});
