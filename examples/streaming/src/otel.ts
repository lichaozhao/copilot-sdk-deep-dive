/**
 * otel.ts — 把 Copilot runtime 的 OpenTelemetry 信号与应用自己的 trace 串成一条链路。
 *
 * 三个接入点（见 15-observability.md §OpenTelemetry）：
 * 1. observability.telemetry：SDK 把它映射成 runtime 的 OTEL 环境变量
 *    （COPILOT_OTEL_ENABLED / OTEL_EXPORTER_OTLP_ENDPOINT / COPILOT_OTEL_FILE_EXPORTER_PATH ...），
 *    由 runtime 导出 invoke_agent / chat / execute_tool 等 span 与 gen_ai.* 指标。
 * 2. observability.onGetTraceContext：SDK 在 session.create / session.resume / session.send
 *    之前调用它，把返回的 traceparent/tracestate 放进 RPC 参数，runtime 的 span 因此挂到你的 trace 下。
 * 3. ToolInvocation.traceparent / tracestate（以及 hook 输入的同名字段）：runtime 的
 *    execute_tool span 上下文，工具 handler 里据此创建子 span。
 *
 * @opentelemetry/api 是「可选依赖」：本文件不在类型层面 import 它（类型检查环境里没有这个包），
 * 而是声明了一个最小的本地接口 OtelApiLike，并在运行时动态 import。
 * 未安装或未注册 OTel SDK 时，退化为自己生成 W3C traceparent，仍能用 traceId 在后端检索 runtime 的 span。
 *
 * 运行：
 *   # 导出到本地 OTLP/HTTP collector（Jaeger all-in-one 默认 4318 端口）
 *   OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npx tsx src/otel.ts
 *   # 或不设置 endpoint：写入 ./copilot-otel.jsonl（file exporter，适合离线/CI）
 *   npx tsx src/otel.ts
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
    CopilotClient,
    defineTool,
    type PermissionHandler,
    type TelemetryConfig,
    type ToolInvocation,
    type TraceContext,
    type TraceContextProvider,
} from "@microsoft/copilot-sdk";
import { z } from "zod";

/** @opentelemetry/api 中本示例用到的最小子集（结构化类型，与真实包兼容）。 */
interface OtelSpanLike {
    spanContext(): { traceId: string; spanId: string };
    setAttribute(key: string, value: string | number | boolean): unknown;
    recordException(exception: Error): void;
    end(): void;
}
interface OtelApiLike {
    context: {
        active(): unknown;
        with<T>(context: unknown, fn: () => T): T;
    };
    propagation: {
        inject(context: unknown, carrier: Record<string, string>): void;
        extract(context: unknown, carrier: Record<string, string | undefined>): unknown;
    };
    trace: {
        getTracer(name: string, version?: string): {
            startActiveSpan<T>(name: string, fn: (span: OtelSpanLike) => T): T;
        };
    };
}

/** 动态加载可选依赖；模块名放在变量里，避免 TypeScript 在编译期解析它。 */
export async function loadOtelApi(): Promise<OtelApiLike | undefined> {
    const moduleName = "@opentelemetry/api";
    try {
        return (await import(moduleName)) as OtelApiLike;
    } catch {
        return undefined;
    }
}

/** 生成一个新的 W3C traceparent（version 00，sampled）。 */
export function newTraceContext(): Required<Pick<TraceContext, "traceparent">> & TraceContext {
    const traceId = randomBytes(16).toString("hex");
    const spanId = randomBytes(8).toString("hex");
    return { traceparent: `00-${traceId}-${spanId}-01` };
}

export function traceIdOf(context: TraceContext): string | undefined {
    return context.traceparent?.split("-")[1];
}

const requestTrace = new AsyncLocalStorage<TraceContext>();

/** 在 fn 内发起的 session.send / sendAndWait 都会携带 ctx（SDK 在同一异步上下文中调用 onGetTraceContext）。 */
export function withRequestTrace<T>(ctx: TraceContext, fn: () => Promise<T>): Promise<T> {
    return requestTrace.run(ctx, fn);
}

/**
 * onGetTraceContext 的实现：优先使用显式的请求级上下文，其次是 OTel 当前活动 span，
 * 都没有时返回 {}（SDK 不会附带 traceparent，runtime 自己开启新 trace）。
 * 抛出的异常会被 SDK 吞掉并当作 {}（telemetry.ts getTraceContext）。
 */
export function makeTraceContextProvider(api: OtelApiLike | undefined): TraceContextProvider {
    return () => {
        const scoped = requestTrace.getStore();
        if (scoped?.traceparent) return scoped;
        if (api) {
            const carrier: Record<string, string> = {};
            api.propagation.inject(api.context.active(), carrier);
            if (carrier.traceparent) {
                return { traceparent: carrier.traceparent, tracestate: carrier.tracestate };
            }
        }
        return {};
    };
}

/** 在 runtime 的 execute_tool span 之下运行工具逻辑。 */
export async function runInToolSpan<T>(
    api: OtelApiLike | undefined,
    invocation: ToolInvocation,
    spanName: string,
    fn: (span: OtelSpanLike | undefined) => Promise<T>
): Promise<T> {
    if (!api) {
        console.log(`[trace] ${spanName} toolCallId=${invocation.toolCallId} parent=${invocation.traceparent ?? "(none)"}`);
        return fn(undefined);
    }
    const parent = api.propagation.extract(api.context.active(), {
        traceparent: invocation.traceparent,
        tracestate: invocation.tracestate,
    });
    const tracer = api.trace.getTracer("copilot-sdk-streaming-example");
    return api.context.with(parent, () =>
        tracer.startActiveSpan(spanName, async (span) => {
            span.setAttribute("copilot.tool_call_id", invocation.toolCallId);
            span.setAttribute("copilot.session_id", invocation.sessionId);
            try {
                return await fn(span);
            } catch (error) {
                span.recordException(error instanceof Error ? error : new Error(String(error)));
                throw error;
            } finally {
                span.end();
            }
        })
    );
}

/** 根据环境选择 OTLP/HTTP 或 JSONL 文件导出。 */
export function telemetryFromEnv(): TelemetryConfig {
    const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    const base: TelemetryConfig = {
        sourceName: "copilot-sdk-streaming-example",
        // 默认不采集提示词/回复/工具参数等内容；只有在可信环境中才设为 true。
        captureContent: process.env.COPILOT_OTEL_CAPTURE_CONTENT === "true",
    };
    return endpoint
        ? { ...base, otlpEndpoint: endpoint, otlpProtocol: "http/protobuf" }
        : { ...base, exporterType: "file", filePath: resolve("copilot-otel.jsonl") };
}

const onlyCustomTools: PermissionHandler = (request) =>
    request.kind === "custom-tool"
        ? { kind: "approve-once" }
        : { kind: "reject", feedback: "Only the demo's custom tool is allowed." };

async function main(): Promise<void> {
    const api = await loadOtelApi();
    console.log(api ? "@opentelemetry/api loaded" : "@opentelemetry/api not installed: using generated traceparent");

    const lookupOrder = defineTool("lookup_order", {
        description: "Look up an order by id and return its status.",
        parameters: z.object({ orderId: z.string() }),
        idempotent: true,
        handler: async ({ orderId }, invocation) =>
            runInToolSpan(api, invocation, "lookup_order", async (span) => {
                span?.setAttribute("order.id", orderId);
                await invocation.reportProgress?.(`querying order ${orderId}`);
                return { orderId, status: "shipped", carrier: "contoso-express" };
            }),
    });

    const client = new CopilotClient({
        mode: "coding-agent",
        observability: {
            telemetry: telemetryFromEnv(),
            onGetTraceContext: makeTraceContextProvider(api),
        },
    });

    const session = await client.createSession({
        permissions: { onRequest: onlyCustomTools },
        tools: { definitions: [lookupOrder] },
        hooks: {
            handlers: {
                // hook 输入同样携带 runtime span 的 W3C trace context（BaseHookInput.traceparent）。
                onPreToolUse: (input) => {
                    console.log(`[hook] preToolUse ${input.toolName} traceparent=${input.traceparent ?? "(none)"}`);
                },
                onPostToolUseFailure: (input) => {
                    console.log(`[hook] postToolUseFailure ${input.toolName}: ${input.error}`);
                },
            },
        },
        events: {
            onEvent: (event) => {
                if (event.type === "external_tool.requested") {
                    console.log(`[event] external_tool.requested ${event.data.toolName} traceparent=${event.data.traceparent ?? "(none)"}`);
                } else if (event.type === "assistant.usage") {
                    console.log(`[event] usage model=${event.data.model} in=${event.data.inputTokens ?? 0} out=${event.data.outputTokens ?? 0} apiCallId=${event.data.apiCallId ?? "?"}`);
                } else if (event.type === "session.error") {
                    console.log(`[event] session.error ${event.data.errorType}: ${event.data.message} (providerCallId=${event.data.providerCallId ?? "?"})`);
                }
            },
        },
    });

    // 每个「业务请求」一条 trace：在后端用 traceId 检索 invoke_agent → chat / execute_tool → lookup_order。
    const trace = newTraceContext();
    console.log(`traceId=${traceIdOf(trace)} sessionId=${session.sessionId}`);
    try {
        const reply = await withRequestTrace(trace, () =>
            session.sendAndWait({ prompt: "Use lookup_order for order 42 and summarize its status in one sentence." }, 120_000)
        );
        console.log(reply?.data.content ?? "(no assistant message)");
    } finally {
        await session.disconnect();
        // runtime 在关停阶段收尾遥测（stdio 子进程在传输 EOF 之后），务必 await stop()，否则末尾的 span 可能丢失。
        const errors = await client.stop();
        for (const error of errors) console.error(`stop: ${error.message}`);
    }
}

// 仅在直接运行本文件时执行 main()（被其他模块 import 时不执行）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((error: unknown) => {
        console.error(error);
        process.exitCode = 1;
    });
}
