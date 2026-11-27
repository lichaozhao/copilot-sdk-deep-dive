// 04-api-reference §4.1.4-4.1.7 Canvas / Decisions / AHP host / SessionFs / 结构化 logs
import {
    CopilotClient,
    CanvasError,
    approveAll,
    createCanvas,
    decisionErrorKind,
    type SessionFsProvider,
} from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });

// Canvas（实验性）：声明 + 进程内 handler
const board = createCanvas({
    id: "kanban",
    displayName: "Kanban board",
    description: "Shows the current task board",
    open: async (ctx) => {
        console.log("open", ctx.canvasId);
        return {};
    },
    actions: [
        {
            name: "move_card",
            description: "Move a card to another column",
            inputSchema: { type: "object", properties: { id: { type: "string" } } },
            handler: async (ctx) => {
                if (!ctx.input) throw new CanvasError("bad_input", "input required");
                return { textResultForLlm: "moved", resultType: "success" };
            },
        },
    ],
});
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    canvases: { definitions: [board], requestRenderer: true },
});
await session.log("canvas registered", { level: "info", ephemeral: true });

// Decisions（实验性，需要 runtime 的 DECISIONS_API feature flag）
try {
    const verdict = await client.decisions.yesNo("Is this text a bug report?", "App crashes on start");
    if (!verdict.refused) console.log(verdict.yes, verdict.probability);
} catch (error) {
    console.error("decision failed:", decisionErrorKind(error));
}

// AHP host（实验性）：在 runtime 内托管一个 AHP 监听器
const host = await client.startAhpHost({ localServer: {}, authentication: { mode: "github" } });
console.log(host.url, host.environmentId); // host.token 是机密，不要打印
const { sessions } = await host.listSessions();
console.log(sessions.length);
await host.dispose();

// SessionFs：把会话状态 I/O 路由到宿主（需在 client 级声明 sessionFs）
declare function makeProvider(sessionId: string): SessionFsProvider;
const fsClient = new CopilotClient({
    mode: "empty",
    sessionFs: { initialCwd: "/workspace", sessionStatePath: "/state", conventions: "posix" },
});
const fsSession = await fsClient.createSession({
    tools: { availableTools: [] },
    state: { createSessionFsProvider: (s) => makeProvider(s.sessionId) },
});
console.log(fsSession.sessionId);
