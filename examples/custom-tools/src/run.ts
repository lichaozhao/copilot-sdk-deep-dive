/**
 * Wires the calculator, HTTP and browser tools into one Copilot session.
 *
 *   - tools.availableTools (ToolSet) exposes only a few read-oriented built-ins, the shell tools
 *     and our custom tools; everything else stays hidden from the model,
 *   - permissions.onRequest auto-approves our own custom tools, asks a human for every shell
 *     command, keeps reads inside the working directory and rejects everything else,
 *   - an onPreToolUse hook audits calls without making a permission decision.
 *
 * Environment variables:
 *   COPILOT_MODEL      model id (default "gpt-5"); with BYOK, the provider's model name
 *   ALLOWED_HOSTS      comma-separated allowlist for http_get and the browser tools
 *   PROMPT             the prompt to send
 *   GITHUB_API_TOKEN   optional token that http_get attaches to api.github.com requests only
 *   BYOK_BASE_URL      optional OpenAI-compatible endpoint; enables BYOK instead of Copilot models
 *   BYOK_API_KEY       API key for BYOK_BASE_URL
 *   BYOK_VISION        "1" to declare vision support for the BYOK model (screenshots reach the model)
 */
import { relative, resolve, isAbsolute } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import {
    CopilotClient,
    ToolSet,
    type CreateSessionOptions,
    type PermissionHandler,
    type PermissionRequestResult,
    type SessionHooks,
} from "@microsoft/copilot-sdk";
import { calculatorTool } from "./calculator.js";
import { createHttpGetTool } from "./http-api.js";
import { BrowserPool, createBrowserTools } from "./browser-tool.js";

const model = process.env.COPILOT_MODEL ?? "gpt-5";
const allowedHosts = (process.env.ALLOWED_HOSTS ?? "api.github.com,example.com")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);
const prompt =
    process.env.PROMPT ??
    "Compute (17.5 * 3 - 4) ^ 2 / 7 with the calculator, fetch https://api.github.com/zen with http_get, " +
        "open https://example.com with page_navigate and summarize its text, then run `node --version` in the shell.";

const httpGet = createHttpGetTool({
    allowedHosts,
    authorizationForHost: (host) =>
        host === "api.github.com" && process.env.GITHUB_API_TOKEN ? `Bearer ${process.env.GITHUB_API_TOKEN}` : undefined,
});
const browserPool = new BrowserPool({ allowedHosts });
const browserTools = createBrowserTools(browserPool, { allowedHosts });
const customTools = [calculatorTool, httpGet, ...browserTools];
const customToolNames = new Set(customTools.map((tool) => tool.name));

// Permission handlers can be called concurrently, so prompts are serialized.
let promptQueue: Promise<unknown> = Promise.resolve();
function askHuman(question: string): Promise<boolean> {
    const answer = promptQueue.then(async () => {
        if (!stdin.isTTY) {
            return false; // Nobody can answer: deny by default.
        }
        const rl = createInterface({ input: stdin, output: stdout });
        try {
            return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
        } finally {
            rl.close();
        }
    });
    promptQueue = answer.catch(() => false);
    return answer;
}

function isInside(path: string, root: string): boolean {
    const rel = relative(resolve(root), resolve(path));
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

const reject = (feedback: string): PermissionRequestResult => ({ kind: "reject", feedback });

const onPermission: PermissionHandler = async (request) => {
    // Managed policy can require a human answer; never auto-approve such requests.
    if (request.managedApprovalRequired === true) {
        const ok = await askHuman(`Managed policy requires your approval for a '${request.kind}' request. Allow?`);
        return ok ? { kind: "approve-once" } : reject("The user declined a policy-gated request.");
    }
    switch (request.kind) {
        case "custom-tool":
            return customToolNames.has(request.toolName)
                ? { kind: "approve-once" }
                : reject(`Tool ${request.toolName} is not provided by this application.`);
        case "shell": {
            const ok = await askHuman(
                `Allow shell command?\n  $ ${request.fullCommandText}\n  intention: ${request.intention}\n`
            );
            return ok ? { kind: "approve-once" } : reject("The user declined this shell command.");
        }
        case "read":
            return isInside(request.path, process.cwd())
                ? { kind: "approve-once" }
                : reject("Reading outside the working directory is not allowed.");
        default:
            return reject(`Permission kind '${request.kind}' is not allowed by this application.`);
    }
};

const hooks: SessionHooks = {
    onPreToolUse: (input) => {
        console.error(`[audit] ${input.toolName} ${JSON.stringify(input.toolArgs).slice(0, 200)}`);
        // Return nothing: no permission decision. An explicit "allow" here was observed to skip
        // permissions.onRequest entirely (runtime 1.0.95 probe).
        return undefined;
    },
    onPostToolUseFailure: (input) => {
        console.error(`[audit] ${input.toolName} failed: ${input.error}`);
        return undefined;
    },
};

function byokOptions(): Partial<CreateSessionOptions> {
    const baseUrl = process.env.BYOK_BASE_URL;
    if (!baseUrl) {
        return {};
    }
    return {
        github: { capi: { enabled: false } },
        inference: {
            defaultProvider: "byok",
            providers: [{ name: "byok", type: "openai", baseUrl, apiKey: process.env.BYOK_API_KEY }],
            // Without known vision support, image tool results are not forwarded to the model.
            ...(process.env.BYOK_VISION === "1" ? { capabilities: { supports: { vision: true } } } : {}),
        },
    };
}

async function main(): Promise<void> {
    const client = new CopilotClient({ mode: "coding-agent" });
    await client.start();

    try {
        // tools.list is an experimental server RPC; warn early if a custom name collides with a built-in.
        const listed = await client.rpc.tools.list({ model });
        const builtinNames = new Set<string>((listed?.tools ?? []).map((tool: { name: string }) => tool.name));
        for (const name of customToolNames) {
            if (builtinNames.has(name)) {
                console.error(`[warn] custom tool '${name}' clashes with a built-in tool; set overridesBuiltInTool or rename it`);
            }
        }
    } catch (error) {
        console.error("[warn] tools.list is unavailable:", error instanceof Error ? error.message : error);
    }

    const session = await client.createSession({
        model,
        ...byokOptions(),
        workingDirectory: process.cwd(),
        tools: {
            definitions: customTools,
            availableTools: new ToolSet()
                .addBuiltIn(["view", "glob", "grep", "bash", "read_bash", "stop_bash", "list_bash"])
                .addCustom("*"),
            largeOutput: { maxSizeBytes: 64 * 1024 },
        },
        permissions: { onRequest: onPermission },
        hooks: { handlers: hooks },
    });

    session.on("tool.execution_start", (event) => {
        console.error(`[tool] start ${event.data.toolName} (${event.data.toolCallId})`);
    });
    session.on("tool.execution_progress", (event) => {
        console.error(`[tool] progress ${event.data.toolCallId}: ${event.data.progressMessage}`);
    });
    session.on("tool.execution_complete", (event) => {
        const error = event.data.error ? ` error=${event.data.error.message}` : "";
        console.error(`[tool] done ${event.data.toolCallId} success=${event.data.success}${error}`);
    });

    try {
        const reply = await session.sendAndWait({ prompt }, 5 * 60_000);
        console.log(reply?.data.content ?? "(no assistant message)");
    } finally {
        await browserPool.closeSession(session.sessionId);
        await session.disconnect();
        await browserPool.shutdown();
        for (const error of await client.stop()) {
            console.error("[stop]", error.message);
        }
    }
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
