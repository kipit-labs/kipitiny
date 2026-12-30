import { expect, test } from "./fixtures";

// The branding is everyone's, so nothing is saved for real: the other tests' pages would change under them.
test("the theme shows while it is edited, and is saved whole", async ({ page, account: _ }) => {
  let saved: unknown;
  await page.route("**/api/branding", async (route) => {
    saved = route.request().postDataJSON();
    await route.fulfill({ json: saved });
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/appearance");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(page.getByRole("button", { name: "kipitiny", exact: true, pressed: true })).toBeVisible();

  // An accent alone is the dark mode's too.
  const accent = page.getByLabel("Accent, Hex", { exact: true });
  await accent.fill("#0f76");
  await accent.fill("#0f766e");
  await expect(save).toHaveCSS("background-color", "rgb(15, 118, 110)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(save).toHaveCSS("background-color", "rgb(15, 118, 110)");
  await page.getByLabel("Accent in dark mode, Hex").fill("#5eead4");
  await expect(save).toHaveCSS("background-color", "rgb(94, 234, 212)");

  await page.getByRole("radio", { name: "Square" }).click();
  await expect(save).toHaveCSS("border-radius", "0px");
  await page.getByLabel("Name", { exact: true }).fill("Acme");
  await save.click();
  await expect(save).toBeHidden();
  expect(saved).toEqual({ name: "Acme", accent: "#0f766e", accentDark: "#5eead4", radius: "none" });

  // A look fills the whole theme, and leaves the name.
  await page.getByRole("button", { name: "Forest" }).click();
  await save.click();
  await expect(save).toBeHidden();
  expect(saved).toEqual({ name: "Acme", accent: "#15803d", accentDark: "#4ade80", tint: "#166534", radius: "large" });
});
