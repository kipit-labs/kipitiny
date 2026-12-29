import { adminAPI, expect, test } from "./fixtures";

test.beforeEach(({ phone }) => test.skip(!phone, "phone layout"));

test("on a phone a tracked link shows its clicks and its actions", async ({ page, account, baseURL }) => {
  const api = await adminAPI(baseURL);
  const name = `${account.username}-launch`;
  const res = await api.post("/api/analytics/trackers", { data: { kind: "link", name, target: "https://example.com/blog/a-launch-post?utm_source=newsletter" } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const { id } = await res.json();
  try {
    await page.goto("/analytics");
    const main = page.getByRole("main");
    await main.getByText(name, { exact: true }).scrollIntoViewIfNeeded();
    for (const action of ["Stats of", "Edit", "Delete"]) await expect(main.getByRole("button", { name: `${action} ${name}` })).toBeInViewport({ ratio: 1 });
    await expect(main.getByRole("listitem").filter({ hasText: name }).getByText("0 clicks")).toBeInViewport({ ratio: 1 });
  } finally {
    expect((await api.delete(`/api/analytics/trackers/${id}`)).ok()).toBeTruthy();
    await api.dispose();
  }
});

test("on a phone the users page tells who has no 2FA", async ({ page, account }) => {
  await page.goto("/users");
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: account.username }).getByText("No 2FA")).toBeVisible();
});

// Connecting one takes a real account: it's added to the answer.
test("on a phone the title of Password managers fits next to its button", async ({ page, account: _ }) => {
  await page.route("**/api/secret-connections", (route) => route.fulfill({ json: [{ id: "c", kind: "protonpass", providerName: "Proton Pass", name: "", scheme: "pass" }] }));
  await page.goto("/password-managers");
  const main = page.getByRole("main");
  await expect(main.getByText("Default connection")).toBeVisible();
  const title = main.getByRole("navigation", { name: "breadcrumb" }).getByText("Password managers");
  expect(await title.evaluate((e) => e.scrollWidth - e.clientWidth), "the title is cut").toBeLessThanOrEqual(0);
});
