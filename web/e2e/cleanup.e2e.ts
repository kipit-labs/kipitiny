import { adminAPI, deleteProjects, expect, test } from "./fixtures";
import { newProject, sidebar } from "./steps";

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

test("a cleanup that includes named volumes asks first, the safe ones don't", async ({ page, account: _ }) => {
  // Stubbed: the settings are the whole manager's, and a real run would take the other tests' volumes.
  let volumes = "unused";
  let runs = 0;
  await page.route("**/api/cleanup", async (route) => {
    const state = await (await route.fetch()).json();
    await route.fulfill({ json: { ...state, settings: { ...state.settings, volumes } } });
  });
  await page.route("**/api/cleanup/run", async (route) => {
    runs++;
    const state = await (await page.request.get("/api/cleanup")).json();
    await route.fulfill({ json: { ...state, settings: { ...state.settings, volumes } } });
  });

  await sidebar(page, "Cleanup");
  const run = page.getByRole("button", { name: "Run now" });
  const dialog = page.getByRole("alertdialog", { name: "Delete unused named volumes?" });
  await run.click();
  await expect(dialog).toContainText("This server");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(runs).toBe(0);
  await run.click();
  await dialog.getByRole("button", { name: "Run now" }).click();
  await expect.poll(() => runs).toBe(1);

  volumes = "anonymous";
  await page.reload();
  await run.click();
  await expect.poll(() => runs).toBe(2);
  await expect(dialog).toBeHidden();
});

test("set when the cleanup runs and what it removes", async ({ page, account: _ }) => {
  // Stubbed: the settings are the whole manager's.
  let settings: Record<string, unknown> = {
    enabled: false, cron: "0 5 * * 0", minAgeHours: 24, images: "dangling", volumes: "off",
    buildCache: false, containers: false, networks: false, keepDeployments: 0,
  };
  await page.route("**/api/cleanup", async (route) => {
    if (route.request().method() === "PUT") settings = route.request().postDataJSON();
    await route.fulfill({ json: { settings, running: false } });
  });

  await sidebar(page, "Cleanup");
  const main = page.getByRole("main");
  const when = main.getByRole("combobox", { name: "When" });
  await expect(when).toHaveCount(0);
  // The switch saves at once.
  await main.getByRole("switch", { name: "Run on a schedule" }).click();
  await expect(when).toContainText("weekly, Sunday 05:00 UTC");
  expect(settings.enabled).toBe(true);

  await when.click();
  await page.getByRole("option", { name: "on a custom schedule" }).click();
  await expect(when).toBeFocused(); // typed before, the cron is lost
  await main.getByRole("textbox", { name: "Cron expression" }).fill("30 4 * * *");
  await main.getByRole("spinbutton", { name: "Only older than (hours)" }).fill("48");
  const kept = main.getByRole("spinbutton", { name: "Deployments kept per service" });
  // None trimmed: it says so rather than 0.
  await expect(kept).toHaveAttribute("placeholder", "all");
  await kept.fill("20");
  await main.getByRole("switch", { name: "Build cache" }).click();
  await main.getByRole("radiogroup", { name: "Unused volumes" }).getByRole("radio", { name: /^Remove unnamed/ }).click();
  const unsaved = page.getByRole("region", { name: "Unsaved changes" });
  await unsaved.getByRole("button", { name: "Save" }).click();
  await expect(unsaved).toHaveCount(0);
  expect(settings).toMatchObject({ enabled: true, cron: "30 4 * * *", minAgeHours: 48, keepDeployments: 20, buildCache: true, volumes: "anonymous" });

  // A reset puts the saved schedule back, preset or not.
  await when.click();
  await page.getByRole("option", { name: /^weekly/ }).click();
  await expect(main.getByRole("textbox", { name: "Cron expression" })).toHaveCount(0);
  await unsaved.getByRole("button", { name: "Reset" }).click();
  await expect(main.getByRole("textbox", { name: "Cron expression" })).toHaveValue("30 4 * * *");
});
