import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Account } from "@/api";
import { useAccess } from "./access";

/** What useAccess returns for that account, rendered once (undefined: still loading). */
function access(account?: Pick<Account, "role" | "features" | "grants">) {
  const client = new QueryClient();
  if (account) client.setQueryData(["account"], account);
  const got: ReturnType<typeof useAccess>[] = [];
  renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Probe see={(a) => got.push(a)} />
    </QueryClientProvider>,
  );
  return got[0];
}

function Probe({ see }: { see: (a: ReturnType<typeof useAccess>) => void }) {
  see(useAccess());
  return null;
}

describe("useAccess", () => {
  it("allows everything while the account loads: the server checks anyway", () => {
    const a = access();
    expect(a.admin).toBe(true);
    expect(a.can("p1", "delete")).toBe(true);
    expect(a.has("servers")).toBe(true);
  });

  it("allows everything to an admin", () => {
    const a = access({ role: "admin", features: [], grants: {} });
    expect(a.admin).toBe(true);
    expect(a.can(undefined, "terminal")).toBe(true);
    expect(a.canAnywhere("env")).toBe(true);
    expect(a.has("storage")).toBe(true);
  });

  it("gives a member their permissions per project, view implied by any", () => {
    const a = access({ role: "member", features: ["networks"], grants: { p1: ["deploy"], p2: [] } });
    expect(a.admin).toBe(false);
    expect(a.can("p1", "deploy")).toBe(true);
    expect(a.can("p1", "view")).toBe(true);
    expect(a.can("p1", "delete")).toBe(false);
    expect(a.can("p2", "view")).toBe(false);
    expect(a.can("p3", "view")).toBe(false);
    expect(a.can(undefined, "view")).toBe(false);
    expect(a.canAnywhere("deploy")).toBe(true);
    expect(a.canAnywhere("env")).toBe(false);
  });

  it("gives a member only their server-level features", () => {
    const a = access({ role: "member", features: ["networks"], grants: {} });
    expect(a.has("networks")).toBe(true);
    expect(a.has("servers")).toBe(false);
  });
});
