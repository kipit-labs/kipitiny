import { describe, expect, it } from "vitest";
import { agentSteps, type AgentId } from "./agent-steps";

const url = "https://kipitiny.example.com/mcp";
const ids: AgentId[] = ["claude-code", "codex", "cursor", "vscode", "opencode", "gemini-cli", "other"];

describe("agentSteps", () => {
  it.each(ids)("gives %s the endpoint and the token", (id) => {
    const all = agentSteps(id, url, "kpt_x").map((s) => s.copy).join("\n");
    expect(all).toContain(url);
    expect(all).toContain("kpt_x");
  });

  it("gives files valid JSON", () => {
    const server = { url, headers: { Authorization: "Bearer kpt_x" } };
    expect(JSON.parse(agentSteps("cursor", url, "kpt_x")[0].copy)).toEqual({ mcpServers: { kipitiny: server } });
    expect(JSON.parse(agentSteps("vscode", url, "kpt_x")[0].copy)).toEqual({ mcpServers: { kipitiny: { type: "http", ...server } } });
  });
});
