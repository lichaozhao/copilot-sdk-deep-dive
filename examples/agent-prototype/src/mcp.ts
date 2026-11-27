/**
 * MCP servers and tool filters.
 *
 * - Servers come from config `mcp.servers` (same shape as the SDK's MCPStdioServerConfig /
 *   MCPHTTPServerConfig plus a local `enabled` switch). The runtime starts and calls them; MCP
 *   calls never pass through this process (no external_tool.* events), but hooks and permission
 *   requests (kind "mcp") still do.
 * - Secrets are referenced as `${env:NAME}` inside `env` / `headers` and expanded here, so the
 *   JSON config never contains them.
 * - The runtime exposes MCP tools as `<server-key>-<tool-name>`; filters use `mcp:<server>-<tool>`.
 */
import { ToolSet, type MCPServerConfig, type SessionMcpOptions, type SessionToolOptions } from "@microsoft/copilot-sdk";
import type { AgentConfig } from "./config.js";

const PLACEHOLDER = /\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;

export function expandPlaceholders(value: string, env: NodeJS.ProcessEnv): string {
    return value.replace(PLACEHOLDER, (_match, name: string) => {
        const resolved = env[name];
        if (resolved === undefined || resolved === "") throw new Error(`environment variable ${name} is not set`);
        return resolved;
    });
}

function expandRecord(record: Record<string, string> | undefined, env: NodeJS.ProcessEnv): Record<string, string> | undefined {
    if (!record) return undefined;
    return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, expandPlaceholders(value, env)]));
}

export interface McpBuildResult {
    options: SessionMcpOptions;
    /** Server keys actually passed to the runtime. */
    servers: string[];
    /** Servers skipped because they are disabled or a placeholder could not be resolved. */
    skipped: { name: string; reason: string }[];
}

export function buildMcpOptions(config: AgentConfig, env: NodeJS.ProcessEnv = process.env): McpBuildResult {
    const servers: Record<string, MCPServerConfig> = {};
    const skipped: McpBuildResult["skipped"] = [];
    for (const [name, entry] of Object.entries(config.mcp.servers)) {
        if (!entry.enabled) {
            skipped.push({ name, reason: "enabled: false" });
            continue;
        }
        try {
            if ("url" in entry) {
                const { enabled: _enabled, headers, ...remote } = entry;
                servers[name] = { ...remote, headers: expandRecord(headers, env) };
            } else {
                const { enabled: _enabled, env: serverEnv, ...local } = entry;
                servers[name] = { ...local, env: expandRecord(serverEnv, env) };
            }
        } catch (error) {
            skipped.push({ name, reason: (error as Error).message });
        }
    }
    const options: SessionMcpOptions = { servers };
    if (config.mcp.disabledServers.length > 0) options.disabledServers = config.mcp.disabledServers;
    return { options, servers: Object.keys(servers), skipped };
}

/**
 * Converts config filter entries into SDK tool filters. Fully qualified entries go through
 * ToolSet (which validates names); bare names are passed as plain strings.
 */
function toFilter(entries: readonly string[]): ToolSet | string[] {
    if (!entries.every((entry) => entry.includes(":"))) return [...entries];
    const set = new ToolSet();
    for (const entry of entries) {
        const [source, name = "*"] = entry.split(":");
        if (source === "builtin") set.addBuiltIn(name);
        else if (source === "mcp") set.addMcp(name);
        else set.addCustom(name);
    }
    return set;
}

export function buildToolFilters(config: AgentConfig): Pick<SessionToolOptions, "availableTools" | "excludedTools"> {
    const filters: Pick<SessionToolOptions, "availableTools" | "excludedTools"> = {};
    if (config.tools.available) filters.availableTools = toFilter(config.tools.available);
    if (config.tools.excluded.length > 0) filters.excludedTools = toFilter(config.tools.excluded);
    return filters;
}

/** Best-effort classification for /tools output. */
export function classifyTool(name: string, customTools: ReadonlySet<string>, mcpServers: readonly string[]): "custom" | "mcp" | "builtin" {
    if (customTools.has(name)) return "custom";
    if (mcpServers.some((server) => name.startsWith(`${server}-`))) return "mcp";
    return "builtin";
}
