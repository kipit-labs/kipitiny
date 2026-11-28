import { describe, expect, it } from "vitest";
import { CONTAINER, inContainer, join, nameProblem, pathProblem } from "./paths";

describe("join", () => {
  it("puts a name in a folder, the root being the empty folder", () => {
    expect(join("", "data")).toBe("data");
    expect(join("data", "mods")).toBe("data/mods");
    expect(join("data/mods", "a.txt")).toBe("data/mods/a.txt");
  });
});

describe("inContainer", () => {
  it("is true for the container filesystems only", () => {
    expect(inContainer(CONTAINER)).toBe(true);
    expect(inContainer("@0123abcd/etc")).toBe(true);
    expect(inContainer("data")).toBe(false);
    expect(inContainer("")).toBe(false);
  });
});

describe("nameProblem", () => {
  it("accepts a plain name, dots inside included", () => {
    expect(nameProblem("mods")).toBeNull();
    expect(nameProblem(".env")).toBeNull();
    expect(nameProblem("...")).toBeNull();
  });

  it("refuses slashes, . and ..", () => {
    expect(nameProblem("a/b")).toBe("A name can't contain /.");
    expect(nameProblem("a/")).toBe("A name can't contain /.");
    expect(nameProblem("/")).toBe("A name can't contain /.");
    expect(nameProblem(".")).toBe("Pick another name.");
    expect(nameProblem("..")).toBe("Pick another name.");
  });
});

describe("pathProblem", () => {
  it("accepts a volume and a path, a trailing slash included", () => {
    expect(pathProblem("data")).toBeNull();
    expect(pathProblem("data/mods")).toBeNull();
    expect(pathProblem("data/mods/")).toBeNull();
    expect(pathProblem("data/..mods")).toBeNull();
    expect(pathProblem("@container/etc")).toBeNull();
  });

  it("refuses an absolute path", () => {
    expect(pathProblem("/data")).toBe("Start with the volume's name, e.g. data/mods.");
    expect(pathProblem("/")).toBe("Start with the volume's name, e.g. data/mods.");
  });

  it("refuses . and .. segments anywhere", () => {
    for (const p of ["..", ".", "../data", "data/..", "data/../other", "data/./mods", "data/mods/.."])
      expect(pathProblem(p), p).toBe("Use a path without . or ..");
  });
});
