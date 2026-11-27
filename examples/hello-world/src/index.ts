/**
 * Hello World — Microsoft Copilot SDK v2 (Node.js / TypeScript)
 *
 * 传输层：未指定 runtime → RuntimeConnection.forDefault() → 进程内（in-process）原生 runtime
 *        （设置 COPILOT_SDK_DEFAULT_CONNECTION=stdio 可改为 SDK 管理的子进程）
 * 认证：  已登录用户（copilot login / gh auth）或 COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN
 * 运行：  npm start -- "你的问题"        （可用 MODEL 覆盖模型，默认 "auto"）
 */
import { CopilotClient, approveAll, type SessionEvent } from "@microsoft/copilot-sdk";

const model = process.env.MODEL ?? "auto";
const prompt = process.argv.slice(2).join(" ") || "What is 2 + 2? Reply in one short sentence.";
const timeoutMs = Number(process.env.TIMEOUT_MS ?? 120_000);

// v2 中 mode 为必填："coding-agent" = 与 Copilot CLI 相同的默认能力；"empty" = 全部关闭、逐项显式开启
const client = new CopilotClient({ mode: "coding-agent" });

// 诊断信息写 stderr，回答正文写 stdout；流式增量事件过于密集，这里不逐条打印
function logEvent(event: SessionEvent): void {
    if (event.type === "assistant.message_delta" || event.type === "assistant.streaming_delta") {
        return;
    }
    console.error(`[event] ${event.type}`);
}

let exitCode = 0;
try {
    // 可省略：createSession() 会自动 start()。显式调用便于区分"runtime 启动失败"与"会话失败"
    await client.start();
    const status = await client.getStatus();
    console.error(`[runtime] version=${status.version} protocol=${status.protocolVersion}`);

    const auth = await client.getAuthStatus();
    if (auth.isAuthenticated) {
        console.error(`[auth] ${auth.login ?? "(unknown login)"} via ${auth.authType ?? "unknown"}`);
    } else {
        console.error(
            `[auth] not signed in (${auth.statusMessage ?? "unknown"}): run "copilot login", ` +
                `export COPILOT_GITHUB_TOKEN, or try "npm run byok"`
        );
    }

    const session = await client.createSession({
        model,
        // 仅用于演示：批准所有权限请求（shell / write / url / custom-tool ...）
        permissions: { onRequest: approveAll },
        // streaming 打开 assistant.message_delta；onEvent 在 session.create 发出前注册，能收到 session.start 等早期事件
        events: { streaming: true, onEvent: logEvent },
    });
    console.error(`[session] id=${session.sessionId}`);

    let streamed = false;
    session.on("assistant.message_delta", (event) => {
        if (event.agentId) {
            return; // 子代理（sub-agent）的增量不属于本轮主回答
        }
        streamed = true;
        process.stdout.write(event.data.deltaContent);
    });

    try {
        // 返回本次请求对应的最终 assistant.message；超时只停止等待，不会中止 runtime 中的工作
        const reply = await session.sendAndWait({ prompt }, timeoutMs);
        if (!streamed) {
            process.stdout.write(reply?.data.content ?? "(no assistant message)");
        }
        process.stdout.write("\n");
    } finally {
        // 断开会话：释放本地处理器，磁盘上的会话数据保留（可 resumeSession）
        await session.disconnect();
    }
} catch (error) {
    exitCode = 1;
    console.error(`[error] ${error instanceof Error ? error.message : String(error)}`);
} finally {
    // 优雅停止：detach 会话 → runtime.shutdown → 关闭连接 → 释放原生 host；返回清理阶段的错误列表
    const errors = await client.stop();
    for (const stopError of errors) {
        console.error(`[stop] ${stopError.message}`);
    }
}
// 与官方 getting-started 一致：清理完成后显式退出
process.exit(exitCode);
