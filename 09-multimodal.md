# 09 · 多模态：图片输入、图片理解、图片生成与图片类工具结果（Part 7）

> 适用版本：`@microsoft/copilot-sdk` 2.0.3-preview.5（runtime 1.0.116-5，protocol 4），源码固定在提交 [`bfdaceb1`][repo]。Probe 证据来自本地 runtime 1.0.95（protocol 3，BYOK chat-completions + mock 模型，未登录），**在 runtime 1.0.116-5 / protocol 4 上可能不同**。证据标签与 07-web-search.md 相同。

## 7.0 先分清五个层次

“SDK 支持多模态吗？”这个问题必须拆成五层回答，否则很容易把“模型能看图”误当成“SDK 能生成图”。

```mermaid
flowchart TB
    L1["① 模型原生多模态<br/>模型能否理解图片（vision）"]
    L2["② SDK 消息协议<br/>attachments: file / blob / ...；工具结果 binaryResultsForLlm"]
    L3["③ 运行时工具<br/>view 读图、image_generation（opt-in）、截图类 MCP 工具的图片处理"]
    L4["④ 外部图像生成 API<br/>OpenAI Images / Azure OpenAI，经自定义工具调用"]
    L5["⑤ MCP 图片工具<br/>MCP Server 返回 image 内容块"]
    L2 --> L1
    L3 --> L1
    L5 --> L3
    L4 -. 自定义工具 .-> L2
```

| 层 | 谁负责 | SDK 中的入口 | 关键限制 | 证据 |
|---|---|---|---|---|
| ① 模型原生多模态 | 模型 / provider | 选择模型；`client.listModels()` 查看 `capabilities.supports.vision` 与 `limits.vision.*`；BYOK 用 `inference.capabilities` 声明 | 非视觉模型看不到图片 | **Documented** [image-input.md L477-L488][doc-image-caps] |
| ② SDK 消息协议 | SDK + runtime | `MessageOptions.attachments`（`file` / `directory` / `selection` / `blob` / 扩展上下文）；`ToolResultObject.binaryResultsForLlm` | 格式 PNG/JPEG/WebP/GIF；超限自动缩放或跳过 | **Verified** [types.ts L3375-L3403][types-attachments]、[L676-L705][types-toolresult] |
| ③ 运行时工具 | runtime | 内置 `view` 可读图片；`tools.imageGeneration` 打开内置 `image_generation`（实验性） | 图片生成仅限 Copilot 认证，**BYOK 不支持** | **Verified** [types.ts L1000-L1034][types-imagegen] |
| ④ 外部图像生成 API | 应用 | `defineTool("generate_image", …)` 调 OpenAI / Azure OpenAI | 密钥、计费、内容策略、存储由应用负责 | 第三方文档（7.7） |
| ⑤ MCP 图片工具 | MCP Server + runtime | `mcp.servers` | 图片进入模型上下文同样受视觉能力与大小限制 | **Verified (Artifact 1.0.95)** + **Inferred** |

## 7.1 图片输入（层 ②）

| 维度 | 内容 |
|---|---|
| **What** | 在 `session.send` / `sendAndWait` 的 `attachments` 中附带图片：`{ type: "file", path, displayName? }` 由 runtime 从磁盘读取；`{ type: "blob", data(base64), mimeType, displayName? }` 由应用直接提供数据。 |
| **Why** | 截图问答、UI 走查、图表理解、设计稿比对等。 |
| **How** | 见下方代码与 `examples/multimodal/src/image-input.ts`。 |
| **Internals** | runtime 读取文件 → 识别图片 → base64 → 必要时按模型限制缩放 → 作为 `image_url` 内容块发给模型。**Documented** [image-input.md L3-L34][doc-image-overview]。1.0.95 探针（BYOK chat-completions）中，`file` 与 `blob` 两种附件都被发送为 OpenAI `image_url` data-URI 内容块。**Verified (Probe 1.0.95)** |
| **Limitations** | 只发送 PNG、JPEG、WebP、GIF；其他格式（BMP、TIFF）不发送，模型只收到一条“图片被省略”的说明；SVG 作为文本处理；超出尺寸/大小限制会被缩放或降质，仍超限则跳过。**Documented** [image-input.md L461-L475][doc-image-formats]、[L524-L534][doc-image-tips]、[README L1122][readme-image] |
| **Best Practices** | 发送前检查模型视觉能力与 `supported_media_types`、`max_prompt_images`、`max_prompt_image_size`；本地嗅探文件头而不是只看扩展名；`file` 附件用绝对路径；内存中的截图用 `blob`；单条消息图片数不超过 `max_prompt_images`。 |
| **Example** | 下方代码；完整版 `examples/multimodal/src/image-input.ts`（`npm run image-input`，自动生成示例 PNG 并以 `file` 与 `blob` 各发送一次）。 |
| **Source** | [MessageOptions.attachments][types-attachments]、[image-input.md][doc-image-overview]、[README Image Support][readme-image]。 |

```typescript
import { readFileSync } from "node:fs";
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const model = process.env.COPILOT_MODEL;
const info = (await client.listModels()).find((m) => m.id === model)?.capabilities;
if (info?.supports?.vision === false) throw new Error(`${model} cannot see images`);

const session = await client.createSession({ model, permissions: { onRequest: approveAll } });

// 1) file：runtime 读盘、转码、缩放
await session.sendAndWait({
    prompt: "Describe this chart.",
    attachments: [{ type: "file", path: "/abs/path/chart.png", displayName: "chart.png" }],
});

// 2) blob：应用提供 base64 + MIME
const png = readFileSync("/abs/path/chart.png");
await session.sendAndWait({
    prompt: "Same chart again — list the bar heights.",
    attachments: [{ type: "blob", data: png.toString("base64"), mimeType: "image/png", displayName: "inline" }],
});
```

**能力字段**（与 1.0.95 自带的 protocol-3 生成类型一致，**Verified (Artifact 1.0.95)**；文档见 [image-input.md L477-L488][doc-image-caps]）：

| 字段 | 含义 |
|---|---|
| `capabilities.supports.vision` | 是否接受图片输入 |
| `capabilities.limits.vision.supported_media_types` | 接受的 MIME 类型 |
| `capabilities.limits.vision.max_prompt_images` | 单次提示最多图片数 |
| `capabilities.limits.vision.max_prompt_image_size` | 单图最大字节数 |

**与图片输入相关的其他事实**：

- 内置 `view` 工具可直接读取图片（模型可以自己“看”工作区里的图片），其描述为“Images return base64 data and MIME type”。**Documented** [README L1122][readme-image]、**Verified (Probe 1.0.95)**（`tools.list` 描述符）。
- 使用自定义 `sessionFs` 时，SDK 侧二进制读写上限为 `((64 MiB − 1024) / 4) × 3 = 50,330,880` 字节（`MAX_BINARY_BYTES`）。**Verified** [sessionFsProvider.ts L16-L17][sessionfs-limit]。附件读取是否经由 `sessionFs.readFileBytes`：**Inferred**（sessionFs 承载会话范围的文件 I/O）。
- 模型请求失败（4xx）时，`ModelCallFailureRequestFingerprint` 提供 `imagePartCount`、`imageBytes`、`imagePartsMissingMediaType`（“缺少媒体类型的图片会被严格的 provider 拒绝”）等内容无关的诊断字段。**Verified** [session-events.ts L10430-L10456][se-fingerprint]
- 发布说明中与图片输入相关的行为：被拒绝的图片不再“毒化”后续会话（1.0.62）；视觉被策略禁用时给出处理建议（1.0.63）；provider 拒绝图片数量/大小时自动去图重试、优先保留用户图片（1.0.85）；Anthropic 请求超限时先降采样（1.0.92）；附件中的图片与 PDF 在恢复会话后仍保留（1.0.64）。**Verified (Artifact 1.0.95 changelog.json)**

## 7.2 图片理解（层 ①）

| 维度 | 内容 |
|---|---|
| **What** | 图片理解完全由模型完成；SDK/runtime 只负责把图片按 provider 线协议送达。 |
| **Why** | 了解边界：SDK 不做 OCR、不做图像预处理（缩放除外），也不会在模型不支持视觉时“替你看图”。 |
| **How** | Copilot 托管模型：选择支持视觉的模型即可。BYOK：runtime 不认识的模型 ID 会退回安全默认值，需显式声明 `inference.capabilities: { supports: { vision: true } }`（或在 `inference.models[].capabilities` 中为某个 BYOK 模型声明）。**Verified** [types.ts L3892][types-inference-caps]、[L3343-L3346][types-providermodel-caps] |
| **Internals** | 1.0.95 探针：会话未声明视觉时，自定义工具返回的图片不会发给模型；声明后才发送。**Verified (Probe 1.0.95)**。runtime 字符串 “Model does not support vision, skipping image processing” / “Model limits not defined, skipping image processing”。**Verified (Artifact 1.0.95)** |
| **Limitations** | `ModelCapabilitiesOverride` 等类型来自生成的 rpc.ts（镜像缺失），本书类型检查对其字段不做校验；字段名以官方文档与 1.0.95 自带类型为准。 |
| **Best Practices** | 不要对不支持视觉的模型虚报 `vision: true`（只会浪费 token 或触发 400）；图片 token 成本高，能用文本（DOM 快照、表格数据）就不用截图。 |
| **Example** | 7.1 代码中的 `listModels()` 视觉检查；7.4 代码中的 `inference.capabilities` 声明（`DECLARE_VISION=1 npm run tool-result`）。 |
| **Source** | [image-input.md 视觉能力][doc-image-caps]、[InferenceOptions.capabilities][types-inference-caps]、[ProviderModel capabilities][types-providermodel-caps]。 |

## 7.3 图片生成：运行时内置 `image_generation`（层 ③，实验性）

| 维度 | 内容 |
|---|---|
| **What** | runtime 自带的实验性 `image_generation` 工具，由会话选项 `tools.imageGeneration` 打开，使用 Copilot 托管的图像模型生成或编辑图片。 |
| **Why** | 零外部依赖：无需第三方密钥、自动遵循 Copilot 的策略、权限与可选水印。 |
| **How** | `createSession({ tools: { imageGeneration: { enabled: true, watermark?, saveToDisk? } } })`，GitHub（Copilot）认证（7.3.1、7.3.4）。 |
| **Internals** | 选项透传到 `session.create`；runtime 在会话工具初始化时配置 Copilot image service，失败则工具缺席（7.3.3）；工具参数与错误码见 7.3.2。**Verified** + **Verified (Probe 1.0.95)** + **Verified (Artifact 1.0.95)** |
| **Limitations** | 实验性 API；仅 Copilot 认证 + 有图像模型权限的账户，**BYOK 不支持**；不持久化（恢复时重新提供）；内置工具使用的权限 kind 未文档化（**Unknown**）；`empty` 模式需在 `tools.availableTools` 中显式放行 `builtin:image_generation`（**Inferred** 自 `empty` 模式规则）。 |
| **Best Practices** | 首轮后用 `session.rpc.tools.getCurrentMetadata()` 确认 `image_generation` 存在，不存在则降级到 7.7 的外部 API 工具；生产开启 `watermark`；按错误码决定是否提示用户而非自动重试。 |
| **Example** | 7.3.4；`examples/multimodal/src/builtin-image-gen.ts`（`npm run builtin-image -- "<提示词>"`）。 |
| **Source** | [ImageGenerationConfig][types-imagegen]、[client.ts 线上映射][client-imagegen-wire]、[v2-breaking-changes.md L197][doc-v2-197]、[content-provenance.md][doc-provenance]；Artifact：runtime 1.0.95 `image_generation.rs` 字符串；Probe：补充探针 probe-adv（Runtime 1.0.95，方法见 [examples/runtime-probe](examples/runtime-probe/)）。 |

### 7.3.1 配置与语义

`tools.imageGeneration?: ImageGenerationConfig`（**Verified** [types.ts L1000-L1034][types-imagegen]）：

| 字段 | 语义（意译自源码注释） |
|---|---|
| `enabled` | 通过“已授权的 Copilot 图像模型”开启图片生成；`false` 关闭；创建与冷恢复时缺省为关闭，常驻恢复时保留原值；**不持久化**，runtime 重启后需重新提供；策略、权限、离线模式、工具过滤器仍然生效；**BYOK 图片生成不受支持**。 |
| `watermark` | 在生成/编辑的图片上加可见的 “Made with AI” 标签；覆盖用户的 `imageGenerationWatermark` 偏好（默认 false）；冷恢复需重新提供；不会开启图片生成，也不强制企业策略。 |
| `saveToDisk` | 实验性：把图片保存到会话状态目录的 `images` 文件夹，并在工具结果中以 `saved_to:` 行告诉模型路径；默认 `true`；子代理继承父值；保存失败仍返回图片；没有本地会话状态目录的会话不会保存。 |

- 线上映射：`session.create` 的 `tools.imageGeneration` 直接透传。**Verified** [client.ts L2730][client-imagegen-wire]；v1 的顶层 `imageGeneration` 在 v2 中移到 `tools.imageGeneration`。**Documented** [v2-breaking-changes.md L197][doc-v2-197]
- 内容溯源文档：SDK 会话默认关闭图片生成；`watermark` 只添加可见标签；**BYOK provider 不支持图片生成**；C2PA 元数据来自图像模型提供方，不要剥离。**Documented** [content-provenance.md L23-L37][doc-provenance]
- CLI 1.0.95 的会话创建映射为 `imageGeneration: { enabled: t.imageGeneration?.enabled ?? false }`。**Verified (Artifact 1.0.95)**（cli-main.js）

### 7.3.2 工具契约（Artifact 1.0.95，语义为 Inferred）

runtime 1.0.95 的 `src/runtime/src/tools/image_generation.rs`（及 `image_generation/sources.rs`）中可见：

| 项 | 内容 |
|---|---|
| 参数 | `prompt`（必填，非空，≤ 32000 字符）、`size`（`auto` / `1024x1024` / `1536x1024` / `1024x1536`）、`quality`（`auto` / `low` / `medium` / `high`，描述 “Higher quality may cost more.”）、可选 `input_images`（1–16 张，每张为 `image_id` 或文件路径；PNG/JPEG/WebP；编码后的编辑请求 ≤ 32 MiB） |
| 编辑模式 | “Send the selected input images and prompt to the image model to create an edited or reference-based image.” |
| 错误码 | `image_generation_unavailable`、`_model_policy`、`_access_denied`、`_rate_limited`、`_timeout`、`_invalid_arguments`、`_invalid_prompt`、`_invalid_size`、`_invalid_quality`、`_invalid_inputs`、`_invalid_input_image`、`_input_unavailable`、`_request_too_large`、`_request_failed`、`_invalid_response`、`_operation_unavailable`、`_authorization_changed`、`_session_unavailable`、`_configuration_failed`、`_discovery_failed`、`_permission_failed`、`_permission_invalid`、`_processing_failed` |
| 错误文案中的指导 | 多处写有 “Do not retry automatically” / “Do not retry with another chat model” |
| 其他标识 | `image_generation_consent`、`image_generation_availability`、`image_generation_authorization`、`/imageGeneration/enabled`、`/imageGenerationPreview` |

参数域与 OpenAI GPT Image API 的标准尺寸、质量取值、32000 字符提示上限一致（见 7.7），推测内置工具背后是 Copilot 托管的 GPT Image 系列模型。**Inferred**

### 7.3.3 事件与输出

- 159 种会话事件中没有专门的“图片已生成”事件。**Verified**（事件索引）。观察方式：`tool.execution_start`（`toolName === "image_generation"`）记下 `toolCallId`，在对应的 `tool.execution_complete` 中读取 `success`、`error.code/message`、`result.content`（含 `saved_to:` 行）与 `result.binaryResultsForLlm`。
- `tool.execution_complete.data.toolUsage`（实验性）描述“由 runtime 自有、单独计量的工具操作”的权威用量，含 `imageTokens` 明细；内置图片生成是否填充它：**Inferred**。**Verified** [session-events.ts L11663-L11729][se-toolusage]
- 1.0.95 补充探针：BYOK 会话（未登录）传入 `imageGeneration: { enabled: true }` 后，模型请求的工具清单中**没有** `image_generation`。**Verified (Probe 1.0.95)**——与 “BYOK image generation is not supported” 一致。
- 同一探针的 runtime 进程日志（探针隔离 `COPILOT_HOME` 下的 `logs/process-*.log`）在工具初始化阶段记录了一条 WARNING：图片生成不可用，原因是无法配置 Copilot image service（缺少 Copilot image-service 凭据）；该会话持久化的 `events.jsonl` 中没有任何 `session.warning` / `session.error` 事件。**Verified (Probe 1.0.95)**。由此推断：内置 `image_generation` 的可用性在**会话工具初始化时**按 Copilot 认证凭据决定，不可用时只写日志、工具直接缺席，而不是在模型调用时报错。**Inferred**——排查“开了 `imageGeneration` 却没有工具”时，先看 runtime 日志，并用 `session.rpc.tools.getCurrentMetadata()`（首轮之后）确认工具是否存在。

### 7.3.4 示例

`examples/multimodal/src/builtin-image-gen.ts`（GitHub 认证）：

```typescript
const session = await client.createSession({
    model: process.env.COPILOT_MODEL,
    tools: { imageGeneration: { enabled: true, watermark: true, saveToDisk: true } },
    permissions: { onRequest: imageOnlyPolicy }, // 只批准 toolName === "image_generation" 的请求（权限 kind 未文档化）
});

const calls = new Set<string>();
session.on("tool.execution_start", (e) => { if (e.data.toolName === "image_generation") calls.add(e.data.toolCallId); });
session.on("tool.execution_complete", (e) => {
    if (!calls.has(e.data.toolCallId)) return;
    if (!e.data.success) return console.error(e.data.error?.code, e.data.error?.message);
    const saved = (e.data.result?.content ?? "").split("\n").filter((l) => l.startsWith("saved_to:"));
    console.log(saved);
});
```

## 7.4 图片作为工具结果（层 ②③）

| 维度 | 内容 |
|---|---|
| **What** | 自定义工具返回 `ToolResultObject.binaryResultsForLlm: [{ data(base64), mimeType, type: "image" \| "resource", description? }]`。**Verified** [types.ts L676-L705][types-toolresult] |
| **Why** | 让模型“看到”工具产物：截图、图表、渲染结果、缩略图。 |
| **How** | 直接构造，或把 MCP `CallToolResult` 交给 `convertMcpCallToolResult`：`text` 块拼接为 `textResultForLlm`；`image` 块成为 `type: "image"`；`resource` 块的 `text` 并入文本、`blob` 成为 `type: "resource"`（缺 MIME 时用 `application/octet-stream`，`description` 为 URI）；`isError` → `resultType: "failure"`。**Verified** [types.ts L768-L820][types-convert] |
| **Internals** | 1.0.95 探针（BYOK chat-completions）：视觉能力未知时图片**不转发**；会话声明 `supports.vision = true` 后，在工具消息之后追加一条包含文本与 `image_url` 的 user 消息。**Verified (Probe 1.0.95)** |
| **持久化** | 事件中的 `binaryResultsForLlm` 为 `PersistedBinaryResult`：内联数据、省略标记（`omittedReason`：`too_large` / `asset_unavailable` / `unsupported_format`，带 `byteLength`）或资产引用（`assetId` 指向内容寻址的 `session.binary_asset` 事件，如 `sha256:…`）。**Verified** [L1245][se-persisted]、[L947-L954][se-omitted]、[L11202-L11289][se-binary-types]、[L12577-L12618][se-binary-asset]。另有 `result.contents` 中的 `image` 内容块。**Verified** [L11365-L11378][se-content-image] |
| **大小上限** | 线协议 `tools.maxInlineBinaryBytes` 只能经原始 RPC 设置（**Verified** [v2-breaking-changes.md L335][doc-v2-335]），1.0.95 的 protocol-3 schema 注明默认 10 MB。**Verified (Artifact 1.0.95)** |
| **Limitations** | 每张图都会进入后续轮次的上下文（1.0.64 起工具图片在后续轮次与恢复后仍对模型可见），成本累积；超大图片会被降采样（1.0.74）；图片过多时优先保留用户图片（1.0.85）。**Verified (Artifact 1.0.95 changelog.json)** |
| **Best Practices** | 返回压缩后的 JPEG/PNG 缩略图而非原图；同时在 `textResultForLlm` 中给出关键数字；BYOK 显式声明视觉能力；对外部来源的图片同样视为不可信内容（图片里也可以“写”提示注入）。 |
| **Example** | 下方代码；完整版 `examples/multimodal/src/image-tool-result.ts`（`DECLARE_VISION=1 npm run tool-result`）。 |
| **Source** | [ToolResultObject][types-toolresult]、[convertMcpCallToolResult][types-convert]、[PersistedBinaryResult][se-persisted]、[omittedReason][se-omitted]、[binary 类型][se-binary-types]、[session.binary_asset][se-binary-asset]、[v2-breaking-changes.md L335][doc-v2-335]。 |

示例 `examples/multimodal/src/image-tool-result.ts`（无依赖 PNG 编码器 `png.ts` 生成柱状图）：

```typescript
import { convertMcpCallToolResult, defineTool, type ToolResultObject } from "@microsoft/copilot-sdk";
import { z } from "zod";
import { barChartPng } from "./png.js";

const renderBarChart = defineTool("render_bar_chart", {
    description: "Render numbers as a bar chart image so you can look at it.",
    parameters: z.object({ values: z.array(z.number().min(0)).min(1).max(12), title: z.string().max(80).optional() }),
    skipPermission: true,
    handler: async ({ values, title }): Promise<ToolResultObject> => {
        const png = barChartPng(values);
        return {
            textResultForLlm: `Rendered ${values.length} bars as a ${png.length}-byte PNG (480x320).`,
            binaryResultsForLlm: [{ type: "image", mimeType: "image/png", data: png.toString("base64"), description: title ?? "bar chart" }],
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

const session = await client.createSession({
    tools: { definitions: [renderBarChart, mcpStyleSnapshot] },
    // BYOK 且 runtime 不认识该模型时：
    inference: { capabilities: { supports: { vision: true } } },
});
session.on("tool.execution_complete", (e) => {
    for (const b of e.data.result?.binaryResultsForLlm ?? []) {
        if ("omittedReason" in b) console.warn(`image omitted: ${b.omittedReason}`);     // too_large / unsupported_format ...
        else if ("assetId" in b) console.log(`stored as asset ${b.assetId}`);
    }
});
```

## 7.5 文件附件（通用）

| 维度 | 内容 |
|---|---|
| **What** | `MessageOptions.attachments` 支持 `file`、`directory`、`selection`、`blob` 与扩展上下文五类附件。**Verified** [types.ts L3375-L3403][types-attachments] |
| **Why** | 把文件、目录、选区或内存数据作为结构化上下文随消息交给 runtime，而不是手工拼进提示词。 |
| **How** | `session.send({ prompt, attachments: [...] })`；兼容性文档把 `file`（图片自动编码与缩放）与 `directory`（目录上下文）列为已支持特性。**Documented** [compatibility.md L29-L30][doc-compat-attach] |
| **Internals** | 图片附件走 7.1 的视觉流程；Anthropic provider + `inference.enableCitations` 时文件附件以 `document` 块发送（见下）。非图片 `file` 附件在 runtime 内如何处理（内联全文、截断或仅给路径）：**Unknown**。 |
| **Limitations** | `file`/`directory` 路径由 runtime 读取，必须在 runtime 所在环境可访问；远程或沙箱 runtime 下路径语义不同（见 05-session-context.md 的 `sessionFs`）。 |
| **Best Practices** | 用绝对路径；内存数据用 `blob` 并给出准确 `mimeType`；大文件先摘要或分片，避免一次性塞满上下文。 |
| **Example** | `examples/multimodal/src/image-input.ts`（`file` + `blob`）；下方列表中的 PDF 引用示例。 |
| **Source** | [types.ts L3375-L3403][types-attachments]、[README File Attachments][readme-file-attach]、[citations.md L689-L726][doc-citations-pdf]。 |

| 附件类型 | 形状 | 用途 | 证据 |
|---|---|---|---|
| `file` | `{ type: "file", path, displayName? }` | 任意文件；图片会被识别并按视觉流程处理 | **Verified** [types.ts L3375-L3403][types-attachments] |
| `directory` | `{ type: "directory", path, displayName? }` | 目录上下文 | 同上 |
| `selection` | `{ type: "selection", filePath, displayName, selection?: {start,end}, text? }` | 编辑器选区 | 同上 |
| `blob` | `{ type: "blob", data, mimeType, displayName? }` | 内存数据；不仅是图片，例如 `application/pdf` | 同上 |
| 扩展上下文 | `ExtensionContextAttachment` | 扩展贡献的结构化上下文 | 同上 |

- PDF 与引用：开启 `inference.enableCitations` 且使用 Anthropic provider 时，文件附件以 `document` 块发送并开启引用，官方示例用 `blob` + `application/pdf`。**Documented** [citations.md L689-L726][doc-citations-pdf]
- CLI 的 `--attachment <path>` 支持“图片或原生文档”，仅非交互模式。**Documented (CLI 1.0.95 help)**
- 内置 `ask_user` 在支持时可以接收用户回传的图片（`imageAttachmentConstraints`：允许的 MIME、单图最大字节、数量；GIF/WebP 每边不超过 2000 像素）。**Verified** [session-events.ts L15372-L15406][se-askuser-images]

## 7.6 MCP 图片工具（层 ⑤）

| 维度 | 内容 |
|---|---|
| **What** | runtime 托管的 MCP Server 在 `CallToolResult.content` 中返回 `image` 块（例如 Playwright MCP 的 `browser_take_screenshot`）。 |
| **Why** | 复用现成的截图、图表、图像处理 Server，应用无需自己处理图片编码与传输。 |
| **How** | 无需 SDK 代码：在 `mcp.servers` 中配置即可；图片由 runtime 处理后再决定是否送给模型。若你在**自定义工具**里自己调用 MCP 客户端，用 `convertMcpCallToolResult` 转换。 |
| **Internals** | runtime 对 `playwright-browser_take_screenshot` 有专门处理（“Adding images using Playwright params fallback strategy”、视觉检查、图片上传准备）。**Verified (Artifact 1.0.95)**。发布说明：0.0.406 MCP 工具响应包含结构化内容（图片、资源）；1.0.22 改进来自 MCP 与扩展工具的大图处理。**Verified (Artifact 1.0.95 changelog.json)**。除截图外的 MCP 图片是否走相同的视觉门控：**Inferred**。 |
| **Limitations** | 图片 token 成本；MCP Server 可能返回超大或大量图片。 |
| **Best Practices** | 优先使用能控制图片输出的 Server 选项：Playwright MCP 的 `--image-responses allow\|omit\|only`（**Documented (第三方)** [Playwright MCP README][pw-mcp]）；Brave Search MCP 2.x 已移除图片搜索结果中的 base64 数据以节省上下文（**Documented (第三方)** [Brave MCP README][brave-mcp]）。 |
| **Example** | 08-browser-computer-use.md 6.2.3 的 Playwright MCP 配置（`examples/browser/src/playwright-mcp.ts`，`browser_take_screenshot` 已在安全子集中）；自定义工具内转换 MCP 结果见 7.4 的 `mcp_style_snapshot`。 |
| **Source** | [Playwright MCP README][pw-mcp]、[convertMcpCallToolResult][types-convert]；Artifact：runtime 1.0.95 字符串与 changelog.json。 |

## 7.7 外部图像生成 API（层 ④）

当会话是 BYOK、账户没有 Copilot 图像模型权限、或需要指定供应商/区域/合规条款时，用自定义工具调用外部 API。

### 7.7.1 API 形状（来自官方文档，仅保留本例用到的字段）

| 项 | OpenAI Images API | Azure OpenAI（GPT image 部署） |
|---|---|---|
| 端点 | `POST https://api.openai.com/v1/images/generations` | `POST https://<resource>.openai.azure.com/openai/deployments/<deployment>/images/generations?api-version=<version>`（示例版本 `2025-04-01-preview`） |
| 认证 | `Authorization: Bearer <key>` | `api-key: <key>`（官方建议生产使用 Microsoft Entra ID / 托管身份） |
| 主要参数 | `model`、`prompt`（≤ 32000 字符）、`n`（1–10）、`size`（标准 `1024x1024` / `1536x1024` / `1024x1536`，支持的模型可用 `auto`）、`quality`（`low`/`medium`/`high`/`auto`，部分新模型另有 `xhigh`/`max`）、`output_format`（`png`/`jpeg`/`webp`…） | `prompt`、`n`（1–10）、`size`（GPT-image-1 系列为 `1024x1024`/`1024x1536`/`1536x1024`）、`quality`（`low`/`medium`/`high`）、`output_format` |
| 返回 | `data[].b64_json`（GPT image 模型总是返回 base64，`response_format` 不适用） | `data[].b64_json` |
| 模型状态 | API 参考注明 `gpt-image-1` 已于 2026-10-23 停用，建议改用 `gpt-image-2.5-sunburst` 或 `gpt-image-2.5-flare` | GPT-image-1/1.5 为受限访问；`dall-e-3` 已于 2026-03-04 退役 |
| 文档 | [OpenAI Create image][openai-images]、[Image generation guide][openai-imagegen] | [Azure OpenAI image generation how-to][azure-imagegen] |

### 7.7.2 架构与实现

```mermaid
sequenceDiagram
    participant M as 模型（任意，含 BYOK）
    participant R as runtime
    participant S as SDK 应用（generate_image）
    participant A as OpenAI / Azure OpenAI
    participant FS as 本地存储
    M->>R: generate_image {prompt, size?, quality?}
    R->>S: permission.requested kind=custom-tool（计费操作，需审批）
    S-->>R: approve-once（预算内）
    R->>S: external_tool.requested
    S->>A: POST images/generations（超时 180s，redirect:error）
    A-->>S: data[0].b64_json
    S->>FS: 写入 <sha256>.png
    S-->>M: "saved_to: …"（可选附带图片给视觉模型）
```

核心代码（完整见 `examples/multimodal/src/external-image-gen.ts`）：

```typescript
export function openAiBackend(): ImageBackend {
    const apiKey = requireEnv("OPENAI_API_KEY");
    const model = process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2.5-flare"; // gpt-image-1 已停用（OpenAI API 参考）
    return {
        name: `openai:${model}`,
        generate: ({ prompt, size, quality, signal }) =>
            postImages("https://api.openai.com/v1/images/generations", { Authorization: `Bearer ${apiKey}` },
                { model, prompt, size, quality, n: 1, output_format: "png" }, signal),
    };
}

export function azureOpenAiBackend(): ImageBackend {
    const endpoint = requireEnv("AZURE_OPENAI_ENDPOINT").replace(/\/+$/, "");
    const deployment = requireEnv("AZURE_OPENAI_IMAGE_DEPLOYMENT");
    const apiVersion = process.env.AZURE_OPENAI_API_VERSION ?? "2025-04-01-preview";
    const url = `${endpoint}/openai/deployments/${encodeURIComponent(deployment)}/images/generations?api-version=${encodeURIComponent(apiVersion)}`;
    return {
        name: `azure:${deployment}`,
        generate: ({ prompt, size, quality, signal }) =>
            postImages(url, { "api-key": requireEnv("AZURE_OPENAI_API_KEY") },
                { prompt, size: size === "auto" ? "1024x1024" : size, quality: quality === "auto" ? "medium" : quality, n: 1, output_format: "png" },
                signal),
    };
}
```

工具层要点：会话级配额（默认 5 张）、`invocation.signal` + 180 秒超时、`redirect: "error"`、按状态码给模型可执行的失败说明（400 改写提示、401/403 配置问题、429 不自动重试）、以内容哈希命名落盘、`RETURN_IMAGE_TO_MODEL=1` 时才把图片回传给视觉模型、`toolTelemetry` 记录后端与字节数。

| 维度 | 内容 |
|---|---|
| **What** | 自定义工具 `generate_image` 在应用进程内调用 OpenAI Images API 或 Azure OpenAI 图像部署，把图片以内容哈希命名落盘，并把路径（可选连同图片）返回给模型。 |
| **Why** | 内置 `image_generation` 在 BYOK 下不可用且受 Copilot 账户权限约束；外部 API 可自选供应商、区域、模型、配额与合规条款。 |
| **How** | `IMAGE_PROVIDER=openai`（`OPENAI_API_KEY`、可选 `OPENAI_IMAGE_MODEL`）或 `IMAGE_PROVIDER=azure`（`AZURE_OPENAI_ENDPOINT`、`AZURE_OPENAI_API_KEY`、`AZURE_OPENAI_IMAGE_DEPLOYMENT`、可选 `AZURE_OPENAI_API_VERSION`）；`createImageTool({ backend: backendFromEnv(), ... })` 注册到 `tools.definitions`。 |
| **Internals** | 标准自定义工具链路：`custom-tool` 权限 → `external_tool.requested` → handler → HTTPS → 落盘 → `ToolResultObject`（`RETURN_IMAGE_TO_MODEL=1` 时附 `binaryResultsForLlm`）。**Verified**（链路见 06-tool-system.md）。 |
| **Best Practices** | 即上文“工具层要点”：会话配额、超时、`redirect: "error"`、按状态码给出可执行的失败说明、哈希命名、按需回传图片、权限回调中展示提示词供人确认。 |
| **Example** | `examples/multimodal/src/external-image-gen.ts`（`IMAGE_PROVIDER=openai OPENAI_API_KEY=… npm run external-image -- "<提示词>"`）。 |
| **Source** | [OpenAI Create image][openai-images]、[OpenAI Image generation guide][openai-imagegen]、[Azure OpenAI image generation][azure-imagegen]、[ToolResultObject][types-toolresult]。 |
| **Limitations** | 计费与配额、内容策略拒绝、生成耗时（官方提示通常 10–30 秒级）由供应商决定；图片与提示词离开你的边界。 |
| **安全** | 密钥只从环境变量读取、不写日志；提示词可能被网页/文档中的注入操纵——生成前可在权限回调中展示提示词让人确认；输出图片保存到受控目录，不覆盖（哈希命名）；需要溯源时自行添加 C2PA 或可见标签（SDK 不为文件加溯源，**Documented** [content-provenance.md][doc-provenance-files]）。 |
| **推荐场景** | BYOK 部署；需要指定区域/合规条款的企业；需要批量或可审计的生成流水线。 |

## 7.8 选型速查

| 需求 | 方案 | 认证 | BYOK |
|---|---|---|---|
| 让模型看用户上传的图片 | `attachments`（file / blob） | 任意 | ✅（需视觉模型；必要时声明 `supports.vision`） |
| 让模型看工具产物（截图、图表） | `binaryResultsForLlm` / `convertMcpCallToolResult` | 任意 | ✅（同上） |
| 让模型读取工作区里的图片 | 内置 `view` | 任意 | ✅（视觉模型） |
| 生成图片（最省事） | `tools.imageGeneration` | Copilot（GitHub） | ❌ **Unsupported** |
| 生成图片（可控 / BYOK） | 自定义 `generate_image` → OpenAI / Azure OpenAI | 第三方密钥 | ✅ |
| 第三方 MCP 返回图片 | `mcp.servers` + Server 侧图片开关 | 视 Server | ✅ |

## 本章源码索引

| 主题 | 位置 |
|---|---|
| `MessageOptions.attachments` | [types.ts L3375-L3403][types-attachments] |
| `ToolBinaryResult` / `ToolResultObject` | [types.ts L676-L705][types-toolresult] |
| `convertMcpCallToolResult` | [types.ts L768-L820][types-convert] |
| `ImageGenerationConfig` | [types.ts L1000-L1034][types-imagegen] |
| `inference.capabilities` / BYOK 模型 `capabilities` | [types.ts L3892][types-inference-caps]、[L3343-L3346][types-providermodel-caps] |
| `tools.imageGeneration` 线上映射 | [client.ts L2730][client-imagegen-wire] |
| sessionFs 二进制上限 | [sessionFsProvider.ts L16-L17][sessionfs-limit] |
| 持久化的二进制结果 / 省略原因 / 资产事件 | [session-events.ts L1245][se-persisted]、[L947-L954][se-omitted]、[L11202-L11289][se-binary-types]、[L12577-L12618][se-binary-asset] |
| 工具计量用量（含 imageTokens） | [session-events.ts L11663-L11729][se-toolusage] |
| 请求指纹中的图片计数 | [session-events.ts L10430-L10456][se-fingerprint] |
| 图片输入文档 | [image-input.md][doc-image-overview] |
| 内容溯源文档 | [content-provenance.md][doc-provenance] |
| 引用 + PDF 附件 | [citations.md L689-L726][doc-citations-pdf] |
| 文件 / 目录附件文档 | [README File Attachments][readme-file-attach]、[compatibility.md L29-L30][doc-compat-attach] |
| 示例代码 | `examples/multimodal/src/{image-input,image-tool-result,builtin-image-gen,external-image-gen,png}.ts` |
| 探针 | 研究探针（Runtime 1.0.95，方法见 [examples/runtime-probe](examples/runtime-probe/)）：附件与工具结果图片、视觉门控、BYOK 下强制 `imageGeneration` 及对应的 runtime 进程日志 |

## 待确认问题

1. 内置 `image_generation` 使用哪种权限 kind？`approveAll` 之外如何精确放行？
2. runtime 1.0.116-5 的 `image_generation` 参数是否仍与 1.0.95 相同（尺寸、质量、`input_images`、32 MiB 上限）？背后是哪一个图像模型？
3. 内置图片生成的计费口径，`tool.execution_complete.toolUsage` 是否携带其用量？
4. `empty` 模式下开启 `tools.imageGeneration` 是否还需要 `builtin:image_generation` 过滤项？
5. 在 protocol 4 中，`tools.maxInlineBinaryBytes` 的默认值是否仍为 10 MB？是否计划进入高层 `SessionToolOptions`？
6. 使用自定义 `sessionFs` 时，`file` 附件与 `view` 读图是否经由 `sessionFs.readFileBytes`，是否受 50,330,880 字节上限约束？
7. 非截图类 MCP 图片结果是否与 `playwright-browser_take_screenshot` 走同一视觉门控与降采样路径？
8. Copilot 托管模型（非 BYOK）在视觉能力未知时的行为是否与 BYOK 探针一致？
9. 非图片 `file` 附件（如 `.ts`、`.csv`）与 `directory` 附件在 runtime 中如何呈现给模型：内联全文、截断，还是只给路径让模型用 `view` 读取？
10. GitHub 认证会话中，内置 `image_generation` 在工具初始化失败（无图像模型权限、策略禁用）时是否会产生 SDK 可见的事件？1.0.95 BYOK 探针中只有 runtime 日志。

[repo]: https://github.com/microsoft/copilot-sdk/tree/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1
[types-attachments]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3375-L3403
[types-toolresult]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676-L705
[types-convert]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L768-L820
[types-imagegen]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1000-L1034
[types-inference-caps]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3891-L3892
[types-providermodel-caps]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3342-L3346
[client-imagegen-wire]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2730
[sessionfs-limit]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L16-L17
[se-persisted]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1241-L1245
[se-omitted]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L944-L954
[se-binary-types]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11199-L11289
[se-binary-asset]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12577-L12618
[se-content-image]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11363-L11378
[se-toolusage]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11663-L11729
[se-fingerprint]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10430-L10456
[se-askuser-images]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15372-L15406
[doc-image-overview]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/image-input.md?plain=1#L3-L34
[doc-image-formats]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/image-input.md?plain=1#L461-L475
[doc-image-caps]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/image-input.md?plain=1#L477-L488
[doc-image-tips]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/image-input.md?plain=1#L524-L534
[readme-image]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1122
[doc-v2-197]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md?plain=1#L197
[doc-v2-335]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md?plain=1#L335
[doc-provenance]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/content-provenance.md?plain=1#L23-L37
[doc-provenance-files]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/content-provenance.md?plain=1#L140-L144
[doc-citations-pdf]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/citations.md?plain=1#L689-L726
[doc-compat-attach]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md?plain=1#L29-L30
[readme-file-attach]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1943-L1981
[pw-mcp]: https://github.com/microsoft/playwright-mcp
[brave-mcp]: https://github.com/brave/brave-search-mcp-server
[openai-images]: https://developers.openai.com/api/reference/resources/images/methods/generate
[openai-imagegen]: https://developers.openai.com/api/docs/guides/image-generation
[azure-imagegen]: https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/dall-e
