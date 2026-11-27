// 03-core-concepts §Session / Message / Event
import { CopilotClient, approveAll, type SessionEvent } from "@microsoft/copilot-sdk";
import { readFile } from "node:fs/promises";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({ permissions: { onRequest: approveAll } });

// 事件：类型化 + 通配；处理器异常会被 SDK 吞掉，务必自行 try/catch
session.on("tool.execution_start", (e) => console.log("tool start", e.data.toolName));
session.on("session.idle", (e) => console.log("idle; aborted =", e.data.aborted === true));
session.on((e: SessionEvent) => {
    if (e.ephemeral) return; // 只关心会持久化的事件
    console.log(e.id, e.parentId, e.type);
});

// 消息：附件（文件 / 内存 blob）、来源、交付模式
const png = (await readFile("./diagram.png")).toString("base64");
await session.send({
    prompt: "Explain this diagram",
    attachments: [{ type: "blob", data: png, mimeType: "image/png", displayName: "diagram.png" }],
});
// 正在运行时插入“转向”消息（immediate），而非排队（enqueue，默认）
await session.send({ prompt: "Focus on the database layer only", mode: "immediate" });
// 应用生成的上下文
await session.send({ prompt: "CI is green again", source: "system" });

// 历史：读取完整事件日志
const history = await session.getEvents();
console.log(history.filter((e) => e.type === "assistant.message").length);
