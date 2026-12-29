import { expect, test } from "vitest";
import { defaultTarget } from "./schedule";

const local = { id: "local", kind: "local" as const };
const s3 = { id: "s3", kind: "s3" as const };

test("a storage off the server is picked first", () => {
  expect(defaultTarget([local, s3])).toBe(s3);
  expect(defaultTarget([local])).toBe(local);
  expect(defaultTarget([])).toBeUndefined();
});
