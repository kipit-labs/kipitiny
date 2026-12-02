import { describe, expect, it } from "vitest";
import { tagChipClass, tagColors, tagDotClass } from "@kipit-labs/kipitidy/tag-chips";
import { autoTagColor, normalizeTag } from "./tags";

describe("autoTagColor", () => {
  it("derives the server's colors (internal/usecase/projects TestAutoTagColor)", () => {
    expect(autoTagColor("prod")).toBe("green");
    expect(autoTagColor("staging")).toBe("amber");
    expect(autoTagColor("client a")).toBe("rose");
    expect(autoTagColor("été")).toBe("red");
  });

  it("never picks gray, the color of a tag set to none", () => {
    const picked = new Set(Array.from({ length: 500 }, (_, i) => autoTagColor(`tag ${i}`)));
    expect(picked.has("gray")).toBe(false);
    expect(picked.size).toBe(tagColors.length - 1);
  });

  it("gives the empty name a color too", () => {
    expect(tagColors).toContain(autoTagColor(""));
  });
});

describe("normalizeTag", () => {
  it("trims, collapses spaces and lowercases, as the server stores it", () => {
    expect(normalizeTag("  Client \t  A ")).toBe("client a");
    expect(normalizeTag("PROD")).toBe("prod");
    expect(normalizeTag("   ")).toBe("");
  });
});

describe("tag classes", () => {
  it("has chip and dot classes for every palette color", () => {
    for (const c of tagColors) {
      const tw = c === "gray" ? "zinc" : c;
      expect(tagChipClass(c), c).toContain(`text-${tw}-`);
      expect(tagDotClass(c), c).toMatch(new RegExp(`^bg-${tw}-\\d+$`));
    }
  });

  it("falls back to gray for an unknown color", () => {
    expect(tagChipClass("nope")).toBe(tagChipClass("gray"));
    expect(tagDotClass("")).toBe(tagDotClass("gray"));
  });
});
