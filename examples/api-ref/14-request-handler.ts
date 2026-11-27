// 04-api-reference §4.1.6 CopilotRequestHandler：观察/改写模型层出站请求（实验性）
import { CopilotClient, CopilotRequestHandler, type CopilotRequestContext } from "@microsoft/copilot-sdk";

class AuditingHandler extends CopilotRequestHandler {
    protected override async sendRequest(request: Request, ctx: CopilotRequestContext): Promise<Response> {
        console.log("model request", ctx.sessionId, ctx.transport, new URL(ctx.url).host);
        return super.sendRequest(request, ctx);
    }
}
const client = new CopilotClient({ mode: "coding-agent", models: { requestHandler: new AuditingHandler() } });
void client;
