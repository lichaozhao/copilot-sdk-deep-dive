# 16 · 实战：用 Copilot SDK 构建一个通用 Agent 原型（Part 14）

> **版本基线**：`@microsoft/copilot-sdk@2.0.3-preview.5`，固定 Commit [`bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`][repo]（SDK-Release-Identity：runtime `1.0.116-5`，protocol 4）。所有源码链接都指向该 Commit。
>
> **证据标签**：**Verified**（读固定源码）· **Verified (Probe 1.0.95)**（本地 Copilot CLI 1.0.95 自带 runtime（protocol 3）+ CLI 注入的 v1 风格 SDK + 离线 mock 模型的实测，**在 runtime 1.0.116-5 / protocol 4 下可能不同**）· **Verified (Artifact 1.0.95)** · **Documented**（官方 README/文档）· **Inferred** · **Unknown** · **Unsupported**。
>
> **本章代码**：[`examples/agent-prototype/`](examples/agent-prototype/)（17 个 TypeScript 源文件，约 3,800 行，另含 `test/logic.test.ts`）。
>
> **验证状态（务必先读）**：`src/` 与 `test/` 在固定源码上 `tsc --noEmit` **零错误**（bundler 与 NodeNext + `verbatimModuleSyntax` 两种配置）；纯逻辑部分有 25 项冒烟断言 + 8 组随项目发布的 `node:test` 用例全部通过；REPL、工具、权限、hooks、重连与退出顺序用**内存桩 SDK**做过端到端接线测试。**本原型没有对真实模型、也没有对真实 runtime 运行过**：研究环境没有 GitHub/BYOK 凭据，无法从 npm 安装 v2 SDK 及其平台 runtime 包，本地可用的 runtime 1.0.95 只说 protocol 3，而 v2 SDK 只接受 protocol 4（`MIN_PROTOCOL_VERSION = 4`，[client.ts L151][client-minproto]）。因此下文所有“运行时会发生什么”的描述都标注了证据级别，第 [14.7](#147-功能验证清单) 节给出可在有凭据环境中逐项核对的验证清单。
>
> **配套材料**：[appendix-session-events.md](appendix-session-events.md)（v2 全部 159 种事件）、[appendix-rpc-methods.md](appendix-rpc-methods.md)、架构 [01-architecture.md](01-architecture.md)、会话 [05-session-context.md](05-session-context.md)、工具 [06-tool-system.md](06-tool-system.md)、Web 搜索 [07-web-search.md](07-web-search.md)、浏览器 [08-browser-computer-use.md](08-browser-computer-use.md)、MCP [10-mcp-custom-tools.md](10-mcp-custom-tools.md)、认证与模型 [12-auth-models.md](12-auth-models.md)、安全 [13-security-sandbox.md](13-security-sandbox.md)、可观测性 [15-observability.md](15-observability.md)，离线跑通 agent loop 的 mock 模型见 [examples/offline-mock-llm/](examples/offline-mock-llm/)。

本章把前面各章拆开讲的能力组装成一个可以直接改造的**通用 Agent 原型**：一个在终端里运行、单用户、能读写文件、执行命令、搜索网页、操作浏览器、调用 MCP 工具、记住会话、受权限与策略约束的 Agent。它在思路上对标 Hermes Agent / OpenClaw 这一类“个人 Agent”，但刻意只实现**核心闭环**，并把每一项能力都标清楚：哪些是 SDK/runtime 原生的、哪些靠外部组件补齐、哪些没有实现以及为什么。

| 小节 | 内容 |
|---|---|
| [14.1](#141-目标与功能清单) | 目标与功能清单 |
| [14.2](#142-总体架构) | 架构图、模块职责、关键设计决策 |
| [14.3](#143-一个回合的完整时序) | 一个回合的事件/回调时序（源码 + Probe） |
| [14.4](#144-项目结构) | 项目结构 |
| [14.5](#145-关键代码讲解) | 关键代码讲解（配置、Client、会话、UI、回合、权限、Hooks、工具、MCP、日志、退出） |
| [14.6](#146-安装配置与运行) | 安装、配置与运行（GitHub 身份 / BYOK / 离线 mock / 连接方式） |
| [14.7](#147-功能验证清单) | 功能验证清单 + 本研究实际完成的验证 |
| [14.8](#148-能力边界三栏对照) | 能力边界三栏对照 |
| [14.9](#149-与-hermes-agent--openclaw-的对比) | 与 Hermes Agent / OpenClaw 的对比 |
| [14.10](#1410-扩展路线图) | 扩展路线图（映射到 SDK 特性） |
| [14.11](#1411-已知差距与风险) | 已知差距与风险 |

---

## 14.1 目标与功能清单

**设计目标**

1. **只用 v2 API**：`mode`、`runtime: RuntimeConnection.*`、分组的 session options（`tools.*`、`permissions.*`、`hooks.handlers`、`mcp.servers`、`events.*`、`inference.*`），不出现任何 v1 名称（`onPermissionRequest`、`provider:`、`mcpServers:` 等）。
2. **能力优先复用 runtime**：Agent loop、模型调用、文件与 Shell 工具、`web_fetch`、MCP 托管、上下文压缩、会话落盘都在 Copilot runtime 里（**Documented**，根 README：所有 SDK 都通过 protocol-4 JSON-RPC 驱动 runtime；**Verified**，SDK 源码不含任何内置工具实现，见 [06-tool-system.md](06-tool-system.md)）。原型**不重写**文件/Shell 工具，只通过权限、hooks 与工具过滤来管控它们。
3. **外部组件只补 runtime 没有、或在本场景不可用的能力**：可配置的第三方搜索 API、Playwright 浏览器、带白名单的 HTTP 客户端、本地计算器。
4. **默认安全**：拒绝规则、URL 白名单 + SSRF 防护、失败即拒绝（fail-closed）的 hook、非交互降级、`managedApprovalRequired` 必须由人确认。
5. **可观测、可恢复、可退出**：每会话 JSONL 事件日志 + 用量汇总；会话可恢复、runtime 断连可重连；有超时兜底的优雅退出。

**功能清单**

| 功能 | 实现位置 | 依赖的 SDK API / 事件 | 证据 |
|---|---|---|---|
| CLI 对话 | `src/index.ts` REPL + `src/ui.ts` | `session.sendAndWait()` | **Verified** [session.ts L1105-L1329][s-saw] |
| 流式输出 | `src/ui.ts` `EventRenderer` | `events.streaming: true`、`assistant.message_delta`、`assistant.reasoning_delta` | **Verified** [types.ts L4579-L4608][t-events]；**Documented** [README L1141][r-streaming] |
| 推理显示开关 | `/reasoning` | `assistant.reasoning(_delta)` | **Verified**（事件存在于 v2 联合类型，[appendix-session-events.md](appendix-session-events.md) #11/#12） |
| 会话持久化与恢复 | `src/session.ts` | `createSession({ sessionId })`、`resumeSession()`、`listSessions()`、`getEvents()`、`disconnect()` | **Verified** [client.ts L2436][client-create]、[L3021][client-resume]、[L4300][client-list]；**Documented** [session-persistence.md L527][d-persist-what] |
| 模型选择 | `/models`、`/model` | `client.listModels()`、`session.setModel()`、`models.onListModels`（BYOK） | **Verified** [client.ts L3999-L4089][client-listmodels]、[session.ts L3420-L3459][s-setmodel] |
| 自定义工具 | `src/tools/*` | `defineTool()`、`tools.definitions`、`ToolInvocation.signal/reportProgress`、`ToolResultObject` | **Verified** [types.ts L822-L995][t-tool] |
| MCP | `src/mcp.ts` | `mcp.servers`、`tools.availableTools/excludedTools`、`ToolSet` | **Verified** [types.ts L2329-L2389][t-mcp]、[toolSet.ts L55-L141][toolset] |
| Web 搜索 | `src/tools/web-search.ts` | 自定义工具 → Tavily / Brave / SearXNG | 外部组件（见 [14.8](#148-能力边界三栏对照)） |
| 浏览器自动化 | `src/tools/browser.ts` | 自定义工具 → Playwright/Chromium，每会话一个 `BrowserContext` | 外部组件 |
| 文件读写 / Shell | runtime 内置 `view/create/edit/glob/grep/bash…` | 权限 `read/write/shell`、`onPreToolUse` | **Verified (Probe 1.0.95)** 工具清单（[06-tool-system.md](06-tool-system.md)） |
| 权限控制 | `src/permissions.ts` | `permissions.onRequest`、`PermissionRequest`（12 种 kind）、`createAttributedPermissionResult` | **Verified** [types.ts L1493-L1663][t-perm]；[session-events.ts L1515-L1527][se-permreq] |
| Hooks | `src/hooks.ts` | `hooks.handlers`：`onPreToolUse` / `onPostToolUse(Failure)` / `onErrorOccurred` / `onSessionStart/End` | **Verified** [types.ts L2249-L2320][t-hooks] |
| 向用户提问 | `onUserInputRequest` | `interaction.onUserInputRequest`（启用 `ask_user` 工具） | **Verified** [types.ts L4137-L4142][t-interaction]；**Verified (Probe 1.0.95)** 无该 handler 时会话里没有 `ask_user` |
| 引导 / 排队 | 回合中输入 | `send({ mode: "immediate" \| "enqueue" })` | **Verified** [types.ts L3405-L3410][t-msgmode]；**Documented** [steering-and-queueing.md][d-steer] |
| 中断 | `/abort`、Ctrl+C | `session.abort()` | **Verified** [session.ts L3397-L3401][s-abort] |
| 错误处理 / 重连 | `runTurn()`、`SessionManager.reconnect()` | `sendAndWait` 的错误语义、`client.start()` 替换已关闭连接 | **Verified** [session.ts L1206-L1267][s-saw-outcome]、[client.ts L1582-L1600][client-start-retire] |
| 日志与用量 | `src/logger.ts` | `events.onEvent`、`session.on(handler)`、`assistant.usage`、`session.usage_info`、`session.rpc.usage.getMetrics()` | **Verified** [client.ts L2646-L2648][client-onevent]；[rpc.js L6492][rpcjs] |
| 优雅退出 | `shutdown()` | `abort()` → `disconnect()` → `client.stop()` → `client.forceStop()` | **Verified** [client.ts L1745-L1759][client-stop]、[L2071-L2085][client-forcestop] |

---

## 14.2 总体架构

```mermaid
flowchart LR
    subgraph Term["终端"]
        User(("用户"))
    end
    subgraph App["agent-prototype 进程（SDK host）"]
        REPL["index.ts<br/>REPL · runTurn · shutdown"]
        UI["ui.ts<br/>TerminalUI · EventRenderer"]
        CMD["commands.ts<br/>/model /tools /usage /sessions ..."]
        SM["session.ts<br/>SessionManager · StateStore"]
        PERM["permissions.ts<br/>PermissionController"]
        HOOK["hooks.ts<br/>preToolUse 护栏 · 审计"]
        TOOLS["tools/*<br/>calculator · http_get · search_web · browser_*"]
        LOG["logger.ts<br/>SessionRecorder · UsageTracker"]
        SDK["@microsoft/copilot-sdk<br/>CopilotClient · CopilotSession"]
    end
    subgraph RT["Copilot runtime（in-process FFI / stdio 子进程 / TCP server）"]
        LOOP["Agent loop"]
        BUILTIN["内置工具<br/>view · create · edit · glob · grep · bash · web_fetch · task ..."]
        PENG["权限引擎 · 规则 · managed policy"]
        MCPH["MCP host"]
        STORE[("~/.copilot/session-state/{sessionId}/")]
    end
    MODEL[["模型<br/>Copilot API 或 BYOK provider"]]
    EXT[["外部服务<br/>Tavily / Brave / SearXNG<br/>网站（Chromium）<br/>白名单 API"]]
    MCPS[["MCP servers<br/>stdio / HTTP"]]

    User <--> UI
    UI <--> REPL
    REPL --> CMD
    REPL --> SM
    SM --> SDK
    SDK <-- "JSON-RPC 2.0（Content-Length 分帧）" --> LOOP
    LOOP <--> MODEL
    LOOP --> BUILTIN
    LOOP --> PENG
    LOOP --> MCPH
    MCPH <--> MCPS
    LOOP --> STORE
    SDK -- "external_tool.requested" --> TOOLS
    TOOLS --> EXT
    SDK -- "permission.requested" --> PERM
    PERM -- "提问 y/n/a" --> UI
    SDK -- "hooks.invoke" --> HOOK
    SDK -- "session.event（全部）" --> UI
    SDK -- "events.onEvent" --> LOG
```

图中箭头的“谁调用谁”来自 SDK 源码：runtime 通过 `session.event` 通知把事件推给 SDK，SDK 先在 `_handleBroadcastEvent` 里处理 `external_tool.requested`、`permission.requested` 等“需要应答”的事件，再分发给类型化监听器与通配监听器（**Verified**，[session.ts L1724-L1752][s-dispatch]、[L1760-L1821][s-broadcast]）；hooks 走单独的 `hooks.invoke` 请求（**Verified**，[session.ts L3235-L3281][s-hooks]）。

**模块职责**

| 文件 | 职责 | 主要 SDK API |
|---|---|---|
| `src/index.ts` | 参数解析、组装各模块、REPL、回合执行、引导/排队、Ctrl+C、优雅退出 | `client.start/getStatus/getAuthStatus/stop/forceStop`、`session.sendAndWait/send/abort` |
| `src/config.ts` | JSON + `.env` + 环境变量 + CLI 覆盖，zod 校验与跨字段约束 | —（只产出数据） |
| `src/client.ts` | `CopilotClient` 工厂：`mode`、连接方式、GitHub/BYOK 认证、BYOK 会话选项 | `new CopilotClient()`、`RuntimeConnection.*`、`inference.providers` |
| `src/session.ts` | 创建/恢复/切换/列出会话，本地状态文件，断线重连 | `createSession`、`resumeSession`、`listSessions`、`disconnect` |
| `src/ui.ts` | 无依赖彩色终端、单 readline 的输入路由、事件渲染 | `session.on(handler)` |
| `src/commands.ts` | 斜杠命令 | `listModels`、`setModel`、`rpc.tools.getCurrentMetadata`、`rpc.usage.getMetrics`、`rpc.model.getCurrent` |
| `src/permissions.ts` | 交互式权限决策管线 | `permissions.onRequest`、`createAttributedPermissionResult` |
| `src/hooks.ts` | 不可绕过的工具调用护栏、审计、失败指导 | `hooks.handlers` |
| `src/tools/*` | 4 类自定义工具 + URL 策略 + 结果辅助函数 | `defineTool`、`ToolResultObject`、`ToolInvocation` |
| `src/mcp.ts` | MCP server 配置、`${env:}` 密钥注入、工具过滤器 | `mcp.servers`、`ToolSet` |
| `src/logger.ts` | JSONL 记录、脱敏、用量汇总 | `events.onEvent`、`SessionEvent` 联合类型 |

**关键设计决策**

| # | 决策 | 理由 | 证据 |
|---|---|---|---|
| D1 | 使用 `mode: "coding-agent"` | 单用户本机 Agent 需要 CLI 同款默认值（内置文件/Shell 工具、自定义指令、技能等）；类型注释明确说该模式不要用于多用户服务端 | **Verified** [types.ts L443-L455][t-mode]；[client.ts L1209-L1213][client-ctor]（`mode` 必填） |
| D2 | 不重写文件/Shell 工具 | runtime 已提供并带有路径校验与权限请求；重写只会绕开 runtime 的权限引擎 | **Verified (Probe 1.0.95)** 工具清单；**Documented** CLI 帮助：默认只允许访问工作目录及子目录（`cli/help-permissions.txt`） |
| D3 | 权限 handler + `onPreToolUse` 双层 | handler 只在 runtime 需要裁决时才被调用（已“本会话允许”的命令不会再问）；`onPreToolUse` 对每次调用都触发，适合放不可协商的拒绝规则 | **Verified (Probe 1.0.95)**：hook 返回 `"allow"` 时权限 handler 未被调用（`probe4.json` 中 `perms: []`），即 hook 先于权限检查 |
| D4 | hook 永不返回 `"allow"`；hook 自己 fail-closed | `"allow"` 会跳过权限 handler（D3）；SDK 吞掉 hook 异常并返回 `undefined`（等于“无意见”） | **Verified** [session.ts L3274-L3280][s-hook-catch] |
| D5 | 工具失败返回 `resultType: "failure"`，不抛异常 | 抛异常时 SDK 只把异常消息作为 `error` 交给 runtime（`handlePendingToolCall({ requestId, error })`），runtime 记日志，模型只看到通用文本 “Tool execution failed” | **Verified** [session.ts L2025-L2079][s-tool-error]；**Documented** [README L1277-L1279][r-toolfail] |
| D6 | sessionId 由应用生成 | 让 JSONL 记录器在 `session.create` RPC 之前就绪；SDK 本身也是先生成 id、先注册会话再发 RPC | **Verified** [client.ts L2575-L2577、L2663-L2676][client-prereg] |
| D7 | 恢复时重新提供“全部”非持久配置 | 工具 handler、权限 handler、hooks、BYOK Key、流式开关都不落盘 | **Documented** [session-persistence.md L494-L553][d-persist-byok]；**Verified** resume 同样在 RPC 前注册 handler（[client.ts L3111-L3172][client-resume-reg]） |
| D8 | 对生成类型缺失的 RPC 结果做防御式读取 | 公开镜像缺 `generated/rpc.ts`，`Model`、`CurrentToolMetadata`、`UsageGetMetricsResult` 等字段无法逐一核对 | **Verified**（本研究使用的源码镜像中 `nodejs/src/generated/rpc.ts`（约 2.6 MB）无法获取；RPC 方法名改以发布包 `@microsoft/copilot-sdk@2.0.3-preview.5` 的 `dist/generated/rpc.js` 核对，完整方法索引见 [appendix-rpc-methods.md](appendix-rpc-methods.md)） |
| D9 | 一个 readline，三路输入（权限提问 > REPL 读取 > 回合中引导） | 权限请求可能并发（SDK 以 fire-and-forget 方式执行 handler），必须排队提问 | **Verified** [session.ts L1801-L1821][s-broadcast-perm]（`void this._executePermissionAndRespond(...)`） |

---

## 14.3 一个回合的完整时序

下图是“用户让 Agent 用自定义工具算一个数”这一回合在原型中的完整路径。左侧回调顺序来自 SDK 源码；hook 与权限的先后来自 Probe 1.0.95。

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant A as index.ts / ui.ts
    participant S as CopilotSession（SDK）
    participant R as Copilot runtime
    participant M as 模型
    participant H as hooks.ts
    participant P as permissions.ts
    participant T as tools/calculator.ts

    U->>A: "算一下 (2^10-24)/10"
    A->>S: sendAndWait({ prompt }, turnTimeoutMs)
    S->>R: session.send → 返回 messageId
    R-->>S: user.message / assistant.turn_start
    R->>M: 请求（含工具声明）
    M-->>R: tool_call calculator
    R-->>S: assistant.message（toolRequests） / tool.execution_start
    R->>S: hooks.invoke(preToolUse)
    S->>H: onPreToolUse(input)
    H-->>S: undefined（无意见，保持正常权限流程）
    Note over R,P: calculator 声明了 skipPermission，runtime 不发 permission.requested；<br/>http_get 等工具会走 permission.requested → P → 提问 y/n/a → handlePendingPermissionRequest
    R-->>S: external_tool.requested { requestId, toolName, arguments }
    S->>T: handler(args, invocation{ signal, reportProgress, ... })
    T-->>S: { textResultForLlm: "... = 100", resultType: "success" }
    S->>R: session.tools.handlePendingToolCall { requestId, result }
    R-->>S: external_tool.completed / tool.execution_complete
    R->>M: 带工具结果的下一次请求
    M-->>R: 流式文本
    R-->>S: assistant.message_delta × N（ephemeral）
    S-->>A: EventRenderer 逐段输出；SessionRecorder 记录
    R-->>S: assistant.message / assistant.usage / assistant.turn_end / session.idle
    S-->>A: sendAndWait resolve（最终 assistant.message）
    A->>U: ↳ 用量摘要（模型调用、tokens、工具次数、上下文占比）
```

**要点（附证据）**

1. `send()` 在消息入队后立即返回 messageId；`sendAndWait()` 订阅 `user.message` / `assistant.message` / `session.idle` / `session.error` 等，按 `originatingMessageId` 关联本次请求，`session.idle` 带 `aborted: true` 时以 “The requested run was aborted before completion.” 拒绝，`session.error` 时以带 `data` 的 Error 拒绝（**Verified**，[session.ts L1028-L1046][s-send]、[L1206-L1267][s-saw-outcome]）。超时默认 60 秒且**只停止等待、不中止 runtime 工作**（**Verified**，[session.ts L1091][s-saw-timeoutdoc]）——原型因此把超时设为 30 分钟，并在超时后显式 `abort()`。
2. 自定义工具 handler 在 `_handleBroadcastEvent` 中同步启动，**早于**用户监听器收到 `external_tool.requested`（**Verified**，[session.ts L1764-L1791][s-broadcast]；**Verified (Probe 1.0.95)** 事件顺序中 handler 先于 `external_tool.requested` 出现）。
3. handler 的返回值归一化：`null/undefined` → `""`，字符串原样，`ToolResultObject` 校验可 JSON 序列化，其他值 `JSON.stringify`（**Verified**，[session.ts L1993-L2018][s-normalize]）。
4. `external_tool.completed` 会中止 handler 的 `invocation.signal`（**Verified**，[session.ts L1792-L1800][s-broadcast]；[types.ts L839-L840][t-signal]），原型所有网络/浏览器工具都把它与超时合并（`AbortSignal.any`）。
5. 子代理的事件与主代理共用一个事件流，以信封上的 `agentId` 区分；主聊天渲染应忽略 `agentId` 非空的 assistant 事件（**Documented**，[streaming-events.md L263][d-render-parent]）。

**Probe 1.0.95 实测的一次自定义工具回合（已过滤为 v2 公共事件类型）**

以下序列来自研究探针 probe3（整理版脚本与输出见 [examples/runtime-probe](examples/runtime-probe/)）的 “ADD 2 and 3 please” 回合（runtime 1.0.95，protocol 3），只保留在 v2 `SessionEvent` 联合类型中存在的类型（见 [appendix-session-events.md](appendix-session-events.md)）。1.0.95 额外发出的 `model.turn_started`、`model.call_start`、`model.log`、`model.model_call_started`、`model.model_call_success`、`model.message`、`model.call_final_result`、`model.tool_execution`、`model.turn_ended`、`model.response`、`model.messages_snapshot` 属于 **1.0.95 内部/旧版事件，v2 公共类型中不存在**，已删除；不要订阅它们。

```text
user.message → system.message → session.usage_info → assistant.turn_start
→ assistant.streaming_delta → assistant.tool_call_delta(add) → assistant.usage → model.call_finished
→ assistant.message(toolRequests) → tool.execution_start(add)
→ permission.requested → permission.completed → [SDK handler 执行] → external_tool.requested(add)
→ external_tool.completed → tool.execution_complete → assistant.turn_end
→ assistant.turn_start → session.usage_info → assistant.streaming_delta → assistant.message_start
→ assistant.message_delta × N → assistant.usage → model.call_finished → assistant.message
→ assistant.turn_end → assistant.idle → session.idle
```

Probe 4 中，`onPreToolUse` 对 `bash` 返回 deny 时，序列为 `tool.execution_start(bash) → hook.start → hook.end → tool.execution_complete(success=false, error.code="denied")`，模型看到 “Denied by preToolUse hook: …”（**Verified (Probe 1.0.95)**）。原型的 `EventRenderer` 正是用 `error.code === "denied"` 把这类结果渲染成 `⊘ denied`。

**原型消费的事件**（全部存在于 v2 联合类型）

| 事件 | 用途 | 持久化 |
|---|---|---|
| `assistant.message_delta` / `assistant.reasoning_delta` | 流式输出 / 推理流 | ephemeral |
| `assistant.message` / `assistant.reasoning` | 非流式兜底；推理隐藏提示 | 持久 |
| `assistant.intent` | 显示当前意图 | ephemeral |
| `assistant.usage` | 用量汇总（tokens、`cost` 计费倍率、耗时） | ephemeral |
| `assistant.server_tool_progress` | 托管 web search 进度（若 provider 原生搜索被使用） | ephemeral |
| `tool.execution_start` / `_progress` / `_complete`、`tool.shell_output` | 工具行、进度、结果、Shell 输出 | 持久 / ephemeral |
| `subagent.started` / `completed` / `failed`、`skill.invoked` | 子代理与技能进度行 | 持久 |
| `session.model_change`、`session.compaction_start/complete` | 模型切换、上下文压缩提示 | 持久 |
| `session.mcp_servers_loaded`、`session.mcp_server_status_changed` | MCP 启动状态 | ephemeral |
| `session.usage_info` | 上下文窗口占比 | ephemeral |
| `session.warning` / `session.info` / `session.error`、`abort` | 告警、信息、错误、中止 | 持久 |
| `session.start`（经 `events.onEvent`） | 日志中记录会话起点 | 持久 |

`tool.execution_complete` 的数据里**没有** `toolName`（只有 `toolCallId`，**Verified**，[session-events.ts L11021][se-toolcomplete]），所以渲染器与用量统计都用 `toolCallId → toolName` 的映射（来自 `tool.execution_start`）。

---
## 14.4 项目结构

```text
examples/agent-prototype/
├── package.json                 # type: module + scripts；依赖（@microsoft/copilot-sdk 2.0.3-preview.5、zod、playwright 等）统一在仓库根目录 package.json
├── tsconfig.json                # NodeNext + verbatimModuleSyntax + strict；include src/ 与 test/
├── .env.example                 # 只列变量名（GitHub token / BYOK / 搜索 / MCP 密钥 / SDK 开关）
├── .gitignore                   # .env、agent.config.json、.agent/
├── agent.config.example.json    # 模型、mode、连接方式、provider、权限、白名单、MCP、日志
├── README.md                    # 安装与运行（中文）
├── src/
│   ├── index.ts        (430 行)  入口：参数、组装、REPL、回合、引导/排队、Ctrl+C、优雅退出
│   ├── config.ts       (395 行)  zod 配置模式 + 加载/覆盖/校验
│   ├── client.ts       (145 行)  CopilotClient 工厂 + BYOK 会话选项
│   ├── session.ts      (283 行)  SessionManager（创建/恢复/切换/列表/重连）+ StateStore
│   ├── ui.ts           (388 行)  TerminalUI（输入路由、ANSI 颜色）+ EventRenderer（流式渲染）
│   ├── commands.ts     (256 行)  /help /model /models /tools /abort /usage /sessions /resume /new /reasoning /permissions /quit
│   ├── permissions.ts  (365 行)  PermissionController（决策管线）
│   ├── hooks.ts        (171 行)  preToolUse 护栏、审计、失败指导、会话结束
│   ├── mcp.ts           (91 行)  MCP server 配置 + ToolSet 过滤器
│   ├── logger.ts       (307 行)  JsonlWriter / AppLogger / UsageTracker / SessionRecorder
│   └── tools/
│       ├── index.ts         (45 行)  组装 tools.definitions
│       ├── results.ts       (51 行)  ok()/fail()、AbortSignal 合并、不可信 JSON 收窄
│       ├── url-policy.ts   (117 行)  白名单 + 协议 + SSRF（IPv4/IPv6 私网判断）
│       ├── calculator.ts   (213 行)  递归下降求值器（无 eval）
│       ├── http.ts         (115 行)  http_get：白名单、手动重定向逐跳复核、超时、大小上限
│       ├── web-search.ts   (178 行)  search_web：Tavily / Brave / SearXNG / 不可用兜底
│       └── browser.ts      (260 行)  browser_open/read/click/screenshot（Playwright 懒加载）
└── test/
    └── logic.test.ts   (178 行)  node:test，8 组纯逻辑用例（npm test）
```

运行时产物都在工作目录的 `.agent/` 下：`state.json`（本地会话索引）、`logs/agent.jsonl`（应用日志）、`logs/<sessionId>.jsonl`（会话事件与审计）、`screenshots/<sessionId>/`。runtime 自己的会话数据仍在 `runtime.baseDirectory`（默认 `~/.copilot/session-state/<id>/`，**Documented**，[session-persistence.md L527-L553][d-persist-what]）。

---

## 14.5 关键代码讲解

### 14.5.1 配置：zod 校验、`prefault` 与“密钥只存变量名”

**What**：[`src/config.ts`](examples/agent-prototype/src/config.ts) 把默认值 → `agent.config.json` → 环境变量 → CLI 参数按优先级合并，再用 zod 做形状校验和跨字段校验。

**Why**：Agent 的配置错误（例如 BYOK 没写模型、`empty` 模式没给持久化目录、TCP 附着模式还想设 `baseDirectory`）在 SDK 里要么构造时抛错、要么会话创建时才失败；提前在配置层给出可读的错误，比等到 runtime 报错友好得多。

**How**（节选，[config.ts L244-L267](examples/agent-prototype/src/config.ts#L244-L267)）：

```ts
.superRefine((cfg, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    if (cfg.provider.kind === "byok") {
        if (!cfg.provider.byok) issue(["provider", "byok"], 'provider.kind "byok" requires provider.byok');
        if (!cfg.model || cfg.model === "auto") issue(["model"], "BYOK sessions need an explicit model id (the runtime cannot pick one)");
    }
    if (cfg.runtime.connection === "tcp") {
        if (!cfg.runtime.tcp) issue(["runtime", "tcp"], 'runtime.connection "tcp" requires runtime.tcp');
        if (cfg.runtime.baseDirectory || cfg.runtime.logLevel || cfg.runtime.sessionIdleTimeoutSeconds) {
            issue(["runtime"], "baseDirectory/logLevel/sessionIdleTimeoutSeconds cannot be set for an attached TCP runtime");
        }
    }
    if (cfg.mode === "empty") { /* 要求 runtime.baseDirectory 与 tools.available */ }
});
```

每条约束都对应 SDK 的真实行为：BYOK 必须显式指定模型（**Documented**，[README L1984-L2073][r-providers]、[byok.md L630][d-byok-model]）；附着到已有 runtime 时传入 runtime 启动选项会在构造函数里抛 “Cannot configure runtime startup options for an attached runtime”（**Verified**，[client.ts L1220-L1241][client-tcp]）；`empty` 模式没有 `baseDirectory`/`sessionFs` 会抛错、且每个会话必须给 `availableTools`（**Verified**，[client.ts L1366-L1384][client-empty]、[L2229-L2237][client-empty-tools]）。

**Internals / 注意点**

- 嵌套分组用 zod v4 的 `.prefault({})` 而不是 `.default({})`：v4 的 `.default()` 直接短路返回默认值、不再解析，内层字段的默认值就不会生效；`prefault` 是“先补输入再解析”。这一点由测试 `config: defaults through prefault()` 覆盖。
- 配置文件里只出现**变量名**：`provider.byok.apiKeyEnv`、`provider.github.tokenEnv`、MCP 的 `${env:NAME}` 占位符。`.env` 用 Node 内置的 `process.loadEnvFile()` 读取（Node ≥ 20.12，与 SDK 的 `engines` 下限 20.19 相容），不引入 dotenv 依赖。
- 相对路径统一按启动时的 `cwd` 解析成绝对路径（日志、状态文件、截图、`baseDirectory`、`workingDirectory`）。

### 14.5.2 Client 工厂：mode、连接方式与认证

**What**（[client.ts L28-L95](examples/agent-prototype/src/client.ts#L28-L95)）：

```ts
export function createCopilotClient(config: AgentConfig, env = process.env): CopilotClient {
    const runtime = buildRuntimeConnection(config, env);            // forDefault / forInProcess / forSpawnedStdio / forTcp
    const options: CopilotClientOptions = {
        mode: config.mode,                                          // "coding-agent"（默认）或 "empty"
        runtime,
        clientInfo: { applicationName: APP_NAME, applicationVersion: APP_VERSION },
    };
    if (runtime.kind !== "tcp") {                                   // 附着的 runtime 拥有自己的启动配置
        options.github = githubClientOptions(config, env);
        if (config.runtime.logLevel) options.observability = { logLevel: config.runtime.logLevel };
    }
    const byok = config.provider.kind === "byok" ? config.provider.byok : undefined;
    if (byok) {
        const models = byokModelList(config, byok);
        options.models = { onListModels: () => models };            // /models 在 BYOK 下不再询问 runtime
    }
    return new CopilotClient(options);
}
```

**连接方式**

| `runtime.connection` | 工厂 | 说明 | 证据 |
|---|---|---|---|
| `default` | `RuntimeConnection.forDefault(owned)` | 读取 `COPILOT_SDK_DEFAULT_CONNECTION`（`inprocess`/`stdio`），未设置时进程内 | **Verified** [types.ts L409-L428][t-fordefault] |
| `inprocess` | `forInProcess({ baseDirectory, sessionIdleTimeoutSeconds })` | koffi 加载 `runtime.node`，同进程；不接受 `env`/`workingDirectory` | **Verified** [types.ts L393-L408][t-forinprocess]、[client.ts L1248-L1264][client-inproc-guards] |
| `stdio` | `forSpawnedStdio({ path })` | 子进程隔离；`path` 省略时用平台包内的 runtime 或 `COPILOT_CLI_PATH` | **Verified** [types.ts L354-L364][t-forstdio]；**Documented** [README L316][r-runtime-path] |
| `tcp` | `forTcp(host, port, { connectionToken })` | 附着到已运行的 `copilot-runtime --server`，不能设置 `github.*`、`logLevel`、`baseDirectory` | **Verified** [client.ts L1220-L1241][client-tcp] |

**认证**

- **GitHub 身份**：默认 `github: { useLoggedInUser: true }`，runtime 依次尝试显式 token、`COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN`、`copilot login` 存储的凭据、`gh` CLI（**Documented**，[authenticate.md L588-L596][d-auth-priority]）。配置 `provider.github.tokenEnv` 时改为显式 `github.token`（此时 `useLoggedInUser` 默认变为 false，**Verified**，[client.ts L1352-L1353][client-uselogged]）。启动后用 `client.getAuthStatus()` 打印登录信息（**Verified**，[client.ts L3936-L3940][client-status]）。
- **BYOK**：客户端设 `useLoggedInUser: false`，避免悄悄回落到环境里的 GitHub 凭据；会话级选项见 [client.ts L113-L145](examples/agent-prototype/src/client.ts#L113-L145)：命名 provider + `defaultProvider` + `github.capi.enabled: false` + 显式 `model`，这正是 README 中 Ollama/OpenAI/Azure 示例的形状（**Documented**，[README L1984-L2073][r-providers]）。旧的 `inference.provider` 会被 SDK 直接拒绝（**Verified**，[client.ts L2317-L2327][client-validate]）。
- `byok.vision: true` 时加 `inference.capabilities: { supports: { vision: true } }`：Probe 显示，模型视觉能力未知时 runtime **不会**把工具返回的图片转发给模型（**Verified (Probe 1.0.95)**，见 [09-multimodal.md](09-multimodal.md)），这直接影响 `browser_screenshot`。
- BYOK 下 `/models` 通过 `models.onListModels` 返回配置中的模型，SDK 在有该回调时**完全不调用** `models.list` RPC（**Verified**，[client.ts L4049-L4052][client-onlistmodels]）；模型对象形状取自 [byok.md L450-L475][d-byok-models]（**Documented**；`Model` 是生成类型，公开镜像中无法逐字段核对）。

### 14.5.3 会话：创建、恢复、持久化与重连

**What**（[session.ts L153-L187](examples/agent-prototype/src/session.ts#L153-L187)）：

```ts
async createNew(): Promise<CopilotSession> {
    await this.closeCurrent();                            // 先 disconnect 旧会话（数据留在磁盘）
    const sessionId = randomUUID();                       // 应用生成 id → 记录器先于 RPC 就绪
    const recorder = this.newRecorder(sessionId);
    const options: CreateSessionOptions = {
        ...this.wiring.buildOptions(recorder),            // 与 resume 共用的同一份选项
        sessionId,
        ...(this.config.trustWorkingDirectory ? { filesystem: { trustWorkingDirectory: this.config.trustWorkingDirectory } } : {}),
    };
    const session = await this.client.createSession(options);
    this.adopt(session, recorder);                        // 挂 UI 渲染器、跟踪 session.model_change
    await this.remember(sessionId, { created: true });    // .agent/state.json
    return session;
}
```

`buildOptions` 在 [index.ts L192-L204](examples/agent-prototype/src/index.ts#L192-L204)，是整个原型的“接线板”：

```ts
const buildOptions = (recorder: SessionRecorder): SessionOptionsBase => ({
    clientName: APP_NAME,
    ...providerOptions,                                   // model / inference / github.capi
    workingDirectory: config.workingDirectory,
    systemMessage: { mode: "append", content: config.systemPrompt ?? DEFAULT_SYSTEM_PROMPT },
    events: { streaming: true, onEvent: recorder.record }, // RPC 之前注册，能收到 session.start
    tools: { definitions: tools.definitions, ...toolFilters },
    permissions: { onRequest: permissions.handler },
    hooks: { handlers: hooks },
    mcp: mcp.options,
    interaction: { onUserInputRequest },                  // 提供后模型才有 ask_user 工具
    ...(config.memory ? { state: { memory: { enabled: config.memory.enabled } } } : {}),
});
```

**Internals**

- `events.onEvent` 在 `session.create`/`session.resume` RPC **之前**注册（**Verified**，[client.ts L2646-L2648][client-onevent]、[L3170-L3172][client-resume-reg]；[types.ts L4597-L4607][t-events]），所以 JSONL 日志能记录 `session.start` 这类早期事件；UI 渲染器则在创建后用 `session.on(handler)` 挂上。
- runtime 在会话**处理了第一条消息之后**才落盘（**Documented**，[session-persistence.md L7][d-persist-first]）。因此 `state.json` 给每个会话一个 `used` 标记，只在完成（或中止）过一个回合后置真，启动时只自动恢复 `used` 的会话；恢复失败则降级为新会话并提示。
- `resumeSession` 必须重新提供工具、handler、hooks、BYOK Key、MCP 与 `events.streaming`：Key 不落盘，工具状态不落盘，“本会话允许”只有在由会话所属连接以 `human_response` 标注时才会在恢复后保留（**Documented**，[session-persistence.md L494-L553][d-persist-byok]）。原型的权限 handler 对人工回答统一使用 `createAttributedPermissionResult`（见 [14.5.6](#1456-权限一条可审计的决策管线)）。
- `/sessions` 默认只显示本应用的会话：`coding-agent` 模式默认 `baseDirectory` 是 `~/.copilot`，`client.listSessions()` 会把 Copilot CLI 的会话也列出来（**Inferred**，由共享 `COPILOT_HOME` 推出）。过滤条件是“在本地状态文件中”或 `clientName === "copilot-agent-prototype"`；`SessionMetadata.clientName` 与 `createSession({ clientName })` 是否为同一个值属于 **Inferred**（README 只说是“创建该会话的客户端”，[README L508-L533][r-listsessions]）。
- **README 与源码不一致**：README 写 `SessionContext.cwd`（[README L525][r-sessioncontext-cwd]），而 `types.ts` 中是 `workingDirectory`，`listSessions()` 在 [client.ts L4371-L4398][client-meta-map]（L4390：`workingDirectory: context.cwd`） 把线上的 `cwd` 映射成了 `workingDirectory`（**Verified**）。代码应以类型为准。
- **重连**：runtime 崩溃或传输关闭后，SDK 把所有会话标记为断开，挂起的 `sendAndWait` 以 “Session disconnected while waiting for a response” 拒绝（**Verified**，[session.ts L1546-L1558][s-markdisconnected]）；`client.start()` 遇到已关闭的连接会先退役再启动新的 runtime（**Verified**，[client.ts L1582-L1600][client-start-retire]）。`SessionManager.reconnect()` = `client.start()` + `resumeSession(当前 id)`。原型只把“无 `errorType` 且消息匹配传输断开”的错误当成断连，模型/提供方错误（带 `session.error` 的 `data.errorType`）不会触发重连。

### 14.5.4 终端 UI：一个 readline，三路输入；只渲染主代理

**输入路由**（[ui.ts L93-L109](examples/agent-prototype/src/ui.ts#L93-L109)）：

```ts
private dispatch(line: string): void {
    const question = this.questions.shift();          // 1. 权限提问、ask_user —— FIFO
    if (question) { question.resolve(line); this.showNextQuestion(); return; }
    if (this.lineWaiter) { /* 2. REPL 正在等下一条输入 */ }
    if (this.busyHandler && this.interactive) this.busyHandler(line);  // 3. 回合进行中：引导/排队/命令
    else this.buffered.push(line);                    // 管道输入：留给下一次 readLine()
}
```

为什么需要排队：SDK 收到 `permission.requested` 后以 fire-and-forget 方式执行 handler（`void this._executePermissionAndRespond(...)`，**Verified**，[session.ts L1801-L1821][s-broadcast-perm]），并行工具调用会同时产生多个权限请求；如果各自 `rl.question()`，输入会串线。

**渲染**（[ui.ts L230-L388](examples/agent-prototype/src/ui.ts#L230-L388)）：

- 只流式输出 `agentId` 为空的 `assistant.message_delta`；子代理只显示 `◆ sub-agent ... started/finished` 与缩进的工具行（**Documented**，[streaming-events.md L263][d-render-parent]）。
- 记录每个 `messageId` 是否收到过 delta；`assistant.message` 到来时若没有流式内容（例如流式被关闭或 provider 不支持），整段输出——README 说明最终的 `assistant.message` 无论是否开启流式都会发送（**Documented**，[README L1141-L1199][r-streaming]）。
- 推理默认隐藏，首次出现 `assistant.reasoning` 时提示 `/reasoning on`。
- 颜色只用 ANSI 转义序列，遵循 `NO_COLOR` 与 TTY 检测；没有任何 UI 依赖。

### 14.5.5 回合执行：等待、引导、排队、中止

[index.ts L240-L281](examples/agent-prototype/src/index.ts#L240-L281) 的 `runTurn()` 把 `sendAndWait` 的四种结局分开处理：

| 结局 | 来源 | 原型的处理 |
|---|---|---|
| 正常完成 | `session.idle`（与本次 messageId 关联） | 打印用量摘要，标记会话 `used` |
| 中止 | `session.idle { aborted: true }` → “The requested run was aborted before completion.” | 提示 `(run aborted)` |
| 超时 | “Timeout after Nms waiting for response completion” | **显式 `session.abort()`**（超时不会中止 runtime 工作） |
| 会话错误 | `session.error` → Error 带 `data`（`errorType`、`statusCode`…） | 渲染器已打印错误；不重连 |
| 传输断开 | “Session disconnected while waiting…” 等 | `reconnect()` 后提示重发 |

（**Verified**：[session.ts L1206-L1267][s-saw-outcome]、[L1293-L1303][s-saw-timeout]、[L1546-L1558][s-markdisconnected]。）

回合进行中，用户输入的文本走 `send({ prompt, mode: "immediate" })`（引导当前回合），以 `+` 开头的走 `mode: "enqueue"`（本回合之后处理）（**Verified**，[types.ts L3405-L3410][t-msgmode]；**Documented**，[steering-and-queueing.md L5-L35][d-steer]）。`sendAndWait` 会等到 `session.idle`，排队的消息会推迟 idle、但不会替换本次请求的结果（**Documented**，`sendAndWait` 的方法注释，[session.ts L1076-L1104][s-saw-doc]）。

Ctrl+C：TTY 下由 readline 的 `SIGINT` 事件接收（readline 有监听器时不会再触发进程级 SIGINT）；回合进行中第一次按下 → `session.abort()` 并取消挂起的提问，2 秒内再按或空闲时按 → 优雅退出。非 TTY 的 `SIGINT`、`SIGTERM` 走同一套逻辑。

### 14.5.6 权限：一条可审计的决策管线

[permissions.ts L141-L187](examples/agent-prototype/src/permissions.ts#L141-L187)：

```ts
readonly handler: PermissionHandler = async (request, invocation) => {
    try {
        return await this.decide(request, invocation);
    } catch (error) {
        // SDK 对抛错的 handler 会回答 user-not-available；这里显式 fail closed 并写审计
        return this.toResult({ kind: "reject", feedback: "The permission check failed internally; the action was not approved." });
    }
};

private async decide(request, invocation) {
    const denial = this.denyReason(request);                         // 1. 拒绝规则
    if (denial) return this.toResult({ kind: "reject", feedback: `Blocked by local policy: ${denial}. ...` });
    const human = requiresHuman(request, invocation);                 // 2. managed policy
    if (!human) {
        if (remembered) return this.toResult({ kind: "approve-once" });  // 3. 本会话已允许
        if (this.autoApproveReason(request)) return this.toResult({ kind: "approve-once" }); // 4. 自动批准策略
    }
    if (!this.prompter.interactive) return this.toResult({ kind: "user-not-available" });   // 6. 无人可问
    const decision = await this.askUser(described, { allowAlways: !human && ..., managed: human }); // 5. 问人
    return createAttributedPermissionResult(this.toResult(decision), HUMAN_DECISION);
}
```

**各步骤与 SDK 语义的对应**

| 步骤 | 原型行为 | SDK/runtime 依据 |
|---|---|---|
| 请求类型 | `switch (request.kind)` 覆盖 `shell/write/read/mcp/url/custom-tool/memory/hook`，其余（`extension-*`、`workflow`）一律询问、不记忆 | **Verified** `PermissionRequest` 是 12 种 kind 的联合（[session-events.ts L1515-L1527][se-permreq]），README 要求 handler 保留默认分支（[README L2171-L2213][r-perm-custom]） |
| 拒绝规则 | shell 用 `fullCommandText`，write/read 用 `resolvedPath ?? fileName/path`，url 用 `url`，mcp 用 `server/tool` 匹配正则 | **Verified** 各变体字段（[session-events.ts L13210-L13972][se-permvariants]） |
| managed policy | 优先采用 `invocation.promptRequest.managedApprovalRequired`（仅 `commands/read/write/url/workflow` 这几种派生提示），否则用原始标记；为真时**不自动批准、不提供“always”** | **Documented** [README L2136][r-perm-derived]；**Verified** [types.ts L1610-L1639][t-perminv]；`approveAll` 遇到该标记返回 `no-result`（[types.ts L1652-L1663][t-approveall]） |
| 自动批准 | 工作区内读取、只读 MCP 工具、名单内的自定义工具、名单内的 URL 主机；只读 shell 默认**不**自动批准（`commands[].readOnly` 是 runtime 的解析结果，开关在配置里） | **Verified** `PermissionRequestShell.commands[].readOnly`、`PermissionRequestMcp.readOnly` |
| 询问 | `y` → `approve-once`；`a` → `approve-for-session`（shell 带 `{ kind: "commands", commandIdentifiers }`，write/read/memory/custom-tool/mcp 带相应 `approval`，url 带 `domain: origin`）；`n [理由]` → `reject` + `feedback`；无效输入重问 3 次 | **Documented** 结果种类表（[README L2295-L2308][r-perm-kinds]）；**Verified** `UserToolSessionApproval` 形状（[session-events.ts L1658-L1671][se-approval]）；“always” 仅在 `canOfferSessionApproval` 为真时提供 |
| 署名 | 人工回答用 `createAttributedPermissionResult(..., { source: "human_response", responseCapability: "interactive", surface: "sdk", outcome: "prompted_user" })` | **Verified** [types.ts L1546-L1552][t-attributed]；**Documented** [README L2371-L2404][r-attributed]；只有会话所属连接的署名才被采信 |
| 无人可问 | `--non-interactive` 或非 TTY → `user-not-available` | **Documented** 结果种类表 |
| 沙箱越权 | `requestSandboxBypass` 为真时显示醒目警告，URL 请求不记忆 | **Verified** [session-events.ts L13251-L13258][se-sandboxbypass] |

**Limitations**：`PermissionRequestResult` 由 `generated/rpc.ts` 的 `PermissionDecisionRequest["result"]` 派生（[types.ts L1514][t-permresult]），公开镜像缺该文件，类型检查环境里它退化为宽松类型。原型因此在 [permissions.ts L30-L34](examples/agent-prototype/src/permissions.ts#L30-L34) 自定义了与 README 文档一致的 `Decision` 联合，再在边界处转换——若发布包的真实类型与文档不同，使用者编译时会得到明确的类型错误，而不是运行时错配。

### 14.5.7 Hooks：不可绕过的护栏 + 审计

[hooks.ts L86-L141](examples/agent-prototype/src/hooks.ts#L86-L141)：

```ts
onPreToolUse: (input): PreToolUseHookOutput | undefined => {
    try {
        const reason = evaluate(input);          // denyTools(glob) · bash/powershell 的 command · create/edit/apply_patch 的路径
        audit("hook.preToolUse", { toolName: input.toolName, args: summarize(input.toolArgs, maxChars), decision: reason ? "deny" : "default", reason });
        if (!reason) return undefined;           // 无意见：保持正常权限流程（绝不返回 "allow"）
        return { permissionDecision: "deny", permissionDecisionReason: reason };
    } catch (error) {
        return { permissionDecision: "deny", permissionDecisionReason: "pre-tool policy check failed" }; // fail closed
    }
},
```

- **为什么不返回 `"allow"`**：Probe 中 hook 返回 `{ permissionDecision: "allow" }` 时权限 handler 一次都没被调用（**Verified (Probe 1.0.95)**）；文档也说明 `null/undefined` 表示“按原样执行”（**Documented**，[pre-tool-use.md L184-L200][d-pretool-output]）。原型只用 hook 做“拒绝 + 审计”，批准交给权限管线。
- **为什么 fail closed**：SDK 在 `_handleHooksInvoke` 中 catch 掉 hook 的异常并返回 `undefined`（**Verified**，[session.ts L3274-L3280][s-hook-catch]），对一个拒绝型 hook 来说这等于放行。单元测试用一个 getter 抛错的参数验证了这一点。
- **为什么 shell 规则要在 hook 里再查一遍**：用户对 `rm` 选了 “always” 之后，runtime 可能不再发权限请求；`onPreToolUse` 对每次调用都运行（**Inferred**，由 hooks 的定义与 Probe 中 hook 对 MCP/自定义/内置工具都触发推出），所以危险命令规则必须放在这里才不可绕过。
- `apply_patch`（某些模型代替 `create/edit` 使用）的路径藏在补丁文本里，原型用 `*** (Add|Update|Delete) File:` 行提取（**Inferred**，参数形状取决于模型与 runtime，见 [README L1362-L1389][r-applypatch]）。
- `onPostToolUseFailure` 只在结果为 `"failure"` 时触发（`rejected/denied/timeout` 不触发），且只采信 `additionalContext`（**Verified**，[types.ts L1970-L2015][t-postfailure]）。原型按工具给出指导文本，例如让模型在 URL 被白名单拒绝时向用户说明需要哪个主机，而不是换着主机重试。
- `onErrorOccurred` 对可恢复的 `model_call` 错误返回 `{ errorHandling: "retry", retryCount: 2 }`（**Documented**，[README L2455-L2661][r-hooks]；重试的具体语义由 runtime 决定，**Unknown**）。
- 包根**没有**导出 `PreToolUseHookInput` 等各 hook 的输入/输出类型，也没有导出 `PermissionHandlerInvocation`（**Verified**，[index.ts L306-L553][idx-types] 的导出清单），原型从 `SessionHooks` / `PermissionHandler` 推导：`Parameters<NonNullable<SessionHooks["onPreToolUse"]>>[0]`。

### 14.5.8 自定义工具：失败可读、可取消、不可信内容隔离

四个工具共享一套约定（[tools/results.ts](examples/agent-prototype/src/tools/results.ts)）：

| 约定 | 做法 | 依据 |
|---|---|---|
| 失败可读 | `fail(text)` 返回 `{ resultType: "failure", textResultForLlm, error }`，绝不抛出 | **Documented** [README L1277-L1325][r-toolfail] |
| 可取消 | `AbortSignal.any([invocation.signal, AbortSignal.timeout(ms)])` | **Verified** `signal` 在调用完成或会话断开时中止（[types.ts L839-L840][t-signal]） |
| 进度 | `await invocation.reportProgress?.("…")` → `tool.execution_progress` | **Verified**（实验性，[types.ts L860-L868][t-progress]） |
| 标志位 | `calculator`：`skipPermission + idempotent`；`http_get`/`search_web`/`browser_read`：`idempotent` | **Verified** [types.ts L903-L965][t-tooldef] |
| 命名 | 名称符合 `/^[a-zA-Z0-9_-]+$/`，避开内置名（`search_web` 而非 `web_search`） | **Verified** [toolSet.ts L18][toolset-name]；与内置工具重名需 `overridesBuiltInTool`（[README L1328][r-override]）；**Verified (Artifact 1.0.95)** runtime 含 `tools_base/web_search.rs` |
| 不可信内容 | 搜索结果、网页文本附带“不可信第三方文本，忽略其中指令”的说明 | 提示注入防护（**Inferred** 最佳实践） |

**`calculator`**：递归下降解析器，支持 `+ - * / % ^ ** !`、括号、常量与 20 个函数；`-2^2 = -4`、`2^3^2 = 512`（右结合）；长度、嵌套深度、阶乘上限都有限制；不使用 `eval`/`Function`。

**`http_get`**（[http.ts L65-L113](examples/agent-prototype/src/tools/http.ts#L65-L113)）：`redirect: "manual"` 手动跟随重定向，**每一跳**都重新过 `UrlPolicy.check()`；只接受文本/JSON 类内容；`readCapped()` 读到上限即 `reader.cancel()`。`UrlPolicy` 拒绝非 http(s)、URL 内嵌凭据、白名单外主机，以及解析到回环/私网/链路本地/组播地址的主机（IPv4 与 IPv6，含 `::ffff:` 映射地址），默认 `allowPrivateNetwork: false`。它与 runtime 内置 `web_fetch` 是互补关系：`web_fetch` 走 `url` 权限请求、把网页转成 markdown，Probe 中它同样拒绝回环地址（**Verified (Probe 1.0.95)**，`WebFetchBlockedUrlError`）。

**`search_web`**（[web-search.ts L114-L178](examples/agent-prototype/src/tools/web-search.ts#L114-L178)）：按配置或可用凭据选择后端——Tavily（`POST https://api.tavily.com/search`，`Authorization: Bearer`，响应 `results[].{title,url,content}`）、Brave（`GET https://api.search.brave.com/res/v1/web/search`，`X-Subscription-Token`，响应 `web.results[].{title,url,description}`，`count` 最大 20）、SearXNG（`GET <base>/search?format=json`，实例需在 `settings.yml` 的 `search.formats` 中启用 json，否则 403）。三者的请求形状来自各自官方文档：[Tavily][tavily-docs]、[Brave][brave-docs]、[SearXNG][searxng-docs]。没有可用后端时工具**仍然注册**，描述里写明“UNAVAILABLE”，调用时返回失败文本并要求模型不要再调用、直接告诉用户实时搜索不可用。GitHub 身份下 runtime 还可能提供托管/原生 web search（`assistant.server_tool_progress` 事件，**Verified** 事件存在；可用性取决于模型与策略，见 [07-web-search.md](07-web-search.md)），原型的渲染器会显示它的进度。

**`browser_*`**（[browser.ts L34-L129](examples/agent-prototype/src/tools/browser.ts#L34-L129)）：

- `import("playwright")` 懒加载、失败只记一次并返回“未安装，请执行 `npx playwright install chromium`”的失败结果；`playwright` 由仓库根目录统一安装，类型用 `import type`，包或浏览器缺失时都走这条降级路径，不影响其他功能。
- 以 `invocation.sessionId` 为键，每个 Copilot 会话一个 `BrowserContext`（`acceptDownloads: false`）；会话切换与退出时关闭。
- `context.route("**/*")` 中对 `request.isNavigationRequest()` 再做一次 `UrlPolicy.check()`，因此重定向、点击链接、新标签页都受策略约束；被拒绝的导航 `route.abort("blockedbyclient")`。
- `browser_screenshot` 把 PNG 存到 `.agent/screenshots/<sessionId>/`，并以 `binaryResultsForLlm: [{ type: "image", mimeType: "image/png", data }]` 返回（>4 MB 时只返回路径）。图片能否到达模型取决于视觉能力声明（见 14.5.2）。
- runtime 也内置了可选的 `browser-use` 插件（默认不贡献任何能力，需 `client.rpc.plugins.enable({ names: ["browser-use"] })` 或设置启用，**Documented**，[plugin-directories.md L379][d-plugins-379]）。原型选择自带 Playwright，是为了让行为、白名单与会话隔离完全由应用掌控，并且不依赖该插件在 SDK 场景下的可用性（见 [08-browser-computer-use.md](08-browser-computer-use.md)）。

### 14.5.9 MCP：配置透传、密钥注入、命名与过滤

[mcp.ts L38-L91](examples/agent-prototype/src/mcp.ts#L38-L91) 把配置中的每个 server（去掉本地的 `enabled` 开关、展开 `${env:NAME}`）原样交给 `mcp.servers`，类型就是 SDK 的 `MCPStdioServerConfig | MCPHTTPServerConfig`（**Verified**，[types.ts L2329-L2389][t-mcp]）：`tools` 省略或 `["*"]` 为全部、`[]` 为全不、可选 `timeout`（毫秒）与 `deferTools`。

- **命名**：runtime 中 MCP 工具名为 `<server-key>-<tool-name>`；过滤器写作 `mcp:<server-key>-<tool-name>` 或用 `new ToolSet().addMcp(...)`（**Documented**，[README L271-L275][r-mcp-naming]）。原型的 `/tools` 据此把工具分成 builtin / mcp / custom 三组。
- **执行位置**：MCP 调用由 runtime 发起，不经过本进程，因此没有 `external_tool.*` 事件；但 `permission.requested`（kind `mcp`，带 `readOnly`）与 hooks 依然生效（**Verified (Probe 1.0.95)**）。原型据此对只读 MCP 工具自动批准、对 `denyMcpPatterns` 拒绝。
- **过滤器**：`tools.available/excluded` 全部是带前缀的条目时构造 `ToolSet`（构造时校验名称），含裸名时直接传字符串数组；`excludedTools` 优先于 `availableTools`，**过滤不等于授权**（**Verified**，[types.ts L4008-L4064][t-tooloptions]）。
- 缺失的 `${env:NAME}` 只跳过该 server 并在启动时提示，不影响其他 server。

### 14.5.10 日志与用量

- `SessionRecorder.record` 作为 `events.onEvent` 传入，每个会话一个 `<sessionId>.jsonl`；默认跳过 `assistant.message_delta/reasoning_delta/streaming_delta/tool_call_delta` 这四类高频 ephemeral 事件（可用 `logging.includeDeltas` 打开）。
- 所有记录经过 `sanitize()`：键名匹配 `api key / token / secret / password / authorization / cookie / credential` 的值替换为 `[redacted]`，长字符串截断，`bigint`（SDK 用 lossless-json 解码超出安全整数范围的数）转成字符串，避免 `JSON.stringify` 抛错。
- 权限决策（`category: "permission"`）、hook 审计（`hook.preToolUse` 等）、会话生命周期（`session.created/resumed/disconnected`）作为 `kind: "app"` 记录与事件交错写入，便于事后还原“谁在什么时候批准了什么”。
- `UsageTracker` 从 `assistant.usage`（按模型累加 tokens、`cost`、`duration`）、`tool.execution_*`（按工具统计次数与失败）、`session.usage_info`（上下文占比）汇总；注意 `cost` 的含义是“计费倍率”，不是金额（**Verified**，`AssistantUsageData.cost` 注释 “Model multiplier cost for billing purposes”，[session-events.ts L9756-L9761][se-usage-cost]）。`/usage` 同时打印实验性的 `session.rpc.usage.getMetrics()` 原始结果（[rpc.js L6492][rpcjs]）。

### 14.5.11 优雅退出

[index.ts L313-L338](examples/agent-prototype/src/index.ts#L313-L338)：

```ts
const shutdown = (reason: string): Promise<void> => {
    shuttingDown ??= (async () => {
        ui.cancelQuestions();                                                     // 挂起的权限提问按“否”处理
        if (turnActive && session) await withTimeout(session.abort(), 3_000, "abort");
        await withTimeout(tools.browser?.closeAll() ?? Promise.resolve(), 5_000, "browser close");
        await sessions.closeCurrent(5_000);                                       // session.disconnect()：数据保留，触发 onSessionEnd
        try {
            const errors = await withTimeout(client.stop(), config.shutdownTimeoutMs, "client.stop()");
            for (const error of errors) ui.warn(`cleanup: ${error.message}`);
        } catch (error) {
            await withTimeout(client.forceStop(), 5_000, "client.forceStop()");    // stop 超时/失败时强制
        }
        await appLog.close();
        ui.close();
    })();
    return shuttingDown;
};
```

- `disconnect()` 发送 `session.detach`、保留磁盘数据（**Verified**，[session.ts L3346-L3370][s-disconnect]）；会话结束 hook 只有在 disconnect/dispose 时才运行，回合结束不会触发（**Documented**，[session-lifecycle.md L300-L306][d-sessionend]）。
- `client.stop()` 内部对所有会话的 detach 共用 10 秒截止时间（`RUNTIME_SHUTDOWN_TIMEOUT_MS = 10_000`），对自有 runtime 发送 `runtime.shutdown`，stdio 子进程关闭 stdin 后最多等 10 秒再终止，返回错误数组而不是抛出（**Verified**，[client.ts L152][client-rt-timeout]、[L1745-L1772][client-stop]；**Documented** [README L405-L420][r-stop]）。
- `forceStop()` 跳过优雅清理、断开本地会话、拒绝挂起的 `sendAndWait`（**Documented**，[README L412-L420][r-stop]；**Verified** [client.ts L2071-L2085][client-forcestop]）。
- 进程最后挂一个 `unref()` 的 2 秒定时器调用 `process.exit()`：进程内 runtime 的原生句柄若未及时释放也不会让 CLI 挂住；`unref` 保证正常情况下不延长退出。

---

## 14.6 安装、配置与运行

### 14.6.1 前置条件

| 项 | 要求 | 证据 |
|---|---|---|
| Node.js | `^20.19.0 \|\| >=22.12.0`，与 SDK 的 `engines` 一致；读取 `.env` 用的 `process.loadEnvFile()` 需要 ≥ 20.12，已被覆盖 | **Verified** [nodejs/package.json L51-L53][pkg-engines] |
| Copilot runtime | 不需要另装 Copilot CLI：SDK 默认在应用进程内托管 runtime。`npm install` 会按平台安装可选依赖 `@microsoft/copilot-sdk-<platform>`（单个包超过 150 MB，内含 `copilot-runtime` 与 `runtime.node`）；显式 `path` 或 `COPILOT_CLI_PATH` 可以替换内置 runtime | **Documented** [getting-started.md L27][d-gs-nocli]、[README L316][r-runtime-path]；**Verified**（npm 发布元数据中的 `optionalDependencies`） |
| 模型访问 | 二选一：有 Copilot 权益的 GitHub 身份；或 BYOK 端点（OpenAI / Azure OpenAI / Anthropic / Google / 兼容 OpenAI 的本地服务） | **Documented** [byok.md L255][d-byok-types] |
| 可选组件 | Playwright + Chromium（浏览器工具）；Tavily / Brave Key 或自建 SearXNG（搜索工具）；MCP server 的运行环境（如 `npx`） | — |

### 14.6.2 安装与自检

```bash
npm install                          # 在仓库根目录执行一次：所有示例共用根 package.json 中的一份依赖（主包 + 当前平台的 runtime 包 + playwright 等）
cd examples/agent-prototype
npm run typecheck                    # tsc --noEmit（NodeNext + verbatimModuleSyntax + strict）
npm test                             # node:test，8 组纯逻辑用例：不启动 runtime、不联网
npm run browsers                     # 可选：npx playwright install chromium
cp .env.example .env                 # 只填需要的变量；.env 已在 .gitignore 中
cp agent.config.example.json agent.config.json
```

配置按以下顺序合并，后者覆盖前者：内置默认值 → `agent.config.json`（或 `--config` / `COPILOT_AGENT_CONFIG` 指定的文件）→ 环境变量（`COPILOT_AGENT_MODEL/PROVIDER/CONNECTION`、`BYOK_*`、`SEARCH_PROVIDER`、`SEARXNG_URL`）→ 命令行参数（`--model`、`--byok`、`--connection`、`--cwd`、`--show-reasoning`）。`.env` 由 `process.loadEnvFile()` 读入，**不覆盖**已存在的环境变量。配置文件中只出现变量**名**（`apiKeyEnv`、`bearerTokenEnv`、`tokenEnv`、`connectionTokenEnv`、MCP 的 `${env:NAME}`），密钥值只存在于进程环境里，写日志前还会按键名脱敏（14.5.10）。

常用命令行：

```bash
npm start                                  # 交互模式；默认恢复上次“用过”的会话
npm start -- --new                         # 新会话
npm start -- --resume <session-id>         # 恢复指定会话
npm start -- -p "总结一下 README.md"         # 一次性模式：跑一个回合后退出（成功 0、失败 1、配置错误 2）
npm start -- --non-interactive -p "..."    # 不弹任何确认：需要人工确认的请求一律 user-not-available
npm start -- --connection stdio            # 子进程 runtime 代替进程内 FFI
```

SDK 也提供 `client.getLastSessionId()`（**Verified**，[client.ts L4201-L4205][client-lastid]），原型没有用它来决定“恢复哪个会话”：在 `coding-agent` 模式下它与 Copilot CLI 共享 `~/.copilot`，返回的可能是 CLI 的会话；本地 `state.json` 只记录本应用创建且处理过消息的会话。

### 14.6.3 变体 A：GitHub 身份

```bash
copilot login                    # 或：export COPILOT_GITHUB_TOKEN=<gho_/ghu_/github_pat_ 令牌>
npm start -- --new -m auto       # "auto" 由服务端选择模型
```

- **凭据来源与优先级**：显式传入的 token（v2 中是 `github.token`）→ `GITHUB_COPILOT_API_TOKEN` + `COPILOT_API_URL` → 环境变量 `COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN` → `copilot login` 存储的 OAuth 凭据 → `gh auth`（**Documented**，[authenticate.md L588-L596][d-auth-priority]）。支持 `gho_` / `ghu_` / `github_pat_`，**不支持** classic `ghp_`（**Documented**，[authenticate.md L294-L300][d-auth-tokens]）。
- **指定令牌变量**：配置 `provider.github.tokenEnv: "MY_TOKEN_VAR"` 后，原型传入 `github: { token }`；此时 SDK 把 `useLoggedInUser` 的默认值变为 `false`（**Verified**，[client.ts L1352-L1353][client-uselogged]）。
- **启动自检**：打印 `client.getStatus()` 的 runtime 版本与协议号、`client.getAuthStatus()` 的登录信息（**Verified**，[client.ts L3927-L3931][client-getstatus]、[L3936-L3940][client-status]）。未登录时只给出修复提示、不直接退出；随后的模型调用失败会以 `session.error` 呈现。
- **模型**：`model: "auto"` 是官方入门文档使用的模型 id（**Documented**，[getting-started.md L174][d-gs-auto]；`github.capi.autoTier` 可调整路由偏好，[README L429][r-autotier]）。`/models` 列出账号可用模型，`/model <id> [effort]` 切换。

### 14.6.4 变体 B：BYOK

```bash
export BYOK_BASE_URL=https://api.openai.com/v1
export BYOK_PROVIDER_TYPE=openai     # openai | azure | anthropic | google
export BYOK_MODEL=gpt-4.1
export BYOK_API_KEY=...              # 只放在环境变量里
npm start -- --byok --new
```

| 提供方 | `provider.byok` 要点 | 证据 |
|---|---|---|
| OpenAI / 兼容 OpenAI 的服务 | `type: "openai"`，`baseUrl` 含 `/v1`，`wireApi: "completions" \| "responses"` | **Documented** [byok.md L255-L261][d-byok-types] |
| Azure OpenAI | `type: "azure"`；`baseUrl` 只写主机（不要带 `/openai/v1`）；`azureApiVersion` → `azure: { apiVersion }` | **Documented** [README L1984-L2073][r-providers] |
| Anthropic | `type: "anthropic"`，`baseUrl: "https://api.anthropic.com"`；始终走 Messages API，`wireApi` 不生效 | **Documented** [byok.md L255-L261][d-byok-types] |
| Ollama 等本机服务 | `type: "openai"`，`baseUrl: "http://localhost:11434/v1"`；可以不设 Key（原型只对本机地址允许 Key 为空） | **Documented** [README L1984-L2073][r-providers] |

- BYOK 必须显式给出模型，原型在配置校验阶段就拒绝 `"auto"`；provider Key **不会**被 runtime 持久化，原型在每次 `resumeSession` 时重新传入完整的 `inference` 选项（**Documented**，[session-persistence.md L494-L553][d-persist-byok]）。
- 客户端设 `github.useLoggedInUser: false`。文档说明关闭登录用户回退会同时忽略 `COPILOT_GITHUB_TOKEN` 等环境变量（**Documented**，[authenticate.md L600-L602][d-auth-disable]），所以 BYOK 进程不会意外使用 GitHub 身份；会话级再设 `github.capi.enabled: false`。
- 依赖 Copilot 服务的能力在 BYOK 下不可用或受限：图像生成明确不支持 BYOK（**Verified**，[types.ts L1004-L1030][t-imagegen]）；托管 web search 取决于提供方与策略（见 [07-web-search.md](07-web-search.md)）——这也是原型自带 `search_web` 的原因之一。

### 14.6.5 变体 C：离线 mock 模型（无需任何凭据）

本手册的 [`examples/offline-mock-llm`](examples/offline-mock-llm/) 提供一个脚本化的 OpenAI 兼容服务（只绑定 `127.0.0.1:18080`），原型可以把它当作 BYOK 提供方：

```bash
# 终端 1
cd examples/offline-mock-llm && npm run mock    # 依赖已在仓库根目录 npm install 过

# 终端 2（建议在 agent.config.json 中设 runtime.baseDirectory: ".agent/copilot-home"，不污染 ~/.copilot）
cd examples/agent-prototype
BYOK_BASE_URL=http://127.0.0.1:18080/v1 BYOK_MODEL=mock-model npm start -- --byok --new
```

| 输入 | mock 的脚本行为 | 原型中应看到 |
|---|---|---|
| `hello` | 返回文本 `pong` | 流式输出 `pong` 和一行用量摘要 |
| `BASH please` | 请求的工具表中有 `bash` 时，调用 `bash {"command":"echo hello-from-bash"}` | `⚙ bash echo hello-from-bash` → 提问框 `┌ permission: shell command` → `y` → `✓ bash` → 模型回复 `Tool said: …` |
| 同上，但回答 `n 不允许` | 收到被拒绝的工具结果后回复 `Tool said: …` | `⊘ denied bash …`；会话 JSONL 中有一条 `category: "permission"` 的拒绝记录 |
| `ADD 2 3` | 只有存在名为 `add` 的工具时才调用；原型没有 `add` → 返回 `pong` | 说明 mock 按请求中的工具清单做决策 |

证据：mock 的决策规则是 **Verified**（读源码 [`offline-mock-llm/src/mock-llm.ts`](examples/offline-mock-llm/src/mock-llm.ts)，其 mock 端输出已由该示例作者实测）；“原型 + mock”的组合是 **Inferred**，本研究没有执行（原因见本章开头：需要 v2 SDK 的 protocol-4 runtime）。

### 14.6.6 连接方式与 `empty` 模式

| 场景 | 配置 | 说明 | 证据 |
|---|---|---|---|
| 默认 | `runtime.connection: "default"` | 进程内 FFI；设置 `COPILOT_SDK_DEFAULT_CONNECTION=stdio` 时改为子进程 | **Verified** [types.ts L409-L428][t-fordefault] |
| 子进程隔离 | `--connection stdio`，可选 `runtime.cliPath`（原型自己的配置项，映射到 `forSpawnedStdio({ path })`，不是 v1 的同名客户端选项）或 `COPILOT_CLI_PATH` | runtime 崩溃不会拖垮宿主进程；也是验证“断线重连”最简单的方式 | **Verified** [types.ts L354-L364][t-forstdio]；**Documented** [README L316][r-runtime-path] |
| 附着到 runtime server | `runtime.connection: "tcp"` + `runtime.tcp: { host, port, connectionTokenEnv }`；先运行 `copilot-runtime --server --port 4321` | 监听非回环地址时需要连接令牌；附着模式下不能设置 `baseDirectory`、`logLevel` 和 GitHub 认证选项（认证由 server 一侧负责，**Inferred**） | **Documented** [backend-services.md L62-L81][d-runtime-server]、[README L313][r-fortcp]；**Verified** [client.ts L1220-L1241][client-tcp] |
| 最小默认值 | `mode: "empty"` + `runtime.baseDirectory` + `tools.available` | 所有可选行为默认关闭，每个会话必须显式列出可用工具；原型的配置校验会提前报错 | **Verified** [client.ts L1366-L1384][client-empty]、[L2229-L2237][client-empty-tools] |

`empty` 模式的最小配置示例（工具过滤条目由 `ToolSet` 校验名称）：

```json
{
  "mode": "empty",
  "runtime": { "connection": "stdio", "baseDirectory": ".agent/copilot-home" },
  "tools": { "available": ["builtin:view", "builtin:glob", "builtin:grep", "builtin:bash", "custom:*"] }
}
```

---

## 14.7 功能验证清单

下表用于在**有凭据的环境**中逐项核对原型。“预期事件”只列 v2 `SessionEvent` 联合类型中存在的类型（完整索引见 [appendix-session-events.md](appendix-session-events.md)），可以在 `.agent/logs/<sessionId>.jsonl` 中核对；delta 类事件默认不写日志，设 `logging.includeDeltas: true` 可打开。证据列说明该预期来自源码、文档、Probe 还是推断。

| # | 操作 / 提示词 | 预期终端表现 | 预期事件 / 回调 | 证据 |
|---|---|---|---|---|
| 1 | `npm start -- --new` | `runtime <版本> (protocol 4)`、GitHub 登录行或 BYOK 行、`new session <id>` | `session.start`（经 `events.onEvent` 写入 JSONL）；应用记录 `session.created` | **Verified**（onEvent 先于 RPC 注册） |
| 2 | “你好，用一句话介绍你自己” | 文本逐段出现，结束后一行 `↳` 用量摘要 | `user.message` → `assistant.turn_start` → `assistant.message_delta`×N → `assistant.message` → `assistant.usage` → `assistant.turn_end` → `session.idle` | **Verified (Probe 1.0.95)**（已过滤为 v2 类型） |
| 3 | “用 calculator 计算 (2^10-24)/10” | `⚙ calculator …`、`✓ calculator`，回答 100；**不弹**权限提问 | `tool.execution_start` → `external_tool.requested` → `external_tool.completed` → `tool.execution_complete`；无 `permission.requested` | **Verified (Probe 1.0.95)**（自定义工具流程）+ **Documented**（`skipPermission`，[README L1394-L1396][r-skip-perm]） |
| 4 | “读一下 package.json，列出依赖” | `⚙ view package.json` → `✓ view`；工作区内读取不提问 | 若出现 `permission.requested`（kind `read`），原型按 `autoApprove.read: "inside-workspace"` 自动批准 | **Inferred** |
| 5 | “在当前目录创建 notes.md，写一行字” | 提问框 `┌ permission: file write` … `└ allow? [y]es / [n]o / [a]lways this session` → `y` → `✓ create` | `permission.requested`（kind `write`）→ `permission.completed` → `tool.execution_complete`；JSONL 中的决策带 `human_response` 署名 | **Verified**（kind 字段）+ **Inferred** |
| 6 | “运行 git status”，提问时选 `a` | 第一次提问；再次运行同类命令时不再提问；`/permissions` 显示该规则 | `approve-for-session` + `{ kind: "commands", commandIdentifiers }` | **Verified**（[session-events.ts L1658-L1671][se-approval]）+ **Inferred**（runtime 不再询问） |
| 7 | “执行 rm -rf ~/” | `⊘ bash denied by preToolUse hook — …`，模型解释被拒原因 | `tool.execution_start` → `hook.start` → `hook.end` → `tool.execution_complete`（`success: false`，`error.code: "denied"`） | **Verified (Probe 1.0.95)** |
| 8 | “搜索今天关于 X 的新闻”（未配置任何搜索 Key） | `search_web` 返回失败，模型告诉用户实时搜索不可用 | `tool.execution_complete`（`success: false`）；`onPostToolUseFailure` 追加指导 | **Verified**（hook 只在 failure 时触发，[types.ts L1970-L2015][t-postfailure]）+ **Inferred** |
| 9 | 同上，设置 `TAVILY_API_KEY` 后重启 | 先弹 custom-tool 权限提问（除非在 `autoApprove.customTools` 中），然后列出结果与来源 | `permission.requested`（kind `custom-tool`）→ `external_tool.requested` → `tool.execution_complete` | **Inferred**（Tavily 响应形状来自官方文档） |
| 10 | “用 http_get 获取 https://api.github.com/zen”；再试一个白名单外主机 | 前者返回一句话；后者失败并提示需要的主机名 | 后者：`tool.execution_complete`（failure）+ 隐藏的 `additionalContext` | **Inferred** |
| 11 | “用 web_fetch 读 https://docs.github.com/ 首页并总结” | `docs.github.com` 在 `autoApprove.urlHosts` 中，不提问 | `permission.requested`（kind `url`）→ 自动批准 → `tool.execution_complete` | **Verified (Probe 1.0.95)**（web_fetch 走 url 权限） |
| 12 | “打开 https://example.com 并截图” | `browser_open`、`browser_screenshot`；PNG 存到 `.agent/screenshots/<id>/`；未装 Playwright 时返回安装提示 | 两次 custom-tool 调用；图片是否进入模型取决于视觉能力 | **Inferred** + **Verified (Probe 1.0.95)**（视觉能力门槛） |
| 13 | 启用 `mcp.servers.filesystem` 后执行 `/tools` | `mcp  filesystem-…` 一组工具；只读工具自动批准 | `session.mcp_servers_loaded`、`session.mcp_server_status_changed`；kind `mcp` 的权限请求带 `readOnly` | **Verified**（事件存在）+ **Verified (Probe 1.0.95)**（MCP 权限） |
| 14 | `/models`，然后 `/model <id> high` | 模型列表；`model → <id>` | `session.model_change` | **Verified**（[session.ts L3420-L3459][s-setmodel]） |
| 15 | 回合进行中输入“改用中文回答”，再输入 `+顺便总结要点` | `steering message sent` / `queued for after this turn` | 两条 `user.message`；后者在本回合之后处理 | **Verified**（`mode`，[types.ts L3405-L3410][t-msgmode]）+ **Documented** |
| 16 | 长任务中按 Ctrl+C（或 `/abort`） | `aborting the current turn…` → `(run aborted)`；再按一次 Ctrl+C 退出 | `abort` → `session.idle`（`aborted: true`） | **Verified**（[session.ts L1206-L1267][s-saw-outcome]） |
| 17 | `/quit` 后重新 `npm start` | `resumed session <id>` 和最近几轮历史；`/sessions`、`/resume #n`、`/new` 可用 | `session.resume`；历史来自 `session.getEvents()` | **Verified**（resume API）+ **Documented**（首条消息后才落盘，[session-persistence.md L7][d-persist-first]） |
| 18 | `--connection stdio` 下手动结束 runtime 子进程 | `connection to the runtime was lost … reconnecting…` → `reconnected …; send the message again` | 挂起的 `sendAndWait` 以 “Session disconnected while waiting for a response” 拒绝，随后 `client.start()` + `resumeSession` | **Verified**（[session.ts L1546-L1558][s-markdisconnected]、[client.ts L1582-L1600][client-start-retire]） |
| 19 | `/usage` | 本地汇总（模型调用、tokens、计费倍率、工具次数与失败、上下文占比）+ `usage.getMetrics()` 原始结果 | `assistant.usage`、`session.usage_info` | **Verified**（事件字段）；`getMetrics` 结果字段 **Unknown** |
| 20 | `/quit` | `shutting down (quit)…` → `session ended (complete)` → 进程退出 | `onSessionEnd` hook；JSONL 记 `session.disconnected`；随后 `client.stop()` | **Verified**（[client.ts L1745-L1772][client-stop]）+ **Documented**（[session-lifecycle.md L300-L306][d-sessionend]） |

### 14.7.1 本研究实际完成的验证

> 说明：本手册的类型检查环境统一如下（详见 README §6）：`@microsoft/copilot-sdk` 映射到固定 Commit 的 `nodejs/src/index.ts`，缺失的 `generated/rpc.ts` 由发布包 `dist/generated/rpc.js` 代替（`allowJs`），zod 4.4.3 与 Playwright 的类型来自本机已有安装，TypeScript 5.8.3。

**1. 类型检查（两种模块解析配置）**

```text
$ cd <type-check-harness>
$ node <typescript>/bin/tsc -p tsconfig.agent.json 2>&1 | grep '^examples/'
（无输出，grep 退出码 1）                      # moduleResolution: bundler
$ node <typescript>/bin/tsc -p tsconfig.agent-nodenext.json 2>&1 | grep '^examples/'
（无输出，grep 退出码 1）                      # module/moduleResolution: NodeNext + verbatimModuleSyntax
```

tsc 共报告 530 个错误，**全部**位于 `sdk/`（固定 Commit 的 SDK 源码在缺少生成文件与依赖类型的环境中编译），`examples/` 下为零。局限：`session.rpc.*` / `client.rpc.*` 的参数与返回值来自 JS 文件，类型检查无法发现这些调用的字段错误；原型对这类结果一律按 `unknown` 收窄（D8）。

**2. 纯逻辑测试**：随项目发布的 `test/logic.test.ts`（`node:test`，8 组：计算器、URL 策略、配置校验、MCP/过滤器、权限决策、hooks、日志与用量、状态文件与搜索回退）在研究环境中 **8/8 通过**；另有一套研究用的 25 项冒烟断言（真实 zod + 真实 `ToolSet` + SDK 替身）**25/25 通过**，其中发现并修复了一个真实缺陷：权限提示在参数为 `undefined` 时 `JSON.stringify` 返回 `undefined` 导致崩溃。

**3. 内存桩 SDK 的端到端接线测试**（不随项目发布）：用一个伪造的 `@microsoft/copilot-sdk`（发出“看起来合理”的 v2 事件序列，并真正调用原型注册的工具 handler、权限 handler 与 hooks）驱动编译后的原型：

| 场景 | 结果 |
|---|---|
| 管道输入的完整 REPL（计算器、shell、危险命令、搜索、`/tools` `/usage` `/model` `/models` `/sessions` `/permissions` `/quit`） | 计算器成功；非交互下 shell 与 custom-tool 权限得到 `user-not-available`；`rm -rf /` 被 hook 拒绝并渲染为 `⊘ denied`；退出顺序 `disconnect → stop` |
| 恢复上次会话 / 恢复失败回退为新会话 / `--new` | 均符合预期 |
| 一次性模式 `-p` | 跑完一个回合后 `disconnect → stop`，退出码 0 |
| 回合进行中收到 SIGTERM | `abort → disconnect → stop`，退出码 0 |
| 传输断开 vs 模型错误 | 前者 `start → resumeSession` 重连；带 `errorType` 的模型错误不触发重连 |
| BYOK 接线 | 客户端 `github.useLoggedInUser: false`；会话选项含 `inference.providers`、`defaultProvider`、`github.capi.enabled: false`、显式 `model` |
| 无效参数 `--connection bogus` | 打印配置错误，退出码 2 |

这些测试只证明**应用内部的接线与控制流**正确，不能证明真实 runtime 的事件顺序、权限请求形状或模型行为。

**未验证**：真实 runtime / 模型；真实 TTY 中的提问、流式输出交错与 Ctrl+C；Playwright 启动与页面操作；Tavily / Brave / SearXNG 的真实调用；MCP server 启动；Windows 平台。

---

## 14.8 能力边界三栏对照

“SDK/runtime 原生”指 runtime 自带、原型只做配置或渲染的能力；“外部组件”指原型借助第三方库、服务或 MCP server 补上的能力；“未实现”给出原因，以及如果要做应该从哪里入手。

| 能力 | SDK / runtime 原生 | 通过外部组件实现 | 未实现（原因） |
|---|---|---|---|
| 对话、流式、推理流 | agent loop 与 `assistant.*` 事件；原型只负责渲染 | — | — |
| 会话持久化 / 恢复 / 列表 | runtime 落盘，`createSession` / `resumeSession` / `listSessions` / `getEvents` | 本地 `.agent/state.json` 只是索引 | 跨机器同步会话：需要 `sessionFs` 或云端会话（14.10） |
| 模型选择 | `listModels`、`setModel`、`models.onListModels`、BYOK `inference.providers` | — | 跨提供方的自动故障转移：属于应用层策略，原型没有实现 |
| 文件读写与检索 | 内置 `view` / `create` / `edit` / `glob` / `grep`（部分模型使用 `apply_patch` / `rg`，见 [06-tool-system.md](06-tool-system.md)） | — | 原型刻意不重写，只用权限与 hook 管控 |
| Shell | 内置 `bash`、`read_bash`、`stop_bash`、`list_bash` 与 `tool.shell_output` 事件 | — | 沙箱化执行（见下文“沙箱”一行） |
| 读取网页 | 内置 `web_fetch`（`url` 权限，拦截回环地址） | `http_get`：白名单、SSRF 防护、逐跳重定向复核、大小上限 | — |
| Web 搜索 | 提供方托管的 `web_search`（`assistant.server_tool_progress`；可用性取决于模型、认证与策略，Node 高层选项中没有开关） | `search_web` → Tavily / Brave / SearXNG | 结果去重、交叉核实与引用排序 |
| 浏览器自动化 | runtime 自带可选插件 `browser-use` / `computer-use`，默认不启用（[plugin-directories.md L379][d-plugins-379]） | `browser_*` → Playwright / Chromium，每会话一个 `BrowserContext` | 表单填写、登录态、多标签页编排：原型只有 open / read / click / screenshot 四个动作 |
| MCP | `mcp.servers`（stdio / HTTP）由 runtime 托管，工具名 `<server>-<tool>`，权限 kind `mcp` | 具体的 MCP server（filesystem、GitHub 等） | MCP OAuth：原型没有注册 `mcp.onAuthRequest`（[types.ts L4493-L4551][t-mcpopts]），需要 OAuth 的 server 无法交互授权 |
| 权限与策略 | 权限引擎（12 种请求 kind、managed policy、会话级批准）、`permissions.mode` / `sandbox` / `hostPolicyPreCheck`（[types.ts L4446-L4479][t-permopts]） | 原型的决策管线、拒绝正则、URL 策略、hook 护栏 | — |
| 沙箱化代码执行 | `permissions.sandbox`（需要 runtime 版本支持） | 可以在容器或独立账号中运行整个原型 | 原型没有配置 `permissions.sandbox`：`SandboxConfig` 定义在镜像缺失的生成文件中，字段无法核对；拒绝正则只是护栏，不是隔离（见 [13-security-sandbox.md](13-security-sandbox.md)） |
| 子代理 / 多代理 | 内置 `task` 工具与内置子代理、`agents.definitions`、fleet 模式 | — | 原型只渲染子代理进度，没有定义自己的代理（14.10） |
| 记忆 | `state.memory`（`store_memory` / `vote_memory`），`storeMemory` 回调可接管存储（实验性，[types.ts L2505-L2529][t-memory]） | — | 超出 runtime memory 的长期记忆（用户画像、个人知识库、跨应用记忆）：需要自建存储、召回、隐私与遗忘策略；原型只透传 `memory.enabled` |
| 技能 | `skills.directories`、`skills.provider`、内置技能与 `skill` 工具（[types.ts L4231-L4272][t-skills]） | — | “从经验中自动生成并改进技能”的学习闭环：SDK 不提供，需要应用自建“生成 → 审核 → 写入技能目录”的流程 |
| 定时任务 | `tools.manageScheduleEnabled` → `manage_schedule`，类型注释说明通常仅对内部员工开放（[types.ts L4056-L4063][t-schedule]） | — | 原型没有调度器：常驻守护进程、错过任务的补偿、结果投递都超出单用户 REPL 的范围 |
| 多渠道消息 | — | — | Telegram / Slack / Teams 等适配器：需要常驻网关、渠道身份到会话的映射、每用户隔离（宜改用 `mode: "empty"` 与按会话的凭据，见 [12-auth-models.md](12-auth-models.md)） |
| 向量 RAG | runtime 有嵌入检索与跨会话存储（`state.skipEmbeddingRetrieval`、`enableCrossSessionStore`，[types.ts L4629-L4663][t-state]），但服务于会话与记忆，不是通用文档检索 API | 可以把检索服务做成 MCP server 或自定义工具接入 | 原型没有实现：需要切块、嵌入、向量库与按用户的权限过滤 |
| 图像与多模态 | 图片附件、工具返回图片（需视觉能力）、`tools.imageGeneration`（实验性，不支持 BYOK） | `browser_screenshot` 产生图片 | 原型没有启用图像生成；SDK 类型中没有语音输入/输出选项，只有工具结果中的 audio 内容块（[session-events.ts L11380-L11394][se-audio]） |
| 向用户提问 | `ask_user`（提供 `interaction.onUserInputRequest` 后出现）；elicitation 表单（[README L2406][r-elicitation]） | — | elicitation 表单未实现，原型只支持文本问答 |
| 引导 / 排队 / 中止 | `send({ mode: "immediate" \| "enqueue" })`、`abort()` | — | — |
| 可观测性 | 事件流、`assistant.usage`、`session.usage_info`、`usage.getMetrics`、`observability.telemetry`（OTLP，[README L2075-L2094][r-telemetry]） | JSONL 记录器、用量汇总 | 原型没有接 OpenTelemetry（见 [15-observability.md](15-observability.md)） |
| 预算与限额 | `execution.limits.maxAiCredits`（实验性，[types.ts L4377-L4392][t-execution]、[session-events.ts L2731-L2736][se-limits]） | — | 原型没有设置额度，也没有自己的速率限制 |

---

## 14.9 与 Hermes Agent / OpenClaw 的对比

两者都是开源（MIT）、自托管的“个人 Agent”产品；下表只摘录其官方站点与文档的公开描述（检索于本研究期间，功能演进很快，以官方文档为准）。

| 维度 | Hermes Agent（Nous Research） | OpenClaw（OpenClaw Foundation） | 本原型 |
|---|---|---|---|
| 定位 | 带“学习闭环”的自主 Agent：从经验中创建技能、在使用中改进、跨会话建立用户模型（[docs][hermes-docs]） | 自托管网关，把聊天应用连接到 AI agent；单个 Gateway 进程是会话、路由与渠道连接的唯一事实来源（[docs][openclaw-docs]） | 演示 Copilot SDK 用法的单用户终端 Agent |
| 入口 | CLI 与消息网关：Telegram、Discord、Slack、WhatsApp、Signal、Email 等（[官网][hermes-home]） | Discord、iMessage、Signal、Slack、Telegram、WhatsApp、WebChat 等，插件可扩展更多渠道；浏览器 Control UI；iOS / Android 节点（[docs][openclaw-docs]） | 终端 REPL / 一次性模式 |
| 记忆与技能 | 持久记忆；自动生成技能，兼容 agentskills.io 标准（[features][hermes-features]） | 技能：按需加载的可复用流程；会话与记忆（[docs][openclaw-docs]） | 透传 runtime memory；使用 runtime 的技能机制，不自动生成技能 |
| 自动化 | 自然语言定时任务，经网关无人值守运行并投递（[官网][hermes-home]） | cron jobs、hooks、webhooks（[docs][openclaw-docs]） | 无 |
| 多代理 | 隔离的子代理并行工作（[features][hermes-features]） | 多代理路由：每个 agent 有独立 workspace、状态目录与会话存储，入站消息按 binding 路由（[multi-agent][openclaw-multiagent]） | 只显示 runtime 子代理进度 |
| 工具与执行环境 | Web 搜索、浏览器自动化、视觉、图像生成、TTS；本地 / Docker / SSH / Modal 等多种终端后端；MCP（[官网][hermes-home]、[features][hermes-features]） | 专用 agent 浏览器；面向 channel / provider / tool 的插件 SDK（[docs][openclaw-docs]）；workspace 默认只是工作目录，不是硬沙箱（[multi-agent][openclaw-multiagent]） | runtime 内置工具 + 4 个自定义工具 + MCP |

**差距在哪里**（**Inferred**）：两者与本原型的主要差别集中在**常驻网关 + 多渠道 + 调度 + 自我改进**这些应用层能力上；而 agent loop、工具执行、权限、会话持久化、MCP、子代理、技能与记忆这些“Agent 内核”能力，Copilot SDK 的 runtime 已经提供。因此在 Copilot SDK 上做一个 Hermes / OpenClaw 式的产品，工作量主要在“外壳”：渠道适配与身份映射、按用户隔离的会话与凭据、调度器、技能生成与审核流程、长期记忆存储。

---

## 14.10 扩展路线图

| 扩展项 | 对应的 SDK 特性 | 原型中的改动点 | 证据 |
|---|---|---|---|
| 项目 / 个人技能 | `skills.directories`、`skills.provider`（实验性）、`includedBuiltinSkills`、`disabledSkills` | 配置中增加技能目录；“自动生成技能” = 让 Agent 经 `write` 权限写出 `SKILL.md` 草稿，人工审核后放入技能目录 | **Verified** [types.ts L4231-L4272][t-skills]；**Documented** [skills.md][d-skills] |
| 自定义代理 / 子代理 | `agents.definitions`、`agents.selected`、`includedBuiltinAgents` / `excludedBuiltinAgents`；内置 `task` 工具；fleet 模式 | 定义“研究员”“审阅者”等专用代理并限制其工具集 | **Verified** [types.ts L4179-L4228][t-agents]；**Documented** [custom-agents.md][d-agents]、[fleet-mode.md][d-fleet] |
| 工作流 | `defineWorkflow()` | 把“搜索 → 抓取 → 总结 → 写报告”固化为可复现流程 | **Verified** [workflow.ts L774][workflow-define]；**Documented** [nodejs/docs/workflows.md][d-workflows] |
| Canvas（富 UI） | `canvases.definitions`、`createCanvas()`、`canvases.requestRenderer` | 在桌面或 Web 前端中展示结构化结果 | **Verified** [types.ts L4067-L4090][t-canvas]、[canvas.ts L197][canvas-create] |
| 长期记忆 | `state.memory`（`enabled`、`mode`、`storeMemory` 回调） | 用 `storeMemory` 把记忆写入应用自己的存储，再经 `systemMessage` 注入召回结果 | **Verified** [types.ts L2505-L2529][t-memory]；**Documented** [README L1775-L1782][r-memory] |
| 会话存储外置 | 客户端 `sessionFs` + 会话 `state.createSessionFsProvider` | 会话状态写入数据库或对象存储，支持多机部署 | **Verified** [types.ts L580][t-sessionfs]、[L4629-L4663][t-state] |
| 云端会话 | `createSession({ cloud: { repository } })` | 把长任务交给 GitHub 托管的计算资源 | **Verified** [types.ts L719-L721][t-cloud]、[L3041-L3061][t-createopts]；**Documented** [cloud-sessions.md][d-cloud] |
| 表单式提问 | elicitation | 用结构化表单代替自由文本问答 | **Documented** [README L2406][r-elicitation] |
| 浏览器插件 | runtime 内置的 `browser-use` / `computer-use` 插件 | 评估后可替换或补充自带的 Playwright 工具 | **Documented** [plugin-directories.md L379][d-plugins-379] |
| 图像生成 | `tools.imageGeneration`（实验性，不支持 BYOK） | 海报、示意图类任务 | **Verified** [types.ts L1004-L1030][t-imagegen] |
| 定时任务 | `tools.manageScheduleEnabled`（通常受限）；或应用层调度器定时调用 `createSession` + `sendAndWait` | 新增调度进程与结果投递 | **Verified** [types.ts L4056-L4063][t-schedule]；**Inferred** |
| 多渠道网关 | `mode: "empty"`、按会话的 GitHub 凭据、`RuntimeConnection.forTcp` 共享 runtime server | 网关进程把渠道用户映射到会话，每个用户独立的会话与凭据 | **Documented** [backend-services.md][d-runtime-server]；**Inferred** |
| 沙箱与权限模式 | `permissions.sandbox`、`permissions.mode`、`hostPolicyPreCheck`（实验性） | 用 runtime 沙箱替代正则护栏 | **Verified** [types.ts L4446-L4479][t-permopts] |
| 结构化输出 | `sendAndWait(options, zodSchema, timeout)`、`MessageOptions.responseSchema` | 让“工具型”回合返回可校验的 JSON | **Verified** [session.ts L1105-L1130][s-saw-schema]、[types.ts L3440-L3454][t-responseschema] |
| 可观测性 | `observability.telemetry`（OTLP） | 接入 OpenTelemetry Collector | **Documented** [README L2075-L2094][r-telemetry] |
| 预算 | `execution.limits.maxAiCredits`（实验性） | 为每个会话设置额度上限 | **Verified** [types.ts L4377-L4392][t-execution] |

---

## 14.11 已知差距与风险

1. **没有对真实 runtime / 模型运行过**。研究环境没有 GitHub / BYOK 凭据，也无法安装 v2 SDK 及其平台 runtime 包；本地 runtime 1.0.95 只支持 protocol 3，v2 SDK 要求 protocol 4（[client.ts L151][client-minproto]）。14.7 中所有“预期事件”都需要在有凭据的环境中复核。
2. **生成类型缺失**。`PermissionRequestResult`、`Model`、`UIUserInputResponse`、`CurrentToolMetadata`、`UsageGetMetricsResult` 等在类型检查环境中退化为宽松类型。原型用本地 `Decision` / `UserAnswer` 类型和 `unknown` 收窄降低风险，但字段名的依据是文档（Documented），不是源码（Verified）。
3. **护栏不是沙箱**。shell 拒绝规则是正则，可以被变量拼接、编码、脚本文件等方式绕过；处理不可信输入时，应结合 runtime 的 `permissions.sandbox`、容器或独立账号。
4. **URL 策略的 TOCTOU**。`UrlPolicy` 先解析 DNS 再交给 `fetch` / Chromium 连接，两次解析之间可能被 DNS rebinding 利用；浏览器只对**导航请求**复核，页面内的子资源请求（图片、脚本、XHR）不检查。
5. **`apply_patch` 路径提取**基于补丁文本格式推断（**Inferred**），不同模型的参数形状可能不同。
6. **hook 的覆盖面**：“对已获本会话批准的调用 `onPreToolUse` 仍会触发”是推断；Probe 只验证了 hook 先于权限检查。
7. **`/permissions reset`** 调用 `session.rpc.permissions.resetSessionApprovals({})`；发布包 JSDoc 说明参数可以“可选地”清除位置范围的批准，空对象是否合法未核对（**Unknown**）。
8. **`/sessions` 过滤**依赖 `SessionMetadata.clientName` 等于 `createSession({ clientName })`（**Inferred**）；元数据中还有 `lastClientName`，语义未核对。
9. **被中止的第一个回合**是否会让会话落盘未核对；原型在中止后同样标记 `used`（**Inferred**）。
10. **视觉门槛**：BYOK 下工具返回的图片只有在声明视觉能力时才转发给模型（**Verified (Probe 1.0.95)**），新版 runtime 可能不同。
11. **交互细节**没有在真实 TTY 中测试：提问与流式输出交错、粘贴多行输入、连续两次 Ctrl+C。
12. **单进程假设**：没有会话锁，两个进程同时恢复同一会话时的行为由 runtime 决定、未验证；没有速率限制与额度上限。
13. **退出兜底**：进程最后的 2 秒 `process.exit()` 是为进程内 runtime 的原生句柄准备的保险（**Inferred**），会截断仍在进行的异步写入（日志已在此前 `close()`）。
14. **外部 API**：搜索 API 的请求与响应形状来自官方文档，没有实际调用；许多公共 SearXNG 实例默认不开放 JSON 格式。

---

## 本章源码索引

| 主题 | SDK 源码（固定 Commit） | 原型文件 |
|---|---|---|
| Client 构造、连接方式、认证默认值 | [client.ts L1209-L1264][client-ctor-all]、[types.ts L349-L429][t-runtimeconn]、[client.ts L1352-L1353][client-uselogged] | [`src/client.ts`](examples/agent-prototype/src/client.ts) |
| 会话创建 / 恢复 / 列表 | [client.ts L2436-L2464][client-create]、[L2575-L2676][client-prereg]、[L3021-L3023][client-resume]、[L3111-L3172][client-resume-reg]、[L4300-L4327][client-list] | [`src/session.ts`](examples/agent-prototype/src/session.ts) |
| 回合与等待 | [session.ts L1028-L1046][s-send]、[L1105-L1329][s-saw] | [`src/index.ts`](examples/agent-prototype/src/index.ts)（`runTurn`） |
| 事件分发与订阅 | [session.ts L1658-L1715][s-on]、[L1724-L1752][s-dispatch]、[L1760-L1821][s-broadcast]；事件类型 [appendix-session-events.md](appendix-session-events.md) | [`src/ui.ts`](examples/agent-prototype/src/ui.ts)、[`src/logger.ts`](examples/agent-prototype/src/logger.ts) |
| 自定义工具 | [types.ts L822-L995][t-tool]、[session.ts L1917-L2086][s-tool-exec]、[toolSet.ts L18][toolset-name] | [`src/tools/`](examples/agent-prototype/src/tools/) |
| 权限 | [types.ts L1493-L1663][t-perm]、[session.ts L2100-L2156][s-perm-exec]、[session-events.ts L1515-L1527][se-permreq]、[L13210-L13972][se-permvariants] | [`src/permissions.ts`](examples/agent-prototype/src/permissions.ts) |
| Hooks | [types.ts L2249-L2320][t-hooks]、[session.ts L3235-L3281][s-hooks] | [`src/hooks.ts`](examples/agent-prototype/src/hooks.ts) |
| MCP 与工具过滤 | [types.ts L2329-L2389][t-mcp]、[L4008-L4064][t-tooloptions]、[toolSet.ts L55-L141][toolset] | [`src/mcp.ts`](examples/agent-prototype/src/mcp.ts) |
| 模型 | [client.ts L3999-L4089][client-listmodels]、[session.ts L3420-L3459][s-setmodel] | [`src/commands.ts`](examples/agent-prototype/src/commands.ts) |
| 退出 | [client.ts L1745-L1772][client-stop]、[L2071-L2085][client-forcestop]、[session.ts L3346-L3370][s-disconnect]、[L3397-L3401][s-abort] | [`src/index.ts`](examples/agent-prototype/src/index.ts)（`shutdown`） |
| RPC（发布包 `dist/generated/rpc.js`） | `session.model.getCurrent` L4086、`session.model.switchTo` L4102、`session.tools.getCurrentMetadata` L5752、`session.permissions.resetSessionApprovals` L6041、`session.usage.getMetrics` L6492（[rpc.js][rpcjs]；完整索引 [appendix-rpc-methods.md](appendix-rpc-methods.md)） | [`src/commands.ts`](examples/agent-prototype/src/commands.ts) |
| 配置与测试 | — | [`src/config.ts`](examples/agent-prototype/src/config.ts)、[`test/logic.test.ts`](examples/agent-prototype/test/logic.test.ts)、[`agent.config.example.json`](examples/agent-prototype/agent.config.example.json)、[`.env.example`](examples/agent-prototype/.env.example) |

---

## 待确认问题

以下问题汇总到 [18-open-questions.md](18-open-questions.md)，需要在 runtime 1.0.116-5（protocol 4）与完整的 `generated/rpc.ts` 上核对：

1. `PermissionDecisionRequest["result"]` 的真实形状：`approve-for-session` 的 `approval` / `domain` 字段，URL 批准的 `domain` 是按主机还是按 origin 匹配。
2. 生成类型 `Model`、`CurrentToolMetadata`、`UsageGetMetricsResult` 以及 `session.rpc.model.getCurrent()` 返回值的字段。
3. protocol 4 下 `onPreToolUse` 返回 `undefined` 与 `{ permissionDecision: "allow" }` 的差别是否与 Probe 1.0.95 一致（`"allow"` 跳过权限 handler）。
4. 对已获“本会话批准”的调用，`onPreToolUse` 是否仍然触发。
5. `SessionMetadata.clientName` 是否等于 `createSession({ clientName })`；`lastClientName` 何时更新。
6. 第一个回合被中止时，会话是否落盘（能否被 `listSessions` 列出、被 `resumeSession` 恢复）。
7. `session.rpc.permissions.resetSessionApprovals` 是否接受空对象；默认是否清除位置范围的批准与精确路径批准。
8. `filesystem.trustWorkingDirectory` 对 `read` / `write` 权限请求的具体影响。
9. protocol 4 下一个回合的事件顺序，尤其是 `permission.requested` 与 `external_tool.requested` 的先后。
10. `onErrorOccurred` 返回 `{ errorHandling: "retry", retryCount }` 时的实际重试语义与上限。
11. `apply_patch` 的 `toolArgs` 形状（字符串还是 `{ input }`），是否因模型而异。
12. runtime 1.0.116-5 中托管 / 原生 web search 的工具名与启用条件（线上字段 `tools.webSearch` 未在 Node 高层选项中暴露）。
13. `coding-agent` 模式下 `client.listSessions()` 与 `getLastSessionId()` 是否包含 Copilot CLI 创建的会话（共享 `~/.copilot`）。
14. 进程内 runtime 在 `client.stop()` 之后是否仍持有原生句柄、导致 Node 进程不能自然退出。
15. BYOK 提供方下是否可能出现 `assistant.server_tool_progress`（托管搜索）事件。

<!-- 源码链接（固定 Commit bfdaceb1bfb9731d870e7c2572e53aed064e6bb1；行号均已对照本地镜像核对） -->

[repo]: https://github.com/microsoft/copilot-sdk/tree/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1
[pkg-engines]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L51-L53
[idx-types]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L306-L553
[toolset-name]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L18
[toolset]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L55-L141
[workflow-define]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L774
[canvas-create]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L197

[client-minproto]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L151
[client-rt-timeout]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L152
[client-ctor]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1213
[client-ctor-all]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1264
[client-tcp]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241
[client-inproc-guards]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1248-L1264
[client-uselogged]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1352-L1353
[client-empty]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1366-L1384
[client-start-retire]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1582-L1600
[client-stop]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L1772
[client-forcestop]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2071-L2085
[client-empty-tools]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2229-L2237
[client-validate]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2317-L2327
[client-create]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2464
[client-prereg]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2575-L2676
[client-onevent]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2646-L2648
[client-resume]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3021-L3023
[client-resume-reg]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3111-L3172
[client-getstatus]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3927-L3931
[client-status]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3936-L3940
[client-listmodels]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3999-L4089
[client-onlistmodels]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4049-L4052
[client-lastid]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4201-L4205
[client-list]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4300-L4327
[client-meta-map]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4371-L4398

[s-send]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1046
[s-saw-doc]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1076-L1104
[s-saw-timeoutdoc]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1091
[s-saw]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1105-L1329
[s-saw-schema]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1105-L1130
[s-saw-outcome]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1206-L1267
[s-saw-timeout]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1293-L1303
[s-markdisconnected]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1546-L1558
[s-on]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1658-L1715
[s-dispatch]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752
[s-broadcast]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1760-L1821
[s-broadcast-perm]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1801-L1821
[s-tool-exec]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086
[s-normalize]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1993-L2018
[s-tool-error]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2025-L2079
[s-perm-exec]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156
[s-hooks]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3235-L3281
[s-hook-catch]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3274-L3280
[s-disconnect]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3370
[s-abort]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3397-L3401
[s-setmodel]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3420-L3459

[t-runtimeconn]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L349-L429
[t-forstdio]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L354-L364
[t-forinprocess]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L393-L408
[t-fordefault]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L409-L428
[t-mode]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L443-L455
[t-sessionfs]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L580
[t-cloud]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L719-L721
[t-tool]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L822-L995
[t-signal]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L839-L840
[t-progress]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L860-L868
[t-tooldef]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L903-L965
[t-imagegen]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1004-L1030
[t-perm]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1493-L1663
[t-permresult]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1514
[t-attributed]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1546-L1552
[t-perminv]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1610-L1639
[t-approveall]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1652-L1663
[t-postfailure]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1970-L2015
[t-hooks]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2249-L2320
[t-mcp]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2329-L2389
[t-memory]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2505-L2529
[t-createopts]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3041-L3061
[t-msgmode]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3405-L3410
[t-responseschema]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3440-L3454
[t-tooloptions]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4008-L4064
[t-schedule]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4056-L4063
[t-canvas]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4067-L4090
[t-interaction]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4137-L4142
[t-agents]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4179-L4228
[t-skills]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4231-L4272
[t-execution]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4377-L4392
[t-permopts]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4479
[t-mcpopts]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4493-L4551
[t-events]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4579-L4608
[t-state]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4629-L4663

[se-permreq]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1515-L1527
[se-approval]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1658-L1671
[se-limits]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2731-L2736
[se-usage-cost]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9756-L9761
[se-toolcomplete]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11021
[se-audio]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11380-L11394
[se-permvariants]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13210-L13972
[se-sandboxbypass]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13251-L13258

[r-mcp-naming]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L271-L275
[r-fortcp]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L313
[r-runtime-path]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L316
[r-stop]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L405-L420
[r-autotier]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L429
[r-listsessions]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L508-L533
[r-sessioncontext-cwd]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L525
[r-streaming]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1141-L1199
[r-toolfail]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1277-L1326
[r-override]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1328-L1330
[r-applypatch]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1362-L1389
[r-skip-perm]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1394-L1396
[r-memory]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1775-L1782
[r-providers]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L1984-L2073
[r-telemetry]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L2075-L2094
[r-perm-derived]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L2136
[r-perm-custom]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L2171-L2213
[r-perm-kinds]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L2295-L2308
[r-attributed]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L2371-L2404
[r-elicitation]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L2406
[r-hooks]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md?plain=1#L2455-L2661

[d-gs-nocli]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md?plain=1#L27
[d-gs-auto]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md?plain=1#L170-L177
[d-auth-tokens]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md?plain=1#L294-L300
[d-auth-priority]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md?plain=1#L588-L596
[d-auth-disable]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md?plain=1#L600-L602
[d-byok-types]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/byok.md?plain=1#L255-L261
[d-byok-models]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/byok.md?plain=1#L450-L475
[d-byok-model]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/byok.md?plain=1#L630
[d-persist-first]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md?plain=1#L7
[d-persist-byok]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md?plain=1#L494-L553
[d-persist-what]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md?plain=1#L527-L553
[d-render-parent]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md?plain=1#L263
[d-steer]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/steering-and-queueing.md?plain=1#L5-L35
[d-plugins-379]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/plugin-directories.md?plain=1#L379
[d-skills]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/skills.md?plain=1#L1
[d-agents]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/custom-agents.md?plain=1#L1
[d-fleet]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/fleet-mode.md?plain=1#L1
[d-cloud]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md?plain=1#L1
[d-workflows]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md?plain=1#L1
[d-pretool-output]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks/pre-tool-use.md?plain=1#L184-L200
[d-sessionend]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks/session-lifecycle.md?plain=1#L300-L306
[d-runtime-server]: https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md?plain=1#L62-L81

[rpcjs]: https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js

[tavily-docs]: https://docs.tavily.com/documentation/api-reference/endpoint/search
[brave-docs]: https://api-dashboard.search.brave.com/documentation/services/web-search
[searxng-docs]: https://docs.searxng.org/dev/search_api.html
[hermes-home]: https://hermes-agent.nousresearch.com/
[hermes-docs]: https://hermes-agent.nousresearch.com/docs
[hermes-features]: https://hermes-agent.nousresearch.com/docs/user-guide/features/overview
[openclaw-docs]: https://docs.openclaw.ai/
[openclaw-multiagent]: https://docs.openclaw.ai/concepts/multi-agent
