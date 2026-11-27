/**
 * Image generation through an external API as a custom tool. Works with any
 * Copilot model, including BYOK sessions (where the built-in image tool is not
 * supported).
 *
 *   IMAGE_PROVIDER=openai  OPENAI_API_KEY=...  [OPENAI_IMAGE_MODEL=...]
 *     POST https://api.openai.com/v1/images/generations  (Authorization: Bearer)
 *   IMAGE_PROVIDER=azure   AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com
 *                          AZURE_OPENAI_API_KEY=...  AZURE_OPENAI_IMAGE_DEPLOYMENT=<deployment>
 *                          [AZURE_OPENAI_API_VERSION=2025-04-01-preview]
 *     POST {endpoint}/openai/deployments/{deployment}/images/generations?api-version=...  (api-key header)
 *
 * Both return `data[].b64_json` for GPT image models. The image is written to
 * IMAGE_OUTPUT_DIR and the tool returns the path; set RETURN_IMAGE_TO_MODEL=1 to
 * also show the image to a vision model (costs input tokens).
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CopilotClient, defineTool, type Tool, type ToolInvocation, type ToolResultObject } from "@microsoft/copilot-sdk";
import { z } from "zod";

const SIZES = ["auto", "1024x1024", "1536x1024", "1024x1536"] as const;
const QUALITIES = ["auto", "low", "medium", "high"] as const;

export interface ImageRequest {
    prompt: string;
    size: (typeof SIZES)[number];
    quality: (typeof QUALITIES)[number];
    signal: AbortSignal;
}

export interface ImageBackend {
    readonly name: string;
    generate(request: ImageRequest): Promise<Buffer>;
}

class ImageApiError extends Error {
    constructor(
        readonly status: number,
        message: string
    ) {
        super(message);
    }
}

function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`Missing environment variable ${name}`);
    return value;
}

async function postImages(url: string, headers: Record<string, string>, body: Record<string, unknown>, signal: AbortSignal): Promise<Buffer> {
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal,
        redirect: "error",
    });
    const text = await response.text();
    if (!response.ok) {
        let message = text.slice(0, 500);
        try {
            const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } };
            message = parsed.error?.message ?? message;
        } catch {
            // Non-JSON error body.
        }
        throw new ImageApiError(response.status, message);
    }
    const json = JSON.parse(text) as { data?: { b64_json?: string }[] };
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new ImageApiError(502, "Response contained no b64_json image");
    return Buffer.from(b64, "base64");
}

export function openAiBackend(): ImageBackend {
    const apiKey = requireEnv("OPENAI_API_KEY");
    // gpt-image-1 was shut down on OpenAI on 2026-10-23 per the API reference; pick a current model.
    const model = process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2.5-flare";
    return {
        name: `openai:${model}`,
        generate: ({ prompt, size, quality, signal }) =>
            postImages(
                "https://api.openai.com/v1/images/generations",
                { Authorization: `Bearer ${apiKey}` },
                { model, prompt, size, quality, n: 1, output_format: "png" },
                signal
            ),
    };
}

export function azureOpenAiBackend(): ImageBackend {
    const endpoint = requireEnv("AZURE_OPENAI_ENDPOINT").replace(/\/+$/, "");
    const apiKey = requireEnv("AZURE_OPENAI_API_KEY");
    const deployment = requireEnv("AZURE_OPENAI_IMAGE_DEPLOYMENT");
    const apiVersion = process.env.AZURE_OPENAI_API_VERSION ?? "2025-04-01-preview";
    const url = `${endpoint}/openai/deployments/${encodeURIComponent(deployment)}/images/generations?api-version=${encodeURIComponent(apiVersion)}`;
    return {
        name: `azure:${deployment}`,
        // The Azure how-to lists explicit sizes and low/medium/high quality for GPT-image-1 series
        // deployments, so "auto" is mapped to concrete values here.
        generate: ({ prompt, size, quality, signal }) =>
            postImages(
                url,
                { "api-key": apiKey },
                { prompt, size: size === "auto" ? "1024x1024" : size, quality: quality === "auto" ? "medium" : quality, n: 1, output_format: "png" },
                signal
            ),
    };
}

export function backendFromEnv(): ImageBackend {
    return (process.env.IMAGE_PROVIDER ?? "openai") === "azure" ? azureOpenAiBackend() : openAiBackend();
}

export interface ImageToolOptions {
    backend: ImageBackend;
    outputDir: string;
    /** Images per session (cost guard). Default 5. */
    maxImagesPerSession?: number;
    returnImageToModel?: boolean;
    timeoutMs?: number;
}

function signalFor(invocation: ToolInvocation, timeoutMs: number): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs);
    return invocation.signal ? AbortSignal.any([invocation.signal, timeout]) : timeout;
}

export function createImageTool(options: ImageToolOptions): Tool<any> {
    const used = new Map<string, number>();
    const limit = options.maxImagesPerSession ?? 5;
    return defineTool("generate_image", {
        description:
            "Generate one PNG image from a text prompt with the application's image model and save it to disk. " +
            "Returns the saved file path. Do not include personal data or secrets in prompts.",
        parameters: z.object({
            prompt: z.string().min(3).max(4_000),
            size: z.enum(SIZES).optional(),
            quality: z.enum(QUALITIES).optional(),
        }),
        handler: async ({ prompt, size, quality }, invocation): Promise<ToolResultObject> => {
            const count = (used.get(invocation.sessionId) ?? 0) + 1;
            if (count > limit) {
                return { textResultForLlm: `Image budget (${limit} per session) exhausted.`, resultType: "denied" };
            }
            used.set(invocation.sessionId, count);
            await invocation.reportProgress?.(`Generating image via ${options.backend.name}`);
            try {
                const png = await options.backend.generate({
                    prompt,
                    size: size ?? "1024x1024",
                    quality: quality ?? "medium",
                    signal: signalFor(invocation, options.timeoutMs ?? 180_000),
                });
                await mkdir(options.outputDir, { recursive: true });
                const name = `${createHash("sha256").update(png).digest("hex").slice(0, 16)}.png`;
                const path = join(options.outputDir, name);
                await writeFile(path, png);
                const result: ToolResultObject = {
                    textResultForLlm: `Generated a ${png.length}-byte PNG with ${options.backend.name}.\nsaved_to: ${path}`,
                    resultType: "success",
                    toolTelemetry: { imageGeneration: { backend: options.backend.name, bytes: png.length } },
                };
                if (options.returnImageToModel) {
                    result.binaryResultsForLlm = [{ type: "image", mimeType: "image/png", data: png.toString("base64"), description: prompt.slice(0, 120) }];
                }
                return result;
            } catch (error) {
                const status = error instanceof ImageApiError ? error.status : 0;
                const message = error instanceof Error ? error.message : String(error);
                const hint =
                    status === 400
                        ? "The request was rejected (invalid parameters or content policy). Rephrase; do not retry the same prompt."
                        : status === 401 || status === 403
                          ? "Image API credentials or access are not configured. Do not retry."
                          : status === 429
                            ? "Rate limited or out of quota. Do not retry automatically."
                            : "The image service failed or timed out. Do not retry automatically.";
                return { textResultForLlm: `Image generation failed (${status || "network"}): ${message.slice(0, 300)}. ${hint}`, resultType: "failure", error: message };
            }
        },
    });
}

async function main(): Promise<void> {
    const outputDir = resolve(process.env.IMAGE_OUTPUT_DIR ?? "out/images");
    const imageTool = createImageTool({
        backend: backendFromEnv(),
        outputDir,
        returnImageToModel: process.env.RETURN_IMAGE_TO_MODEL === "1",
    });
    const client = new CopilotClient({ mode: "coding-agent" });
    const session = await client.createSession({
        model: process.env.COPILOT_MODEL,
        tools: { definitions: [imageTool] },
        permissions: {
            // Each generation costs money: approve only this tool; a real app would ask the user.
            onRequest: (request) =>
                request.kind === "custom-tool" && request.toolName === "generate_image"
                    ? { kind: "approve-once" }
                    : { kind: "reject", feedback: "Only generate_image is enabled." },
        },
    });
    try {
        const reply = await session.sendAndWait(
            { prompt: process.argv.slice(2).join(" ") || "Create a flat, minimal illustration of a lighthouse at dusk for a blog header." },
            300_000
        );
        console.log(reply?.data.content ?? "(no final message)");
    } finally {
        await session.disconnect();
        await client.stop();
    }
}

// Run main() only when executed directly, not when imported as a library.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((error: unknown) => {
        console.error(error);
        process.exitCode = 1;
    });
}
