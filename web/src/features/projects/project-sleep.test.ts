import { describe, expect, it } from "vitest";
import type { Service } from "../../api";
import { sleepsAlone } from "./project-sleep";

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
