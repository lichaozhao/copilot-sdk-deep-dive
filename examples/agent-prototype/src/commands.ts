/**
 * Local slash commands of the REPL. These are handled by this process; they are unrelated to
 * `interaction.commands` (SDK-registered commands that a Copilot CLI TUI would display).
 */
import type { CopilotClient } from "@microsoft/copilot-sdk";
import type { AgentConfig } from "./config.js";
import { classifyTool } from "./mcp.js";
import type { PermissionController } from "./permissions.js";
import type { SessionManager } from "./session.js";
import type { TerminalUI } from "./ui.js";

export interface CommandContext {
    client: CopilotClient;
    sessions: SessionManager;
    ui: TerminalUI;
    config: AgentConfig;
    permissions: PermissionController;
    customTools: ReadonlySet<string>;
    mcpServers: readonly string[];
    isTurnActive(): boolean;
    requestQuit(): void;
}

interface CommandSpec {
    name: string;
    aliases?: readonly string[];
    usage?: string;
    help: string;
    /** Allowed while a turn is running. */
    duringTurn?: boolean;
    run(args: string[], ctx: CommandContext): Promise<void> | void;
}

const REASONING_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** RPC results whose generated types are not in the public mirror are read defensively. */
function pick(value: unknown, ...keys: string[]): string | undefined {
    const record = asRecord(value);
    for (const key of keys) {
        const found = record?.[key];
        if (typeof found === "string" || typeof found === "number" || typeof found === "boolean") return String(found);
    }
    return undefined;
}

function compactJson(value: unknown, max = 1_500): string {
    let text: string;
    try {
        text = JSON.stringify(value, (_key, inner: unknown) => (typeof inner === "bigint" ? inner.toString() : inner)) ?? "";
    } catch {
        text = String(value);
    }
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

function requireSession(ctx: CommandContext) {
    const session = ctx.sessions.current;
    if (!session) throw new Error("no active session");
    return session;
}

const commands: CommandSpec[] = [
    {
        name: "help",
        aliases: ["?"],
        help: "show commands",
        duringTurn: true,
        run: (_args, ctx) => {
            for (const spec of commands) {
                const names = [spec.name, ...(spec.aliases ?? [])].map((n) => `/${n}`).join(", ");
                ctx.ui.line(`  ${ctx.ui.c.bold(names)}${spec.usage ? ` ${spec.usage}` : ""}  ${ctx.ui.c.dim(spec.help)}`);
            }
            ctx.ui.note("While a turn runs: type text to steer it, prefix with + to queue it, /abort or Ctrl+C to stop.");
        },
    },
    {
        name: "model",
        usage: "[model-id] [low|medium|high|xhigh|max]",
        help: "show or switch the model (session.setModel); takes effect on the next message",
        run: async (args, ctx) => {
            const session = requireSession(ctx);
            const [model, effort] = args;
            if (!model) {
                const current = await session.rpc.model.getCurrent();
                ctx.ui.info(`current model: ${pick(current, "modelId", "model", "id") ?? ctx.sessions.currentModel ?? "(runtime default)"}`);
                ctx.ui.note(`  getCurrent(): ${compactJson(current, 400)}`);
                return;
            }
            if (effort && !REASONING_EFFORTS.has(effort)) throw new Error(`unknown reasoning effort "${effort}"`);
            await session.setModel(model, effort ? { reasoningEffort: effort } : undefined);
            ctx.ui.success(`model set to ${model}${effort ? ` (reasoning ${effort})` : ""}`);
        },
    },
    {
        name: "models",
        help: "list models (client.listModels)",
        run: async (_args, ctx) => {
            const models = await ctx.client.listModels();
            const current = ctx.sessions.currentModel;
            for (const model of models) {
                const id = pick(model, "id") ?? "?";
                const name = pick(model, "name") ?? "";
                const supports = asRecord(asRecord(asRecord(model)?.capabilities)?.supports);
                const flags = [supports?.reasoningEffort === true ? "reasoning" : "", supports?.vision === true ? "vision" : ""].filter(Boolean);
                const marker = id === current ? ctx.ui.c.green("*") : " ";
                ctx.ui.line(`${marker} ${ctx.ui.c.bold(id)}  ${name}${flags.length ? ctx.ui.c.dim(` [${flags.join(", ")}]`) : ""}`);
            }
            if (models.length === 0) ctx.ui.warn("no models returned (check authentication)");
        },
    },
    {
        name: "tools",
        help: "list the session's current tools (session.rpc.tools.getCurrentMetadata)",
        duringTurn: true,
        run: async (_args, ctx) => {
            const metadata: unknown = await requireSession(ctx).rpc.tools.getCurrentMetadata();
            const tools = asRecord(metadata)?.tools;
            const names = Array.isArray(tools) ? tools.map((tool) => pick(tool, "name") ?? "?") : [];
            const groups: Record<string, string[]> = { builtin: [], mcp: [], custom: [] };
            for (const name of names) groups[classifyTool(name, ctx.customTools, ctx.mcpServers)]?.push(name);
            for (const [group, list] of Object.entries(groups)) {
                ctx.ui.line(`${ctx.ui.c.bold(group.padEnd(8))} ${list.length ? list.sort().join(", ") : ctx.ui.c.dim("(none)")}`);
            }
        },
    },
    {
        name: "abort",
        help: "abort the running turn (session.abort)",
        duringTurn: true,
        run: async (_args, ctx) => {
            if (!ctx.isTurnActive()) {
                ctx.ui.note("no turn is running");
                return;
            }
            ctx.ui.cancelQuestions();
            await requireSession(ctx).abort();
        },
    },
    {
        name: "usage",
        help: "token/tool usage (local event aggregation + session.rpc.usage.getMetrics)",
        duringTurn: true,
        run: async (_args, ctx) => {
            for (const line of ctx.sessions.currentRecorder?.usage.report() ?? []) ctx.ui.line(line);
            try {
                const metrics: unknown = await requireSession(ctx).rpc.usage.getMetrics();
                ctx.ui.note(`runtime metrics (experimental): ${compactJson(metrics)}`);
            } catch (error) {
                ctx.ui.note(`runtime metrics unavailable: ${(error as Error).message}`);
            }
        },
    },
    {
        name: "sessions",
        usage: "[all]",
        help: "list sessions (client.listSessions); 'all' includes sessions of other clients",
        run: async (args, ctx) => {
            const listed = await ctx.sessions.list(args[0] === "all");
            listed.forEach((meta, index) => {
                const marker = meta.current ? ctx.ui.c.green("*") : " ";
                const summary = meta.summary ? ` ${meta.summary.slice(0, 60)}` : "";
                const owner = meta.clientName ? ctx.ui.c.dim(` [${meta.clientName}]`) : "";
                ctx.ui.line(`${marker} #${index + 1} ${meta.sessionId.slice(0, 8)} ${ctx.ui.c.dim(meta.modifiedTime.toLocaleString())}${summary}${owner}`);
            });
            if (listed.length === 0) ctx.ui.note("no sessions yet");
        },
    },
    {
        name: "resume",
        usage: "<#n|session-id>",
        help: "switch to an existing session (client.resumeSession)",
        run: async (args, ctx) => {
            const ref = args[0];
            if (!ref) throw new Error("usage: /resume <#n|session-id>");
            const id = ctx.sessions.resolveId(ref);
            if (!id) throw new Error(`unknown session "${ref}" (run /sessions first)`);
            ctx.permissions.resetRemembered();
            const session = await ctx.sessions.resume(id);
            ctx.ui.success(`resumed session ${session.sessionId}`);
        },
    },
    {
        name: "new",
        help: "start a new session (client.createSession)",
        run: async (_args, ctx) => {
            ctx.permissions.resetRemembered();
            const session = await ctx.sessions.createNew();
            ctx.ui.success(`new session ${session.sessionId}`);
        },
    },
    {
        name: "reasoning",
        usage: "[on|off]",
        help: "toggle display of model reasoning",
        duringTurn: true,
        run: (args, ctx) => {
            ctx.ui.showReasoning = args[0] ? args[0] === "on" : !ctx.ui.showReasoning;
            ctx.ui.note(`reasoning display ${ctx.ui.showReasoning ? "on" : "off"}`);
        },
    },
    {
        name: "permissions",
        usage: "[reset]",
        help: "show or reset 'always for this session' approvals",
        run: async (args, ctx) => {
            if (args[0] === "reset") {
                ctx.permissions.resetRemembered();
                await requireSession(ctx).rpc.permissions.resetSessionApprovals({});
                ctx.ui.success("session approvals cleared (local and runtime)");
                return;
            }
            const rules = ctx.permissions.rememberedRules();
            ctx.ui.line(rules.length ? rules.map((r) => `  ${r}`).join("\n") : "  (no session-wide approvals)");
        },
    },
    {
        name: "quit",
        aliases: ["exit", "q"],
        help: "exit gracefully",
        duringTurn: true,
        run: (_args, ctx) => ctx.requestQuit(),
    },
];

const byName = new Map<string, CommandSpec>();
for (const spec of commands) {
    byName.set(spec.name, spec);
    for (const alias of spec.aliases ?? []) byName.set(alias, spec);
}

export function isCommand(line: string): boolean {
    return /^\/[a-z?]/i.test(line.trim());
}

/** Runs a slash command. Errors are reported in the UI, never thrown into the REPL loop. */
export async function runCommand(line: string, ctx: CommandContext): Promise<void> {
    const [head = "", ...args] = line.trim().slice(1).split(/\s+/);
    const spec = byName.get(head.toLowerCase());
    if (!spec) {
        ctx.ui.warn(`unknown command /${head} — try /help`);
        return;
    }
    if (ctx.isTurnActive() && !spec.duringTurn) {
        ctx.ui.warn(`/${spec.name} is not available while a turn is running (use /abort first)`);
        return;
    }
    try {
        await spec.run(args, ctx);
    } catch (error) {
        ctx.ui.error(`/${spec.name} failed: ${(error as Error).message}`);
    }
}
