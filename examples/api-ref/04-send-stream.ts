// 04-api-reference §4.1.2 send / sendAndWait / on / streaming / abort
import { CopilotClient, approveAll, type AssistantMessageEvent } from "@microsoft/copilot-sdk";
import { z } from "zod";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    events: { streaming: true },
});

// 1) 类型化订阅 + 通配订阅；返回值为取消订阅函数
const offDelta = session.on("assistant.message_delta", (e) => {
    if (!e.agentId) process.stdout.write(e.data.deltaContent); // 只渲染根 agent
});
const offAll = session.on((e) => {
    if (e.type === "session.error") console.error("[error]", e.data.message);
});

// 2) send：入队后立即返回 user message 的 ID（不是 assistant 回复 ID）
const messageId = await session.send({
    prompt: "Summarize README.md",
    attachments: [{ type: "file", path: "./README.md" }],
});
console.log("queued", messageId);

// 3) sendAndWait：等待“本次请求”的完成；超时只停止等待，不会中止 runtime 工作
const reply: AssistantMessageEvent | undefined = await session.sendAndWait(
    { prompt: "What is 2+2?" },
    120_000
);
console.log(reply?.data.content);

// 4) 类型化结构化输出：第二个参数传 Zod schema，返回解析后的对象
const Answer = z.object({ answer: z.number() });
const typed = await session.sendAndWait("What is 19 + 23? Reply as JSON.", Answer);
console.log(typed.answer + 1);

// 5) 中止当前处理（会话仍可继续使用）
const pending = session.send({ prompt: "Write a very long story" });
setTimeout(() => void session.abort(), 5_000);
await pending;

offDelta();
offAll();
await session.disconnect();
await client.stop();
