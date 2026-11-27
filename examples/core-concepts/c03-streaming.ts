// 03-core-concepts §Streaming
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    events: { streaming: true, includeSubAgentStreamingEvents: false },
});

const buffers = new Map<string, string>();
session.on("assistant.message_delta", (e) => {
    buffers.set(e.data.messageId, (buffers.get(e.data.messageId) ?? "") + e.data.deltaContent);
});
session.on("assistant.reasoning_delta", (e) => process.stderr.write(e.data.deltaContent));
session.on("assistant.message", (e) => {
    // 最终消息总会到达（无论是否开启 streaming），以它为准
    console.log("\nfinal:", e.data.content === (buffers.get(e.data.messageId) ?? e.data.content));
});
await session.sendAndWait("Tell me a two-line poem");
