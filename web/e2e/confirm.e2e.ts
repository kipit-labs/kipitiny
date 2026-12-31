import { expect, test } from "./fixtures";
import { deployImage, newProject, sidebar } from "./steps";

test("taking an app offline asks first, starting it doesn't", async ({ page, account }) => {
  const shop = account.project("shop");
  await newProject(page, shop);
  await deployImage(page, "web", "traefik/whoami:v1.10");
  const app = page.url();
  const main = page.getByRole("main");
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const start = page.getByRole("button", { name: "Start", exact: true });

  // Cancelled: still running.
  await stop.click();
  const stopApp = page.getByRole("alertdialog", { name: "Stop web?" });
  await stopApp.getByRole("button", { name: "Cancel" }).click();
  await expect(stopApp).toBeHidden();
  await expect(main.getByText("1/1")).toBeVisible();

  await stop.click();
  await stopApp.getByRole("button", { name: "Stop" }).click();
  await start.click();
  await expect(stop).toBeEnabled({ timeout: 30_000 });

  // The whole project, from the list.
  await sidebar(page, "Projects");
  await main.getByRole("checkbox", { name: `Select ${shop}` }).click();
  await stop.click();
  await page.getByRole("alertdialog", { name: "Stop 1 project?" }).getByRole("button", { name: "Stop" }).click();
  await expect(main.getByRole("checkbox", { name: `Select ${shop}` })).not.toBeChecked({ timeout: 30_000 });
  await page.goto(app);
  await start.click();
  await expect(stop).toBeEnabled({ timeout: 30_000 });

  // Several services at once, from the list's Services view: cancelled, then for good.
  await page.goto("/projects?view=table");
  const row = main.getByRole("row").filter({ hasText: shop });
  await row.getByRole("checkbox", { name: "Select web" }).click();
  await stop.click();
  const stopServices = page.getByRole("alertdialog", { name: "Stop 1 service?" });
  await expect(stopServices.getByText("It stays offline until it's started again.")).toBeVisible();
  await expect(stopServices.getByRole("heading", { name: "Goes offline" })).toBeVisible();
  await expect(stopServices.getByRole("listitem")).toHaveText(/\/webtraefik\/whoami/);
  await stopServices.getByRole("button", { name: "Cancel" }).click();
  await expect(stopServices).toBeHidden();
  await expect(row.getByText("running")).toBeVisible();
  await stop.click();
  await stopServices.getByRole("button", { name: "Stop" }).click();
  await expect(row.getByText("stopped")).toBeVisible({ timeout: 30_000 });
  await page.goto(app);
  await start.click();
  await expect(stop).toBeEnabled({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Settings" }).click();
  const where = page.getByRole("tabpanel", { name: "General" }).getByRole("radio", { name: "Previews only" });
  await where.click();
  const previews = page.getByRole("alertdialog", { name: "Run web in previews only?" });
  await previews.getByRole("button", { name: "Cancel" }).click();
  await expect(where).not.toBeChecked();
  await where.click();
  await previews.getByRole("button", { name: "Previews only" }).click();
  await expect(page.getByText("Runs in previews only")).toBeVisible();
});
