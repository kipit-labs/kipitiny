import { describe, expect, it } from "vitest";
import { docsUrl } from "./docs";

describe("docsUrl", () => {
  it("points a release at its minor version's docs", () => {
    expect(docsUrl("0.48.2")).toBe("https://kipit-labs.github.io/kipitiny/docs/0.48");
    expect(docsUrl("10.2.0")).toBe("https://kipit-labs.github.io/kipitiny/docs/10.2");
  });

  it("points anything else at the latest docs", () => {
    for (const v of [undefined, "", "dev", "0.48", "v0.48.2", "0.48.2-rc.1", "0.48.2 "])
      expect(docsUrl(v), String(v)).toBe("https://kipit-labs.github.io/kipitiny/docs");
  });
});
