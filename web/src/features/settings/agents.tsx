import { Plug } from "lucide-react";
import type { ReactNode } from "react";
import { ClaudeCodeIcon, CodexIcon, CursorIcon, GeminiCLIIcon, OpencodeIcon, VSCodeIcon } from "@/components/agent-icons";
import { CopyButton } from "@kipit-labs/kipitidy/copy-button";
import { Mono } from "@kipit-labs/kipitidy/mono";
import { agentSteps, type AgentId } from "./agent-steps";

/** An AI agent kipitiny knows how to connect over MCP; "other" is any client. */
export type Agent = { id: AgentId; label: string; icon: ReactNode; description: string };

export const agents: Agent[] = [
  { id: "claude-code", label: "Claude Code", icon: <ClaudeCodeIcon className="text-[#D97757]" />, description: "Anthropic's agent, in the terminal and IDEs." },
  { id: "codex", label: "Codex", icon: <CodexIcon />, description: "OpenAI's agent, in the terminal and IDEs." },
  { id: "cursor", label: "Cursor", icon: <CursorIcon />, description: "The AI code editor." },
  { id: "vscode", label: "VS Code", icon: <VSCodeIcon className="text-[#007ACC]" />, description: "GitHub Copilot's agent." },
  { id: "opencode", label: "opencode", icon: <OpencodeIcon />, description: "The open source terminal agent." },
  { id: "gemini-cli", label: "Gemini CLI", icon: <GeminiCLIIcon />, description: "Google's terminal agent." },
  { id: "other", label: "Other", icon: <Plug />, description: "Any client that speaks MCP over HTTP." },
];

/** The agent a token was made for, if this version knows it. */
export const agentOf = (id?: string) => agents.find((a) => a.id === id);

/** What to do in the agent for it to use token. */
export function AgentSteps({ agent, token }: { agent: Agent; token: string }) {
  return (
    <ol className="space-y-4">
      {agentSteps(agent.id, `${window.location.origin}/mcp`, token).map((s) => (
        <li key={s.title} className="space-y-1.5">
          <p className="text-sm font-medium">{s.title}</p>
          <p className="text-xs text-muted-foreground">
            {s.text}
            {s.file && (
              <>
                {" "}
                <Mono>{s.file}</Mono>
              </>
            )}
          </p>
          <div className="flex items-start gap-1 rounded-lg border bg-muted/40 py-1 pr-1 pl-2.5">
            <pre className="min-w-0 flex-1 py-1 font-mono text-xs break-all whitespace-pre-wrap">{s.copy}</pre>
            <CopyButton value={s.copy} label={`Copy: ${s.title}`} />
          </div>
        </li>
      ))}
    </ol>
  );
}
