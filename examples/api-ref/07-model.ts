// 04-api-reference §4.3 模型配置：listModels / model / inference / setModel / Auto tier / BYOK
import {
    CopilotClient,
    approveAll,
    type NamedProviderConfig,
    type ProviderModelConfig,
} from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });

const models = await client.listModels();
const reasoningCapable = models.filter((m) => m.capabilities?.supports?.reasoningEffort);
console.log(reasoningCapable.map((m) => m.id));

// BYOK：命名 provider 连接 + 模型定义（实验性多 provider 面）
const providers: NamedProviderConfig[] = [
    {
        name: "gateway",
        type: "openai",
        baseUrl: "https://models.example.com/v1",
        apiKey: process.env.MODEL_API_KEY,
    },
];
const byokModels: ProviderModelConfig[] = [
    { provider: "gateway", id: "chat", modelId: "gpt-4o", wireModel: "my-deployment" },
];

const session = await client.createSession({
    model: "gateway/chat", // 选择 ID 采用 provider/id 形式
    inference: {
        providers,
        models: byokModels,
        reasoningEffort: "low",
        allowMultipleToolCalls: true,
    },
    github: { capi: { enabled: false } }, // 只保留 BYOK 目录
    permissions: { onRequest: approveAll },
});

// 运行中切换模型：下一条消息生效，历史保留
await session.setModel("gateway/chat", { reasoningEffort: "high" });
const current = await session.rpc.model.getCurrent();
console.log(current);

// Auto 路由偏好（实验性；只在后续使用 auto 模型的 turn 中生效）
const autoSession = await client.createSession({ model: "auto", permissions: { onRequest: approveAll } });
const tier = await autoSession.setAutoTier("intelligence");
console.log(tier.status);
