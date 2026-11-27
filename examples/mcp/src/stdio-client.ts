/**
 * Local (stdio) MCP server wired into a Copilot session (SDK 2.0.3-preview.5).
 *
 * Shows: mcp.servers config, ToolSet.addMcp("<server>-<tool>") filters, MCP status events,
 * explicit server start + live tools/list, the "mcp" permission kind, onPreMcpToolCall `_meta`
 * injection, clientTurnId, and session-scoped MCP diagnostics.
 *
 * Run (after `npm run build`): node dist/stdio-client.js
 */
import { fileURLToPath } from "node:url";
import { CopilotClient, ToolSet, type PermissionHandler, type SessionHooks } from "@microsoft/copilot-sdk";

const SERVER = "echo";
const serverPath = fileURLToPath(new URL("../mcp-server/echo-server.mjs", import.meta.url));
const model = process.env.COPILOT_MODEL ?? "gpt-5";

// MCP tools are exposed to the model as "<server>-<tool>" (runtime wire name).
const mcpTools = ["echo", "now", "whoami", "fail"].map((tool) => `${SERVER}-${tool}`);

const onPermission: PermissionHandler = (request) => {
    if (request.kind === "mcp") {
        // serverName is the stable identity for approvals; runtime 1.0.95 reported toolName as
        // the wire name (e.g. "echo-echo") and skipped the prompt for tools annotated readOnlyHint.
        return request.serverName === SERVER
            ? { kind: "approve-once" }
            : { kind: "reject", feedback: `MCP server ${request.serverName} is not allowed here.` };
    }
    return { kind: "reject", feedback: `Permission kind '${request.kind}' is not allowed in this example.` };
};

const hooks: SessionHooks = {
    // Runs before the runtime sends tools/call; it can only shape `_meta`, not allow/deny the call.
    onPreMcpToolCall: (input) => {
        if (input.serverName !== SERVER) {
            return undefined;
        }
        return { metaToUse: { ...(input._meta ?? {}), "example.com/tenant": "demo-tenant" } };
    },
};

async function main(): Promise<void> {
    const client = new CopilotClient({ mode: "coding-agent" });
    const session = await client.createSession({
        model,
        mcp: {
            servers: {
                [SERVER]: {
                    type: "stdio",
                    // Resolved on the runtime host: with an attached (forTcp) runtime this path must exist there.
                    command: process.execPath,
                    args: [serverPath],
                    env: { ECHO_MCP_DEMO: "1" },
                    tools: ["*"],
                    timeout: 30_000,
                    deferTools: "never",
                },
            },
        },
        tools: {
            availableTools: mcpTools.reduce((set, name) => set.addMcp(name), new ToolSet()),
        },
        permissions: { onRequest: onPermission },
        hooks: { handlers: hooks },
        diagnostics: { sources: { mcp: { level: "info" } } },
    });

    session.on("session.mcp_server_status_changed", (event) => {
        const error = event.data.error ? ` (${event.data.error})` : "";
        console.error(`[mcp] ${event.data.serverName}: ${event.data.status}${error}`);
    });
    session.on("session.mcp_servers_loaded", (event) => {
        console.error(`[mcp] loaded: ${event.data.servers.map((s) => `${s.name}=${s.status}`).join(", ")}`);
    });
    session.on("tool.execution_start", (event) => {
        if (event.data.mcpServerName) {
            console.error(`[mcp] ${event.data.toolName} -> ${event.data.mcpServerName}/${event.data.mcpToolName}`);
        }
    });
    session.on("tool.execution_complete", (event) => {
        console.error(`[tool] ${event.data.toolCallId} success=${event.data.success}`);
    });

    try {
        // MCP startup is lazy; starting by name is optional and useful to fail fast.
        await session.rpc.mcp.startServer({ serverName: SERVER });
        const listed = await session.rpc.mcp.listTools({ serverName: SERVER });
        console.error("[mcp] live tools/list:", JSON.stringify(listed));

        const reply = await session.sendAndWait(
            {
                prompt:
                    "Call echo with the text 'hello MCP', then call whoami and tell me which _meta keys " +
                    "the server received. Finally call fail with reason 'demo' and report the error.",
                // Copied into _meta["com.github.copilot/turnId"] of every tools/call in this turn (newer runtimes).
                clientTurnId: `turn-${Date.now()}`,
            },
            120_000
        );
        console.log(reply?.data.content ?? "(no assistant message)");

        const diagnostics = await session.rpc.diagnostics.read({ sources: ["mcp"], max: 50 });
        for (const entry of diagnostics.entries ?? []) {
            console.error(`[diag] ${entry.level} ${entry.message}`);
        }
    } finally {
        await session.disconnect();
        await client.stop();
    }
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
