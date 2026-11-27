// 03-core-concepts §Agents / Custom agents / Subagents / Fleet
import { CopilotClient, approveAll, type CustomAgentConfig } from "@microsoft/copilot-sdk";

const reviewer: CustomAgentConfig = {
    name: "reviewer",
    displayName: "Code Reviewer",
    description: "Reviews diffs for correctness and security issues",
    prompt: "You are a meticulous reviewer. Report only high-confidence issues.",
    tools: ["view", "grep", "glob"],
    infer: true,
    model: "claude-sonnet-4.5",
    modelPolicy: "preferred",
};

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    agents: {
        definitions: [reviewer],
        includedBuiltinAgents: ["explore", "task"], // [] 表示禁用全部内置子 agent
        excludedBuiltinAgents: ["security-review"],
        default: { excludedTools: ["bash"] }, // 让主 agent 不能直接用 bash，必须委派
    },
});

session.on("subagent.started", (e) => console.log("subagent", e.data.agentName, e.data.toolCallId));
session.on("subagent.completed", (e) => console.log("done", e.data.agentName));
session.on("assistant.message", (e) => {
    if (e.agentId) return; // 子 agent 事件带 envelope 级 agentId
    console.log(e.data.content);
});

await session.rpc.agent.select({ name: "reviewer" }); // 等价于 agents.selected
const fleet = await session.rpc.fleet.start({ prompt: "Review each package independently." });
console.log(fleet.started);
