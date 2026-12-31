import { expect, test } from "./fixtures";
import { newProject } from "./steps";

test("the map tells a failed deploy, and stopping a service names the ones that use it", async ({ page, account }) => {
  await newProject(page, account.project("deploys"));
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  const create = async (data: object) => {
    const res = await page.request.post(`/api/projects/${projectId}/services`, { data: { kind: "app", image: "traefik/whoami:v1.10", port: 80, ...data } });
    expect(res.ok(), await res.text()).toBe(true);
    return ((await res.json()) as { id: string }).id;
  };
  const deploy = async (id: string, status: string) => {
    const res = await page.request.post(`/api/services/${id}/deploy`);
    expect(res.ok(), await res.text()).toBe(true);
    await expect.poll(async () => (await (await page.request.get(`/api/services/${id}/deployments`)).json())[0].status, { timeout: 90_000 }).toBe(status);
  };
  const api = await create({ name: "api", domain: `${account.username}-api.localhost` });
  const web = await create({ name: "web", env: { API_URL: "{{ app.api.URL }}" } });
  await Promise.all([deploy(api, "succeeded"), deploy(web, "succeeded")]);

  await page.getByRole("main").getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  await map.getByText("api", { exact: true }).click();
  const sheet = map.getByRole("complementary", { name: "api" });
  await sheet.getByRole("button", { name: "Stop", exact: true }).click();
  const ask = page.getByRole("alertdialog", { name: "Stop api?" });
  const needs = ask.getByRole("alert");
  await expect(needs.getByRole("heading", { name: "1 running service needs it" })).toBeVisible();
  await expect(needs.getByRole("listitem")).toHaveText(`${account.project("deploys")}/webAPI_URL`);
  await ask.getByRole("button", { name: "Cancel" }).click();
  await sheet.getByRole("button", { name: "Close" }).click();

  // Nothing runs on it: no warning.
  await map.getByText("web", { exact: true }).click();
  await map.getByRole("complementary", { name: "web" }).getByRole("button", { name: "Stop", exact: true }).click();
  const other = page.getByRole("alertdialog", { name: "Stop web?" });
  await expect(other.getByText("Checking what uses it…")).toHaveCount(0);
  await expect(other.getByRole("alert")).toHaveCount(0);
  await other.getByRole("button", { name: "Cancel" }).click();
  await map.getByRole("complementary", { name: "web" }).getByRole("button", { name: "Close" }).click();

  const res = await page.request.patch(`/api/services/${web}`, { data: { image: "127.0.0.1:1/none:1" } });
  expect(res.ok(), await res.text()).toBe(true);
  await deploy(web, "failed");
  // The map asks again every 5 seconds.
  await expect(map.getByText("Last deploy failed")).toBeVisible({ timeout: 15_000 });
});
