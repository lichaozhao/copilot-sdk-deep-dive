// 04-api-reference §4.2 defineTool / ToolSet / declaration-only tools / setTools / convertMcpCallToolResult
import {
    CopilotClient,
    approveAll,
    convertMcpCallToolResult,
    defineTool,
    ToolSet,
    type ToolResultObject,
} from "@microsoft/copilot-sdk";
import { z } from "zod";

const client = new CopilotClient({ mode: "coding-agent" });

// 带 handler 的工具：SDK 自动执行并回传结果
const lookupOrder = defineTool("lookup_order", {
    description: "Look up an order by id",
    parameters: z.object({ orderId: z.string() }),
    skipPermission: false,
    idempotent: true,
    handler: async ({ orderId }, invocation): Promise<ToolResultObject> => {
        await invocation.reportProgress?.(`looking up ${orderId}`);
        if (invocation.signal?.aborted) {
            return { textResultForLlm: "cancelled", resultType: "rejected" };
        }
        if (!/^\d+$/.test(orderId)) {
            // 给模型一个可读的失败原因（抛异常时模型只能看到通用失败文本）
            return { textResultForLlm: `Invalid order id: ${orderId}`, resultType: "failure" };
        }
        return { textResultForLlm: JSON.stringify({ orderId, status: "shipped" }), resultType: "success" };
    },
});

// 仅声明（无 handler）的工具：由宿主通过 pending-tool RPC 应答
const approvalTool = defineTool("request_manager_approval", {
    description: "Ask a human manager to approve a refund",
    parameters: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] },
});

const session = await client.createSession({
    permissions: { onRequest: approveAll },
    tools: {
        definitions: [lookupOrder, approvalTool],
        availableTools: new ToolSet().addBuiltIn("view").addCustom("*"),
        excludedTools: ["bash"],
    },
});

session.on("external_tool.requested", async (event) => {
    if (event.data.toolName !== "request_manager_approval") return;
    await session.rpc.tools.handlePendingToolCall({
        requestId: event.data.requestId,
        result: { textResultForLlm: "approved", resultType: "success" },
    });
});

// 运行时替换本客户端提供的工具集合（实验性）
await session.setTools([lookupOrder]);

// MCP CallToolResult -> ToolResultObject
const converted = convertMcpCallToolResult({
    content: [{ type: "text", text: "hello" }],
    isError: false,
});
console.log(converted.resultType);
