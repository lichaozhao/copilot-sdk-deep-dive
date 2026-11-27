// run-library-example.ts —— 运行 nodejs/examples/lsp.ts 的最小驱动
import { approveAll, CopilotClient, RuntimeConnection, type CopilotSession } from "@microsoft/copilot-sdk";
import { inspectLanguageServers } from "./lsp.js"; // 由 nodejs/examples/lsp.ts 复制，仅改写 import

// 替代 deep import：`import type { SessionDynamicContextConfig } from "../src/generated/rpc.js"`
export type SessionDynamicContextConfig = Parameters<
    CopilotSession["rpc"]["dynamicContext"]["setConfig"]
>[0];

const workingDirectory = process.cwd();
const client = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio(), // 调试期选子进程：崩溃隔离 + 可见 runtime stderr
    observability: { logLevel: "info" },
});
try {
    await client.start();
    const session = await client.createSession({ workingDirectory, permissions: { onRequest: approveAll } });
    try {
        console.log(JSON.stringify(await inspectLanguageServers(client, session, workingDirectory), null, 2));
    } finally {
        await session.disconnect();
    }
} finally {
    const errors = await client.stop();
    if (errors.length) throw new AggregateError(errors, "client.stop() reported errors");
}
