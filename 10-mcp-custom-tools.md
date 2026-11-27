# 10 · MCP 与自定义工具（Part 8）

> **版本基线**：`@microsoft/copilot-sdk@2.0.3-preview.5`，固定 Commit [`bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`](https://github.com/microsoft/copilot-sdk/tree/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1)（runtime `1.0.116-5`，protocol 4）。
>
> **Probe 说明**：**Verified (Probe 1.0.95)** 指在本地 Copilot runtime 1.0.95（protocol 3）+ CLI 注入的 v1 风格 SDK + 离线 mock 模型上的观测，本章新增的 probe6/probe7/probe8 直接加载了本书的 [`echo-server.mjs`](examples/mcp/mcp-server/echo-server.mjs)（probe7/8 使用去掉 `readOnlyHint` 注解的副本）。**行为可能与 runtime 1.0.116-5 / protocol 4 不同。**
>
> **前置阅读**：[06-tool-system.md](06-tool-system.md)（工具定义、注册、权限、错误与调用链）。事件与 RPC 的完整索引见 [appendix-session-events.md](appendix-session-events.md) 与 [appendix-rpc-methods.md](appendix-rpc-methods.md)。可运行代码：[examples/mcp/](examples/mcp/)、[examples/custom-tools/](examples/custom-tools/)。

| 小节 | 内容 |
|---|---|
| [8.1 MCP](#81-mcp) | 配置、传输、发现、调用、生命周期、权限与过滤、远程 MCP 与 OAuth、多服务器、故障处理、MCP Apps、Agent 专属 MCP、完整示例 |
| [8.2 自定义工具](#82-自定义工具) | 定义与 Schema、参数校验、handler、错误与结果、超时与取消、安全，以及计算器 / HTTP API / Playwright 浏览器三个完整示例 |
| [8.3 MCP 与自定义工具怎么选](#83-mcp-与自定义工具怎么选) | 选择原则对照表 |

---

## 8.1 MCP

### 8.1.1 What / Why

**What**：MCP（Model Context Protocol）是把外部工具、提示词、资源接入 AI 助手的开放协议。在 Copilot SDK 中，**MCP client 是 runtime，不是 SDK**：SDK 只把 `mcp.servers` 配置随 `session.create` 发给 runtime（[client.ts L2810-L2821](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2810-L2821)，**Verified**），由 runtime 启动/连接 server、执行 `tools/list` 与 `tools/call`。Probe 中 MCP 调用全程没有 `external_tool.*` 事件，证明执行发生在 runtime 内（**Verified (Probe 1.0.95)**）。

**Why**：复用现成的 MCP server 生态；server 进程与应用隔离、语言无关；同一个 server 可以同时服务 CLI、IDE 与你的 SDK 应用。代价是多一个进程/网络跳、一套协议与认证，以及“server 自我描述（注解、描述）被信任”的安全面。

```mermaid
flowchart LR
    App["应用 (SDK)"] -- "session.create<br/>mcp.servers / hooks / onAuthRequest" --> RT["Copilot runtime<br/>(MCP client)"]
    RT -- "stdio: 启动子进程<br/>COPILOT_AGENT_SESSION_ID" --> L["本地 MCP server"]
    RT -- "HTTP(S): headers / OAuth" --> Rm["远程 MCP server"]
    RT -- "permission.requested(kind mcp)<br/>hooks.invoke preMcpToolCall<br/>mcp.oauth_required" --> App
    RT -- "tools/call + _meta" --> L
    RT --> LLM["模型：看到 server-tool 形式的工具名"]
```

---

### 8.1.2 配置

**Types（Verified，[types.ts L2329-L2389](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2329-L2389)）**

| 字段 | 适用 | 类型 | 语义 |
|---|---|---|---|
| `type` | 全部 | stdio：`"local" \| "stdio"`（缺省视为 stdio）；远程：`"http" \| "sse"` | 传输类型 |
| `tools` | 全部 | `string[]?` | server 级工具白名单：`undefined` 或 `["*"]` = 全部，`[]` = 一个都不要，列表 = 只要这些（应使用 server 本地工具名，**Inferred**） |
| `timeout` | 全部 | `number?`（毫秒） | 对该 server 的工具调用超时；默认值 **Unknown** |
| `deferTools` | 全部 | `"auto" \| "never"` | 是否允许把该 server 的工具延迟到 tool search 之后；`undefined` 交给 runtime |
| `command` / `args` | stdio | `string` / `string[]?` | 启动命令（在 **runtime 主机**上解析） |
| `env` | stdio | `Record<string,string>?` | 传给 server 的环境变量 |
| `workingDirectory` | stdio | `string?` | 线上被改名为 `cwd`（[`toWireMcpServers`，client.ts L616-L633](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L616-L633)） |
| `url` / `headers` | http/sse | `string` / `Record<string,string>?` | 远程地址与静态请求头 |

会话级选项 [`SessionMcpOptions`（types.ts L4493-L4551）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4493-L4551)：`servers`、`disabledServers`、`onAuthRequest`、`oauthTokenStorage`（`"persistent"` = OS keychain、跨会话共享；`"in-memory"` = 会话结束即丢弃；JSDoc 默认 `"in-memory"`，empty 模式也显式设为 in-memory）、`authClientIdMetadataUrl`（OAuth Client ID Metadata Document URL）、`enableApps`（MCP Apps）。

**Internals**

- `toWireMcpServers` 只把 `workingDirectory` 改名为 `cwd`，**其余字段原样透传**（**Verified**）。agent 级 `mcpServers` 走同一个转换（[`toWireCustomAgents` L657-L666](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L657-L666)）。
- SDK 永远发送 `mcp.envValueMode: "direct"`（[client.ts L2819](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2819)）。生成的 RPC `session.mcp.setEnvValueMode` 的说明是“设置 MCP server 环境变量值如何解析（direct 或 indirect）”（rpc.js L4236）。由此推断 SDK 中 `env` 的值是**字面值**，而不是要再去宿主环境里查找的变量名（**Inferred**；`indirect` 的确切语义 **Unknown**）。
- runtime 会给每个本地/stdio server 进程设置 `COPILOT_AGENT_SESSION_ID`（值为会话 ID，可被 `env` 中的同名变量覆盖；不是秘密、不能用来鉴权；远程 server 收不到）（**Documented**，[mcp.md L449-L478](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)）。Probe 中 `whoami` 工具读到的值与 `session.sessionId` 完全一致（**Verified (Probe 1.0.95)**）。

**文档与类型不一致之处**：[mcp.md L480-L493](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md) 的远程 server 表格列出了 `oauthClientId`、`oauthScopes`、`oauthPublicClient`、`oauthGrantType`，但 Node 的 `MCPHTTPServerConfig` 没有这些字段——直接写进对象字面量会触发 TS2353 超额属性错误（**Verified**，harness 类型检查）。由于 `toWireMcpServers` 会透传未知字段，可以用类型断言发送（runtime 是否接受由 runtime 版本决定，**Inferred**）：

```ts
export const staticOAuthServer = {
    type: "http",
    url: "https://mcp.example.com/mcp",
    oauthClientId: "my-registered-client",
    oauthScopes: ["read"],
    oauthPublicClient: true,
} as MCPHTTPServerConfig; // 文档字段，Node 类型未声明（已类型检查）
```

**Example**（已类型检查）：

```ts
export const servers: Record<string, MCPServerConfig> = {
    filesystem: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/srv/data"],
        env: { LOG_LEVEL: "warn" },
        workingDirectory: "/srv/mcp",
        tools: ["read_file", "list_directory"],
        timeout: 30_000,
    },
    docs: {
        type: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: `Bearer ${process.env.DOCS_MCP_TOKEN ?? ""}` },
        tools: ["*"],
        deferTools: "auto",
    },
};
```

**SDK 之外的配置来源**：CLI 从 `~/.copilot/mcp-config.json`（用户）、`.mcp.json` / `.github/mcp.json`（工作区）和已安装插件加载 MCP 配置（**Verified (Artifact 1.0.95)**，`copilot mcp --help`）。SDK 侧对应的能力有：`client.rpc.mcp.config.*`（编辑用户配置，只影响之后的会话，不会重启运行中的 server）、`client.rpc.mcp.discover`（从 user/workspace/plugin/builtin 来源发现）、插件目录 `plugins.directories`，以及 `enableConfigDiscovery`（默认 `false`，控制 runtime 是否自动发现受支持的配置）（**Verified**，rpc.js L1206-L1272、[types.ts L2988-L2995](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2988-L2995)；**Documented**，[compatibility.md L139](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md)）。工作区 `.mcp.json` 是否受 `enableConfigDiscovery` 控制为 **Inferred**。

---

### 8.1.3 传输

| 传输 | 配置 | 说明 | 证据 |
|---|---|---|---|
| stdio（`local`/`stdio`） | `command`/`args`/`env`/`workingDirectory` | runtime 在其主机上启动子进程；逐行 JSON-RPC；stdout 只能写协议消息 | **Verified**（types）+ **Verified (Probe 1.0.95)** |
| Streamable HTTP（`http`） | `url`/`headers` | 远程服务；可配合 OAuth | **Verified** |
| SSE（`sse`） | 同上 | 事件文档把 `sse` 标为 deprecated | **Verified**（`McpServersLoadedServer.transport`：“stdio, http, sse (deprecated), or memory (in-process MCP server)”） |
| `memory` | 不可由用户配置 | runtime 内置的进程内 MCP server | **Verified**（同上） |
| `local-http`（IDE） | `session.rpc.mcp.startServer({ serverName: "ide", config: { type: "local-http", ... } })` | 连接本机 IDE 端点；端点和路径指 runtime 主机 | **Verified**（[examples/ide-mcp.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts)） |

---

### 8.1.4 发现：启动时机、`tools/list` 与命名

**启动是惰性的**：启用或读取诊断都不会启动 server；要么正常使用会话，要么显式 `session.rpc.mcp.startServer({ serverName })`（**Documented**，[mcp.md L680-L683](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)）。Probe 观测（**Verified (Probe 1.0.95)**）：

| 场景 | 事件序列（v2 类型） |
|---|---|
| `createSession` 后等待 4 秒、不发送（probe8） | 只有 `session.start`、`session.managed_settings_resolved`；系统中**没有** server 进程；`session.rpc.mcp.listConfigured()` 返回 `enabled: true`、`live.status: "not_configured"`（未物化） |
| 随后第一次 `send`（probe8） | server 进程出现；`session.mcp_server_status_changed`(pending) → (connected) → `session.mcp_servers_loaded` → `user.message` → `session.tools_updated` |
| 首次 `send`，无缓存（probe7） | `session.mcp_server_status_changed`(pending) → `session.mcp_server_status_changed`(connected) → `session.mcp_servers_loaded`(connected) → `session.tools_updated` → `user.message` …；**首个模型请求已包含 `echo-*` 工具** |
| 首次 `send`，已有缓存（probe6） | `status_changed`(pending) → `session.mcp_servers_loaded`(pending) → `session.tools_updated` → … 之后才 `status_changed`(connected)；首个模型请求同样包含 `echo-*` |
| 工具清单缓存 | runtime 把 `tools/list` 结果缓存在 `$HOME/.cache/copilot/mcp-tools/<hash>.json` |

也就是说，turn 会等待 MCP 加载（或使用缓存的工具定义先行）。`session.rpc.mcp.moveLoadingToBackground()` 可以释放正在等待 MCP 加载的 turn（rpc.js L4212），`session.rpc.mcp.list()` 在缓存未命中时“可能启动并等待 server”（rpc.js L4176）（**Verified**）。`session.mcp_server_tools_loaded` 在每个连接首次从 `tools/list` 或缓存快照获得工具时发出一次（[session-events.ts L18502](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18502)）。

**命名**：模型看到的 MCP 工具名是 `<server>-<tool>`（probe：`echo-echo`、`echo-whoami`；`ToolSet.addMcp` 的文档示例 `github-list_issues`）（**Verified (Probe 1.0.95)**；**Verified**，[toolSet.ts L90-L102](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L90-L102)）。server 名本身含 `-` 时（如 `my-server`）拼接结果可能有歧义；MCP 工具名含非法字符（如 `.`、`/`）时 runtime 如何规范化 **Unknown**（Artifact 中有 `primitives/tool_naming.rs`）。在 agent 定义 YAML 中，MCP 工具写作 `server/tool`（**Verified (Artifact 1.0.95)**）。

**发现相关的事件**（均为 v2 公共类型，**Verified**）

| 事件 | 说明 | 行号 |
|---|---|---|
| `session.mcp_servers_loaded` | 所有 server 的状态摘要（name、status、source、transport、error…） | [L18336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18336) |
| `session.mcp_server_status_changed` | 单个 server 状态：`connected`、`failed`、`needs-auth`、`pending`、`disabled`、`stopped`、`not_configured`，附 `error`/`errorClassification` | [L18436](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18436) |
| `session.mcp_server_tools_loaded` | 工具首次可用（`toolCount`） | L18502 |
| `session.mcp_server_removed` / `session.mcp_server_needs_reconnect` | 被移除 / 需要重连 | L18556 / L18606 |
| `mcp.tools.list_changed` / `mcp.prompts.list_changed` / `mcp.resources.list_changed` | server 通知清单变化 | L18656 / L18747 / L18706 |
| `session.tools_updated` | 模型可用工具集合已更新 | L17830 |

**相关 RPC**（`session.rpc.mcp.*`，rpc.js L4170-L4440，**Verified**）：`list`（物化的 server 与状态）、`listConfigured`（只读配置清单，不启动/不认证/不等待；条目含 `live.status`，见 [mcp.md L29-L65](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)）、`listTools({ serverName })`（实时 `tools/list`，未连接时抛错）、`isServerRunning`、`startServer`/`restartServer`/`stopServer`、`enable`/`disable`/`reload`、`getToolTokenBreakdown`、`prompts.list/get`、`resources.list/listTemplates/read`。

---

### 8.1.5 调用：从模型到 `tools/call`

```mermaid
sequenceDiagram
    autonumber
    participant M as 模型
    participant R as Copilot runtime（MCP client）
    participant S as SDK（CopilotSession）
    participant X as MCP server
    M-->>R: tool_call echo-echo(text)
    R-->>S: 事件 tool.execution_start（mcpServerName, mcpToolName）
    R->>S: hooks.invoke preToolUse（toolName 为 wire 名）
    S-->>R: undefined / allow / deny
    alt 需要审批（非 readOnlyHint）
        R-->>S: 事件 permission.requested（kind mcp）
        S->>R: handlePendingPermissionRequest
    end
    R->>S: hooks.invoke preMcpToolCall（serverName, 本地 toolName, arguments, _meta）
    S-->>R: metaToUse
    R->>X: tools/call（arguments, _meta）
    X-->>R: CallToolResult（content, structuredContent, isError）
    R-->>S: 事件 tool.execution_complete（success, result.contents ...）
    R->>M: tool message
```

**关键细节**

| 环节 | 行为 | 证据 |
|---|---|---|
| `tool.execution_start` | 带 `mcpServerName`、`mcpToolName`（server 本地名）、`mcpTransport`、`mcpConfigSource` | **Verified**（[session-events.ts L10709](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10709)）+ **Verified (Probe 1.0.95)** |
| `onPreToolUse` | `toolName` 是 wire 名（`echo-echo`） | **Verified (Probe 1.0.95)** |
| 权限 | kind `mcp`；`toolName` 为 wire 名，另有 `serverName`、`toolTitle`、`args`、`readOnly`；带 `annotations.readOnlyHint: true` 的工具在 1.0.95 上**不弹权限** | **Verified (Probe 1.0.95)**（probe6/7） |
| `onPreMcpToolCall` | 输入 `serverName`、`toolName`（本地名 `echo`）、`arguments`、`_meta`；输出 `metaToUse`：省略=保留、对象=替换、`null`=去掉 hook 控制的 `_meta`；**不能** allow/deny | **Verified**（[types.ts L1911-L1943](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1911-L1943)）；**Documented**（[pre-mcp-tool-call.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks/pre-mcp-tool-call.md)） |
| 出站 `_meta` | 文档：runtime 为每个模型发起的 `tools/call` 加 `com.github.copilot/toolCallId`，以及（发送时设置了 `clientTurnId` 时）`com.github.copilot/turnId`；hook 不能删除这两个 key | **Documented**（pre-mcp-tool-call.md L32-L65；[types.ts L3428-L3437](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3428-L3437)） |
| 1.0.95 实测 `_meta` | hook 输入 `_meta` 为 `null`；server 收到 `{"example.com/tenant":"probe-tenant","progressToken":2}`——hook 的 `metaToUse` 生效、runtime 加了 `progressToken`，但**没有** `com.github.copilot/toolCallId` | **Verified (Probe 1.0.95)**；新键属于新版 runtime 行为 |
| 结果 | `isError: true` → `tool.execution_complete.success=false`、`error.code="failure"`、消息 `MCP server '<name>': <文本>`，并触发 `onPostToolUseFailure`；`structuredContent`、`contents`、`mcpResultMeta`（MCP Apps）保存在 `result` 中 | **Verified (Probe 1.0.95)**；**Verified**（[session-events.ts L11021](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11021)） |
| 进度 | MCP progress 通知 → `tool.execution_progress.progressMessage`（文档举例 “e.g., from an MCP server”） | **Verified**（[L10961](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10961)） |
| server 反向请求 | sampling：`sampling.requested` 事件 + `session.rpc.ui.handlePendingSampling` / `session.rpc.mcp.executeSampling`；elicitation：`elicitation.requested` → `interaction.onElicitationRequest` | **Verified**（事件 L15666、L15497；rpc.js L4220、L5904） |
| 应用直接调用 | `session.rpc.mcp.callTool({ serverName, toolName, arguments })`，仍经过 server 准入与工具权限检查 | **Verified**（rpc.js L4164-L4170） |

---

### 8.1.6 生命周期

| 阶段 | 行为 | 证据 |
|---|---|---|
| 归属 | 每个会话启动自己的 server 进程；两个会话即使配置相同也看到不同的 `COPILOT_AGENT_SESSION_ID` | **Documented**（mcp.md L449-L470） |
| 启动 | 惰性：`createSession` 本身不启动 server（probe8：创建后 4 秒内无进程），第一次 turn、`mcp.list` 缓存未命中或显式 `startServer` 才启动 | **Documented** + **Verified (Probe 1.0.95)** |
| create / 冷 resume | `disabledServers` 中的 server 不启动、不发起认证；常驻（resident）resume 无法停止已经运行的 server | **Verified**（[types.ts L4545-L4550](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4545-L4550)）；**Documented**（mcp.md L219-L253） |
| 沙箱 | `permissions.sandbox` 在 MCP server 与会话工具启动之前生效；同样配置的后续 `options.update` 不会重启 MCP；冲突时 create/resume 失败（`managed_sandbox_policy_conflict`） | **Verified**（types.ts L4461-L4468）；**Documented**（mcp.md L306-L346） |
| 运行中管理 | `startServer`/`restartServer`（可带替换配置）/`stopServer`/`enable`/`disable`/`reload`；这些都是会话级、临时的，不改用户配置；会话结束时被回收 | **Verified**（rpc.js L4196-L4260 JSDoc） |
| 内置 server | CLI 1.0.95 的内置 MCP 为 `github-mcp-server` 与 `githubiq`；CLI 用 `--disable-builtin-mcps` / `--disable-mcp-server` 关闭；SDK 用 `session.rpc.mcp.removeGitHub()` 移除自动管理的 `github` server，用 `github.mcp` 调整其工具集 | **Verified (Artifact 1.0.95)**（CLI 帮助）；**Verified**（rpc.js L4242、[types.ts L2814-L2826](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2814-L2826)） |
| server 指令 | CLI 默认只把“白名单内 server”的初始化 instructions 放进系统提示（`--allow-all-mcp-server-instructions` 放开）；对应的线上字段 `mcp.allowAllServerInstructions` 未在 Node 高层选项暴露 | **Verified (Artifact 1.0.95)**（CLI 帮助）；**Documented**（[v2-breaking-changes.md L336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md)）；**Verified**（types.ts L4493-L4551 无此字段） |

---

### 8.1.7 权限与过滤：六层控制

| 层 | 机制 | 作用 | 证据 |
|---|---|---|---|
| 1. server 级白名单 | `servers[name].tools` | 决定该 server 的哪些工具注册进会话（推测使用 server 本地名） | **Verified**（types.ts L2330-L2335） |
| 2. 会话级过滤 | `tools.availableTools` / `excludedTools`，`mcp:*`、`mcp:<server>-<tool>`、`ToolSet.addMcp()` | 模型可见性；excluded 优先 | **Verified**；Probe 中 `mcp:*` 生效 |
| 3. Agent 级 | `CustomAgentConfig.tools`、`agents.default.excludedTools` | 某个代理能用哪些工具 | **Verified** |
| 4. 权限 | kind `mcp` → `permissions.onRequest`；`approve-for-session` 记住；CLI 规则语法 `MyMCP(tool)` | 执行前审批 | **Verified** + **Verified (Probe 1.0.95)** |
| 5. Hook | `onPreToolUse`（allow/deny/ask/改参）；`onPreMcpToolCall`（只改 `_meta`） | 策略与审计 | **Verified** |
| 6. 托管策略 | 账户/设备托管设置中的 `allowedMcpServers` / `deniedMcpServers`（MCP 允许/拒绝控制不在 `mcp` 子树下）；宿主注入的 `policy.managedSettings` 目前只支持 `permissions`；`session.mcp.list` 的 host 信息含 `mcp3pEnabled`（第三方 MCP 开关） | 企业约束 | **Verified**（[types.ts L3937-L3947](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3937-L3947)、[L2876-L2885](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2876-L2885)）；`mcp3pEnabled` **Verified (Probe 1.0.95)**，语义 **Inferred** |

**Best Practices**：权限处理器以 `serverName` 为身份（文档也说明 `serverName` 是审批与规则的身份）；不要仅凭 `readOnly`/`readOnlyHint` 自动批准第三方 server——它是 server 的自我声明；对写操作工具要求人工确认或 `approve-for-session` 级别的显式授权。

---

### 8.1.8 远程 MCP 与 OAuth

**静态凭据**：`headers`（例如 `Authorization: Bearer …`）随会话配置发送给 runtime；runtime 的诊断会去掉认证头、cookie、会话 ID、查询值，但**会保留 URL 路径**，所以不要把凭据放进路径（**Documented**，[mcp.md L716-L725](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)）。

**三种 OAuth 归属模型**（**Documented**，[mcp.md L495-L540](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)）：

| 模型 | 怎么用 | 谁持有凭据/刷新 | 适用 |
|---|---|---|---|
| runtime 管理 · loopback | `session.rpc.mcp.oauth.login({ serverName })`（不带 redirect URI） | runtime（本地回调监听、PKCE、state 校验、持久化、刷新、重连） | 桌面应用 |
| runtime 管理 · 托管回调 | server 进入 `needs-auth` 后 `login({ serverName, redirectUri })`（HTTPS、无 query/fragment），把浏览器带到 `authorizationUrl`，回调后 `session.rpc.mcp.oauth.complete({ authorizationId, callbackUrl })` | runtime | Web 服务 |
| 宿主管理 | `mcp.onAuthRequest` 返回宿主获得的 access token | 你的应用 | 已有 OAuth 基础设施的平台 |

> 使用“托管回调”时**不要**同时注册宿主管理的 `onAuthRequest`（**Documented**，mcp.md L508）。被安装器“拥有”的 server 需要先 `session.mcp.oauth.prepareLogin` 获取一次性句柄（rpc.js L4298-L4306）。

**宿主管理 OAuth 的 SDK 内部流程（Verified）**：runtime 广播 `mcp.oauth_required` → `_handleBroadcastEvent` 若未注册 handler 只打印警告（[session.ts L1822-L1834](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1822-L1834)）→ [`_executeMcpAuthAndRespond`（L2162-L2195）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2162-L2195) 调用 handler，按以下规则归一化后调用 `session.mcp.oauth.handlePendingRequest`：

| handler 返回 | 发送 |
|---|---|
| `{ kind: "cancelled" }`、`null`/`undefined`、无效对象、handler 抛异常 | `{ kind: "cancelled" }` |
| 带非空 `accessToken` 的对象（可带 `tokenType`、`expiresIn`） | `{ ...result, kind: "token" }` |
| `{ kind: "runtimeRefresh" }` 且请求 `runtimeRefreshSupported === true` | `{ kind: "runtimeRefresh" }`（runtime 用已保存的 grant 非交互刷新） |
| `{ kind: "runtimeRefresh" }` 但请求不支持 | `{ kind: "cancelled" }` |

`McpAuthRequest`（[types.ts L2629-L2646](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2629-L2646)）包含 `serverName`、`serverUrl`、`reason`（`initial`/`refresh`/`reauth`/`upscope`）、`wwwAuthenticateParams`（`resourceMetadataUrl`、`scope`、`error`）、`resourceMetadata`（RFC 9728 原文）、`staticClientConfig`。注意 `McpAuthHandler`/`McpAuthRequest` 没有从包入口导出，可用 `NonNullable<SessionMcpOptions["onAuthRequest"]>` 推导（**Verified**，index.ts 导出清单）。

**Example**（节选自已类型检查的 [examples/mcp/src/remote-http.ts](examples/mcp/src/remote-http.ts)，`expectedOrigin`、`acquireAccessToken` 在该文件中定义）：

```ts
type McpAuthHandler = NonNullable<SessionMcpOptions["onAuthRequest"]>;
const onAuthRequest: McpAuthHandler = async (request) => {
    if (new URL(request.serverUrl).origin !== expectedOrigin) {
        return { kind: "cancelled" }; // 只把令牌交给自己配置的 server
    }
    if (request.reason === "refresh" && request.runtimeRefreshSupported === true) {
        return { kind: "runtimeRefresh" };
    }
    const token = await acquireAccessToken(request);
    return token
        ? { kind: "token", accessToken: token.accessToken, tokenType: "Bearer", expiresIn: token.expiresIn }
        : { kind: "cancelled" };
};
```

**其他远程能力**：动态短期请求头——订阅 `mcp.headers_refresh_required`，用 `session.rpc.mcp.headers.handlePendingHeadersRefreshRequest` 回答（rpc.js L4347）；`session.rpc.mcp.oauth.probe` 被动探测是否需要 OAuth（L4320）；`mcp.oauth_completed` / `mcp.oauth_recovery_completed` 事件报告终态（L15932/L15986）。runtime 侧 OAuth HTTP 期限只针对单个请求，没有整体的结算期限（**Documented**，mcp.md L542-L611）。

---

### 8.1.9 多服务器

- **命名与过滤**：每个 server 的工具都带 `<server>-` 前缀，用 `ToolSet.addMcp("<server>-<tool>")` 或 `mcp:*` 精确控制。
- **上下文成本**：`session.rpc.mcp.getToolTokenBreakdown()` 按 server/工具统计工具定义占用的 token；工具总数超过 `tools.search.deferThreshold`（默认 30）时 MCP 工具会被延迟到 tool search；对少量核心 server 设 `deferTools: "never"`，其余保持 `"auto"`（**Verified**）。
- **按会话启停**：`mcp.disabledServers` 只影响当前 create/resume 请求，不修改全局配置（**Documented**，mcp.md L219-L253）。
- **慢 server**：`moveLoadingToBackground()` 让 turn 先走；`session.mcp_server_status_changed` 监控 `failed`/`needs-auth`。
- **同名工具**：不同 server 的同名工具因前缀不同而不冲突；与内置/自定义工具重名时的处理 **Unknown**。

---

### 8.1.10 故障处理

| 症状 | 常见原因 | 处理 | 证据 |
|---|---|---|---|
| 工具不出现、日志无错误 | 命令路径错、无执行权限、缺依赖、工作目录错 | 先脱离 SDK 手工跑 `initialize`/`tools/list`；用绝对路径；设置 `workingDirectory` | **Documented**（[mcp-debugging.md L15-L160](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/mcp-debugging.md)） |
| server 在跑但没有工具 | `tools: []`；没实现 `tools/list`；`initialize`/`notifications/initialized` 握手失败 | 检查 `tools` 字段与握手 | **Documented** |
| 工具在但从不被调用 | 描述含糊、prompt 不明确、schema 无效、被延迟加载 | 改写 description；检查 tool search | **Documented** |
| `MCP error -32001: Request timed out` | server 慢 | 增大 `timeout`；优化 server；长任务发 progress | **Documented**（L192-L218） |
| JSON-RPC 解析错误 | server 把调试信息写到 stdout、BOM、非逐行消息 | 日志写 stderr；UTF-8 无 BOM；一行一个 JSON | **Documented**（L220-L244） |
| Windows 上 `npx` 启不来 | 需要 `cmd /c npx …` | 按文档改命令 | **Documented**（L301-L333） |
| `needs-auth` | 远程 server 需要 OAuth | 见 8.1.8 | **Verified**（状态枚举） |

**会话级 MCP 诊断**（**Documented**，[mcp.md L613-L725](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)）：创建/恢复会话时设置 `diagnostics: { sources: { mcp: { level: "debug" } } }`（级别 `error`/`warning`/`info`/`debug`/`trace`，默认 `off`），用 `session.rpc.diagnostics.read({ sources: ["mcp"], cursor, max, waitMs })` 长轮询读取；每会话最多保留 1,024 条/4 MiB，单条 16 KiB，单次读取默认 100、最大 500；`warning` 以上可能含 server stderr，`debug`/`trace` 可能含 MCP 载荷与工具参数——视为敏感数据，不要自动上传。`session.rpc.mcp.list()` 的 `host` 字段（Probe 中可见 `failedServers`、`needsAuthServers`、`pendingConnections`、`disabledServers`、`filteredServers`）也很适合做健康检查（**Verified (Probe 1.0.95)**）。

---

### 8.1.11 MCP Apps

`mcp.enableApps: true` 请求开启 MCP Apps（SEP-1865）UI 透传：只有当 runtime 的 `MCP_APPS` feature flag（或 `COPILOT_MCP_APPS=true`）也开启时，runtime 才给会话加 `mcp-apps` 能力、向 server 宣告 `extensions.io.modelcontextprotocol/ui` 扩展，并开放 `session.rpc.mcp.apps.{listTools, callTool, readResource, setHostContext, getHostContext, diagnose}`；否则静默丢弃，可通过 `session.capabilities.ui.mcpApps` 检测（**Verified**，[types.ts L4500-L4526](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4500-L4526)、[L1110-L1119](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1110-L1119)）。只有具备能渲染 `ui://` bundle 的 iframe 渲染器时才应开启，否则 server 会注册你无法显示的 UI 版工具。相关事件 `mcp_app.tool_call_complete`（L19349），`tool.execution_complete.result.uiResource` / `mcpResultMeta` 只给 UI、不给模型（**Verified**）。

---

### 8.1.12 Agent 专属 MCP Server

`CustomAgentConfig.mcpServers` 让某个自定义代理拥有自己的 server（[types.ts L2421-L2425](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2421-L2425)，**Verified**；**Documented**，[custom-agents.md L1190-L1216](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/custom-agents.md)）。SDK 用 `toWireCustomAgents` 对其做与会话级相同的 `workingDirectory → cwd` 转换。

```ts
export const dbAnalyst: CustomAgentConfig = {
    name: "db-analyst",
    description: "Analyzes database schemas and queries",
    prompt: "You are a database expert. Use the database MCP server to analyze schemas.",
    mcpServers: {
        database: { command: "npx", args: ["-y", "@modelcontextprotocol/server-postgres", "postgresql://localhost/mydb"] },
    },
};
```

**Limitations**：agent 专属 server 的启动时机（代理被选中/被 `task` 调用时，还是会话开始时）、它的工具在 `CustomAgentConfig.tools` 里的引用写法、是否也对主代理可见，均未文档化（**Unknown**）。示例 [agent-scoped-mcp.ts](examples/mcp/src/agent-scoped-mcp.ts) 因此不设置 `tools`，改用权限处理器只放行该 server，并提供 `AGENT_MODE=selected`（`agents.selected`）与默认的“由主代理委派”两种用法。

---

### 8.1.13 完整示例

| 文件 | 演示点 |
|---|---|
| [mcp-server/echo-server.mjs](examples/mcp/mcp-server/echo-server.mjs) | 零依赖 stdio server：`initialize`（协商 protocolVersion）、`ping`、`tools/list`、`tools/call`；工具 `echo`/`now`/`whoami`/`fail`，带 `readOnlyHint` 注解；`whoami` 回显 `COPILOT_AGENT_SESSION_ID` 与 `_meta`；日志只写 stderr。已用 stdin 手工测试，并在 Probe 中被 runtime 1.0.95 实际调用 |
| [src/stdio-client.ts](examples/mcp/src/stdio-client.ts) | `mcp.servers` + `ToolSet.addMcp("echo-…")` + 状态事件 + `startServer`/`listTools` + kind `mcp` 权限 + `onPreMcpToolCall` + `clientTurnId` + 诊断读取 |
| [src/remote-http.ts](examples/mcp/src/remote-http.ts) | 远程 HTTP server、环境变量里的 headers、`onAuthRequest`（origin 校验 / `runtimeRefresh` / 取消）、只批准只读工具 |
| [src/agent-scoped-mcp.ts](examples/mcp/src/agent-scoped-mcp.ts) | agent 专属 server、`subagent.*` 事件 |

核心接线（已类型检查）：

```ts
const session = await client.createSession({
    model: "gpt-5",
    mcp: {
        servers,
        disabledServers: ["docs"],
        onAuthRequest,
        oauthTokenStorage: "in-memory",
    },
    tools: { availableTools: new ToolSet().addMcp("filesystem-read_file").addMcp("filesystem-list_directory") },
    diagnostics: { sources: { mcp: { level: "debug" } } },
});
await session.rpc.mcp.startServer({ serverName: "filesystem" });
const status = await session.rpc.mcp.list();
const live = await session.rpc.mcp.listTools({ serverName: "filesystem" });
const cost = await session.rpc.mcp.getToolTokenBreakdown();
```

---

## 8.2 自定义工具

自定义工具的定义、注册、调用链与权限细节见 [06-tool-system.md §4.1](06-tool-system.md#41-工具架构)。本节聚焦“怎么写出生产级的 handler”。

### 8.2.1 定义与 JSON Schema

**What**：`defineTool(name, { description, parameters, handler, ... })`。`parameters` 可以是 Zod schema（推荐：类型推断 + 运行时校验同源），也可以是原始 JSON Schema 对象，或省略（无参数）（**Verified**，[types.ts L893-L965](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L893-L965)；**Documented**，[README L1275](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1275)）。

**How**

- **Zod**：SDK 调用 schema 的 `toJSONSchema()`（[schema.ts L16-L20](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/schema.ts#L16-L20)）。需要 zod v4（SDK 自身依赖 `zod 4.6.7`）；zod 4 输出 draft 2020-12 Schema，并为 `z.object` 加 `additionalProperties: false`（**Verified**，本地 zod 4.4.3 运行）。
- **原始 JSON Schema**：原样发送；handler 参数类型需要自己给出：`defineTool<{ a: number; b: number }>("add", { parameters: {...}, handler: ({ a, b }) => ... })`。Probe 中的 `add` 工具就是这种写法，schema 原样出现在模型请求里（**Verified (Probe 1.0.95)**）。
- **描述就是文档**：工具 `description` 与每个属性的 `description` 是模型唯一能看到的说明；写清用途、单位、取值范围、示例和“什么时候不要用”。
- **保持扁平、可枚举**：能用 `enum` 就不用自由文本；限定字符串长度、数字范围。schema 越大，每次请求消耗的 token 越多。

### 8.2.2 参数校验：到底谁在校验？

| 层 | 是否按 schema 校验参数 | 证据 |
|---|---|---|
| 模型提供方 | 取决于提供方与是否启用严格模式；不能依赖 | **Unknown** |
| runtime 1.0.95 | **否**：声明 `count: number` + `additionalProperties: false` 的工具收到 `{"count":"not-a-number"}`，handler 照常执行 | **Verified (Probe 1.0.95)**（probe6 `BADARGS`） |
| runtime 1.0.116-5 | 未知 | **Unknown** |
| SDK | **否**：`handler(args, invocation)` 直接传事件里的原始参数，不调用 `parse` | **Verified**（[session.ts L1993-L1999](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1993-L1999)） |
| 你的 handler | **必须** | — |

由此带来的两个陷阱：（1）handler 参数的 TypeScript 类型（Zod 的 output 类型）只是“承诺”，实际可能是任何 JSON；（2）`.default()`、`.transform()`、`z.coerce` 都不会自动生效。**Best Practice**：handler 第一行 `safeParse`，失败时返回带具体字段错误的 `failure` 结果（模型会据此修正参数再调用）；仅当参数错误代表程序缺陷时才 `parse` 抛异常。

```ts
handler: async (args): Promise<ToolResultObject> => {
    const parsed = CalculatorArgs.safeParse(args); // SDK 与 runtime 都不替你校验
    if (!parsed.success) {
        const issues = parsed.error.issues
            .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
            .join("; ");
        return { textResultForLlm: `Invalid arguments: ${issues}`, resultType: "failure", error: issues };
    }
    // ... 只使用 parsed.data
}
```

（片段：摘自已类型检查的 [calculator.ts](examples/custom-tools/src/calculator.ts)。）

### 8.2.3 Handler：异步、并发与上下文

- **异步**：handler 可以返回值或 Promise（[types.ts L871-L874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L871-L874)）。
- **并发**：同一模型响应中的多个调用、以及多个子代理的调用，会在同一个 Node 进程里并发执行，SDK 不排队（[06 §4.1.6](06-tool-system.md#416-并行与并发)）。共享资源要自己加锁；状态以 `invocation.sessionId` 为键。
- **上下文**：`invocation` 提供 `sessionId`、`toolCallId`、`requestId`、`agentId`（子代理来源）、`traceparent`/`tracestate`（可接入 OpenTelemetry，见 [15-observability.md](15-observability.md)）、`signal`、`reportProgress`。
- **不要阻塞事件循环**：in-process runtime 会把回调封送到 JS 线程（**Documented**，in-process-runtime.md L41），长时间的同步 CPU 计算会拖住所有 JSON-RPC 往来（**Inferred**）；CPU 密集任务放进 worker thread。

### 8.2.4 结果与错误

| 返回 | 适用 | 模型看到 | 证据 |
|---|---|---|---|
| `string` | 简单文本 | 原文 | **Verified** |
| 普通对象/数组 | 结构化数据 | `JSON.stringify` 后的文本 | **Verified** |
| `{ textResultForLlm, resultType: "success", toolTelemetry? }` | 需要遥测或精确控制文本 | `textResultForLlm` | **Verified** |
| `{ resultType: "failure", textResultForLlm, error? }` | 可恢复错误（参数错、找不到、上游 4xx） | 你写的说明 | **Documented**（README L1277-L1326） |
| `{ resultType: "timeout", ... }` | 你自己的超时 | 你写的说明 | **Verified**（类型） |
| `{ resultType: "rejected" \| "denied", ... }` | 语义未文档化；建议策略拒绝也用 `failure` 写清原因 | **Unknown** | — |
| `binaryResultsForLlm: [{ type: "image", mimeType, data }]` | 截图、图表 | 仅当模型视觉能力已知为 `true` 时随消息转发（Probe：作为 tool message 之后的额外 user 消息 `image_url`） | **Verified (Probe 1.0.95)** |
| `convertMcpCallToolResult(result)` | 封装“返回 MCP CallToolResult 的库” | 文本 + 图片/资源 | **Verified**（[types.ts L768-L820](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L768-L820)） |
| `throw` | 程序缺陷 | 仅 `Tool execution failed` | **Verified (Probe 1.0.95)** |

```ts
export const legacySearch = defineTool("legacy_search", {
    description: "Search the legacy knowledge base",
    parameters: z.object({ query: z.string().min(1) }),
    handler: async (raw, invocation): Promise<ToolResultObject> => {
        const { query } = z.object({ query: z.string().min(1) }).parse(raw);
        return convertMcpCallToolResult(await callLegacyMcpStyleApi(query, invocation.signal));
    },
});
```

大输出会被 runtime 落盘并只给模型引用（`tools.largeOutput`，[06 §4.1.15](06-tool-system.md#4115-大输出溢出large-output-spill)）；如果结果本身就是精心裁剪过的摘要，可设 `skipLargeOutputProcessing: true`。

### 8.2.5 超时与取消

SDK 不给自定义工具设超时；runtime 1.0.95 有 `client_tool_timeout` 之类的错误码，但时长未文档化（**Verified (Artifact 1.0.95)** / **Unknown**）。因此每个可能变慢的 handler 都应自带期限，并尊重 `invocation.signal`（runtime 完成该请求、会话断开、handler 结束时 abort，**Verified**，[session.ts L1792-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1792-L1800)、L1546-L1576、L2080-L2085）。

两种写法：

1. 下游 API 支持 `AbortSignal`：`AbortSignal.any([invocation.signal, AbortSignal.timeout(ms)])`（见 [06 §4.1.7](06-tool-system.md#417-超时) 与 [http-api.ts](examples/custom-tools/src/http-api.ts)）。
2. 通用的 `Promise.race` 期限包装（已类型检查）：

```ts
const TIMEOUT = Symbol("timeout");

export async function withDeadline<T>(
    invocation: ToolInvocation,
    ms: number,
    work: (signal: AbortSignal) => Promise<T>
): Promise<{ ok: true; value: T } | { ok: false; reason: "timeout" | "cancelled" }> {
    const controller = new AbortController();
    const onAbort = () => controller.abort(invocation.signal?.reason);
    invocation.signal?.addEventListener("abort", onAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), ms);
    });
    try {
        const outcome = await Promise.race([work(controller.signal), deadline]);
        if (outcome === TIMEOUT) {
            controller.abort(new Error(`deadline of ${ms} ms exceeded`)); // 通知下游停止
            return { ok: false, reason: "timeout" };
        }
        return { ok: true, value: outcome };
    } catch (error) {
        if (invocation.signal?.aborted) {
            return { ok: false, reason: "cancelled" };
        }
        throw error;
    } finally {
        clearTimeout(timer);
        invocation.signal?.removeEventListener("abort", onAbort);
    }
}
```

`Promise.race` 只是“不再等待”；真正停止工作要靠把 `signal` 传进下游（`fetch`、`child_process`、数据库驱动）。不接受 signal 的库（如 Playwright）要依赖它自己的超时选项，见 [browser-tool.ts 的 `abortable()`](examples/custom-tools/src/browser-tool.ts)。

### 8.2.6 安全

| 威胁 | 对策 | 本书示例 |
|---|---|---|
| 参数畸形、超长 | handler 内 `safeParse`；限制字符串长度、数量范围 | 三个示例全部 |
| 代码注入 | 绝不 `eval`/`new Function`/`vm`；自己解析 | `calculator.ts` 的递归下降解析器 + `Object.hasOwn` 防原型链名 |
| 命令注入 | 不把参数拼进 shell；用 `execFile` + 参数数组 + 命令白名单 | — |
| 路径穿越 | `resolve` 后校验仍在根目录内 | `run.ts` 的 `isInside()` |
| SSRF | host 白名单、https-only、禁止 URL 内嵌凭据、DNS 解析后拒绝私网/保留地址、手动重定向并逐跳复核、浏览器内 `context.route` 拦截；注意 DNS rebinding 窗口，生产环境配出口代理或 `permissions.sandbox` 网络策略 | `http-api.ts`、`browser-tool.ts` |
| 资源耗尽 | 超时、响应大小上限、每会话串行化、限流 | `http-api.ts`（256 KiB、10 s）、`browser-tool.ts` |
| 秘密泄露 | 秘密由应用按 host 注入，模型既不提供也看不到；不写进 `textResultForLlm`；异常消息虽不会给模型，但会进日志——要脱敏 | `http-api.ts` 的 `authorizationForHost` |
| 工具输出中的提示注入 | 把网页/文档内容当数据而非指令；读取不可信内容后，涉及副作用的工具要求人工确认 | `run.ts`：shell 逐条询问 |
| 过度授权 | `availableTools` 最小化；agent 级 `tools`；权限处理器逐工具判定；`skipPermission` 只给纯函数（它跳过提示，但生成类型注释写明 “unless a deny rule matches”，见 [session-events.ts L13781](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13781)） | `run.ts`、`calculator.ts` |
| 审计绕过 | 审计型 `onPreToolUse` 返回 `undefined`；1.0.95 中返回 `allow` 会跳过 `permissions.onRequest`；hook 抛错会被 SDK 吞掉并按默认流程继续 | `run.ts` |
| 多租户串扰 | 状态与浏览器上下文按 `sessionId` 隔离；服务端用 `mode: "empty"` + 显式 `availableTools` + 会话级 `github.token` | `browser-tool.ts` |

### 8.2.7 示例一：安全计算器

完整代码：[examples/custom-tools/src/calculator.ts](examples/custom-tools/src/calculator.ts)。

**设计**：tokenizer（数字、标识符、`+ - * / % ^`、`**` 视为 `^`、括号、逗号）→ 递归下降解析（`expression → term → unary → power → primary`，`^` 右结合，`-2^2 = -4`）→ 常量 `pi`/`e` 与白名单函数（`sqrt`、`abs`、三角函数、`ln`、`log10`、`exp`、取整、`min`/`max`/`pow`）。限制：表达式 ≤500 字符、≤256 个 token、嵌套 ≤32 层、结果必须是有限数、除零报错。工具声明 `skipPermission: true`、`idempotent: true`、`defer: "never"`：它是纯函数，没有 I/O。

**本地验证**（**Verified**，在本地 Node 中直接运行求值器与 handler）：

| 输入 | 结果 |
|---|---|
| `2 * (3 + 4) ^ 2 / sqrt(16)` | `24.5` |
| `-2^2` / `2^3^2` / `2**10` | `-4` / `512` / `1024` |
| `max(1, 5, 3) + min(4, 2)` | `7` |
| `1/0` | failure：`Division by zero` |
| `constructor(1)` | failure：`Unknown function 'constructor'` |
| 40 层括号 | failure：`nested deeper than 32 levels` |
| `{ expression: "" }` | failure：`Invalid arguments: expression: Too small ...` |

```ts
export const calculatorTool = defineTool("calculator", {
    title: "Calculator",
    description:
        "Evaluate an arithmetic expression exactly and safely. Use it instead of mental arithmetic " +
        "for any non-trivial calculation.",
    parameters: CalculatorArgs,
    skipPermission: true,
    idempotent: true,
    defer: "never",
    handler: async (args): Promise<ToolResultObject> => {
        const parsed = CalculatorArgs.safeParse(args);
        if (!parsed.success) { /* failure，见 8.2.2 */ }
        try {
            const raw = evaluate(parsed.data.expression);
            const value = parsed.data.precision === undefined ? raw : Number(raw.toFixed(parsed.data.precision));
            return { textResultForLlm: `${parsed.data.expression} = ${value}`, resultType: "success" };
        } catch (error) {
            if (error instanceof CalculatorError) {
                return { textResultForLlm: `Cannot evaluate: ${error.message}`, resultType: "failure", error: error.message };
            }
            throw error; // 真正的缺陷：模型只看到 "Tool execution failed"
        }
    },
});
```

（上面为节选，省略号处见完整文件；完整文件已类型检查。）

### 8.2.8 示例二：HTTP API 工具

完整代码：[examples/custom-tools/src/http-api.ts](examples/custom-tools/src/http-api.ts)。

```mermaid
flowchart LR
    A["args"] --> V["safeParse"] --> P["assertUrlAllowed<br/>scheme · 凭据 · host 白名单 · DNS 私网检查"]
    P --> F["fetch(redirect: manual)<br/>signal = any(invocation.signal, timeout)"]
    F -- "3xx" --> P
    F --> C["content-type 检查"] --> R["readCapped(maxBytes)"] --> O["JSON: url, status, contentType, bytes, truncated, body"]
    P -.->|UrlPolicyError| X["failure"]
    F -.->|timeout| T["resultType: timeout"]
```

**本地验证**（**Verified**：在本地起 HTTP server，临时关闭私网检查后运行 handler；私网检查本身另行测试）：

| 场景 | 结果 |
|---|---|
| `/json` | success，`{"ok":true}` |
| 500 KB 文本，上限 1000 B | success，`bytes: 1000, truncated: true` |
| 302 → 同 host | 跟随，success；handler 调用 `reportProgress("Following redirect …")`（在真实会话中表现为 `tool.execution_progress` 事件） |
| 302 → 非白名单 host | failure：`Host evil.example.net is not on the allowlist` |
| 重定向循环 | failure：`Too many redirects (more than 3)` |
| `image/png` | failure：不支持的 content type |
| 慢响应（3 s，超时 1 s） | `resultType: "timeout"` |
| HTTP 404 | failure，正文仍返回给模型 |
| `https://127.0.0.1/` / `169.254.169.254` / `::ffff:7f00:1` | 拒绝：私网或保留地址 |

关键片段：

```ts
const timeout = AbortSignal.timeout(settings.timeoutMs);
const signal = invocation.signal ? AbortSignal.any([invocation.signal, timeout]) : timeout;
try {
    const { response, finalUrl } = await fetchWithPolicy(parsed.data.url, settings, signal, invocation);
    // ... content-type 检查、readCapped、组装 payload
} catch (error) {
    if (error instanceof UrlPolicyError) return failure(`Blocked by URL policy: ${error.message}`);
    if (timeout.aborted) return failure(`Request timed out after ${settings.timeoutMs} ms`, "timeout");
    if (invocation.signal?.aborted) return failure("The tool call was cancelled");
    return failure(`Network error: ${message.slice(0, 200)}`);
}
```

（节选；`failure`、`fetchWithPolicy`、`readCapped` 的完整实现见文件。）

### 8.2.9 示例三：Playwright 浏览器工具

完整代码：[examples/custom-tools/src/browser-tool.ts](examples/custom-tools/src/browser-tool.ts)。

**设计**

- `BrowserPool`：惰性启动**一个**共享 Chromium；每个 Copilot 会话（`invocation.sessionId`）一个 `BrowserContext` + `Page`；同一会话的操作通过 Promise 链串行化（runtime 可能并发调用 handler）；`closeSession()`/`shutdown()` 负责回收。
- 三个工具：`page_navigate`（导航，返回 status/finalUrl/title）、`page_extract_text`（`innerText` + 字符上限）、`page_screenshot`（PNG，经 `binaryResultsForLlm` 返回）。没有使用 `browser_*` 名称，避免与内置/插件提供的浏览器工具在新版 runtime 中撞名。
- 安全：顶层导航先过 `assertUrlAllowed`；`context.route("**/*")` 拦截所有非白名单 https 请求（子资源、XHR、重定向）；禁用下载与 service worker。
- 取消：Playwright 不接受 `AbortSignal`，用 `abortable()` 在 signal abort 时提前返回，同时依赖 `page.setDefaultTimeout()` 结束底层操作。

```ts
const screenshot = defineTool("page_screenshot", {
    title: "Screenshot the page",
    description:
        "Take a PNG screenshot of the current page and attach it as an image. The image reaches the " +
        "model only when the selected model supports vision.",
    parameters: ScreenshotArgs,
    idempotent: true,
    handler: async (args, invocation): Promise<ToolResultObject> => {
        // ... safeParse
        const { url, png } = await abortable(
            pool.withPage(invocation.sessionId, async (page) => ({
                url: page.url(),
                png: await page.screenshot({ type: "png", fullPage: parsed.data.fullPage ?? false }),
            })),
            invocation.signal
        );
        return {
            textResultForLlm: `Screenshot of ${url} (${png.byteLength} bytes, PNG) is attached as an image.`,
            resultType: "success",
            binaryResultsForLlm: [{ type: "image", mimeType: "image/png", data: png.toString("base64"), description: `Screenshot of ${url}` }],
        };
    },
});
```

（节选：省略了参数校验与错误处理；完整文件已类型检查。）

**视觉能力的坑**（**Verified (Probe 1.0.95)**）：自定义工具返回的图片在模型视觉能力未知时**不会**转发给模型；声明 `vision: true` 后，runtime 在 tool message 之后追加一条包含文字与 `image_url` 的 user 消息。Copilot 托管模型的能力由 runtime 知晓；BYOK 模型需要 `inference.capabilities: { supports: { vision: true } }`（示例 `run.ts` 用 `BYOK_VISION=1` 打开）。所以截图工具的 `textResultForLlm` 本身也要有信息量。

**验证状态**：类型检查通过；研究环境没有安装 Playwright 浏览器，未做端到端运行（**Unknown**：实际渲染与路由拦截行为需在有浏览器的环境中验证）。

**会话接线**（[run.ts](examples/custom-tools/src/run.ts)，已类型检查）：`availableTools` 只开放 `view/glob/grep` 与 shell 系列加全部自定义工具；权限处理器自动批准本应用的 `custom-tool`、shell 逐条询问人工（非 TTY 默认拒绝）、`read` 限定在工作目录、其余一律拒绝，`managedApprovalRequired` 一律问人；`onPreToolUse` 只审计并返回 `undefined`；启动时用 `client.rpc.tools.list({ model })` 检查自定义工具名是否与内置工具冲突。

---

## 8.3 MCP 与自定义工具怎么选

| 维度 | 自定义工具（`defineTool`） | MCP server |
|---|---|---|
| 执行位置 | 你的应用进程（即便 runtime 在远端） | runtime 主机上的子进程，或远程服务 |
| 访问应用状态 | 直接（闭包、DI、数据库连接池） | 只能通过 server 自己的通道 |
| 语言/生态 | TypeScript/Node | 任意语言；可直接复用现成 server |
| 隔离 | 与应用同进程（一个 bug 可能拖垮应用） | 进程/网络隔离；本地 stdio server 可放进沙箱（`permissions.sandbox.sandboxMcpServers: true`，**Documented**，[mcp.md L306-L322](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)；远程 HTTP/SSE server 从不沙箱化，**Verified (Artifact 1.0.95)**，`copilot help sandbox`） |
| 权限 kind | `custom-tool`（可 `skipPermission`） | `mcp`（`readOnlyHint` 在 1.0.95 免提示） |
| 认证 | 应用自己管理凭据 | headers / OAuth（runtime 或宿主管理） |
| 复用 | 仅本应用 | 同一 server 可供 CLI、IDE、多个应用 |
| 动态变化 | `session.setTools()` | server 发 `tools/list_changed` |
| UI 能力 | 无 | MCP Apps（`enableApps`） |
| 观测 | `external_tool.*` + `tool.execution_*`，handler 内自由埋点 | `tool.execution_*`（带 `mcpServerName`）+ 会话级 MCP 诊断 |
| 延迟 | 一次本地回调 | 多一次 JSON-RPC（stdio）或网络往返 |
| 多租户 | 按 `sessionId` 隔离状态即可 | 每会话一组 server 进程（stdio），注意资源；远程 server 需要按会话/用户鉴权 |
| 部署 | 随应用发布 | 需要在 runtime 主机安装命令或部署远程服务 |

**经验法则**：需要应用内部状态、要求低延迟、或只给这个应用用 → 自定义工具；已有成熟 server、需要语言/进程隔离、或要被多个宿主共享 → MCP；两者都可以时，优先让“副作用小、数据敏感”的能力留在应用内的自定义工具里，便于在一个地方做校验、审计与授权。

---

## 本章源码索引

| 主题 | 位置 |
|---|---|
| MCP 配置类型 | [types.ts L2322-L2389](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2322-L2389) |
| `CustomAgentConfig.mcpServers` | [types.ts L2398-L2457](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2398-L2457) |
| MCP OAuth 类型 | [types.ts L2604-L2680](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2604-L2680) |
| `SessionMcpOptions` | [types.ts L4492-L4551](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4492-L4551) |
| `PreMcpToolCall` hook 类型 | [types.ts L1908-L1943](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1908-L1943) |
| `clientTurnId` | [types.ts L3428-L3437](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3428-L3437) |
| `toWireMcpServers` / `toWireCustomAgents` / mcp 载荷 | [client.ts L616-L666](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L616-L666)、[L2810-L2821](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2810-L2821) |
| `mcp.oauth_required` 处理 | [session.ts L1822-L1834](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1822-L1834)、[L2162-L2195](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2162-L2195) |
| 自定义工具执行 | [session.ts L1917-L2095](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2095) |
| `convertMcpCallToolResult` | [types.ts L768-L820](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L768-L820) |
| MCP 事件 | [session-events.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts) L15666–L19349（见 [appendix-session-events.md](appendix-session-events.md)） |
| `session.mcp.*` / `mcp.*` RPC | 已发布 `dist/generated/rpc.js`（2.0.3-preview.5）L1206–L1346、L4161–L4440（见 [appendix-rpc-methods.md](appendix-rpc-methods.md)） |
| 文档 | [features/mcp.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)、[troubleshooting/mcp-debugging.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/mcp-debugging.md)、[hooks/pre-mcp-tool-call.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/hooks/pre-mcp-tool-call.md)、[features/custom-agents.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/custom-agents.md)、[nodejs/README.md（Tools）](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1218-L1460) |
| 示例 | [examples/mcp/](examples/mcp/)、[examples/custom-tools/](examples/custom-tools/) |

## 待确认问题

1. runtime 1.0.116-5 是否在 `tools/call` 的 `_meta` 中发送 `com.github.copilot/toolCallId` 与 `com.github.copilot/turnId`（文档说会，1.0.95 实测没有）？
2. MCP 工具带 `readOnlyHint: true` 时免权限提示的规则在 v2 runtime 上是否仍成立？`permissions.mode: "manual"` 下是否也如此？
3. MCP server `timeout` 的默认值；工具调用超时与 server 生命周期协商超时分别是多少？
4. `envValueMode: "indirect"` 的确切语义；SDK 固定 `direct` 是否意味着无法引用宿主环境变量？
5. 文档中的 `oauthClientId` / `oauthScopes` / `oauthPublicClient` / `oauthGrantType` 在 runtime 1.0.116-5 上是否被接受？Node 类型何时补齐？
6. agent 专属 MCP server 的启动时机、其工具在 `CustomAgentConfig.tools` 中的引用写法、是否对主代理可见。
7. MCP 工具名在含非法字符或 server 名含 `-` 时的规范化规则；与内置/自定义工具重名时的处理。
8. 工作区 `.mcp.json` / `.github/mcp.json` 在 SDK 会话中的发现是否由 `enableConfigDiscovery` 控制。
9. `session.mcp.list()` host 信息中 `mcp3pEnabled` 的确切语义与控制方式。
10. 自定义工具参数在 v2 runtime 上是否会被按 JSON Schema 校验（1.0.95 不会）。
11. `resultType: "rejected"` / `"denied"` 由自定义工具返回时，runtime 与模型如何对待。
12. Playwright 浏览器示例在真实浏览器环境中的端到端行为（研究环境未安装浏览器）。
