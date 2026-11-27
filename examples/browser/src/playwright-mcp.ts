/**
 * Browser automation through the Playwright MCP server
 * (https://github.com/microsoft/playwright-mcp), launched by the Copilot runtime
 * over stdio: `npx @playwright/mcp@latest [flags]`.
 *
 * The runtime starts one server process per session (docs/features/mcp.md),
 * prefixes tool names with the server key (`playwright-browser_navigate`) and
 * sends permission requests of kind "mcp". The Playwright MCP README states that
 * the server is not a security boundary and that --allowed-origins does not
 * affect redirects, so this module adds an SDK-side navigation guard.
 */
import type { MCPStdioServerConfig, PermissionHandler, SessionHooks } from "@microsoft/copilot-sdk";

export const PLAYWRIGHT_SERVER = "playwright";

/** Tools that do not execute arbitrary code or read local files. */
export const SAFE_PLAYWRIGHT_TOOLS = [
    "browser_navigate",
    "browser_navigate_back",
    "browser_snapshot",
    "browser_click",
    "browser_type",
    "browser_press_key",
    "browser_select_option",
    "browser_hover",
    "browser_wait_for",
    "browser_take_screenshot",
    "browser_handle_dialog",
    "browser_tabs",
    "browser_close",
] as const;
// Deliberately excluded: browser_evaluate and browser_run_code_unsafe (run JS / Playwright code),
// browser_file_upload and browser_drop (read local files), browser_install,
// browser_network_request(s) (may expose tokens and cookies).

export interface PlaywrightMcpOptions {
    /** Origins the browser may request, e.g. ["https://playwright.dev"]. */
    allowedOrigins: readonly string[];
    blockedOrigins?: readonly string[];
    /** Directory for screenshots and other output files. */
    outputDir: string;
    headless?: boolean;
    /** Attach to a remote/cloud Chromium over CDP instead of launching one. */
    cdpEndpoint?: string;
    /** "vision" adds coordinate-based tools; "pdf" and "devtools" add more. */
    caps?: readonly ("vision" | "pdf" | "devtools")[];
    /** Pin a version in production instead of "latest". */
    version?: string;
    tools?: readonly string[];
}

function inheritedEnv(names: readonly string[]): Record<string, string> {
    const env: Record<string, string> = {};
    for (const name of names) {
        const value = process.env[name];
        if (value !== undefined) env[name] = value;
    }
    return env;
}

export function playwrightMcpServer(options: PlaywrightMcpOptions): MCPStdioServerConfig {
    const args = [
        "-y",
        `@playwright/mcp@${options.version ?? "latest"}`,
        // In-memory profile per server process: no cookies survive the session.
        "--isolated",
        "--output-dir",
        options.outputDir,
        "--viewport-size",
        "1280x720",
        "--allowed-origins",
        options.allowedOrigins.join(";"),
    ];
    if (options.headless ?? true) args.push("--headless");
    if (options.blockedOrigins?.length) args.push("--blocked-origins", options.blockedOrigins.join(";"));
    if (options.caps?.length) args.push("--caps", options.caps.join(","));
    return {
        type: "stdio",
        command: process.platform === "win32" ? "npx.cmd" : "npx",
        args,
        env: {
            ...inheritedEnv(["PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "DISPLAY"]),
            // Passed through the environment so a token in the endpoint does not show up in process listings.
            ...(options.cdpEndpoint ? { PLAYWRIGHT_MCP_CDP_ENDPOINT: options.cdpEndpoint } : {}),
        },
        tools: [...(options.tools ?? SAFE_PLAYWRIGHT_TOOLS)],
        timeout: 120_000,
    };
}

/** Model-facing tool name for a Playwright MCP tool. */
export function playwrightToolName(tool: string, server = PLAYWRIGHT_SERVER): string {
    return `${server}-${tool}`;
}

/** onPreToolUse guard: validates navigation targets before the MCP call is made. */
export function playwrightNavigationGuard(
    allowNavigation: (url: URL) => boolean,
    server = PLAYWRIGHT_SERVER
): NonNullable<SessionHooks["onPreToolUse"]> {
    const navigate = playwrightToolName("browser_navigate", server);
    const tabs = playwrightToolName("browser_tabs", server);
    return (input) => {
        if (input.toolName !== navigate && input.toolName !== tabs) return undefined;
        const args = (input.toolArgs ?? {}) as { url?: unknown };
        if (args.url === undefined && input.toolName === tabs) return undefined;
        let target: URL | undefined;
        try {
            target = typeof args.url === "string" ? new URL(args.url) : undefined;
        } catch {
            target = undefined;
        }
        if (!target || !allowNavigation(target)) {
            return {
                permissionDecision: "deny",
                permissionDecisionReason: "Navigation target is not on the application allowlist.",
            };
        }
        return undefined;
    };
}

/** Permission handler fragment: approves only the configured Playwright MCP tools. */
export function playwrightPermissionHandler(
    allowedTools: readonly string[] = SAFE_PLAYWRIGHT_TOOLS,
    fallback?: PermissionHandler,
    server = PLAYWRIGHT_SERVER
): PermissionHandler {
    return (request, invocation) => {
        if ("managedApprovalRequired" in request && request.managedApprovalRequired === true) {
            // Managed policy requires a human decision; this headless example cannot give one.
            return { kind: "user-not-available" };
        }
        if (request.kind === "mcp" && request.serverName === server) {
            return allowedTools.includes(request.toolName)
                ? { kind: "approve-once" }
                : { kind: "reject", feedback: `${request.toolName} is disabled by the application.` };
        }
        return fallback ? fallback(request, invocation) : { kind: "reject", feedback: "Not allowed in this application." };
    };
}
