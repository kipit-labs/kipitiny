import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { firstDeploy, newApp, newProject, sidebar } from "./steps";

const SECRET = "s3cret-e2e-value";

/** Adds an entry from the environment tab, typed in its line. */
async function addEntry(page: Page, kind: "Variable" | "Secret", name: string, value: string) {
  const env = page.getByRole("tabpanel", { name: "Environment" });
  await env.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: kind, exact: true }).click();
  await expect(env.getByRole("textbox", { name: "Name of entry" })).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(env.getByRole("textbox", { name: `Value of ${name}` })).toBeFocused();
  await page.keyboard.type(value);
}

test("add a variable and a secret, deploy, and the app gets both", async ({ page, account }) => {
  await newProject(page, account.project("env"));
  await newApp(page, "web", "nginx:1.29-alpine");

  await page.getByRole("tab", { name: "Environment" }).click();
  const env = page.getByRole("tabpanel", { name: "Environment" });
  await addEntry(page, "Variable", "GREETING", "hello from e2e");
  await addEntry(page, "Secret", "API_TOKEN", SECRET);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Environment saved")).toBeVisible();

  // Saved, the secret reads back masked: in what the browser receives, and in both views (the list masks whatever it
  // receives).
  const service = page.waitForResponse((r) => r.request().method() === "GET" && /\/api\/services\/[^/?]+$/.test(r.url()));
  await page.reload();
  expect((await (await service).json()).env).toMatchObject({ API_TOKEN: "********" });
  await expect(env.getByRole("textbox", { name: "Value of GREETING" })).toHaveValue("hello from e2e");
  await expect(env.getByRole("textbox", { name: "Value of API_TOKEN" })).toHaveValue("********");
  await env.getByRole("radio", { name: "Text" }).click();
  await expect(env.getByRole("textbox", { name: "Environment" })).toHaveValue(/^GREETING=hello from e2e$/m);
  await expect(env.getByRole("textbox", { name: "Environment" })).not.toHaveValue(new RegExp(SECRET));

  // The app prints its environment as it starts.
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Advanced" }).click();
  await page.getByRole("tabpanel", { name: "Advanced" }).getByLabel("Command").fill(`sh -c 'env; exec nginx -g "daemon off;"'`);
  await page.getByRole("button", { name: "Save container settings" }).click();
  await expect(page.getByText("Container settings saved")).toBeVisible();
  await firstDeploy(page);

  await page.getByRole("tab", { name: "Logs" }).click();
  const logs = page.getByRole("tabpanel", { name: "Logs" });
  await expect(logs.getByText("GREETING=hello from e2e")).toBeVisible();
  await expect(logs.getByText(`API_TOKEN=${SECRET}`)).toBeVisible();
});

test("show a saved secret, rename it with its value, and find who saw it in the audit log", async ({ page, account }) => {
  const project = account.project("reveal");
  await newProject(page, project);
  const shared = await page.request.put(`/api${new URL(page.url()).pathname}/env`, { data: { env: { HOST: "db.internal" }, secrets: [] } });
  expect(shared.ok(), await shared.text()).toBeTruthy();
  await newApp(page, "web", "nginx:1.29-alpine");
  await page.getByRole("tab", { name: "Environment" }).click();
  const env = page.getByRole("tabpanel", { name: "Environment" });
  const name = (key: string) => env.getByRole("textbox", { name: `Name of ${key}`, exact: true });
  const value = (key: string) => env.getByRole("textbox", { name: `Value of ${key}`, exact: true });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const saved = async () => {
    await save.click();
    await expect(save).toBeHidden();
    await page.reload(); // on a phone, the toast covers the lines
  };
  await addEntry(page, "Variable", "GREETING", "hello");
  await addEntry(page, "Secret", "API_TOKEN", SECRET);
  await saved();

  // The eye shows it, and hides it again.
  await expect(value("API_TOKEN")).toHaveAttribute("type", "password");
  await expect(env.getByRole("button", { name: "Copy API_TOKEN" })).toHaveCount(0);
  await env.getByRole("button", { name: "Show API_TOKEN" }).click();
  await expect(value("API_TOKEN")).toHaveValue(SECRET);
  await expect(value("API_TOKEN")).toHaveAttribute("type", "text");
  await expect(env.getByRole("button", { name: "Copy API_TOKEN" })).toBeVisible();
  await env.getByRole("button", { name: "Hide API_TOKEN" }).click();
  await expect(value("API_TOKEN")).toHaveAttribute("type", "password");
  await expect(save).toBeHidden(); // looking changes nothing

  await env.getByRole("textbox", { name: "Search" }).fill("token");
  await expect(env.getByRole("listitem")).toHaveCount(1);
  await env.getByRole("button", { name: "Clear search" }).click();
  await expect(env.getByRole("listitem")).toHaveCount(2);

  // The text view has its own eye, for all of them; editing around them leaves them alone.
  const text = env.getByRole("textbox", { name: "Environment" });
  await env.getByRole("radio", { name: "Text" }).click();
  await expect(text).toHaveValue("GREETING=hello\n# secrets\nAPI_TOKEN=********");
  await env.getByRole("button", { name: "Show secrets" }).click();
  await expect(text).toHaveValue(`GREETING=hello\n# secrets\nAPI_TOKEN=${SECRET}`);
  await expect(save).toBeHidden();
  await text.fill(`GREETING=hi\n# secrets\nAPI_TOKEN=${SECRET}`);
  await expect(save).toBeVisible();
  await env.getByRole("button", { name: "Hide secrets" }).click();
  await expect(text).toHaveValue("GREETING=hi\n# secrets\nAPI_TOKEN=********");
  await saved();
  await env.getByRole("radio", { name: "Text" }).click();
  await env.getByRole("button", { name: "Show secrets" }).click();
  await expect(text).toHaveValue(`GREETING=hi\n# secrets\nAPI_TOKEN=${SECRET}`);
  await env.getByRole("radio", { name: "List" }).click();
  await expect(value("API_TOKEN")).toHaveAttribute("type", "password");

  // A refused name stops Save.
  await name("API_TOKEN").fill("GREETING");
  await expect(env.getByText("Duplicate name")).toHaveCount(2);
  await save.click();
  await expect(save).toBeVisible();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(save).toBeHidden();

  // Renamed, it takes its value along, never shown.
  await name("API_TOKEN").fill("TOKEN");
  await expect(value("TOKEN")).toHaveValue(SECRET);
  await expect(value("TOKEN")).toHaveAttribute("type", "password");
  await saved();
  await env.getByRole("button", { name: "Show TOKEN" }).click();
  await expect(value("TOKEN")).toHaveValue(SECRET);

  // Emptied, it stays as it was; made readable, it shows.
  await value("TOKEN").fill("other");
  await expect(save).toBeVisible();
  await value("TOKEN").fill("");
  await expect(save).toBeHidden();
  await env.getByRole("switch", { name: "Secret: TOKEN" }).click();
  await expect(value("TOKEN")).toHaveAttribute("type", "text");
  await expect(value("TOKEN")).toHaveValue(SECRET);

  // A reference says where a value comes from, not what it is: readable, in a secret too.
  await addEntry(page, "Secret", "LINK", "");
  const insert = env.getByRole("button", { name: "Insert a reference in LINK" });
  await insert.click();
  await expect(page.getByRole("option", { name: "HOST" })).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(insert).not.toBeFocused(); // it would stay, with its tooltip
  await insert.click();
  await page.keyboard.press("Escape");
  await expect(value("LINK")).toBeFocused();
  await insert.click();
  await expect(page.getByRole("option", { name: "HOST db.internal" })).toBeVisible();
  await page.getByRole("combobox", { name: "Search references" }).fill("nothing like it");
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Search references" }).fill("host");
  await page.keyboard.press("Enter");
  await expect(value("LINK")).toBeFocused();
  await expect(value("LINK")).toHaveValue("{{ project.HOST }}");
  await expect(value("LINK")).toHaveAttribute("type", "text");
  await expect(env.getByRole("button", { name: "Show LINK" })).toHaveCount(0);

  // The text view holds the same, both ways.
  await env.getByRole("radio", { name: "Text" }).click();
  await expect(text).toHaveValue(new RegExp(`^TOKEN=${SECRET}$`, "m"));
  await text.fill("GREETING=bye\n# secrets\nLINK={{ project.HOST }}");
  await env.getByRole("radio", { name: "List" }).click();
  await expect(value("GREETING")).toHaveValue("bye");
  await expect(env.getByRole("listitem")).toHaveCount(2);
  await env.getByRole("button", { name: "Remove LINK" }).click();
  await expect(env.getByRole("listitem")).toHaveCount(1);
  await saved();
  await expect(value("GREETING")).toHaveValue("bye");

  await sidebar(page, "Audit log");
  await page.getByRole("textbox", { name: "Search actions, targets and errors" }).fill(`${project}/web`);
  await expect(page.getByRole("listitem").filter({ hasText: `show secret ${project}/web TOKEN` })).toHaveCount(1);
  await expect(page.getByRole("listitem").filter({ hasText: `show secret ${project}/web API_TOKEN` })).toHaveCount(3);
});
