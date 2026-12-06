import { describe, expect, it } from "vitest";
import type { AppTemplate } from "@/api";
import { isOnly, linkRequest, oidcOf, serviceLabel, withOnly } from "./link";

const oidc = { service: "app", profile: "kipit" as const, env: { issuer: "ISS", clientId: "ID", clientSecret: "SEC", only: "LOCAL=false" } };
const templates = [
  { id: "world", icon: "kipitchat" },
  { id: "kipitchat", icon: "kipitchat", oidc },
  { id: "bare", oidc },
] as AppTemplate[];

describe("oidcOf", () => {
  it.each([
    ["its icon", { icon: "kipitchat", image: "registry.example/fork:1" }, oidc],
    ["its image, whatever the registry and tag", { icon: "", image: "ghcr.io/kipit-labs/kipitchat:0.2.0" }, oidc],
    ["its image when the icon was changed", { icon: "nginx", image: "ghcr.io/kipit-labs/kipitchat@sha256:ab" }, oidc],
    ["neither", { icon: "nginx", image: "nginx:1" }, undefined],
    ["no icon at all", { image: "" }, undefined],
  ])("finds an app's settings by %s", (_, svc, want) => expect(oidcOf(svc, templates)).toBe(want));
});

describe("linkRequest", () => {
  it("fills what the template says", () =>
    expect(linkRequest(oidc, "p", true)).toEqual({ providerId: "p", profile: "kipit", callback: "", issuerEnv: "ISS", clientIdEnv: "ID", secretEnv: "SEC", onlyEnv: "LOCAL=false", only: true }));
  it("never asks for the only way in from an app without one", () =>
    expect(linkRequest({ ...oidc, env: { ...oidc.env, only: undefined } }, "p", true)).toMatchObject({ onlyEnv: "", only: false }));
});

describe("the only way in", () => {
  it("is on for the exact value only", () => {
    expect(isOnly({ LOCAL: "false" }, "LOCAL=false")).toBe(true);
    expect(isOnly({ LOCAL: "true" }, "LOCAL=false")).toBe(false);
    expect(isOnly({}, "LOCAL=false")).toBe(false);
  });
  it("is an env entry added and removed, the others kept", () => {
    expect(withOnly({ A: "1" }, "LOCAL=false", true)).toEqual({ A: "1", LOCAL: "false" });
    expect(withOnly({ A: "1", LOCAL: "false" }, "LOCAL=false", false)).toEqual({ A: "1" });
  });
  it("keeps = signs in the value", () => expect(withOnly({}, "FLAGS=a=b", true)).toEqual({ FLAGS: "a=b" }));
});

it("names a service by its project when the service is just app", () => {
  expect(serviceLabel({ name: "app", projectName: "kipitid" })).toBe("kipitid");
  expect(serviceLabel({ name: "id", projectName: "world" })).toBe("world/id");
});
