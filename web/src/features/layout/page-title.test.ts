import { expect, test } from "vitest";
import { pageTitle } from "./page-header";

test("a page's tab is named after it and what it belongs to, not the list it comes from", () => {
  expect(pageTitle([{ label: "Backups" }])).toBe("Backups");
  expect(pageTitle([{ label: "Projects", to: "/projects" }, { label: "Shop" }])).toBe("Shop");
  expect(pageTitle([{ label: "Projects", to: "/projects" }, { label: "Shop", to: "/projects/1" }, { label: "api" }])).toBe("api · Shop");
});

test("no title while a name is loading", () => {
  expect(pageTitle([{ label: "Projects", to: "/projects" }, { label: null }])).toBeUndefined();
});
