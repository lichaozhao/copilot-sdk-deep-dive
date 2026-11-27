/**
 * Built-in image generation (experimental): `tools.imageGeneration`.
 *
 * Requires GitHub (Copilot) authentication and an account/policy with access to the
 * Copilot image model. BYOK image generation is not supported (types.ts
 * ImageGenerationConfig). The option is not persisted: re-supply it on resume.
 *
 *   npx tsx src/builtin-image-gen.ts "a watercolor fox"
 *
 * If the session does not expose `image_generation`, fall back to
 * external-image-gen.ts.
 */
import { CopilotClient, type PermissionHandler } from "@microsoft/copilot-sdk";

/**
 * The permission kind used by the built-in tool is not documented. This handler
 * approves requests that name `image_generation` and rejects everything else.
 */
const imageOnlyPolicy: PermissionHandler = (request) => {
    console.error(`[permission] kind=${request.kind}${"toolName" in request ? ` tool=${request.toolName}` : ""}`);
    if ("managedApprovalRequired" in request && request.managedApprovalRequired === true) {
        return { kind: "user-not-available" };
    }
    if ("toolName" in request && request.toolName === "image_generation") {
        return { kind: "approve-once" };
    }
    return { kind: "reject", feedback: "Only image generation is enabled in this session." };
};

async function main(): Promise<void> {
    const prompt = process.argv.slice(2).join(" ") || "A watercolor illustration of a red fox in a snowy forest";
    const client = new CopilotClient({
        mode: "coding-agent",
        github: process.env.COPILOT_GITHUB_TOKEN ? { token: process.env.COPILOT_GITHUB_TOKEN } : undefined,
    });
    const session = await client.createSession({
        model: process.env.COPILOT_MODEL,
        tools: {
            imageGeneration: {
                enabled: true,
                // Visible "Made with AI" label (docs/features/content-provenance.md).
                watermark: true,
                // Save under the session-state `images/` folder and report `saved_to:` (default true).
                saveToDisk: true,
            },
        },
        permissions: { onRequest: imageOnlyPolicy },
    });

    const imageCalls = new Set<string>();
    session.on("tool.execution_start", (event) => {
        if (event.data.toolName === "image_generation") {
            imageCalls.add(event.data.toolCallId);
            console.error(`[image_generation] args=${JSON.stringify(event.data.arguments ?? {})}`);
        }
    });
    session.on("tool.execution_complete", (event) => {
        if (!imageCalls.has(event.data.toolCallId)) return;
        if (!event.data.success) {
            // e.g. image_generation_unavailable, image_generation_model_policy, image_generation_rate_limited
            console.error(`[image_generation] failed: ${event.data.error?.code ?? ""} ${event.data.error?.message ?? ""}`);
            return;
        }
        const text = event.data.result?.content ?? "";
        const saved = text.split("\n").filter((line) => line.startsWith("saved_to:"));
        console.error(`[image_generation] ok; ${saved.join(", ") || "no saved_to line"}; images=${event.data.result?.binaryResultsForLlm?.length ?? 0}`);
    });

    try {
        const reply = await session.sendAndWait({ prompt: `Generate an image: ${prompt}` }, 300_000);
        console.log(reply?.data.content ?? "(no final message)");

        const tools = (await session.rpc.tools.getCurrentMetadata())?.tools ?? [];
        const available = tools.some((tool: { name: string }) => tool.name === "image_generation");
        if (!available) {
            console.error(
                "image_generation is not exposed: check GitHub authentication, Copilot plan/policy, offline mode, tool filters, " +
                    "and that the session is not BYOK. Use external-image-gen.ts instead."
            );
        }
    } finally {
        await session.disconnect();
        await client.stop();
    }
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
