// 04-api-reference §4.1.1 — CopilotClient 构造、启动、探活、关闭
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

// 1) 默认：in-process（forDefault），coding-agent 模式
const inProc = new CopilotClient({ mode: "coding-agent" });

// 2) 子进程 stdio，带进程级参数（env / workingDirectory 只允许出现在 spawned 连接上）
const spawned = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio({
        baseDirectory: "/var/lib/my-agent/copilot-home",
        sessionIdleTimeoutSeconds: 600,
        env: { ...process.env, NO_COLOR: "1" },
    }),
    observability: { logLevel: "info" },
    github: { token: process.env.COPILOT_GITHUB_TOKEN },
    clientInfo: { applicationName: "acme-portal", applicationVersion: "1.2.3" },
});

// 3) 附着到已运行的 runtime（不能再设置 github.token / logLevel / baseDirectory 等启动期选项）
const attached = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forTcp("127.0.0.1", 3000, {
        connectionToken: process.env.COPILOT_CONNECTION_TOKEN,
    }),
});

await spawned.start(); // 可省略：createSession/ping/listModels 等便捷方法会自动 start
const pong = await spawned.ping("health");
const status = await spawned.getStatus(); // { version, protocolVersion, hostDiagnostics? }
const auth = await spawned.getAuthStatus(); // { isAuthenticated, authType?, login?, ... }
const models = await spawned.listModels(); // 首次成功后缓存，断开时清空
console.log(pong.timestamp, status.protocolVersion, auth.isAuthenticated, models.length);

const errors: Error[] = await spawned.stop(); // 优雅关闭：返回清理过程中的错误数组
if (errors.length > 0) {
    await spawned.forceStop(); // 兜底：强制关闭
}
void inProc;
void attached;
