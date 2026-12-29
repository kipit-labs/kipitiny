import { readFile } from "node:fs/promises";

import { expect, test } from "./fixtures";
import { firstDeploy, toast } from "./steps";

const compose = `
services:
  s3:
    image: dxflrs/garage:v2.6.0
    command: ["/garage", "server", "--single-node", "--default-bucket"]
    environment:
      GARAGE_RPC_SECRET: ${"5e".repeat(32)}
      GARAGE_DEFAULT_ACCESS_KEY: GK${"e2".repeat(12)}
      GARAGE_DEFAULT_SECRET_KEY: ${"7a".repeat(32)}
      GARAGE_DEFAULT_BUCKET: photos
    configs:
      - source: garage
        target: /etc/garage.toml
configs:
  garage:
    content: |
      metadata_dir = "/tmp/meta"
      data_dir = "/tmp/data"
      db_engine = "sqlite"
      replication_factor = 1
      rpc_bind_addr = "[::]:3901"
      rpc_public_addr = "127.0.0.1:3901"
      [s3_api]
      s3_region = "garage"
      api_bind_addr = "[::]:3900"
`;

test("upload an object to an S3 app, look at it, download it, replace it, delete it", async ({ page, account }) => {
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(path, { data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const project = await post("/api/projects", { name: account.project("s3") });
  await post(`/api/projects/${project.id}/compose`, { compose, env: "", prune: false });
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("main").getByRole("link", { name: /^s3 / }).click();
  await firstDeploy(page);

  await page.getByRole("tab", { name: "Objects" }).click();
  const objects = page.getByRole("tabpanel", { name: "Objects" });
  await objects.getByRole("list", { name: "Buckets" }).getByRole("button", { name: /^photos/ }).click();
  await expect(objects.getByText("Nothing here.")).toBeVisible();

  const upload = async (text: string) => {
    const chooser = page.waitForEvent("filechooser");
    await objects.getByRole("button", { name: "Upload", exact: true }).click();
    await page.getByRole("menuitem", { name: "Files" }).click();
    await (await chooser).setFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  };
  const action = async (name: string, item: string) => {
    await objects.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const holds = async (text: string) => {
    const download = page.waitForEvent("download");
    await action("note.txt", "Download");
    const file = await download;
    expect(file.suggestedFilename()).toBe("note.txt");
    expect(await readFile(await file.path(), "utf8")).toBe(text);
  };

  await upload("first");
  await toast(page, "Object uploaded");
  await holds("first");

  await action("note.txt", "Details");
  const details = page.getByRole("dialog", { name: "note.txt" });
  await expect(details.getByText("5 B (5 bytes)")).toBeVisible();
  await expect(details.getByText("text/plain")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();

  // The same name again: nothing changes until told to replace.
  await upload("second");
  const replace = objects.getByRole("button", { name: "Replace", exact: true });
  await expect(replace).toBeVisible();
  await holds("first");
  // The first upload's toast says the same: gone before the second's, or it would pass for it.
  await expect(page.getByRole("region", { name: /^Notifications/ }).getByRole("listitem").filter({ hasText: "Object uploaded" })).toHaveCount(0);
  await replace.click();
  await toast(page, "Object uploaded");
  await holds("second");

  // An object under a prefix shows as a folder, and the address keeps the place.
  const { pathname } = new URL(page.url());
  const put = await page.request.put(`/api${pathname}/data/buckets/photos/object/content?key=${encodeURIComponent("2026/été & co/a+b.txt")}`, { data: "deep" });
  expect(put.status()).toBe(204);
  await objects.getByRole("button", { name: "Refresh" }).click();
  await objects.getByRole("button", { name: "2026", exact: true }).click();
  await objects.getByRole("button", { name: "été & co", exact: true }).click();
  await expect(objects.getByRole("button", { name: "a+b.txt", exact: true })).toBeVisible();
  await page.reload();
  await expect(objects.getByRole("button", { name: "a+b.txt", exact: true })).toBeVisible();
  await objects.getByRole("navigation", { name: "Prefix" }).getByRole("button", { name: "photos" }).click();

  await objects.getByRole("checkbox", { name: "Select note.txt" }).click();
  await objects.getByRole("button", { name: "Delete", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete note.txt?" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(objects.getByRole("button", { name: "note.txt", exact: true })).toBeVisible();
  await objects.getByRole("button", { name: "Delete", exact: true }).click();
  await confirm.getByRole("button", { name: "Delete" }).click();
  await toast(page, "Deleted note.txt");
  await expect(objects.getByRole("button", { name: "note.txt", exact: true })).toBeHidden();
  await expect(objects.getByRole("button", { name: "2026", exact: true })).toBeVisible();
});
