import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { newProject, settled } from "./steps";

/** A project whose apps each log enough to scroll, then their name, and its Logs tab. */
async function talking(page: Page, project: string, names: string[]) {
  await newProject(page, project);
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  const ids: Record<string, string> = {};
  for (const name of names) {
    const res = await page.request.post(`/api/projects/${projectId}/services`, { data: { name, kind: "app", image: "busybox:1.37", runtime: { command: ["sh", "-c", `for i in $(seq 60); do echo line $i of a start long enough to wrap once its pane gets narrow, as a real one does; done; echo hello from ${name}; echo ERROR ${name} broke; sleep 3600`] } } });
    expect(res.ok(), await res.text()).toBe(true);
    ids[name] = ((await res.json()) as { id: string }).id;
  }
  await Promise.all(Object.values(ids).map((id) => deploy(page, id)));
  await page.getByRole("main").getByRole("tab", { name: "Logs", exact: true }).click();
  return ids;
}

async function deploy(page: Page, id: string) {
  const res = await page.request.post(`/api/services/${id}/deploy`);
  expect(res.ok(), await res.text()).toBe(true);
  const { id: deployment } = (await res.json()) as { id: string };
  const status = async () => ((await (await page.request.get(`/api/services/${id}/deployments`)).json()) as { id: string; status: string }[]).find((d) => d.id === deployment)?.status;
  await expect.poll(status, { timeout: 90_000 }).toBe("succeeded");
}

test("a project's logs show its services in panes, and go on through a deploy", async ({ page, account }) => {
  const { web } = await talking(page, account.project("logs"), ["web", "api"]);
  const pane = (name: string) => page.getByRole("region", { name, exact: true });
  await expect(pane("web").getByText("hello from web")).toBeVisible();
  await expect(pane("web").getByText("hello from api")).toHaveCount(0);
  await expect(pane("api").getByText("hello from api")).toBeVisible();
  await expect(pane("api").getByTitle("1 error")).toBeVisible();

  // Both in one pane: each line says where it comes from.
  await page.getByRole("button", { name: "Close api" }).click();
  await expect(page.getByRole("button", { name: /^Close / })).toHaveCount(0);
  await pane("web").getByRole("button", { name: "web", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "All services" }).click();
  await page.keyboard.press("Escape");
  const all = pane("All services");
  await expect(all.getByText("hello from api")).toBeVisible();
  await expect(all.getByText("hello from web")).toBeVisible();

  // The new container's lines come without asking.
  await deploy(page, web);
  await expect(all.getByText("hello from web")).toHaveCount(2, { timeout: 15_000 });

  await page.getByLabel("Filter lines").fill("API broke");
  await expect(all.getByText("ERROR api broke")).toBeVisible();
  await expect(all.getByText("hello from web")).toHaveCount(0);
});

test("panes open, move, resize and come back after a reload", async ({ page, account, phone }) => {
  await talking(page, account.project("panes"), ["web", "api", "job"]);
  const pane = (name: string) => page.getByRole("region", { name, exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(pane("job").getByText("hello from job")).toBeVisible();

  await button("Close job").click();
  await expect(pane("job")).toHaveCount(0);
  await pane("web").getByRole("button", { name: "Open another below" }).click();
  await expect(pane("job")).toBeFocused();
  const below = async (a: string, b: string) => {
    const [top, bottom] = [await settled(pane(a)), await settled(pane(b))];
    return bottom.y >= top.y + top.height && Math.abs(bottom.x - top.x) < 2;
  };
  expect(await below("web", "job")).toBe(true);

  await button("Move job").focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => below("job", "web")).toBe(true);
  if (!phone) {
    // By its header, onto the bottom half of the other column.
    await settled(pane("job"));
    const from = (await pane("job").locator("header").boundingBox())!;
    const to = (await pane("api").boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.8, { steps: 3 });
    await page.mouse.up();
    await expect.poll(() => below("api", "job")).toBe(true);

    const line = page.getByRole("separator", { name: "Resize" }).first();
    const before = Number(await line.getAttribute("aria-valuenow"));
    await line.focus();
    await page.keyboard.press("ArrowRight");
    await expect(line).toHaveAttribute("aria-valuenow", String(before + 2));
  }
  // Still on the latest lines, wherever they went.
  for (const name of ["web", "api", "job"]) await expect(pane(name).getByRole("button", { name: "Latest" })).toHaveCount(0);

  const [first, second] = phone ? ["job", "web"] : ["api", "job"];
  await page.reload();
  await expect(pane("job").getByText("hello from job")).toBeVisible();
  expect(await below(first, second)).toBe(true);

  await button("Full screen").click();
  await expect(button("Leave full screen")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button("Full screen")).toBeVisible();
});
