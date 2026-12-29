import { describe, expect, it } from "vitest";
import type { Service } from "../../api";
import { sleepBlocker, sleepsAlone, toWake } from "./project-sleep";

const svc = (name: string, s: Partial<Service> = {}) =>
  ({ id: name, name, kind: "app", domain: "", port: 0, publishedPorts: [], hostNetwork: false, runtime: {}, dependsOn: [], stopped: false, ...s }) as unknown as Service;
const routed = (name: string, s: Partial<Service> = {}) => svc(name, { domain: `${name}.example.com`, port: 80, ...s });

describe("sleepsAlone", () => {
  const which = (services: Service[]) => services.filter((s) => sleepsAlone(s, services)).map((s) => s.name);

  it("takes the apps a request wakes", () => {
    expect(which([routed("web"), svc("worker"), svc("db", { kind: "postgres" }), routed("game", { hostNetwork: true }), routed("job", { runtime: { restart: "no" } })])).toEqual(["web"]);
  });

  it("keeps what a service that keeps running depends on", () => {
    const api = routed("api");
    expect(which([api, routed("web", { dependsOn: [{ service: "api" }] })])).toEqual(["api", "web"]);
    expect(which([api, svc("worker", { dependsOn: [{ service: "api" }] })])).toEqual([]);
    expect(which([api, svc("worker", { dependsOn: [{ service: "api" }], stopped: true })])).toEqual(["api"]);
  });
});

describe("sleepBlocker", () => {
  it("lets a project with an app on a domain sleep, whole or app by app", () => {
    const services = [routed("web"), svc("worker"), svc("db", { kind: "postgres" })];
    expect(sleepBlocker(services, "all")).toBeUndefined();
    expect(sleepBlocker(services, "apps")).toBeUndefined();
  });

  it("needs an app on a domain", () => {
    for (const scope of ["all", "apps"] as const) {
      expect(sleepBlocker([svc("worker")], scope)).toBe("no app has a domain");
      expect(sleepBlocker([svc("web", { domain: "web.example.com" })], scope)).toBe("no app has a domain and a port");
    }
  });

  it("names the service whose traffic goes around the domain", () => {
    const game = svc("game", { publishedPorts: [{ hostPort: 25565 }] as Service["publishedPorts"] });
    expect(sleepBlocker([routed("web"), game], "all")).toBe("game has published ports");
    expect(sleepBlocker([routed("web"), svc("vpn", { hostNetwork: true })], "all")).toBe("vpn uses the host network");
    expect(sleepBlocker([routed("web"), game], "apps")).toBeUndefined();
    expect(sleepBlocker([routed("web", { hostNetwork: true })], "apps")).toBe("web uses the host network");
  });

  it("keeps apps up for what runs and needs them", () => {
    const services = [routed("api"), svc("worker", { dependsOn: [{ service: "api" }] as Service["dependsOn"] })];
    expect(sleepBlocker(services, "all")).toBeUndefined();
    expect(sleepBlocker(services, "apps")).toBe("running services need its apps");
  });
});

describe("toWake", () => {
  const which = (sleepScope: "all" | "apps", services: Service[]) => toWake({ sleepScope }, services).map((s) => s.name);
  const asleep = { sleeping: true };

  it("starts one service of a project that sleeps whole, an app on a domain first", () => {
    expect(which("all", [svc("db", { kind: "postgres", ...asleep }), routed("web", asleep), routed("api", asleep)])).toEqual(["web"]);
    expect(which("all", [routed("web"), svc("seed", { runtime: { restart: "no" }, ...asleep }), svc("worker", asleep)])).toEqual(["worker"]);
  });

  it("starts each app asleep alone", () => {
    expect(which("apps", [routed("web", asleep), routed("api"), routed("blog", asleep)])).toEqual(["web", "blog"]);
  });
});
