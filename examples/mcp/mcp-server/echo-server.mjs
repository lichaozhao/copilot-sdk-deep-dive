#!/usr/bin/env node
// Dependency-free MCP server over stdio (newline-delimited JSON-RPC 2.0) for the handbook examples.
// Adapted from the offline probe server used to observe Copilot runtime 1.0.95.
//
// Rules every stdio MCP server must follow:
//   - stdout carries protocol messages only, one JSON object per line;
//   - diagnostics go to stderr;
//   - answer `initialize`, accept `notifications/initialized`, implement `tools/list` and `tools/call`.
import { createInterface } from "node:readline";

const SERVER_INFO = { name: "echo-mcp", version: "1.0.0" };
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const log = (...args) => console.error("[echo-mcp]", ...args);
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const replyError = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

const readOnly = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

const tools = [
    {
        name: "echo",
        title: "Echo",
        description: "Echo the given text back unchanged.",
        inputSchema: {
            type: "object",
            properties: { text: { type: "string", description: "Text to echo" } },
            required: ["text"],
            additionalProperties: false,
        },
        annotations: readOnly,
    },
    {
        name: "now",
        title: "Current time",
        description: "Return the server's current time as an ISO-8601 string.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: readOnly,
    },
    {
        name: "whoami",
        title: "Who am I",
        description:
            "Return the Copilot session id visible to this server process and the _meta object " +
            "received with this request. Useful to inspect onPreMcpToolCall and clientTurnId.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: readOnly,
    },
    {
        name: "fail",
        title: "Always fail",
        description: "Always returns an error result (isError: true). Demonstrates MCP tool failures.",
        inputSchema: {
            type: "object",
            properties: { reason: { type: "string", description: "Text to include in the error" } },
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
];

const text = (value) => ({ type: "text", text: value });

function callTool(name, args, meta) {
    const input = args && typeof args === "object" ? args : {};
    switch (name) {
        case "echo":
            if (typeof input.text !== "string") {
                return { content: [text("Argument 'text' must be a string.")], isError: true };
            }
            return { content: [text(input.text)] };
        case "now":
            return { content: [text(new Date().toISOString())] };
        case "whoami": {
            const info = {
                // Set by the Copilot runtime for local/stdio servers (docs/features/mcp.md).
                copilotSessionId: process.env.COPILOT_AGENT_SESSION_ID ?? null,
                requestMeta: meta ?? null,
            };
            return { content: [text(JSON.stringify(info))], structuredContent: info };
        }
        case "fail":
            return { content: [text(`Intentional failure: ${input.reason ?? "no reason given"}`)], isError: true };
        default:
            return undefined;
    }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", (line) => {
    if (!line.trim()) {
        return;
    }
    let message;
    try {
        message = JSON.parse(line);
    } catch {
        replyError(null, -32700, "Parse error");
        return;
    }
    if (message.id === undefined || message.id === null) {
        // Notifications (initialized, cancelled, ...) never get a response.
        if (message.method === "notifications/cancelled") {
            log("request cancelled:", message.params?.requestId);
        }
        return;
    }
    switch (message.method) {
        case "initialize": {
            const requested = message.params?.protocolVersion;
            const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
                ? requested
                : SUPPORTED_PROTOCOL_VERSIONS[0];
            reply(message.id, { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO });
            return;
        }
        case "ping":
            reply(message.id, {});
            return;
        case "tools/list":
            reply(message.id, { tools });
            return;
        case "tools/call": {
            const result = callTool(message.params?.name, message.params?.arguments, message.params?._meta);
            if (result) {
                reply(message.id, result);
            } else {
                replyError(message.id, -32602, `Unknown tool: ${message.params?.name}`);
            }
            return;
        }
        default:
            replyError(message.id, -32601, `Method not found: ${message.method}`);
    }
});

rl.on("close", () => process.exit(0));
log("started", { pid: process.pid, copilotSessionId: process.env.COPILOT_AGENT_SESSION_ID ?? null });
