// 03-core-concepts §Memory / Infinite sessions / Autopilot
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    state: {
        infiniteSessions: { enabled: true, backgroundCompactionThreshold: 0.8, bufferExhaustionThreshold: 0.95 },
        memory: {
            enabled: true,
            // 实验性：由应用存储记忆；设置后 runtime 不再检索记忆，需要应用自行注入
            storeMemory: async (memory, { signal }) => {
                signal.throwIfAborted();
                console.log("remember:", memory.subject, memory.fact);
            },
        },
    },
    execution: { autopilot: { continuationEnabled: true, maxContinues: 3 } },
});
console.log("workspace:", session.workspacePath); // 含 checkpoints/、plan.md、files/

session.on("session.compaction_complete", (e) => console.log("compacted", e.data));
session.on("session.autopilot_stopped", (e) => console.log("autopilot stopped:", e.data.reason));
session.on("session.task_complete", (e) => console.log("task complete:", e.data.summary));

await session.rpc.mode.set({ mode: "autopilot" });
const reply = await session.sendAndWait({ prompt: "Fix the failing unit tests", agentMode: "autopilot" }, 30 * 60_000);
console.log(reply?.data.content);
