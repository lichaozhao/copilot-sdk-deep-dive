/**
 * A custom agent that owns a private MCP server (CustomAgentConfig.mcpServers), SDK 2.0.3-preview.5.
 *
 * Two ways to use it:
 *   AGENT_MODE=delegate (default)  the main agent may delegate to "echo-specialist" (infer: true)
 *   AGENT_MODE=selected            the session starts with "echo-specialist" selected (agents.selected)
 *
 * Run (after `npm run build`): node dist/agent-scoped-mcp.js
 */
import { fileURLToPath } from "node:url";
import { CopilotClient, type CustomAgentConfig, type PermissionHandler } from "@microsoft/copilot-sdk";

const serverPath = fileURLToPath(new URL("../mcp-server/echo-server.mjs", import.meta.url));
const model = process.env.COPILOT_MODEL ?? "gpt-5";
const selectAgent = process.env.AGENT_MODE === "selected";

const AGENT_SERVER = "agent-echo";

const echoSpecialist: CustomAgentConfig = {
    name: "echo-specialist",
    displayName: "Echo Specialist",
    description:
        "Answers questions that need the echo, now or whoami tools of its private agent-echo MCP server.",
    prompt:
        "You are a narrowly scoped helper. Use the tools of the agent-echo MCP server to answer, " +
        "and report tool output verbatim.",
    // Only this agent's configuration carries the server; the root session does not configure it.
    mcpServers: {
        [AGENT_SERVER]: {
            type: "stdio",
            command: process.execPath,
            args: [serverPath],
            tools: ["echo", "now", "whoami"],
            timeout: 15_000,
        },
    },
    // tools is left unset (all tools available to the agent). The documented reference format for an
    // agent's own MCP tools inside `tools` is not specified, so restrict with permissions instead.
    infer: true,
};

const onPermission: PermissionHandler = (request) => {
    if (request.kind === "mcp" && request.serverName === AGENT_SERVER) {
        return { kind: "approve-once" };
    }
    return { kind: "reject", feedback: `Permission kind '${request.kind}' is not allowed in this example.` };
};

async function main(): Promise<void> {
    const client = new CopilotClient({ mode: "coding-agent" });
    const session = await client.createSession({
        model,
        agents: {
            definitions: [echoSpecialist],
            ...(selectAgent ? { selected: echoSpecialist.name } : {}),
        },
        permissions: { onRequest: onPermission },
    });

    session.on("subagent.selected", (event) => {
        console.error(`[agent] selected ${event.data.agentName}; tools=${JSON.stringify(event.data.tools)}`);
    });
    session.on("subagent.started", (event) => {
        console.error(`[agent] started ${event.data.agentName} (tool call ${event.data.toolCallId})`);
    });
    session.on("subagent.completed", (event) => {
        console.error(`[agent] completed ${event.data.agentName} tools=${event.data.totalToolCalls ?? "?"}`);
    });
    session.on("tool.execution_start", (event) => {
        if (event.data.mcpServerName) {
            console.error(`[mcp] ${event.data.toolName} -> ${event.data.mcpServerName}/${event.data.mcpToolName}`);
        }
    });

    try {
        const prompt = selectAgent
            ? "Use whoami and tell me the Copilot session id the MCP server sees."
            : "Ask the echo-specialist agent to call whoami and report the Copilot session id the MCP server sees.";
        const reply = await session.sendAndWait({ prompt }, 180_000);
        console.log(reply?.data.content ?? "(no assistant message)");
    } finally {
        await session.disconnect();
        await client.stop();
    }
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
