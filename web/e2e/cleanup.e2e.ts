import { adminAPI, deleteProjects, expect, test } from "./fixtures";
import { newProject } from "./steps";

// A test that fails mid-deploy ends with the deploy still holding its service. Its projects must still go, or
// their networks pile up until Docker has no address left for any later test.
test("a test's projects are deleted even while a deploy runs", async ({ page, account, baseURL }) => {
  await newProject(page, account.project("shop"));
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^Docker image/ }).click();
  const form = page.getByRole("dialog", { name: "New app from a Docker image" });
  await form.getByLabel("Name").fill("web");
  await form.getByLabel("Image").fill("traefik/whoami:v1.10");
  await form.getByRole("button", { name: "Create & deploy" }).click();
  await expect(page.getByRole("heading", { name: "web", level: 1 })).toBeVisible();
  // The deploy holds the service from here until its replica has stayed up.
  await expect(page.getByRole("button", { name: "Deploying" })).toBeVisible();

  const api = await adminAPI(baseURL);
  await deleteProjects(api, account.username);
  const left: { name: string }[] = await (await api.get("/api/projects")).json();
  expect(left.filter((p) => p.name.startsWith(`${account.username}-`))).toEqual([]);
  await api.dispose();
});
