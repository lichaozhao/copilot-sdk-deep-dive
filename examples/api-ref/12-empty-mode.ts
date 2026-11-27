// 04-api-reference §4.3 mode: "empty" 的最小可用配置
import { CopilotClient, BuiltInTools, ToolSet, defineTool, RuntimeConnection } from "@microsoft/copilot-sdk";
import { z } from "zod";

const client = new CopilotClient({
    mode: "empty",
    // empty 模式必须提供 baseDirectory 或 sessionFs，否则构造函数抛错
    runtime: RuntimeConnection.forInProcess({ baseDirectory: "/srv/agent/tenant-a" }),
});

const echo = defineTool("echo", {
    description: "Echo text back",
    parameters: z.object({ text: z.string() }),
    skipPermission: true,
    handler: ({ text }) => text,
});

// empty 模式下每个会话都必须显式给出 tools.availableTools
const session = await client.createSession({
    model: "gpt-5",
    tools: {
        definitions: [echo],
        availableTools: new ToolSet().addBuiltIn(BuiltInTools.Isolated).addCustom("echo"),
    },
    skills: { enabled: false },
    state: { memory: { enabled: false }, infiniteSessions: { enabled: true } },
});
console.log(session.sessionId);
