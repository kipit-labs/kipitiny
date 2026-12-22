import { describe, expect, it } from "vitest";
import type { AppTemplate } from "@/api";
import { EVERYONE, isOnly, linkNotRunning, linkRefusal, linkRequest, oidcOf, sameAccess, providerPath, serviceLabel, settingsAt, settingsErrors, withOnly } from "./link";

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

describe("linkRefusal", () => {
  const svc = { name: "app", kind: "app", domain: "chat.example" } as const;
  const project = { name: "chat" };
  it("lets any app with a domain be linked", () => expect(linkRefusal(svc, project)).toBe(""));
  it.each([
    ["a database", { ...svc, kind: "postgres" as const }, project, /Only apps/],
    ["a provider", { ...svc, provider: true }, project, /Only apps/],
    ["a linked app", { ...svc, signIn: { id: "id", name: "app", projectName: "kipitid" } }, project, /already signs in with kipitid/],
    ["a git project's app", svc, { ...project, gitPath: "compose.yml" }, /follows compose.yml in git/],
    ["an app without a domain", { ...svc, domain: undefined }, project, /needs a domain/],
  ])("refuses %s", (_, s, p, why) => expect(linkRefusal(s, p)).toMatch(why));
});

describe("linkRequest", () => {
  it("fills what the template says", () =>
    expect(linkRequest(oidc, "p", true, { restricted: true, allowedGroups: ["family"] })).toEqual({ restricted: true, allowedGroups: ["family"], providerId: "p", profile: "kipit", callback: "", issuerEnv: "ISS", clientIdEnv: "ID", secretEnv: "SEC", onlyEnv: "LOCAL=false", only: true }));
  it("never asks for the only way in from an app without one", () =>
    expect(linkRequest({ ...oidc, env: { ...oidc.env, only: undefined } }, "p", true, EVERYONE)).toMatchObject({ onlyEnv: "", only: false }));
});

describe("settingsErrors", () => {
  const ok = { ...oidc, profile: "oidc" as const, callback: "/oauth2/callback" };
  it.each([
    ["complete settings", ok, []],
    ["no only way in", { ...ok, env: { ...ok.env, only: "" } }, []],
    ["= signs in the only way in's value", { ...ok, env: { ...ok.env, only: "FLAGS=a=b" } }, []],
    ["no callback", { ...ok, callback: "" }, ["callback"]],
    ["a whole URL as callback", { ...ok, callback: "https://a.example/cb" }, ["callback"]],
    ["a callback with a query", { ...ok, callback: "/cb?x=1" }, ["callback"]],
    ["no secret entry", { ...ok, env: { ...ok.env, clientSecret: "" } }, ["clientSecret"]],
    ["a name with a dash", { ...ok, env: { ...ok.env, issuer: "MY-ISSUER" } }, ["issuer"]],
    ["one entry used twice", { ...ok, env: { ...ok.env, clientId: "ISS" } }, ["issuer", "clientId"]],
    ["an only way in without a value", { ...ok, env: { ...ok.env, only: "LOCAL" } }, ["only"]],
    ["an only way in with an empty value", { ...ok, env: { ...ok.env, only: "LOCAL=" } }, ["only"]],
  ])("checks %s", (_, settings, want) => expect(Object.keys(settingsErrors(settings))).toEqual(want));
});

describe("sameAccess", () => {
  const only = (...allowedGroups: string[]) => ({ restricted: true, allowedGroups });
  it.each([
    ["the same groups in another order", only("a", "b"), only("b", "a"), true],
    ["a group less", only("a", "b"), only("a"), false],
    ["another group", only("a"), only("b"), false],
    ["admins only and everyone", only(), EVERYONE, false],
  ])("compares %s", (_, a, b, same) => expect(sameAccess(a, b)).toBe(same));
});

describe("linkNotRunning", () => {
  const link = { createdAt: "2026-12-06T10:00:00Z" };
  const before = { status: "succeeded", createdAt: "2026-12-06T09:00:00Z" } as const;
  const after = (status: "running" | "succeeded" | "failed" | "skipped", minute: number) => ({ status, createdAt: `2026-12-06T10:0${minute}:00.5Z` });
  it.each([
    ["its redeploy failed", [after("failed", 1), before], true],
    ["its first deploy was skipped", [after("skipped", 1)], true],
    ["its redeploy runs", [after("running", 1), before], false],
    ["its redeploy worked", [after("succeeded", 1), before], false],
    ["a later deploy failed", [after("failed", 2), after("succeeded", 1)], false],
    ["it was linked while stopped", [before], false],
    ["an app stopped after a failed deploy was linked", [{ ...before, status: "failed" as const }], false],
    ["it was never deployed", [], false],
  ])("when %s", (_, deployments, want) => expect(linkNotRunning(link, deployments)).toBe(want));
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

describe("settingsAt", () => {
  const any = { ...oidc, profile: "oidc" as const, callback: "/cb" };
  it.each([
    ["a kipit app at a kipitid", "kipitid" as const, oidc, oidc],
    ["a kipit app elsewhere, as any app with its callback", "oidc" as const, oidc, { ...oidc, profile: "oidc", callback: "/api/auth/oidc/callback" }],
    ["any other app elsewhere", "oidc" as const, any, any],
  ])("links %s", (_, kind, settings, want) => expect(settingsAt({ kind }, settings)).toEqual(want));
});

it("names a service by its project when the service is just app", () => {
  expect(serviceLabel({ name: "app", projectName: "kipitid" })).toBe("kipitid");
  expect(serviceLabel({ name: "id", projectName: "world" })).toBe("world/id");
  expect(serviceLabel({ name: "Authentik", projectName: "" })).toBe("Authentik");
});

it("leads to a provider's service, or to the providers page for one entered by hand", () => {
  expect(providerPath({ id: "s", projectName: "world" })).toBe("/services/s");
  expect(providerPath({ id: "p", projectName: "" })).toBe("/sign-in-providers");
});
