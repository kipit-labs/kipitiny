import { expect, test } from "vitest";
import { rank } from "./rank";

test("the name comes before the project, then the middle of a word", () => {
  const byName = rank("ap", "api", ["shop"]);
  const byProject = rank("ap", "web", ["apps"]);
  const inside = rank("ap", "snap", ["shop"]);
  expect(byName).toBeGreaterThan(byProject);
  expect(byProject).toBeGreaterThan(inside);
  expect(inside).toBeGreaterThan(0);
});

test("every word typed must match, in any order and case", () => {
  expect(rank("API lo", "api Logs")).toBe(1);
  expect(rank("shop web", "web", ["shop"])).toBeGreaterThan(0);
  expect(rank("shop db", "web", ["shop"])).toBe(0);
});

test("a domain or an image tag can be typed whole", () => {
  expect(rank("api.acme.example", "api", ["api.acme.example"])).toBeGreaterThan(0);
  expect(rank("nginx:1.27", "web", ["nginx:1.27-alpine"])).toBeGreaterThan(0);
});
