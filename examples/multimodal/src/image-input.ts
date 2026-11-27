/**
 * Image input: `file` and `blob` attachments on `session.send` / `sendAndWait`.
 *
 *   npx tsx src/image-input.ts                 # generates a chart PNG and sends it both ways
 *   npx tsx src/image-input.ts ./photo.jpg     # sends your image
 *
 * Before sending, the script checks the model's advertised vision capability and
 * limits (`capabilities.supports.vision`, `capabilities.limits.vision.*`) and sniffs
 * the format, because the runtime drops unsupported formats (e.g. BMP/TIFF/SVG) and
 * non-vision models cannot see images.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";
import { barChartPng, sniffImageMime } from "./png.js";

interface VisionInfo {
    vision?: boolean;
    supportedMediaTypes?: string[];
    maxPromptImages?: number;
    maxPromptImageSize?: number;
}

async function visionInfo(client: CopilotClient, modelId: string | undefined): Promise<VisionInfo | undefined> {
    if (!modelId) return undefined;
    const models = await client.listModels();
    const model = models.find((m) => m.id === modelId);
    if (!model) return undefined;
    const caps = model.capabilities;
    return {
        vision: caps?.supports?.vision,
        supportedMediaTypes: caps?.limits?.vision?.supported_media_types,
        maxPromptImages: caps?.limits?.vision?.max_prompt_images,
        maxPromptImageSize: caps?.limits?.vision?.max_prompt_image_size,
    };
}

function sampleImage(): string {
    const dir = resolve("out");
    mkdirSync(dir, { recursive: true });
    const path = resolve(dir, "sample-chart.png");
    writeFileSync(path, barChartPng([3, 7, 2, 9, 5]));
    return path;
}

async function main(): Promise<void> {
    const imagePath = resolve(process.argv[2] ?? sampleImage());
    const bytes = readFileSync(imagePath);
    const mimeType = sniffImageMime(bytes);
    if (!mimeType) {
        throw new Error(`${imagePath} is not PNG/JPEG/WebP/GIF; convert it before sending (BMP, TIFF and SVG are not sent to the model).`);
    }

    const model = process.env.COPILOT_MODEL;
    const client = new CopilotClient({ mode: "coding-agent" });
    await client.start();
    try {
        const info = await visionInfo(client, model);
        if (info) {
            console.error(`[vision] ${model}: ${JSON.stringify(info)}`);
            if (info.vision === false) throw new Error(`Model ${model} does not support image input`);
            if (info.supportedMediaTypes && !info.supportedMediaTypes.includes(mimeType)) {
                throw new Error(`Model ${model} does not accept ${mimeType}`);
            }
            if (info.maxPromptImageSize && bytes.length > info.maxPromptImageSize) {
                console.error(`[vision] ${bytes.length} bytes exceeds ${info.maxPromptImageSize}; the runtime will try to downscale it.`);
            }
        }

        const session = await client.createSession({
            model,
            permissions: { onRequest: approveAll },
            // BYOK models whose metadata the runtime cannot infer: declare vision explicitly.
            // inference: { capabilities: { supports: { vision: true } } },
        });
        try {
            // 1) File attachment: the runtime reads, converts, resizes and base64-encodes the file.
            const fromFile = await session.sendAndWait(
                {
                    prompt: "Describe this image in two sentences. If it is a chart, list the bar heights from left to right.",
                    attachments: [{ type: "file", path: imagePath, displayName: basename(imagePath) }],
                },
                120_000
            );
            console.log("file attachment ->", fromFile?.data.content);

            // 2) Blob attachment: the application supplies base64 data and the MIME type.
            const fromBlob = await session.sendAndWait(
                {
                    prompt: "Is this the same image as before? Answer yes or no and explain briefly.",
                    attachments: [{ type: "blob", data: bytes.toString("base64"), mimeType, displayName: "inline-copy" }],
                },
                120_000
            );
            console.log("blob attachment ->", fromBlob?.data.content);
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
