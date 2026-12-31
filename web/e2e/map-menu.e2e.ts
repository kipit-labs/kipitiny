import { expect, test } from "./fixtures";
import { newProject } from "./steps";

test("right-clicking the map opens a service's logs, stops and starts it, and opens its project", async ({ page, account }) => {
  const shop = account.project("menu");
  await newProject(page, shop);
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  const domain = `${account.username}-web.localhost`;
  const res = await page.request.post(`/api/projects/${projectId}/services`, { data: { name: "web", kind: "app", image: "traefik/whoami:v1.10", port: 80, domain } });
  expect(res.ok(), await res.text()).toBe(true);

  await page.getByRole("main").getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  const card = map.getByText("traefik/whoami:v1.10");
  const menu = page.getByRole("menu");
  const item = (name: string) => menu.getByRole("menuitem", { name, exact: true });

  // Never deployed: nothing to restart or stop.
  await card.click({ button: "right" });
  await expect(item(domain)).toHaveAttribute("href", `https://${domain}`);
  await expect(item("Data")).toHaveCount(0);
  await expect(item("Restart")).toHaveCount(0);
  await expect(item("Stop")).toHaveCount(0);
  await item("Deploy").click();
  await expect(menu).toHaveCount(0);
  await expect(map.getByText("running", { exact: true })).toBeVisible({ timeout: 90_000 });

  await card.click({ button: "right" });
  await item("Stop").click();
  const ask = page.getByRole("alertdialog", { name: "Stop web?" });
  await ask.getByRole("button", { name: "Stop" }).click();
  await expect(map.getByText("stopped", { exact: true })).toBeVisible({ timeout: 30_000 });
  await card.click({ button: "right" });
  await expect(item("Stop")).toHaveCount(0);
  await item("Start").click();
  await expect(map.getByText("running", { exact: true })).toBeVisible({ timeout: 30_000 });

  await card.click({ button: "right" });
  await item("Logs").click();
  const sheet = map.getByRole("complementary", { name: "web" });
  await expect(sheet.getByRole("tabpanel", { name: "Logs" })).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);

  await map.getByText(shop, { exact: true }).click({ button: "right" });
  await item("Environment").click();
  await expect(page.getByRole("tabpanel", { name: "Environment" })).toBeVisible();
});

test("a long press opens the map's menu, not the service under it", async ({ page, account }) => {
  await newProject(page, account.project("press"));
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  const res = await page.request.post(`/api/projects/${projectId}/services`, { data: { name: "web", kind: "app", image: "traefik/whoami:v1.10" } });
  expect(res.ok(), await res.text()).toBe(true);
  await page.getByRole("main").getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  const card = map.getByText("traefik/whoami:v1.10");
  const menu = page.getByRole("menu");

  await card.dispatchEvent("pointerdown", { pointerType: "touch", button: 0, clientX: 60, clientY: 300 });
  await expect(menu.getByRole("menuitem", { name: "Logs" })).toBeVisible();
  await card.dispatchEvent("pointerup", { pointerType: "touch", button: 0 });
  await card.dispatchEvent("click");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page).not.toHaveURL(/service=/);

  // A tap still opens the service.
  await card.click();
  await expect(map.getByRole("complementary", { name: "web" })).toBeVisible();
});
