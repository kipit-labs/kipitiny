import { describe, expect, it } from "vitest";
import type { Perm } from "@/api";
import { mayChange } from "./edit";

describe("mayChange", () => {
  const kinds = (...perms: Perm[]) => (["net", "db", "signin", "web"] as const).filter((k) => mayChange((id, p) => id === "shop" && perms.includes(p), "shop", k));

  it("asks for what the server does, line by line", () => {
    expect(kinds("view", "deploy")).toEqual([]);
    expect(kinds("settings")).toEqual(["net"]);
    expect(kinds("env")).toEqual(["signin"]);
    expect(kinds("settings", "env")).toEqual(["net", "db", "signin"]);
  });
});
