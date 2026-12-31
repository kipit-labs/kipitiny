import { expect, test } from "./fixtures";
import { newApp, newProject, overlaps, settled, sidebar } from "./steps";

test("the map shows the port an app publishes, and its legend hides lines", async ({ page, account }, info) => {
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

  // The legend opens over the page, not in the tab.
  await map.getByRole("button", { name: "Lines" }).click();
  const toggle = page.getByRole("button", { name: "Direct port" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(line).toHaveCount(0);
  await toggle.click();
  await expect(line).toBeAttached();
});

test("nothing covers the map: its buttons, its legend and its overview keep to their own place", async ({ page, account, phone }) => {
  await newProject(page, account.project("shop"));
  await newApp(page, "web", "traefik/whoami:v1.10");
  await page.goto("/projects");
  await page.getByRole("main").getByRole("link", { name: account.project("shop"), exact: true }).click();
  await page.getByRole("main").getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  const service = map.getByText("traefik/whoami:v1.10");
  await expect(service).toBeVisible();

  const legend = map.getByRole("button", { name: "Lines" });
  for (const width of phone ? [390] : [800, 1920, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const [view3d, add] = [await settled(map.getByRole("button", { name: "3D", exact: true })), await settled(map.getByRole("button", { name: "Add", exact: true }))];
    expect(overlaps(view3d, add), `Add ${JSON.stringify(add)} covers 3D ${JSON.stringify(view3d)} at ${width}`).toBe(false);
    expect(overlaps(await settled(legend), view3d), `3D covers the legend at ${width}`).toBe(false);
  }
  if (phone) return; // no overview on a phone

  // The overview helps once something is out of sight; before, it would only cover the map.
  const overview = map.getByRole("img", { name: "Mini Map" });
  await expect(overview).toHaveCount(0);
  const box = (await service.boundingBox())!;
  await page.mouse.move(box.x + 200, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x - 300, box.y + 150, { steps: 5 });
  await page.mouse.up();
  await expect(overview).toBeVisible();
});

test("pointing at a card names the variables on its lines", async ({ page, account, phone }) => {
  await newProject(page, account.project("tied"));
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  const create = async (data: object) => {
    const res = await page.request.post(`/api/projects/${projectId}/services`, { data });
    expect(res.ok(), await res.text()).toBe(true);
    return ((await res.json()) as { id: string }).id;
  };
  const db = await create({ name: "db", kind: "postgres" });
  const web = await create({ name: "web", kind: "app", image: "traefik/whoami:v1.10", env: { STORE_URL: "{{ db.db.URL }}" } });
  await page.getByRole("main").getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  await expect(map.getByRole("group", { name: `Edge from svc:${web} to svc:${db}` })).toBeAttached();
  await expect(map.getByText("STORE_URL")).toHaveCount(0);

  // A finger doesn't point: opening the card does the same.
  const card = map.getByText("web", { exact: true });
  await (phone ? card.click() : card.hover());
  await expect(map.getByText("STORE_URL")).toBeVisible();
});
