/**
 * Inspect (and optionally enable) the runtime's bundled opt-in plugins
 * `browser-use` / `computer-use` (docs/features/plugin-directories.md).
 *
 *   npx tsx src/builtin-browser-use.ts            # list plugins, create a session, print its tools
 *   npx tsx src/builtin-browser-use.ts --enable   # also enable browser-use for sessions created afterwards
 *
 * `plugins.enable` changes the runtime's plugin settings for new sessions (a persistent
 * side effect in the runtime's config directory). Managed policy can veto it
 * (`features.browserUse=false`, `features.computerUse=false`). What the plugin
 * contributes (MCP servers, skills, tool names) is not documented, so this script
 * discovers it at run time instead of assuming tool names.
 */
import { CopilotClient } from "@microsoft/copilot-sdk";

async function main(): Promise<void> {
    const client = new CopilotClient({ mode: "coding-agent" });
    await client.start();
    try {
        const plugins = await client.rpc.plugins.list({});
        console.log("Installed/bundled plugins:", JSON.stringify(plugins, null, 2));

        if (process.argv.includes("--enable")) {
            await client.rpc.plugins.enable({ names: ["browser-use"] });
            console.log("Requested browser-use for sessions created from now on.");
        }

        const session = await client.createSession({
            model: process.env.COPILOT_MODEL,
            // No tool is approved automatically: this script only inspects.
            permissions: { onRequest: () => ({ kind: "reject", feedback: "inspection only" }) },
        });
        try {
            const sessionPlugins = await session.rpc.plugins.list();
            console.log("Session plugins:", JSON.stringify(sessionPlugins, null, 2));
            const mcp = await session.rpc.mcp.list();
            console.log("Session MCP servers:", JSON.stringify(mcp, null, 2));
            // Probe (runtime 1.0.95): before the first turn this listed only SDK-defined tools;
            // built-in and MCP tools are initialized lazily. mcp.list above starts MCP servers.
            const metadata = await session.rpc.tools.getCurrentMetadata();
            const names: string[] = (metadata?.tools ?? []).map((tool: { name: string }) => tool.name);
            console.log("Tools visible to the model:", names.join(", "));
            console.log("Browser-like tools:", names.filter((n) => /browser|playwright|computer/i.test(n)).join(", ") || "(none)");
        } finally {
            await session.disconnect();
        }
    } finally {
        await client.stop();
    }
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
