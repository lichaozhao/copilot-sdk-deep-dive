/**
 * Web search through a third-party MCP server: the official Brave Search MCP
 * server (https://github.com/brave/brave-search-mcp-server), launched over stdio
 * with `npx -y @brave/brave-search-mcp-server --transport stdio`.
 *
 * The Copilot runtime starts and calls the MCP server itself (no
 * external_tool.requested events reach the SDK), prefixes tool names with the
 * server key, and asks the SDK permission handler with kind "mcp".
 */
import type { MCPStdioServerConfig } from "@microsoft/copilot-sdk";

export const BRAVE_MCP_SERVER_NAME = "brave-search";
/** Tool name inside the MCP server. */
export const BRAVE_MCP_TOOL = "brave_web_search";
/** Name the model sees: `<server key>-<tool name>`. */
export const BRAVE_MCP_MODEL_TOOL = `${BRAVE_MCP_SERVER_NAME}-${BRAVE_MCP_TOOL}`;

/**
 * Copies a few host variables so `npx` can resolve Node.js and its cache even if the
 * runtime does not merge the parent environment into the server's `env`
 * (the exact merge behavior is not documented; adding them is harmless).
 */
function inheritedEnv(names: readonly string[]): Record<string, string> {
    const env: Record<string, string> = {};
    for (const name of names) {
        const value = process.env[name];
        if (value !== undefined) env[name] = value;
    }
    return env;
}

export function braveSearchMcpServer(apiKey = process.env.BRAVE_API_KEY): MCPStdioServerConfig {
    if (!apiKey) {
        throw new Error("BRAVE_API_KEY is required for the Brave Search MCP server");
    }
    return {
        type: "stdio",
        command: process.platform === "win32" ? "npx.cmd" : "npx",
        // Pin a major version in production and mirror the package in a private registry.
        args: ["-y", "@brave/brave-search-mcp-server@2", "--transport", "stdio"],
        env: {
            ...inheritedEnv(["PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot"]),
            BRAVE_API_KEY: apiKey,
        },
        // Expose only the read-only web search tool, not local/news/video/summarizer tools.
        tools: [BRAVE_MCP_TOOL],
        timeout: 30_000,
        // Keep the tool in the initial tool list instead of behind tool search.
        deferTools: "never",
    };
}
