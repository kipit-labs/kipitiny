import { describe, expect, it } from "vitest";
import { cable } from "./cable3d";

const internet = { x: 400, y: 0, w: 240, h: 84 };
const app = (x: number, y = 500) => ({ x, y, w: 240, h: 112 });
/** Traefik's column, under the Internet down to its own bottom. */
const crossesTraefik = (path: ReturnType<typeof cable>) => path.getSpacedPoints(400).some((p) => p.x > 440 && p.x < 600 && p.z > 110 && p.z < 230);

describe("cable", () => {
  it("runs from under the globe to the socket on the app's right", () => {
    const path = cable(internet, app(900), true);
    const [start, end] = [path.getPointAt(0), path.getPointAt(1)];
    expect([start.x, start.z]).toEqual([520, 42]);
    expect([end.x, end.z]).toEqual([900 + 240 * 0.8 + 4, 556]);
  });

  it("goes around Traefik to an app under it or on its left", () => {
    for (const x of [0, 300, 400]) expect(crossesTraefik(cable(internet, app(x), true)), `app at ${x}`).toBe(false);
  });

  it("goes straight down when nothing stands under the Internet", () => {
    const xs = cable(internet, app(400), false).getSpacedPoints(100).map((p) => p.x);
    expect(Math.max(...xs)).toBeCloseTo(400 + 240 * 0.92, 0);
  });
});
