// 观察 runtime 发出的模型层 HTTP 请求（实验性 API）：只记录元数据，不记录 headers/正文以免泄露凭据。
import { CopilotClient, CopilotRequestHandler, type CopilotRequestContext } from "@microsoft/copilot-sdk";

class LoggingRequestHandler extends CopilotRequestHandler {
    protected override async sendRequest(request: Request, ctx: CopilotRequestContext): Promise<Response> {
        const started = Date.now();
        const response = await super.sendRequest(request, ctx);
        const path = new URL(request.url).pathname; // 不打印 query，避免带出令牌
        process.stderr.write(
            `[model-http] ${request.method} ${path} -> ${response.status} ` +
                `${Date.now() - started}ms session=${ctx.sessionId ?? "-"} interaction=${ctx.interactionType ?? "-"}\n`
        );
        return response;
    }
}

export const client = new CopilotClient({
    mode: "coding-agent",
    models: { requestHandler: new LoggingRequestHandler() },
    observability: { logLevel: "debug" },
});
