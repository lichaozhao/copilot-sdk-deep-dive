# examples/byok — 类型化的 BYOK Provider 配置（SDK v2）

本目录是 `../../12-auth-models.md`「BYOK」一节的配套代码：把常见 provider 的 v2 配置
（`inference.providers` + `inference.models` + `github.capi.enabled: false`）写成带类型的工厂函数，
所有凭据与端点都从环境变量读取，代码里不出现任何密钥。

| 文件 | 内容 |
|---|---|
| `src/providers.ts` | `openAI()`、`azureOpenAI()`（`type: "azure"`）、`anthropic()`、`ollama()`、`foundryLocal()`、`foundryWithEntra(credential)`（`bearerTokenProvider` + 托管身份草图）、`gateway(tenantId)`（自定义 headers）、`cachedBearerTokenProvider()`、`byokSessionOptions()` |
| `src/demo.ts` | 以 `mode: "empty"`、无工具的纯对话方式跑一轮：流式输出、打印 `assistant.usage`、把 `session.error` 中的 `providerErrorParam` 等字段打印出来、演示每轮 `requestHeaders` 与 `models.onListModels` |

## 运行

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖，装一次即可
# 任选一个 provider（只需设置该 provider 用到的变量）
export BYOK_PROVIDER=ollama OLLAMA_MODEL=llama3.1          # 本地 Ollama，无需 key
npm run demo -- "Explain BYOK in one sentence"
```

| `BYOK_PROVIDER` | 必需环境变量 | 可选环境变量 | 关键点 |
|---|---|---|---|
| `openai` | `OPENAI_API_KEY`, `OPENAI_MODEL` | `OPENAI_BASE_URL`（默认 `https://api.openai.com/v1`）, `OPENAI_WIRE_API=responses` | `baseUrl` 需含版本路径；SDK 默认 `wireApi: "completions"`，文档建议 GPT-5 系列用 `"responses"` |
| `azure-openai` | `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT` | `AZURE_OPENAI_API_VERSION`, `AZURE_OPENAI_BASE_MODEL` | `type: "azure"`；`baseUrl` 只写资源主机（或完整 project URL），不要追加 `/openai/v1`；省略 apiVersion 走 GA 无版本 v1 路由；部署名放 `wireModel`，已知基础模型放 `modelId` |
| `anthropic` | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | `ANTHROPIC_BASE_URL` | 始终走 Anthropic Messages API，`wireApi` 不适用 |
| `ollama` | `OLLAMA_MODEL` | `OLLAMA_BASE_URL`（默认 `http://localhost:11434/v1`）, `OLLAMA_MAX_PROMPT_TOKENS`, `OLLAMA_MAX_OUTPUT_TOKENS`, `OLLAMA_SUPPORTS_TOOLS=false` | OpenAI 兼容端点，无 key；`modelProvider: "ollama"` 只影响遥测归因 |
| `foundry-local` | `FOUNDRY_LOCAL_BASE_URL`, `FOUNDRY_LOCAL_MODEL` | — | 端口是动态的，用 `foundry service status` 查看 |
| `foundry-entra` | `FOUNDRY_RESOURCE_URL`, `FOUNDRY_MODEL`，以及 `@azure/identity` 所需的凭据环境（如 `AZURE_TOKEN_CREDENTIALS=ManagedIdentityCredential`、`AZURE_CLIENT_ID`） | — | `bearerTokenProvider` 优先于 apiKey/apiKeyCommand/bearerToken；runtime 每次出站请求前都调用回调、自己不缓存，所以示例做了提前 5 分钟刷新 + 并发合并的缓存；回调失败会让该请求失败，不会回退到静态凭据 |
| `gateway` | `GATEWAY_BASE_URL`, `GATEWAY_MODEL` | `GATEWAY_API_KEY`, `GATEWAY_TENANT_ID` | `headers` 只发给该 provider，适合网关路由/配额键 |

## 设计要点

1. **选择 ID = `<连接名>/<模型 id>`**：`ProviderModelConfig.id` 是 provider 内的本地 id，不能被当成路由前缀，所以示例把 `/` 等字符替换成 `_`，真实模型名放进 `wireModel`。
2. **`github.capi.enabled: false`** 只是让目录里只剩 BYOK 模型；它不会删除会话的 GitHub 身份，也不会关闭 GitHub MCP server 或 OpenTelemetry。
3. **凭据不落盘**：runtime 不持久化 provider 凭据。`resumeSession` 时必须重新传入同样的 `inference.providers` / `inference.models`（回调也要重新注册）。用 `byokSessionOptions(selectionFor(...))` 即可复用。
4. **托管身份**：`TokenCredentialLike` 是 `@azure/identity` `TokenCredential` 的结构化子集，因此本示例不强依赖 Azure SDK；`demo.ts` 只在 `foundry-entra` 时动态 `import("@azure/identity")`。注意：根 README 的 FAQ 仍写着 “BYOK 只支持 key 认证、不支持托管身份”，与 `docs/auth/byok.md`、`docs/setup/azure-managed-identity.md` 及 `types.ts` 中的（experimental）`bearerTokenProvider` 相矛盾，以源码为准。
5. **无工具**：demo 用 `mode: "empty"` + `tools.availableTools: []`，并拒绝一切权限请求，因此只是纯对话，不会在主机上执行任何命令。

## 验证状态

- `src/providers.ts` 与 `src/demo.ts` 已对固定提交 `bfdaceb1` 的 SDK 源码做过 TypeScript 类型检查，无错误。
  其中 `Model`、`ModelCapabilitiesOverride`、`headers` 等类型来自生成的 `rpc.ts`（本地镜像缺失，类型检查时为 `any`），
  这些字段按 `docs/auth/byok.md` 与 CLI 1.0.95 自带 SDK 的类型声明书写。
- 未对真实 provider 端到端执行（需要你自己的账号/密钥，且 v2 SDK 需要 protocol 4 的 runtime）。
