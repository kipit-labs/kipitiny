import { expect, it } from "vitest";
import { tableKey } from "./table-key";

it("tells tables of different schemas apart", () => {
  expect(tableKey({ schema: "public", name: "users" })).toBe("public.users");
  expect(tableKey({ schema: "auth", name: "users" })).not.toBe(tableKey({ schema: "public", name: "users" }));
});
