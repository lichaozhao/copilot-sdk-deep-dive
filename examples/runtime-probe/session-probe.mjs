// End-to-end OFFLINE probe of a Copilot runtime's agent loop.
//
// ⚠️ This script deliberately uses the *legacy, protocol-v3* SDK that ships INSIDE the Copilot CLI
// package (copilot-sdk/index.js in the CLI payload), because that is what can talk to the CLI 1.0.95
// runtime available during this research. Its option names (onPermissionRequest, provider, mcpServers,
// hooks at top level, streaming ...) are the OLD v1 shapes. Do NOT copy them into v2 code — for v2 see
// examples/offline-mock-llm and chapter 04 §4.5 (v1 → v2 migration table).
//
// Usage (three terminals or background the first one):
//   MOCK_PORT=18080 node mock-llm.mjs
//   COPILOT_RUNTIME=/path/to/copilot-runtime \
//   COPILOT_BUNDLED_SDK=/path/to/<cli-payload>/copilot-sdk/index.js \
//   node session-probe.mjs
//
// It prints the observed event sequence for: a plain turn, a custom tool call, a built-in bash call,
// a web_fetch to a loopback URL (expected to be blocked), an MCP tool call, and a preToolUse-hook denial.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const runtimePath = process.env.COPILOT_RUNTIME;
const sdkPath = process.env.COPILOT_BUNDLED_SDK;
const baseUrl = process.env.MOCK_BASE_URL ?? "http://127.0.0.1:18080/v1";
if (!runtimePath || !sdkPath) {
    console.error("Set COPILOT_RUNTIME and COPILOT_BUNDLED_SDK (see header comment).");
    process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const { CopilotClient, RuntimeConnection, approveAll, defineTool } = await import(pathToFileURL(sdkPath).href);

const home = mkdtempSync(join(tmpdir(), "copilot-session-probe-"));
const events = [];
const permissions = [];

const client = new CopilotClient({
    connection: RuntimeConnection.forStdio({ path: runtimePath, env: { ...process.env, HOME: home } }),
    useLoggedInUser: false,
    baseDirectory: join(home, ".copilot"),
});
await client.start();

const session = await client.createSession({
    model: "mock-model",
    provider: { type: "openai", baseUrl, apiKey: "not-a-real-key" },
    streaming: true,
    workingDirectory: home,
    mcpServers: { probe: { type: "stdio", command: process.execPath, args: [join(here, "echo-mcp-server.mjs")], tools: ["*"] } },
    onPermissionRequest: (request, invocation) => {
        permissions.push({ kind: request.kind, toolName: request.toolName, command: request.fullCommandText, url: request.url });
        return approveAll(request, invocation);
    },
    hooks: {
        onPreToolUse: async (input) => {
            if (input.toolName === "bash" && String(input.toolArgs?.command ?? "").includes("rm -rf")) {
                return { permissionDecision: "deny", permissionDecisionReason: "blocked by probe hook" };
            }
            return undefined; // fall through to the normal permission flow
        },
    },
    tools: [
        defineTool("add", {
            description: "Add two numbers",
            parameters: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
            handler: async ({ a, b }) => String(a + b),
        }),
    ],
});

session.on((event) => events.push(event.type + (event.data?.toolName ? `(${event.data.toolName})` : "")));

for (const prompt of ["hello", "ADD 2 and 3", "BASH echo", "FETCH the page", "MCP echo"]) {
    const start = events.length;
    try {
        const reply = await session.sendAndWait({ prompt }, 60_000);
        console.log(`\n## ${prompt}\nfinal: ${reply?.data?.content}`);
    } catch (error) {
        console.log(`\n## ${prompt}\nerror: ${error}`);
    }
    console.log(
        events
            .slice(start)
            .filter((t) => !t.startsWith("assistant.message_delta") && !t.startsWith("assistant.streaming_delta") && !t.startsWith("session.background"))
            .join(" → ")
    );
}

try {
    const metadata = await session.rpc.tools.getCurrentMetadata();
    console.log("\ncurrent session tools:", metadata?.tools?.map((t) => t.name).join(", "));
} catch (error) {
    console.log("getCurrentMetadata failed:", String(error));
}
console.log("permission requests seen by the app:", JSON.stringify(permissions));

await session.disconnect();
await client.stop();
