/**
 * Structured logging:
 *   - JsonlWriter      append-only JSON Lines file writer (never throws into the agent loop)
 *   - UsageTracker     aggregates assistant.usage / tool.* / session.usage_info into a summary
 *   - SessionRecorder  wildcard session-event recorder (pass `recorder.record` as events.onEvent)
 *
 * All records pass through `sanitize`: secret-looking keys are redacted, long strings are
 * truncated, bigint values (lossless-json decodes unsafe integers as bigint) become strings.
 */
import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { dirname, join } from "node:path";
import type { SessionEvent } from "@microsoft/copilot-sdk";

const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passphrase|authorization|cookie|credential)/i;

/** High-volume ephemeral streaming events that are skipped unless logging.includeDeltas is true. */
const DELTA_EVENTS: ReadonlySet<string> = new Set([
    "assistant.message_delta",
    "assistant.reasoning_delta",
    "assistant.streaming_delta",
    "assistant.tool_call_delta",
]);

export function sanitize(value: unknown, maxChars: number, depth = 0): unknown {
    if (value === null || value === undefined) return value;
    if (typeof value === "string") {
        return value.length > maxChars ? `${value.slice(0, maxChars)}…[+${value.length - maxChars} chars]` : value;
    }
    if (typeof value === "bigint") return value.toString();
    if (typeof value !== "object") return value;
    if (depth >= 8) return "[depth limit]";
    if (Array.isArray(value)) {
        const items = value.slice(0, 200).map((item) => sanitize(item, maxChars, depth + 1));
        return value.length > 200 ? [...items, `…[+${value.length - 200} items]`] : items;
    }
    if (value instanceof Date) return value.toISOString();
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
        out[key] = SECRET_KEY.test(key) && inner !== undefined ? "[redacted]" : sanitize(inner, maxChars, depth + 1);
    }
    return out;
}

export class JsonlWriter {
    private stream: WriteStream | undefined;
    private failed = false;
    private closed = false;

    constructor(readonly file: string) {}

    write(record: Record<string, unknown>): void {
        if (this.failed || this.closed) return;
        try {
            if (!this.stream) {
                mkdirSync(dirname(this.file), { recursive: true });
                this.stream = createWriteStream(this.file, { flags: "a" });
                this.stream.on("error", () => {
                    this.failed = true;
                });
            }
            this.stream.write(`${JSON.stringify(record)}\n`);
        } catch {
            // Logging must never break the agent loop.
            this.failed = true;
        }
    }

    close(): Promise<void> {
        this.closed = true;
        const stream = this.stream;
        this.stream = undefined;
        if (!stream) return Promise.resolve();
        return new Promise((resolve) => stream.end(() => resolve()));
    }
}

/** Application-level log (agent.jsonl): startup, shutdown, errors that are not session events. */
export class AppLogger {
    private readonly writer: JsonlWriter;

    constructor(dir: string, private readonly maxStringChars = 4_000) {
        this.writer = new JsonlWriter(join(dir, "agent.jsonl"));
    }

    log(category: string, data: Record<string, unknown> = {}): void {
        this.writer.write({
            ts: new Date().toISOString(),
            kind: "app",
            category,
            data: sanitize(data, this.maxStringChars),
        });
    }

    close(): Promise<void> {
        return this.writer.close();
    }
}

export interface UsageTotals {
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    reasoningTokens: number;
    /** Sum of assistant.usage `cost` (a model billing multiplier, not a currency amount). */
    costMultiplier: number;
    apiDurationMs: number;
}

const emptyTotals = (): UsageTotals => ({
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    costMultiplier: 0,
    apiDurationMs: 0,
});

function compact(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
    return String(n);
}

export class UsageTracker {
    private readonly perModel = new Map<string, UsageTotals>();
    private readonly perTool = new Map<string, { calls: number; failures: number }>();
    private readonly toolNames = new Map<string, string>();
    private context: { currentTokens: number; tokenLimit: number } | undefined;
    private turnStart = { totals: emptyTotals(), tools: 0, failures: 0, at: Date.now() };
    errors = 0;
    turns = 0;
    compactions = 0;

    onEvent(event: SessionEvent): void {
        switch (event.type) {
            case "assistant.usage": {
                const d = event.data;
                const totals = this.perModel.get(d.model) ?? emptyTotals();
                totals.modelCalls += 1;
                totals.inputTokens += d.inputTokens ?? 0;
                totals.outputTokens += d.outputTokens ?? 0;
                totals.cacheReadTokens += d.cacheReadTokens ?? 0;
                totals.reasoningTokens += d.reasoningTokens ?? 0;
                totals.costMultiplier += d.cost ?? 0;
                totals.apiDurationMs += d.duration ?? 0;
                this.perModel.set(d.model, totals);
                break;
            }
            case "tool.execution_start":
                this.toolNames.set(event.data.toolCallId, event.data.toolName);
                break;
            case "tool.execution_complete": {
                const name = this.toolNames.get(event.data.toolCallId) ?? "unknown";
                const entry = this.perTool.get(name) ?? { calls: 0, failures: 0 };
                entry.calls += 1;
                if (!event.data.success) entry.failures += 1;
                this.perTool.set(name, entry);
                break;
            }
            case "session.usage_info":
                this.context = { currentTokens: event.data.currentTokens, tokenLimit: event.data.tokenLimit };
                break;
            case "session.error":
                this.errors += 1;
                break;
            case "assistant.turn_end":
                if (!event.agentId) this.turns += 1;
                break;
            case "session.compaction_complete":
                this.compactions += 1;
                break;
            default:
                break;
        }
    }

    totals(): UsageTotals {
        const sum = emptyTotals();
        for (const t of this.perModel.values()) {
            sum.modelCalls += t.modelCalls;
            sum.inputTokens += t.inputTokens;
            sum.outputTokens += t.outputTokens;
            sum.cacheReadTokens += t.cacheReadTokens;
            sum.reasoningTokens += t.reasoningTokens;
            sum.costMultiplier += t.costMultiplier;
            sum.apiDurationMs += t.apiDurationMs;
        }
        return sum;
    }

    private toolCounts(): { calls: number; failures: number } {
        let calls = 0;
        let failures = 0;
        for (const t of this.perTool.values()) {
            calls += t.calls;
            failures += t.failures;
        }
        return { calls, failures };
    }

    contextUsage(): string | undefined {
        if (!this.context || this.context.tokenLimit <= 0) return undefined;
        const pct = Math.round((this.context.currentTokens / this.context.tokenLimit) * 100);
        return `${compact(this.context.currentTokens)}/${compact(this.context.tokenLimit)} (${pct}%)`;
    }

    markTurnStart(): void {
        const tools = this.toolCounts();
        this.turnStart = { totals: this.totals(), tools: tools.calls, failures: tools.failures, at: Date.now() };
    }

    /** One-line summary of what happened since markTurnStart(). */
    turnSummary(): string {
        const now = this.totals();
        const tools = this.toolCounts();
        const start = this.turnStart;
        const parts = [
            `${now.modelCalls - start.totals.modelCalls} model call(s)`,
            `in ${compact(now.inputTokens - start.totals.inputTokens)} / out ${compact(now.outputTokens - start.totals.outputTokens)} tokens`,
        ];
        const toolCalls = tools.calls - start.tools;
        if (toolCalls > 0) {
            const failed = tools.failures - start.failures;
            parts.push(`${toolCalls} tool call(s)${failed > 0 ? `, ${failed} failed` : ""}`);
        }
        const ctx = this.contextUsage();
        if (ctx) parts.push(`context ${ctx}`);
        parts.push(`${((Date.now() - start.at) / 1000).toFixed(1)}s`);
        return parts.join(" · ");
    }

    report(): string[] {
        const lines: string[] = [];
        const sum = this.totals();
        lines.push(
            `turns ${this.turns} · model calls ${sum.modelCalls} · input ${compact(sum.inputTokens)} · output ${compact(sum.outputTokens)} · cache-read ${compact(sum.cacheReadTokens)} · reasoning ${compact(sum.reasoningTokens)}`
        );
        lines.push(
            `cost multiplier sum ${sum.costMultiplier.toFixed(2)} · API time ${(sum.apiDurationMs / 1000).toFixed(1)}s · errors ${this.errors} · compactions ${this.compactions}`
        );
        const ctx = this.contextUsage();
        if (ctx) lines.push(`context window ${ctx}`);
        for (const [model, t] of this.perModel) {
            lines.push(`  model ${model}: ${t.modelCalls} call(s), in ${compact(t.inputTokens)}, out ${compact(t.outputTokens)}`);
        }
        for (const [tool, t] of [...this.perTool].sort((a, b) => b[1].calls - a[1].calls)) {
            lines.push(`  tool ${tool}: ${t.calls} call(s)${t.failures ? `, ${t.failures} failed` : ""}`);
        }
        return lines;
    }
}

export interface RecorderOptions {
    dir: string;
    includeDeltas: boolean;
    maxStringChars: number;
}

/**
 * One JSONL file per session: `<logging.dir>/<sessionId>.jsonl`.
 * `record` is an arrow property so it can be handed to `events.onEvent` directly; the SDK
 * registers that handler before the session.create/resume RPC, so early events are captured.
 */
export class SessionRecorder {
    readonly usage = new UsageTracker();
    private readonly writer: JsonlWriter;

    constructor(
        readonly sessionId: string,
        private readonly options: RecorderOptions
    ) {
        this.writer = new JsonlWriter(join(options.dir, `${sessionId}.jsonl`));
    }

    readonly record = (event: SessionEvent): void => {
        this.usage.onEvent(event);
        if (!this.options.includeDeltas && DELTA_EVENTS.has(event.type)) return;
        this.writer.write({
            ts: new Date().toISOString(),
            kind: "event",
            sessionId: this.sessionId,
            type: event.type,
            id: event.id,
            parentId: event.parentId,
            agentId: event.agentId,
            ephemeral: event.ephemeral,
            data: sanitize(event.data, this.options.maxStringChars),
        });
    };

    /** Application records (permission decisions, hook audits, tool policy refusals). */
    app(category: string, data: Record<string, unknown>): void {
        this.writer.write({
            ts: new Date().toISOString(),
            kind: "app",
            sessionId: this.sessionId,
            category,
            data: sanitize(data, this.options.maxStringChars),
        });
    }

    close(): Promise<void> {
        return this.writer.close();
    }
}
