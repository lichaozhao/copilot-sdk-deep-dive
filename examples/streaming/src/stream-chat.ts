/**
 * stream-chat.ts — 交互式流式 REPL（Microsoft Copilot SDK v2，Node.js/TypeScript）。
 *
 * 演示：
 * - events.streaming + events.onEvent（在 session.create 之前注册，捕获 session.start 等早期事件）
 * - 用 SessionEventStream（for await）渲染 delta / 工具 / 子代理 / 错误事件
 * - Ctrl+C：忙碌时调用 session.abort() 中止当前轮；空闲时连按两次退出
 * - 忙碌时输入：默认 enqueue（排队），/steer 前缀为 immediate（插话转向）
 * - 自定义工具：invocation.reportProgress → tool.execution_progress；invocation.signal → 可取消
 * - --resume <id> / --resume-last：恢复会话时必须重新提供全部 handler（它们只存在于本进程）
 *
 * 运行：npx tsx src/stream-chat.ts [--model gpt-5] [--resume <sessionId> | --resume-last]
 * 环境变量：
 *   COPILOT_LOG_LEVEL=debug      透传给 observability.logLevel
 *   STREAM_CHAT_ALLOW_ALL=1      放开 shell/write/mcp 等权限（默认拒绝，仅允许读与自定义工具）
 *   STREAM_CHAT_EVENTS=path      JSONL 事件记录路径（默认 ./stream-chat-events.jsonl）
 */
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import {
    CopilotClient,
    defineTool,
    type CopilotSession,
    type PermissionHandler,
    type SessionEvent,
    type SessionOptionsBase,
} from "@microsoft/copilot-sdk";
import { z } from "zod";
import { SessionEventStream } from "./event-iterator.js";
import { EventRecorder } from "./event-recorder.js";

type LogLevel = "none" | "error" | "warning" | "info" | "debug" | "all";
const LOG_LEVELS: readonly LogLevel[] = ["none", "error", "warning", "info", "debug", "all"];

const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";
const RESET = "\x1b[0m";

function parseArgs(argv: string[]) {
    const args = { model: undefined as string | undefined, resume: undefined as string | undefined, resumeLast: false };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--model") args.model = argv[++i];
        else if (argv[i] === "--resume") args.resume = argv[++i];
        else if (argv[i] === "--resume-last") args.resumeLast = true;
    }
    return args;
}

function short(value: unknown, max = 120): string {
    const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 演示用权限策略：只读与自定义工具放行，其余默认拒绝（并告诉模型原因）。 */
const permissionPolicy: PermissionHandler = (request) => {
    if ("managedApprovalRequired" in request && request.managedApprovalRequired === true) {
        return { kind: "reject", feedback: "Managed approval is required; this demo cannot collect it." };
    }
    if (process.env.STREAM_CHAT_ALLOW_ALL === "1") return { kind: "approve-once" };
    switch (request.kind) {
        case "read":
        case "url":
        case "custom-tool":
            return { kind: "approve-once" };
        default:
            return {
                kind: "reject",
                feedback: `Permission kind "${request.kind}" is disabled in this demo (set STREAM_CHAT_ALLOW_ALL=1).`,
            };
    }
};

const getTime = defineTool("get_time", {
    description: "Return the current date and time of the host, optionally for an IANA time zone.",
    parameters: z.object({ timeZone: z.string().optional() }),
    skipPermission: true,
    idempotent: true,
    handler: ({ timeZone }) =>
        new Date().toLocaleString("en-US", { timeZone: timeZone ?? "UTC", timeZoneName: "short" }),
});

const slowCount = defineTool("slow_count", {
    description:
        "Count from 1 to `to`, waiting `delayMs` between numbers. Reports progress. Use it to test streaming and cancellation.",
    parameters: z.object({
        to: z.number().int().min(1).max(30),
        delayMs: z.number().int().min(50).max(5000).optional(),
    }),
    handler: async ({ to, delayMs }, invocation) => {
        const step = delayMs ?? 500;
        for (let i = 1; i <= to; i++) {
            if (invocation.signal?.aborted) {
                // 返回结构化失败结果，模型能看到原因（抛异常时模型只会看到通用失败文本）。
                return { textResultForLlm: `Cancelled at ${i - 1}/${to}.`, resultType: "failure" as const };
            }
            await invocation.reportProgress?.(`counted ${i}/${to}`);
            try {
                await delay(step, undefined, { signal: invocation.signal });
            } catch {
                return { textResultForLlm: `Cancelled at ${i}/${to}.`, resultType: "failure" as const };
            }
        }
        return `Counted to ${to}.`;
    },
});

async function main(): Promise<void> {
    const args = parseArgs(process.argv.slice(2));
    const envLevel = process.env.COPILOT_LOG_LEVEL as LogLevel | undefined;
    const logLevel = envLevel && LOG_LEVELS.includes(envLevel) ? envLevel : undefined;

    const recorder = new EventRecorder({
        path: process.env.STREAM_CHAT_EVENTS ?? "./stream-chat-events.jsonl",
        label: "stream-chat",
    });

    // 默认连接：进程内 runtime（RuntimeConnection.forDefault()）。
    const client = new CopilotClient({
        mode: "coding-agent",
        observability: logLevel ? { logLevel } : undefined,
    });

    // create 与 resume 共用同一份配置：handler、工具、事件选项都只活在本进程里，
    // 恢复会话（无论 warm 还是 cold）时都必须重新提供。
    const sessionOptions: SessionOptionsBase = {
        model: args.model,
        permissions: { onRequest: permissionPolicy },
        tools: { definitions: [getTime, slowCount] },
        events: {
            streaming: true,
            includeSubAgentStreamingEvents: false,
            onEvent: recorder.record,
        },
    };

    let session: CopilotSession;
    const resumeId = args.resume ?? (args.resumeLast ? await client.getLastSessionId() : undefined);
    if (resumeId) {
        session = await client.resumeSession(resumeId, sessionOptions);
        console.log(`${DIM}resumed session ${session.sessionId}${RESET}`);
        if (session.transcriptRecovery) {
            console.log(`${YELLOW}transcript was repaired: ${short(session.transcriptRecovery)}${RESET}`);
        }
    } else {
        session = await client.createSession(sessionOptions);
        console.log(`${DIM}created session ${session.sessionId} (resume later with --resume ${session.sessionId})${RESET}`);
    }

    let busy = false;
    let lastSigint = 0;
    const idleWaiters: Array<() => void> = [];
    const waitForIdle = () => new Promise<void>((resolve) => idleWaiters.push(resolve));
    let streamedMessageIds = new Set<string>();
    const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
    let inputClosed = false;
    rl.once("close", () => {
        inputClosed = true;
    });
    const prompt = () => {
        if (!inputClosed) rl.prompt();
    };

    const render = async (stream: SessionEventStream) => {
        for await (const event of stream) renderEvent(event);
    };

    const renderEvent = (event: SessionEvent): void => {
        const sub = event.agentId ? `${DIM}[${event.agentId.slice(0, 8)}]${RESET} ` : "";
        switch (event.type) {
            case "assistant.reasoning_delta":
                if (!event.agentId) process.stderr.write(`${DIM}${event.data.deltaContent}${RESET}`);
                break;
            case "assistant.message_delta":
                if (!event.agentId) {
                    streamedMessageIds.add(event.data.messageId);
                    process.stdout.write(event.data.deltaContent);
                }
                break;
            case "assistant.message":
                // 未开启流式或该消息没有 delta 时，直接输出完整内容。
                if (!event.agentId && event.data.content && !streamedMessageIds.has(event.data.messageId)) {
                    process.stdout.write(event.data.content);
                }
                if (!event.agentId && event.data.content) process.stdout.write("\n");
                break;
            case "tool.execution_start":
                console.log(`\n${sub}${CYAN}⚙ ${event.data.toolName}${RESET} ${DIM}${short(event.data.arguments)}${RESET}`);
                break;
            case "tool.execution_progress":
                console.log(`${sub}${DIM}  … ${event.data.progressMessage}${RESET}`);
                break;
            case "tool.shell_output":
                process.stdout.write(`${DIM}${event.data.text}${RESET}`);
                break;
            case "tool.execution_complete":
                console.log(
                    event.data.success
                        ? `${sub}${DIM}  ✓ ${event.data.toolCallId}${RESET}`
                        : `${sub}${RED}  ✗ ${event.data.error?.code ?? "error"}: ${event.data.error?.message ?? ""}${RESET}`
                );
                break;
            case "subagent.started":
                console.log(`${CYAN}↳ sub-agent ${event.data.agentDisplayName} started${RESET}`);
                break;
            case "subagent.completed":
                console.log(`${CYAN}↳ sub-agent ${event.data.agentDisplayName} done (${event.data.totalToolCalls ?? 0} tool calls)${RESET}`);
                break;
            case "subagent.failed":
                console.log(`${RED}↳ sub-agent ${event.data.agentDisplayName} failed: ${event.data.error}${RESET}`);
                break;
            case "session.compaction_start":
                console.log(`${DIM}[compacting context…]${RESET}`);
                break;
            case "session.compaction_complete":
                console.log(`${DIM}[compaction ${event.data.success ? "done" : "failed"}: ${event.data.preCompactionTokens ?? "?"} → ${event.data.postCompactionTokens ?? "?"} tokens]${RESET}`);
                break;
            case "session.warning":
                console.log(`${YELLOW}warning (${event.data.warningType}): ${event.data.message}${RESET}`);
                break;
            case "session.error":
                console.log(`${RED}error (${event.data.errorType}${event.data.statusCode ? ` ${event.data.statusCode}` : ""}): ${event.data.message}${RESET}`);
                break;
            case "abort":
                console.log(`${YELLOW}[turn aborted: ${event.data.reason}]${RESET}`);
                break;
            case "session.idle":
                if (event.agentId) break;
                busy = false;
                streamedMessageIds = new Set();
                for (const resolve of idleWaiters.splice(0)) resolve();
                {
                    const usage = recorder.summary();
                    console.log(
                        `${DIM}[idle${event.data.aborted ? ", aborted" : ""}] tokens in=${usage.totals.inputTokens} ` +
                            `out=${usage.totals.outputTokens} calls=${usage.totals.calls}${RESET}`
                    );
                }
                prompt();
                break;
        }
    };

    // 整个会话生命周期只用一个长寿命迭代器渲染；缓冲满时优先丢弃最旧的 ephemeral 事件。
    const stream = new SessionEventStream(session, {
        highWaterMark: 2000,
        onDrop: (event) => process.stderr.write(`${DIM}[dropped ${event.type}]${RESET}\n`),
    });
    const renderLoop = render(stream);

    const sendLine = async (line: string): Promise<void> => {
        const text = line.trim();
        if (!text) return prompt();
        if (text === "/exit") return rl.close();
        if (text === "/abort") {
            await session.abort();
            if (!busy) prompt();
            return;
        }
        if (text === "/usage") {
            console.log(recorder.formatSummary());
            return prompt();
        }
        if (text === "/metrics") {
            try {
                // 实验性 RPC：会话级累计用量（含子代理）。
                console.log(JSON.stringify(await session.rpc.usage.getMetrics(), null, 2));
            } catch (error) {
                console.log(`${RED}usage.getMetrics failed: ${String(error)}${RESET}`);
            }
            return prompt();
        }
        if (text.startsWith("/steer ")) {
            busy = true;
            await session.send({ prompt: text.slice("/steer ".length), mode: "immediate" });
            console.log(`${DIM}(steering message injected into the running turn)${RESET}`);
            return;
        }
        if (busy) {
            await session.send({ prompt: text, mode: "enqueue" });
            console.log(`${DIM}(queued; runs after the current turn)${RESET}`);
            return;
        }
        busy = true;
        await session.send({ prompt: text });
    };

    rl.on("line", (line) => {
        sendLine(line).catch((error: unknown) => {
            busy = false;
            console.log(`${RED}${String(error)}${RESET}`);
            prompt();
        });
    });

    // Ctrl+C：TTY 下由 readline 拦截并触发 "SIGINT"；非 TTY（管道输入）时进程收到真正的 SIGINT。
    const onInterrupt = () => {
        if (busy) {
            console.log(`\n${YELLOW}aborting current turn… (press Ctrl+C again when idle to exit)${RESET}`);
            session.abort().catch((error: unknown) => console.log(`${RED}abort failed: ${String(error)}${RESET}`));
            return;
        }
        const now = Date.now();
        if (now - lastSigint < 1500) {
            rl.close();
            return;
        }
        lastSigint = now;
        console.log(`\n${DIM}(press Ctrl+C again to exit)${RESET}`);
        prompt();
    };
    rl.on("SIGINT", onInterrupt);
    process.on("SIGINT", onInterrupt);

    console.log(`${DIM}commands: /steer <text>, /abort, /usage, /metrics, /exit${RESET}`);
    prompt();
    await new Promise<void>((resolve) => (inputClosed ? resolve() : rl.once("close", () => resolve())));

    // 输入结束（/exit、EOF 或连按 Ctrl+C）：若仍有轮次在跑，先等它结束（期间 Ctrl+C 会中止它）。
    if (busy) {
        console.log(`${DIM}waiting for the current turn to finish (Ctrl+C aborts it)…${RESET}`);
        await waitForIdle();
    }
    process.off("SIGINT", onInterrupt);
    // 清理：关闭渲染迭代器 → detach 会话（磁盘上的会话保留，可 --resume）→ 停止 runtime。
    stream.close();
    await renderLoop;
    await session.disconnect().catch((error: unknown) => console.log(`${RED}disconnect failed: ${String(error)}${RESET}`));
    const stopErrors = await client.stop();
    for (const error of stopErrors) console.log(`${RED}stop: ${error.message}${RESET}`);
    console.log(recorder.formatSummary());
    const recordError = await recorder.close();
    if (recordError) console.log(`${RED}event log write failed: ${recordError.message}${RESET}`);
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
