// 04-api-reference §4.4 生成的 RPC：client.rpc（服务端级）与 session.rpc（会话级）
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
await client.start(); // client.rpc 不会自动启动，未连接时 getter 直接抛错

// 服务端级：不绑定会话
const builtinTools = await client.rpc.tools.list({}); // 某模型可用的内置工具（实验性）
const quota = await client.rpc.account.getQuota({});
console.log(builtinTools, quota);

// 会话级：SDK 自动注入 sessionId
const session = await client.createSession({ permissions: { onRequest: approveAll } });
const current = await session.rpc.model.getCurrent();
const pending = await session.rpc.tools.listPendingRequests();
await session.rpc.permissions.setMode({ mode: "assisted" });
const usage = await session.rpc.usage.getMetrics();
console.log(current, pending, usage);
