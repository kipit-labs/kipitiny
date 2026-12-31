import { expect, test } from "./fixtures";
import { newApp, newProject, openTab, overlaps, settled, sidebar } from "./steps";

test("the map shows the port an app publishes, and its legend hides lines", async ({ page, account }, info) => {
  // One service per server may publish a port: each test running at the same time takes its own.
  const port = String(21000 + info.parallelIndex);
  const main = page.getByRole("main");
  await newProject(page, account.project("games"));
  await newApp(page, "mc", "traefik/whoami:v1.10");
  await openTab(page, "Settings");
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
  const line = map.getByRole("group", { name: `Edge from svc:${web} to svc:${db}` });
  await expect(line).toBeAttached();
  await expect(map.getByText("STORE_URL")).toHaveCount(0);

  // A finger doesn't point: opening the card does the same.
  const card = map.getByText("web", { exact: true });
  await (phone ? card.click() : card.hover());
  await expect(line.getByText("STORE_URL")).toBeVisible();
});

test("a service opens beside the map: in the address, closed by Back or Escape, its unsaved changes asked about", async ({ page, account }) => {
  await newProject(page, account.project("beside"));
  await newApp(page, "web", "traefik/whoami:v1.10");
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const main = page.getByRole("main");
  await main.getByRole("link", { name: account.project("beside") }).filter({ visible: true }).click();
  await main.getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  const card = map.getByText("traefik/whoami:v1.10");
  const sheet = map.getByRole("complementary", { name: "web" });

  const at = async () => Math.round((await card.boundingBox())!.x);
  await settled(card);
  const before = await at();
  await card.click();
  await expect(sheet.getByRole("tabpanel", { name: "Overview" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`[?&]service=${id}`));
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(card).toBeVisible();
  // The map moved to keep the card in sight, and back.
  await expect.poll(at).toBe(before);

  // A reload keeps the service and its tab.
  await card.click();
  await openTab(page, "Jobs", sheet);
  await page.reload();
  await expect(sheet.getByRole("tabpanel", { name: "Jobs" })).toBeVisible();

  // Closing asks before it drops an edit.
  await openTab(page, "Settings", sheet);
  await sheet.getByLabel("Image", { exact: true }).fill("traefik/whoami:v1.11");
  await expect(sheet.getByRole("region", { name: "Unsaved changes" })).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  const ask = page.getByRole("alertdialog", { name: "Discard your unsaved changes?" });
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(sheet.getByLabel("Image", { exact: true })).toHaveValue("traefik/whoami:v1.11");
  await sheet.getByRole("button", { name: "Close" }).click();
  await ask.getByRole("button", { name: "Discard" }).click();
  // By its text: the question hides the sheet from role locators until it is gone.
  await expect(card).toHaveCount(1);

  // The page's own tab is still the map; Escape closes the sheet too.
  await card.click();
  await expect(sheet).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Map", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("on a phone the map opens readable, in two columns that no drag moves", async ({ page, account, phone }) => {
  test.skip(!phone, "a wide screen shows the map as it was laid out");
  await newProject(page, account.project("tall"));
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  for (const data of [{ name: "web", port: 80, domain: `${account.username}-tall.localhost` }, { name: "api" }, { name: "jobs" }, { name: "mail" }, { name: "cron" }, { name: "db", kind: "postgres" }]) {
    const res = await page.request.post(`/api/projects/${projectId}/services`, { data: "kind" in data ? data : { kind: "app", image: "traefik/whoami:v1.10", ...data } });
    expect(res.ok(), await res.text()).toBe(true);
  }
  await page.getByRole("main").getByRole("tab", { name: "Map", exact: true }).click();
  const map = page.getByRole("tabpanel", { name: "Map" });
  const internet = map.getByText("Internet", { exact: true });
  // The page's figures load above the map and push it down: both are measured each time.
  await expect.poll(async () => (await internet.boundingBox())!.y - (await map.boundingBox())!.y, "the map starts at its top").toBeLessThan(120);
  await expect(page.getByText("Need attention")).toBeVisible();
  const frame = await settled(map);
  for (const name of ["web", "api", "jobs", "db"]) {
    const card = map.getByRole("group").filter({ has: page.getByText(name, { exact: true }) }).last();
    const box = await settled(card);
    expect(box.width, `${name} is too small to read`).toBeGreaterThan(145);
    expect(box.x, name).toBeGreaterThanOrEqual(frame.x);
    expect(box.x + box.width, name).toBeLessThanOrEqual(frame.x + frame.width);
  }

  // Dragging a card moves the map, not the card.
  const layout = async () => (await page.request.get("/api/canvas")).json();
  const before = await layout();
  const web = map.getByText("web", { exact: true });
  await web.scrollIntoViewIfNeeded();
  const [at, top] = [await settled(web), await settled(internet)];
  await page.mouse.move(at.x + 5, at.y + 5);
  await page.mouse.down();
  await page.mouse.move(at.x + 5, at.y - 80, { steps: 5 });
  await page.mouse.up();
  await expect(page).not.toHaveURL(/service=/);
  const moved = [await settled(web), await settled(internet)];
  expect(moved[1].y).toBeLessThan(top.y);
  expect(moved[0].y - moved[1].y).toBeCloseTo(at.y - top.y, 0);
  expect(await layout()).toEqual(before);
});
