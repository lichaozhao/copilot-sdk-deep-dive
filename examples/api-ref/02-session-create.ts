// 04-api-reference §4.1.1 createSession — 分组式（v2）会话选项
import { CopilotClient, approveAll, defineTool, ToolSet, BuiltInTools } from "@microsoft/copilot-sdk";
import { z } from "zod";

const client = new CopilotClient({ mode: "coding-agent" });

const getWeather = defineTool("get_weather", {
    description: "Get the current weather for a city",
    parameters: z.object({ city: z.string() }),
    handler: async ({ city }) => ({ city, temperatureC: 21 }),
});

const session = await client.createSession({
    sessionId: "user-42-task-7", // 可选；不填则 SDK 在客户端 randomUUID()
    name: "Weather helper", // 可选；命名后会话立即持久化
    model: "gpt-5",
    workingDirectory: process.cwd(),
    inference: { reasoningEffort: "medium" },
    tools: {
        definitions: [getWeather],
        availableTools: new ToolSet().addBuiltIn(["view", "grep", "glob"]).addCustom("*"),
    },
    permissions: { onRequest: approveAll },
    events: {
        streaming: true,
        onEvent: (event) => {
            if (event.type === "session.error") console.error(event.data.message);
        },
    },
    systemMessage: { mode: "append", content: "Answer in one short paragraph." },
});

console.log(session.sessionId, session.workspacePath, session.capabilities.ui?.elicitation);
void BuiltInTools;
