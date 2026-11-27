// 把 rpc-tap.js 作为“runtime 可执行文件”交给 SDK：SDK 仍按原参数启动它，tap 再启动真正的 runtime。
import { resolve } from "node:path";
import { approveAll, CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

const realRuntime = process.env.COPILOT_TAP_TARGET; // 例如 node_modules/@microsoft/copilot-sdk-<platform>/prebuilds/<platform>/copilot-runtime
if (!realRuntime) throw new Error("Set COPILOT_TAP_TARGET to the real copilot-runtime path");

const client = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio({
        path: resolve("rpc-tap.js"),
        env: { ...process.env, COPILOT_TAP_LOG: resolve("rpc-tap.log") },
    }),
    observability: { logLevel: "debug" },
});
try {
    const session = await client.createSession({ permissions: { onRequest: approveAll } });
    console.log("session", session.sessionId, "— raw frames are in rpc-tap.log");
    await session.disconnect();
} finally {
    await client.stop();
}
