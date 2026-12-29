import { expect, test } from "./fixtures";
import { newProject, sidebar, toast } from "./steps";

// Traefik on the test's own daemon: the browser stays offline, requests go straight to its port.
const traefik = `https://${process.env.TRAEFIK_HOST ?? "127.0.0.1"}:8443`;

test("put one app of a project in maintenance while another answers, then let each app sleep alone", async ({ page, account }) => {
  test.setTimeout(240_000); // two deploys, and Traefik picking up its configuration
  const project = account.project("shop");
  await newProject(page, project);
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const post = async (path: string, data?: object) => {
    const res = await page.request.post(path, { data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const app = { kind: "app", image: "traefik/whoami:v1.10", replicas: 1 };
  const domain = (name: string) => `${account.username}-${name}.localhost`;
  for (const name of ["web", "api"]) {
    const svc = await post(`/api/projects/${id}/services`, { ...app, name, port: 80, domain: domain(name) });
    await post(`/api/services/${svc.id}/deploy`);
  }
  await post(`/api/projects/${id}/services`, { ...app, name: "worker" });
  const answers = (name: string, status: number, timeout = 30_000) =>
    expect
      .poll(async () => (await page.request.get(traefik, { headers: { host: domain(name) }, ignoreHTTPSErrors: true })).status(), {
        message: `${name} answers ${status}`,
        timeout,
      })
      .toBe(status);
  await answers("web", 200, 90_000);
  await answers("api", 200, 90_000);

  await page.goto(`/projects/${id}?tab=settings`);
  const main = page.getByRole("main");
  await main.getByRole("combobox", { name: "Maintenance of web" }).click();
  await page.getByRole("option", { name: "On", exact: true }).click();
  await page.getByRole("button", { name: "Save maintenance" }).click();
  await toast(page, "Maintenance saved");
  await expect(main.getByText("Maintenance mode: visitors of web get the maintenance page.")).toBeVisible();
  await answers("web", 503);
  await answers("api", 200);

  // The map tells which app it is.
  await main.getByRole("tab", { name: "Map", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Map" }).getByTitle("Maintenance mode: visitors get the maintenance page")).toHaveCount(1);

  // The whole project, but api.
  await main.getByRole("tab", { name: "Settings", exact: true }).click();
  await main.getByRole("combobox", { name: "Maintenance of web" }).click();
  await page.getByRole("option", { name: "Like the project" }).click();
  await main.getByRole("combobox", { name: "Maintenance of api" }).click();
  await page.getByRole("option", { name: "Off", exact: true }).click();
  await main.getByRole("switch", { name: "Maintenance mode" }).click();
  await page.getByRole("button", { name: "Save maintenance" }).click();
  await toast(page, "Maintenance mode on");
  await answers("web", 503);
  await answers("api", 200);

  // Each app asleep alone: the worker keeps running.
  await main.getByRole("switch", { name: "Sleep mode" }).click();
  const what = main.getByRole("radiogroup", { name: "What sleeps" });
  await what.getByRole("radio", { name: "Each app alone" }).click();
  await expect(main.getByRole("list", { name: "What each service does" }).getByRole("listitem").filter({ hasText: "worker" })).toContainText("Stays on");
  await page.getByRole("button", { name: "Save sleep mode" }).click();
  await toast(page, "Sleep mode on");
  await page.reload();
  await expect(what.getByRole("radio", { name: "Each app alone" })).toBeChecked();
  await expect(main.getByRole("spinbutton", { name: "Minutes without visits" })).toHaveValue("30");
  await expect(main.getByText("Awake", { exact: true })).toBeVisible();

  // The app's own page says so too.
  await sidebar(page, "Projects");
  await main.getByRole("link", { name: project, exact: true }).click();
  await main.getByRole("link", { name: /^web/ }).click();
  await expect(main.getByText("Maintenance mode: visitors of this app get the maintenance page.")).toBeVisible();
});

test("the projects list shows maintenance, and says which apps its bulk switch leaves alone", async ({ page, account }) => {
  const project = account.project("shop");
  await newProject(page, project);
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const apps: string[] = [];
  for (const name of ["web", "api", "docs"]) {
    const data = { kind: "app", image: "traefik/whoami:v1.10", replicas: 1, name, port: 80, domain: `${account.username}-${name}.localhost` };
    const res = await page.request.post(`/api/projects/${id}/services`, { data });
    expect(res.ok(), await res.text()).toBeTruthy();
    apps.push((await res.json()).id);
  }
  const mode = async (app: string, mode: string) =>
    expect((await page.request.put(`/api/services/${app}/maintenance`, { data: { mode } })).ok()).toBeTruthy();
  const main = page.getByRole("main");
  const card = main.getByRole("link", { name: project, exact: true });
  const bulk = async (action: string, said: string) => {
    await page.goto("/projects");
    await expect(card.getByText("3 services")).toBeVisible();
    await main.getByRole("checkbox", { name: `Select ${project}` }).click();
    await main.getByRole("button", { name: action }).click();
    await expect(page.getByText(said, { exact: true })).toBeVisible();
  };

  await mode(apps[0], "off");
  await page.goto("/projects");
  await expect(card.getByText("3 services")).toBeVisible();
  await expect(card.getByText("Maintenance")).toHaveCount(0);
  await bulk("Maintenance on", "Maintenance on. 1 app keeps its own setting.");
  await expect(card.getByText("Maintenance")).toBeVisible();

  await mode(apps[0], "on");
  await mode(apps[1], "on");
  await bulk("Maintenance off", "Maintenance off. 2 apps keep their own setting.");
  await expect(card.getByText("Maintenance")).toBeVisible();

  await mode(apps[0], "inherit");
  await mode(apps[1], "inherit");
  await bulk("Maintenance off", "Maintenance off: 1 done");
  await expect(card.getByText("Maintenance")).toHaveCount(0);
});

test("logos of templates stay the size of an icon in the rows of each app", async ({ page, account }) => {
  await newProject(page, account.project("logos"));
  const id = new URL(page.url()).pathname.split("/").pop()!;
  for (const icon of ["umami", "mailpit"]) {
    const data = { kind: "app", image: "traefik/whoami:v1.10", replicas: 1, name: icon, icon, port: 80, domain: `${account.username}-${icon}.localhost` };
    const res = await page.request.post(`/api/projects/${id}/services`, { data });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto(`/projects/${id}?tab=settings`);
  const main = page.getByRole("main");
  await main.getByRole("switch", { name: "Sleep mode" }).click();
  await main.getByRole("radio", { name: "Each app alone" }).click();
  for (const list of ["Maintenance of each app", "What each service does"]) {
    const row = main.getByRole("list", { name: list }).getByRole("listitem").filter({ hasText: "umami" });
    await expect(row.locator("img")).toBeVisible();
    expect((await row.locator("img").boundingBox())!, list).toMatchObject({ width: 16, height: 16 });
  }
});
