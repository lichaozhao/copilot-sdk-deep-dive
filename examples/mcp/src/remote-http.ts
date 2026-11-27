/**
 * Remote (Streamable HTTP) MCP server with static headers and a host-managed OAuth handler sketch
 * (SDK 2.0.3-preview.5).
 *
 * Environment variables (never hard-code secrets):
 *   REMOTE_MCP_URL                 e.g. https://mcp.example.com/mcp   (required)
 *   REMOTE_MCP_TOKEN               optional pre-shared bearer token sent as a static header
 *   REMOTE_MCP_OAUTH_ACCESS_TOKEN  stand-in for a token your own OAuth client would obtain
 *   COPILOT_MODEL                  model id (default "gpt-5")
 *
 * Run (after `npm run build`): node dist/remote-http.js
 */
import {
    BuiltInTools,
    CopilotClient,
    ToolSet,
    type PermissionHandler,
    type SessionMcpOptions,
} from "@microsoft/copilot-sdk";

type McpAuthHandler = NonNullable<SessionMcpOptions["onAuthRequest"]>;
type McpAuthRequest = Parameters<McpAuthHandler>[0];

const SERVER = "remote-docs";
const serverUrl = process.env.REMOTE_MCP_URL;
if (!serverUrl) {
    throw new Error("Set REMOTE_MCP_URL to the remote MCP endpoint (https://...)");
}
const expectedOrigin = new URL(serverUrl).origin;
const model = process.env.COPILOT_MODEL ?? "gpt-5";

// Static headers travel with the session configuration to the runtime; keep them out of logs.
const headers: Record<string, string> = { "X-Client-Name": "copilot-sdk-handbook-example" };
if (process.env.REMOTE_MCP_TOKEN) {
    headers.Authorization = `Bearer ${process.env.REMOTE_MCP_TOKEN}`;
}

/**
 * Sketch of the host side of OAuth. Replace with your own client: look up a cached token for
 * (user, request.serverUrl, scope), or run authorization code + PKCE using
 * request.wwwAuthenticateParams?.resourceMetadataUrl / request.resourceMetadata for discovery.
 */
async function acquireAccessToken(request: McpAuthRequest): Promise<{ accessToken: string; expiresIn?: number } | undefined> {
    void request.wwwAuthenticateParams?.scope; // the scope the server asked for, if any
    const token = process.env.REMOTE_MCP_OAUTH_ACCESS_TOKEN;
    return token ? { accessToken: token, expiresIn: 3600 } : undefined;
}

const onAuthRequest: McpAuthHandler = async (request) => {
    console.error(`[oauth] ${request.serverName} requires OAuth (reason=${request.reason})`);
    // Only hand tokens to the server this app configured.
    if (new URL(request.serverUrl).origin !== expectedOrigin) {
        return { kind: "cancelled" };
    }
    // A refresh can be handed back to the runtime when it advertises support.
    if (request.reason === "refresh" && request.runtimeRefreshSupported === true) {
        return { kind: "runtimeRefresh" };
    }
    const token = await acquireAccessToken(request);
    return token
        ? { kind: "token", accessToken: token.accessToken, tokenType: "Bearer", expiresIn: token.expiresIn }
        : { kind: "cancelled" };
};

const onPermission: PermissionHandler = (request) => {
    if (request.kind === "mcp" && request.serverName === SERVER) {
        return request.readOnly
            ? { kind: "approve-once" }
            : { kind: "reject", feedback: "Only read-only tools of the remote server are allowed." };
    }
    return { kind: "reject", feedback: `Permission kind '${request.kind}' is not allowed in this example.` };
};

async function main(): Promise<void> {
    const client = new CopilotClient({ mode: "coding-agent" });
    const session = await client.createSession({
        model,
        mcp: {
            servers: {
                [SERVER]: {
                    type: "http",
                    url: serverUrl!,
                    headers,
                    tools: ["*"],
                    timeout: 60_000,
                    deferTools: "auto",
                },
            },
            onAuthRequest,
            oauthTokenStorage: "in-memory",
        },
        tools: {
            availableTools: new ToolSet().addBuiltIn(BuiltInTools.Isolated).addMcp("*"),
        },
        permissions: { onRequest: onPermission },
    });

    session.on("session.mcp_server_status_changed", (event) => {
        console.error(`[mcp] ${event.data.serverName}: ${event.data.status}${event.data.error ? ` (${event.data.error})` : ""}`);
    });
    // Observation only: the SDK answers these internally through mcp.onAuthRequest.
    session.on("mcp.oauth_required", (event) => {
        console.error(`[oauth] runtime asked the host for credentials for ${event.data.serverName}`);
    });

    try {
        const servers = await session.rpc.mcp.list();
        console.error("[mcp] servers:", JSON.stringify(servers));
        const reply = await session.sendAndWait(
            { prompt: `List the tools of the ${SERVER} MCP server and use one read-only tool to answer: what can you do?` },
            180_000
        );
        console.log(reply?.data.content ?? "(no assistant message)");
    } finally {
        await session.disconnect();
        await client.stop();
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
