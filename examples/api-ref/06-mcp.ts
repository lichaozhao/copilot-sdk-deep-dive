// 04-api-reference §4.3 MCP 配置（mcp.servers）与 MCP OAuth
import { CopilotClient, approveAll, ToolSet } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });

const session = await client.createSession({
    permissions: { onRequest: approveAll },
    mcp: {
        servers: {
            // 本地 stdio 服务器：模型看到的工具名为 "<server-key>-<tool-name>"，如 files-read_file
            files: {
                type: "stdio",
                command: "npx",
                args: ["-y", "@modelcontextprotocol/server-filesystem", process.cwd()],
                tools: ["*"],
                timeout: 30_000,
            },
            // 远程 HTTP 服务器
            tracker: {
                type: "http",
                url: "https://mcp.example.com/mcp",
                headers: { "X-Tenant": "acme" },
                tools: ["search_issues"],
                deferTools: "auto",
            },
        },
        disabledServers: ["legacy-server"],
        oauthTokenStorage: "in-memory",
        onAuthRequest: async (request) => {
            if (request.reason === "refresh" && request.runtimeRefreshSupported) {
                return { kind: "runtimeRefresh" };
            }
            return { kind: "cancelled" };
        },
    },
    tools: {
        availableTools: new ToolSet().addMcp("files-read_file").addMcp("tracker-search_issues"),
    },
});

const servers = await session.rpc.mcp.list();
console.log(servers);
