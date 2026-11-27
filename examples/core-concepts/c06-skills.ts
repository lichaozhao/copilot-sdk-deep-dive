// 03-core-concepts §Skills & SkillProvider
import { CopilotClient, approveAll, type SkillProvider } from "@microsoft/copilot-sdk";

const dbSkills: SkillProvider = {
    listSkills: async ({ signal }) => {
        signal.throwIfAborted();
        return [{ name: "release-notes", description: "Write release notes in ACME style" }];
    },
    readSkill: async (name) =>
        name === "release-notes"
            ? "---\nname: release-notes\ndescription: Write release notes in ACME style\n---\n# Release notes\nUse past tense."
            : null,
};

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    skills: {
        directories: ["./skills"],
        disabledSkills: ["legacy-style"],
        provider: dbSkills, // 实验性；不持久化，resume 时必须重新传入
    },
});
await session.rpc.skills.reload(); // 目录内容变化后刷新目录
console.log(await session.rpc.skills.list());
