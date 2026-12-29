import { expect, test } from "./fixtures";
import { sidebar } from "./steps";

test("the audit log finds an action older than the entries on screen, and loads more", async ({ page, account }) => {
  // Refused changes are kept too: these need nothing to change.
  const change = async (id: string) => expect((await page.request.delete(`/api/networks/${id}`)).status()).toBe(404);
  const oldest = `${account.username}-oldest`;
  await change(oldest);
  await Promise.all(Array.from({ length: 100 }, (_, i) => change(`${account.username}-n${i}`)));

  await sidebar(page, "Audit log");
  const main = page.getByRole("main");
  const old = main.getByRole("listitem").filter({ hasText: oldest });
  // Typing is debounced: the entries on screen are the old ones until the search is answered.
  const search = async (text: string) => {
    const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get("q") === text);
    await main.getByRole("textbox", { name: "Search actions, targets and errors" }).fill(text);
    await answered;
  };
  await search(`{id} ${account.username.toUpperCase()}`);
  await expect(main.getByText("100+ entries")).toBeVisible();
  await expect(old).toHaveCount(0);
  await main.getByRole("button", { name: "Load more" }).click();
  await expect(old).toHaveCount(1);
  await expect(main.getByText("101 entries")).toBeVisible();
  await expect(main.getByRole("button", { name: "Load more" })).toHaveCount(0);

  await search(oldest);
  await expect(main.getByText("1 entry")).toBeVisible();
  await expect(old).toHaveCount(1);
  await main.getByRole("combobox", { name: "Result" }).click();
  await page.getByRole("option", { name: "Succeeded" }).click();
  await expect(main.getByText("Nothing matches these filters.")).toBeVisible();
  await main.getByRole("combobox", { name: "Result" }).click();
  await page.getByRole("option", { name: "Failed" }).click();
  await main.getByRole("combobox", { name: "Who" }).click();
  await page.getByRole("option", { name: `user:${account.username}`, exact: true }).click();
  await expect(old).toHaveCount(1);
});
