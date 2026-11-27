// 03-core-concepts §Context（system message / instructions / 目录 / 工作目录）
import { CopilotClient, approveAll, SYSTEM_MESSAGE_SECTIONS } from "@microsoft/copilot-sdk";

console.log(Object.keys(SYSTEM_MESSAGE_SECTIONS)); // customize 模式可寻址的段落 ID

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    workingDirectory: "/repos/shop",
    filesystem: { additionalDirectories: ["/repos/shared-lib"], trackFileChanges: true },
    instructions: {
        organizationText: "Follow ACME secure-coding guideline v3.",
        skipCustomInstructions: false,
    },
    systemMessage: {
        mode: "customize",
        sections: {
            tone: { action: "replace", content: "Be terse." },
            environment_context: { action: "remove" },
            custom_instructions: {
                action: (current) => `${current}\n(Generated at ${new Date().toISOString()})`,
            },
        },
        content: "Always cite file paths.",
    },
});
// 观察实际生效的上下文来源（实验性 RPC）
const sources = await session.rpc.instructions.getSources();
const compacted = await session.rpc.history.compact({}); // 手动压缩上下文
console.log(sources, compacted);
