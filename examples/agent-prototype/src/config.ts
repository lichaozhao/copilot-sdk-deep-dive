/**
 * Configuration loading for the agent prototype.
 *
 * Order of precedence (later wins):
 *   1. built-in defaults (zod schema below)
 *   2. agent.config.json (or --config / COPILOT_AGENT_CONFIG)
 *   3. environment variables (COPILOT_AGENT_*, BYOK_*, SEARCH_PROVIDER, SEARXNG_URL)
 *   4. command-line flags
 *
 * Secrets never live in the JSON file: it only names the environment variables
 * that hold them (`apiKeyEnv`, `tokenEnv`, `${env:NAME}` placeholders in MCP
 * env/headers). `.env` is loaded with Node's built-in `process.loadEnvFile`.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";

export class ConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ConfigError";
    }
}

/** Shell patterns that are always refused (permission handler + preToolUse hook). Not a sandbox. */
export const DEFAULT_DENY_SHELL: readonly string[] = [
    String.raw`\brm\s+-[a-z]*r[a-z]*\s+(?:--no-preserve-root\s+)?(?:/|~/?|\$HOME/?)(?:\s|\*|$)`,
    String.raw`\bmkfs(?:\.\w+)?\b`,
    String.raw`\bdd\s+[^|;&]*\bof=/dev/`,
    String.raw`:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:`,
    String.raw`\b(?:shutdown|reboot|halt|poweroff)\b`,
    String.raw`\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b`,
    String.raw`\bchmod\s+(?:-R\s+)?777\s+/(?:\s|$)`,
    String.raw`\bgit\s+push\b[^;&|]*\s(?:--force|-f)\b`,
    String.raw`\bsudo\b`,
];

/** Paths (normalized with forward slashes) the agent may never write. */
export const DEFAULT_DENY_WRITE: readonly string[] = [
    String.raw`(?:^|/)\.git/`,
    String.raw`(?:^|/)\.env(?:\.local)?$`,
    String.raw`(?:^|/)\.ssh/`,
    String.raw`(?:^|/)\.aws/`,
    String.raw`^/etc/`,
];

/** Paths the agent may never read (keeps obvious secrets away from the model provider). */
export const DEFAULT_DENY_READ: readonly string[] = [
    String.raw`(?:^|/)\.ssh/id_[^/]*$`,
    String.raw`(?:^|/)\.aws/credentials$`,
    String.raw`(?:^|/)\.env(?:\.local)?$`,
];

const regexSource = z.string().refine(
    (value) => {
        try {
            new RegExp(value, "i");
            return true;
        } catch {
            return false;
        }
    },
    { error: "not a valid regular expression" }
);

/** Tool filter entry: bare name, or builtin:/mcp:/custom: + name or "*". */
const toolFilter = z
    .string()
    .regex(
        /^(?:(?:builtin|mcp|custom):(?:[A-Za-z0-9_-]+|\*)|[A-Za-z0-9_-]+)$/,
        "tool filter must be <name> or builtin:|mcp:|custom: followed by <name> or *"
    );

const mcpCommon = {
    tools: z.array(z.string()).optional(),
    timeout: z.number().int().positive().optional(),
    deferTools: z.enum(["auto", "never"]).optional(),
    /** Local switch, stripped before the config reaches the SDK. */
    enabled: z.boolean().default(true),
};

const mcpRemoteServer = z.object({
    type: z.enum(["http", "sse"]),
    url: z.url(),
    headers: z.record(z.string(), z.string()).optional(),
    ...mcpCommon,
});

const mcpLocalServer = z.object({
    type: z.enum(["local", "stdio"]).optional(),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    workingDirectory: z.string().optional(),
    ...mcpCommon,
});

const byokProvider = z.object({
    /** NamedProviderConfig.name; must not contain "/". */
    name: z.string().regex(/^[^/]+$/, "provider name must not contain '/'").default("byok"),
    type: z.enum(["openai", "azure", "anthropic", "google"]).default("openai"),
    baseUrl: z.url(),
    /** Name of the environment variable holding the API key (optional for local servers such as Ollama). */
    apiKeyEnv: z.string().optional(),
    /** Name of the environment variable holding a bearer token (takes precedence over apiKey). */
    bearerTokenEnv: z.string().optional(),
    wireApi: z.enum(["completions", "responses"]).optional(),
    azureApiVersion: z.string().optional(),
    /** Extra model ids offered by /models (client.listModels via models.onListModels). */
    models: z.array(z.string().min(1)).default([]),
    /** Declare vision support so image tool results (screenshots) are forwarded to the model. */
    vision: z.boolean().optional(),
    contextWindowTokens: z.number().int().positive().default(128_000),
});

export const AgentConfigSchema = z
    .object({
        mode: z.enum(["coding-agent", "empty"]).default("coding-agent"),
        /** Omit to let the runtime choose its default model (GitHub auth). Required for BYOK. */
        model: z.string().min(1).optional(),
        reasoningEffort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
        workingDirectory: z.string().optional(),
        trustWorkingDirectory: z.enum(["session", "user"]).optional(),
        systemPrompt: z.string().optional(),
        memory: z.object({ enabled: z.boolean() }).optional(),
        runtime: z
            .object({
                connection: z.enum(["default", "inprocess", "stdio", "tcp"]).default("default"),
                baseDirectory: z.string().optional(),
                cliPath: z.string().optional(),
                logLevel: z.enum(["none", "error", "warning", "info", "debug", "all"]).optional(),
                sessionIdleTimeoutSeconds: z.number().int().min(0).optional(),
                tcp: z
                    .object({
                        host: z.string().default("127.0.0.1"),
                        port: z.number().int().min(1).max(65535),
                        connectionTokenEnv: z.string().optional(),
                    })
                    .optional(),
            })
            .prefault({}),
        provider: z
            .object({
                kind: z.enum(["github", "byok"]).default("github"),
                github: z
                    .object({
                        /** Name of an env var holding a GitHub token passed explicitly as github.token. */
                        tokenEnv: z.string().optional(),
                        useLoggedInUser: z.boolean().optional(),
                    })
                    .prefault({}),
                byok: byokProvider.optional(),
            })
            .prefault({}),
        tools: z
            .object({
                available: z.array(toolFilter).optional(),
                excluded: z.array(toolFilter).default([]),
            })
            .prefault({}),
        permissions: z
            .object({
                autoApprove: z
                    .object({
                        read: z.enum(["inside-workspace", "always", "never"]).default("inside-workspace"),
                        readOnlyShell: z.boolean().default(false),
                        readOnlyMcp: z.boolean().default(true),
                        customTools: z.array(z.string()).default(["calculator"]),
                        urlHosts: z.array(z.string()).default([]),
                    })
                    .prefault({}),
                denyShellPatterns: z.array(regexSource).default([...DEFAULT_DENY_SHELL]),
                denyWritePatterns: z.array(regexSource).default([...DEFAULT_DENY_WRITE]),
                denyReadPatterns: z.array(regexSource).default([...DEFAULT_DENY_READ]),
                denyUrlPatterns: z.array(regexSource).default([]),
                denyMcpPatterns: z.array(regexSource).default([]),
            })
            .prefault({}),
        hooks: z
            .object({
                denyTools: z.array(z.string()).default([]),
                protectedPaths: z.array(z.string()).default(["~/.ssh", "~/.aws", "~/.config/gh", "/etc"]),
                auditArgsMaxChars: z.number().int().positive().default(300),
            })
            .prefault({}),
        http: z
            .object({
                allowedHosts: z.array(z.string()).default(["api.github.com", "*.wikipedia.org", "httpbin.org"]),
                timeoutMs: z.number().int().positive().default(15_000),
                maxBytes: z.number().int().positive().default(256 * 1024),
                maxRedirects: z.number().int().min(0).max(10).default(3),
                allowPrivateNetwork: z.boolean().default(false),
            })
            .prefault({}),
        search: z
            .object({
                enabled: z.boolean().default(true),
                provider: z.enum(["auto", "tavily", "brave", "searxng", "none"]).default("auto"),
                maxResults: z.number().int().min(1).max(20).default(5),
                timeoutMs: z.number().int().positive().default(15_000),
                searxngUrl: z.url().optional(),
            })
            .prefault({}),
        browser: z
            .object({
                enabled: z.boolean().default(true),
                headless: z.boolean().default(true),
                allowedHosts: z.array(z.string()).default(["*"]),
                allowPrivateNetwork: z.boolean().default(false),
                navigationTimeoutMs: z.number().int().positive().default(20_000),
                maxTextChars: z.number().int().positive().default(12_000),
                screenshotDir: z.string().default(".agent/screenshots"),
            })
            .prefault({}),
        mcp: z
            .object({
                servers: z
                    .record(
                        z.string().regex(/^[A-Za-z0-9_-]+$/, "MCP server keys must match [A-Za-z0-9_-]+"),
                        z.union([mcpRemoteServer, mcpLocalServer])
                    )
                    .default({}),
                disabledServers: z.array(z.string()).default([]),
            })
            .prefault({}),
        logging: z
            .object({
                dir: z.string().default(".agent/logs"),
                includeDeltas: z.boolean().default(false),
                maxStringChars: z.number().int().positive().default(4_000),
            })
            .prefault({}),
        state: z.object({ file: z.string().default(".agent/state.json") }).prefault({}),
        ui: z
            .object({
                showReasoning: z.boolean().default(false),
                showShellOutput: z.boolean().default(false),
                color: z.enum(["auto", "always", "never"]).default("auto"),
            })
            .prefault({}),
        turnTimeoutMs: z.number().int().positive().default(30 * 60_000),
        shutdownTimeoutMs: z.number().int().positive().default(10_000),
    })
    .superRefine((cfg, ctx) => {
        const issue = (path: (string | number)[], message: string) =>
            ctx.addIssue({ code: "custom", path, message });
        if (cfg.provider.kind === "byok") {
            if (!cfg.provider.byok) issue(["provider", "byok"], 'provider.kind "byok" requires provider.byok');
            if (!cfg.model || cfg.model === "auto") {
                issue(["model"], "BYOK sessions need an explicit model id (the runtime cannot pick one)");
            }
        }
        if (cfg.runtime.connection === "tcp") {
            if (!cfg.runtime.tcp) issue(["runtime", "tcp"], 'runtime.connection "tcp" requires runtime.tcp');
            if (cfg.runtime.baseDirectory || cfg.runtime.logLevel || cfg.runtime.sessionIdleTimeoutSeconds) {
                issue(["runtime"], "baseDirectory/logLevel/sessionIdleTimeoutSeconds cannot be set for an attached TCP runtime");
            }
        }
        if (cfg.mode === "empty") {
            if (cfg.runtime.connection !== "tcp" && !cfg.runtime.baseDirectory) {
                issue(["runtime", "baseDirectory"], 'mode "empty" requires runtime.baseDirectory (explicit persistence)');
            }
            if (!cfg.tools.available) {
                issue(["tools", "available"], 'mode "empty" requires tools.available (every session must allowlist tools)');
            }
        }
    });

export type AgentConfig = z.infer<typeof AgentConfigSchema>;
export type ByokConfig = NonNullable<AgentConfig["provider"]["byok"]>;
export type McpServerEntry = AgentConfig["mcp"]["servers"][string];

export interface ConfigOverrides {
    configPath?: string;
    model?: string;
    connection?: AgentConfig["runtime"]["connection"];
    provider?: AgentConfig["provider"]["kind"];
    workingDirectory?: string;
    showReasoning?: boolean;
}

export interface LoadedConfig {
    config: AgentConfig;
    /** Absolute path of the JSON file that was read, if any. */
    source?: string;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setPath(target: JsonObject, path: readonly string[], value: unknown): void {
    let cursor = target;
    for (const key of path.slice(0, -1)) {
        const next = cursor[key];
        if (!isObject(next)) {
            const created: JsonObject = {};
            cursor[key] = created;
            cursor = created;
        } else {
            cursor = next;
        }
    }
    const last = path[path.length - 1];
    if (last !== undefined) cursor[last] = value;
}

function readJsonFile(file: string): JsonObject {
    let text: string;
    try {
        text = readFileSync(file, "utf8");
    } catch (error) {
        throw new ConfigError(`cannot read config file ${file}: ${(error as Error).message}`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new ConfigError(`config file ${file} is not valid JSON: ${(error as Error).message}`);
    }
    if (!isObject(parsed)) throw new ConfigError(`config file ${file} must contain a JSON object`);
    return parsed;
}

/** Applies environment overrides. Only names and non-secret values are copied into the config. */
function applyEnvironment(raw: JsonObject, env: NodeJS.ProcessEnv): void {
    const set = (path: string[], value: string | undefined) => {
        if (value !== undefined && value !== "") setPath(raw, path, value);
    };
    set(["model"], env.COPILOT_AGENT_MODEL);
    set(["provider", "kind"], env.COPILOT_AGENT_PROVIDER);
    set(["runtime", "connection"], env.COPILOT_AGENT_CONNECTION);
    if (env.BYOK_BASE_URL) {
        set(["provider", "byok", "baseUrl"], env.BYOK_BASE_URL);
        set(["provider", "byok", "type"], env.BYOK_PROVIDER_TYPE);
        set(["provider", "byok", "apiKeyEnv"], env.BYOK_API_KEY ? "BYOK_API_KEY" : undefined);
        set(["model"], env.BYOK_MODEL);
    }
    set(["search", "provider"], env.SEARCH_PROVIDER);
    set(["search", "searxngUrl"], env.SEARXNG_URL);
}

function absolutize(path: string, base: string): string {
    return isAbsolute(path) ? path : resolve(base, path);
}

/**
 * Loads .env (if present), the JSON config, environment and CLI overrides, then validates.
 * Relative paths are resolved against the current working directory.
 */
export function loadConfig(overrides: ConfigOverrides = {}, env: NodeJS.ProcessEnv = process.env): LoadedConfig {
    const cwd = process.cwd();
    const dotenv = resolve(cwd, ".env");
    if (existsSync(dotenv)) {
        // Node >= 20.12: populates process.env without overriding existing variables.
        process.loadEnvFile(dotenv);
    }

    const explicit = overrides.configPath ?? env.COPILOT_AGENT_CONFIG;
    let source: string | undefined;
    let raw: JsonObject = {};
    if (explicit) {
        source = absolutize(explicit, cwd);
        if (!existsSync(source)) throw new ConfigError(`config file not found: ${source}`);
        raw = readJsonFile(source);
    } else if (existsSync(resolve(cwd, "agent.config.json"))) {
        source = resolve(cwd, "agent.config.json");
        raw = readJsonFile(source);
    }

    applyEnvironment(raw, env);
    if (overrides.model) setPath(raw, ["model"], overrides.model);
    if (overrides.connection) setPath(raw, ["runtime", "connection"], overrides.connection);
    if (overrides.provider) setPath(raw, ["provider", "kind"], overrides.provider);
    if (overrides.workingDirectory) setPath(raw, ["workingDirectory"], overrides.workingDirectory);
    if (overrides.showReasoning !== undefined) setPath(raw, ["ui", "showReasoning"], overrides.showReasoning);

    const parsed = AgentConfigSchema.safeParse(raw);
    if (!parsed.success) {
        const details = parsed.error.issues
            .map((issue) => `  - ${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`)
            .join("\n");
        throw new ConfigError(`invalid configuration${source ? ` in ${source}` : ""}:\n${details}`);
    }

    const config = parsed.data;
    config.workingDirectory = absolutize(config.workingDirectory ?? cwd, cwd);
    config.logging.dir = absolutize(config.logging.dir, cwd);
    config.state.file = absolutize(config.state.file, cwd);
    config.browser.screenshotDir = absolutize(config.browser.screenshotDir, cwd);
    if (config.runtime.baseDirectory) config.runtime.baseDirectory = absolutize(config.runtime.baseDirectory, cwd);
    return { config, source };
}
