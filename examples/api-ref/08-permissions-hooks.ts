// 04-api-reference §4.2 / §4.3 权限处理器与 Hooks
import {
    CopilotClient,
    createAttributedPermissionResult,
    type PermissionHandler,
    type SessionHooks,
} from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });

const onRequest: PermissionHandler = async (request, invocation) => {
    switch (request.kind) {
        case "read":
            return { kind: "approve-once" };
        case "shell":
            // 由真人确认的决定可附带归因上下文（Assisted Permissions / 会话恢复时使用）
            return createAttributedPermissionResult(
                { kind: "reject", feedback: "Shell commands need manual review" },
                {
                    source: "human_response",
                    responseCapability: "interactive",
                    surface: "sdk",
                    outcome: "prompted_user",
                }
            );
        default:
            console.log("unhandled permission", request.kind, invocation.requestId);
            return { kind: "user-not-available" };
    }
};

const hooks: SessionHooks = {
    onPreToolUse: async (input) => {
        if (input.toolName === "bash") {
            return { permissionDecision: "deny", permissionDecisionReason: "bash disabled" };
        }
        return undefined;
    },
    onPostToolUseFailure: async (input) => ({ additionalContext: `Tool failed: ${input.error}` }),
    onUserPromptSubmitted: async (input) =>
        input.prompt.includes("rm -rf") ? { decision: "block", reason: "dangerous" } : undefined,
    onAgentStop: async (input) =>
        input.stopHookActive ? undefined : { decision: "block", reason: "Run the tests before stopping." },
};

const session = await client.createSession({
    permissions: { onRequest, mode: "manual" },
    hooks: { handlers: hooks },
});
console.log(session.permissionModeResult);
