/**
 * BYOK 变体：不使用 GitHub 身份，直接调用你自己的 OpenAI 兼容端点。
 *
 *   OPENAI_BASE_URL  必填，例如 https://api.openai.com/v1 或 http://localhost:11434/v1（Ollama）
 *   OPENAI_API_KEY   可选（本地 Ollama 等可不设置）；脚本不会打印它
 *   MODEL            必填，例如 gpt-4.1-mini、llama3.2
 *
 * 运行：npm run byok -- "你的问题"
 */
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
        console.error(`[config] environment variable ${name} is required`);
        process.exit(2);
    }
    return value;
}

const baseUrl = requireEnv("OPENAI_BASE_URL");
const model = requireEnv("MODEL");
const apiKey = process.env.OPENAI_API_KEY;
const prompt = process.argv.slice(2).join(" ") || "Say hello in five words.";

{
    // `await using`（TypeScript >= 5.2，lib 含 ESNext.Disposable）：离开代码块时
    // 先 session[Symbol.asyncDispose]()（= disconnect），再 client[Symbol.asyncDispose]()（= stop）
    await using client = new CopilotClient({
        mode: "coding-agent",
        // 不使用已登录凭据，并忽略 COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN
        github: { useLoggedInUser: false },
    });

    await using session = await client.createSession({
        model,
        // 关闭 Copilot API（CAPI）模型；defaultProvider 要求 capi.enabled=false
        github: { capi: { enabled: false } },
        inference: {
            // 未带 provider 前缀的模型 id 由这个具名连接解析
            defaultProvider: "byok",
            providers: [{ name: "byok", type: "openai", baseUrl, apiKey }],
        },
        // 仅用于演示；生产环境请实现自己的 PermissionHandler
        permissions: { onRequest: approveAll },
    });

    const reply = await session.sendAndWait({ prompt }, 120_000);
    console.log(reply?.data.content ?? "(no assistant message)");
}
process.exit(0);
