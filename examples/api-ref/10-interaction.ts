// 04-api-reference §4.3 interaction：slash commands / elicitation / ask_user / exit-plan / shell auth
import { CopilotClient, approveAll, createAttributedResult } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });

const session = await client.createSession({
    permissions: { onRequest: approveAll },
    interaction: {
        commands: [
            {
                name: "deploy",
                description: "Deploy the app",
                handler: async ({ args }) => {
                    if (!args) throw new Error("usage: /deploy <env>"); // 错误信息会回传给 CLI
                },
            },
        ],
        onUserInputRequest: async (request) =>
            createAttributedResult(
                { answer: request.choices?.[0] ?? "yes", wasFreeform: false },
                { source: "human_response", responseCapability: "interactive", surface: "sdk", outcome: "prompted_user" }
            ),
        onElicitationRequest: async (context) => {
            console.log(context.message, context.mode);
            return { action: "decline" };
        },
        onExitPlanModeRequest: async (request) => ({
            approved: true,
            selectedAction: request.recommendedAction,
        }),
        onShellAuthenticationRequest: async (request, { signal }) => {
            if (signal.aborted || request.inputKind === "secret") return { action: "cancel" };
            return { action: "accept", value: "yes" };
        },
    },
});

if (session.capabilities.ui?.elicitation) {
    const ok = await session.ui.confirm("Deploy to production?");
    const env = await session.ui.select("Environment", ["staging", "production"]);
    const name = await session.ui.input("Release name", { minLength: 1, maxLength: 40 });
    console.log(ok, env, name);
}
