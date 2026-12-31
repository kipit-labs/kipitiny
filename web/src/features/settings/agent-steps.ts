export type AgentId = "claude-code" | "codex" | "cursor" | "vscode" | "opencode" | "gemini-cli" | "other";

export type AgentStep = { title: string; text: string; /** Where copy goes. */ file?: string; copy: string };

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** How to give each agent the MCP server at url with token, for all of its user's projects. */
export function agentSteps(id: AgentId, url: string, token: string): AgentStep[] {
  const headers = { Authorization: `Bearer ${token}` };
  switch (id) {
    case "claude-code":
      return [
        {
          title: "Add the server",
          text: "Run this in a terminal, then check it with /mcp in Claude Code.",
          copy: `claude mcp add --scope user --transport http kipitiny ${url} --header "Authorization: Bearer ${token}"`,
        },
      ];
    case "codex":
      return [
        { title: "Set the token", text: "In your shell's profile, so Codex finds it in every new terminal:", copy: `export KIPITINY_TOKEN="${token}"` },
        {
          title: "Add the server",
          text: "Run this in a new terminal, then check it with /mcp in Codex.",
          copy: `codex mcp add kipitiny --url ${url} --bearer-token-env-var KIPITINY_TOKEN`,
        },
      ];
    case "cursor":
      return [{ title: "Add the server", text: "Merge this into", file: "~/.cursor/mcp.json", copy: json({ mcpServers: { kipitiny: { url, headers } } }) }];
    case "vscode":
      return [
        { title: "Add the server", text: "Merge this into", file: "~/.copilot/mcp-config.json", copy: json({ mcpServers: { kipitiny: { type: "http", url, headers } } }) },
      ];
    case "opencode":
      return [
        {
          title: "Add the server",
          text: "Run this in a terminal, then check it with opencode mcp list.",
          copy: `opencode mcp add kipitiny --global --url ${url} --header "Authorization=Bearer ${token}"`,
        },
      ];
    case "gemini-cli":
      return [
        {
          title: "Add the server",
          text: "Run this in a terminal, then check it with /mcp in Gemini CLI.",
          copy: `gemini mcp add --scope user --transport http kipitiny ${url} --header "Authorization: Bearer ${token}"`,
        },
      ];
    case "other":
      return [
        { title: "Point it at the endpoint", text: "MCP over Streamable HTTP:", copy: url },
        { title: "Send the token", text: "As a header of every request:", copy: `Authorization: Bearer ${token}` },
      ];
  }
}
