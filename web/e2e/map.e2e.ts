import { expect, test } from "./fixtures";
import { newApp, newProject, sidebar } from "./steps";

test("the map shows the port an app publishes", async ({ page, account }, info) => {
  // One service per server may publish a port: each test running at the same time takes its own.
  const port = String(21000 + info.parallelIndex);
  const main = page.getByRole("main");
  await newProject(page, account.project("games"));
  await newApp(page, "mc", "traefik/whoami:v1.10");
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Networking" }).click();
  await page.getByRole("button", { name: "Add port" }).click();
  await page.getByLabel("Host port").fill(port);
  await page.getByRole("button", { name: "Save ports" }).click();
  await expect(page.getByText("Ports saved")).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").pop()!;

  await sidebar(page, "Projects");
  await main.getByRole("link", { name: account.project("games"), exact: true }).click();
  await main.getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  await expect(map.getByTitle(`Open on the server: ${port}/tcp`)).toBeVisible();
  const line = map.getByRole("img", { name: `Edge from internet:local to svc:${id}` });
  await expect(line).toBeAttached();

  // The Internet's panel lists what is open on the server.
  await map.getByText("Internet", { exact: true }).click();
  const panel = map.getByRole("complementary", { name: "Details" });
  await expect(panel.getByText(`${port}/tcp`)).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
});
