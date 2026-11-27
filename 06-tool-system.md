# 06 · 工具系统（Tool System）（Part 4）

> **版本基线**：`@microsoft/copilot-sdk@2.0.3-preview.5`，固定 Commit [`bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`](https://github.com/microsoft/copilot-sdk/tree/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1)（SDK-Release-Identity：runtime `1.0.116-5`，protocol 4）。所有源码链接都指向该 Commit。
>
> **运行时观测（Probe）**：来自本地 Copilot CLI 1.0.95 自带的 runtime（protocol 3）、CLI 注入的 v1 风格 SDK 与离线 OpenAI 兼容 mock 模型（无 GitHub 认证，BYOK）。凡标注 **Verified (Probe 1.0.95)** 的结论，**在 runtime 1.0.116-5 / protocol 4 下可能不同**。
>
> **证据标签**：**Verified**（读固定源码）· **Verified (Probe 1.0.95)** · **Verified (Artifact 1.0.95)**（`runtime.node` 内的字符串/目录，只证明名字存在，不证明语义）· **Documented**（官方文档/README）· **Inferred**（由架构与代码推断）· **Unknown** · **Unsupported**（有明确证据表明不支持）。
>
> **配套材料**：[appendix-session-events.md](appendix-session-events.md)（v2 全部 159 种会话事件）、[appendix-rpc-methods.md](appendix-rpc-methods.md)（907 个生成 RPC 方法、13 个手写方法与 53 个 runtime→SDK 回调）、可运行示例 [examples/custom-tools/](examples/custom-tools/) 与 [examples/mcp/](examples/mcp/)、MCP 与自定义工具实战见 [10-mcp-custom-tools.md](10-mcp-custom-tools.md)，Web 搜索见 [07-web-search.md](07-web-search.md)，Browser/Computer Use 见 [08-browser-computer-use.md](08-browser-computer-use.md)，安全与沙箱见 [13-security-sandbox.md](13-security-sandbox.md)。

本章回答四个问题：

| 小节 | 问题 |
|---|---|
| [4.1 工具架构](#41-工具架构) | 一个工具从 `defineTool()` 到模型调用、权限裁决、执行、结果回传，每一跳在哪段源码里？ |
| [4.2 内置工具清单](#42-内置工具清单) | runtime 到底内置了哪些工具？默认开不开？要什么权限？怎么在 SDK 里用？ |
| [4.3 工具分类](#43-工具分类与为什么-cli-能用sdk-里却没有) | 哪些是 SDK 的、哪些是 runtime 的、哪些只是 CLI 的 TUI 功能？为什么 CLI 里能用的工具在 SDK 会话里看不到？ |
| [4.4 可用性矩阵](#44-可用性矩阵) | 同一个工具在 CLI / 托管 runtime / 外部 runtime / in-process / GitHub 认证 / BYOK 下是否可用？ |

---

## 4.1 工具架构

### 4.1.0 全景：谁声明、谁执行、谁裁决

**What**：Copilot SDK 本身是一个瘦 JSON-RPC 客户端；Agent loop、模型调用、内置工具、MCP 托管、权限引擎全部在 Copilot runtime（原生 Rust）里（**Documented**，根 [README.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md)；**Verified**，SDK 源码中不存在任何内置工具实现）。SDK 在工具系统里只做三件事：

1. 把应用的工具**声明**（名称、描述、JSON Schema、标志位）发给 runtime；
2. 在本进程里**执行**有 `handler` 的自定义工具，并把结果回传；
3. 代表应用回答 runtime 发起的**裁决请求**：权限（`permission.requested`）、Hook（`hooks.invoke`）、MCP OAuth（`mcp.oauth_required`）等。

```mermaid
flowchart LR
    subgraph Host["应用进程（SDK host）"]
        App["应用代码<br/>defineTool / handler"]
        SDK["CopilotSession<br/>toolHandlers · permissionHandler · hooks"]
    end
    subgraph RT["Copilot runtime（in-process FFI / 子进程 / 外部 server）"]
        Loop["Agent loop<br/>组装工具清单 · 过滤 · 延迟加载"]
        Perm["权限引擎<br/>规则 · mode · managed policy"]
        BI["内置工具<br/>bash · view · edit · web_fetch · task ..."]
        MH["MCP host<br/>stdio 子进程 · HTTP client"]
    end
    LLM["模型提供方<br/>Copilot API / BYOK"]
    MS["MCP servers"]
    App --> SDK
    SDK -- "session.create / session.tools.set<br/>(声明 + hasHandler)" --> Loop
    Loop -- "tools[] + messages" --> LLM
    LLM -- "tool_calls" --> Loop
    Loop --> Perm
    Perm -- "permission.requested 事件 / hooks.invoke 请求" --> SDK
    Loop --> BI
    Loop --> MH --> MS
    Loop -- "external_tool.requested 事件" --> SDK
    SDK -- "session.tools.handlePendingToolCall" --> Loop
```

| 工具来源 | 在哪里声明 | 谁执行 | 执行位置 | 典型权限 kind | 事件特征 | 证据 |
|---|---|---|---|---|---|---|
| 应用自定义工具（有 `handler`） | `tools.definitions` / `session.setTools()` | SDK 调用你的 handler | SDK 所在进程 | `custom-tool` | `external_tool.requested` → `external_tool.completed` | **Verified**（[session.ts L1917-L2086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086)）+ **Verified (Probe 1.0.95)** |
| 声明式工具（无 `handler`） | 同上 | 任意连接的客户端通过 pending RPC 回答 | 由你决定 | `custom-tool`（**Inferred**） | `external_tool.requested`（`hasHandler: false`） | **Verified**（[types.ts L893-L902](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L893-L902)） |
| runtime 内置工具 | runtime 内部（按模型） | runtime | runtime 所在主机 | `shell` / `read` / `write` / `url` / `memory` … | 只有 `tool.execution_*` | **Verified (Probe 1.0.95)** |
| MCP 工具 | `mcp.servers`、插件、内置 GitHub MCP、agent `mcpServers` | runtime 作为 MCP client 调用 server | stdio：runtime 主机上的子进程；HTTP：远端 | `mcp` | `tool.execution_start` 带 `mcpServerName`/`mcpToolName`，无 `external_tool.*` | **Verified (Probe 1.0.95)** |
| 提供方托管的 server tool（如 hosted web search） | 模型提供方 | 模型提供方 | 提供方云端 | Unknown | `assistant.server_tool_progress` | **Verified**（[session-events.ts L8699](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8699)） |

**Why**：把工具执行留在 runtime，CLI、SDK、IDE 宿主才能共享同一套工具语义、权限规则和会话持久化；SDK 只需在“应用独有能力”（数据库、内部 API、UI 交互）处回调到你的进程。代价是：内置工具的行为、版本、开关都由 runtime build 和会话配置决定，SDK 源码里看不到它们的实现（这也是 4.2 节大量依赖 Probe 与 Artifact 证据的原因）。

---

### 4.1.1 工具定义：`Tool<T>`、`defineTool` 与 Schema

**What**：工具定义是一个普通对象 [`Tool<TArgs>`（types.ts L903-L965）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L903-L965)；[`defineTool(name, config)`（types.ts L981-L998）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L981-L998) 只是 `return { name, ...config }`，存在的唯一目的是让 TypeScript 从 Zod schema 推断 handler 参数类型（**Verified**）。它不校验名称、不包装 handler、不做任何运行时处理。

**字段与线上映射**（session.create 中的映射见 [client.ts L2714-L2734](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2714-L2734)；`setTools` 使用 [`toToolDefinition`（session.ts L158-L173）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L158-L173)）：

| 字段 | 类型 | Wire 字段 | 语义 | 证据 |
|---|---|---|---|---|
| `name` | `string` | `name` | 模型看到的函数名；必须匹配 `/^[a-zA-Z0-9_-]+$/`（与 runtime 的 `VALID_TOOL_NAME_REGEX` 一致）。SDK 只在 `ToolSet` 构建器里校验，`defineTool` 不校验，非法名由 runtime 拒绝 | **Verified**（[toolSet.ts L12-L30](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L12-L30)）；**Documented**（[changing-tools.md L395](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/changing-tools.md)） |
| `title` | `string?` | `title` | 展示用标题 | **Verified** |
| `description` | `string?` | `description` | 模型据此决定何时调用。注意：`session.create` 原样发送（可能是 `undefined`），`setTools` 发送 `description ?? ""` | **Verified**（client.ts L2718 vs [session.ts L161](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L161)） |
| `parameters` | `ZodSchema \| Record<string, unknown>` | `parameters: toJsonSchema(...)` | 有 `toJSONSchema()` 方法的对象视为 Zod 并转换；否则把对象当 JSON Schema 原样发送 | **Verified**（[schema.ts L7-L20](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/schema.ts#L7-L20)） |
| `handler` | `ToolHandler<T>?` | `hasHandler: !!handler` | 有则 SDK 自动执行；无则为声明式工具 | **Verified** |
| `overridesBuiltInTool` | `boolean?` | 同名 | 与内置工具重名时必须为 `true`，否则 runtime 报错 | **Verified**（[types.ts L909-L914](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L909-L914)） |
| `skipPermission` | `boolean?` | 同名 | 免权限提示；生成文档说明“除非有 deny 规则匹配” | **Verified**（[types.ts L915-L918](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L915-L918)、[session-events.ts L13781](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13781)） |
| `defer` | `"auto" \| "never"` | 同名 | 是否允许延迟到 tool search 后再加载，默认 `"auto"` | **Verified**（[types.ts L919-L925](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L919-L925)） |
| `metadata` | `Record<string, unknown>?` | 同名 | 宿主自定义、带命名空间的不透明元数据，原样往返 | **Verified**（[types.ts L926-L933](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L926-L933)） |
| `isTerminal` | `boolean?` | 同名 | 成功调用后结束本轮 tool phase | **Verified**（[types.ts L934-L944](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L934-L944)） |
| `idempotent` | `boolean?` | 同名 | 重复调用无额外副作用；runtime 可重放丢失结果的调用；不影响权限 | **Verified**（[types.ts L945-L951](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L945-L951)） |
| `namespace` | `ToolNamespace?`（experimental） | 同名 | 延迟加载工具在支持原生 namespace 的模型上分组呈现 | **Verified**（[types.ts L952-L975](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L952-L975)）；具体字段形状 **Unknown**（生成类型 `ProtocolExternalToolNamespace` 不在本地镜像中） |

**Handler 签名**：[`ToolHandler<TArgs> = (args, invocation) => Promise<unknown> | unknown`（types.ts L871-L874）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L871-L874)。`invocation` 是 [`ToolInvocation`（types.ts L822-L869）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L822-L869)：

| 字段 | 含义 | 证据 |
|---|---|---|
| `sessionId` / `toolCallId` / `toolName` / `arguments` | 会话、调用 ID、工具名、**原始**参数 | **Verified** |
| `signal` | runtime 完成该请求或会话断开时 abort（见 4.1.8） | **Verified**（L839-L840） |
| `requestId` | `session.tools.handlePendingToolCall` 的键（experimental） | **Verified**（L849-L858） |
| `agentId` | 发起调用的子代理实例；根代理为 `undefined`（experimental） | **Verified**（L841-L848） |
| `traceparent` / `tracestate` | runtime `execute_tool` span 的 W3C Trace Context | **Verified** |
| `availableTools` | **仅**当被调用的是 `tool_search_tool` 时由 SDK 填充的当前工具快照 | **Verified**（L823-L834） |
| `reportProgress(message)` | 发出 `tool.execution_progress` 事件（experimental，best-effort） | **Verified**（L859-L868） |

**Internals：Schema 转换**。[`toJsonSchema`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/schema.ts#L16-L20) 用鸭子类型判断：任何带 `toJSONSchema()` 方法的对象都会被调用该方法（**Verified**）。SDK 依赖 `zod 4.6.7`；在本地用 zod 4.4.3 实测，`z.object(...).toJSONSchema()` 生成带 `"$schema": "https://json-schema.org/draft/2020-12/schema"` 和 `additionalProperties: false` 的 JSON Schema（**Verified**，本地运行）。zod v3 的 schema 没有该方法，会被当成“原始 JSON Schema”原样发送——这几乎一定是错误的 schema（**Inferred**）。runtime 1.0.95 会把 schema 原样放进模型请求的 `tools[].function.parameters`（**Verified (Probe 1.0.95)**，mock 模型收到的请求体）。

**Limitations（最重要的一条）**：**SDK 不会用 Zod 解析参数**。`_executeToolAndRespond` 直接 `handler(args, invocation)`，`args` 是事件里的原始 JSON（[session.ts L1993-L1999](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1993-L1999)，**Verified**）。因此 `.default()`、`.transform()`、`.coerce` 都不会生效，handler 的 TypeScript 类型只是“承诺”。runtime 1.0.95 也**没有**按 JSON Schema 拒绝非法参数：声明 `{count: number, additionalProperties: false}` 的工具收到了 `{"count":"not-a-number"}`，handler 照常被调用（**Verified (Probe 1.0.95)**，probe6 `BADARGS` 场景）。runtime 1.0.116-5 是否校验为 **Unknown**。

**Best Practices**

- 在 handler 第一行 `Schema.safeParse(args)`，失败时返回 `resultType: "failure"`，让模型自行修正参数。
- 用 `.describe()` 给每个字段写清含义、单位和例子——这是模型唯一能看到的“文档”。
- 名称用 `snake_case` 动词短语，避开内置工具名（先用 `client.rpc.tools.list({ model })` 查询，见 4.2）。
- 纯函数工具才考虑 `skipPermission: true` + `idempotent: true`。

**Example**（已在 harness 中类型检查，`fetchIssue` 为示意函数；完整工具见 [examples/custom-tools/src/calculator.ts](examples/custom-tools/src/calculator.ts)）：

```ts
import { z } from "zod";
import { defineTool, type ToolResultObject } from "@microsoft/copilot-sdk";

const LookupArgs = z.object({
    id: z.string().regex(/^[A-Z]+-\d+$/).describe("Issue key, e.g. ENG-42"),
    includeComments: z.boolean().default(false),
});

export const lookupIssue = defineTool("lookup_issue", {
    description: "Fetch one issue from the tracker by key",
    parameters: LookupArgs,
    idempotent: true,
    handler: async (raw, invocation): Promise<ToolResultObject> => {
        const parsed = LookupArgs.safeParse(raw); // SDK 不会替你 parse，default() 也不会生效
        if (!parsed.success) {
            return { textResultForLlm: `Invalid arguments: ${parsed.error.message}`, resultType: "failure" };
        }
        const issue = await fetchIssue(parsed.data.id, parsed.data.includeComments, invocation.signal);
        return issue
            ? { textResultForLlm: JSON.stringify(issue), resultType: "success" }
            : { textResultForLlm: `Issue ${parsed.data.id} not found`, resultType: "failure" };
    },
});
```

---

### 4.1.2 注册：从 `createSession` 到 runtime

**How（逐步，Verified）**

1. [`createSessionInternal`（client.ts L2558）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2558) 先 `applyModeDefaults`，再调用 [`resolveToolFilterOptions`（L2220-L2241）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2241)：把 `ToolSet` 转成字符串数组（[L711-L718](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L711-L718)），拒绝裸 `"*"`（[L730-L744](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L730-L744)），`mode: "empty"` 下缺 `availableTools` 直接抛错。
2. **先注册、后 RPC**：非 cloud 会话在发送 `session.create` 之前就创建 `CopilotSession` 并注册（[L2663-L2676](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2663-L2676)）。`initializeSession` 依次调用 `registerTools`（[L2609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2609)）、`registerPermissionHandler`（L2615）、`registerHooks`（L2637）等，保证 runtime 在处理 `session.create` 期间发出的早期事件/请求能找到处理器。
3. [`registerTools`（session.ts L2252-L2286）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2252-L2286) 清空 `toolHandlers` Map，只存有 handler 的工具；`apply_patch` + `overridesBuiltInTool` + 字符串 schema 的组合会被包一层，把 `{ input: string }` 解包成字符串再交给 handler。
4. [`session.create` 载荷（L2684-L2900）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684-L2900) 中与工具相关的部分：`tools`（L2714-L2734：`definitions`、`search`、`imageGeneration`、`availableTools`、`excludedTools`、`largeOutput`）、`canvases.requestRenderer`（L2735-L2739）、`extensions.enabled`（L2740-L2744）、`interaction.request*` 标志（L2747-L2768：`requestUserInput: !!onUserInputRequest` 等）、`permissions.request: !!onRequest`（L2805-L2809）、`mcp`（L2810-L2821，固定 `envValueMode: "direct"`）、`hooks.hasHandlers`（L2822-L2829）。
5. 创建后再用 `session.options.update` 打补丁（[`updateSessionOptionsForMode` L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434)）：`tools.manageScheduleEnabled` 在 empty 模式默认 `false`；empty 模式还会设置 `plugins.installed = []`、`skills.includedBuiltinSkills = []`。
6. `resumeSession` 走同样的映射（[L3246-L3264](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3246-L3264)）：工具 handler 不持久化，**每次 resume 都要重新提供 `tools.definitions`**（**Verified** 代码路径；**Inferred** 结论）。

**运行中替换工具：`session.setTools()`**（experimental，[session.ts L3528-L3586](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3528-L3586)）：

- 先 `session.tools.set`，成功后才 `registerTools`；多次调用通过 `setToolsQueue` 串行，失败时旧工具与旧 handler 保持不变（**Verified**）。
- 它替换的是**本连接**提供的完整工具集合；内置、MCP、插件工具以及**其他连接**提供的工具不受影响（**Documented**，[changing-tools.md L7-L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/changing-tools.md)；rpc.js L5760 JSDoc）。
- 新工具从“下一次模型请求”起可见，可能落在进行中的 turn 里；已在途的模型请求仍可能调用刚被移除的工具，此时调用失败并告诉模型“该工具不再可用”。runtime 会拒绝非法字符名称以及**其他连接已经提供的同名工具**（**Documented**，[changing-tools.md L391-L403](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/changing-tools.md)）。

**暴露过滤：`availableTools` / `excludedTools` / `ToolSet`**

| 机制 | 作用范围 | 语义 | 证据 |
|---|---|---|---|
| `tools.availableTools` | 整个会话 | 白名单；支持裸名（跨来源精确匹配）和 `builtin:*`、`builtin:<n>`、`mcp:*`、`mcp:<server>-<tool>`、`custom:*`、`custom:<n>` | **Verified**（[types.ts L4035-L4047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4035-L4047)） |
| `tools.excludedTools` | 整个会话 | 黑名单，**永远优先于** availableTools | **Verified**（[types.ts L4048-L4055](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4048-L4055)） |
| `ToolSet` | 构建器 | 生成带来源前缀的字符串；来源由 runtime 在注册时分类，不靠名字解析 | **Verified**（[toolSet.ts L32-L111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L32-L111)） |
| `BuiltInTools.Isolated` | 常量 | `ask_user, task_complete, exit_plan_mode, task, read_agent, write_agent, list_agents, send_inbox, context_board, skill`：只在单会话边界内工作、可安全用于 empty 模式 | **Verified**（[toolSet.ts L113-L141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L113-L141)） |
| `agents.default.excludedTools` | 仅默认（主）代理 | 对主代理隐藏、子代理仍可用 | **Verified**（[types.ts L2464-L2472](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2464-L2472)）；**Documented**（[custom-agents.md L1165-L1188](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/custom-agents.md)） |
| `CustomAgentConfig.tools` | 单个自定义代理 | `null`/省略 = 全部工具 | **Verified**（[types.ts L2413-L2417](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2413-L2417)） |

> **过滤 ≠ 授权**。`SessionToolOptions` 的 JSDoc 写明 “Filters are not permission grants”（[types.ts L4007](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4007)）：被过滤掉的工具模型看不到；留下来的工具仍要过权限引擎。CLI 中的对应关系相同：`--available-tools/--excluded-tools` 决定可见性，`--allow-tool/--deny-tool` 决定审批（**Documented**，`copilot help permissions`）。

**Example**（已类型检查）：

```ts
const session = await client.createSession({
    model: "gpt-5",
    tools: {
        definitions: [lookupIssue],
        availableTools: new ToolSet().addBuiltIn(["view", "grep", "glob"]).addCustom("*"),
        excludedTools: ["custom:debug_dump"],
    },
    permissions: { onRequest: approveAll },
});
await session.setTools([lookupIssue]); // 替换“本客户端”提供的全部工具（experimental）
```

---

### 4.1.3 模型如何“看见”并调用工具

**How**

1. **按模型组装工具清单**。runtime 为每个模型选择内置工具：`client.rpc.tools.list({ model })`（server 级、experimental，“Lists built-in tools available for a model”）在 runtime 1.0.95 上对 gpt-5/claude/gemini/mai 返回 `bash, read_bash, stop_bash, list_bash, glob, grep, create, edit, skill, view, web_fetch, task, read_agent, list_agents, write_agent`，对 `gpt-5-codex` 则用 `rg` 替代 `grep`、`apply_patch` 替代 `create/edit`（**Verified (Probe 1.0.95)**，未认证也能调用）。会话级再叠加 `sql`、自定义工具、MCP 工具等（probe3 的 `session.rpc.tools.getCurrentMetadata()` 结果）。
2. **事件**：每轮开始前 runtime 发出 `session.tools_updated`（data 只有 `model`，[session-events.ts L17830](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17830)）——在 Probe 中每个 turn 都出现（**Verified (Probe 1.0.95)**）。
3. **进入模型请求**：BYOK chat-completions 下，所有工具以 OpenAI `tools[].function` 形式发送；自定义工具的 description/JSON Schema 原样透传；MCP 工具名为 `<server>-<tool>`，描述取自 server 的 `tools/list`（**Verified (Probe 1.0.95)**）。内置工具描述符还带一个 `instructions` 字段（`tools.list` 返回），推测被放进系统提示的 `tool_instructions` 区段（[`SYSTEM_MESSAGE_SECTIONS` L1364](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1364)，**Inferred**）。
4. **延迟加载**：工具总数超过阈值（默认 30）时，MCP 与 external 工具被标为 deferred，模型需要先调用内置 `tool_search_tool`（4.1.12）。
5. **模型发出 tool call**：流式时先有 `assistant.tool_call_delta`，随后 `assistant.message`（含 `toolRequests`），然后 runtime 为每个调用发 `tool.execution_start`（**Verified (Probe 1.0.95)**）。
6. **并行**：`inference.allowMultipleToolCalls`（默认 `true`）为 `false` 时，runtime 向 OpenAI 发送 `parallel_tool_calls: false`、向 Anthropic 发送 `disable_parallel_tool_use: true`，但这只是给提供方的提示（**Documented**，[agent-loop.md L41-L63](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)）。

**观测工具清单的 API**

| API | 级别 | 返回 | 证据 |
|---|---|---|---|
| `client.rpc.tools.list({ model })` | server，experimental | 指定模型可用的内置工具（含 parameters、instructions） | **Verified**（rpc.js L1193）+ **Verified (Probe 1.0.95)** |
| `session.rpc.tools.getCurrentMetadata()` | session | 会话当前已初始化工具的轻量元数据 | **Verified**（rpc.js L5752）+ **Verified (Probe 1.0.95)** |
| `session.rpc.tools.getBuiltinDescriptors(params)` | session | 构造会话工具集的 Rust 内置描述符 | **Verified**（rpc.js L5706）；参数形状 **Unknown** |
| `session.rpc.tools.initializeAndValidate()` | session | 解析、构建并校验工具清单（发送前预热） | **Verified**（rpc.js L5746） |
| `session.rpc.mcp.getToolTokenBreakdown()` | session | 各 MCP server/工具定义占用的上下文 token | **Verified**（rpc.js L4274） |

---

### 4.1.4 工具在哪里执行

| 执行者 | in-process（默认 `forInProcess`） | 托管子进程（`forSpawnedStdio`/`forSpawnedTcp`） | 外部 runtime（`forTcp`） | 证据 |
|---|---|---|---|---|
| 自定义工具 handler | 应用 Node 进程；runtime 在原生 worker 线程上回调，SDK 负责线程封送 | 应用 Node 进程 | 应用 Node 进程（与 runtime 不在同一台机器也可以） | **Verified**（session.ts）；**Documented**（[in-process-runtime.md L39-L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md)） |
| 内置工具（bash/view/edit…） | 应用进程内的原生 runtime；工具仍可启动子进程 | runtime 子进程 | **runtime server 所在主机** | **Documented**（根 [README.md L63](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md)、in-process-runtime.md L39）；forTcp 部分 **Inferred** |
| stdio MCP server | runtime 启动的子进程 | 同左 | runtime server 主机上的子进程；`command`/路径按该主机解析 | **Verified (Probe 1.0.95)**；**Documented**（[examples/ide-mcp.ts L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts#L12)：“paths refer to the runtime host, not a remote SDK client”） |
| HTTP MCP server | 远端服务，runtime 作 client | 同左 | 同左（从 runtime 主机发起网络请求） | **Inferred** |

**Implications**：用 `forTcp` 接入共享 runtime 时，`workingDirectory`、`view`/`edit` 读写的文件、`bash` 执行的命令、stdio MCP 的 `command`，全部发生在 runtime 主机上，而**只有自定义工具**在你的应用进程里执行。in-process 模式“既不提供崩溃隔离也不是沙箱”（**Documented**，根 README L63），内置 `bash` 与你的应用同属一个 OS 用户与权限边界。

---

### 4.1.5 结果如何返回：归一化规则与 `ToolResultObject`

**Internals**：handler 返回值在 [session.ts L2000-L2019](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2000-L2019) 被归一化（**Verified**）：

| handler 返回 | 发送给 runtime 的 `result` | 备注 |
|---|---|---|
| `null` / `undefined` | `""` | 模型看到空结果 |
| `string` | 原样 | |
| 合法 `ToolResultObject` | 原对象 | 判定见 [`isToolResultObject`（L3616-L3641）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3616-L3641)：`textResultForLlm` 是字符串且 `resultType` ∈ `success/failure/rejected/denied/timeout`；会先 `JSON.stringify(toolTelemetry)` 与整个对象做可序列化检查，失败则走错误路径 |
| 其他任何值 | `JSON.stringify(value)` | 例如 `{ resultType: "error" }` 这种“看起来像”但不合法的对象会被当成普通 JSON 文本 |
| 抛异常 / 无法序列化（BigInt、循环引用） | `{ error: message }` | 模型只看到通用失败文本（4.1.10） |

[`ToolResultObject`（types.ts L687-L703）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L687-L703) 字段：

| 字段 | 作用 | 证据 |
|---|---|---|
| `textResultForLlm` | 模型读到的文本 | **Verified** |
| `resultType` | `success \| failure \| rejected \| denied \| timeout`（[L676](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676)） | **Verified** |
| `error` | 失败信息；`onPostToolUseFailure` 的 `input.error` 优先取它 | **Verified**（[types.ts L1978-L1988](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1978-L1988)） |
| `binaryResultsForLlm` | `{ data(base64), mimeType, type: "image" \| "resource", description? }[]` | **Verified**（L678-L683）；图片只有在模型视觉能力已知为 `true` 时才转发给模型（**Verified (Probe 1.0.95)**：BYOK 下需 `inference.capabilities.supports.vision`），详见 [09-multimodal.md](09-multimodal.md) |
| `toolTelemetry` | 工具自定义遥测，出现在 `tool.execution_complete.data.toolTelemetry` | **Verified** |
| `sessionLog` | 语义 **Unknown**（无文档） | **Verified**（字段存在） |
| `skipLargeOutputProcessing` | 对该结果跳过大输出落盘（4.1.15） | **Verified**（L694-L698） |
| `toolReferences` | tool search 工具返回的工具名（4.1.12） | **Verified**（L699-L702） |

MCP 风格结果可以用 [`convertMcpCallToolResult()`（types.ts L768-L820）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L768-L820) 转换：`text` 块拼接为文本、`image` 块和带 `blob` 的 `resource` 块变成 `binaryResultsForLlm`、`isError` 映射为 `failure`（**Verified**）。

runtime 随后发出 `tool.execution_complete`（[session-events.ts L10978](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10978)），data 含 `success`、`result.content`（可能被截断的模型侧文本）、`result.detailedContent`、`error{code,message}`、`toolTelemetry` 等，再把结果作为下一次模型请求的 tool message。

---

### 4.1.6 并行与并发

**What / How**：模型一次响应里可以请求多个工具；`inference.allowMultipleToolCalls` 默认 `true`。设为 `false` 只是向提供方发送“最多一个调用”的提示，**不是执行保证**：如果提供方仍返回多个调用，runtime 会全部执行，handler 也可能并发运行（**Verified**，[types.ts L3869-L3874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3869-L3874)；**Documented**，[agent-loop.md L41-L63](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)：runtime 不丢弃、不串行化 handler、不改写系统指令；需要串行访问资源的应用必须自己在 handler 里协调）。

**Internals（SDK 侧）**：每个 `external_tool.requested` 事件都以 `void this._executeToolAndRespond(...)` 方式“发射后不管”（[session.ts L1777-L1789](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1777-L1789)），SDK 没有并发上限、没有队列；同一 `requestId` 的重复事件会被 `pendingExternalTools` Map 去重（[L1927-L1931](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1927-L1931)）（**Verified**）。子代理（`task`）的工具调用也走同一个 handler Map，`invocation.agentId` 标识来源（**Verified**）。

**Best Practices**：对共享资源加每资源互斥（示例 [browser-tool.ts](examples/custom-tools/src/browser-tool.ts) 对每个 session 的 Page 串行化）；无副作用工具声明 `idempotent: true`；不要把会话状态放在全局变量里，以 `invocation.sessionId` 为键；对下游 API 做限流。

---

### 4.1.7 超时

| 对象 | 超时由谁控制 | 证据 |
|---|---|---|
| 自定义工具 handler | **SDK 不设置任何超时**：`_executeToolAndRespond` 中没有计时器 | **Verified**（[session.ts L1917-L2086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086)） |
| runtime 侧对“客户端工具”的等待 | runtime 1.0.95 内含错误码字符串 `client_tool_timeout`（“active client did not dispatch toolCallComplete before the timeout”）、`client_tool_turn_ended`、`client_tool_disconnected`；时长与触发条件**未文档化** | **Verified (Artifact 1.0.95)**；具体值 **Unknown** |
| `sendAndWait(options, timeout = 60_000)` | 只停止等待，不中止 runtime 中的工作 | **Verified**（[session.ts L1091](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1091)、L1130） |
| MCP 工具调用 | 每个 server 的 `timeout`（毫秒）；默认值 **Unknown**；超时表现为 `MCP error -32001: Request timed out` | **Verified**（[types.ts L2340-L2344](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2340-L2344)）；**Documented**（[mcp-debugging.md L192-L211](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/mcp-debugging.md)） |
| `session.rpc.mcp.callTool` 调 IDE | 60 秒（`open_diff` 等待用户除外） | **Verified**（rpc.js L4164 JSDoc） |
| SDK 回调型 hook | runtime 侧有超时（preMcpToolCall 文档：“throws, returns an invalid metaToUse or times out” 时按原 `_meta` 继续），时长 **Unknown** | **Documented**（[pre-mcp-tool-call.md L30](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks/pre-mcp-tool-call.md)） |
| 其他回调（参考） | `memory.storeMemory` 60 秒；skill provider 每次调用 30 秒 | **Verified**（[types.ts L2516-L2528](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2516-L2528)、[L2890-L2900](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2890-L2900)） |

**Best Practice（推荐模式）**：在 handler 内部用 `AbortSignal.timeout(ms)` 与 `invocation.signal` 合并，并在超时时返回 `resultType: "timeout"` 和可操作的提示（已类型检查）：

```ts
export const buildReport = defineTool("build_report", {
    description: "Render a report by id",
    parameters: z.object({ reportId: z.string() }),
    handler: async ({ reportId }, invocation): Promise<ToolResultObject> => {
        const timeout = AbortSignal.timeout(30_000);
        const signal = invocation.signal ? AbortSignal.any([invocation.signal, timeout]) : timeout;
        try {
            await invocation.reportProgress?.("Rendering report...");
            const text = await renderReport(reportId, signal);
            return { textResultForLlm: text, resultType: "success" };
        } catch (error) {
            if (timeout.aborted) {
                return { textResultForLlm: "Rendering timed out after 30 s; try a smaller date range.", resultType: "timeout" };
            }
            throw error;
        }
    },
});
```

---

### 4.1.8 取消

**Internals（Verified）**：`invocation.signal` 来自每次调用新建的 `AbortController`，在以下三种情况下 abort：

1. runtime 广播 `external_tool.completed`（同一 `requestId`）——[session.ts L1792-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1792-L1800)；
2. 会话断开：`_markDisconnected()` abort 所有 pending 工具并清空 handler Map——[L1546-L1576](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1546-L1576)；
3. handler 自己结束之后（`finally` 中无条件 `controller.abort()`）——[L2080-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2080-L2085)。因此不要在 handler 返回后继续使用这个 signal。

若 handler 在请求已被别处完成之后才返回，`_claimExternalTool` 返回 `false`，结果被静默丢弃（[L2020-L2023](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2020-L2023)、[L2088-L2095](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2088-L2095)）；完成之后的 `reportProgress` 也被丢弃（types.ts L859-L868）。

`session.abort()` 只是发送 `session.abort` RPC（[L3397-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3397-L3401)）；runtime 中止 turn 时是否对每个在途的自定义工具发出 `external_tool.completed` 未文档化（**Inferred**：很可能会，因为该事件的语义是“请求已解决，关闭 UI”）。**Limitations**：取消是协作式的——handler 必须把 signal 传给 `fetch`、子进程、数据库驱动；Playwright 等不接受 `AbortSignal` 的库需要自己 race（见 [browser-tool.ts 的 `abortable()`](examples/custom-tools/src/browser-tool.ts)）。

---

### 4.1.9 权限控制

**What**：工具调用在执行前要经过 runtime 的权限引擎。SDK 应用能介入的点有：`hooks.handlers.onPreToolUse`（可 allow/deny/ask/改参数）、`permissions.onRequest`（回答 `permission.requested`）、`skipPermission`、`permissions.mode`/`sandbox`/`hostPolicyPreCheck`，以及企业 managed policy。

```mermaid
flowchart TD
    A["模型请求调用工具 X"] --> F{"X 在 availableTools 中<br/>且不在 excludedTools 中？"}
    F -- 否 --> Z["模型根本看不到 X"]
    F -- 是 --> H{"注册了 hook 回调？<br/>hooks.hasHandlers"}
    H -- 是 --> P["hooks.invoke preToolUse<br/>→ onPreToolUse"]
    P -- "deny" --> D["tool.execution_complete<br/>success=false, code=denied"]
    P -- "allow" --> E["跳过 permission.requested<br/>(Probe 1.0.95)"]
    P -- "ask / 无决定 / hook 抛错" --> R
    H -- 否 --> R{"runtime 规则判断<br/>会话已批准 · mode · managed policy<br/>skipPermission · MCP readOnlyHint"}
    R -- "无需询问" --> E
    R -- "需要询问" --> Q["permission.requested 事件"]
    Q --> S{"permissions.onRequest？"}
    S -- 有 --> T["SDK 调用 handler →<br/>session.permissions.handlePendingPermissionRequest"]
    S -- 无 --> U["请求保持 pending<br/>(等待其他客户端或 pending RPC)"]
    T --> V["permission.completed"]
    V -- 批准 --> E
    V -- 拒绝 --> D2["失败结果交给模型<br/>(reject.feedback 可见)"]
    E --> X["执行：SDK handler / 内置工具 / MCP"]
```

**Probe 证据（runtime 1.0.95，均为 **Verified (Probe 1.0.95)**）**

| 场景 | 观测 |
|---|---|
| `onPreToolUse` 返回 `{ permissionDecision: "allow" }` | 没有 `permission.requested` 到达 `onRequest`（自定义工具、MCP 工具均如此） |
| `onPreToolUse` 返回 `undefined` | 自定义工具照常产生 `permission.requested`（kind `custom-tool`） |
| `onPreToolUse` 返回 `deny` + reason | `tool.execution_complete.success=false`，`error.code="denied"`，模型看到 `Denied by preToolUse hook: <reason>` |
| MCP 工具带 `annotations.readOnlyHint: true` | **没有**权限请求，直接执行 |
| MCP 工具无注解 | `permission.requested`，kind `mcp`，`toolName` 为 wire 名（如 `echo-echo`）、`serverName`、`toolTitle`、`args`、`readOnly: false` |
| `bash` / `web_fetch` | kind `shell`（含 `fullCommandText`）/ kind `url` |

> 这意味着：（1）官方文档建议“显式返回 allow 比返回 null 更清晰”（[hooks.md L1245](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/hooks.md)），但至少在 1.0.95 上，`allow` 会**绕过** `permissions.onRequest`——如果你的安全策略写在权限处理器里，审计型 hook 应返回 `undefined`；（2）MCP server 自己声明的 `readOnlyHint` 会直接影响是否弹权限，等于信任 server 的自我描述。

**权限请求种类**（生成的联合类型 [session-events.ts L1515-L1527](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1515-L1527)，**Verified**；触发来源一列除注明外为 **Inferred**）：

| `kind` | 关键字段 | 典型触发 |
|---|---|---|
| `shell` | `fullCommandText`、`commands[]`、`intention`、`hasWriteFileRedirection`、`canOfferSessionApproval`、`possibleUrls` | `bash`/`powershell`（**Verified (Probe 1.0.95)**） |
| `write` | `fileName`、`diff`、`newFileContents?`、`fileEdits?`、`requestSandboxBypass?` | `create`/`edit`/`apply_patch` |
| `read` | `path`、`intention`、`requestSandboxBypass?` | `view`/搜索访问允许目录之外的路径 |
| `mcp` | `serverName`、`toolName`、`toolTitle`、`args`、`readOnly`、`permissionRecommendation?` | MCP 工具（**Verified (Probe 1.0.95)**） |
| `url` | `url`、`intention`、`redirectedFrom?`、`requestSandboxBypass?` | `web_fetch`、shell 中的 URL（**Verified (Probe 1.0.95)**） |
| `memory` | `action`、`subject`、`fact`、`citations`、`direction`… | `store_memory` / `vote_memory` |
| `custom-tool` | `toolName`、`toolDescription`、`args`、`skipPermission?` | 自定义工具（**Verified (Probe 1.0.95)**） |
| `hook` | `toolName`、`toolArgs`、`hookMessage?` | hook 要求确认（如 `ask`） |
| `extension-management` / `extension-permission-access` / `extension-env-access` | 扩展名、操作、能力、敏感环境变量名 | 扩展管理工具 |
| `workflow` | `name`、`phases`、各类上限 | `run_dynamic_workflow` |

README 的说明列出了 shell/write/read/mcp/custom-tool/url/memory/hook，并提醒“可能新增 kind，handler 要有 default 分支”（**Documented**，[nodejs/README.md L2189-L2198](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2189-L2198)）。

**决定类型**（**Documented**，[README L2295-L2307](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2295-L2307)）：`approve-once`、`approve-for-session`（可带 `approval`/`domain`）、`approve-for-location`（`approval`+`locationKey`，持久化到项目位置）、`approve-permanently`（`domain`，跨会话）、`reject`（`feedback?` 会给模型看）、`user-not-available`、`no-result`（本客户端不回答，留给其他客户端）。

**SDK Internals**：[`_executePermissionAndRespond`（session.ts L2100-L2156）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156)：构造 `PermissionHandlerInvocation`（`managedSettingsEnabled`、`promptRequest`、`assistedApprovalAssessment`、`programToolCallId`）；`no-result` 直接返回不应答；handler 抛异常时记录日志并回答 `user-not-available`；`resolvedByHook: true` 的请求 SDK 不处理（[L1810-L1812](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1810-L1812)）。[`approveAll`（types.ts L1652-L1663）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1652-L1663) 在 managed settings 开启时直接抛错，遇到 `managedApprovalRequired` 返回 `no-result`。

**没有 `onRequest` 时会怎样？** 类型文档说权限请求“作为事件发出并保持 pending，由使用方通过 pending permission RPC 解决”（**Verified**，[types.ts L4447-L4452](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4447-L4452)）；兼容性文档则描述为 “deny-by-default”（**Documented**，[compatibility.md L198-L200](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md)）。两者的实际效果都是“工具不会被执行”，但前者会让 turn 卡在等待上（**Inferred**）——生产代码应始终提供 `onRequest`。

**其他控制面**

- `skipPermission: true`：免提示，但生成文档写明“unless a deny rule matches”（**Verified**，session-events.ts L13781）；hooks 文档建议只用于“输入已被应用约束”的可信工具（**Documented**，[pre-tool-use.md L202-L217](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks/pre-tool-use.md)）。
- `permissions.mode`：`manual` / `assisted`（附加 LLM 安全建议）/ `allow-all`，受 managed policy 约束（**Verified**，[types.ts L4469-L4478](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4469-L4478)；rpc.js L5985 JSDoc）。
- `permissions.sandbox`：在 MCP server 与会话工具启动前应用沙箱配置（**Verified**，[types.ts L4461-L4468](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4461-L4468)），详见 [13-security-sandbox.md](13-security-sandbox.md)。
- `permissions.hostPolicyPreCheck`（experimental）：在 Assisted judge 之前，对 path/read/custom-tool 请求做无提示的宿主策略预检（**Verified**，[types.ts L4453-L4460](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4453-L4460)）。
- `onPreToolUse` 的 `modifiedArgs`/`additionalContext`/`suppressOutput`（[types.ts L1892-L1898](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1892-L1898)）。`"ask"` 把决定交给用户（**Documented**，[hooks.md L606-L628](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/hooks.md)）。
- **Hook 失败即放行到默认流程**：SDK 的 `_handleHooksInvoke` 捕获 handler 异常并返回 `undefined`（[session.ts L3274-L3280](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3274-L3280)，**Verified**）。所以 deny 逻辑不要只写在 hook 里，权限处理器里要有兜底。
- `onPreMcpToolCall` 只能改写出站 MCP 请求的 `_meta`，**不能** allow/deny（**Documented**，[pre-mcp-tool-call.md L3-L7](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks/pre-mcp-tool-call.md)）。

**Example**（已类型检查；更完整的“自动批准自定义工具、shell 逐条询问人工”见 [examples/custom-tools/src/run.ts](examples/custom-tools/src/run.ts)）：

```ts
export const onRequest: PermissionHandler = async (request) => {
    if (request.managedApprovalRequired === true) {
        return { kind: "no-result" }; // 交给面向人的确认流程
    }
    switch (request.kind) {
        case "custom-tool":
            return request.toolName === "lookup_issue" ? { kind: "approve-once" } : { kind: "reject" };
        case "read":
            return { kind: "approve-once" };
        case "shell":
            return { kind: "reject", feedback: `Shell is disabled here: ${request.fullCommandText}` };
        case "mcp":
            return request.readOnly ? { kind: "approve-once" } : { kind: "reject", feedback: "Write tools need review" };
        case "url":
            return { kind: "reject", feedback: `URL ${request.url} is not allowlisted` };
        default:
            return { kind: "reject" };
    }
};
```

---

### 4.1.10 错误处理

| 情况 | SDK 行为 | 模型看到什么 | 证据 |
|---|---|---|---|
| handler 抛异常 | 发送 `{ requestId, error: message }`（空消息时用错误名） | 只有通用文本。Probe 中模型收到 `Failed to execute \`boom\` tool with arguments: {} due to error: Error: Tool execution failed`；异常里的敏感文本**没有**泄露 | **Verified**（[session.ts L2025-L2079](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2025-L2079)）；**Documented**（[README L1279](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1279)）；**Verified (Probe 1.0.95)** |
| 返回 `{ resultType: "failure", textResultForLlm }` | 原样发送 | 你写的文本，模型可据此重试 | **Documented**（README L1277-L1326） |
| 结果投递失败（已 claim） | 记录 `External tool result delivery failed`，再用 error 回答一次 | 通用失败 | **Verified**（L2026-L2040） |
| 错误投递失败 | 未 claim 时最多重试 1 次；`ConnectionError`/`ResponseError` 被吞掉，其他异常重新抛出成为未处理的 Promise rejection | — | **Verified**（L2049-L2075） |
| `toolTelemetry` 不可 JSON 序列化 | 当作异常处理 | 通用失败 | **Verified**（L2005-L2014） |
| 事件里的工具名在本客户端没有 handler | SDK 什么也不做（可能由其他客户端回答） | 取决于 runtime（可能最终 `client_tool_timeout`） | **Verified**（L1777-L1790）；runtime 行为 **Unknown** |
| 工具在 turn 中途被 `setTools` 移除 | runtime 返回“工具不再可用”的失败 | 失败说明 | **Documented**（changing-tools.md L399-L403） |
| MCP server 返回 `isError: true` | runtime 生成失败结果 | `MCP server '<name>': <server 文本>` | **Verified (Probe 1.0.95)** |

`onPostToolUse` 只对成功结果触发，`onPostToolUseFailure` 只对 `failure` 触发，`rejected`/`denied`/`timeout` 两者都不触发（**Verified**，[types.ts L2002-L2011](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2002-L2011)）。Probe 中 `onPostToolUseFailure` 对 handler 异常收到 `error: "Tool execution failed"`，对 MCP 失败收到 server 文本（**Verified (Probe 1.0.95)**）。

**Best Practices**：可预期错误一律返回 failure 结果并写清“如何修正”；只有真正的程序缺陷才抛异常；永远不要把凭据、连接串、内部主机名放进 `textResultForLlm`。

---

### 4.1.11 覆盖内置工具

- 与内置工具同名时必须设 `overridesBuiltInTool: true`，否则 runtime 报错（**Verified**，types.ts L909-L914）。名称冲突检查发生在 runtime（SDK 侧没有名称表），表现为 `createSession`/`setTools` 的 RPC 失败（**Inferred**；runtime 1.0.95 含 `Invalid external tool definition`、`validOverridingExternalToolNames` 字符串，**Verified (Artifact 1.0.95)**）。README 的例子用了 `edit_file`/`read_file`（[README L1328-L1360](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1328-L1360)），但 runtime 1.0.95 的内置名是 `edit`、`view`——覆盖前请用 `client.rpc.tools.list({ model })` 确认真实名称。
- `apply_patch` 可声明**字符串** schema：模型看到必需的 `input` 属性，runtime 在分发前还原为字符串；Node SDK 额外在 `registerTools` 中把 `{input}` 解包（**Documented** README L1362-L1392；**Verified** session.ts L2262-L2281）。字符串 schema 不能包含 `$ref`。
- 覆盖 `tool_search_tool` 时，SDK 会先拉取 `session.tools.getCurrentMetadata()` 快照并放进 `invocation.availableTools`（4.1.12）。
- 覆盖后，该工具变成“外部工具”，其权限请求很可能按 `custom-tool` 发出、而不再是原来的 `shell`/`write`（**Inferred**，未观测）。如果你覆盖的是有副作用的工具，务必在 handler 或权限处理器里重新实现原有的安全约束。
- 想“去掉”某个内置工具，用 `excludedTools`；想“换实现”，才用覆盖。

---

### 4.1.12 延迟加载与工具搜索（Tool Search）

**What**：工具太多会挤占上下文、降低选择准确率。runtime 内置 tool search：当工具总数超过阈值时，MCP 与 external 工具被标为 deferred，模型通过内置 `tool_search_tool` 按需发现并“激活”它们（**Verified**，[types.ts L1032-L1059](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1032-L1059)）。

| 控制点 | 作用 | 证据 |
|---|---|---|
| `tools.search: { enabled?, deferThreshold? }` | 开关；阈值默认 30 | **Verified**（L1046-L1059） |
| `Tool.defer: "auto" \| "never"` | 单个工具是否允许延迟（默认 `auto`） | **Verified**；**Documented**（[README L1428-L1460](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1428-L1460)） |
| MCP `deferTools: "auto" \| "never"` | 某个 MCP server 的全部工具是否允许延迟 | **Verified**（[types.ts L2345-L2351](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2345-L2351)） |
| `Tool.namespace` | 支持原生 namespace 的模型上把延迟工具分组展示 | **Verified**（L952-L964） |
| 覆盖 `tool_search_tool` | 自定义检索与排序；返回 `toolReferences` 激活工具 | **Verified**（L1040-L1044，session.ts L1934-L1962） |
| `systemMessage` 的 `tool_instructions` 区段（customize 模式） | 修改提示词里的 tool search 指引 | **Verified**（L1042-L1044） |
| 事件 `tool_search.activated`（`strategy`、`toolNames`） | 持久化，resume 时恢复已激活工具 | **Verified**（[session-events.ts L11731](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11731)、L11774） |

runtime 1.0.95 还含有 Anthropic 原生工具搜索名 `tool_search_tool_regex_20251119`（**Verified (Artifact 1.0.95)**），说明在部分提供方上 runtime 会使用提供方原生的 tool search 机制（**Inferred**）。

**Internals**：只有当被调用的工具名等于 `tool_search_tool` 时，SDK 才在调用 handler 前 `await this.rpc.tools.getCurrentMetadata()`（与 abort 竞争；失败则快照为 `undefined`）——[session.ts L1934-L1962](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1934-L1962)，**Verified**。

**Example：覆盖 tool search**（已类型检查；`CurrentToolMetadata` 除 `name` 外的字段在本地镜像中不可见，故只按名称匹配）：

```ts
export const toolSearch = defineTool("tool_search_tool", {
    description: "Search the available tools by name and load the matching ones.",
    parameters: z.object({ query: z.string() }),
    overridesBuiltInTool: true,
    handler: async ({ query }, invocation): Promise<ToolResultObject> => {
        const needle = query.toLowerCase();
        const matches = (invocation.availableTools ?? [])
            .map((tool) => tool.name as string)
            .filter((name) => name.toLowerCase().includes(needle))
            .slice(0, 5);
        return {
            textResultForLlm: matches.length > 0 ? `Loaded tools: ${matches.join(", ")}` : "No matching tools.",
            resultType: "success",
            toolReferences: matches,
        };
    },
});
```

**Limitations**：内置 `tool_search_tool` 的入参形状没有公开（**Unknown**），所以覆盖版本使用自己定义的参数；`toolReferences` “不授予执行权限”（生成文档，**Verified**，`ToolExecutionCompleteResult.toolReferences`）。

---

### 4.1.13 `isTerminal`、`idempotent`、`namespace`、`metadata`、`reportProgress`

| 特性 | 用途 | 细节 | 证据 |
|---|---|---|---|
| `isTerminal: true` | “收尾”类工具：成功后结束本轮 tool phase，不再把结果喂回模型 | 失败（如参数校验失败）不终止，模型可读错误后重试；典型用途是替换会话上下文的 context clear | **Verified**（types.ts L934-L944） |
| `idempotent: true` | 声明重复调用无额外副作用 | runtime 的 programmatic tool calling 用它判断“结果丢失的调用能否安全重放”；不影响权限；只在确实成立时设置 | **Verified**（L945-L951）；**Documented**（[agent-loop.md L65-L81](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)、[CHANGELOG.md L26-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/CHANGELOG.md)） |
| `namespace`（experimental） | 延迟工具分组 | 无效 namespace 会产生会话 warning 并被忽略；工具仍按自己的名字路由 | **Verified**（L952-L975） |
| `metadata` | 宿主自定义元数据 | key 应带命名空间，不属于稳定 API，原样往返 | **Verified**（L926-L933） |
| `invocation.reportProgress(msg)`（experimental） | 长任务进度 | → `session.tools.reportProgress` → `tool.execution_progress` 事件（`progressMessage`）；best-effort，永不使工具失败；以不可枚举属性挂载，`structuredClone(invocation)` 可用 | **Verified**（[session.ts L1975-L1992](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1975-L1992)；rpc.js L5734） |

---

### 4.1.14 声明式工具（无 handler）与 pending RPC

**What**：省略 `handler` 时，SDK 只把声明发给 runtime（`hasHandler: false`），收到 `external_tool.requested` 时直接跳过（[session.ts L1765-L1767](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1765-L1767)，**Verified**）。调用保持 pending，直到某个客户端调用 `session.rpc.tools.handlePendingToolCall({ requestId, result | error })`；`session.rpc.tools.listPendingRequests()` 列出会话及子代理所有等待中的调用（**Verified**，rpc.js L5728、L5740）。

**Why**：适合人工审批、跨进程/跨服务执行、需要在会话挂起后再继续的工作流。配合 `resumeSession(..., { continuePendingWork: true })`：根代理的 pending 调用在 resume 后仍可回答；原先由 SDK handler 负责的调用若 resume 时又注册了同名 handler，会被中断而不是重放；没有 handler 的调用保持 pending（**Verified**，[types.ts L3079-L3096](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3079-L3096)）。子代理的调用只能在该子代理仍在运行时回答（types.ts L849-L858）。

**Example**（核心代码已类型检查；`approvalQueue`、`requestId`、`approver` 为示意变量）：

```ts
const requestApproval = defineTool("request_human_approval", {
    description: "Ask a human operator to approve a risky change; returns their decision.",
    parameters: z.object({ summary: z.string() }),
    // 没有 handler：SDK 只声明，不自动执行
});
const session = await client.createSession({
    tools: { definitions: [requestApproval] },
    permissions: { onRequest: approveAll },
});
session.on("external_tool.requested", (event) => {
    if (event.data.toolName === "request_human_approval") {
        void approvalQueue.push({ requestId: event.data.requestId, args: event.data.arguments });
    }
});
// 审批系统稍后（甚至在 resume 之后）回答：
await session.rpc.tools.handlePendingToolCall({
    requestId,
    result: { textResultForLlm: `Approved by ${approver}`, resultType: "success" },
});
```

---

### 4.1.15 大输出溢出（Large Output Spill）

**What**：工具输出超过阈值时，runtime 把完整输出写入文件，只给模型一个引用（**Verified**，[types.ts L4009-L4013](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4009-L4013)）。

| 选项 | 默认 | 说明 | 证据 |
|---|---|---|---|
| `tools.largeOutput.enabled` | `true` | | **Verified**（[types.ts L2567-L2585](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2567-L2585)） |
| `tools.largeOutput.maxSizeBytes` | 未设置时用 runtime 阈值（文档注释写 20480） | | **Verified** |
| `tools.largeOutput.outputDirectory` | OS 临时目录 | 线上字段名改为 `outputDir`（[client.ts L699-L709](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L699-L709)） | **Verified** |
| `ToolResultObject.skipLargeOutputProcessing` | `false` | 单个结果绕过落盘 | **Verified** |

runtime 1.0.95 中可见 `[Truncated; full output spilled]`、`… too large to read at once (…). Saved to: …` 等提示文本（**Verified (Artifact 1.0.95)**）。**Limitations / Best Practices**：默认写到共享的 OS 临时目录，多租户服务应把 `outputDirectory` 指到租户隔离目录，或使用 `sessionFs` 接管会话存储（CHANGELOG 记载 `sessionFs` 可重定向 large output 文件，**Documented**）；落盘文件可能包含敏感数据，要纳入清理策略。

---

### 4.1.16 完整调用链追踪：一次自定义工具调用的每一跳

以 Probe 中的 `add(a, b)` 工具为例（probe3，“ADD 2 and 3 please”），把 v2 源码中的每一跳对齐到观测事件：

| # | 位置 | 发生了什么 | 证据 |
|---|---|---|---|
| 1 | 应用 | `defineTool("add", { parameters, handler })` 生成普通对象 | [types.ts L981-L998](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L981-L998) |
| 2 | `CopilotClient.createSessionInternal` | 过滤项归一化 → 预先创建并注册 session（handler、权限、hooks） | [client.ts L2558-L2676](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2558-L2676) |
| 3 | `CopilotSession.registerTools` | handler 存入 `toolHandlers` Map | [session.ts L2252-L2286](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2252-L2286) |
| 4 | `session.create` RPC | 声明：`{name, description, parameters: toJsonSchema(), hasHandler: true, ...}`；`permissions.request: true`；`hooks.hasHandlers` | [client.ts L2684-L2829](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684-L2829) |
| 5 | `session.send` | `send()` 立即返回 messageId；`sendAndWait` 等到 `session.idle` | [session.ts L1030-L1046](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1030-L1046) |
| 6 | runtime → 模型 | 工具清单进入模型请求；模型返回 `tool_calls` | **Verified (Probe 1.0.95)** |
| 7 | runtime → SDK（事件） | `session.event` 通知 → `handleSessionEventNotification` → `session._dispatchEvent` | [client.ts L5086-L5088](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5086-L5088)、[L5463-L5483](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5483)、[session.ts L1724-L1752](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752) |
| 8 | runtime → SDK（请求，若有 hooks） | `hooks.invoke` → `handleHooksInvoke` → `session._handleHooksInvoke` → `onPreToolUse` | [client.ts L5253-L5262](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5253-L5262)、[L5821-L5841](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5821-L5841)、[session.ts L3235-L3281](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3235-L3281) |
| 9 | `permission.requested` | `_handleBroadcastEvent` → `_executePermissionAndRespond` → `onRequest` → `session.permissions.handlePendingPermissionRequest` | [session.ts L1801-L1821](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1801-L1821)、[L2100-L2156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156) |
| 10 | `external_tool.requested` | `hasHandler` 检查 → 找 handler → `void _executeToolAndRespond(...)` | [session.ts L1764-L1791](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1764-L1791) |
| 11 | `_executeToolAndRespond` | 建 `AbortController` → （仅 tool search）拉快照 → 组装 `ToolInvocation` → 挂 `reportProgress` → 调 handler → 归一化结果 | [session.ts L1917-L2019](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2019) |
| 12 | 回传 | `_claimExternalTool` → `session.tools.handlePendingToolCall({ requestId, result })`；异常走 error 分支 | [session.ts L2020-L2079](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2020-L2079) |
| 13 | `external_tool.completed` | abort `invocation.signal` | [session.ts L1792-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1792-L1800) |
| 14 | runtime | `tool.execution_complete` → post hooks → 结果作为 tool message 进入下一次模型调用 → 最终 `assistant.message` → `session.idle` | **Verified (Probe 1.0.95)** |

```mermaid
sequenceDiagram
    autonumber
    participant App as 应用代码
    participant S as CopilotSession
    participant C as CopilotClient
    participant R as Copilot runtime
    participant M as 模型
    App->>C: createSession(tools.definitions, permissions.onRequest, hooks)
    C->>S: 预先注册 registerTools / registerPermissionHandler / registerHooks
    C->>R: session.create（工具声明 + hasHandler + permissions.request）
    App->>S: sendAndWait(prompt)
    S->>R: session.send
    R->>M: messages + tools
    M-->>R: tool_call add(a, b)
    R-->>S: 事件 assistant.message（toolRequests）与 tool.execution_start
    R->>C: hooks.invoke preToolUse（仅当 hooks.hasHandlers）
    C->>S: _handleHooksInvoke → onPreToolUse
    S-->>R: hook 输出
    R-->>S: 事件 permission.requested（kind custom-tool）
    S->>S: _executePermissionAndRespond → onRequest
    S->>R: session.permissions.handlePendingPermissionRequest
    R-->>S: 事件 permission.completed
    R-->>S: 事件 external_tool.requested（requestId, arguments）
    S->>S: _executeToolAndRespond → handler(args, invocation)
    S->>R: session.tools.handlePendingToolCall（result 或 error）
    R-->>S: 事件 external_tool.completed → signal.abort()
    R-->>S: 事件 tool.execution_complete
    R->>M: messages + tool 结果
    M-->>R: 最终文本
    R-->>S: assistant.message → assistant.turn_end → session.idle
```

**Probe 观测到的事件顺序**（runtime 1.0.95，probe3 “ADD 2 and 3 please”；已过滤为 [v2 公共事件类型](appendix-session-events.md)，**Verified (Probe 1.0.95)**）：

1. `pending_messages.modified` → `session.mcp_servers_loaded` → `session.tools_updated` → `user.message` → `system.message` → `session.usage_info`
2. `assistant.turn_start` → `assistant.streaming_delta` → `assistant.tool_call_delta`（add）→ `assistant.usage` → `model.call_finished` → `assistant.message`（含 toolRequests）
3. `tool.execution_start`（add）→ `permission.requested` → `permission.completed` → **〔handler 开始执行〕** → `external_tool.requested`（add）→ `external_tool.completed` → `tool.execution_complete`
4. `assistant.turn_end` → `assistant.turn_start` → `session.usage_info` → `assistant.streaming_delta` / `assistant.message_start` / `assistant.message_delta` → `assistant.usage` → `model.call_finished` → `assistant.message` → `assistant.turn_end`
5. `assistant.idle` → `session.idle`

> 原始序列中还穿插了 `model.turn_started`、`model.log`、`model.call_start`、`model.model_call_started`、`model.model_call_success`、`model.message`、`model.call_final_result`、`model.tool_execution`、`model.turn_ended`、`model.response`、`model.messages_snapshot`——这些是 **1.0.95 内部/旧版事件，v2 公共类型中不存在**，不要在 v2 代码里订阅它们。

两个值得注意的顺序细节：

- **权限先于工具分发**：`permission.completed` 之后 runtime 才发 `external_tool.requested`，handler 不会在未授权时被调用（**Verified (Probe 1.0.95)**）。
- **handler 早于你的监听器**：`_dispatchEvent` 先调用内部的 `_handleBroadcastEvent`（同步启动 `_executeToolAndRespond`，handler 一直执行到它的第一个 `await`），然后才分发给 `session.on(...)` 注册的监听器（[session.ts L1724-L1752](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752)）。因此 Probe 里 handler 的标记出现在监听器看到 `external_tool.requested` 之前。监听器抛出的异常会被吞掉（**Verified**）。

---

## 4.2 内置工具清单

### 4.2.1 证据来源与读表方法

SDK 源码里没有内置工具的实现，清单只能由以下证据拼出（每行最后一列标注所用证据）：

| 来源 | 内容 | 证据级别 |
|---|---|---|
| `client.rpc.tools.list({ model })` | runtime 1.0.95 对 7 个模型返回的内置工具（无需认证） | **Verified (Probe 1.0.95)** |
| `session.rpc.tools.getCurrentMetadata()` | BYOK、未认证、coding-agent 会话的实际工具集：`bash, read_bash, stop_bash, list_bash, view, create, edit, web_fetch, skill, sql, read_agent, list_agents, write_agent, grep, glob, task` + 自定义工具 + MCP 工具 | **Verified (Probe 1.0.95)** |
| `BuiltInTools.Isolated` | SDK 认定为“会话内隔离”的内置工具名 | **Verified**（toolSet.ts L129-L140） |
| SDK 类型与文档中的工具名/开关 | `ask_user`、`manage_schedule`、canvas 工具、`tool_search_tool`、`image_generation`、memory 工具… | **Verified** / **Documented** |
| `runtime.node` 1.0.95 中的 Rust 模块路径与字符串 | `tools/web_fetch.rs`、`tools/image_generation.rs`、`tools_base/web_search.rs`、`write_bash`、`view_image` … | **Verified (Artifact 1.0.95)**（只证明存在） |
| CLI 1.0.95 载荷中的 `definitions/*.agent.yaml` | 内置子代理及其工具集 | **Verified (Artifact 1.0.95)** |
| `runtime.node` 1.0.95 内嵌的已知 MCP server 目录 | `github-mcp-server`（37）、`playwright`（21）、`computer-use`（14）等 | **Verified (Artifact 1.0.95)** |

读表约定：“默认可用”指 runtime 1.0.95 上 `mode: "coding-agent"`、BYOK、未认证、未注册交互 handler 的会话（即 Probe 环境）；`mode: "empty"` 下**所有内置工具默认都不可见**，必须通过 `tools.availableTools` 显式加入（**Verified**，[client.ts L2228-L2237](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2228-L2237)）。模块路径列是根据 Artifact 中的文件名推断的对应关系（**Inferred**）。所有内置工具的“SDK 调用方式”都相同：由模型调用，应用通过 `ToolSet.addBuiltIn(name)` / `excludedTools` 控制可见性；另有实验性 `session.rpc.tools.execute`（“通过原生调用管线执行当前已提供的某个工具”，参数形状 **Unknown**，rpc.js L5698）可由应用直接触发。

### 4.2.2 清单

**A. Shell / Terminal**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| `bash` | 运行命令；sync/async/detach 模式、`initial_wait`、`shellId` 复用 | runtime（`tools/shell_*.rs`、`tools_base/shell_*.rs`） | ✅（非 Windows） | coding-agent 默认；empty 需 `builtin:bash` | `shell`（`fullCommandText`、解析出的 `commands`） | 模型调用；`addBuiltIn("bash")` | 在 runtime 主机执行；需要口令的命令要 `interaction.onShellAuthenticationRequest`；大输出落盘 | **Verified (Probe 1.0.95)** |
| `read_bash` / `stop_bash` / `list_bash` | 读取异步输出 / 终止进程树 / 列出会话 | 同上 | ✅ | 随 `bash` | 未观测（**Unknown**） | 同上 | — | **Verified (Probe 1.0.95)** |
| `write_bash` | 向交互式 shell 写入输入 | 同上 | ❌（未出现在清单中） | **Unknown** | **Unknown** | — | — | **Verified (Artifact 1.0.95)** |
| `powershell`（及 `read_/stop_/list_powershell`） | Windows shell 工具 | runtime（`tools_base/power_shell_resolver.rs`） | Windows 上推测 ✅ | 平台（**Inferred**） | `shell`（**Inferred**） | 同 `bash` | 仅 Windows（**Inferred**） | **Verified (Artifact 1.0.95)**（“expected one of bash/powershell/local_shell”） |
| `local_shell` | 原生交互 shell 形态 | runtime | **Unknown** | **Unknown**（可能按模型） | `shell`（**Inferred**） | — | — | **Verified**（`ToolExecutionStartData.shellToolInfo` 文档提及，[session-events.ts L10709](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10709)）+ Artifact |

**B. File Read / File Write**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| `view` | 查看文件、目录（2 层）、**图片（返回 base64 + MIME）**；>20KB 截断，`view_range`/`forceReadLargeFiles` | runtime（`tools/view.rs`、`file_reader.rs`） | ✅ | — | 允许目录外的路径触发 `read`（**Inferred**，与 CLI 路径规则一致） | 模型调用 | 图片要模型有视觉能力 | **Verified (Probe 1.0.95)**（`tools.list` 描述） |
| `view_image` / `view_file_chunked` | 名称暗示图片查看/分块读取 | runtime | ❌ | **Unknown** | **Unknown** | — | — | **Verified (Artifact 1.0.95)** |
| `create` | 新建文件（绝对路径、父目录须存在、不覆盖） | runtime（`tools/file_edit.rs`） | ✅（非 codex 模型） | 按模型 | `write`（`fileName`、`diff`、`newFileContents`） | 模型调用 | — | **Verified (Probe 1.0.95)** |
| `edit` | 精确字符串替换（`old_str`/`new_str`） | 同上 | ✅（非 codex 模型） | 按模型 | `write` | 模型调用 | — | **Verified (Probe 1.0.95)** |
| `apply_patch` | freeform patch 编辑 | runtime（`tools/apply_patch.rs`） | 仅 `gpt-5-codex` 类模型 | 按模型 | `write` | 可用字符串 schema 覆盖 | — | **Verified (Probe 1.0.95)**；**Documented**（README L1362） |
| `str_replace_editor` | 编辑器式文件工具 | runtime | **Unknown**（可能按模型） | **Unknown** | `write` | — | — | **Verified**（`PermissionRequestWrite` 文档提及“apply_patch / str_replace_editor”） |

**C. File Search / Code Search**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| `glob` | 按 glob 找文件 | runtime | ✅ | — | 未观测 | 模型调用 | — | **Verified (Probe 1.0.95)** |
| `grep` | ripgrep 内容搜索（`output_mode`、`-A/-B/-C`、`multiline`、`head_limit`…） | runtime（`tools/ripgrep_engine.rs`） | ✅（非 codex） | 按模型 | 未观测 | 模型调用 | — | **Verified (Probe 1.0.95)** |
| `rg` | codex 模型下的同类工具名 | 同上 | 仅 codex | 按模型 | 未观测 | 模型调用 | — | **Verified (Probe 1.0.95)** |
| Blackbird 词法/语义代码搜索 | 远程仓库索引搜索（遥测名 `lexical_code_search`、`semantic_code_search`） | runtime（`tools/blackbird_search.rs`）+ GitHub 服务 | ❌ | 需要仓库与 GitHub 认证（错误串 “Semantic search requires a repository / authentication”） | **Unknown** | — | 模型侧工具名 **Unknown** | **Verified (Artifact 1.0.95)** |
| GitHub MCP `search_code` / `search_issues` … | 见 Q 组 | | | | | | | |

**D. Web**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| `web_fetch` | 抓取 URL，返回 markdown 或原始 HTML，可分段（`max_length`/`start_index`/`raw`） | runtime（`tools/web_fetch.rs`、`web_fetch_planner.rs`） | ✅ | — | `url` | 模型调用 | 环回地址被拦截（`WebFetchBlockedUrlError`）；受 URL 规则、沙箱网络策略约束 | **Verified (Probe 1.0.95)** |
| `web_search`（提供方托管 server tool） | 模型提供方执行的联网搜索，进度事件 `assistant.server_tool_progress`（`kind` 目前只有 `web_search`） | 提供方；runtime 侧有 `native_web_search_gate` | ❌ | feature flag `NATIVE_WEB_SEARCH`（官方 sample 用 `featureFlags: { NATIVE_WEB_SEARCH: false }` 关闭它，[samples/startup-policy/read-settings.mts L62-L71](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L62-L71)）、Copilot 模型/认证；线上字段 `tools.webSearch` **未**在 Node 高层 `SessionToolOptions` 暴露 | **Unknown** | 无高层选项 | 见 [07-web-search.md](07-web-search.md) | **Verified**（[session-events.ts L8699-L8760](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8699)、[types.ts L4008-L4064](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4008-L4064)）+ **Verified (Artifact 1.0.95)** |
| `github-mcp-server-web_search` | GitHub MCP server 提供的 web search | 内置 GitHub MCP（GitHub 服务端） | ❌ | GitHub 身份 | `mcp` | 模型调用 | — | **Verified (Artifact 1.0.95)** |
| `fetch_copilot_cli_documentation` | 拉取 Copilot CLI README/help 来回答“你能做什么” | runtime（`tool_handlers/fetch_cli_documentation.rs`） | ❌ | **Unknown**（推测 CLI 宿主场景） | **Unknown** | — | — | **Verified (Artifact 1.0.95)** |

**E. Browser Use / Computer Use / Image**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| Browser Use（`browser-use` 内置插件；已知 MCP 目录 `playwright` 含 21 个 `browser_*` 工具：`browser_navigate`、`browser_click`、`browser_snapshot`、`browser_take_screenshot`、`browser_fill_form`…） | 浏览器自动化 | 内置插件贡献的 MCP server | ❌ | `enabledPlugins`、`client.rpc.plugins.enable({ names: ["browser-use"] })` 或 settings；只对之后创建的会话生效；managed `features.browserUse=false` 一票否决 | `mcp`（**Inferred**） | 无高层 SDK 选项 | 插件 ↔ `playwright` 目录的对应关系为 **Inferred** | **Documented**（[plugin-directories.md L379](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/plugin-directories.md)）+ **Verified (Artifact 1.0.95)** |
| Computer Use（`computer-use` 内置插件；MCP server `computer-use` 的 14 个工具：`get_window_state`、`list_apps`、`click`、`type_text`、`press_key`、`scroll`、`drag`、`start_app`、`exec_js`…） | 桌面 GUI 自动化 | 内置插件 + 本地 stdio MCP（Artifact：“Built-in computer-use MCP server must be a local stdio …”） | ❌ | 同上，另接受 legacy `enabledMcpServers`；feature flag `COMPUTER_USE`；managed 否决项 `features.computerUse=false` | `mcp`（**Inferred**） | 无高层 SDK 选项；内部 RPC `mcp.computerUse.applyConfiguration` | 平台相关（Artifact 含 `COPILOT_COMPUTER_USE_LINUX`） | **Documented** + **Verified (Artifact 1.0.95)** |
| `image_generation` | 生成/编辑图片：`prompt`（≤32000 字符）、`size`、`quality`、1–16 张输入图 | runtime（`tools/image_generation.rs`）+ Copilot 图像模型 | ❌ | `tools.imageGeneration.enabled: true`；需有权访问的 Copilot 图像模型；**BYOK 不支持** | 受 policy、权限、离线模式和工具过滤约束 | `tools: { imageGeneration: { enabled, watermark, saveToDisk } }` | 不持久化，runtime 重启/冷 resume 后需重新提供；错误码 `image_generation_unavailable` 等 | **Verified**（[types.ts L1004-L1030](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1004-L1030)）；**Unsupported**（BYOK）；**Verified (Artifact 1.0.95)** |
| 图像理解（`view` 读图片、消息附件） | 把图片交给视觉模型 | runtime | ✅ | 模型具备视觉能力（BYOK 需声明 `inference.capabilities.supports.vision`） | `read`（目录外） | `send({ attachments })` | 见 [09-multimodal.md](09-multimodal.md) | **Verified (Probe 1.0.95)** |

**F. Subagents / Interaction**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| `task` | 在独立上下文中启动子代理（`agent_type`、`mode`、`model`、`reasoning_effort`、`context_tier`） | runtime（`tools/task_tool.rs`、`agent_tools.rs`） | ✅ | `agents.includedBuiltinAgents` / `excludedBuiltinAgents`（`[]` 关闭全部内置子代理）、`agents.definitions` | 子代理内的工具各自走权限 | 模型调用；`ToolSet.addBuiltIn("task")`（属于 Isolated） | 内置子代理见 4.2.3 | **Verified (Probe 1.0.95)**；**Verified**（[types.ts L4179-L4228](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4179-L4228)） |
| `read_agent` / `write_agent` / `list_agents` | 读取后台代理结果 / 发消息 / 列出 | runtime | ✅ | 同上 | — | 模型调用（Isolated） | workflow 拥有的子代理对它们隐藏 | **Verified (Probe 1.0.95)**；**Documented**（[nodejs/docs/workflows.md L79](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md)） |
| `ask_user` | 向人提问：legacy 问答或 elicitation 表单 | runtime（`tools/ask_user.rs`、`ask_user_2.rs`） | ❌（无 handler 时不提供） | `interaction.onUserInputRequest`（legacy）或 `askUserVariant: "elicitation"` + `onElicitationRequest` | — | 由 handler 回答 | 等价于 CLI `--no-ask-user` 的反面 | **Verified**（[client.ts L2752-L2754](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2752-L2754)、[types.ts L4136-L4156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4136-L4156)）+ **Verified (Probe 1.0.95)** |
| `exit_plan_mode` | plan 模式下提交计划等待批准 | runtime（`tools/exit_plan_mode.rs`） | ❌ | plan 模式；`interaction.onExitPlanModeRequest`（`requestExitPlanMode`） | — | handler 回答 | 工具出现条件为 **Inferred** | **Verified**（client.ts L2755）+ **Verified (Artifact 1.0.95)** |
| `task_complete` | 标记任务完成并给出摘要（发 `session.task_complete`） | runtime（`tools/task_complete.rs`） | ❌（交互模式会话中未出现） | autopilot 模式（runtime 会催促模型调用） | — | 订阅 `session.task_complete` | best-effort 信号，用 `session.idle` 判断结束 | **Documented**（[agent-loop.md L162-L230](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)）+ **Verified (Probe 1.0.95)**（缺席） |

**G. Planning / Knowledge / Memory / Collaboration**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| `skill` | 按名加载 skill 指令 | runtime（`tools/skill_tool.rs`） | ✅ | `skills.enabled`（empty 默认 `false`）、`skills.directories`/`provider`/`includedBuiltinSkills` | 未观测 | 模型调用（Isolated） | frontmatter 的 `allowed-tools` **不**授予权限 | **Verified (Probe 1.0.95)**；**Documented**（[skills.md L756-L760](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/skills.md)） |
| `sql` | 查询会话内数据库 / 本地 session store（`database: "session_store"`） | runtime（`tools/sql.rs`、`sql_engine.rs`） | ✅（会话级，`tools.list` 不返回） | **Unknown** | 未观测 | 模型调用 | — | **Verified (Probe 1.0.95)** + Artifact |
| `session_store_sql` | 用 DuckDB 查询云端 session store | runtime（`tools/session_store_sql.rs`） | ❌ | sidekick 代理使用；推测需 GitHub 认证 | **Unknown** | — | — | **Verified (Artifact 1.0.95)** |
| `update_todo` | 维护 TODO 清单 | runtime（`tools/update_todo.rs`） | ❌ | **Unknown** | **Unknown** | — | — | **Verified (Artifact 1.0.95)** |
| `report_intent` | 报告当前意图（UI 状态） | runtime | ❌ | **Unknown** | **Unknown** | — | — | **Verified (Artifact 1.0.95)** |
| `tool_search_tool` | 搜索并激活延迟工具 | runtime（`tools/tool_search.rs`） | 条件出现 | 工具总数 > `deferThreshold`（默认 30）且未关闭 `tools.search` | — | 可被 `overridesBuiltInTool` 覆盖 | 入参形状 **Unknown** | **Verified**（types.ts L1032-L1059）+ Artifact |
| `store_memory` / `vote_memory` | 存储 / 投票跨会话事实 | runtime（`tools/memory.rs`、`tool_handlers/memory.rs`） | ❌（Probe 会话无） | `state.memory.enabled`（empty 默认 `false`）；设置 `storeMemory` 回调后 runtime 不再检索记忆且 `vote_memory` 不可用 | `memory` | 可用 `state.memory.storeMemory` 接管存储 | 每个用户请求有调用预算（Artifact） | **Verified**（[types.ts L2505-L2528](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2505-L2528)）+ Artifact |
| `read_memories` | sidekick 读取记忆 | runtime | ❌ | 仅 sidekick 代理 | — | — | — | **Verified (Artifact 1.0.95)**（sidekick 定义） |
| `context_board` | 读写会话 context board | runtime（`tools/context_board.rs`） | ❌（Probe 会话无） | **Unknown**（subconscious/sidekick 功能，推测受 feature flag 控制） | — | Isolated 集合包含 | 有条目上限（Artifact） | **Verified**（toolSet.ts）+ Artifact |
| `send_inbox` / `read_inbox` | sidekick 与主代理之间的收件箱 | runtime（`tools/inbox.rs`） | ❌ | 同上 | — | `send_inbox` 属于 Isolated | — | **Verified**（toolSet.ts）+ Artifact |

**H. Scheduling / Canvas / Extensions / Workflows / GitHub**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| `manage_schedule` | 管理定时提示（对应 `session.schedule.*` RPC） | runtime | **Unknown**（“typically gated to staff users”） | `tools.manageScheduleEnabled: true`（empty 默认 `false`） | **Unknown** | 会话选项 | — | **Verified**（[types.ts L4057-L4063](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4057-L4063)） |
| `list_canvas_capabilities` / `open_canvas` / `invoke_canvas_action` | 打开并操作宿主提供的 canvas | runtime（`tools/canvas.rs`）+ SDK canvas provider | ❌ | `canvases.requestRenderer: true`，并声明 `canvases.definitions` | **Unknown** | `createCanvas()` | 宿主必须能渲染 | **Verified**（[types.ts L4077-L4082](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4077-L4082)） |
| `extensions_manage` / `extensions_reload` | 扩展脚手架、检查、重载 | runtime | ❌ | `extensions.enabled: true` | `extension-management` | 会话选项 | — | **Verified**（[types.ts L4094-L4100](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4094-L4100)）；**Documented**（[nodejs/docs/agent-author.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md)） |
| `run_dynamic_workflow`（另有 `dynamic_workflows_manage`） | 运行已注册的动态工作流 | runtime（`tools/run_dynamic_workflow.rs`、`dynamic_workflows_manage.rs`） | **Unknown** | **Unknown**（工作流功能） | `workflow` | 见 nodejs/docs/workflows.md | — | **Verified (Artifact 1.0.95)**；`PermissionRequestWorkflow` **Verified** |
| `create_pull_request` / `reply_to_comment` / `rename_branch` | 建 PR、回复评审评论、重命名分支 | runtime（`tools/create_pull_request.rs`、`reply_to_comment.rs`） | ❌ | **Unknown**（推测 Copilot coding agent 云端场景） | **Unknown** | — | — | **Verified (Artifact 1.0.95)** |

**I. MCP 与应用工具**

| Tool | 功能 | 实现位置 | 默认可用 | 启用条件 | 权限要求 | SDK 调用方式 | 限制 | 证据 |
|---|---|---|---|---|---|---|---|---|
| 内置 GitHub MCP（`github-mcp-server`，目录中 37 个工具：`get_file_contents`、`issue_read`、`list_issues`、`search_code`、`list_pull_requests`、`get_pull_request_files`、`actions_list`、`get_job_logs`、`get_copilot_space`…） | GitHub API 能力 | 内置 MCP（GitHub 服务端） | ❌（未认证会话无） | GitHub 身份；`github.mcp`（`enableAllTools`、`additionalToolsets`、`additionalTools`、`enableInsidersMode`、`disableFormDeferral`）；`session.rpc.mcp.removeGitHub()` 移除；CLI `--disable-builtin-mcps` | `mcp` | 会话选项 `github.mcp` | 模型侧前缀：Artifact 中是 `github-mcp-server-…`，`ToolSet.addMcp` 文档示例是 `github-list_issues`——实际前缀 **Unknown** | **Verified (Artifact 1.0.95)**；**Verified**（[types.ts L2820-L2826](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2820-L2826)） |
| `githubiq`（内置 MCP） | 用途 **Unknown** | 内置 MCP | ❌ | **Unknown** | `mcp` | — | — | **Verified (Artifact 1.0.95)**（CLI 1.0.95 `--disable-builtin-mcps` 帮助） |
| 用户配置的 MCP 工具（`<server>-<tool>`） | 任意 | runtime 托管的 MCP client + server | 配置即有 | `mcp.servers`、插件 `mcp.json`、agent `mcpServers` | `mcp`（`readOnlyHint` 工具在 1.0.95 免提示） | 见 [10-mcp-custom-tools.md](10-mcp-custom-tools.md) | — | **Verified (Probe 1.0.95)** |
| 应用自定义工具 | 任意 | SDK host 进程 | 注册即有 | `tools.definitions` / `setTools` | `custom-tool`（可 `skipPermission`） | handler | — | **Verified** |

> **GitHub MCP 目录中的 37 个工具名**（**Verified (Artifact 1.0.95)**；实际暴露哪些取决于默认子集与 `github.mcp` 配置）：`get_code_scanning_alert`、`get_commit`、`get_file_contents`、`issue_read`、`get_me`、`get_copilot_space`、`list_copilot_spaces`、`get_pull_request`、`get_pull_request_comments`、`get_pull_request_files`、`get_pull_request_reviews`、`get_pull_request_status`、`get_secret_scanning_alert`、`get_tag`、`list_branches`、`list_code_scanning_alerts`、`list_commits`、`list_issues`、`list_pull_requests`、`list_secret_scanning_alerts`、`list_tags`、`search_code`、`search_issues`、`search_repositories`、`search_users`、`get_job_logs`、`actions_list`、`actions_get`、`actions_run_trigger`、`get_workflow_run`、`get_workflow_run_logs`、`list_workflow_jobs`、`list_workflow_runs`、`list_workflow_run_artifacts`、`list_workflows`、`summarize_job_log_failures`、`get_workflow`。
>
> runtime 1.0.95 内嵌的“已知 MCP server 目录”还列出 `fetch`、`time`、`sequentialthinking`、`primer`（14）、`azure-mcp-server`（28）。它们**不是**内置工具，而是 runtime 认识的第三方 server（目录用途 **Unknown**，推测用于遥测/展示），只有在你配置了对应 server 时才会出现（**Inferred**）。

### 4.2.3 内置子代理（`task` 工具的 `agent_type`）

来自 CLI 1.0.95 载荷 `definitions/*.agent.yaml`（**Verified (Artifact 1.0.95)**；SDK 绑定的 runtime 1.0.116-5 可能不同，运行时请用 `session.rpc.agent.list({ includeBuiltInAgents: true })` 查询，rpc.js L5277）：

| agent | 用途（摘要） | 模型偏好 | 工具 |
|---|---|---|---|
| `explore` | 快速代码库探索，可并行调用 | `gpt-5.6-luna` → `gpt-5.4-mini`，reasoningEffort low | `["*"]` |
| `task` | 运行测试/构建/lint，成功只回摘要 | `gpt-5.6-luna` → `gpt-5.4-mini` → `claude-haiku-4.5` | `["*"]` |
| `code-review` | 只读审查 diff，只报高置信问题 | 未指定 | `["*"]` |
| `security-review` | 安全审查（11 类漏洞） | 未指定 | `["*"]` |
| `research` | 搜索 GitHub、取文件、核实并带引用 | `claude-sonnet-5` | `["*"]` |
| `rubber-duck` | 对方案/实现做建设性批评 | 动态（跟随用户偏好） | `["*"]` |
| `rem-agent` | 记忆整理（由 `/subconscious run` 后台启动，不应自发调用） | 未指定 | `["*"]` |
| sidekick：`cloud-session-search` / `session-search` / `github-context` / `github-context-memory` / `subconscious-agent` | 后台收集上下文并通过 inbox 发给主代理 | haiku / mini 系列 | 精确列表，例如 `github-context`：`read_memories, glob, rg, view, github-mcp-server/search_code, github-mcp-server/get_file_contents, github-mcp-server/get_copilot_space, github-mcp-server/list_copilot_spaces, session_store_sql, send_inbox`；`subconscious-agent`：`context_board, send_inbox` |

要点：所有面向用户的内置子代理都声明 `tools: ["*"]`，所谓“只读”是靠提示词约束而不是工具过滤（**Verified (Artifact 1.0.95)**）。要在 SDK 中真正限制，使用会话级 `availableTools`/`excludedTools`（对子代理同样生效）或自定义 agent 的 `tools`。agent 定义中引用 MCP 工具的写法是 `server/tool`（**Verified (Artifact 1.0.95)**），而会话过滤器使用 `mcp:<server>-<tool>`。

---

## 4.3 工具分类，与“为什么 CLI 能用、SDK 里却没有”

### 4.3.1 八类工具（外加一类“不是工具”的 CLI 功能）

| 类别 | 例子 | 由谁实现 / 执行 | 在 SDK 中如何获得 | 证据 |
|---|---|---|---|---|
| ① SDK 自身实现的工具 | **无**。`defineTool`、`ToolSet`、`BuiltInTools`、`convertMcpCallToolResult` 只是管道；SDK 端执行的只有你的 handler，以及 canvas、skill provider、memory store 等回调 | — | — | **Verified**（`nodejs/src` 中没有任何内置工具实现） |
| ② runtime 内置工具（默认开启） | `bash`、`view`、`create`/`edit`、`glob`/`grep`、`web_fetch`、`task` 系列、`skill`、`sql` | runtime（Rust） | `mode: "coding-agent"` 默认可见；empty 模式用 `ToolSet.addBuiltIn()` | **Verified (Probe 1.0.95)** |
| ③ 需配置/处理器才出现的内置工具 | `ask_user`（`onUserInputRequest`）、`exit_plan_mode`（`onExitPlanModeRequest`）、`image_generation`（`tools.imageGeneration`）、`manage_schedule`（`tools.manageScheduleEnabled`）、canvas 工具（`canvases.requestRenderer`）、`extensions_*`（`extensions.enabled`）、`store_memory`（`state.memory.enabled`）、`tool_search_tool`（`tools.search` + 阈值） | runtime | 设置对应会话选项 | **Verified**（types.ts / client.ts） |
| ④ 插件或 feature flag 启用 | Browser Use、Computer Use（内置插件）；`NATIVE_WEB_SEARCH`、`COMPUTER_USE`、`MCP_APPS` 等 flag | runtime + 插件 | `client.rpc.plugins.enable(...)`、settings、`experiments.flags` | **Documented** + **Verified (Artifact 1.0.95)** |
| ⑤ MCP 提供的工具 | `mcp.servers`、插件 `mcp.json`、内置 `github-mcp-server`/`githubiq`、agent `mcpServers` | 外部 server；runtime 作为 MCP client | 配置 server | **Verified (Probe 1.0.95)** |
| ⑥ 应用自定义工具 | `tools.definitions`、`session.setTools()`、扩展（`extensionPaths`） | 你的进程（扩展在扩展子进程） | `defineTool` | **Verified** |
| ⑦ 模型原生 / 提供方托管 | hosted `web_search` server tool；Anthropic `tool_search_tool_regex_20251119`；codex 的 freeform `apply_patch`；`local_shell` | 模型提供方或 runtime 的提供方适配层 | 取决于模型、provider 与 flag | **Verified**（事件类型）+ **Verified (Artifact 1.0.95)** + **Inferred** |
| ⑧ 依赖外部服务的工具 | GitHub MCP（GitHub API）、`image_generation`（Copilot 图像模型）、Blackbird 代码搜索、`session_store_sql`（云端 store）、`web_fetch`（公网） | 远端服务 | 认证 + 网络可达 | **Verified (Artifact 1.0.95)** + **Inferred** |
| ✳ CLI-only（TUI 功能，不是工具） | `/research`、`/review`、`/delegate`、`/share`、`/plan` 视图、`/mcp`、`/plugin`、`/allow-all`、`/chronicle`、`/computer` 等斜杠命令 | CLI 前端 | 没有；部分有 RPC 替代（如 `session.rpc.plan.*`、`session.rpc.mcp.*`、`client.rpc.plugins.*`） | **Documented**（[compatibility.md L102-L173](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md)）+ CLI 1.0.95 `help commands` |

注意：`/research` 在 CLI 中是“用 GitHub 搜索和 web 来源做深度研究”的 TUI 工作流（CLI 1.0.95 帮助），在 SDK 中不存在对应工具；需要类似能力时，应组合 `task`（`research` 内置子代理）+ GitHub MCP + web 搜索/抓取，或自建 workflow（**Documented** + **Inferred**）。

### 4.3.2 为什么 CLI 能用的工具，SDK 会话里可能看不到或用不了

“没找到”不等于“不支持”。下表是逐项排查的机制清单：

| # | 原因 | 机制 | 典型受影响工具 | 怎么办 | 证据 |
|---|---|---|---|---|---|
| 1 | `mode: "empty"` | 所有可选行为默认关闭；每个会话必须给出 `availableTools`；还会把 `plugins.installed`、`includedBuiltinSkills` 设为空、关闭 memory/skills/manage_schedule/实验模式 | 全部内置工具 | 用 `ToolSet` 显式加入；按需逐项打开 | **Verified**（[client.ts L2244-L2277](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2244-L2277)、[L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434)） |
| 2 | 暴露过滤 | `availableTools`/`excludedTools`、`agents.default.excludedTools`、agent `tools` | 任意 | `session.rpc.tools.getCurrentMetadata()` 核对 | **Verified** |
| 3 | 交互处理器未注册 | SDK 只在注册了 handler 时向 runtime 声明 `requestUserInput`/`requestElicitation`/`requestExitPlanMode` 等能力 | `ask_user`（Probe 证实无 handler 时缺席）、`exit_plan_mode`（**Inferred**） | 注册 `interaction.*` handler | **Verified**（[client.ts L2747-L2768](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2747-L2768)）+ **Verified (Probe 1.0.95)** |
| 4 | 需要显式 opt-in 的会话选项 | 默认关闭以保持“无法渲染/不需要”的宿主干净 | `image_generation`、`manage_schedule`、canvas 工具、`extensions_*`、memory 工具 | 设置对应选项 | **Verified**（types.ts L1004-L1030、L4057-L4063、L4077-L4082、L4094-L4100、L2505-L2528） |
| 5 | 插件 opt-in | 内置 `browser-use`/`computer-use` 在启用前不贡献任何 skills/hooks/MCP；启用只影响之后创建的会话 | Browser Use、Computer Use | `client.rpc.plugins.enable({ names: [...] })` 后新建会话 | **Documented**（plugin-directories.md L379） |
| 6 | 缺少 GitHub 身份 | 未认证或纯 BYOK 时，依赖 GitHub/Copilot 服务的工具不出现；BYOK 本身不移除 GitHub 身份（`github.capi.enabled: false` 只关闭 Copilot 模型） | GitHub MCP、hosted web search、Blackbird 搜索、`image_generation`、`session_store_sql` | 提供 `github.token`/`tokenProvider` 或已登录用户 | **Verified (Probe 1.0.95)**（缺席）；**Documented**（[byok.md L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/byok.md)）；依赖关系 **Inferred** |
| 7 | Feature flag / 实验 / 人员限定 | runtime 依据 flag 决定是否提供工具；empty 模式默认关闭实验模式；`manage_schedule` “通常只对 staff 开放” | hosted web search、Computer Use、MCP Apps、`manage_schedule` | `experiments.flags`（宿主解析后的值）、`experiments.enableExperimentalMode` | **Verified**（[types.ts L3981-L4005](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3981-L4005)）+ **Verified (Artifact 1.0.95)** |
| 8 | 企业 managed policy | 托管设置可以否决功能或工具（`features.browserUse=false`、`features.computerUse=false`、`allowedMcpServers`/`deniedMcpServers`、权限 deny 规则、模型策略） | 相应工具 | 无法由应用绕过；宿主注入的 `policy.managedSettings` 目前只支持 `permissions` | **Documented** + **Verified**（[types.ts L2876-L2885](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2876-L2885)、[L3937-L3947](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3937-L3947)） |
| 9 | 模型差异 | 内置工具集合按模型选择 | `gpt-5-codex`：`apply_patch`/`rg` 取代 `create`/`edit`/`grep` | 换模型，或用 `tools.list({ model })` 适配 | **Verified (Probe 1.0.95)** |
| 10 | 平台差异 | shell 工具按 OS 选择；Computer Use 依赖桌面环境 | `bash` vs `powershell`、Computer Use | 统一部署平台 | **Verified (Artifact 1.0.95)** + **Inferred** |
| 11 | TUI-only | 斜杠命令、对话框、`/research` 等不是工具 | — | 用 RPC 或自建流程替代 | **Documented**（compatibility.md） |
| 12 | runtime 版本 | v2 SDK 只接受 protocol 4（CLI 1.0.95 是 protocol 3）；工具集合随 runtime build 变化；实验 RPC 需要 SDK 与 runtime 对齐 | 任意 | 固定 SDK + runtime 版本；启动时用 `tools.list` 自检 | **Verified**（client.ts L151 `MIN_PROTOCOL_VERSION = 4`）；**Documented**（[compatibility.md L289-L297](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md)） |
| 13 | 宿主环境 | `forTcp` 时工具在 runtime 主机执行；in-process 不支持 client 级 `env`/`workingDirectory`；宿主缺少 shell/ripgrep/MCP 命令 | `bash`、`grep`、stdio MCP | 让 runtime 主机具备所需可执行文件 | **Verified**（types.ts InProcess 文档）+ **Inferred** |
| 14 | 权限未处理 | 工具可见，但请求 pending 或被拒，无法执行 | 任意需要审批的工具 | 提供 `permissions.onRequest` 或 pending RPC 流程 | **Verified** + **Documented** |

```mermaid
flowchart TD
    A["期望的工具 X 没被调用"] --> B{"getCurrentMetadata() 里有 X？"}
    B -- 有 --> P{"执行失败？"}
    P -- "权限 pending/拒绝" --> P1["检查 permissions.onRequest / hooks / managed policy"]
    P -- "运行出错" --> P2["检查 runtime 主机环境 · sandbox · 网络"]
    P -- "没失败但模型不调用" --> P3["改进 description / prompt；检查 tool search 延迟"]
    B -- 没有 --> C{"client.rpc.tools.list(model) 里有 X？"}
    C -- 有 --> D["被过滤：mode empty / availableTools / excludedTools / agent 过滤"]
    C -- 没有 --> E{"X 属于哪一类？"}
    E -- "交互类 ask_user / exit_plan_mode" --> E1["注册 interaction handler"]
    E -- "opt-in 类" --> E2["imageGeneration / manageScheduleEnabled / requestRenderer / extensions.enabled / memory"]
    E -- "插件类" --> E3["plugins.enable 后新建会话；检查 managed 否决"]
    E -- "GitHub 服务类" --> E4["提供 GitHub 身份"]
    E -- "flag 类" --> E5["experiments.flags / 实验模式 / 人员限定"]
    E -- "模型或平台相关" --> E6["换模型 / 换平台"]
    E -- "CLI 斜杠命令" --> E7["不是工具：找 RPC 替代"]
```

---

## 4.4 可用性矩阵

图例：✅ 默认可用 · ⚙️ 需要配置 · 🔐 需要权限审批 · 👤 需要 GitHub 身份 · ❌ 不可用 · ❓ Unknown。SDK 三列假定 `mode: "coding-agent"`（empty 模式下每个内置工具都还需要 ⚙️ 加入 `availableTools`）。

| 工具 | Copilot CLI 1.0.95（交互） | SDK + 托管 runtime（spawned stdio/TCP，捆绑包） | SDK + in-process（默认，原生 FFI） | SDK + 外部 runtime（`forTcp`） | GitHub Copilot 认证 | BYOK（无 GitHub 身份） | 平台 / 版本说明 |
|---|---|---|---|---|---|---|---|
| `bash`（Windows 为 `powershell`） | ✅🔐 | ✅🔐 | ✅🔐（与应用同进程，同一 OS 用户） | ✅🔐（在 server 主机执行） | ✅ | ✅（Probe） | 按 OS 选择 shell |
| `view` / `create` / `edit` / `glob` / `grep` | ✅（目录外 🔐） | 同左 | 同左 | 同左（server 文件系统） | ✅ | ✅（Probe） | codex 模型为 `apply_patch`/`rg` |
| `web_fetch` | ✅🔐 | ✅🔐 | ✅🔐 | ✅🔐（从 server 出网） | ✅ | ✅（Probe） | 环回被拦截 |
| hosted `web_search` | ❓👤（flag `NATIVE_WEB_SEARCH`） | ❓👤 | ❓👤 | ❓👤 | ❓ | ❓（Probe 未出现） | Node 高层无 `webSearch` 选项，见 07 |
| GitHub MCP 工具 | ✅👤（默认子集） | ⚙️👤 | ⚙️👤 | ⚙️👤（server 进程身份或会话级 `github.token`） | ✅ | ❌（Probe 未出现） | `github.mcp` 调整工具集 |
| `task` / `read_agent` / `write_agent` / `list_agents` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅（Probe） | 内置子代理模型偏好在 BYOK 下如何回退 ❓ |
| `ask_user` | ✅（`--no-ask-user` 可关） | ⚙️（handler） | ⚙️ | ⚙️ | ✅ | ⚙️ | — |
| `exit_plan_mode` | ✅（plan 模式） | ⚙️❓ | ⚙️❓ | ⚙️❓ | — | — | 出现条件 Inferred |
| `task_complete` | ✅（autopilot） | ⚙️（autopilot） | ⚙️ | ⚙️ | — | — | best-effort |
| `skill` | ✅ | ✅（empty ⚙️） | ✅ | ✅ | ✅ | ✅（Probe） | — |
| `sql` | ❓ | ✅（Probe） | ✅ | ✅ | ✅ | ✅（Probe） | — |
| `image_generation` | ❓ | ⚙️👤 | ⚙️👤 | ⚙️👤 | ✅（需图像模型授权） | ❌ **Unsupported** | 每次 runtime 重启需重新提供 |
| Browser Use（`browser-use` 插件） | ⚙️ | ⚙️（`plugins.enable`） | ⚙️ | ⚙️（需 server 主机能跑浏览器）❓ | ❓ | ❓ | managed `features.browserUse=false` 否决 |
| Computer Use（`computer-use` 插件） | ⚙️（`/computer`） | ⚙️ | ⚙️ | ❓（需要桌面会话） | ❓ | ❓ | flag `COMPUTER_USE`；平台相关 |
| `manage_schedule` | ❓（人员限定） | ⚙️❓ | ⚙️❓ | ⚙️❓ | ❓ | ❓ | empty 默认 `false` |
| canvas 工具 | ❓ | ⚙️（`requestRenderer`） | ⚙️ | ⚙️ | — | — | 宿主需能渲染 |
| `store_memory` / `vote_memory` | ✅（`memory` 设置默认开） | ❓（Probe 会话中缺席） | ❓ | ❓ | ❓ | ❓ | empty 默认关闭；`storeMemory` 回调可接管 |
| `tool_search_tool` | 条件 | 条件（>30 个工具） | 条件 | 条件 | — | — | 可覆盖 |
| 用户 MCP 工具 | ✅（`~/.copilot/mcp-config.json` 等） | ⚙️（`mcp.servers`） | ⚙️ | ⚙️（命令/路径按 server 主机解析） | ✅ | ✅（Probe） | `readOnlyHint` 影响是否提示 |
| 应用自定义工具 | ⚙️（扩展） | ✅🔐 | ✅🔐 | ✅🔐（handler 在应用进程） | ✅ | ✅（Probe） | — |

证据：✅/❌ 中带“Probe”的单元为 **Verified (Probe 1.0.95)**；配置类（⚙️）单元为 **Verified**（types.ts / client.ts）；CLI 列来自 CLI 1.0.95 帮助与 compatibility 文档（**Documented** / **Verified (Artifact 1.0.95)**）；其余 ❓ 为 **Unknown**。

**传输方式真正改变的是“在哪执行”，而不是“有没有工具”**（**Inferred**：同一个 runtime build 加同样的会话选项，工具集合相同）：

| 维度 | in-process | 托管子进程 | 外部 runtime（`forTcp`） | 证据 |
|---|---|---|---|---|
| 内置工具执行主机 | 应用进程（工具可再起子进程） | 同机子进程 | runtime server 主机 | **Documented**（README L63、in-process-runtime.md L39） |
| 崩溃隔离 | 无（runtime panic 会终止应用） | 有 | 有 | **Documented**（[in-process-runtime.md L6](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md)） |
| client 级 `env` / `workingDirectory` | 不支持（用会话级工作目录） | 支持 | 由 server 决定 | **Verified**（[types.ts L305-L319](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L305-L319)） |
| 启动期认证/遥测/`baseDirectory` | 作用于该 host | 通过 env 传入子进程 | 不能设置，否则抛错；用会话级 `github.token` | **Documented**（[multi-tenancy.md L481-L496](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/multi-tenancy.md)） |
| stdio MCP `command` 解析 | 本机 | 本机 | server 主机 | **Documented**（ide-mcp.ts L12）+ **Inferred** |
| 自定义工具 handler | 应用进程 | 应用进程 | 应用进程 | **Verified** |

---

## 本章源码索引

| 主题 | 位置 |
|---|---|
| `Tool<T>` / `defineTool` / `ToolInvocation` / `ToolResultObject` | [types.ts L676-L705](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676-L705)、[L822-L998](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L822-L998) |
| `convertMcpCallToolResult` | [types.ts L768-L820](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L768-L820) |
| `ImageGenerationConfig` / `ToolSearchConfig` | [types.ts L1000-L1059](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1000-L1059) |
| 权限类型与 `approveAll` | [types.ts L1480-L1668](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1480-L1668) |
| Hook 类型 / `SessionHooks` | [types.ts L1856-L2320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1856-L2320) |
| `LargeToolOutputConfig` | [types.ts L2567-L2585](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2567-L2585) |
| `SessionToolOptions` / `SessionInteractionOptions` / `SessionPermissionOptions` | [types.ts L4007-L4176](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4007-L4176)、[L4445-L4479](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4445-L4479) |
| `ToolSet` / `BuiltInTools` | [toolSet.ts L1-L141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts) |
| Schema 转换 | [schema.ts L7-L24](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/schema.ts) |
| 过滤归一化 / mode 默认值 / 选项补丁 | [client.ts L699-L744](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L699-L744)、[L2220-L2277](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2277)、[L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434) |
| `session.create` 载荷 | [client.ts L2558-L2900](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2558-L2900) |
| 事件/请求路由、hooks.invoke | [client.ts L5086-L5088](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5086-L5088)、[L5253-L5262](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5253-L5262)、[L5463-L5483](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5483)、[L5821-L5841](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5821-L5841) |
| 事件分发与工具/权限执行 | [session.ts L1724-L2156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L2156) |
| `registerTools` / `setTools` / `isToolResultObject` | [session.ts L2252-L2286](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2252-L2286)、[L3528-L3586](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3528-L3586)、[L3616-L3641](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3616-L3641) |
| Hook 分发 | [session.ts L3235-L3281](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3235-L3281) |
| 工具相关 RPC（`session.tools.*`、`tools.list`） | 已发布 `dist/generated/rpc.js`（2.0.3-preview.5）L1193、L5698-L5774；索引见 [appendix-rpc-methods.md](appendix-rpc-methods.md) |
| 工具相关事件 | [session-events.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts)（`tool.*` L10608-L11021、`external_tool.*` L16300-L16431、`permission.requested` L13106、联合类型 L1515）；索引见 [appendix-session-events.md](appendix-session-events.md) |
| 文档 | [README Tools / Permission Handling / Session Hooks](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)、[changing-tools.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/changing-tools.md)、[agent-loop.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)、[hooks/*](https://github.com/microsoft/copilot-sdk/tree/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks)、[compatibility.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md)、[plugin-directories.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/plugin-directories.md) |
| Probe 记录 | probe1–7（runtime 1.0.95）：`tools.list`、会话工具集、权限 kind、MCP 命名/注解/`_meta`、hook allow/deny、handler 异常、参数校验 |

## 待确认问题

1. runtime 1.0.116-5（protocol 4）是否按 JSON Schema 校验自定义工具参数？（1.0.95 不校验。）
2. runtime 对“客户端工具”等待的超时时长与触发条件（`client_tool_timeout`）是多少？能否配置？
3. `onPreToolUse` 返回 `allow` 绕过 `permissions.onRequest` 在 v2 runtime 上是否仍成立？返回 `null`/`undefined` 是否一定走正常权限流程？
4. MCP 工具 `readOnlyHint: true` 免权限提示在 v2 runtime 上是否仍成立？是否受 `permissions.mode` 影响？
5. 未提供 `permissions.onRequest` 时，权限请求是“pending”（types.ts）还是“deny-by-default”（compatibility.md）？两者在 v2 runtime 上的实际表现。
6. `session.abort()` 时，在途的自定义工具是否一定收到 `external_tool.completed`（从而 `invocation.signal` 被 abort）？
7. 覆盖内置工具（如 `bash`）后，权限请求的 kind 是 `custom-tool` 还是原 kind？
8. `ToolNamespace` 的字段形状；`CurrentToolMetadata` 除 `name` 外的字段；内置 `tool_search_tool` 的入参形状。
9. 内置 GitHub MCP 工具在模型侧的确切前缀（`github-…` 还是 `github-mcp-server-…`）。
10. `write_bash`、`view_image`、`view_file_chunked`、`update_todo`、`report_intent`、`context_board`、`send_inbox`、`run_dynamic_workflow`、`create_pull_request` 等在 SDK 会话中的启用条件。
11. hosted `web_search` 在 SDK 会话中的开启方式（`tools.webSearch` 线上字段未在 Node 高层选项暴露）。
12. `ToolResultObject.sessionLog` 的语义。
13. `store_memory`/`vote_memory` 在 coding-agent 模式下的默认可用条件（Probe 会话中缺席）。
14. SDK 绑定的 runtime 1.0.116-5 的内置子代理清单是否与 CLI 1.0.95 载荷一致。
