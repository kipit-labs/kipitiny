import { expect, test } from "./fixtures";
import { newApp, newProject, sidebar } from "./steps";

test("leaving, deploying or closing with unsaved changes asks first", async ({ page, account }) => {
  const shop = account.project("shop");
  await newProject(page, shop);

  // A service half filled in.
  await page.getByRole("main").getByRole("button", { name: "New service" }).first().click();
  await page.getByRole("button", { name: /^Docker image/ }).click();
  const form = page.getByRole("dialog", { name: "New app from a Docker image" });
  await form.getByLabel("Name").fill("half");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard this service?" });
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(form.getByLabel("Name")).toHaveValue("half");
  await page.keyboard.press("Escape");
  await discard.getByRole("button", { name: "Discard" }).click();
  await expect(form).toBeHidden();

  await newApp(page, "web", "traefik/whoami:v1.10");
  const app = new URL(page.url()).pathname;
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Advanced" }).click();
  const dir = page.getByLabel("Working directory");
  await dir.fill("/srv");

  // The settings' own sections keep the edit; another tab or page would lose it.
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("tab", { name: "Advanced" }).click();
  await expect(dir).toHaveValue("/srv");
  const leave = page.getByRole("alertdialog", { name: "Discard your unsaved changes?" });
  await page.getByRole("tab", { name: "Environment" }).click();
  await leave.getByRole("button", { name: "Keep editing" }).click();
  await expect(dir).toHaveValue("/srv");
  await sidebar(page, "Projects");
  await leave.getByRole("button", { name: "Keep editing" }).click();
  await expect(leave).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(app);
  if (await page.getByRole("dialog", { name: "Sidebar" }).isVisible()) await page.keyboard.press("Escape");

  // A deploy takes what is saved, the one of the banner for earlier changes too.
  await page.route(`**/api${app}`, async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), deployPending: true } }));
  const deploy = page.getByRole("alertdialog", { name: "Deploy without your unsaved changes?" });
  for (const name of ["Deploy now", "Deploy"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await deploy.getByRole("button", { name: "Cancel" }).click();
    await expect(deploy).toBeHidden();
  }
  await expect(page.getByRole("button", { name: "Deploy", exact: true })).toBeEnabled();
  await expect(dir).toHaveValue("/srv");

  await page.getByRole("tab", { name: "Environment" }).click();
  await leave.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("tabpanel", { name: "Environment" })).toBeVisible();
  // Nothing left to lose: no question.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByRole("tabpanel", { name: "Overview" })).toBeVisible();
});

test("one bar saves every card edited on the page", async ({ page, account }) => {
  await newProject(page, account.project("shop"));
  await newApp(page, "web", "traefik/whoami:v1.10");
  const id = new URL(page.url()).pathname.split("/").pop()!;
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByLabel("Memory (MB)").fill("256");
  const bar = page.getByRole("region", { name: "Unsaved changes" });
  await expect(bar).toHaveCount(1);
  await page.getByRole("tab", { name: "Advanced" }).click();
  await page.getByLabel("Working directory").fill("/srv");
  await expect(bar).toHaveCount(1);
  await expect(bar).toContainText("2 unsaved changes");

  await bar.getByRole("button", { name: "Save all" }).click();
  await expect(bar).toHaveCount(0);
  const saved = await (await page.request.get(`/api/services/${id}`)).json();
  expect(saved).toMatchObject({ memoryMb: 256, runtime: { workingDir: "/srv" } });

  // Reset takes both back too.
  await page.getByLabel("Working directory").fill("/tmp");
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByLabel("Memory (MB)").fill("512");
  await bar.getByRole("button", { name: "Reset" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByLabel("Memory (MB)")).toHaveValue("256");
});
