// 03-core-concepts §Client / Mode / RuntimeConnection / Lifecycle
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

// 单用户编码助手：CLI 等价默认值
const codingAgent = new CopilotClient({ mode: "coding-agent" });

// 多租户服务：一切可选能力默认关闭，必须显式提供持久化位置
const tenantClient = new CopilotClient({
    mode: "empty",
    runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: "/srv/agents/tenant-42" }),
});

codingAgent.onLifecycle((event) => console.log("lifecycle", event.type, event.sessionId));
await codingAgent.start();
console.log(await codingAgent.getStatus());
const errors = await codingAgent.stop();
console.log(errors.map((e) => e.message));
void tenantClient;
