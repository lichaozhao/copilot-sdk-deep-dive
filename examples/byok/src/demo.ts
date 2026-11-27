/**
 * One-shot BYOK chat with the Copilot SDK v2.
 *
 *   BYOK_PROVIDER=ollama OLLAMA_MODEL=llama3.1 npx tsx src/demo.ts "Explain BYOK in one sentence"
 *
 * Runs in `mode: "empty"` with no tools (pure chat), so nothing on the host is exposed.
 * Requires a Copilot runtime compatible with SDK protocol 4 (bundled with @microsoft/copilot-sdk).
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { CopilotClient, RuntimeConnection, type Model } from "@microsoft/copilot-sdk";
import {
    byokSessionOptions,
    selectionFor,
    type ByokSelection,
    type ProviderKind,
    type TokenCredentialLike,
} from "./providers.js";

const kinds: readonly ProviderKind[] = [
    "openai",
    "azure-openai",
    "anthropic",
    "ollama",
    "foundry-local",
    "foundry-entra",
    "gateway",
];

async function loadAzureCredential(): Promise<TokenCredentialLike> {
    // Optional dependency: `npm install @azure/identity` to use the foundry-entra provider.
    const moduleName = "@azure/identity";
    const identity = (await import(moduleName)) as {
        DefaultAzureCredential: new () => TokenCredentialLike;
    };
    return new identity.DefaultAzureCredential();
}

/** Model rows for client.listModels() when the catalog is BYOK-only (handler replaces models.list). */
function listedModels(selection: ByokSelection): Model[] {
    return selection.models.map((m) => ({
        id: `${m.provider}/${m.id}`,
        name: m.name ?? `${m.provider}/${m.id}`,
        capabilities: {
            supports: { vision: false, reasoningEffort: false },
            limits: { max_context_window_tokens: m.maxContextWindowTokens ?? 0 },
        },
    }));
}

async function main(): Promise<void> {
    const kind = (process.env.BYOK_PROVIDER ?? "ollama") as ProviderKind;
    if (!kinds.includes(kind)) {
        throw new Error(`BYOK_PROVIDER must be one of: ${kinds.join(", ")}`);
    }
    const credential = kind === "foundry-entra" ? await loadAzureCredential() : undefined;
    const selection = selectionFor(kind, credential);
    const prompt = process.argv.slice(2).join(" ") || "Say hello in one short sentence.";

    const client = new CopilotClient({
        mode: "empty",
        // Owned runtime with its own state directory (empty mode requires baseDirectory or sessionFs).
        runtime: RuntimeConnection.forDefault({ baseDirectory: resolve(".byok-home") }),
        // BYOK needs no GitHub identity; never fall back to stored or environment GitHub tokens.
        github: { useLoggedInUser: false },
        models: { onListModels: () => listedModels(selection) },
    });

    try {
        console.log("models:", (await client.listModels()).map((m) => m.id).join(", "));

        const session = await client.createSession({
            ...byokSessionOptions(selection),
            tools: { availableTools: [] },
            events: { streaming: true },
            permissions: { onRequest: () => ({ kind: "reject", feedback: "No tools in this demo" }) },
        });

        session.on("assistant.message_delta", (event) => process.stdout.write(event.data.deltaContent));
        session.on("assistant.usage", (event) => {
            console.log(`\n[usage] model=${event.data.model} in=${event.data.inputTokens ?? 0} out=${event.data.outputTokens ?? 0}`);
        });
        session.on("session.error", (event) => {
            // providerErrorParam/providerErrorCode surface provider-side rejections such as an
            // unsupported request parameter; statusCode is the upstream HTTP status.
            const d = event.data;
            console.error(
                `\n[session.error] ${d.errorType} status=${d.statusCode ?? "-"} ` +
                    `providerCode=${d.providerErrorCode ?? "-"} param=${d.providerErrorParam ?? "-"}: ${d.message}`
            );
        });

        await session.sendAndWait(
            // Per-turn headers are forwarded on this turn's outbound model requests.
            { prompt, requestHeaders: { "X-Request-Id": randomUUID() } },
            120_000
        );
        await session.disconnect();
        await client.deleteSession(session.sessionId);
    } finally {
        const errors = await client.stop();
        for (const error of errors) console.error("stop:", error.message);
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
