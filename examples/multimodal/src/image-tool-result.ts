/**
 * Images as tool results.
 *
 * - `render_bar_chart` returns a PNG through `binaryResultsForLlm`.
 * - `mcp_style_snapshot` builds an MCP CallToolResult and converts it with
 *   `convertMcpCallToolResult` (text blocks -> textResultForLlm, image blocks ->
 *   binaryResultsForLlm).
 *
 * The image reaches the model only when the selected model is known to support
 * vision. In an offline probe (runtime 1.0.95, BYOK) the image was dropped while
 * vision was unknown and was sent as an extra user message with an image part once
 * the session declared `supports.vision = true`.
 */
import { CopilotClient, convertMcpCallToolResult, defineTool, type ToolResultObject } from "@microsoft/copilot-sdk";
import { z } from "zod";
import { barChartPng } from "./png.js";

const renderBarChart = defineTool("render_bar_chart", {
    description: "Render numbers as a bar chart image so you can look at it.",
    parameters: z.object({
        values: z.array(z.number().min(0)).min(1).max(12),
        title: z.string().max(80).optional(),
    }),
    skipPermission: true,
    handler: async ({ values, title }): Promise<ToolResultObject> => {
        const png = barChartPng(values);
        return {
            textResultForLlm: `Rendered ${values.length} bars${title ? ` for "${title}"` : ""} as a ${png.length}-byte PNG (480x320).`,
            binaryResultsForLlm: [
                { type: "image", mimeType: "image/png", data: png.toString("base64"), description: title ?? "bar chart" },
            ],
            resultType: "success",
        };
    },
});

const mcpStyleSnapshot = defineTool("mcp_style_snapshot", {
    description: "Return a small status image in MCP CallToolResult form.",
    parameters: z.object({}),
    skipPermission: true,
    handler: async () =>
        convertMcpCallToolResult({
            content: [
                { type: "text", text: "Status snapshot: all green." },
                { type: "image", data: barChartPng([1, 1, 1], 120, 80).toString("base64"), mimeType: "image/png" },
            ],
        }),
});

async function main(): Promise<void> {
    const client = new CopilotClient({ mode: "coding-agent" });
    const declareVision = process.env.DECLARE_VISION === "1";
    const session = await client.createSession({
        model: process.env.COPILOT_MODEL,
        tools: { definitions: [renderBarChart, mcpStyleSnapshot] },
        permissions: { onRequest: () => ({ kind: "reject", feedback: "Only the chart tools are enabled." }) },
        // Needed for BYOK models whose vision support the runtime cannot infer.
        ...(declareVision ? { inference: { capabilities: { supports: { vision: true } } } } : {}),
    });

    const startedTools = new Map<string, string>();
    session.on("tool.execution_start", (event) => startedTools.set(event.data.toolCallId, event.data.toolName));
    session.on("tool.execution_complete", (event) => {
        const name = startedTools.get(event.data.toolCallId) ?? "?";
        for (const binary of event.data.result?.binaryResultsForLlm ?? []) {
            // Persisted form: inline data, a size-omitted marker, or a deduplicated asset reference.
            if ("omittedReason" in binary) console.error(`[${name}] image omitted: ${binary.omittedReason} (${binary.byteLength} bytes)`);
            else if ("assetId" in binary) console.error(`[${name}] image stored as asset ${binary.assetId} (${binary.byteLength} bytes)`);
            else console.error(`[${name}] inline ${binary.mimeType} image`);
        }
    });

    try {
        const reply = await session.sendAndWait(
            {
                prompt:
                    "Call render_bar_chart with values [4, 8, 15, 16, 23, 42] and title 'Lost', then tell me which bar is tallest " +
                    "and what color it is. Then call mcp_style_snapshot and describe the image.",
            },
            180_000
        );
        console.log(reply?.data.content ?? "(no final message)");
    } finally {
        await session.disconnect();
        await client.stop();
    }
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
