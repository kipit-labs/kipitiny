import { expect, test } from "vitest";
import { momentOf } from "./recovery";

const ranges = [
  { from: new Date("2026-12-20T10:00:00").toISOString(), until: new Date("2026-12-20T12:00:00").toISOString() },
  { from: new Date("2026-12-21T10:00:00").toISOString(), until: new Date("2026-12-22T09:55:00").toISOString() },
];
const at = (day: string, time: string) => momentOf(day, time, ranges, new Date("2026-12-22T10:00:00"));

test("a moment to recover to", () => {
  expect(at("2026-12-20", "11:30")).toEqual(new Date("2026-12-20T11:30:00"));
  expect(at("2026-12-22", "9:05:30")).toEqual(new Date("2026-12-22T09:05:30"));
  // After what is stored, before now.
  expect(at("2026-12-22", "09:58")).toEqual(new Date("2026-12-22T09:58:00"));
  expect(at("2026-12-20", "09:00")).toMatch(/before the first/);
  expect(at("2026-12-20", "15:00")).toMatch(/gap/);
  expect(at("2026-12-22", "10:01")).toMatch(/past/);
  expect(at("2026-12-22", "25:00")).toMatch(/14:05/);
  expect(at("", "11:00")).toMatch(/day/);
});
