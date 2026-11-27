/**
 * 离线、无凭据地跑通一次完整 agent loop（v2 API）：
 *
 *   SDK ──JSON-RPC──▶ runtime ──HTTP(BYOK)──▶ mock-llm（scripted tool call）
 *    ▲                   │
 *    └── external_tool.requested ◀─┘   handler(add) ──session.tools.handlePendingToolCall──▶ runtime ──▶ 模型
 *
 * 先在另一个终端运行：npm run mock      （默认 http://127.0.0.1:18080/v1）
 * 再运行：            npm start          （DEMO_BASH=1 额外跑一个内置 bash 工具回合）
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
    CopilotClient,
    RuntimeConnection,
    approveAll,
    defineTool,
    type PermissionHandler,
    type SessionEvent,
} from "@microsoft/copilot-sdk";

const baseUrl = process.env.MOCK_BASE_URL ?? "http://127.0.0.1:18080/v1";
// 独立的 COPILOT_HOME 与工作目录：不读写 ~/.copilot，也不影响当前项目
const baseDirectory = resolve(process.env.DEMO_HOME ?? ".demo-home");
const workingDirectory = resolve(process.env.DEMO_WORKDIR ?? ".demo-work");
mkdirSync(baseDirectory, { recursive: true });
mkdirSync(workingDirectory, { recursive: true });

const prompts = ["hello", "ADD 2 and 3 please"];
if (process.env.DEMO_BASH === "1") {
    prompts.push("BASH run echo"); // 内置工具：由 runtime 执行，不会产生 external_tool.* 事件
}

/** 本回合观测到的事件与回调（按到达顺序） */
const trace: string[] = [];

const add = defineTool<{ a: number; b: number }>("add", {
    description: "Add two numbers and return the sum.",
    parameters: {
        type: "object",
        properties: { a: { type: "number" }, b: { type: "number" } },
        required: ["a", "b"],
    },
    handler: async ({ a, b }, invocation) => {
        trace.push(`  <handler add(${a}, ${b}) toolCallId=${invocation.toolCallId}>`);
        return String(a + b);
    },
});

const onRequest: PermissionHandler = (request, invocation) => {
    trace.push(`  <permission handler kind=${request.kind}>`);
    return approveAll(request, invocation);
};

function describe(event: SessionEvent): string {
    switch (event.type) {
        case "tool.execution_start":
            return `${event.type}(${event.data.toolName})`;
        case "external_tool.requested":
            return `${event.type}(${event.data.toolName})`;
        case "permission.requested":
            return `${event.type}(${event.data.permissionRequest.kind})`;
        case "tool.execution_complete":
            return `${event.type}(success=${event.data.success})`;
        case "assistant.message":
            return event.data.toolRequests?.length
                ? `${event.type}(toolRequests=${event.data.toolRequests.length})`
                : `${event.type}(${JSON.stringify(event.data.content)})`;
        default:
            return event.type;
    }
}

/** 把连续重复的条目折叠成 "xxx ×N"，便于阅读流式增量 */
function fold(entries: readonly string[]): string[] {
    const out: string[] = [];
    let previous = "";
    let count = 0;
    for (const entry of [...entries, "\u0000"]) {
        if (entry === previous) {
            count++;
            continue;
        }
        if (count > 0) {
            out.push(count > 1 ? `${previous} ×${count}` : previous);
        }
        previous = entry;
        count = 1;
    }
    return out;
}

function flush(title: string): void {
    console.log(`\n=== ${title}`);
    for (const line of fold(trace)) {
        console.log(`  ${line}`);
    }
    trace.length = 0;
}

const client = new CopilotClient({
    mode: "coding-agent",
    // 默认进程内；COPILOT_SDK_DEFAULT_CONNECTION=stdio 时改为 SDK 管理的子进程
    runtime: RuntimeConnection.forDefault({ baseDirectory }),
    // 不读取已登录凭据和 GitHub token 环境变量：整个流程不需要任何凭据
    github: { useLoggedInUser: false },
});

let exitCode = 0;
try {
    await client.start();
    const status = await client.getStatus();
    console.log(`runtime version=${status.version} protocol=${status.protocolVersion}`);

    const session = await client.createSession({
        model: "mock-model",
        workingDirectory,
        github: { capi: { enabled: false } },
        inference: {
            defaultProvider: "mock",
            providers: [{ name: "mock", type: "openai", baseUrl, apiKey: "mock-key-not-a-secret" }],
        },
        permissions: { onRequest },
        tools: { definitions: [add] },
        events: { streaming: true, onEvent: (event) => trace.push(describe(event)) },
    });
    flush(`session created: ${session.sessionId}`);

    for (const prompt of prompts) {
        const reply = await session.sendAndWait({ prompt }, 60_000);
        flush(`prompt ${JSON.stringify(prompt)} -> final ${JSON.stringify(reply?.data.content)}`);
    }
    await session.disconnect();
} catch (error) {
    exitCode = 1;
    console.error(`[error] ${error instanceof Error ? error.message : String(error)}`);
} finally {
    for (const stopError of await client.stop()) {
        console.error(`[stop] ${stopError.message}`);
    }
}
process.exit(exitCode);
