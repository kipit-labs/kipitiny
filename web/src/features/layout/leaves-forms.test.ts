import { expect, test } from "vitest";
import { deleted, leavesForms } from "./leaves-forms";

const at = (pathname: string, search = "", state?: unknown) => ({ pathname, search, state });

test("another page or another tab drops the forms, a nested section or a filter keeps them", () => {
  const settings = at("/services/1", "?tab=settings&section=access");
  expect(leavesForms(settings, at("/projects"))).toBe(true);
  expect(leavesForms(settings, at("/services/2", "?tab=settings&section=access"))).toBe(true);
  expect(leavesForms(settings, at("/services/1"))).toBe(true);
  expect(leavesForms(settings, at("/services/1", "?tab=settings"))).toBe(false);
  expect(leavesForms(at("/audit"), at("/audit", "?q=deploy"))).toBe(false);
});

test("nothing to keep once what the forms edit is deleted", () => {
  expect(leavesForms(at("/projects/1", "?tab=settings"), at("/projects", "", deleted.state))).toBe(false);
});
