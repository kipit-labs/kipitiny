import { expect, test } from "vitest";
import { backupFailed } from "./failed";

test("a backup whose restore test failed counts as failed", () => {
  expect(backupFailed({ status: "failed" })).toBe(true);
  expect(backupFailed({ status: "succeeded", verifyStatus: "failed" })).toBe(true);
  expect(backupFailed({ status: "succeeded", verifyStatus: "succeeded" })).toBe(false);
  // Being tested again: not known yet.
  expect(backupFailed({ status: "succeeded", verifyStatus: "running" })).toBe(false);
  expect(backupFailed({ status: "succeeded" })).toBe(false);
  expect(backupFailed({ status: "running" })).toBe(false);
});
