# 03 · 核心概念（Part 2.3）

> 版本基线：`microsoft/copilot-sdk` @ `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`（SDK 2.0.3-preview.5，runtime 1.0.116-5，SDK protocol 4）。
> 所有源码链接都钉在该提交上；行号已对照本地镜像逐一核对。
> 证据标签：**Verified**（读源码确认）/ **Verified (Probe 1.0.95)**（在本地 runtime 1.0.95 上实测，协议 v3，runtime 1.0.116-5 / 协议 4 下行为可能不同）/ **Verified (Artifact 1.0.95)**（runtime 二进制内的字符串，只证明名字存在）/ **Documented**（官方文档声明，未在源码中确认）/ **Inferred**（由代码推理）/ **Unknown**（证据不足）/ **Unsupported**（有明确证据表明不支持）。

本章把 Node.js/TypeScript SDK v2 的所有"核心概念"逐一拆开：既包括任务清单要求的 15 个经典概念（Client、Session、Model、Message、Event、Tool、Custom Tool、MCP、Hook、Streaming、Authentication、Configuration、Permissions、Context、Lifecycle），也包括 v2 源码里真实存在、但很多网上教程还没覆盖的概念（Client Mode、RuntimeConnection、Agents/Subagents、Skills、Plugins/Extensions、Slash Commands、Elicitation/UI、Canvas、Workflows、SessionFs、Decisions、AHP host、Memory、Infinite sessions、Autopilot、Cloud/Remote sessions）。

每个概念都按同一个 8 段结构描述：**1 定义 / 2 使用场景 / 3 API / 4 参数 / 5 生命周期 / 6 代码示例 / 7 注意事项 / 8 对应源码**。它与全书统一的 What / Why / How / Internals / Limitations / Best Practices / Example / Source 一一对应（定义=What，使用场景=Why，API+参数=How，生命周期=Internals，注意事项=Limitations+Best Practices，代码示例=Example，对应源码=Source）。

> 代码约定：本章所有 ` ```typescript ` 代码块都已在类型检查环境中通过 `tsc --strict`（逐块抽取检查；完整示例文件位于 `examples/core-concepts/` 与 `examples/api-ref/`，示例中标注的文件名即对应文件）。`client.rpc.*`/`session.rpc.*` 的参数在该环境里由 JS 推断为 `any`，这部分只验证了方法名存在。代码只演示 v2 形状。
>
> 阅读建议：先看 3.0 的概念地图和"概念 → API"映射表建立全局印象，再按需跳读。API 的完整签名、异常与返回值见 [04-api-reference.md](04-api-reference.md)；架构与协议细节见 [01-architecture.md](01-architecture.md)；工具链路见 [06-tool-system.md](06-tool-system.md)。

---

## 3.0 总览

### 3.0.1 一句话心智模型

SDK 是一个**很薄的 JSON-RPC 客户端**：agent 循环、模型调用、内置工具、MCP 托管、权限引擎、压缩与持久化都在 **Copilot runtime**（闭源 Rust 原生 runtime）里；SDK 负责（a）建立/拥有到 runtime 的连接，（b）把你的配置序列化成 `session.create`/`session.resume` 的线上载荷，（c）把你的回调（工具 handler、权限 handler、hooks、UI 处理器……）留在本进程，并在 runtime 反向请求时执行它们，（d）把 runtime 推送的 `session.event` 通知分发给你的监听器。**Verified**（[client.ts L2684-L2877](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684-L2877) 的线上载荷构造；[client.ts L5079-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431) 的反向请求注册；[session.ts L1724-L1752](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752) 的事件分发）。

### 3.0.2 概念地图

**图 1：运行时视角**——概念分别落在"你的进程"还是"runtime"里，以及它们之间走哪条 JSON-RPC 通道。

```mermaid
graph TD
    subgraph Host["你的 Node.js 进程"]
        APP["应用代码"]
        CLIENT["CopilotClient<br/>(mode: coding-agent / empty)"]
        SESS["CopilotSession × N"]
        CB["本地回调<br/>Tool handler / PermissionHandler / Hooks /<br/>UI 处理器 / SkillProvider / Canvas / SessionFs"]
        DEC["client.decisions<br/>(CopilotDecisions)"]
        AHP["AhpHost"]
    end
    subgraph RT["Copilot runtime（in-process FFI / 子进程 / 远端 TCP）"]
        LOOP["Agent 循环<br/>(turn / tool-use loop)"]
        MODEL["Model 路由<br/>CAPI / BYOK providers / auto / fusion"]
        BUILTIN["内置工具<br/>bash, view, edit, task, skill..."]
        MCPH["MCP 客户端托管"]
        PERM["权限引擎 / sandbox / managed policy"]
        STATE["会话状态<br/>events.jsonl, checkpoints, plan.md"]
        AGENTS["Agents / Subagents / Fleet"]
        SKILLS["Skills / Plugins / Extensions"]
    end
    APP --> CLIENT
    CLIENT -- "RuntimeConnection<br/>(JSON-RPC, protocol 4)" --> LOOP
    CLIENT -- "createSession / resumeSession" --> SESS
    SESS -- "send / sendAndWait (Message)" --> LOOP
    LOOP -- "session.event 通知 (Event / Streaming)" --> SESS
    SESS --> CB
    LOOP --> MODEL
    LOOP --> BUILTIN
    LOOP --> MCPH
    LOOP --> AGENTS
    LOOP --> SKILLS
    LOOP -- "permission.requested" --> PERM
    PERM -- "广播请求 → PermissionHandler" --> SESS
    LOOP -- "external_tool.requested → Custom Tool" --> SESS
    LOOP -- "hooks.invoke → Hook" --> SESS
    LOOP --> STATE
    CLIENT --> DEC
    CLIENT --> AHP
```

**图 2：概念关系**——本章 31 个概念之间"谁配置谁、谁产生谁、谁包含谁"的关系；箭头上的文字是对应的 v2 选项或方法（均已在下文各节给出源码出处）。

```mermaid
graph LR
    subgraph LA["A 运行基础层"]
        CLIENT["Client"]
        MODE["Client Mode"]
        CONN["RuntimeConnection"]
        CONF["Configuration"]
        AUTH["Authentication"]
        LIFE["Lifecycle"]
    end
    subgraph LB["B 会话层"]
        SESSION["Session"]
        MODEL["Model"]
        MSG["Message"]
        EVENT["Event"]
        STREAM["Streaming"]
        CTX["Context"]
    end
    subgraph LC["C 能力扩展层"]
        TOOL["Tool"]
        CTOOL["Custom Tool"]
        MCP["MCP"]
        HOOK["Hook"]
        PERM["Permissions"]
        AGENT["Agents / Subagents"]
        SKILL["Skills / SkillProvider"]
        PLUGIN["Plugins / Extensions"]
        SLASH["Slash Commands"]
        UI["Elicitation / UI"]
    end
    subgraph LD["D v2 高级概念"]
        CANVAS["Canvas"]
        WF["Workflows"]
        SFS["SessionFs"]
        DEC["Decisions"]
        AHP["AHP host"]
        MEM["Memory"]
        INF["Infinite sessions"]
        AUTO["Autopilot"]
        CLOUD["Cloud / Remote"]
    end
    CLIENT -- "mode（必填）" --> MODE
    CLIENT -- "runtime" --> CONN
    CONF -- "客户端选项 / 会话选项分组" --> CLIENT
    AUTH -- "github.* / entra / providers 凭据" --> CLIENT
    LIFE -.->|"start / stop / forceStop"| CLIENT
    LIFE -.->|"disconnect / deleteSession"| SESSION
    CLIENT -- "createSession / resumeSession" --> SESSION
    MODE -- "注入会话默认值" --> SESSION
    CLIENT -- "client.decisions" --> DEC
    CLIENT -- "startAhpHost" --> AHP
    SESSION -- "model / setModel" --> MODEL
    MSG -- "send / sendAndWait" --> SESSION
    SESSION -- "on() / events.onEvent" --> EVENT
    STREAM -- "events.streaming → *_delta" --> EVENT
    CTX -- "systemMessage / instructions / 附件" --> SESSION
    TOOL -- "tools.* 过滤" --> SESSION
    CTOOL -- "tools.definitions" --> TOOL
    MCP -- "mcp.servers" --> TOOL
    PERM -- "permissions.onRequest" --> TOOL
    HOOK -- "onPreToolUse / onPostToolUse" --> TOOL
    TOOL -- "task 工具委派" --> AGENT
    SKILL -- "skill 工具加载" --> CTX
    PLUGIN -- "打包" --> AGENT
    PLUGIN -- "打包" --> SKILL
    PLUGIN -- "打包" --> MCP
    PLUGIN -- "扩展 joinSession" --> SESSION
    WF -- "只能由扩展注册" --> PLUGIN
    SLASH -- "interaction.commands" --> SESSION
    UI -- "session.ui / interaction.*" --> SESSION
    CANVAS -- "canvases" --> SESSION
    SFS -- "state.createSessionFsProvider" --> SESSION
    MEM -- "state.memory" --> CTX
    INF -- "state.infiniteSessions 压缩" --> CTX
    AUTO -- "autopilot 模式 + execution.autopilot" --> SESSION
    CLOUD -- "cloud / session.rpc.remote" --> SESSION
```

### 3.0.3 "经典概念 → v2 API"映射（是否是独立 API）

| 概念 | v2 中是否为独立 API | 主要入口 | 说明 |
|---|---|---|---|
| Client | 是（类） | `CopilotClient` | 唯一的连接/运行时所有者 |
| Session | 是（类） | `CopilotSession` | 由 `createSession`/`resumeSession` 返回，构造函数为 `@internal` |
| Model | **否**（无 Model 类） | 根选项 `model`、`inference.*`、`listModels()`、`setModel()` | `Model` 只是 `listModels()` 返回的数据类型 |
| Message | **否**（无 Message 类） | `MessageOptions` + `send()`/`sendAndWait()` | 消息在事件流中体现为 `user.message`/`assistant.message` |
| Event | 是（类型族） | `SessionEvent`、`session.on()` | 159 种事件类型（生成代码） |
| Tool | 部分 | 内置工具在 runtime；SDK 侧是 `tools.*` 过滤 + `ToolSet`/`BuiltInTools` | 无"内置工具对象" |
| Custom Tool | 是 | `defineTool()`、`Tool`、`ToolInvocation` | handler 在本进程执行 |
| MCP | **否**（配置 + RPC） | `mcp.servers`、`session.rpc.mcp.*` | MCP 客户端由 runtime 托管 |
| Hook | 是（回调接口） | `hooks.handlers: SessionHooks` | 12 个回调 |
| Streaming | **否** | `events.streaming` + `*_delta` 事件 | 只是事件开关，没有 stream 对象/AsyncIterator |
| Authentication | **否**（分散在多处） | `github.*`（client 与 session 两级）、`inference.providers` 凭据、`entra`、`mcp.onAuthRequest` | 见 3.5 |
| Configuration | **否** | `CopilotClientOptions` + `SessionOptionsBase` 分组 + `session.rpc.options.update` | 没有 Config 类 |
| Permissions | 是（回调 + 选项） | `permissions.onRequest`、`approveAll`、`permissions.mode/sandbox` | |
| Context | **否** | `systemMessage`、`instructions.*`、`filesystem.*`、附件、压缩 | 无"Context"类型（`SessionContext` 只是工作目录元数据） |
| Lifecycle | 部分 | `start/stop/forceStop`、`disconnect`、`deleteSession`、`onLifecycle` | |

（**Verified**：以 [index.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts) 的导出为准——其中值导出只有 32 个，见 [04-api-reference.md](04-api-reference.md) §4.0。）

---

## A. 运行基础层

### 3.1 Client（`CopilotClient`）

| 维度 | 内容 |
|---|---|
| **1 定义** | `CopilotClient` 是应用与 Copilot runtime 之间**唯一**的连接所有者：负责按 `RuntimeConnection` 启动/附着 runtime、完成协议握手（`connect`，失败回退 `ping`，SDK 只接受 protocol 4）、维护会话注册表、注册所有 runtime→SDK 反向请求处理器，并提供会话管理与探活等便捷方法。**Verified**（[client.ts L982](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L982)、[L4096-L4177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4096-L4177)） |
| **2 使用场景** | 任何使用 SDK 的程序都要先 `new CopilotClient(...)`；一个进程可以有多个 client（例如多租户下每个租户一个 `baseDirectory`），一个 client 可以并发管理多个会话。 |
| **3 API** | 构造函数；`start` / `stop` / `forceStop` / `[Symbol.asyncDispose]`；`createSession` / `resumeSession`；`listSessions` / `getSessionMetadata` / `getLastSessionId` / `deleteSession`；`ping` / `getStatus` / `getAuthStatus` / `listModels`；`getForegroundSessionId` / `setForegroundSessionId`；`onLifecycle`；`startAhpHost`；属性 `rpc`（服务端级生成 RPC）、`decisions`（实验性）。详见 [04-api-reference.md](04-api-reference.md) §4.1.1。 |
| **4 参数** | `CopilotClientOptions`：`mode`（**必填**）、`runtime`、`github`、`observability`、`models`、`plugins`、`extensions`、`installations`、`network`、`sessionFs`、`clientInfo`、`entra`（[types.ts L533-L595](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L533-L595)）。 |
| **5 生命周期** | 内部状态 `"disconnected" → "connecting" → "connected"`（失败为 `"error"`）。`start()` 依次：清理遗留子进程 → 启动 in-process FFI 或子进程（附着模式跳过）→ 建立连接 → 协议握手 → 按需注册 network/extensionLaunchProvider/内置插件目录/sessionFs/llmInference 提供者 → `connected`（[client.ts L1620-L1714](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1620-L1714)）。`createSession`、`ping`、`listModels` 等便捷方法会自动 `start()`（[L3946-L3977](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3946-L3977)）；连接断开不会自动重连，需要再次 `start()`/`createSession()` 并 `resumeSession()`。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c01-client-mode.ts`）

```typescript
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

// 单用户编码助手：CLI 等价默认值
const codingAgent = new CopilotClient({ mode: "coding-agent" });

// 多租户服务：一切可选能力默认关闭，必须显式提供持久化位置
const tenantClient = new CopilotClient({
    mode: "empty",
    runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: "/srv/agents/tenant-42" }),
});

codingAgent.onLifecycle((event) => console.log("lifecycle", event.type, event.sessionId));
await codingAgent.start();
console.log(await codingAgent.getStatus());
const errors = await codingAgent.stop();
console.log(errors.map((e) => e.message));
void tenantClient;
```

**7 注意事项**

- `client.rpc` getter **不会**自动启动，未连接时抛 `Client is not connected. Call start() first.`（**Verified**，[client.ts L1130-L1138](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1130-L1138)）；而便捷方法会自动启动——这是 v2 文档明确的差异（**Documented**，[v2-breaking-changes.md L577-L583](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L577-L583)）。
- `stop()` 返回 `Error[]` 而不是抛错，调用方需要检查数组（**Verified**，[client.ts L1745-L1759](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L1759)）。
- 默认 in-process 托管**不是沙箱、没有崩溃隔离**，runtime panic 会直接终止你的进程（**Documented**，[v2-breaking-changes.md L34-L35](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L34-L35)）。需要隔离时选 `forSpawnedStdio`。
- runtime 崩溃/连接关闭时，所有会话被标记为 disconnected、待决的 `sendAndWait` 被拒绝（`Session disconnected while waiting for a response`），没有自动重连（**Verified**，[session.ts L1546-L1609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1546-L1609)；[client.ts L5079-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431)）。

**8 对应源码**：[client.ts L982-L1149（类字段、`rpc`、`decisions`）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L982-L1149)；[构造函数 L1209-L1384](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1384)；[`start` L1551-L1618](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L1618)；[`doStart` L1620-L1714](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1620-L1714)。

---

### 3.2 Client Mode（`"coding-agent"` vs `"empty"`）

| 维度 | 内容 |
|---|---|
| **1 定义** | `CopilotClientMode = "empty" \| "coding-agent"`，是 v2 新增的**必填**客户端选项，决定 SDK 为每个会话注入的默认值策略。缺省或非法值在构造时抛 `mode is required and must be 'coding-agent' or 'empty'`。**Verified**（[types.ts L455](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L455)，[client.ts L1210-L1213](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1210-L1213)） |
| **2 使用场景** | `coding-agent`：单用户编码助手，与 Copilot CLI 共享会话、需要 CLI 同等能力（文件系统、shell、技能、记忆……）。`empty`：多租户服务器/共享 runtime，所有可选能力默认关闭，由应用逐项开启。源码注释明确：不要在服务端多用户应用里用 `coding-agent`（**Verified**，[types.ts L443-L454](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L443-L454)；**Documented**，[multi-tenancy.md L32-L37](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/multi-tenancy.md#L32-L37)）。 |
| **3 API** | `new CopilotClient({ mode })`；配套 `ToolSet`、`BuiltInTools.Isolated`。 |
| **4 参数** | `empty` 模式的硬性要求：①构造时必须有 `runtime.baseDirectory` 或 `sessionFs`（附着 TCP / extension 父进程连接除外），否则抛错；②每个会话必须显式给出 `tools.availableTools`，否则 `createSession`/`resumeSession` 抛错。**Verified**（[client.ts L1368-L1382](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1368-L1382)，[L2220-L2241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2241)） |
| **5 生命周期** | 模式在每次 create/resume 时生效两次：发送前用 `applyModeDefaults` 把默认值"垫"在调用方配置之下（调用方的值优先），创建成功后再用 `session.rpc.options.update` 打一个补丁（[client.ts L2279-L2315](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2279-L2315)，[L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434)）。补丁失败时 SDK 会尽力 `disconnect()` 会话并重新抛错，避免 empty 会话带着宽松默认值继续运行。 |

`empty` 模式下 SDK 注入的默认值（全部 **Verified**，[configDefaultsForMode L2244-L2277](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2244-L2277)、[updateSessionOptionsForMode L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434)、[experimentalModeForMode L2330-L2332](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2330-L2332)、[getSystemMessageConfigForMode L2343-L2377](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2343-L2377)）：

| 选项 | empty 默认 | 阶段 |
|---|---|---|
| `github.telemetryEnabled` | `false` | create 载荷 |
| `mcp.oauthTokenStorage` | `"in-memory"` | create 载荷 |
| `state.skipEmbeddingRetrieval` / `embeddingCacheStorage` / `enableCrossSessionStore` / `memory` | `true` / `"in-memory"` / `false` / `{ enabled: false }` | create 载荷 |
| `instructions.onDemandDiscovery` | `false` | create 载荷 |
| `hooks.enableRepositoryHooks` | `false` | create 载荷 |
| `git.enableHostGitOperations` | `false` | create 载荷 |
| `skills.enabled` | `false` | create 载荷 |
| `agents.localDiscoveryOnly` | `true` | create 载荷 + 补丁 |
| `experiments.enableExperimentalMode` | `false` | create 载荷 |
| `systemMessage` | 移除 `environment_context` 段（`append` 会被提升为 `customize`；`replace` 不动） | create 载荷 |
| `instructions.skipCustomInstructions` | `true` | 创建后补丁 |
| `git.coauthorEnabled` / `tools.manageScheduleEnabled` | `false` / `false` | 创建后补丁 |
| `plugins.installed` | `[]`（无条件） | 创建后补丁 |
| `skills.includedBuiltinSkills` | `[]`（除非调用方显式给出） | 创建后补丁 |
| runtime 环境变量 `COPILOT_DISABLE_KEYTAR` | `1` | runtime 启动（**Verified**，见 [01-architecture.md](01-architecture.md)） |

**6 代码示例**（已类型检查：`examples/api-ref/12-empty-mode.ts`）

```typescript
import { CopilotClient, BuiltInTools, ToolSet, defineTool, RuntimeConnection } from "@microsoft/copilot-sdk";
import { z } from "zod";

const client = new CopilotClient({
    mode: "empty",
    // empty 模式必须提供 baseDirectory 或 sessionFs，否则构造函数抛错
    runtime: RuntimeConnection.forInProcess({ baseDirectory: "/srv/agent/tenant-a" }),
});

const echo = defineTool("echo", {
    description: "Echo text back",
    parameters: z.object({ text: z.string() }),
    skipPermission: true,
    handler: ({ text }) => text,
});

// empty 模式下每个会话都必须显式给出 tools.availableTools
const session = await client.createSession({
    model: "gpt-5",
    tools: {
        definitions: [echo],
        availableTools: new ToolSet().addBuiltIn(BuiltInTools.Isolated).addCustom("echo"),
    },
    skills: { enabled: false },
    state: { memory: { enabled: false }, infiniteSessions: { enabled: true } },
});
console.log(session.sessionId);
```

**7 注意事项**

- 模式只影响 SDK 注入的**默认值**；runtime 本身是"模式无感"的。源码注释直言：如果 empty 模式下不强制持久化位置，runtime 会静默回落到 `~/.copilot`（**Verified**，[client.ts L1364-L1367](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1364-L1367)）。
- `tools.availableTools: []` 表示"一个工具都不暴露"，与省略不同（**Documented**，[v2-breaking-changes.md L298-L309](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L298-L309)）。
- v1 的隐式默认模式（以及旧名 `"copilot-cli"`）已移除（**Documented**，[v2-breaking-changes.md L748-L787](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L748-L787)）。
- `BuiltInTools.Isolated` 是"只在单会话边界内工作"的内置工具集合，适合 empty 模式（**Verified**，[toolSet.ts L117-L141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L117-L141)）。

**8 对应源码**：[types.ts L443-L455](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L443-L455)；[client.ts L1368-L1382](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1368-L1382)；[L2220-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2434)。

---

### 3.3 RuntimeConnection（传输与所有权）

| 维度 | 内容 |
|---|---|
| **1 定义** | `RuntimeConnection` 同时是一个联合类型和一个工厂对象，描述"怎么连 runtime"以及"谁拥有 runtime 的生命周期"。四种 kind：`inprocess`（默认，koffi 加载 `runtime.node`）、`spawned-stdio`、`spawned-tcp`、`tcp`（附着已有 runtime）。**Verified**（[types.ts L273-L429](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L273-L429)） |
| **2 使用场景** | in-process：最省事、无子进程；spawned-stdio：需要崩溃隔离、独立环境变量/工作目录；spawned-tcp：需要可被其他进程连接的端口；tcp：多个应用共享一个长驻 runtime 服务（典型多租户部署）。 |
| **3 API** | `RuntimeConnection.forInProcess(opts?)`、`.forSpawnedStdio(opts?)`、`.forSpawnedTcp(opts?)`、`.forTcp(host, port, opts?)`、`.forDefault(opts?)`。 |
| **4 参数** | 见下表。 |
| **5 生命周期** | owned（in-process / spawned-*）：`stop()` 会发 `runtime.shutdown`、关闭连接，对 stdio 子进程关闭 stdin 并最多等待 10 秒后再杀进程；attached（tcp）：只断开连接，不关闭对端（**Verified**，[client.ts L1761-L2021](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1761-L2021)，`RUNTIME_SHUTDOWN_TIMEOUT_MS` 见 [L152](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L152)）。 |

| 工厂 | 允许的参数 | 关键约束（构造时校验，**Verified**） |
|---|---|---|
| `forInProcess({ baseDirectory?, sessionIdleTimeoutSeconds?, runOnUiThread? })` | owned 选项 + UI 线程调度器 | 不接受 `env`、`workingDirectory`（[client.ts L1248-L1264](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1248-L1264)） |
| `forSpawnedStdio({ path?, args?, env?, workingDirectory?, baseDirectory?, sessionIdleTimeoutSeconds? })` | 子进程选项 + owned 选项 | `env` 会**替换**继承环境（`{}` 表示清空） |
| `forSpawnedTcp({ ...同上, port?, connectionToken? })` | 同上 + 端口/令牌 | `connectionToken` 必须是非空字符串；省略时 SDK 自动生成 `randomUUID()`（[L1265-L1269](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1265-L1269)，[L1308-L1314](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1308-L1314)） |
| `forTcp(host, port, { connectionToken? })` | 仅端点 | host 不得含 scheme/端口/路径；port 1–65535；不得同时设置 `github.token`、`github.useLoggedInUser`、`observability.logLevel/telemetry`、`runtime.baseDirectory`、`sessionIdleTimeoutSeconds`（[L1220-L1241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241)，[L1287-L1303](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1287-L1303)） |
| `forDefault(opts?)` | owned 选项 | 读取 `COPILOT_SDK_DEFAULT_CONNECTION`（`inprocess`/`stdio`，大小写不敏感，空=in-process，非法值抛错）（[types.ts L409-L428](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L409-L428)） |

另外：`CopilotClientOptions` 根上出现 `env` 或 `workingDirectory` 会直接抛错，提示改到 spawned 连接上配置（**Verified**，[client.ts L1242-L1247](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1242-L1247)）。

**6 代码示例**（已类型检查：`examples/api-ref/01-client-init.ts` 节选）

```typescript
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

const spawned = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio({
        baseDirectory: "/var/lib/my-agent/copilot-home",
        sessionIdleTimeoutSeconds: 600,
        env: { ...process.env, NO_COLOR: "1" },
    }),
    observability: { logLevel: "info" },
    github: { token: process.env.COPILOT_GITHUB_TOKEN },
});

const attached = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forTcp("127.0.0.1", 3000, {
        connectionToken: process.env.COPILOT_CONNECTION_TOKEN,
    }),
});
```

**7 注意事项**

- SDK 不在 `PATH` 上查找 `copilot`；子进程模式默认使用 `@microsoft/copilot-sdk-<platform>` 包里的 `copilot-runtime`，可用连接的 `path` 或环境变量 `COPILOT_CLI_PATH` 覆盖（**Verified**，[client.ts L1330-L1336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1330-L1336)；**Documented**，[README.md L316](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L316)）。
- `forTcp` 是**明文 TCP**，不提供 TLS；v1 的 `forUri(url)`/`cliUrl` 已删除（**Documented**，[v2-breaking-changes.md L70-L92](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L70-L92)）。
- `runOnUiThread` 用于 macOS 上 in-process 交互式 Entra 登录（**Documented**，[v2-breaking-changes.md L62](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L62)）。

**8 对应源码**：[types.ts L273-L441](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L273-L441)；[client.ts L1209-L1340](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1340)。

---

### 3.4 Configuration（配置体系）

| 维度 | 内容 |
|---|---|
| **1 定义** | v2 **没有**独立的 Config 类。配置由三层构成：①客户端级 `CopilotClientOptions`（连接、进程级认证、可观测性、全局回调）；②会话级 `CreateSessionOptions`/`ResumeSessionOptions`（共享基类 `SessionOptionsBase`，按功能分组为 `inference`、`tools`、`permissions`……）；③运行中可变子集 `session.rpc.options.update(patch)`。runtime 侧还有自身的配置发现（`configDirectory`、`enableConfigDiscovery`）。**Verified**（[types.ts L2954-L3098](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2954-L3098)） |
| **2 使用场景** | 所有需要定制行为的地方；多租户下用分组选项精确开关能力。 |
| **3 API** | 构造函数选项、`createSession(opts)`、`resumeSession(id, opts)`、`session.rpc.options.update(patch)`。 |
| **4 参数** | 会话选项分组：`inference`、`policy`、`experiments`、`tools`、`canvases`、`extensions`、`interaction`、`agents`、`skills`、`github`、`filesystem`、`execution`、`instructions`、`git`、`permissions`、`mcp`、`hooks`、`events`、`plugins`、`state`；根级字段：`model`、`workingDirectory`、`systemMessage`、`clientName`、`configDirectory`、`enableConfigDiscovery`、`diagnostics`、`extensionSources`、`extensionPaths`；create 专有 `sessionId`、`name`、`cloud`；resume 专有 `allowTranscriptRecovery`、`suppressResumeEvent`、`continuePendingWork`。完整表格见 [04-api-reference.md](04-api-reference.md) §4.3。 |
| **5 生命周期** | SDK 先 `normalize*Options`（兼容层）→ `applyModeDefaults` → 抽出回调（handler 留本地，只发声明/能力位，如 `permissions.request`、`hooks.hasHandlers`、`skills.hasProvider`）→ 发送 `session.create`/`session.resume` → 按模式打 `options.update` 补丁。很多选项**不持久化**，冷恢复（runtime 重启后）必须重新提供（provider 凭据、`policy.managedSettings`、`tools.imageGeneration`、`execution.autopilot`、skill provider 等）。 |

**v1 兼容层（重要的源码发现）**：SDK 在运行时会把 v1 的扁平选项名**静默迁移**到 v2 分组（例如 `onPermissionRequest → permissions.onRequest`、`mcpServers → mcp.servers`、`streaming → events.streaming`、`connection → runtime`），迁移表由生成文件给出；但 TypeScript 类型只接受 v2 形状，旧的单数 `provider` 会直接抛 `TypeError`。源码注释称其为"私有的类型擦除兼容，不是另一套公开 API"——也就是给 JS 调用方（例如 `.mjs` 扩展）兜底用的。**Verified**（[optionsCompatibility.ts L105-L181](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L105-L181)，[generated/options-compatibility.ts L4-L423](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts#L4-L423)）。新代码一律使用 v2 形状。

**6 代码示例**（运行中修改可变子集；已类型检查的同类调用见 `examples/core-concepts/c04-context.ts`）

```typescript
// 运行中的会话：只能修改可变子集（patch 语义，省略=不变）
await session.rpc.options.update({
    inference: { reasoningEffort: "medium" },
    events: { streaming: true },
    execution: { limits: null }, // 显式 null 才是"清除"
});
```

（此片段改写自 [v2-breaking-changes.md L405-L412](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L405-L412)；已通过类型检查，但 `session.rpc.*` 的参数在类型检查环境中为 JS 推断的 `any`，字段正确性以文档为准，属 **Documented**。）

**7 注意事项**

- 不要用浅展开合并两份独立配置：`{ ...base, ...overrides }` 会用 `overrides.inference` 整体替换 `base.inference`（**Documented**，[v2-breaking-changes.md L292](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L292)）。
- `options.update` 是补丁，不接受工具 handler、provider 连接、配置目录发现、宿主注入的 managed settings（**Documented**，[v2-breaking-changes.md L394-L396](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L394-L396)）。
- 配置项与 v1 的对照见 [04-api-reference.md](04-api-reference.md) §4.5 迁移表。

**8 对应源码**：[types.ts L2954-L3098](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2954-L3098)、[L3868-L4695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3868-L4695)；[client.ts L2279-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2279-L2434)；[optionsCompatibility.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts)。

---

### 3.5 Authentication（认证）

| 维度 | 内容 |
|---|---|
| **1 定义** | v2 没有单一的 Auth 对象，认证分布在六个层面：①**runtime 进程级**：`github.token` / `github.useLoggedInUser`（仅 owned runtime）；②**会话级 GitHub 身份**：`github.token` 或 `github.tokenProvider`（二选一，多租户关键）；③**BYOK 模型凭据**：`inference.providers[].apiKey/bearerToken/apiKeyCommand/bearerTokenProvider`；④**Microsoft Entra**（实验性）：`entra`；⑤**MCP OAuth**：`mcp.onAuthRequest`；⑥**传输层令牌**：TCP 的 `connectionToken`、AHP host 的 `authentication`。 |
| **2 使用场景** | 单机：依赖已登录的 CLI 身份（`useLoggedInUser` 默认 true）；CI：环境变量令牌；多租户：每个会话传入用户自己的令牌或 `tokenProvider`；企业私有模型：BYOK；内部网关：`bearerTokenProvider` 对接托管身份。 |
| **3 API** | 选项见上；查询：`client.getAuthStatus()` → `{ isAuthenticated, authType?, host?, login?, statusMessage? }`（[types.ts L3590-L3610](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3590-L3610)）；账号管理：`client.rpc.account.*`（`getCurrentAuth`、`login`、`logout`、`getQuota`……）。 |
| **4 参数** | `useLoggedInUser` 默认为 `true`，但传了 `github.token` 时默认变成 `false`（**Verified**，[client.ts L1351-L1353](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1351-L1353)）；会话级 `token` 与 `tokenProvider` 同时出现抛 `github.token and github.tokenProvider are mutually exclusive`（**Verified**，[L2317-L2327](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2317-L2327)）；`tokenProvider` 返回的令牌必须带 `expiresIn`（秒），且校验后剩余时间要大于 1 小时（**Verified** 注释，[types.ts L155-L167](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L155-L167)）。 |
| **5 生命周期** | 进程级令牌在 runtime 启动时以环境变量传入（`COPILOT_SDK_AUTH_TOKEN` + `--auth-token-env`，**Verified**，[client.ts L4573-L4575](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4573-L4575)、[L4641-L4643](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4641-L4643)），附着模式下不能设置；会话级令牌在 create/resume 时解析为完整身份；`tokenProvider` 在初始获取时失败会让 create/resume 直接失败，不会回落到环境身份（**Documented**，[README.md L482](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L482)）；BYOK 凭据**不持久化**，冷恢复必须重新提供。 |

认证优先级（**Documented**，[auth/authenticate.md L588-L598](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L588-L598)，文档仍写 v1 名 `gitHubToken`，对应 v2 的 `github.token`）：显式令牌 → `GITHUB_COPILOT_API_TOKEN`+`COPILOT_API_URL` → 环境变量 `COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN` → 已存储的 CLI OAuth 凭据 → `gh auth`。

**6 代码示例**（已类型检查：`examples/core-concepts/c09-cloud-remote-auth.ts` 节选）

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

declare function acquireUserToken(host: string): Promise<string>;

const client = new CopilotClient({
    mode: "coding-agent",
    github: { useLoggedInUser: false }, // 不使用本机已登录身份与环境变量令牌
});

// 会话级身份（多租户）：token 与 tokenProvider 二选一
const perUser = await client.createSession({
    permissions: { onRequest: approveAll },
    github: {
        tokenProvider: async ({ host }) => ({
            kind: "token",
            accessToken: await acquireUserToken(host),
            expiresIn: 8 * 60 * 60,
        }),
    },
});
console.log(await client.getAuthStatus());
```

**7 注意事项**

- 客户端级令牌认证的是 runtime 进程；会话级令牌决定内容排除、模型路由和配额（**Verified** 注释，[types.ts L4299-L4308](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4299-L4308)）。多租户下绝不要共享一个令牌（**Documented**，[multi-tenancy.md L668-L675](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/multi-tenancy.md#L668-L675)）。
- `approveAll` 与 `github.fetchManagedSettings: true` 冲突（运行时抛错），见 3.17。
- Entra：`entra.tokenProvider` 需要 runtime 在握手中回应支持，否则 `start()` 抛 `This runtime does not support host-owned Entra token providers.`（**Verified**，[client.ts L4140-L4142](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4140-L4142)）。
- 更完整的认证与 BYOK 细节见 [12-auth-models.md](12-auth-models.md)。

**8 对应源码**：[types.ts L3785-L3811（ClientGitHubOptions）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3785-L3811)；[L4275-L4357（SessionGitHubOptions）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4275-L4357)；[L3187-L3270（NamedProviderConfig）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3187-L3270)；[entra.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts)。

---

### 3.6 Lifecycle（客户端与会话生命周期）

| 维度 | 内容 |
|---|---|
| **1 定义** | 生命周期分三条线：**客户端**（start/stop/forceStop/异步释放）、**会话**（create → 活跃 → disconnect/resume → delete）、**会话生命周期事件**（`onLifecycle`：`session.created/deleted/updated/foreground/background`，主要用于 TUI+server 模式）。 |
| **2 使用场景** | 服务端优雅退出、断线恢复、会话清理、多客户端协同（前台会话切换）。 |
| **3 API** | `client.start/stop/forceStop`、`await using client`；`session.disconnect()`、`await using session`；`client.resumeSession(id, opts)`；`client.deleteSession(id)`；`client.onLifecycle(type?, handler)`；`client.getForegroundSessionId/setForegroundSessionId`。 |
| **4 参数** | `stop()` 无参数，返回 `Error[]`；`deleteSession(id)`；`onLifecycle` 支持类型化与通配两种重载（[types.ts L3619-L3698](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3619-L3698)）。 |
| **5 生命周期** | 见下图。 |

```mermaid
stateDiagram-v2
    [*] --> ClientDisconnected: new CopilotClient()
    ClientDisconnected --> Connecting: start() / 首个便捷方法
    Connecting --> Connected: 握手成功（protocol 4）
    Connecting --> Error: 启动失败（自动 forceStop 清理）
    Connected --> ClientDisconnected: stop()（各会话 detach，共享 10s 截止）
    Connected --> ClientDisconnected: forceStop() / 传输关闭 / 子进程退出
    Error --> Connecting: 再次 start()

    state SessionLifecycle {
        [*] --> Registered: createSession（先注册再发 session.create）
        Registered --> Active: session.create 成功
        Active --> Detached: disconnect()（session.detach，磁盘数据保留）
        Detached --> Active: resumeSession(id)（新的 SDK 句柄）
        Active --> Deleted: client.deleteSession(id)
        Detached --> Deleted: client.deleteSession(id)
    }
```

（图中 `SessionLifecycle` 表示客户端处于 Connected 时单个会话的状态；客户端断开会让其中所有会话一起变为断开。）

**关键行为（Verified）**：

- `createSession` 在发出 `session.create` **之前**就注册会话对象，这样 runtime 在创建过程中发来的会话级请求（如 `sessionFs.writeFile`）与早期事件不会丢（[client.ts L2568-L2577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2568-L2577)、[L2663-L2677](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2663-L2677)）；尚未注册会话的事件会被暂存，最多 8192 条（[client.ts L227](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L227)）。
- `disconnect()` 发送 `session.detach`（失败自动重试一次），成功后清空该会话所有处理器；之后再 `on()` 会抛 `Session is disconnected`（[session.ts L3346-L3370](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3370)，[L1689-L1691](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1689-L1691)）。
- `deleteSession` 发送 `session.delete`，失败时抛 `Failed to delete session <id>: <error>`，并丢弃该 ID 的暂存事件，防止新建同名会话收到旧事件（[client.ts L4225-L4263](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4225-L4263)）。
- `stop()`：每个会话最多 3 次带退避的 detach、共享 10 秒截止 → `runtime.shutdown`（仅 owned）→ 关连接 → 等待子进程退出；会话数据保留（[client.ts L1761-L2021](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1761-L2021)）。

**6 代码示例**（已类型检查：`examples/api-ref/09-lifecycle.ts` 节选）

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

await using client = new CopilotClient({ mode: "coding-agent" }); // 作用域结束自动 stop()

client.onLifecycle("session.deleted", (event) => console.log("deleted", event.sessionId));

{
    await using session = await client.createSession({ permissions: { onRequest: approveAll } });
    await session.sendAndWait("hello");
    // 离开块作用域时自动 disconnect()：释放内存资源，磁盘数据保留，可 resume
}

const keep = await client.createSession({ permissions: { onRequest: approveAll } });
const id = keep.sessionId;
await keep.disconnect(); // 可恢复
await client.deleteSession(id); // 不可恢复
```

**7 注意事项**

- `disconnect()` ≠ 删除：要永久删除必须 `deleteSession`；`stop()` 也不删除会话数据（**Verified**，[session.ts L3325-L3345](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3325-L3345) 注释）。
- `resumeSession` 返回**新的** SDK 句柄，不会继承旧句柄上注册的回调；所有回调要重新传入（**Documented**，[v2-breaking-changes.md L542](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L542)；**Verified**：resume 路径新建 `CopilotSession`，[client.ts L3109-L3121](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3109-L3121)）。
- 会话生命周期事件来自 runtime 的 `session.lifecycle` 通知；源码注释把它们标注为 "TUI+server 模式" 用途（**Verified**，[types.ts L3612-L3686](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3612-L3686)，[client.ts L5091](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5091)）。普通 in-process 部署下能收到哪些生命周期事件 **Unknown**（未实测）。

**8 对应源码**：[client.ts L1745-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L2085)、[L4225-L4529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4225-L4529)；[session.ts L3346-L3375](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3375)。

---


## B. 会话层

### 3.7 Session（`CopilotSession`）

| 维度 | 内容 |
|---|---|
| **1 定义** | `CopilotSession` 代表 runtime 里的一个**会话**（一段可持久化、可恢复的对话 + 工具状态 + 工作区）。SDK 侧对象只持有会话 ID、连接引用和本地回调表；对话历史、计划、checkpoint 全在 runtime 的会话状态目录中。构造函数标注为 `@internal`，只能通过 `client.createSession()`/`resumeSession()` 获得。**Verified**（[session.ts L615](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L615)，[L833-L851](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L833-L851)） |
| **2 使用场景** | 每个独立任务/对话/用户一个会话；需要跨进程或重启继续时用相同 `sessionId` resume；同一个 runtime 中可以并发多个会话。 |
| **3 API** | 属性：`sessionId`、`workspacePath`、`capabilities`、`ui`、`rpc`、`workflow`、`openCanvases`、`permissionModeResult`、`transcriptRecovery`。方法：`send`、`sendAndWait`、`on`、`abort`、`getEvents`、`getRawEvents`、`setModel`、`setAutoTier`、`setFusionTier`、`setTools`、`log`、`setSessionCreationHandler`、`disconnect`、`[Symbol.asyncDispose]`。 |
| **4 参数** | 由 `CreateSessionOptions`/`ResumeSessionOptions` 决定（见 3.4、[04-api-reference.md](04-api-reference.md) §4.3）。 |
| **5 生命周期** | 会话 ID：调用方提供或 SDK 端 `randomUUID()`（云会话由服务端分配）；先注册后发 RPC；`session.create` 返回 `workspacePath`、`capabilities`、`permissionModeResult`；运行期通过事件与反向请求交互；`disconnect()` 后对象不可再用（[client.ts L2568-L2577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2568-L2577)，[L2879-L2931](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2879-L2931)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c02-session-message-event.ts` 节选）

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({ permissions: { onRequest: approveAll } });

console.log(session.sessionId, session.workspacePath, session.capabilities.ui);
const history = await session.getEvents();
console.log(history.filter((e) => e.type === "assistant.message").length);
```

**7 注意事项**

- `session.rpc` 是**会话级生成 RPC**（347 个方法，如 `session.rpc.mode.set`、`session.rpc.history.compact`），每次调用自动带上 `sessionId`（**Verified**，published dist/generated/rpc.js `createSessionRpc`，[rpc.js:3883](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)；[session.ts L873-L878](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L873-L878)）。
- `session.workflow` 只是对 `session.rpc.workflow.*` 的友好封装；工作流本身只能由扩展通过 `joinSession({ workflows })` 注册（见 3.24）。
- `workspacePath` 只在启用 infinite sessions 时存在，目录包含 `checkpoints/`、`plan.md`、`files/`（**Verified** 注释，[session.ts L947-L954](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L947-L954)）。
- 会话断开后（`disconnect()`、`deleteSession()`、连接丢失），SDK 会中止所有待决的外部工具 `AbortSignal`、拒绝等待中的 `sendAndWait`，并清空全部处理器（**Verified**，[session.ts L1546-L1609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1546-L1609)）。

**8 对应源码**：[session.ts L615-L1007](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L615-L1007)；[L3303-L3609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3303-L3609)。

---

### 3.8 Model（模型）

| 维度 | 内容 |
|---|---|
| **1 定义** | v2 **没有 Model 类**。"模型"体现为：会话根选项 `model: string`（模型选择 ID）、调优分组 `inference`、`listModels()` 返回的生成类型 `Model[]`、运行时切换方法 `setModel`/`setAutoTier`/`setFusionTier`，以及 BYOK 模型注册表（`inference.providers` + `inference.models`）。**Verified**（[types.ts L2965](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2965)，[L3868-L3928](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3868-L3928)） |
| **2 使用场景** | 选择具体模型（`"gpt-5"`、`"claude-sonnet-4.5"`）；交给 Auto 路由（`"auto"` + tier）；Copilot Fusion（`"fusion"` + `fusionTier`）；接入私有/本地模型（BYOK：OpenAI 兼容、Azure、Anthropic、Ollama……）；按 agent 指定模型。 |
| **3 API** | `client.listModels()`（缓存）、`client.rpc.models.list({})`；`session.setModel(id, opts)`、`session.setAutoTier(tier \| null)`、`session.setFusionTier(tier)`、`session.rpc.model.getCurrent()` 等 9 个 `model.*` RPC；客户端 `models.onListModels` 覆盖模型列表。 |
| **4 参数** | `inference`：`reasoningEffort`（字符串，模型自定义级别）、`reasoningSummary`、`contextTier`（`"default" \| "long_context"`）、`capabilities`（能力覆盖，如 `supports.vision`）、`allowMultipleToolCalls`、`providers`、`models`、`defaultProvider`、`enableCitations`；`github.capi`：`enabled`、`autoTier`、`fusionTier`、`enableWebSocketResponses`；`policy.allowedModels`。（[types.ts L2591-L2597](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2591-L2597)、[L2717-L2773](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2717-L2773)、[L3931-L3978](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3931-L3978)） |
| **5 生命周期** | 初始模型在 create/resume 时设定；`setModel` 对**下一条消息**生效且保留历史（[session.ts L3403-L3459](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3403-L3459)）；`setAutoTier` 只是登记请求，在后续某个使用 `auto` 模型的用户 turn 成功拿到模型时才提交，结果通过 `session.model_change` 或临时事件 `session.auto_tier_switch_failed` 观察（[L3461-L3498](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3461-L3498)）。`listModels()` 首次成功后缓存，连接断开清空；设置了 `onListModels` 时不启动 runtime（[client.ts L3985-L4089](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3985-L4089)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/07-model.ts` 节选）

```typescript
import { CopilotClient, approveAll, type NamedProviderConfig, type ProviderModelConfig } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const providers: NamedProviderConfig[] = [
    { name: "gateway", type: "openai", baseUrl: "https://models.example.com/v1", apiKey: process.env.MODEL_API_KEY },
];
const byokModels: ProviderModelConfig[] = [
    { provider: "gateway", id: "chat", modelId: "gpt-4o", wireModel: "my-deployment" },
];
const session = await client.createSession({
    model: "gateway/chat", // BYOK 选择 ID 是 provider/id
    inference: { providers, models: byokModels, reasoningEffort: "low" },
    github: { capi: { enabled: false } }, // 只保留 BYOK 目录
    permissions: { onRequest: approveAll },
});
await session.setModel("gateway/chat", { reasoningEffort: "high" });
```

**7 注意事项**

- 旧的单数 `provider` 选项已被移除：传入会抛 `inference.provider is no longer supported; use inference.providers and inference.models`（`inference` 内）或 `TypeError`（会话根上）（**Verified**，[client.ts L2322-L2326](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2322-L2326)，[optionsCompatibility.ts L107-L111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L107-L111)）。
- `inference.providers` 与 `models` 标注为实验性；凭据不持久化，冷恢复要重新提供，`bearerTokenProvider` 回调还要在每次 resume 时重新注册（**Verified**，[types.ts L3893-L3913](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3893-L3913)；**Documented**，[v2-breaking-changes.md L542](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L542)）。
- `setModel` 的 `autoTier` 只在模型为 `auto` 时被接受，且不能与 `fusionTier` 同用（**Verified** 注释，[session.ts L3427-L3455](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3427-L3455)）。
- BYOK 图像生成**不支持**（**Unsupported**，[types.ts L1005-L1012](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1005-L1012)）。模型与 BYOK 的完整讨论见 [12-auth-models.md](12-auth-models.md)。

**8 对应源码**：[client.ts L3999-L4089](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3999-L4089)；[session.ts L3403-L3526](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3403-L3526)；[types.ts L3187-L3347](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3187-L3347)、[L3868-L3928](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3868-L3928)。

---

### 3.9 Message（消息）

| 维度 | 内容 |
|---|---|
| **1 定义** | v2 **没有 Message 类**。"发送消息"= 调用 `session.send(MessageOptions \| string)` 或 `sendAndWait(...)`；消息在事件流里表现为 `user.message`（用户/系统输入）与 `assistant.message`（模型输出，含 `toolRequests`、`originatingMessageId`）。**Verified**（[types.ts L3356-L3455](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3356-L3455)，[session.ts L1028-L1073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1073)） |
| **2 使用场景** | 用户提问；应用注入上下文（`source: "system"`）；运行中"转向"（`mode: "immediate"`）；排队后续任务（`"enqueue"`，默认）；多模态（图片附件）；结构化输出（`responseSchema`）。 |
| **3 API** | `send(prompt)` / `send(options)` → `Promise<string>`（**用户消息 ID**，不是回复 ID）；`sendAndWait(prompt, timeout?)`、`sendAndWait(options, timeout?)` → `AssistantMessageEvent \| undefined`；`sendAndWait(options, schema, timeout?)` → 解析后的 `TResult`；原始 RPC `session.rpc.send`、`session.rpc.sendMessages`（暴露完整 `responseFormat`）。 |
| **4 参数** | `prompt`（必填）、`source`（`"user" \| "system" \| agent-${id} \| automation-${id}`）、`attachments`（`file`/`directory`/`selection`/`blob`/扩展上下文）、`mode`（`"enqueue" \| "immediate"`）、`agentMode`（`"interactive" \| "plan" \| "autopilot" \| "shell"`）、`requestHeaders`、`displayPrompt`、`clientTurnId`、`responseSchema`。 |
| **5 生命周期** | `send` 在 runtime **接纳**消息后立即返回；随后 runtime 依次产生 `user.message` → turn/工具事件 → `assistant.message` → `session.idle`。`sendAndWait` 优先使用"请求相关的完成 RPC" `session.sendAndWait`；若 runtime 返回 MethodNotFound，则回退为基于事件的等待（非 autopilot 的 `session.idle`，或匹配 requestId 的 `session.autopilot_stopped`），并按 `originatingMessageId` 挑选本请求的根 agent 回复（**Verified**，[session.ts L1115-L1421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1115-L1421)）。超时只停止等待，不中止 runtime 工作（[L1091](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1091)）。 |

交付模式语义（**Documented**，[steering-and-queueing.md L5-L35](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/steering-and-queueing.md#L5-L35)、[L660-L668](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/steering-and-queueing.md#L660-L668)）：`"immediate"` 在下一次 LLM 调用前注入**当前** turn；`"enqueue"` 进入 FIFO 队列，当前 turn 结束后处理；会话空闲时两者都立即开启新 turn。

**6 代码示例**（已类型检查：`examples/core-concepts/c02-session-message-event.ts` 节选）

```typescript
import { readFile } from "node:fs/promises";

const png = (await readFile("./diagram.png")).toString("base64");
await session.send({
    prompt: "Explain this diagram",
    attachments: [{ type: "blob", data: png, mimeType: "image/png", displayName: "diagram.png" }],
});
// 正在运行时插入“转向”消息（immediate），而非排队（enqueue，默认）
await session.send({ prompt: "Focus on the database layer only", mode: "immediate" });
// 应用生成的上下文
await session.send({ prompt: "CI is green again", source: "system" });
```

**7 注意事项**

- 结构化输出：类型化重载要求第二个参数同时具备 `toJSONSchema()` 与 `parse()`（Zod 满足）；同时在 options 里再给 `responseSchema` 会抛错；`mode: "immediate"` 不能请求结构化输出（**Verified**，[session.ts L1122-L1141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1122-L1141)）。
- 回复挑选规则：带非空 `agentId` 的子 agent 事件**不会**完成等待也不会作为回复（**Verified**，[session.ts L1084](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1084)、[L1207](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1207)）。
- `send` 本身不做本地 "已断开" 检查，错误来自 runtime 的 RPC 响应；`sendAndWait` 的完成 RPC 路径会先检查并抛 `Session is disconnected`（**Verified**，[session.ts L1036-L1047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1036-L1047)，[L1336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1336)）。
- 图片附件的模型侧表现（BYOK chat-completions 下被转换为 `image_url` 数据 URI）见 [09-multimodal.md](09-multimodal.md)（**Verified (Probe 1.0.95)**）。

**8 对应源码**：[types.ts L3351-L3455](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3351-L3455)；[session.ts L1009-L1537](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1009-L1537)。

---

### 3.10 Event（事件）

| 维度 | 内容 |
|---|---|
| **1 定义** | `SessionEvent` 是由 runtime schema 生成的判别联合（按 `type` 区分），共 159 种事件类型；SDK 只把其中 `permission.requested` 的数据类型替换为带 `managedApprovalRequired` 的手写版本。**Verified**（[generated/session-events.ts L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12)，[types.ts L190-L192](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L190-L192)；完整事件清单见附录 [appendix-session-events.md](appendix-session-events.md)） |
| **2 使用场景** | 渲染 UI（消息、推理、工具进度）、审计、计费统计（`assistant.usage`）、错误处理（`session.error`）、完成判断（`session.idle`）、子 agent 可视化（`subagent.*`）。 |
| **3 API** | `session.on(type, handler)`（类型化）、`session.on(handler)`（通配），均返回取消订阅函数；`events.onEvent`（在 create/resume RPC **之前**注册）；`session.getEvents()` / `getRawEvents()`（历史）；客户端级 `onLifecycle`。 |
| **4 参数** | 事件信封字段：`id`（UUID）、`parentId`（前一事件，形成链）、`timestamp`、`type`、`data`、`agentId?`（子 agent 实例）、`ephemeral?`（为 true 时不写入磁盘日志）、`checkpoint?`、`occurredAt?`（**Verified**，[generated/session-events.ts L2531-L2567](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2531-L2567)）。 |
| **5 生命周期** | runtime 发 `session.event` 通知 `{sessionId, event}` → `handleSessionEventNotification` 找到会话（未注册则暂存，上限 8192）→ `_dispatchEvent`：先 `_handleBroadcastEvent`（SDK 内部处理：外部工具、权限、MCP OAuth、命令、elicitation、能力变化、canvas），再类型化处理器，再通配处理器（**Verified**，[client.ts L5463-L5487](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5487)，[session.ts L1724-L1873](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1873)）。 |

常用事件分组（**Verified**，事件名来自生成文件）：

| 分组 | 代表事件 | 是否持久化 |
|---|---|---|
| 会话 | `session.start`、`session.resume`、`session.idle`、`session.error`、`session.warning`、`session.info`、`session.model_change`、`session.compaction_start/complete`、`session.task_complete`、`session.autopilot_stopped`、`session.shutdown` | `idle`/`autopilot_stopped` 为 ephemeral，其余多为可持久化 |
| 消息与推理 | `user.message`、`assistant.turn_start/turn_end`、`assistant.message`、`assistant.reasoning`、`assistant.usage`、`assistant.intent` | `assistant.usage` 为 ephemeral |
| 流式 | `assistant.message_delta`、`assistant.reasoning_delta`、`assistant.streaming_delta`、`assistant.tool_call_delta` | ephemeral |
| 工具 | `tool.execution_start/progress/complete`、`tool.shell_output`、`external_tool.requested/completed` | progress 为 ephemeral |
| 权限与交互 | `permission.requested/completed`、`elicitation.requested/completed`、`command.execute`、`capabilities.changed` | 视类型 |
| 子 agent | `subagent.selected/started/completed/failed/deselected` | 可持久化 |
| Hook | `hook.start/progress/end` | progress 为 ephemeral |

**6 代码示例**（已类型检查：`examples/core-concepts/c02-session-message-event.ts` 节选）

```typescript
import type { SessionEvent } from "@microsoft/copilot-sdk";

session.on("tool.execution_start", (e) => console.log("tool start", e.data.toolName));
session.on("session.idle", (e) => console.log("idle; aborted =", e.data.aborted === true));
session.on((e: SessionEvent) => {
    if (e.ephemeral) return; // 只关心会持久化的事件
    console.log(e.id, e.parentId, e.type);
});
```

**7 注意事项**

- 处理器内抛出的异常会被 SDK **静默吞掉**（`catch (_error) { /* Handler error */ }`），务必在处理器内部自己记录错误（**Verified**，[session.ts L1733-L1751](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1733-L1751)）。
- SDK 内部的工具/权限处理在用户监听器**之前**同步启动，所以你的 `external_tool.requested` 监听器看到事件时 handler 已经在运行（**Verified**，[session.ts L1724-L1731](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1731)；**Verified (Probe 1.0.95)** 事件顺序）。
- 想不漏掉 `session.start` 等早期事件，用 `events.onEvent`（它在发送 create/resume RPC 前注册）（**Verified**，[client.ts L2646-L2648](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2646-L2648)，[L3170-L3172](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3170-L3172)）。
- 已断开的会话上调用 `on()` 会抛 `Session is disconnected`（**Verified**，[session.ts L1689-L1691](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1689-L1691)）。
- 含超出 JS 安全整数的值时用 `getRawEvents()`（bigint 保真）（**Verified**，[session.ts L3312-L3323](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3312-L3323)）。

**8 对应源码**：[types.ts L3460-L3477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3460-L3477)；[session.ts L1637-L1873](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1637-L1873)；[client.ts L5463-L5487](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5487)。

---

### 3.11 Streaming（流式输出）

| 维度 | 内容 |
|---|---|
| **1 定义** | v2 **没有**独立的 stream 对象、AsyncIterator 或 SSE 接口。"流式"只是一个事件开关：`events.streaming: true` 时 runtime 额外发出临时（ephemeral）的增量事件 `assistant.message_delta`、`assistant.reasoning_delta`；最终的 `assistant.message`/`assistant.reasoning` 无论是否开启都会发送。**Verified**（[types.ts L4579-L4608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4579-L4608)）；**Documented**（[README.md L1141-L1196](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1141-L1196)） |
| **2 使用场景** | 聊天 UI 逐字渲染；长回答进度提示；推理过程展示。 |
| **3 API** | `events.streaming`、`events.includeSubAgentStreamingEvents`；`session.on("assistant.message_delta", ...)` 等。 |
| **4 参数** | `streaming` 默认 `false`；`includeSubAgentStreamingEvents` 默认 `true`（SDK 在线上载荷里显式补成 `true`），设为 `false` 时只转发子 agent 的非流式事件和 `subagent.*` 生命周期事件（**Verified**，[client.ts L2831-L2835](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2831-L2835)）。`AssistantMessageDeltaData = { deltaContent, messageId, fusion? }`（[generated/session-events.ts L9507-L9522](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9507-L9522)）。 |
| **5 生命周期** | 每次模型调用：`assistant.message_start`（ephemeral）→ 若干 `assistant.message_delta` → `assistant.message`（完整内容，带相同 `messageId`）。工具调用参数流为 `assistant.tool_call_delta`；shell 输出为 `tool.shell_output`（追加式分块，替代已移除的 `tool.execution_partial_result`）（**Documented**，[v2-breaking-changes.md L682](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L682)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c03-streaming.ts`）

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    events: { streaming: true, includeSubAgentStreamingEvents: false },
});

const buffers = new Map<string, string>();
session.on("assistant.message_delta", (e) => {
    buffers.set(e.data.messageId, (buffers.get(e.data.messageId) ?? "") + e.data.deltaContent);
});
session.on("assistant.reasoning_delta", (e) => process.stderr.write(e.data.deltaContent));
session.on("assistant.message", (e) => {
    // 最终消息总会到达（无论是否开启 streaming），以它为准
    console.log("\nfinal:", e.data.content === (buffers.get(e.data.messageId) ?? e.data.content));
});
await session.sendAndWait("Tell me a two-line poem");
```

**7 注意事项**

- 增量事件是 ephemeral 的：不写入 `events.jsonl`，resume 后不会重放；历史只保留最终消息（**Verified**，事件持久化标记见 [generated/session-events.ts L9464](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9464) 附近；每种事件的持久化属性见附录 [appendix-session-events.md](appendix-session-events.md)）。
- 子 agent 的增量事件带 `agentId`；只渲染主回答时要过滤（`if (e.agentId) return`）。
- 结构化输出下流式事件仍是普通文本，中间消息不一定是合法 JSON（**Documented**，[README.md L781-L783](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L781-L783)）。
- 完整的事件时序与渲染策略见 [05-session-context.md](05-session-context.md) 与 [15-observability.md](15-observability.md)。

**8 对应源码**：[types.ts L4579-L4608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4579-L4608)；[client.ts L2831-L2835](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2831-L2835)、[L3394-L3398](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3394-L3398)。

---

### 3.12 Context（上下文）

| 维度 | 内容 |
|---|---|
| **1 定义** | v2 **没有**名为 Context 的 API。模型在每一轮看到的"上下文"由 runtime 组装，SDK 通过多组选项影响它：①系统提示（`systemMessage`：`append`/`replace`/`customize` + 段落级覆盖与转换回调）；②自定义指令（`instructions.*`：仓库 `AGENTS.md`/`.github/copilot-instructions.md` 等的发现与组织级文本）；③工作目录与可访问目录（`workingDirectory`、`filesystem.additionalDirectories`）；④消息附件；⑤技能、记忆、MCP/工具描述；⑥上下文窗口管理（infinite sessions 压缩、`history.*` RPC）。另有一个容易混淆的类型 `SessionContext`——它只是会话元数据里的工作目录/git 信息（`workingDirectory`、`gitRoot`、`repository`、`branch`），用于 `listSessions` 过滤。**Verified**（[types.ts L3482-L3491](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3482-L3491)） |
| **2 使用场景** | 定制语气/规则；为多租户剥离环境信息；注入组织规范；限定 agent 可见目录；控制上下文长度与成本。 |
| **3 API** | 选项：`systemMessage`、`instructions`、`filesystem`、`workingDirectory`、`configDirectory`、`enableConfigDiscovery`；常量 `SYSTEM_MESSAGE_SECTIONS`；RPC：`session.rpc.instructions.getSources()`、`session.rpc.history.{compact, clearContext, rewind, ...}`、`session.rpc.metadata.*`。 |
| **4 参数** | 可寻址段落：`preamble`、`identity`、`tone`、`tool_efficiency`、`environment_context`、`code_change_rules`、`guidelines`、`safety`、`tool_instructions`、`custom_instructions`、`runtime_instructions`、`last_instructions`；段落动作：`replace`/`remove`/`append`/`prepend`/`preserve`/转换函数（**Verified**，[types.ts L1337-L1477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1337-L1477)）。 |
| **5 生命周期** | 转换函数不会被序列化：SDK 把它替换成 `{ action: "transform" }`，runtime 渲染提示时通过反向请求 `systemMessage.transform` 回调本进程；回调抛错时**保留原文**（**Verified**，[client.ts L745-L781](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L745-L781)，[session.ts L3113-L3136](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3113-L3136)）。empty 模式默认移除 `environment_context` 段（见 3.2）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c04-context.ts`）

```typescript
import { CopilotClient, approveAll, SYSTEM_MESSAGE_SECTIONS } from "@microsoft/copilot-sdk";

console.log(Object.keys(SYSTEM_MESSAGE_SECTIONS)); // customize 模式可寻址的段落 ID

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    workingDirectory: "/repos/shop",
    filesystem: { additionalDirectories: ["/repos/shared-lib"], trackFileChanges: true },
    instructions: {
        organizationText: "Follow ACME secure-coding guideline v3.",
        skipCustomInstructions: false,
    },
    systemMessage: {
        mode: "customize",
        sections: {
            tone: { action: "replace", content: "Be terse." },
            environment_context: { action: "remove" },
            custom_instructions: {
                action: (current) => `${current}\n(Generated at ${new Date().toISOString()})`,
            },
        },
        content: "Always cite file paths.",
    },
});
// 观察实际生效的上下文来源（实验性 RPC）
const sources = await session.rpc.instructions.getSources();
const compacted = await session.rpc.history.compact({}); // 手动压缩上下文
console.log(sources, compacted);
```

**7 注意事项**

- `systemMessage.mode: "replace"` 会移除 SDK 管理的全部系统提示，**包括安全约束**（**Verified** 注释，[types.ts L1431-L1443](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1431-L1443)）。
- 未知段落 ID 的内容型覆盖会被追加到附加指令，未知段落上的 `remove` 静默无效（**Verified** 注释，[types.ts L1454-L1459](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1454-L1459)）。
- `filesystem.additionalDirectories` 是访问授权的一部分，不持久化，resume 时要重新提供（**Verified** 注释，[types.ts L4368-L4373](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4368-L4373)）。
- 系统提示的实际内容由 runtime 生成，本书不复制其文本，概要见 [05-session-context.md](05-session-context.md)。

**8 对应源码**：[types.ts L1337-L1477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1337-L1477)、[L4360-L4425](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4360-L4425)；[client.ts L745-L781](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L745-L781)、[L2343-L2377](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2343-L2377)。

---


## C. 能力扩展层

### 3.13 Tool（内置工具与工具暴露控制）

| 维度 | 内容 |
|---|---|
| **1 定义** | "工具"是模型可以调用的函数。v2 中有四个来源：**builtin**（runtime 内置：`bash`、`view`、`create`、`edit`、`grep`、`glob`、`web_fetch`、`task`、`skill`……）、**mcp**（MCP 服务器提供）、**custom**（SDK 通过 `tools.definitions` 声明，或自定义 agent 带来）、以及插件/扩展贡献的工具。内置工具的实现完全在 runtime 中，SDK 侧只能**过滤**与**配置**它们，没有"内置工具对象"。**Verified**（[toolSet.ts L32-L54](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L32-L54)）；内置工具清单 **Verified (Probe 1.0.95)**（`tools.list` 在未认证时返回 `bash, read_bash, stop_bash, list_bash, glob, grep, create, edit, skill, view, web_fetch, task, read_agent, list_agents, write_agent`，见 [06-tool-system.md](06-tool-system.md)）。 |
| **2 使用场景** | 收窄 agent 能力面（多租户、只读审查）；替换内置工具实现（`overridesBuiltInTool`）；控制工具发现（tool search 延迟加载）；控制大输出落盘；开启图像生成。 |
| **3 API** | `tools.availableTools` / `tools.excludedTools`（字符串数组或 `ToolSet`）；`ToolSet.addBuiltIn/addMcp/addCustom/toArray`；`BuiltInTools.Isolated`；`tools.search`（`ToolSearchConfig`）；`tools.largeOutput`；`tools.imageGeneration`；`tools.manageScheduleEnabled`；`client.rpc.tools.list({})`（实验性）；`session.rpc.tools.*`（12 个，含 `getCurrentMetadata`、`listPendingRequests`、`handlePendingToolCall`）。 |
| **4 参数** | 过滤模式：裸名（跨来源精确匹配）或 `builtin:*`、`builtin:<n>`、`mcp:*`、`mcp:<server>-<tool>`、`custom:*`、`custom:<n>`；`excludedTools` 永远优先；工具名必须匹配 `/^[a-zA-Z0-9_-]+$/`（**Verified**，[types.ts L4035-L4057](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4035-L4057)，[toolSet.ts L18-L30](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L18-L30)）。tool search 默认阈值 30（[types.ts L1046-L1059](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1046-L1059)）；大输出默认阈值 20480 字节（[L2567-L2585](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2567-L2585)）。 |
| **5 生命周期** | 过滤列表在 create/resume 时下发；`ToolSet` 在 SDK 侧被转成字符串数组；运行中可用 `session.rpc.options.update({ tools: ... })` 修改过滤（属于可变子集）。 |

**6 代码示例**（已类型检查：`examples/api-ref/02-session-create.ts` 节选）

```typescript
import { CopilotClient, approveAll, ToolSet } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    tools: {
        availableTools: new ToolSet().addBuiltIn(["view", "grep", "glob"]).addCustom("*"),
        excludedTools: ["bash"],
    },
});
```

**7 注意事项**

- **过滤不是授权**：允许某个工具并不等于批准它的每次调用，权限仍由 3.17 的权限流程决定（**Verified** 注释，[types.ts L4007](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4007)；**Documented**，[v2-breaking-changes.md L301](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L301)）。
- 不存在"裸通配"`"*"`：传入会抛 `Invalid tools.availableTools entry '*': there is no bare wildcard...`，必须写 `builtin:*`/`mcp:*`/`custom:*`（**Verified**，[client.ts L720-L743](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L720-L743)）。
- `ToolSet.addBuiltIn("foo")` 只匹配 runtime 在注册时归类为 builtin 的工具，不按名字前缀猜测来源（**Verified** 注释，[toolSet.ts L36-L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L36-L40)）。
- Node 高层 `SessionToolOptions` **不包含** `webSearch`（线协议里有 `tools.webSearch`），网页搜索的实际可用路径见 [07-web-search.md](07-web-search.md)（**Verified**，[types.ts L4008-L4064](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4008-L4064)；[v2-breaking-changes.md L335](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L335)）。

**8 对应源码**：[toolSet.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts)；[types.ts L4008-L4064](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4008-L4064)；[client.ts L2220-L2241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2241)。

---

### 3.14 Custom Tool（自定义工具）

| 维度 | 内容 |
|---|---|
| **1 定义** | 由应用声明、在**本进程**执行的工具。`Tool<TArgs>` 包含名称、描述、参数 schema（Zod 或 JSON Schema）和可选 `handler`；`defineTool()` 只是把参数原样组装成 `Tool`，主要价值是让 TypeScript 从 Zod schema 推断 handler 参数类型。**Verified**（[types.ts L903-L998](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L903-L998)） |
| **2 使用场景** | 访问业务 API/数据库；把内部能力暴露给 agent；替换内置工具（如自定义 `tool_search_tool`、`apply_patch`）；"仅声明"工具让宿主人工应答（审批流）。 |
| **3 API** | `defineTool(name, config)`；`tools.definitions`；`session.setTools(tools)`（实验性，运行中整体替换本客户端的工具）；`convertMcpCallToolResult()`；低层 `session.rpc.tools.handlePendingToolCall({ requestId, result \| error })`、`listPendingRequests()`。 |
| **4 参数** | `Tool` 字段：`name`、`title?`、`description?`、`parameters?`、`handler?`、`overridesBuiltInTool?`、`skipPermission?`、`defer?: "auto" \| "never"`、`metadata?`、`isTerminal?`、`idempotent?`、`namespace?`。handler 签名 `(args, invocation: ToolInvocation) => unknown`；`ToolInvocation` 含 `sessionId`、`toolCallId`、`toolName`、`arguments`、`signal`、`agentId?`、`requestId?`、`traceparent?`、`tracestate?`、`availableTools?`（仅 tool search 工具）、`reportProgress?()`（[types.ts L822-L874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L822-L874)）。 |
| **5 生命周期** | create 时 SDK 把每个工具映射为线上声明 `{name, title, description, parameters: toJsonSchema(...), overridesBuiltInTool, skipPermission, hasHandler, defer, metadata, isTerminal, idempotent, namespace}`，handler 留在本地表（[client.ts L2714-L2728](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2714-L2728)，[session.ts L2252-L2286](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2252-L2286)）。调用时 runtime 先做权限检查（kind `custom-tool`），再广播 `external_tool.requested`；SDK 执行 handler，结果规范化后经 `session.tools.handlePendingToolCall` 回传；`external_tool.completed` 会中止 handler 的 `signal`（[session.ts L1760-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1760-L1800)，[L1917-L2086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086)）。 |

结果规范化规则（**Verified**，[session.ts L1993-L2018](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1993-L2018)）：`null/undefined → ""`；字符串原样；`ToolResultObject`（`textResultForLlm` 为字符串且 `resultType` ∈ `success/failure/rejected/denied/timeout`）原样但要求可 JSON 序列化；其他值 `JSON.stringify`。handler 抛错时回传 `{ error: message }`（投递失败重试一次）——模型只看到通用失败文本，所以想让模型知道原因应返回 `{ textResultForLlm, resultType: "failure" }`（**Documented**，[README.md L1277-L1326](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1277-L1326)）。

**6 代码示例**（已类型检查：`examples/api-ref/05-tools.ts` 节选）

```typescript
import { defineTool, type ToolResultObject } from "@microsoft/copilot-sdk";
import { z } from "zod";

const lookupOrder = defineTool("lookup_order", {
    description: "Look up an order by id",
    parameters: z.object({ orderId: z.string() }),
    idempotent: true,
    handler: async ({ orderId }, invocation): Promise<ToolResultObject> => {
        await invocation.reportProgress?.(`looking up ${orderId}`);
        if (!/^\d+$/.test(orderId)) {
            // 给模型一个可读的失败原因（抛异常时模型只能看到通用失败文本）
            return { textResultForLlm: `Invalid order id: ${orderId}`, resultType: "failure" };
        }
        return { textResultForLlm: JSON.stringify({ orderId, status: "shipped" }), resultType: "success" };
    },
});

// 仅声明（无 handler）：由宿主通过 pending-tool RPC 应答
const approvalTool = defineTool("request_manager_approval", {
    description: "Ask a human manager to approve a refund",
    parameters: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] },
});
```

**7 注意事项**

- 与内置工具重名而未设置 `overridesBuiltInTool: true` 时 runtime 报错（**Verified** 注释，[types.ts L909-L914](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L909-L914)）。
- `skipPermission: true` 跳过权限提示，只用于无副作用或已在应用侧授权的工具。
- 并行：`inference.allowMultipleToolCalls` 默认 true，handler **可能并发执行**，handler 需要可重入（**Verified** 注释，[types.ts L3869-L3874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3869-L3874)）。
- `setTools()` 只替换"本客户端提供的"工具；已在进行中的模型请求仍可能调用被移除的工具（失败后 turn 继续），最好在会话空闲时替换（**Verified** 注释，[session.ts L3528-L3586](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3528-L3586)）。
- 完整工具调用链路、事件时序与 probe 证据见 [06-tool-system.md](06-tool-system.md)、[10-mcp-custom-tools.md](10-mcp-custom-tools.md)。

**8 对应源码**：[types.ts L676-L998](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676-L998)；[session.ts L1917-L2086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086)、[L2252-L2286](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2252-L2286)。

---

### 3.15 MCP（Model Context Protocol）

| 维度 | 内容 |
|---|---|
| **1 定义** | v2 中 MCP 是**配置 + RPC**，不是 SDK 内的客户端实现：SDK 把 `mcp.servers` 声明发给 runtime，由 runtime 启动/连接 MCP 服务器、发现工具并直接执行 MCP 调用（不经过 SDK 的 `external_tool.*` 路径）。**Verified**（[types.ts L4493-L4551](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4493-L4551)，[client.ts L2810-L2821](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2810-L2821)）；**Verified (Probe 1.0.95)**（stdio 服务器 `probe` 的工具以 `probe-echo`、`probe-now` 暴露，由 runtime 执行，`mcp:*` 过滤生效）。 |
| **2 使用场景** | 接入现成的 MCP 生态（文件系统、GitHub、Playwright、数据库……）；企业内部工具以 MCP 服务形式统一提供；给特定自定义 agent 挂专属 MCP 服务器。 |
| **3 API** | `mcp.servers`、`mcp.disabledServers`、`mcp.onAuthRequest`、`mcp.oauthTokenStorage`、`mcp.authClientIdMetadataUrl`、`mcp.enableApps`（实验性）；内置 GitHub MCP 调优在 `github.mcp`；`CustomAgentConfig.mcpServers`（按 agent）；`ToolSet.addMcp()`；`session.rpc.mcp.*`（38 个，如 `list`、`callTool`、`apps.*`）；`client.rpc.mcp.*`（20 个，含配置增删）；`convertMcpCallToolResult()`。 |
| **4 参数** | 通用：`tools?: string[]`（省略或 `["*"]`=全部，`[]`=无）、`type?`、`timeout?`（毫秒）、`deferTools?: "auto" \| "never"`；stdio：`command`、`args?`、`env?`、`workingDirectory?`（线上转为 `cwd`）；远程：`type: "http" \| "sse"`、`url`、`headers?`（**Verified**，[types.ts L2329-L2389](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2329-L2389)，[client.ts L616-L633](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L616-L633)）。SDK 固定发送 `mcp.envValueMode: "direct"`（[client.ts L2819](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2819)）。 |
| **5 生命周期** | create/冷恢复时启动服务器；`disabledServers` 在常驻恢复时无法停止已在运行的服务器（[types.ts L4544-L4550](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4544-L4550)）；OAuth：设置了 `onAuthRequest` 时 SDK 额外调用 `session.eventLog.registerInterest("mcp.oauth_required")`，收到事件后执行回调并以 `session.mcp.oauth.handlePendingRequest` 回复（token / cancelled / runtimeRefresh），回调异常一律回复 cancelled（[client.ts L2919-L2924](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2919-L2924)，[session.ts L2162-L2195](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2162-L2195)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/06-mcp.ts` 节选）

```typescript
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    mcp: {
        servers: {
            files: {
                type: "stdio",
                command: "npx",
                args: ["-y", "@modelcontextprotocol/server-filesystem", process.cwd()],
                tools: ["*"],
            },
            tracker: { type: "http", url: "https://mcp.example.com/mcp", tools: ["search_issues"] },
        },
        onAuthRequest: async (request) =>
            request.reason === "refresh" && request.runtimeRefreshSupported
                ? { kind: "runtimeRefresh" }
                : { kind: "cancelled" },
    },
    tools: { availableTools: new ToolSet().addMcp("files-read_file").addMcp("tracker-search_issues") },
});
```

**7 注意事项**

- 运行时工具名是 `<server-key>-<tool-name>`；`tools.availableTools`/`excludedTools` 用 `mcp:<server-key>-<tool-name>`，而 `agents.definitions[].tools` 与 `agents.default.excludedTools` 直接写 `<server-key>-<tool-name>`（**Documented**，[README.md L271-L275](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L271-L275)）。
- 自定义 agent 配置里的字段名就是 `mcpServers`（这是 v2 `CustomAgentConfig` 的真实字段，不要与 v1 会话根上的 `mcpServers` 混淆）（**Verified**，[types.ts L2422-L2425](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2422-L2425)）。
- MCP 调用也会触发 `onPreToolUse` 等 hook，另有专门的 `onPreMcpToolCall`（可改写请求 `_meta`）（**Verified (Probe 1.0.95)**；[types.ts L1911-L1940](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1911-L1940)）。
- `mcp.enableApps` 只在 runtime 打开 `MCP_APPS` 特性时生效，否则被静默丢弃，可通过 `capabilities.ui.mcpApps` 检测（**Verified** 注释，[types.ts L4500-L4525](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4500-L4525)）。
- 深入内容见 [10-mcp-custom-tools.md](10-mcp-custom-tools.md)。

**8 对应源码**：[types.ts L2322-L2389](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2322-L2389)、[L2605-L2675](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2605-L2675)、[L4493-L4551](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4493-L4551)；[session.ts L2162-L2195](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2162-L2195)。

---

### 3.16 Hook（钩子）

| 维度 | 内容 |
|---|---|
| **1 定义** | Hook 是 runtime 在会话生命周期关键点**同步回调**到 SDK 的函数（反向请求 `hooks.invoke`），可以观察并改变行为：拒绝工具、改写参数/结果、注入上下文、阻止提示、阻止 agent 停止等。SDK 侧共 12 个回调，集中在 `hooks.handlers: SessionHooks`。**Verified**（[types.ts L2249-L2320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2249-L2320)，[session.ts L3235-L3281](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3235-L3281)） |
| **2 使用场景** | 权限前置检查与审计；参数清洗/秘密脱敏；提示增强（会话开始注入项目元数据）；失败重试策略；"测试没过就别停"的 agent-stop 守卫；子 agent 上下文注入。 |
| **3 API** | `hooks.handlers`（回调）、`hooks.directories`（显式文件 hook 根目录）、`hooks.enableRepositoryHooks`（仓库 `.github/hooks/`）；自定义 agent 的声明式 hook `CustomAgentConfig.hooks`；事件 `hook.start/progress/end`。 |
| **4 参数** | 回调 → 线上 hook 类型：`onPreToolUse→preToolUse`、`onPreMcpToolCall→preMcpToolCall`、`onPostToolUse→postToolUse`（仅成功结果）、`onPostToolUseFailure→postToolUseFailure`（仅 `failure`）、`onUserPromptSubmitted`、`onUserPromptTransformed`、`onSessionStart`、`onSessionEnd`、`onErrorOccurred`、`onAgentStop`、`onSubagentStart`、`onSubagentStop`。所有输入继承 `BaseHookInput`（`sessionId`、`timestamp: Date`、`workingDirectory`、`agentId?`、`traceparent?`……）（**Verified**，[session.ts L3255-L3268](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3255-L3268)，[types.ts L1859-L1877](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1859-L1877)）。 |
| **5 生命周期** | create 时只发送 `hooks.hasHandlers: true`（至少一个回调非空时）；runtime 在对应节点发 `hooks.invoke {sessionId, hookType, input}`；SDK 把 `timestamp` 从毫秒数转成 `Date`，路由到回调，返回 `{ output }`（[client.ts L2822-L2829](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2822-L2829)，[L5821-L5841](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5821-L5841)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/08-permissions-hooks.ts` 节选）

```typescript
import type { SessionHooks } from "@microsoft/copilot-sdk";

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
const session = await client.createSession({ hooks: { handlers: hooks } });
```

**7 注意事项**

- hook 回调抛出的异常被 SDK **吞掉并当作"无输出"**，即静默放行——安全关键的 hook 必须自己兜底（**Verified**，[session.ts L3274-L3280](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3274-L3280)）。
- `onPreToolUse` 返回 `deny` 时，工具以错误码 `denied` 结束，模型看到 `Denied by preToolUse hook: <reason>`；返回 `allow` 会跳过 SDK 权限 handler（**Verified (Probe 1.0.95)**；runtime 1.0.116-5 下行为可能不同）。
- `onPostToolUse` 只在成功结果时触发；`rejected`/`denied`/`timeout` 两个 post hook 都不触发（**Verified** 注释，[types.ts L2002-L2015](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2002-L2015)）。
- `onAgentStop` 返回 `block` 会把 `reason` 作为后续用户消息入队，runtime 对连续 block 有上限；用 `stopHookActive` 防止死循环（**Verified** 注释，[types.ts L2175-L2186](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2175-L2186)）。
- 用例大全见 [hooks.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/hooks.md)（**Documented**）与 [13-security-sandbox.md](13-security-sandbox.md)。

**8 对应源码**：[types.ts L1853-L2320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1853-L2320)、[L4554-L4576](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4554-L4576)；[session.ts L3089-L3092](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3089-L3092)、[L3235-L3281](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3235-L3281)。

---

### 3.17 Permissions（权限）

| 维度 | 内容 |
|---|---|
| **1 定义** | runtime 的权限引擎在执行有副作用的操作前产生**权限请求**（kind：`shell`、`write`、`read`、`mcp`、`custom-tool`、`url`、`memory`、`hook`……），SDK 通过 `permissions.onRequest` 回调做决定。没有回调时请求保持**待决**，等待其他客户端或你用低层 RPC 应答——不会自动批准也不会自动拒绝。**Verified**（[types.ts L4446-L4479](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4479)）；**Documented**（[v2-breaking-changes.md L301](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L301)） |
| **2 使用场景** | 交互式审批 UI；服务端策略引擎；只读模式；企业托管策略（managed settings）；Assisted Permissions（LLM 安全建议）；沙箱。 |
| **3 API** | `permissions.onRequest: PermissionHandler`、`approveAll`、`createAttributedPermissionResult()`/`createAttributedResult()`、`permissions.mode`（`"manual" \| "assisted" \| "allow-all"`）、`permissions.sandbox`、`permissions.hostPolicyPreCheck`（实验性）、`policy.managedSettings`、`github.fetchManagedSettings`；结果 `session.permissionModeResult`；RPC `session.rpc.permissions.*`（28 个，含 `handlePendingPermissionRequest`、`setMode`）。 |
| **4 参数** | handler `(request: PermissionRequest, invocation: { sessionId, requestId?, managedSettingsEnabled?, promptRequest?, assistedApprovalAssessment?, programToolCallId? }) => PermissionRequestResult \| AttributedPermissionResult`；结果 kind：`approve-once`、`approve-for-session`（`approval?`、`domain?`）、`approve-for-location`（`approval`、`locationKey`）、`approve-permanently`（`domain`）、`reject`（`feedback?`）、`user-not-available`、`no-result`（**Verified**，[types.ts L1514-L1644](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1514-L1644)；**Documented**，[README.md L2295-L2307](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2295-L2307)）。 |
| **5 生命周期** | runtime 广播 `permission.requested` → SDK 若 `resolvedByHook` 则跳过，否则调用 handler → `no-result` 时不回复（留给其他客户端）→ 其余经 `session.permissions.handlePendingPermissionRequest` 回复；handler 抛错时回复 `user-not-available`（**Verified**，[session.ts L1801-L1821](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1801-L1821)，[L2100-L2156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156)）。`permissions.mode` 在 create 返回前/resume 继续待决工作前应用，结果见 `permissionModeResult`。 |

**6 代码示例**（已类型检查：`examples/api-ref/08-permissions-hooks.ts` 节选）

```typescript
import { createAttributedPermissionResult, type PermissionHandler } from "@microsoft/copilot-sdk";

const onRequest: PermissionHandler = async (request, invocation) => {
    switch (request.kind) {
        case "read":
            return { kind: "approve-once" };
        case "shell":
            return createAttributedPermissionResult(
                { kind: "reject", feedback: "Shell commands need manual review" },
                { source: "human_response", responseCapability: "interactive", surface: "sdk", outcome: "prompted_user" }
            );
        default:
            console.log("unhandled permission", request.kind, invocation.requestId);
            return { kind: "user-not-available" };
    }
};
const session = await client.createSession({ permissions: { onRequest, mode: "manual" } });
```

**7 注意事项**

- `approveAll` 在 `managedSettingsEnabled` 时**抛错**（`approveAll cannot be used when managed settings are enabled`），遇到 `managedApprovalRequired` 的请求返回 `no-result` 而不是批准（**Verified**，[types.ts L1652-L1663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1652-L1663)）；`managedSettingsEnabled` 在 `github.fetchManagedSettings === true` 或提供了 `policy.managedSettings` 时为真（[client.ts L2601-L2603](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2601-L2603)）。
- **create 与 resume 的线上标志不同**：create 发送 `permissions.request = !!onRequest`；resume 发送 `onRequest !== defaultJoinSessionPermissionHandler`，即**普通 resume 即使没传 handler 也会声明 `request: true`**（只有扩展 join 的默认 handler 例外）（**Verified**，[client.ts L2805-L2809](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2805-L2809)，[L3336-L3340](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3336-L3340)）。这对无 handler 的 resume 会产生什么可见差异 **Unknown**（未实测；**Inferred**：runtime 可能等待本连接应答，因此 resume 时总是显式传 `onRequest`）。
- 带"人类归因"的批准才会在 resume 时恢复为会话级授权；未归因/自动批准只存活到进程退出（**Documented**，[session-persistence.md L552](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md#L552)）。
- 工具过滤不是授权；`skipPermission` 只对自定义工具有效。安全模型详见 [13-security-sandbox.md](13-security-sandbox.md)。

**8 对应源码**：[types.ts L1479-L1668](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1479-L1668)、[L2829-L2885](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2829-L2885)、[L4446-L4490](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4490)；[session.ts L2100-L2156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156)；[generated/session-events.ts L534-L540（PermissionMode）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L534-L540)。

---

### 3.18 Agents / Custom agents / Subagents（含 Fleet）

| 维度 | 内容 |
|---|---|
| **1 定义** | **Custom agent** 是附加到会话的轻量 agent 定义（名字、描述、系统提示、工具白名单、可选 MCP 服务器、技能预载、模型偏好）。**Subagent** 是 runtime 在隔离上下文中运行的 agent 实例：主 agent 通过内置 `task` 工具委派（或按意图自动选择 `infer: true` 的 agent），其事件回流到父会话并带信封级 `agentId`。runtime 还**内置**若干 agent：在 runtime 1.0.95 中为 `explore`、`task`、`code-review`、`research`、`rubber-duck`、`security-review`、`rem-agent`（另有 `sidekick/*`）。**Verified**（[types.ts L2398-L2472](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2398-L2472)、[L4179-L4228](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4179-L4228)）；**Verified (Artifact 1.0.95)**（`definitions/*.agent.yaml`，runtime 1.0.116-5 的列表可能不同）。 |
| **2 使用场景** | 研究员 + 编辑者分工；把重输出工具只留给子 agent 以保持主上下文干净（`agents.default.excludedTools`）；按任务挑模型（廉价模型做探索）；Fleet 模式并行拆分大任务。 |
| **3 API** | `agents.definitions`、`agents.selected`、`agents.default`、`agents.includedBuiltinAgents`、`agents.excludedBuiltinAgents`、`agents.localDiscoveryOnly`、`agents.directories`；`session.rpc.agent.{select, deselect, getCurrent, list, reload, setPrompt}`；`session.rpc.fleet.start({ prompt })`（实验性）；`client.rpc.agents.*`（agent 文件创作）；hook `onSubagentStart/Stop`；事件 `subagent.*`。 |
| **4 参数** | `CustomAgentConfig`：`name`（必填）、`prompt`（必填）、`displayName?`、`description?`、`tools?: string[] \| null`（null/省略=全部）、`mcpServers?`、`infer?`（默认 true）、`skills?`、`model?`、`modelPolicy?`（默认 preferred）、`reasoningEffort?`、`hooks?`（声明式、只对该 agent 生效）。 |
| **5 生命周期** | 定义随 create/resume 下发（`mcpServers` 中的 `workingDirectory` 转为 `cwd`，[client.ts L653-L666](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L653-L666)）；委派时依次产生 `subagent.selected`（自动选择时）→ `subagent.started` → 子 agent 的事件（带 `agentId`）→ `subagent.completed`/`subagent.failed`（**Documented**，[custom-agents.md L580-L621](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/custom-agents.md#L580-L621)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c05-agents.ts`）

```typescript
import { CopilotClient, approveAll, type CustomAgentConfig } from "@microsoft/copilot-sdk";

const reviewer: CustomAgentConfig = {
    name: "reviewer",
    displayName: "Code Reviewer",
    description: "Reviews diffs for correctness and security issues",
    prompt: "You are a meticulous reviewer. Report only high-confidence issues.",
    tools: ["view", "grep", "glob"],
    infer: true,
    model: "claude-sonnet-4.5",
    modelPolicy: "preferred",
};

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    agents: {
        definitions: [reviewer],
        includedBuiltinAgents: ["explore", "task"], // [] 表示禁用全部内置子 agent
        excludedBuiltinAgents: ["security-review"],
        default: { excludedTools: ["bash"] }, // 让主 agent 不能直接用 bash，必须委派
    },
});

session.on("subagent.started", (e) => console.log("subagent", e.data.agentName, e.data.toolCallId));
session.on("subagent.completed", (e) => console.log("done", e.data.agentName));
session.on("assistant.message", (e) => {
    if (e.agentId) return; // 子 agent 事件带 envelope 级 agentId
    console.log(e.data.content);
});

await session.rpc.agent.select({ name: "reviewer" }); // 等价于 agents.selected
const fleet = await session.rpc.fleet.start({ prompt: "Review each package independently." });
console.log(fleet.started);
```

**7 注意事项**

- `agents.includedBuiltinAgents: []` 只禁用**内置**子 agent，自定义 agent 仍可用（**Verified** 注释，[types.ts L4187-L4194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4187-L4194)）。
- empty 模式默认 `agents.localDiscoveryOnly: true`（不分派到远程 worker）。
- `BuiltInTools.Isolated` 里包含 `task`、`read_agent`、`write_agent`、`list_agents`，所以 empty 模式下仍可显式允许子 agent 编排（**Verified**，[toolSet.ts L129-L140](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L129-L140)）。
- Fleet 被描述为"通过 `task` 工具并行派发多个子 agent、以 SQL todos 作为共享协调状态"，SDK 只暴露实验性 RPC `session.fleet.start`（**Documented**，[fleet-mode.md L1-L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/fleet-mode.md#L1-L3)、[L26-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/fleet-mode.md#L26-L46)）。
- 内置 agent 的模型候选（如 explore 的 `[gpt-5.6-luna, gpt-5.4-mini]`）来自 1.0.95 的 YAML，属实现细节，可能随 runtime 版本变化（**Verified (Artifact 1.0.95)**）。

**8 对应源码**：[types.ts L2398-L2472](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2398-L2472)、[L4179-L4228](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4179-L4228)；[client.ts L2769-L2777](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2769-L2777)；published dist/generated/rpc.js `session.agent.select`（[rpc.js:5297](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）、`session.fleet.start`（[rpc.js:5266](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）。

---

### 3.19 Skills 与 SkillProvider

| 维度 | 内容 |
|---|---|
| **1 定义** | Skill 是一个带 YAML frontmatter 的 `SKILL.md` 指令包；会话的技能目录由文件技能（`skills.directories`、插件、内置技能）与**SkillProvider**（宿主从数据库等存储提供，实验性）合并而成；模型通过内置 `skill` 工具按需加载，用户也可 `/skill-name` 调用。**Verified**（[types.ts L2890-L2947](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2890-L2947)、[L4231-L4272](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4231-L4272)）；**Documented**（[skills.md L5-L13](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/skills.md#L5-L13)） |
| **2 使用场景** | 打包领域知识（代码规范、发布流程）；多租户下按租户从 DB 下发技能；给自定义 agent 预载技能（`CustomAgentConfig.skills`）。 |
| **3 API** | `skills.enabled`、`skills.directories`、`skills.disabledSkills`、`skills.includedBuiltinSkills`、`skills.provider: SkillProvider`；`session.rpc.skills.{list, reload, enable, disable, ensureLoaded, getInvoked}`；`client.rpc.skills.*`（15 个，含安装/发现）；事件 `skill.invoked`。 |
| **4 参数** | `SkillProvider.listSkills({ signal })` → `SkillProviderDescriptor[]`；`readSkill(name, { signal })` → `SKILL.md` 文本或 `null`；每次调用须在 30 秒内完成、可能并发、错误不会透出给模型（**Verified** 注释，[types.ts L2890-L2907](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2890-L2907)）。 |
| **5 生命周期** | 提供 provider 时线上只发 `skills.hasProvider: true`；runtime 构建目录时反向调用 `skillProvider.list`，需要内容时调用 `skillProvider.read`；provider 不持久化，resume 时不再传就会移除其技能（**Verified**，[client.ts L2863-L2872](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2863-L2872)，[session.ts L3013-L3078](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3013-L3078)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c06-skills.ts`）

```typescript
import { CopilotClient, approveAll, type SkillProvider } from "@microsoft/copilot-sdk";

const dbSkills: SkillProvider = {
    listSkills: async ({ signal }) => {
        signal.throwIfAborted();
        return [{ name: "release-notes", description: "Write release notes in ACME style" }];
    },
    readSkill: async (name) =>
        name === "release-notes"
            ? "---\nname: release-notes\ndescription: Write release notes in ACME style\n---\n# Release notes\nUse past tense."
            : null,
};

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    skills: { directories: ["./skills"], disabledSkills: ["legacy-style"], provider: dbSkills },
});
await session.rpc.skills.reload(); // 目录内容变化后刷新
```

**7 注意事项**

- 云会话不支持 SkillProvider，`createSession` 直接抛 `Skill providers are not supported for cloud sessions.`（**Verified**，[client.ts L2445-L2447](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2445-L2447)）。
- 扩展（`joinSession`）不能提供 SkillProvider，SDK 会剥离该字段（**Verified**，[extension.ts L150-L162](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L150-L162)）。
- empty 模式默认 `skills.enabled: false` 且排除全部内置技能；提供 provider 时若未显式设置 `skills.enabled`，provider 会隐式开启技能，但 empty 模式的默认值已显式为 false，因此需要手动 `skills.enabled: true`（**Verified** 注释，[types.ts L4251-L4256](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4251-L4256)；**Documented**，[skills.md L784-L793](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/skills.md#L784-L793)）。
- provider 抛出的错误只在本地 `console.error` 记录，返回给 runtime 的是通用的 `Skill provider <op> failed`（**Verified**，[session.ts L3066-L3074](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3066-L3074)，[L3651-L3654](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3651-L3654)）。

**8 对应源码**：[types.ts L2890-L2947](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2890-L2947)、[L4231-L4272](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4231-L4272)；[session.ts L3013-L3078](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3013-L3078)。

---

### 3.20 Plugins 与 Extensions

| 维度 | 内容 |
|---|---|
| **1 定义** | **Plugin** 是一个按 Open Plugins / Agent Plugins 布局组织的目录，打包技能、MCP 服务器、自定义 agent、命令、规则、hooks、LSP 与扩展。**Extension** 是被 Copilot CLI/runtime 以**子进程**方式拉起的 Node 模块（`extension.mjs/.cjs/.js`），它在进程内调用 `joinSession()`（来自 `@microsoft/copilot-sdk/extension`）通过父进程 stdio 接入当前前台会话，注册工具、hooks、canvas、工作流等。**Verified**（[extension.ts L29-L193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L29-L193)，[types.ts L4093-L4120](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4093-L4120)、[L4611-L4626](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4611-L4626)）；**Documented**（[plugin-directories.md L1-L24](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/plugin-directories.md#L1-L24)，[nodejs/docs/extensions.md L22-L44](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L22-L44)） |
| **2 使用场景** | Plugin：把一组相关能力作为一个单元分发/版本化；Extension：给 CLI 用户写可热重载的本地能力（工具、hook、canvas、动态工作流），或宿主应用托管扩展进程。 |
| **3 API** | Plugins：会话 `plugins.directories`；客户端 `plugins.builtinDirectories`（启动时 `plugins.builtin.set`）；`client.rpc.plugins.*`（17 个，如 `enable`、`install`）、`session.rpc.plugins.*`（17 个）。Extensions：`joinSession(options)` → `JoinedSession`（多一个实验性 `fetch` 属性）；会话 `extensions.{enabled, sdkPath, identity}`、`extensionSources`、`extensionPaths`；客户端 `extensions.launchProvider`；`session.rpc.extensions.*`（7 个）、`client.rpc.extensions.*`（3 个）；清单 schema 导出 `@microsoft/copilot-sdk/extension-manifest.schema.json`。 |
| **4 参数** | `JoinSessionOptions` = `ResumeSessionOptions` 去掉 owner-only 字段（`extensions.sdkPath`、`skills.provider`、`tools.imageGeneration`、`permissions.hostPolicyPreCheck`、`extensionSources`、`extensionPaths`）+ `requestedEnvironmentVariables?`（请求被 CLI 过滤的敏感环境变量）+ `workflows?`（**Verified**，[extension.ts L29-L73](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L29-L73)）。扩展清单 `extension.json`：`schemaVersion: 1`、`initialization: "module"`、`tools`/`canvases`/`commands`，≤256 KiB（**Documented**，[extensions.md L72-L106](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L72-L106)）。 |
| **5 生命周期** | `joinSession` 要求环境变量 `SESSION_ID`（否则抛 `joinSession() is intended for extensions running as child processes of the Copilot CLI.`），用 `parent-process` 内部连接构造 `mode: "coding-agent"` 客户端，并以 `suppressResumeEvent: true`、默认权限 handler 返回 `no-result` 的方式 resume 当前会话（**Verified**，[extension.ts L136-L193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L136-L193)）。CLI 在 `/clear` 或前台会话替换时重载扩展，退出时停止（**Documented**，[extensions.md L36-L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L36-L40)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c10-plugins.ts`、`c07-ext-join.ts` 节选）

```typescript
// 宿主应用：插件
const client = new CopilotClient({
    mode: "coding-agent",
    plugins: { builtinDirectories: ["/opt/my-app/plugins/approved-pack"] }, // 必须是绝对路径
});
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    plugins: { directories: ["./plugins/team-pack"] },
});
await client.rpc.plugins.enable({ names: ["browser-use"] }); // 捆绑的可选插件

// 扩展进程（.github/extensions/my-ext/extension.mjs 的 TS 等价写法）
import { joinSession } from "@microsoft/copilot-sdk/extension";
const joined = await joinSession({
    tools: { definitions: [defineTool("ping_ext", { description: "Ping", handler: () => "pong" })] },
    hooks: { handlers: { onSessionStart: async () => ({ additionalContext: "Extension loaded." }) } },
    requestedEnvironmentVariables: ["GITHUB_TOKEN"],
});
```

**7 注意事项**

- `plugins.builtinDirectories` 必须是绝对路径，否则构造函数抛 `builtinPluginDirectories must contain only absolute paths: ...`（**Verified**，[client.ts L1276-L1285](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1276-L1285)）。
- 捆绑的 `browser-use`、`computer-use` 插件默认不贡献任何东西，需显式启用（**Documented**，[plugin-directories.md L342-L379](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/plugin-directories.md#L342-L379)；详见 [08-browser-computer-use.md](08-browser-computer-use.md)）。
- 官方扩展文档仍用 JS 的 v1 形状 `joinSession({ tools: [...], hooks: {...} })`；它能工作是因为 SDK 的兼容层会把数组 `tools` 迁移到 `tools.definitions`、把顶层 hook 键迁移到 `hooks.handlers`（**Verified**，[optionsCompatibility.ts L74-L143](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L74-L143)；文档示例见 [extensions.md L108-L125](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L108-L125)）。TypeScript 中请用 v2 形状。
- CLI 注入给扩展的是 runtime 自带的 SDK 副本（可被 `extensions.sdkPath` 覆盖）；本地 1.0.95 payload 内的 `copilot-sdk/` 是**更老的 v1 风格 API**，不要拿它当 v2 参考（**Verified (Artifact 1.0.95)**）。

**8 对应源码**：[extension.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts)；[types.ts L2998-L3011](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2998-L3011)、[L3711-L3730](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3711-L3730)、[L4093-L4120](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4093-L4120)、[L4611-L4626](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4611-L4626)；[package.json exports](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L12-L34)。

---

### 3.21 Slash Commands（斜杠命令）

| 维度 | 内容 |
|---|---|
| **1 定义** | 会话级注册的 `/name` 命令：当 CLI/TUI（或其他前端）用户执行该命令时，runtime 广播 `command.execute`，SDK 路由到对应 handler 并自动回复执行结果。**Verified**（[types.ts L1062-L1096](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1062-L1096)，[session.ts L2201-L2241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2201-L2241)） |
| **2 使用场景** | 给 TUI 用户提供应用动作（`/deploy staging`）；扩展向 CLI 贡献命令。 |
| **3 API** | `interaction.commands: CommandDefinition[]`；`session.rpc.commands.{list, execute, invoke, enqueue, handlePendingCommand, respondToQueuedCommand}`；`client.rpc.commands.list`。 |
| **4 参数** | `{ name, description?, handler(ctx: { sessionId, command, commandName, args }) }`；线上只发 `{ name, description }`（[client.ts L2747-L2754](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2747-L2754)）。 |
| **5 生命周期** | create **和** resume 都会重新下发命令集合（可借 resume 更新命令）；handler 成功 → `handlePendingCommand({ requestId })`；抛错 → `{ requestId, error: message }`；未知命令 → `Unknown command: <name>`（**Verified**，[session.ts L2201-L2241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2201-L2241)；**Documented**，[README.md L1513-L1515](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1513-L1515)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/10-interaction.ts` 节选）

```typescript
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
    },
});
```

**7 注意事项**：命令只有在有能执行它的前端（如 CLI TUI）时才有意义；纯 SDK 应用通常不需要。命令 handler 没有返回值通道（只有成功/错误）。插件也能贡献命令（`com.github.copilot/commands/`）。

**8 对应源码**：[types.ts L1062-L1096](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1062-L1096)；[session.ts L2631-L2640](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2631-L2640)、[L2201-L2241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2201-L2241)。

---

### 3.22 Elicitation / UI（`session.ui` 与交互回调）

| 维度 | 内容 |
|---|---|
| **1 定义** | 两个方向的"人机交互"：①**应用 → 用户**：`session.ui.{elicitation, confirm, select, input}` 通过 `session.ui.elicitation` RPC 请求某个前端弹出表单（要求 `capabilities.ui.elicitation === true`）；②**agent/runtime → 应用**：`interaction.onElicitationRequest`（表单/URL 型 elicitation，也包括 MCP 服务器发起的）、`onUserInputRequest`（`ask_user` 工具）、`onExitPlanModeRequest`（退出计划模式）、`onAutoModeSwitchRequest`（限流时切到 Auto）、`onShellAuthenticationRequest`（`sudo -A`/`ssh`/`git` 的密码提示）。**Verified**（[types.ts L1293-L1320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1293-L1320)、[L4123-L4176](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4123-L4176)） |
| **2 使用场景** | 部署前确认、参数收集、让 agent 向用户提问、计划审批、在无终端环境下安全地输入凭据。 |
| **3 API** | `session.ui`、`session.capabilities.ui`、`interaction.*` 处理器、`interaction.askUserVariant`（`"legacy" \| "elicitation"`）、`createAttributedResult()`（标注"真人回答"）；RPC `session.rpc.ui.*`（11 个，含 `handlePendingElicitation/UserInput/ExitPlanMode/AutoModeSwitch`）。 |
| **4 参数** | `ElicitationSchema`（MCP `PrimitiveSchemaDefinition` 子集：string/enum/oneOf/array/boolean/number）；结果 `{ action: "accept" \| "decline" \| "cancel", content? }`；`UiInputOptions`（title/description/minLength/maxLength/format/default）。 |
| **5 生命周期** | 提供处理器时 create/resume 发送 `interaction.requestUserInput/requestElicitation/requestExitPlanMode/requestAutoModeSwitch/requestShellAuthentication` 能力位（[client.ts L2747-L2766](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2747-L2766)）；`capabilities` 由 create/resume 响应初始化，并随 `capabilities.changed` 事件逐键合并（[session.ts L1861-L1867](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1861-L1867)）。 |

默认行为（**Verified**，容易踩坑）：

| 回调缺失时 | 行为 | 源码 |
|---|---|---|
| `onExitPlanModeRequest` | **自动批准** `{ approved: true }` | [session.ts L2717-L2724](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2717-L2724) |
| `onAutoModeSwitchRequest` | 回答 `"no"` | [session.ts L2730-L2739](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2730-L2739) |
| `onUserInputRequest` | 反向请求抛 `User input requested but no handler registered`；且未声明能力时 runtime 不提供 `ask_user`（**Verified (Probe 1.0.95)**） | [session.ts L3145-L3161](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3145-L3161) |
| `onShellAuthenticationRequest` | 取消（命令像无终端一样失败） | [session.ts L3171-L3225](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3171-L3225) |
| `onElicitationRequest` 抛错 | 回复 `{ action: "cancel" }` | [session.ts L2680-L2711](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2680-L2711) |

**6 代码示例**（已类型检查：`examples/api-ref/10-interaction.ts` 节选）

```typescript
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    interaction: {
        onUserInputRequest: async (request) =>
            createAttributedResult(
                { answer: request.choices?.[0] ?? "yes", wasFreeform: false },
                { source: "human_response", responseCapability: "interactive", surface: "sdk", outcome: "prompted_user" }
            ),
        onExitPlanModeRequest: async (request) => ({ approved: true, selectedAction: request.recommendedAction }),
        onShellAuthenticationRequest: async (request, { signal }) =>
            signal.aborted || request.inputKind === "secret" ? { action: "cancel" } : { action: "accept", value: "yes" },
    },
});
if (session.capabilities.ui?.elicitation) {
    const ok = await session.ui.confirm("Deploy to production?");
    const env = await session.ui.select("Environment", ["staging", "production"]);
    console.log(ok, env);
}
```

**7 注意事项**

- 不检查能力就调用 `session.ui.*` 会抛 `Elicitation is not supported by the host. Check session.capabilities.ui?.elicitation before calling UI methods.`（**Verified**，[session.ts L2771-L2778](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2771-L2778)）。能力取决于"是否有任一连接参与者声明支持"（**Documented**，[README.md L1519-L1521](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1519-L1521)）。
- 想让 agent 不经确认就退出计划模式，不需要写回调——但这也意味着**无人值守时计划会被自动批准**，服务端应显式提供 `onExitPlanModeRequest`。
- 密码类回答不会出现在模型上下文和会话事件里，只交给发起提示的程序；SDK 日志只记录错误类型（**Verified** 注释，[types.ts L1725-L1730](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1725-L1730)，[session.ts L3213-L3220](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3213-L3220)）。

**8 对应源码**：[types.ts L1100-L1320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1100-L1320)、[L1670-L1850](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1670-L1850)；[session.ts L1000-L1007](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1000-L1007)、[L2648-L2845](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2648-L2845)。

---


## D. v2 高级概念

### 3.23 Canvas（画布，实验性）

| 维度 | 内容 |
|---|---|
| **1 定义** | Canvas 是由会话参与者（应用或扩展）提供、由前端渲染的"面板"，agent 可以通过内置工具 `list_canvas_capabilities`、`open_canvas`、`invoke_canvas_action` 打开并操作它。Node SDK 用"每个 canvas 一个工厂"的形状：`createCanvas({ id, displayName, description, inputSchema?, actions?, open, onClose? })` 返回 `Canvas`（声明 + 进程内 handler）。**Verified**（[canvas.ts L19-L199](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L19-L199)，[types.ts L4067-L4090](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4067-L4090)） |
| **2 使用场景** | IDE/桌面宿主给 agent 提供看板、图表、表单等可视化面板；扩展贡献自定义 UI。 |
| **3 API** | `createCanvas()`、`Canvas`、`CanvasError`；会话选项 `canvases.{definitions, requestRenderer, provider}`，resume 专有 `canvases.open`；`session.openCanvases`（快照）；`session.rpc.canvas.{list, listOpen, open, close, action.invoke}`；能力位 `capabilities.ui.canvases`。 |
| **4 参数** | `CanvasAction.name` 不得以 `canvas.` 开头（保留给生命周期动词）；action handler 返回 `ToolResultObject`（可带图片）或任意 JSON 值（[canvas.ts L33-L59](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L33-L59)）。`requestRenderer: true` 才会把三个 canvas 工具暴露给模型（默认关闭）。 |
| **5 生命周期** | 声明随 create/resume 下发（handler 被剥离，[client.ts L2735-L2739](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2735-L2739)）；runtime 通过反向请求 `canvas.open/close/action.invoke` 按 `canvasId` 路由到本地 handler；`session.canvas.opened/closed` 事件维护 `openCanvases` 快照；handler 错误被包装为带 `{ code, message }` 的 `ResponseError`（**Verified**，[session.ts L2305-L2355](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2305-L2355)，[L1868-L1872](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1868-L1872)，[L3643-L3648](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3643-L3648)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/11-advanced.ts` 节选）

```typescript
import { CopilotClient, CanvasError, approveAll, createCanvas } from "@microsoft/copilot-sdk";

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
const session = await new CopilotClient({ mode: "coding-agent" }).createSession({
    permissions: { onRequest: approveAll },
    canvases: { definitions: [board], requestRenderer: true },
});
```

**7 注意事项**：整个 Canvas 面标注为实验性线协议（**Verified** 注释，[canvas.ts L29-L31](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L29-L31)）；其他语言 SDK 用单一 `CanvasHandler`，Node 用每 canvas 工厂，仅 API 形态不同（[canvas.ts L145-L155](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L145-L155)）；`canvases.provider` 提供稳定 ID，使 canvas 在重连/CLI 重启后保持同一扩展 ID（[types.ts L2692-L2707](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2692-L2707)）。纯后端应用通常没有渲染端，可忽略。

**8 对应源码**：[canvas.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts)；[session.ts L2305-L2355](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2305-L2355)、[L2757-L2768](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2757-L2768)；[types.ts L4067-L4090](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4067-L4090)、[L4688-L4695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4688-L4695)。

---

### 3.24 Workflows（Dynamic Workflows，实验性）

| 维度 | 内容 |
|---|---|
| **1 定义** | Dynamic Workflow 是**由扩展编写**、会话作用域的确定性编排程序：用 `defineWorkflow({ meta, agents?, run })` 定义，`run(ctx)` 里可以 `ctx.agent()` 派生工作流私有子 agent、`ctx.step()` 记账（可恢复）、`ctx.parallel()`/`ctx.pipeline()` 并发、`ctx.pause()` 设检查点、`ctx.phase()`/`ctx.log()` 报告进度。**Verified**（[workflow.ts L265-L353](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L265-L353)、[L774-L796](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L774-L796)）；**Documented**（[nodejs/docs/workflows.md L1-L45](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L1-L45)） |
| **2 使用场景** | 需要可审计、可暂停/恢复、可限额的多子 agent 流水线（批量审查、迁移、验证）。 |
| **3 API** | `defineWorkflow`、`isWorkflowRunTerminal`、`WorkflowResumeError`、`WORKFLOW_AGENT_OPTION_KEYS`；注册：`joinSession({ workflows: [handle] })`；运行与观察：`session.workflow.{start, run, resume, getRun, waitForRun, listRuns, getRunDetail, getRunProgress, pause, cancel}`；底层 `session.rpc.workflow.*`（12 个）。 |
| **4 参数** | `meta`：`name`、`description`、`phases[{title, detail?}]`、`argsSchema?`、`limits?{maxConcurrentSubagents, maxTotalSubagents, maxAiCredits, timeoutSeconds}`；`WorkflowAgentOptions`：`label`、`schema`、`model`、`reasoningEffort`、`contextTier`、`agent`、`timeoutSeconds`（即 `WORKFLOW_AGENT_OPTION_KEYS`，[workflow.ts L202-L230](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L202-L230)）；工作流私有 agent 必须 `infer: false` 且不得声明 `tools`（[L594-L626](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L594-L626)）。 |
| **5 生命周期** | `defineWorkflow` 在定义时深冻结并校验 meta（限额必须为正、阶段标题非空且唯一），返回不透明句柄；**只有扩展 join 路径会注册工作流**（`resumeSessionForExtension` → `registerWorkflows`，线上 `workflows: [...]`），`createSession` 不注册（**Verified**，[client.ts L3086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3086)、[L3126](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3126)、[L3307](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3307)）。`run` 等待当前 attempt 进入终态（`completed/halted/paused/cancelled/error`），等待逻辑"先订阅 `workflow.run_updated` 再读取"+ 每 5 秒兜底轮询（[session.ts L742-L831](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L742-L831)，[workflow.ts L67-L83](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L67-L83)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c07-ext-join.ts` 节选；在扩展进程中运行）

```typescript
import { defineWorkflow, joinSession } from "@microsoft/copilot-sdk/extension";

const reviewChanged = defineWorkflow<{ files: string[] }, { reviewed: number }>({
    meta: {
        name: "review-changed",
        description: "Review changed files. args: { files: string[] }",
        phases: [{ title: "Review" }],
        limits: { maxConcurrentSubagents: 4, timeoutSeconds: 900 },
    },
    run: async (ctx) => {
        ctx.phase("Review");
        const results = await ctx.parallel(
            ctx.args.files.map((file) => () => ctx.agent(`Review ${file}`, { label: file }))
        );
        return { reviewed: results.filter((r) => r !== null).length };
    },
});
const session = await joinSession({ workflows: [reviewChanged] });
// 之后任何会话参与者都可以：await session.workflow.run("review-changed", { args: { files: ["a.ts"] } })
```

**7 注意事项**

- 在工作流体内部调用 `workflow.start/run/resume/pause` 会抛 `workflow.start, workflow.run, workflow.resume, and workflow.pause are not allowed while a workflow body is running on this call path.`；`ctx.workflow()` 嵌套工作流不被支持（**Verified**，[session.ts L261-L267](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L261-L267)，[workflow.ts L321-L322](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L321-L322)）。
- resume 失败的可识别错误码（`not_found`、`already_active`、`workflow_role_definition_mismatch`……）被包装为 `WorkflowResumeError`（**Verified**，[session.ts L701-L725](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L701-L725)，[workflow.ts L410-L420](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L410-L420)）。
- runtime 1.0.95 中存在工具模块 `tools/run_dynamic_workflow.rs`，说明模型侧也能触发工作流（**Verified (Artifact 1.0.95)**，语义 **Unknown**）。
- 普通 SDK 宿主（非扩展）能否注册工作流：Node 公共 API 未提供入口（**Verified**：`CreateSessionOptions`/`ResumeSessionOptions` 无 `workflows` 字段）。

**8 对应源码**：[workflow.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts)；[session.ts L669-L831](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L669-L831)、[L2363-L2581](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2363-L2581)；[extension.ts L66-L72](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L66-L72)。

---

### 3.25 SessionFs Provider（会话文件系统提供者）

| 维度 | 内容 |
|---|---|
| **1 定义** | 让应用接管 runtime 的**会话作用域文件 I/O**（事件日志、工作区、checkpoint、计划文件等）：客户端声明 `sessionFs`（初始 cwd、状态路径、路径约定、能力），每个会话用 `state.createSessionFsProvider(session)` 提供实现了 `SessionFsProvider` 接口的对象；SDK 用 `createSessionFsAdapter` 把它适配成 runtime 反向调用的 `sessionFs.*` 处理器。**Verified**（[types.ts L3496-L3534](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3496-L3534)，[sessionFsProvider.ts L127-L175](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L127-L175)、[L198-L419](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L198-L419)） |
| **2 使用场景** | 多租户/无状态服务把会话状态放进对象存储或数据库；empty 模式下替代 `baseDirectory`；浏览器/远程宿主。 |
| **3 API** | 客户端 `sessionFs: SessionFsConfig`；会话 `state.createSessionFsProvider`；`createSessionFsAdapter()`；错误类 `SessionFsWriteFailure`、`SessionFsSqliteTransactionFailure`。 |
| **4 参数** | `SessionFsConfig`：`initialCwd`、`sessionStatePath`、`conventions: "windows" \| "posix"`、`capabilities?{ sqlite?, binary?, readFileRange? }`；Provider 必须实现 `readFile`、`writeFile`、`appendFile`、`exists`、`stat`、`mkdir`、`readdir`、`readdirWithTypes`、`rm`、`rename`，可选 `readFileBytes`/`writeFileBytes`/`readFileRange`/`sqlite`。 |
| **5 生命周期** | 构造时校验三项必填（缺失抛 `sessionFs.initialCwd is required` 等）；`start()` 中发送 `sessionFs.setProvider` 注册；每次 create/resume 在会话可路由**之前**调用 `createSessionFsProvider` 并校验声明的能力是否有实现（声明了 `sqlite` 却没实现会抛错）（**Verified**，[client.ts L1388-L1431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1388-L1431)、[L1679-L1687](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1679-L1687)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/11-advanced.ts` 节选）

```typescript
import { CopilotClient, type SessionFsProvider } from "@microsoft/copilot-sdk";

declare function makeProvider(sessionId: string): SessionFsProvider;
const fsClient = new CopilotClient({
    mode: "empty",
    sessionFs: { initialCwd: "/workspace", sessionStatePath: "/state", conventions: "posix" },
});
const fsSession = await fsClient.createSession({
    tools: { availableTools: [] },
    state: { createSessionFsProvider: (s) => makeProvider(s.sessionId) },
});
```

**7 注意事项**

- 配置了 `sessionFs` 却没在会话里提供 `createSessionFsProvider`，create/resume 抛 `createSessionFsProvider is required in session config when sessionFs is enabled in client options.`（**Verified**，[client.ts L1402-L1410](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1402-L1410)）。
- 不声明 `sqlite` 能力时，runtime 不提供 SQL 工具与 todo 跟踪（**Verified** 注释，[types.ts L3518-L3524](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3518-L3524)）；要让 `view` 工具读图片需声明 `binary` 并实现字节读写，单次上限 50,330,880 字节（**Documented**，[README.md L342-L352](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L342-L352)）。
- SessionFs 只覆盖会话状态 I/O，不改变工具对项目文件的访问（**Inferred**，基于选项注释"session-scoped file I/O"）。

**8 对应源码**：[sessionFsProvider.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts)；[client.ts L1388-L1431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1388-L1431)。

---

### 3.26 Decisions（`client.decisions`，实验性）

| 维度 | 内容 |
|---|---|
| **1 定义** | `CopilotDecisions` 是对服务端 RPC `decisions.ask`（以及 `models.list` 中的 `decisionModels`）的便捷封装：用 Copilot 的"决策模型"回答一次性的是/否、单选、评分类问题，不创建会话。**Verified**（[decisions.ts L54-L116](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts#L54-L116)，[client.ts L1140-L1149](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1140-L1149)） |
| **2 使用场景** | 分类/路由（"这是 bug 报告吗？"）、轻量判定，避免为一个布尔判断开启完整 agent 会话。 |
| **3 API** | `client.decisions.listModels(request?, opts?)`、`.ask(request, opts?)`（结果附加按名字索引的 `byName`）、`.yesNo(question, context, opts?)`；辅助函数 `decisionErrorData(err)`、`decisionErrorKind(err)`。 |
| **4 参数** | `YesNoOptions`：`selectionId`、`gitHubToken`、`model`、`threshold`（默认 0.5）、`timeoutMs`、`purpose`、`signal`；`YesNoResult = { refused: false, yes, probability } \| { refused: true }`（拒答永远不会被当成"否"）。 |
| **5 生命周期** | 无状态，每次一个 RPC；`signal` 只让本地 Promise 以 `AbortError` 拒绝，runtime 侧请求仍会跑完或到 `timeoutMs`（**Verified** 注释，[decisions.ts L20-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts#L20-L28)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/11-advanced.ts` 节选）

```typescript
import { decisionErrorKind } from "@microsoft/copilot-sdk";

try {
    const verdict = await client.decisions.yesNo("Is this text a bug report?", "App crashes on start");
    if (!verdict.refused) console.log(verdict.yes, verdict.probability);
} catch (error) {
    console.error("decision failed:", decisionErrorKind(error)); // notEnabled / noModel / rateLimited ...
}
```

**7 注意事项**：需要 runtime 打开 `DECISIONS_API` 特性开关（**Verified** 注释，[client.ts L1140-L1145](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1140-L1145)）；错误种类限定为 `notEnabled`、`noModel`、`unauthenticated`、`invalidRequest`、`tooLarge`、`upstreamProtocol`、`rateLimited`、`timeout`、`unavailable`、`overloaded`（[decisions.ts L138-L149](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts#L138-L149)）；`decisions` getter 内部用 `this.rpc`，因此客户端必须已连接（否则抛 `Client is not connected...`）。

**8 对应源码**：[decisions.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts)。

---

### 3.27 AHP host（`startAhpHost`，实验性）

| 维度 | 内容 |
|---|---|
| **1 定义** | `client.startAhpHost(options)` 让 runtime 在**进程内**托管一个完整的 AHP 监听器（本地 WebSocket 和/或注册到 GitHub Mission Control 的环境），供外部 AHP 客户端连接并使用/创建会话；返回 `AhpHost` 句柄（`hostId`、`url`、`environmentId`、`token`、`pid`，方法 `dispose`、`setAllowCreatingNewSessions`、`publishSession`、`unpublishSession`、`listSessions`）。源码与文档都没有展开 "AHP" 的全称（**Unknown**）。**Verified**（[host.ts L76-L194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts#L76-L194)，[client.ts L3600-L3703](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3600-L3703)） |
| **2 使用场景** | 把本机/服务器上的 SDK runtime 暴露给远程 UI（如 Mission Control）、让应用"托管"由远端发起的会话（`createSession`/`resumeSession` 工厂回调）。 |
| **3 API** | `startAhpHost`；`AhpHostOptions`：`authentication`（必填：`github` / `none` / `custom{requireIdentity, authenticate}`）、`localServer?`、`githubEnvironment?`、`computeId?`、`workspace?`、`allowCreatingNewSessions?`、`onExit?`、`createSession?`、`resumeSession?`、`onSessionReleased?`；底层 `client.rpc.host.*`（6 个）。 |
| **4 参数** | 校验（**Verified**，[client.ts L3613-L3633](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3613-L3633)）：缺少或非法 `authentication.mode` → `An explicit authentication mode is required`；`custom` 缺 `requireIdentity`/`authenticate` → 抛错；非 github 认证却给 `githubEnvironment` → `githubEnvironment requires github authentication`；两种传输都没选 → `At least one of localServer or githubEnvironment is required`。 |
| **5 生命周期** | 监听器归属于启动它的客户端连接：`dispose()`、客户端断开或 runtime 关闭都会停止监听，但**不删除**底层会话；重连不会重新认领；`onExit` 至多调用一次（**Verified** 注释，[host.ts L120-L130](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts#L120-L130)；**Documented**，[README.md L62-L135](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L62-L135)）。 |

**6 代码示例**（已类型检查：`examples/api-ref/11-advanced.ts` 节选）

```typescript
const host = await client.startAhpHost({ localServer: {}, authentication: { mode: "github" } });
console.log(host.url, host.environmentId); // host.token 是机密，不要打印
const { sessions } = await host.listSessions();
console.log(sessions.length);
await host.dispose();
```

**7 注意事项**：`localServer` 默认绑定 `127.0.0.1`、随机端口、要求连接令牌；改成 `0.0.0.0` 需自行做网络访问控制（**Documented**，[README.md L118-L127](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L118-L127)）；`host.token` 必须当作秘密处理；同一 Copilot home + compute ID 同时只能有一个 host 拥有目录（[client.ts L3602-L3608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3602-L3608) 注释）。

**8 对应源码**：[host.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts)；[client.ts L3600-L3703](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3600-L3703)。

---

### 3.28 Memory（记忆）

| 维度 | 内容 |
|---|---|
| **1 定义** | 让 agent 跨 turn/跨会话持久化与回忆事实的 runtime 功能（内置工具 `store_memory`、`vote_memory` 等，**Verified (Artifact 1.0.95)**）。SDK 侧只有开关与一个实验性"宿主存储"回调：`state.memory: MemoryConfiguration { enabled, mode?, storeMemory? }`。**Verified**（[types.ts L2501-L2558](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2501-L2558)） |
| **2 使用场景** | 个人编码助手记住项目约定；多租户应用把记忆写进自己的存储（`storeMemory`）。 |
| **3 API** | `state.memory`；`client.rpc.memories.import`、`session.rpc.memory.importRecord`（导入）；`examples/memory-import.ts`。 |
| **4 参数** | `enabled`（必填）、`mode: "system-prompt" \| "user-prompt"`（记忆放在系统提示还是生成的用户消息里，实验性）、`storeMemory(memory, { signal })`：`StoredMemory { sessionId, subject, fact, citations, reason }`。 |
| **5 生命周期** | 设置了 `storeMemory` 时线上发 `state.hasMemoryStore: true`，回调被剥离；runtime 校验、过滤秘密、请求批准后反向调用 `memoryStore.store`；60 秒超时时 `signal` 中止；回调失败时模型只看到通用失败（**Verified**，[client.ts L635-L651](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L635-L651)，[session.ts L2960-L2983](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2960-L2983)；注释 [types.ts L2517-L2528](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2517-L2528)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c08-state-autopilot.ts` 节选）

```typescript
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    state: {
        memory: {
            enabled: true,
            storeMemory: async (memory, { signal }) => {
                signal.throwIfAborted();
                console.log("remember:", memory.subject, memory.fact);
            },
        },
    },
});
```

**7 注意事项**

- `storeMemory` 要求 `enabled: true`，否则抛 `memory.storeMemory requires memory.enabled to be true.`；云会话不支持 memory store（`Memory stores are not supported for cloud sessions.`）（**Verified**，[client.ts L635-L643](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L635-L643)，[L2448-L2451](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2448-L2451)）。
- 设置 `storeMemory` 后 runtime **不再检索记忆**，`vote_memory` 不可用，回忆需要应用自己注入（例如经 `systemMessage`）（**Verified** 注释，[types.ts L2517-L2528](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2517-L2528)）。
- `coding-agent` 模式下 SDK 不设置 `memory`（runtime 默认生效），`empty` 模式默认关闭（**Documented**，[README.md L1775-L1781](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1775-L1781)；**Verified**，3.2 表）。

**8 对应源码**：[types.ts L2501-L2558](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2501-L2558)；[client.ts L635-L651](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L635-L651)；[session.ts L2921-L2983](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2921-L2983)。

---

### 3.29 Infinite sessions（无限会话 / 自动压缩）

| 维度 | 内容 |
|---|---|
| **1 定义** | runtime 默认开启的上下文管理：当上下文利用率达到阈值时后台压缩（摘要化）历史，并把状态持久化到会话工作区（`workspacePath`：`checkpoints/`、`plan.md`、`files/`）。SDK 配置为 `state.infiniteSessions: InfiniteSessionConfig`。**Verified**（[types.ts L2474-L2499](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2474-L2499)） |
| **2 使用场景** | 长时间运行的编码任务、需要跨天恢复的会话；需要严格控制成本时可关闭。 |
| **3 API** | `state.infiniteSessions`、`session.workspacePath`；事件 `session.compaction_start/complete`、`session.context_cleared`、`session.usage_info`；`session.rpc.history.{compact, cancelBackgroundCompaction, abortManualCompaction, clearContext, ...}`。 |
| **4 参数** | `enabled`（默认 true）、`backgroundCompactionThreshold`（默认 0.80，开始后台压缩）、`bufferExhaustionThreshold`（默认 0.95，阻塞直到压缩完成）。 |
| **5 生命周期** | 达到 0.8 → 后台压缩（会话继续）→ 若到 0.95 仍未完成则阻塞；完成后发 `session.compaction_complete`（含 token 统计），checkpoint 写入 `checkpoints/`。使用上下文管理工具的模型（如文档举例的 `mai-code-2`）改为 "Session Memory rollover"：清空上下文窗口（`session.context_cleared`），`bufferExhaustionThreshold` 不适用（**Documented**，[README.md L1695-L1773](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1695-L1773)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c08-state-autopilot.ts` 节选）

```typescript
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    state: {
        infiniteSessions: { enabled: true, backgroundCompactionThreshold: 0.8, bufferExhaustionThreshold: 0.95 },
    },
});
console.log("workspace:", session.workspacePath); // 含 checkpoints/、plan.md、files/
session.on("session.compaction_complete", (e) => console.log("compacted", e.data));
```

**7 注意事项**：关闭要写 `{ enabled: false }`，空对象不会关闭（**Documented**，[v2-breaking-changes.md L306](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L306)）；关闭后 `workspacePath` 为 `undefined`；持久化目录结构见 [session-persistence.md L527-L554](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md#L527-L554)（**Documented**）。

**8 对应源码**：[types.ts L2474-L2499](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2474-L2499)、[L4629-L4663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4629-L4663)；[session.ts L947-L954](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L947-L954)。

---

### 3.30 Autopilot（自动驾驶模式）

| 维度 | 内容 |
|---|---|
| **1 定义** | "Autopilot"是会话**模式**之一（`SessionMode = "interactive" \| "plan" \| "autopilot"`）：agent 自主工作直到任务完成；runtime 在 agent 未调用 `task_complete` 就停下时会注入"继续"提示（continuation）。SDK 侧涉及三处：模式切换（`session.rpc.mode.set`、`MessageOptions.agentMode`）、续跑策略 `execution.autopilot`（实验性，`continuationEnabled`、`maxContinues`），以及 `sendAndWait` 对 autopilot 的完成判定。**Verified**（[generated/session-events.ts L248-L254](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L248-L254)，[types.ts L4377-L4392](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4377-L4392)）；**Documented**（[agent-loop.md L193-L211](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md#L193-L211)，[README.md L486-L494](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L486-L494)） |
| **2 使用场景** | 无人值守的修复/迁移任务；与 `onAgentStop` hook 结合实现"测试通过才算完成"。 |
| **3 API** | `session.rpc.mode.{get, set}`；`send({ agentMode: "autopilot" })`；`execution.autopilot`；`session.rpc.autopilotObjective.{getState, setStayInAutopilot}`；事件 `session.autopilot_stopped`、`session.task_complete`。 |
| **4 参数** | `AutopilotOptions`：`continuationEnabled`（默认 true）、`maxContinues`（非负整数，默认 5，0 表示不续跑）；不持久化，冷恢复需重新提供（**Documented**，[README.md L486-L494](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L486-L494)；类型来自生成 RPC，字段 **Documented**）。 |
| **5 生命周期** | autopilot 下 `session.idle` 带 `mode: "autopilot"` 时**不**结束 `sendAndWait` 的事件等待，而是等匹配 requestId 的 `session.autopilot_stopped`：`reason: "error"` → 抛 `Autopilot request failed`，`"aborted"` → 抛 aborted 错误，其余为正常完成（**Verified**，[session.ts L1229-L1253](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1229-L1253)）。autopilot 完成不会等待或终止附加的 shell（[session.ts L1081-L1082](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1081-L1082)）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c08-state-autopilot.ts` 节选）

```typescript
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    execution: { autopilot: { continuationEnabled: true, maxContinues: 3 } },
});
session.on("session.autopilot_stopped", (e) => console.log("autopilot stopped:", e.data.reason));
session.on("session.task_complete", (e) => console.log("task complete:", e.data.summary));

await session.rpc.mode.set({ mode: "autopilot" });
const reply = await session.sendAndWait({ prompt: "Fix the failing unit tests", agentMode: "autopilot" }, 30 * 60_000);
```

**7 注意事项**：`execution.autopilot` 配置的是续跑策略，**不**切换会话模式（**Verified** 注释，[types.ts L4385-L4390](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4385-L4390)）；完成/暂停 objective 后默认仍停留在 autopilot 模式，可用 `autopilotObjective.setStayInAutopilot({ value: false })` 改变（**Documented**，[agent-loop.md L211](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md#L211)）；无人值守时务必配合权限策略（`permissions.mode` / handler）与 `execution.limits`，并考虑 `onExitPlanModeRequest` 默认自动批准的行为（3.22）。

**8 对应源码**：[session.ts L1115-L1329](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1115-L1329)；[types.ts L3412-L3416](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3412-L3416)、[L4377-L4392](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4377-L4392)。

---

### 3.31 Cloud sessions 与 Remote sessions

| 维度 | 内容 |
|---|---|
| **1 定义** | **Cloud session**：通过 `createSession({ cloud: { repository? } })` 在 **GitHub 托管算力**（Mission Control）上创建并运行的会话，会话 ID 由服务端分配。**Remote session**：仍在本地/你的服务器上运行，但通过实验性 RPC `session.rpc.remote.enable()` 把历史导出（`mode: "export"`）或同时允许远程转向到 GitHub web/mobile；没有专门的 SDK 选项。**Verified**（[types.ts L707-L721](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L707-L721)、[L3055-L3060](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3055-L3060)）；**Documented**（[cloud-sessions.md L1-L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md#L1-L3)、[L352-L362](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md#L352-L362)，[remote-sessions.md L1-L17](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/remote-sessions.md#L1-L17)） |
| **2 使用场景** | Cloud：让工作在云端仓库上下文中执行（无需本地算力）；Remote：在手机/网页上查看或接管本地会话。 |
| **3 API** | `CreateSessionOptions.cloud`（`CloudSessionOptions { repository?: { owner, name, branch? } }`）；`session.rpc.remote.{enable, disable, notifySteerableChanged}`；`SessionMetadata.isRemote`。 |
| **4 参数** | Cloud 限制（**Verified**）：不支持 `skills.provider`、`state.memory.storeMemory`（[client.ts L2445-L2451](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2445-L2451)）；`name` 会被云创建拒绝（[types.ts L3046-L3053](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3046-L3053) 注释）；`permissions.mode` 不支持（[types.ts L4472-L4477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4472-L4477) 注释）。 |
| **5 生命周期** | 无 `sessionId` 的云会话不预注册，等 `session.create` 返回服务端 ID 后再注册；初始化后续步骤失败时，SDK 会在 10 秒超时内尝试删除这个半初始化的云会话，删除也失败时抛 `AggregateError("Failed to initialize and delete cloud session ...")`（**Verified**，[client.ts L2568-L2577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2568-L2577)、[L2898-L2911](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2898-L2911)、[L2949-L2970](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2949-L2970)）。恢复走普通 `resumeSession`（**Documented**）。 |

**6 代码示例**（已类型检查：`examples/core-concepts/c09-cloud-remote-auth.ts` 节选）

```typescript
// 远程会话：导出本地会话历史（实验性 raw RPC）
const remote = await perUser.rpc.remote.enable({ mode: "export" });
console.log("remote url:", remote.url);
await perUser.rpc.remote.disable();

// 云会话：在 GitHub 托管算力上运行；会话 ID 由服务端分配
const cloud = await client.createSession({
    permissions: { onRequest: approveAll },
    cloud: { repository: { owner: "octo-org", name: "octo-repo", branch: "main" } },
});
console.log(cloud.sessionId);
```

**7 注意事项**：Cloud 需要 Copilot cloud-agent 权益、可用的 GitHub 认证和组织策略允许（**Documented**，[cloud-sessions.md L5-L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md#L5-L12)）；本书环境无法验证云/远程会话的运行时行为（**Unknown**）。远程会话的 `export` 模式是只读导出，不启用远程转向（**Documented**，[remote-sessions.md L15-L17](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/remote-sessions.md#L15-L17)）。

**8 对应源码**：[types.ts L707-L721](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L707-L721)；[client.ts L2436-L2464](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2464)、[L2558-L2987](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2558-L2987)；published dist/generated/rpc.js `session.remote.enable`（[rpc.js:4485](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）。

---

## 本章源码索引

| 概念 | 主要源码（钉在 `bfdaceb`） |
|---|---|
| Client / Mode / RuntimeConnection | [client.ts L982-L1384](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L982-L1384)、[L2220-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2434)；[types.ts L273-L595](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L273-L595) |
| 生命周期 | [client.ts L1551-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L2085)、[L4225-L4529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4225-L4529)；[session.ts L1546-L1609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1546-L1609)、[L3346-L3375](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3375) |
| 配置与 v1 兼容 | [types.ts L2954-L3098](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2954-L3098)、[L3711-L4695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3711-L4695)；[optionsCompatibility.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts)；[generated/options-compatibility.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts) |
| Session / Message / Event / Streaming | [session.ts L615-L1873](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L615-L1873)；[types.ts L3351-L3477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3351-L3477)；[generated/session-events.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts) |
| Tool / Custom Tool | [types.ts L676-L1059](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676-L1059)；[toolSet.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts)；[session.ts L1917-L2086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086)、[L2252-L2286](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2252-L2286) |
| MCP / Hook / Permissions | [types.ts L1479-L2389](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1479-L2389)、[L4446-L4576](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4576)；[session.ts L2100-L2195](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2195)、[L3235-L3281](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3235-L3281) |
| Agents / Skills / Plugins / Extensions | [types.ts L2398-L2472](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2398-L2472)、[L2890-L2947](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2890-L2947)、[L4093-L4272](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4093-L4272)；[extension.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts) |
| Commands / UI | [types.ts L1062-L1320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1062-L1320)、[L1670-L1850](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1670-L1850)；[session.ts L2631-L2845](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2631-L2845) |
| Canvas / Workflows / SessionFs / Decisions / AHP | [canvas.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts)；[workflow.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts)；[sessionFsProvider.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts)；[decisions.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts)；[host.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts) |
| Memory / Infinite / Autopilot / Cloud | [types.ts L2474-L2558](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2474-L2558)、[L4377-L4392](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4377-L4392)、[L707-L721](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L707-L721)；[session.ts L1229-L1253](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1229-L1253) |
| 生成 RPC | published `@microsoft/copilot-sdk@2.0.3-preview.5` [dist/generated/rpc.js](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)（`createServerRpc` :5，`createSessionRpc` :3883） |

## 待确认问题

1. **resume 的权限能力位**：`resumeSession` 在未传 `permissions.onRequest` 时仍发送 `permissions.request: true`（与 `createSession` 的 `!!onRequest` 不同）。runtime 是否因此等待本连接应答、对用户可见的影响是什么？（**Unknown**，需在 protocol-4 runtime 上实测）
2. **会话生命周期事件（`onLifecycle`）在 in-process/stdio 普通部署下的实际触发范围**：源码注释只说 "TUI+server mode"。（**Unknown**）
3. **"AHP" 的全称与协议规范**：源码与文档均未展开。（**Unknown**）
4. **`run_dynamic_workflow` 工具**（runtime 1.0.95 内存在）与 SDK `session.workflow` 的关系、模型能否自主启动工作流。（**Unknown**）
5. **内置 agent 列表**：本章引用的是 runtime 1.0.95 payload；SDK 绑定的 runtime 1.0.116-5 是否增删了内置 agent 及其模型候选。（**Unknown**）
6. **Cloud / Remote sessions** 的端到端行为（ID 分配、恢复、策略失败的错误形态）未能在本地验证。（**Unknown**）
7. **SessionFs 的作用范围**：是否只覆盖会话状态 I/O，而不影响工具读写项目文件（本章按注释推断）。（**Inferred**）
8. **`setTools()` 与 `tools.availableTools` 过滤的交互**：替换后的新工具是否自动受原过滤列表约束。（**Unknown**）
9. **Streaming 与 BYOK provider**：`events.streaming` 对不同 `wireApi`（completions/responses/websockets）的增量粒度是否一致。（**Unknown**）
