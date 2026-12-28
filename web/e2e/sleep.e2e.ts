import { expect, test } from "./fixtures";
import { newProject, toast } from "./steps";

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
