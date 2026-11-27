// 03-core-concepts §Plugins & Extensions / Workflows（扩展进程内运行，由 CLI 以子进程方式拉起）
import { defineWorkflow, joinSession } from "@microsoft/copilot-sdk/extension";
import { defineTool } from "@microsoft/copilot-sdk";

const reviewChanged = defineWorkflow<{ files: string[] }, { reviewed: number }>({
    meta: {
        name: "review-changed",
        description: "Review changed files. args: { files: string[] }",
        phases: [{ title: "Review" }],
        limits: { maxConcurrentSubagents: 4, timeoutSeconds: 900 },
    },
    run: async (ctx) => {
        ctx.phase("Review");
        const results = await ctx.parallel(
            ctx.args.files.map((file) => () => ctx.agent(`Review ${file}`, { label: file }))
        );
        return { reviewed: results.filter((r) => r !== null).length };
    },
});

const session = await joinSession({
    tools: {
        definitions: [
            defineTool("ping_ext", { description: "Ping the extension", handler: () => "pong" }),
        ],
    },
    hooks: {
        handlers: {
            onSessionStart: async () => ({ additionalContext: "Extension loaded." }),
        },
    },
    workflows: [reviewChanged],
    requestedEnvironmentVariables: ["GITHUB_TOKEN"],
});
await session.log("extension ready");
