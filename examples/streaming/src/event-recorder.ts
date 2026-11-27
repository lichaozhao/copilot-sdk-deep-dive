/**
 * event-recorder.ts — 会话事件「黑匣子」：JSONL 落盘 + Token 用量聚合 + 工具调用时间线。
 *
 * 用法：把 `recorder.record` 传给 `events.onEvent`（在 session.create RPC 之前注册，
 * 能捕获 session.start 等早期事件），或调用 `recorder.attach(session)`。
 *
 * 设计要点（见 15-observability.md）：
 * - `record` 是同步、永不抛异常的箭头函数：SDK 对监听器只做同步 try/catch，
 *   异步监听器的 rejection 会变成 unhandledRejection。
 * - 默认不落盘高频 ephemeral 增量（message/reasoning/streaming delta、shell 输出），
 *   它们的最终内容已包含在 assistant.message / tool.execution_complete 中。
 * - 写入流积压超过阈值时只丢弃 ephemeral 事件并计数，持久化事件始终写入。
 * - 超长字符串截断（system.message 可达数万字符）；bigint 转成字符串
 *   （getRawEvents() 的结果可能含 bigint，JSON.stringify 会直接抛错）。
 * - 事件中可能含有代码、文件内容、命令输出等敏感数据：生产环境请提供 redact 函数。
 */
import { createWriteStream, type WriteStream } from "node:fs";
import { once } from "node:events";
import type { CopilotSession, SessionEvent } from "@microsoft/copilot-sdk";

const HIGH_VOLUME_EVENT_TYPES = new Set<string>([
    "assistant.message_delta",
    "assistant.reasoning_delta",
    "assistant.streaming_delta",
    "assistant.tool_call_delta",
    "tool.shell_output",
]);

export interface EventRecorderOptions {
    /** JSONL 输出路径（追加写）。 */
    path: string;
    /** 写入每一行的标签，例如租户或请求 ID。 */
    label?: string;
    /** 是否记录高频增量事件，默认 false。 */
    recordDeltas?: boolean;
    /** 字符串截断长度，默认 4000。 */
    maxStringLength?: number;
    /** 写入流积压字节上限，超过后丢弃 ephemeral 事件，默认 8 MiB。 */
    maxPendingBytes?: number;
    /** 自定义脱敏：返回要写入的对象；返回 undefined 表示跳过该事件。 */
    redact?: (event: SessionEvent) => unknown;
}

export interface UsageBucket {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
    /** assistant.usage.data.cost（@experimental：计费倍率，不是货币金额）。 */
    cost: number;
    durationMs: number;
}

export interface ToolCallRecord {
    toolCallId: string;
    toolName: string;
    agentId?: string;
    mcpServerName?: string;
    startedAt: string;
    completedAt?: string;
    durationMs?: number;
    success?: boolean;
    errorCode?: string;
    errorMessage?: string;
    /** 是否经由 SDK 的 external_tool 回调执行（自定义工具）。 */
    external: boolean;
    /** 权限决定（permission.completed.data.result.kind）。 */
    permission?: string;
    progress: string[];
}

export interface RecorderSummary {
    eventsSeen: number;
    eventsWritten: number;
    skippedDeltas: number;
    droppedForBackpressure: number;
    countsByType: Record<string, number>;
    usageByModel: Record<string, UsageBucket>;
    totals: UsageBucket;
    context?: { currentTokens: number; tokenLimit: number; messagesLength: number };
    compactions: { count: number; tokensRemoved: number; summarizerInputTokens: number; summarizerOutputTokens: number };
    /** 来自 session.usage_checkpoint / session.shutdown 的会话级累计值（nano-AIU）。 */
    totalNanoAiu?: number;
    totalPremiumRequests?: number;
    errors: Array<{ at: string; type: string; message: string }>;
    toolCalls: ToolCallRecord[];
}

function emptyBucket(): UsageBucket {
    return {
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        cost: 0,
        durationMs: 0,
    };
}

export class EventRecorder {
    private readonly out: WriteStream;
    private readonly maxStringLength: number;
    private readonly maxPendingBytes: number;
    private eventsSeen = 0;
    private eventsWritten = 0;
    private skippedDeltas = 0;
    private droppedForBackpressure = 0;
    private writeError: Error | undefined;
    private readonly countsByType = new Map<string, number>();
    private readonly usageByModel = new Map<string, UsageBucket>();
    private readonly totals = emptyBucket();
    private readonly toolCalls = new Map<string, ToolCallRecord>();
    private readonly externalToolCallIds = new Set<string>();
    private readonly errors: RecorderSummary["errors"] = [];
    private context: RecorderSummary["context"];
    private readonly compactions = { count: 0, tokensRemoved: 0, summarizerInputTokens: 0, summarizerOutputTokens: 0 };
    private totalNanoAiu: number | undefined;
    private totalPremiumRequests: number | undefined;

    constructor(private readonly options: EventRecorderOptions) {
        this.maxStringLength = options.maxStringLength ?? 4000;
        this.maxPendingBytes = options.maxPendingBytes ?? 8 * 1024 * 1024;
        this.out = createWriteStream(options.path, { flags: "a", encoding: "utf8" });
        this.out.on("error", (error) => {
            this.writeError = error;
        });
    }

    /** 同步、永不抛出；可直接作为 events.onEvent 或 session.on(handler) 使用。 */
    readonly record = (event: SessionEvent): void => {
        try {
            this.eventsSeen++;
            this.countsByType.set(event.type, (this.countsByType.get(event.type) ?? 0) + 1);
            this.aggregate(event);
            this.write(event);
        } catch {
            // 记录器故障绝不能影响会话。
        }
    };

    /** 在已有会话上订阅（会错过 create/resume 期间的事件；优先使用 events.onEvent）。 */
    attach(session: CopilotSession): () => void {
        return session.on(this.record);
    }

    summary(): RecorderSummary {
        return {
            eventsSeen: this.eventsSeen,
            eventsWritten: this.eventsWritten,
            skippedDeltas: this.skippedDeltas,
            droppedForBackpressure: this.droppedForBackpressure,
            countsByType: Object.fromEntries(this.countsByType),
            usageByModel: Object.fromEntries(this.usageByModel),
            totals: { ...this.totals },
            context: this.context,
            compactions: { ...this.compactions },
            totalNanoAiu: this.totalNanoAiu,
            totalPremiumRequests: this.totalPremiumRequests,
            errors: [...this.errors],
            toolCalls: [...this.toolCalls.values()].sort((a, b) =>
                a.startedAt.localeCompare(b.startedAt)
            ),
        };
    }

    /** 人类可读的摘要：用量表 + 工具时间线。 */
    formatSummary(): string {
        const s = this.summary();
        const lines: string[] = [];
        lines.push(
            `events: seen=${s.eventsSeen} written=${s.eventsWritten} ` +
                `skippedDeltas=${s.skippedDeltas} droppedForBackpressure=${s.droppedForBackpressure}`
        );
        for (const [model, u] of Object.entries(s.usageByModel)) {
            lines.push(
                `usage ${model}: calls=${u.calls} in=${u.inputTokens} (cacheRead=${u.cacheReadTokens}, ` +
                    `cacheWrite=${u.cacheWriteTokens}) out=${u.outputTokens} (reasoning=${u.reasoningTokens}) ` +
                    `cost=${u.cost} apiMs=${u.durationMs}`
            );
        }
        if (s.context) {
            const pct = s.context.tokenLimit > 0 ? (100 * s.context.currentTokens) / s.context.tokenLimit : 0;
            lines.push(
                `context: ${s.context.currentTokens}/${s.context.tokenLimit} tokens (${pct.toFixed(1)}%), ` +
                    `${s.context.messagesLength} messages`
            );
        }
        if (s.compactions.count > 0) {
            lines.push(
                `compactions: ${s.compactions.count}, tokensRemoved=${s.compactions.tokensRemoved}, ` +
                    `summarizer in/out=${s.compactions.summarizerInputTokens}/${s.compactions.summarizerOutputTokens}`
            );
        }
        if (s.totalNanoAiu !== undefined) {
            lines.push(`session totalNanoAiu=${s.totalNanoAiu} premiumRequests=${s.totalPremiumRequests ?? "n/a"}`);
        }
        for (const t of s.toolCalls) {
            const status = t.success === undefined ? "running" : t.success ? "ok" : `failed(${t.errorCode ?? "error"})`;
            const who = t.agentId ? ` agent=${t.agentId}` : "";
            const via = t.external ? " [sdk-handler]" : t.mcpServerName ? ` [mcp:${t.mcpServerName}]` : "";
            lines.push(
                `tool ${t.startedAt} ${t.toolName}${via}${who} ${status}` +
                    `${t.durationMs !== undefined ? ` ${t.durationMs}ms` : ""}` +
                    `${t.permission ? ` permission=${t.permission}` : ""}` +
                    `${t.progress.length ? ` progress=${t.progress.length}` : ""}`
            );
        }
        for (const e of s.errors) lines.push(`error ${e.at} ${e.type}: ${e.message}`);
        return lines.join("\n");
    }

    /** 刷新并关闭文件；返回写入期间遇到的错误（如有）。 */
    async close(): Promise<Error | undefined> {
        if (!this.out.writableEnded) {
            this.out.end();
            try {
                await once(this.out, "finish");
            } catch (error) {
                this.writeError ??= error instanceof Error ? error : new Error(String(error));
            }
        }
        return this.writeError;
    }

    private write(event: SessionEvent): void {
        if (this.writeError || this.out.writableEnded) return;
        if (!this.options.recordDeltas && HIGH_VOLUME_EVENT_TYPES.has(event.type)) {
            this.skippedDeltas++;
            return;
        }
        if (event.ephemeral === true && this.out.writableLength > this.maxPendingBytes) {
            this.droppedForBackpressure++;
            return;
        }
        const payload = this.options.redact ? this.options.redact(event) : event;
        if (payload === undefined) return;
        const max = this.maxStringLength;
        const line = JSON.stringify(
            { recordedAt: new Date().toISOString(), label: this.options.label, event: payload },
            (_key, value: unknown) => {
                if (typeof value === "bigint") return value.toString();
                if (typeof value === "string" && value.length > max) {
                    return `${value.slice(0, max)}…[truncated ${value.length - max} chars]`;
                }
                return value;
            }
        );
        this.out.write(line + "\n");
        this.eventsWritten++;
    }

    private aggregate(event: SessionEvent): void {
        switch (event.type) {
            case "assistant.usage": {
                const d = event.data;
                const key = event.agentId ? `${d.model} (sub-agent)` : d.model;
                const bucket = this.usageByModel.get(key) ?? emptyBucket();
                for (const target of [bucket, this.totals]) {
                    target.calls += 1;
                    target.inputTokens += d.inputTokens ?? 0;
                    target.outputTokens += d.outputTokens ?? 0;
                    target.cacheReadTokens += d.cacheReadTokens ?? 0;
                    target.cacheWriteTokens += d.cacheWriteTokens ?? 0;
                    target.reasoningTokens += d.reasoningTokens ?? 0;
                    target.cost += d.cost ?? 0;
                    target.durationMs += d.duration ?? 0;
                }
                this.usageByModel.set(key, bucket);
                break;
            }
            case "session.usage_info":
                this.context = {
                    currentTokens: event.data.currentTokens,
                    tokenLimit: event.data.tokenLimit,
                    messagesLength: event.data.messagesLength,
                };
                break;
            case "session.compaction_complete":
                this.compactions.count++;
                this.compactions.tokensRemoved += event.data.tokensRemoved ?? 0;
                this.compactions.summarizerInputTokens += event.data.compactionTokensUsed?.inputTokens ?? 0;
                this.compactions.summarizerOutputTokens += event.data.compactionTokensUsed?.outputTokens ?? 0;
                break;
            case "session.usage_checkpoint":
                this.totalNanoAiu = event.data.totalNanoAiu;
                this.totalPremiumRequests = event.data.totalPremiumRequests ?? this.totalPremiumRequests;
                break;
            case "session.shutdown":
                this.totalNanoAiu = event.data.totalNanoAiu ?? this.totalNanoAiu;
                this.totalPremiumRequests = event.data.totalPremiumRequests ?? this.totalPremiumRequests;
                break;
            case "tool.execution_start":
                this.toolCalls.set(event.data.toolCallId, {
                    toolCallId: event.data.toolCallId,
                    toolName: event.data.toolName,
                    agentId: event.agentId,
                    mcpServerName: event.data.mcpServerName,
                    startedAt: event.timestamp,
                    external: this.externalToolCallIds.has(event.data.toolCallId),
                    progress: [],
                });
                break;
            case "external_tool.requested": {
                this.externalToolCallIds.add(event.data.toolCallId);
                const call = this.toolCalls.get(event.data.toolCallId);
                if (call) call.external = true;
                break;
            }
            case "permission.completed": {
                const toolCallId = event.data.toolCallId;
                const call = toolCallId ? this.toolCalls.get(toolCallId) : undefined;
                if (call) call.permission = String((event.data.result as { kind?: unknown }).kind ?? "unknown");
                break;
            }
            case "tool.execution_progress":
                this.toolCalls.get(event.data.toolCallId)?.progress.push(event.data.progressMessage);
                break;
            case "tool.execution_complete": {
                const call = this.toolCalls.get(event.data.toolCallId);
                if (call) {
                    call.completedAt = event.timestamp;
                    call.durationMs = Date.parse(event.timestamp) - Date.parse(call.startedAt);
                    call.success = event.data.success;
                    call.errorCode = event.data.error?.code;
                    call.errorMessage = event.data.error?.message;
                }
                break;
            }
            case "session.error":
                this.errors.push({ at: event.timestamp, type: event.data.errorType, message: event.data.message });
                break;
            case "subagent.failed":
                this.errors.push({ at: event.timestamp, type: `subagent:${event.data.agentName}`, message: event.data.error });
                break;
            case "model.call_failure":
                this.errors.push({
                    at: event.timestamp,
                    type: `model_call_failure:${event.data.statusCode ?? "n/a"}`,
                    message: event.data.errorMessage ?? event.data.errorCode ?? "model call failed",
                });
                break;
        }
    }
}
