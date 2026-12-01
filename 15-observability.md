# 15 · 可观测性：日志、事件追踪、用量与 OpenTelemetry（Part 13）

> **版本基线**：仓库 `microsoft/copilot-sdk`，固定 Commit [`bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`](https://github.com/microsoft/copilot-sdk/tree/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1)（SDK `2.0.3-preview.5`，Runtime `1.0.116-5`，协议 4）。
> **证据标签**：**Verified**（固定 Commit 源码，附行号）、**Verified (Probe 1.0.95)**（本地 Runtime 1.0.95 / 协议 3 实测，1.0.116-5 可能不同）、**Verified (Artifact 1.0.95)**（1.0.95 制品或其 `copilot help` 输出中的文本，只证明名称/说明存在）、**Documented**、**Inferred**、**Unknown**、**Unsupported**。
> **配套示例**：[`examples/streaming/`](./examples/streaming/README.md) 中的 [`event-recorder.ts`](./examples/streaming/src/event-recorder.ts)（JSONL 事件黑匣子 + 用量聚合 + 工具时间线）与 [`otel.ts`](./examples/streaming/src/otel.ts)（runtime OTel 导出 + 应用侧 trace 关联）。会话事件的语义与顺序见 [05-session-context.md](./05-session-context.md) §3.3。

## 13.0 导读：六个问题的速答

| 问题 | 最短路径 | 关键 API / 信号 | 详见 |
|---|---|---|---|
| 如何追踪一次完整的 Agent 请求？ | 打开 `observability.telemetry` 让 runtime 导出 `invoke_agent → chat / execute_tool` span；用 `onGetTraceContext` 把它挂到你的请求 span 下；事件侧用 `messageId`/`clientTurnId`/`turnId`/`toolCallId`/`apiCallId` 串起来 | `observability.telemetry`、`onGetTraceContext`、`ToolInvocation.traceparent` | §13.8、§13.12-1 |
| 如何查看工具调用？ | 订阅 `tool.execution_start/progress/complete`、`tool.shell_output`、`permission.*`、`external_tool.*`；或注册 `hooks.handlers.onPreToolUse/onPostToolUse/onPostToolUseFailure`；OTel 里看 `execute_tool <tool>` span | 事件 + hooks + OTel | §13.6 |
| 如何定位 runtime 错误？ | `session.error`（`errorType`/`errorCode`/`statusCode`/`providerCallId`）、`sendAndWait` 拒绝时的 `error.data`、`model.call_failure`；runtime 进程日志 `$COPILOT_HOME/logs/process-*.log`；子进程模式下的 `[CLI subprocess]` stderr | 事件 + 日志 | §13.3、§13.10 |
| 如何查看模型用量？ | 实时：`assistant.usage`、`session.usage_info`；累计：`session.rpc.usage.getMetrics()`；价格：`client.rpc.models.list()`；配额：`client.rpc.account.getQuota()`；预算：`execution.limits` | 事件 + RPC | §13.7 |
| 如何记录 session events？ | `events.onEvent`（在 create/resume RPC 之前注册）写 JSONL；事后用 `getEvents()` 补齐持久化事件 | `events.onEvent`、`getEvents()` | §13.5 |
| 如何接入外部可观测平台？ | runtime 通过 OTLP/HTTP 发到 OpenTelemetry Collector，再分发到 Jaeger / Tempo / Azure Monitor / Grafana 等；事件 JSONL 进日志平台 | `TelemetryConfig` + Collector | §13.11 |

### 八要素速览（What / Why / How / Internals / Limitations / Best Practices / Example / Source）

| 主题 | What | Why | How | Internals | Limitations | Best Practices | Example | Source |
|---|---|---|---|---|---|---|---|---|
| SDK 日志 §13.2 | `observability.logLevel` | 打开 runtime 调试输出 | `logLevel: "debug"` | 映射为 `--log-level`；SDK 自身 `[copilot-sdk]` 行极少 | 无 RPC 报文追踪；附着 runtime 不可设 | 收集进程 stderr | §13.4 | client.ts L1165-L1177、L4624-L4628 |
| Runtime 日志 §13.3 | 进程日志文件 + stderr | 定位 runtime 内部错误 | coding-agent 默认开启；`--log-dir` | `COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1`；`[CLI subprocess]` 转发 | 进程内日志去向未知 | 排障用子进程模式 | §13.4 | client.ts L4592-L4594、L4765-L4775 |
| 事件追踪 §13.5 | 全量会话事件 JSONL | 可回放的黑匣子 | `events.onEvent` + `getEvents()` | 通知同步分发；ephemeral 不落盘 | 无背压；含敏感数据 | 同步记录器、脱敏、截断、bigint 处理 | `event-recorder.ts` | types.ts L4598-L4607 |
| 工具追踪 §13.6 | 工具生命周期 | 审计与性能 | `tool.*`、`permission.*`、hooks、`execute_tool` span | SDK 工具走 `external_tool.*` | post hook 不覆盖 rejected/denied/timeout | 以 `tool.execution_complete` 为准 | §13.6 代码 | session-events.ts L10709-L11111 |
| 用量与成本 §13.7 | token、AI Credits、配额、预算 | 成本控制 | `assistant.usage`、`usage.getMetrics()`、`execution.limits` | 每次 API 调用一条 usage；累计在 runtime 账本 | `cost` 实验性；usage 事件不回放 | 实时用事件、对账用 RPC | §13.7 代码 | session-events.ts L9632-L10039 |
| OpenTelemetry §13.8 | runtime 导出 traces/metrics | 分布式追踪 | `observability.telemetry` + `onGetTraceContext` | 映射为 `COPILOT_OTEL_*`/`OTEL_*` 环境变量；traceparent 随 RPC 传递 | 仅 OTLP/HTTP 与文件；附着 runtime 不可设 | 务必 `await client.stop()` 刷新 | `otel.ts` | client.ts L4595-L4609 |
| MCP 诊断 §13.9 | 会话级 MCP 诊断缓冲 | 排查 MCP 连接/协议 | `diagnostics` + `rpc.diagnostics.read` | 有界内存缓冲、游标读取 | 1 024 条 / 4 MiB；内容敏感 | 只在排障时开启 | §13.9 代码 | types.ts L2967-L2976 |
| 错误诊断 §13.10 | 错误面与定位流程 | 快速归因 | `session.error`、`error.data`、日志 | `errorType`/`errorCode` 分类 | `errorCode` 可扩展 | 按 code 分支，不匹配文本 | §13.10.2 代码 | session-events.ts L2969-L3034 |
| 外部平台 §13.11 | Collector → 各后端 | 统一看板与告警 | OTLP/HTTP → Collector | runtime 原生 OTLP 导出器 | 无 gRPC；TLS 配置需注意 | Collector 侧脱敏与批处理 | Collector YAML | `copilot help monitoring` |

---

## 13.1 信号全景：谁产生、在哪里看

```mermaid
flowchart LR
    subgraph App["你的 Node.js 进程"]
        SDK["Copilot SDK<br/>[copilot-sdk] 调试行（极少）<br/>console.warn/error（投递失败等）"]
        L["events.onEvent / session.on<br/>→ JSONL / 日志平台"]
        H["hooks.handlers<br/>(onPreToolUse …)"]
        AppOtel["应用自己的 OTel SDK（可选）<br/>→ onGetTraceContext"]
    end
    subgraph RT["Copilot runtime（进程内 / 子进程 / TCP）"]
        Ev["会话事件 session.event<br/>+ events.jsonl"]
        Log["进程日志<br/>$COPILOT_HOME/logs/process-*.log<br/>+ stderr"]
        Otel["OTel：traces + metrics<br/>(invoke_agent / chat / execute_tool, gen_ai.*)"]
        Diag["MCP 诊断缓冲<br/>(session.rpc.diagnostics)"]
        Use["用量账本<br/>(session.rpc.usage.getMetrics)"]
    end
    Ev -->|"通知"| L
    Ev -->|"hooks.invoke 请求"| H
    Log -->|"子进程: [CLI subprocess] 前缀转发"| SDK
    AppOtel -->|"traceparent/tracestate<br/>(create/resume/send)"| Otel
    Otel -->|"OTLP/HTTP 或 JSONL 文件"| Col["OTel Collector / 文件"]
    Col --> Backends["Jaeger · Tempo/Grafana · Azure Monitor · Datadog …"]
    Otel -.->|"execute_tool 上下文<br/>ToolInvocation.traceparent"| AppOtel
```

| 通道 | 生产者 | 内容 | 如何开启 | 证据 |
|---|---|---|---|---|
| SDK 调试行 `[copilot-sdk] …` | SDK | 仅 `stop()` 阶段计时、stdin 管道错误等少数几处 | `observability.logLevel: "debug" \| "all"` | **Verified** [client.ts L1165-L1177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1165-L1177) |
| runtime stderr 转发 `[CLI subprocess] …` | runtime（子进程模式） | runtime 写到 stderr 的全部内容 | 使用 `forSpawnedStdio` / `forSpawnedTcp`（始终转发） | **Verified** [client.ts L4765-L4775](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4765-L4775) |
| runtime 进程日志文件 | runtime | 脱敏的 `process-<timestamp>-<pid>.log` | `"coding-agent"` 模式下 SDK 自动设置 `COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1` | **Verified** [client.ts L4592-L4594](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4592-L4594)；**Documented** [debugging.md L123-L132](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md) |
| 会话事件 | runtime | 159 种业务级事件（消息、工具、权限、用量、错误……） | `session.on` / `events.onEvent` | **Verified**（[appendix-session-events.md](./appendix-session-events.md)） |
| 持久化事件日志 | runtime | `session-state/<id>/events.jsonl` | 默认 | **Documented**（[05 章 §3.1.4](./05-session-context.md)） |
| Hooks | runtime → SDK 回调 | 工具前后、提示提交、会话开始/结束、错误、子代理 | `hooks.handlers` | **Verified** [types.ts L2249-L2320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2249-L2320) |
| OpenTelemetry | runtime | traces + metrics（GenAI 语义约定） | `observability.telemetry` | **Verified** [client.ts L4595-L4609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4595-L4609) |
| 用量 RPC | runtime | 会话累计、上下文构成、模型价格、账户配额 | 按需调用 | **Documented** [usage-and-billing.md L8-L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md) |
| MCP 诊断 | runtime | MCP 生命周期、协议、HTTP、stderr 记录（有界内存缓冲） | `diagnostics` 会话选项 + `session.rpc.diagnostics.read` | **Verified** [types.ts L2967-L2976](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2967-L2976)；**Documented** [mcp.md L613-L725](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md) |
| 调试包 | runtime | 会话日志打包（默认脱敏） | `session.rpc.debug.collectLogs(...)`（实验性） | **Verified**（dist rpc.js L4824）；**Documented** [compatibility.md L166](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md) |
| GitHub 一方遥测 | runtime → GitHub | 内部会话遥测（与 OTel 无关） | 会话 `github.telemetryEnabled`；客户端 `github.onTelemetry` 可接收转发（实验性） | **Verified** [types.ts L4282-L4290](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4282-L4290)、[L3800-L3810](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3800-L3810) |
| 宿主文件日志 | runtime 日志器 | 经 runtime 秘密过滤后写入宿主授予的文件 | `client.rpc.logging.file.open/write/flush/close` + `secrets.filter` | **Verified** 官方示例 [file-logging.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs) |

---

## 13.2 SDK 日志

**What**：`observability.logLevel?: "none" | "error" | "warning" | "info" | "debug" | "all"`（[types.ts L3742-L3754](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3742-L3754)）。省略时 runtime 使用自己的默认值（当前为 `info`）。**Verified**

**How it works**（**Verified**）：
- 它首先是 **runtime 的日志级别**：子进程模式下追加 `--log-level <level>`（[client.ts L4624-L4628](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4624-L4628)），进程内模式下作为 FFI 宿主启动参数传入（[L4883-L4886](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4883-L4886)）。
- 附着到外部 runtime（`RuntimeConnection.forTcp`）时**不允许**设置 `logLevel`/`telemetry`，构造函数直接抛 "Cannot configure runtime startup options for an attached runtime: …"（[L1220-L1240](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1240)）；请在 runtime 服务器侧配置（[v2-breaking-changes.md L121-L125](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md)）。
- SDK **自己**只在 `debug`/`all` 时向 stderr 写 `[copilot-sdk] <message>`，而且调用点极少：`stop()` 中 `runtime.shutdown` 成功/失败的耗时、stdio 优雅退出耗时，以及 stdin 管道错误（[L1165-L1177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1165-L1177)、[L1845-L1866](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1845-L1866)、[L1938-L1949](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1938-L1949)、[L4950-L4958](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4950-L4958)）。**SDK 没有 JSON-RPC 报文级追踪**（源码中没有启用 vscode-jsonrpc trace 的调用）。
- SDK 中其余 `console.*` 输出都是"无法向 runtime 回报"的兜底告警，与日志级别无关，例如 "External tool result delivery failed"、"External tool error delivery failed"（[session.ts L2033-L2038](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2033-L2038)、[L2068-L2073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2068-L2073)），"Permission handler or response delivery failed"（handler 抛错时，SDK 会以 `user-not-available` 回答该权限请求，[L2133-L2148](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2133-L2148)），"Received MCP OAuth request without a registered MCP auth handler"（[L1827-L1832](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1827-L1832)），"Dropped session events held for an unregistered session"（[client.ts L5511-L5515](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5511-L5515)）。**生产环境应把进程的 stderr 接入日志系统**，这些行就是 SDK 层面最重要的异常信号。

**宿主文件日志（可选）**：官方示例 [file-logging.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs) 展示了 `client.rpc.logging.file.open/write/flush/close`：只能打开由原生宿主带外授予本连接的文件（示例通过子进程环境变量 `COPILOT_SDK_FILE_LOG_PATH` 授予），写入前经 runtime 的秘密过滤；`client.rpc.secrets.filter` 需要 runtime 环境 `COPILOT_ENABLE_SECRET_FILTERING=true`。**Verified**（示例与 RPC 描述）。适合"想让应用日志与 runtime 日志走同一条脱敏管线"的场景。

**Limitations**：`logLevel` 不会让 SDK 打印事件或 RPC 流量；想看业务时间线请记录会话事件（§13.5）。

---

## 13.3 Runtime 日志

| 事实 | 证据 |
|---|---|
| `"coding-agent"` 模式下 SDK 为 runtime 设置 `COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1`；`"empty"` 模式不设置（但继承来的环境变量仍可能打开它） | **Verified** [client.ts L4592-L4594](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4592-L4594)；**Documented** [debugging.md L123-L132](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md) |
| SDK 管理的进程外 runtime 写出脱敏的 `process-<timestamp>-<pid>.log`，默认在 Copilot home 的 `logs` 目录（即 `$COPILOT_HOME/logs`，默认 `~/.copilot/logs/`）；可用 `--log-dir` 改位置；显式指定的旧版 runtime 可能忽略该设置 | **Documented** [debugging.md L123-L144](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md)；CLI 1.0.95 `--log-dir` 默认 `~/.copilot/logs/`（**Verified (Artifact 1.0.95)**） |
| "In-process connections do not start a separate logging process"——进程内模式下日志落在哪里 | **Unknown**（文档只有这一句） |
| 日志级别：`none`/`error`/`warning`/`info`/`debug`/`all`（`all` 等同 `debug`），`default` 等同 `info`；OTel 自身的诊断日志另由 `OTEL_LOG_LEVEL` 控制 | **Verified (Artifact 1.0.95)**（`copilot help logging`） |
| 子进程 runtime 的 stderr 一律以 `[CLI subprocess]` 前缀转发到宿主 stderr，并缓存到启动错误信息中（`CLI server exited with code …\nstderr: …`、`Timeout waiting for CLI server to start …`） | **Verified** [client.ts L4765-L4845](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4765-L4845) |
| `session.rpc.debug.collectLogs(...)` 把会话日志打包为本地归档或暂存目录，默认脱敏，可附加调用方提供的诊断条目；它会搜索配置的日志目录（CLI 中对应 `/collect-debug-logs`） | **Verified**（dist rpc.js L4818-L4824，参数结构见生成类型）；**Documented** [debugging.md L129-L131](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md)、[compatibility.md L166](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md) |
| 构建 runtime 环境时 SDK 会删除 `NODE_DEBUG`，避免污染 stdout 协议流 | **Verified** [client.ts L4545-L4547](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4547)、[L4658-L4660](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4658-L4660) |

**Best Practices**：排障时改用 `forSpawnedStdio` 运行 runtime（进程内模式没有 stderr 隔离，且 runtime 中的 Rust panic 会直接终止你的应用，[in-process-runtime.md L6](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md)）；在容器中把 `$COPILOT_HOME/logs`（或 `--log-dir`）挂到可收集的卷；日志虽经脱敏，仍按敏感数据管理。

---

## 13.4 Debug 模式清单

1. `observability.logLevel: "debug"` + `RuntimeConnection.forSpawnedStdio({ args: ["--log-dir", …] })`，看 `[CLI subprocess]` 与进程日志；
2. `client.ping()`（会自动启动并暴露启动/连接错误）、`client.getStatus()`（`version`、`protocolVersion`、可选 `hostDiagnostics`）、`client.getAuthStatus()`（[client.ts L3918-L3940](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3918-L3940)、[types.ts L3578-L3610](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3578-L3610)）；
3. `events.onEvent` 写全量事件 JSONL（§13.5）；
4. 有 MCP 服务器时打开 `diagnostics`（§13.9）；
5. 本地 OTel：`telemetry: { exporterType: "file", filePath: "./copilot-otel.jsonl" }`，无需任何后端即可拿到 span/metric（§13.8）。

```typescript
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

// 调试时用子进程运行 runtime：它的 stderr 会以 "[CLI subprocess] …" 前缀转发到本进程的 stderr，
// 且可以用 --log-dir 指定 runtime 进程日志目录。
const client = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio({ args: ["--log-dir", "./copilot-logs"] }),
    observability: { logLevel: "debug" }, // → runtime --log-level debug；SDK 自身的 [copilot-sdk] 行也只在 debug/all 下输出
});

const pong = await client.ping("health-check");            // 启动并验证连接
const status = await client.getStatus();                     // { version, protocolVersion, hostDiagnostics? }
const auth = await client.getAuthStatus();                   // { isAuthenticated, authType?, login?, statusMessage? }
console.error({ pong, runtimeVersion: status.version, protocol: status.protocolVersion, auth: auth.isAuthenticated });
```

（类型已检查。）提交问题时附上 SDK 版本、`getStatus().version`、操作系统、调试日志与最小复现（[debugging.md L698-L707](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md)）。

---

## 13.5 事件追踪：记录全部会话事件

**What / Why**：会话事件是 Agent 行为最完整、最结构化的时间线——用户消息、系统提示、每一轮模型调用、工具调用与权限、子代理、压缩、错误、用量。把它们落盘，就有了可回放的"黑匣子"。

**How（三层）**：

| 层 | 方式 | 覆盖 | 证据 |
|---|---|---|---|
| 实时全量 | `events.onEvent`（在 `session.create`/`session.resume` RPC 前注册的通配监听器） | 全部事件，包括 ephemeral 与创建期间的早期事件 | **Verified** [types.ts L4598-L4607](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4598-L4607)、[client.ts L2646-L2648](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2646-L2648) |
| 事后补齐 | `session.getEvents()`（`session.getMessages`）/ `getRawEvents()`（保留 bigint） | 仅持久化事件 | **Verified** [session.ts L3283-L3323](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3283-L3323) |
| 游标拉取 | `session.rpc.eventLog.read/tail`（实验性，可长轮询、可反向）；`client.rpc.sessions.readPersistedEvents`（不激活会话） | 持久化事件 | **Verified**（dist rpc.js L4452-L4458、L414） |

最小可用的记录器（类型已检查；生产版本见 [`event-recorder.ts`](./examples/streaming/src/event-recorder.ts)）：

```typescript
import { createWriteStream } from "node:fs";
import { CopilotClient, approveAll, type SessionEvent } from "@microsoft/copilot-sdk";

const out = createWriteStream("./session-events.jsonl", { flags: "a" });
const DELTAS = new Set(["assistant.message_delta", "assistant.reasoning_delta", "assistant.streaming_delta", "tool.shell_output"]);

// 同步、永不抛出的记录器：作为 events.onEvent 在 session.create 之前注册
function record(event: SessionEvent): void {
    try {
        if (DELTAS.has(event.type)) return; // 高频增量不落盘（最终内容在 assistant.message / tool.execution_complete 中）
        out.write(JSON.stringify({ recordedAt: new Date().toISOString(), event }, (_k, v: unknown) =>
            typeof v === "bigint" ? v.toString() : v) + "\n");
    } catch {
        /* 记录失败绝不能影响会话 */
    }
}

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    events: { streaming: true, onEvent: record },
});
await session.sendAndWait({ prompt: "List the files in the current directory." });

// 事后补齐：持久化历史（不含 ephemeral 事件）
const history = await session.getEvents();
console.log(`persisted events: ${history.length}`);
await session.disconnect();
await client.stop();
out.end();
```

示例 `EventRecorder` 在此基础上增加了：写入流积压超过阈值时只丢弃 ephemeral 事件并计数（SDK 无背压，见 [05 章 §3.3.10](./05-session-context.md)）、超长字符串截断（`system.message` 动辄数万字符）、可插拔 `redact`、按模型/子代理的用量聚合、工具调用时间线、错误汇总。

**Limitations / 注意**
- 事件中包含提示词、文件内容、命令与输出——**按敏感数据处理**，记录前脱敏，按租户隔离存储，设定保留期。
- 监听器必须同步且不抛异常：SDK 只吞同步异常，async 监听器的 rejection 会成为 `unhandledRejection`（[session.ts L1732-L1751](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1732-L1751)，**Verified**）。
- `getRawEvents()` 可能包含 `bigint`，`JSON.stringify` 会抛 `TypeError`——用 replacer 转字符串（示例已处理）。
- 磁盘上的 `events.jsonl` 是 runtime 内部格式，不要直接解析作为长期接口（见 [05 章 §3.1.4](./05-session-context.md)）。
- 离线分析：`client.rpc.taskAnalytics.classifyTrajectory`（实验性）可对归档轨迹运行生产分类器，但会把所选归档内容发送到 GitHub CAPI，调用前务必脱敏（[task-analytics.md L1-L6](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/task-analytics.md)，**Documented**）。

---

## 13.6 工具执行追踪

**事件链**（顺序以 Probe 1.0.95 实测为参照，见 [05 章 §3.3.3](./05-session-context.md)）：

```mermaid
sequenceDiagram
    participant M as 模型
    participant RT as runtime
    participant SDK as SDK（你的进程）
    M->>RT: 响应中包含 tool call
    RT-->>SDK: assistant.tool_call_delta（流式，ephemeral）
    RT-->>SDK: assistant.message {toolRequests[]}
    RT-->>SDK: tool.execution_start {toolCallId, toolName, arguments, mcpServerName?}
    RT-->>SDK: hook.start / onPreToolUse（如注册了 hooks）
    RT-->>SDK: permission.requested → permission.completed {toolCallId, result}
    alt SDK 自定义工具
        RT-->>SDK: external_tool.requested {requestId, toolCallId, traceparent?}
        Note over SDK: SDK 先启动 handler，再通知监听器
        SDK->>RT: session.tools.handlePendingToolCall {requestId, result 或 error}
        RT-->>SDK: external_tool.completed
    else 内置 / MCP 工具（runtime 内执行）
        RT-->>SDK: tool.execution_progress / tool.shell_output（ephemeral）
    end
    RT-->>SDK: hook.end / onPostToolUse 或 onPostToolUseFailure
    RT-->>SDK: tool.execution_complete {success, result?, error?{code,message}}
```

| 观察点 | 拿到什么 | 证据 |
|---|---|---|
| `tool.execution_start` | `toolCallId`、`toolName`、`arguments`、`mcpServerName`/`mcpToolName`、`turnId`；**不代表已获批** | **Verified** [session-events.ts L10709-L10789](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10709-L10789)；**Documented** [streaming-events.md L527-L529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md) |
| `permission.requested/completed` | 请求种类、决定结果、`toolCallId` | **Verified** [session-events.ts L13149-L13205](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13149-L13205)、[L14566-L14592](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L14566-L14592) |
| `tool.execution_progress` | `progressMessage`（MCP 进度或 `invocation.reportProgress()`） | **Verified** [types.ts L859-L868](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L859-L868) |
| `tool.shell_output` | shell 实时输出（追加块，`sequence` 去重/检测缺失） | **Documented** [streaming-events.md L540-L557](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md) |
| `tool.execution_complete` | `success`、`result.content`/`detailedContent`、`error.code`/`message`、`toolTelemetry`；实测被 hook 拒绝时 `error.code = "denied"` | **Verified** [session-events.ts L11021-L11111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11021-L11111)；**Verified (Probe 1.0.95)** |
| `external_tool.requested/completed` | 只有 SDK 自定义工具才有；MCP 工具在 runtime 内执行，不产生这对事件 | **Verified (Probe 1.0.95)** |
| `hook.start` / `hook.end` | 注册了 hooks 时每次 hook 调用前后各一条（`hookType`、`success`、`error`） | **Verified (Probe 1.0.95)**；字段 **Verified** [session-events.ts L12417-L12503](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12417-L12503) |
| Hook 回调输入 | `toolName`、`toolArgs`、`toolCallId?`、`toolResult`（post）/`error`（failure），以及 `traceparent`/`tracestate`、`agentId` | **Verified** [types.ts L1859-L1888](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1859-L1888)、[L1945-L1988](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1945-L1988) |
| OTel `execute_tool <tool>` span | 工具耗时、属性（技能、进程退出码等） | **Documented** [opentelemetry.md L168-L213](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/observability/opentelemetry.md) |

注意 `onPostToolUse` 只在成功时触发，`onPostToolUseFailure` 只在结果为 `"failure"` 时触发——`"rejected"`、`"denied"`、`"timeout"` 目前**两个都不触发**（[types.ts L2003-L2011](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2003-L2011)，**Verified**）。所以"每个工具调用的最终状态"应以 `tool.execution_complete` 为准，hooks 适合做干预（修改参数、拒绝、追加上下文）。

示例：事件 + hooks 组合的工具追踪（类型已检查）：

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

type ToolSpan = { name: string; start: number; agentId?: string; mcp?: string };
const spans = new Map<string, ToolSpan>();

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    hooks: {
        handlers: {
            // hook 在 runtime 执行工具前后被调用（内置、MCP、自定义工具都会触发），输入里带 W3C trace context
            onPreToolUse: (input) => {
                console.log(`[hook pre] ${input.toolName} call=${input.toolCallId ?? "?"} trace=${input.traceparent ?? "-"}`);
            },
            onPostToolUse: (input) => {
                console.log(`[hook post] ${input.toolName} result=${input.toolResult.resultType}`);
            },
            onPostToolUseFailure: (input) => {
                console.log(`[hook fail] ${input.toolName}: ${input.error}`);
            },
        },
    },
    events: {
        onEvent: (event) => {
            switch (event.type) {
                case "tool.execution_start":
                    spans.set(event.data.toolCallId, {
                        name: event.data.toolName,
                        start: Date.parse(event.timestamp),
                        agentId: event.agentId,
                        mcp: event.data.mcpServerName,
                    });
                    break;
                case "permission.completed":
                    console.log(`[perm] ${event.data.toolCallId ?? "?"} → ${JSON.stringify(event.data.result)}`);
                    break;
                case "tool.execution_complete": {
                    const span = spans.get(event.data.toolCallId);
                    const ms = span ? Date.parse(event.timestamp) - span.start : NaN;
                    console.log(`[tool] ${span?.name ?? event.data.toolCallId} ${event.data.success ? "ok" : `failed(${event.data.error?.code ?? "?"})`} ${ms}ms`);
                    break;
                }
            }
        },
    },
});
await session.sendAndWait({ prompt: "Show me the first line of README.md." });
await session.disconnect();
await client.stop();
```

Hook 对 MCP 工具同样生效（**Verified (Probe 1.0.95)**）；hooks 的更多语义见 [06-tool-system.md](./06-tool-system.md) 与 [10-mcp-custom-tools.md](./10-mcp-custom-tools.md)。

---

## 13.7 Token 用量与成本

**What**：用量数据有"事件"（实时、ephemeral）与"RPC"（按需、累计）两种来源（[usage-and-billing.md L8-L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)）。**Documented**

| 信号 | 范围 | 何时用 | 证据 |
|---|---|---|---|
| `assistant.usage` 事件 | 每次模型 API 调用一条（含子代理，带 `agentId`） | 实时 token/成本表 | **Verified** [session-events.ts L9632-L10039](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9632-L10039) |
| `session.usage_info` 事件 | 上下文窗口占用变化时 | 进度条 / 压缩预警 | **Verified** [session-events.ts L5571-L5643](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5571-L5643) |
| `session.rpc.metadata.contextInfo({ promptTokenLimit: 0, outputTokenLimit: 0 })` | 当前窗口的 system / conversation / toolDefinitions 构成 | 恢复后、新一轮之前 | **Documented** [usage-and-billing.md L477-L519](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md) |
| `session.rpc.usage.getMetrics()` | 会话累计：`totalNanoAiu`、`totalPremiumRequestCost`、`modelMetrics[model].usage.*` | 一轮/会话结束后的汇总 | **Documented** [usage-and-billing.md L685-L740](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md) |
| `session.usage_checkpoint` / `session.shutdown` 事件 | 持久化的累计检查点 / 结束汇总（`modelMetrics`、`totalNanoAiu?`、`totalPremiumRequests?`、`codeChanges`） | 恢复后重建、审计 | **Verified** [session-events.ts L5071-L5160](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5071-L5160)、[L4542-L4683](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4542-L4683) |
| `client.rpc.models.list({})` | 每个模型的 `billing.multiplier` 与 `billing.tokenPrices`（按批次计价） | 运行前估算成本（不要硬编码价格） | **Documented** [usage-and-billing.md L922-L969](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md) |
| `client.rpc.account.getQuota({})` | 账户剩余额度（`quotaSnapshots`，如 `premium_interactions`） | 用尽前提醒 | **Documented** [usage-and-billing.md L1192-L1239](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md) |
| `session.rpc.quota.get/refresh`、`session.quota_observation` | 提供方配额观察（权威预算 / 建议余额 / 准入状态） | 多提供方配额 UI | **Documented** [usage-and-billing.md L17-L36](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md) |
| OTel 指标 `gen_ai.client.inference.usage.*` 等 | runtime 导出的计数器/直方图 | 平台级看板 | **Verified (Artifact 1.0.95)**（`copilot help monitoring`） |

**`assistant.usage` 字段要点**（**Verified** 生成类型；稳定性按 JSDoc）：
- 必有 `model`；常用可选字段 `inputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`reasoningTokens`、`duration`（ms）、`timeToFirstTokenMs`、`interTokenLatencyMs`、`finishReason`、`initiator`（`user` / `agent` / `sub-agent` / `mcp-sampling` …）、`apiEndpoint`、`apiCallId`、`providerCallId`（`x-github-request-id`）、`serviceRequestId`（`x-copilot-service-request-id`）、`copilotUsage.totalNanoAiu`。
- `cost` 标注为 **@experimental**（"Model multiplier cost for billing purposes"，[session-events.ts L9756-L9761](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9756-L9761)），是计费倍率而非货币金额；`quotaSnapshots`、`toolCounts`、`toolTokenCount` 等标注 **@internal**——不要依赖。
- `inputTokens` **已包含** `cacheReadTokens` 与 `cacheWriteTokens`；未缓存输入 = `inputTokens − cacheReadTokens − cacheWriteTokens`（[usage-and-billing.md L49-L58](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)）。
- 它是 ephemeral 的：恢复会话后不会回放；需要事后总额请用 `usage.getMetrics()`。
- 实测（BYOK Mock 模型）的 `assistant.usage` 负载包含 `model`、`modelDisplayName`、`inputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`cost`、`duration`、`timeToFirstTokenMs`、`outputTtftMs`、`interTokenLatencyMs`、`initiator`（探针只记录了每个事件的前 12 个键）。**Verified (Probe 1.0.95)**
- 压缩摘要的用量**不**以 `assistant.usage` 出现，而在 `session.compaction_complete.compactionTokensUsed`（[agent-loop.md L231-L239](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)）。

**成本单位**：`totalNanoAiu` 是纳 AI 单位；文档示例除以 `1e9` 换算 AI Credits，但明确提示换算与计费含义以 GitHub Copilot 计费文档为准，展示货币类数值前要核实（[usage-and-billing.md L697-L698](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)）。**Documented**

**会话预算（`execution.limits`，实验性）**：`maxAiCredits` 是当前计费窗口的**软上限**——用量在模型调用返回后才检查，一次响应可能超出，随后阻止下一次模型调用；值必须 ≥30 且大于已用量。相关事件：`session.session_limits_changed`、`session.usage_checkpoint`、`session_limits_exhausted.requested/completed`。**只有登记了兴趣（`session.rpc.eventLog.registerInterest({ eventType: "session_limits_exhausted.requested" })`）才会发出 exhausted 请求**，此后该轮会等待你用 `session.rpc.ui.handlePendingSessionLimitsExhausted({ requestId, response: { action: "add" | "set" | "unset" | "cancel", … } })` 回答；剩余 ≤10% 时，下一次调用会是"不带工具的最后一次调用"，runtime 会先询问一次（[session-limits.md L1-L7、L365-L421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-limits.md)）。压缩等隐藏的模型工作同样计入（`copilot help limits`，**Verified (Artifact 1.0.95)**）。**Documented**

示例：实时用量表 + 预算处理 + 事后汇总（类型已检查；`session.rpc.*` 在检查环境中为宽松类型，字段名取自官方文档）：

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    execution: { limits: { maxAiCredits: 50 } },           // 实验性：AI Credits 软上限（≥30）
});

// 1) 实时：每次模型 API 调用一条 assistant.usage（含子代理，带 agentId）
session.on("assistant.usage", (e) => {
    const d = e.data;
    const uncached = (d.inputTokens ?? 0) - (d.cacheReadTokens ?? 0) - (d.cacheWriteTokens ?? 0);
    console.log(`${e.agentId ? "sub-agent " : ""}${d.model} in=${d.inputTokens ?? 0} (uncached=${uncached}) out=${d.outputTokens ?? 0} ttft=${d.timeToFirstTokenMs ?? "?"}ms`);
});
// 2) 实时：上下文窗口占用
session.on("session.usage_info", (e) => {
    console.log(`context ${e.data.currentTokens}/${e.data.tokenLimit}`);
});
// 3) 预算耗尽前/后的决策请求：必须先登记兴趣，否则 runtime 不会发出该事件
await session.rpc.eventLog.registerInterest({ eventType: "session_limits_exhausted.requested" });
session.on("session_limits_exhausted.requested", (e) => {
    // 监听器保持同步；异步工作自己兜住异常，避免 unhandledRejection
    void session.rpc.ui
        .handlePendingSessionLimitsExhausted({ requestId: e.data.requestId, response: { action: "cancel" } })
        .catch((error: unknown) => console.error("limits response failed", error));
});

await session.sendAndWait({ prompt: "Summarize this repository in three bullet points." }, 300_000);

// 4) 事后：会话累计（实验性 RPC；含子代理）与上下文构成
const metrics = await session.rpc.usage.getMetrics();
console.log(`AI credits ≈ ${(metrics.totalNanoAiu ?? 0) / 1e9}, premium requests = ${metrics.totalPremiumRequestCost}`);
const { contextInfo } = await session.rpc.metadata.contextInfo({ promptTokenLimit: 0, outputTokenLimit: 0 });
if (contextInfo) console.log(`system=${contextInfo.systemTokens} conversation=${contextInfo.conversationTokens}`);
await session.disconnect();
await client.stop();
```

> 本地聚合（示例 `EventRecorder.summary()`）适合实时 UI 与按请求的成本归因；对账请以 `usage.getMetrics()` 或 `session.shutdown` 为准——ephemeral 事件在断线、晚订阅或丢弃时会缺失。

---

## 13.8 OpenTelemetry

### 13.8.1 `TelemetryConfig` → runtime 环境变量

**What**：`observability.telemetry` 为**SDK 拥有的** runtime（进程内或子进程）设置 OTel 启动配置，不修改应用自身的环境（[types.ts L247-L267](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L247-L267)）。映射关系（[client.ts L4595-L4609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4595-L4609)，**Verified**）：

| `TelemetryConfig` 字段 | runtime 环境变量 | 说明 |
|---|---|---|
| （提供了 `telemetry` 对象） | `COPILOT_OTEL_ENABLED=true` | 只要提供对象就开启 |
| `otlpEndpoint` | `OTEL_EXPORTER_OTLP_ENDPOINT` | OTLP/HTTP 端点 |
| `otlpProtocol` | `OTEL_EXPORTER_OTLP_PROTOCOL` | `"http/json"` 或 `"http/protobuf"`（不支持 gRPC） |
| `filePath` | `COPILOT_OTEL_FILE_EXPORTER_PATH` | JSON-lines 文件导出 |
| `exporterType` | `COPILOT_OTEL_EXPORTER_TYPE` | `"otlp-http"` 或 `"file"` |
| `sourceName` | `COPILOT_OTEL_SOURCE_NAME` | instrumentation scope 名（CLI 默认 `github.copilot`） |
| `captureContent: true/false` | `OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT=SPAN_ONLY/NO_CONTENT` 与旧布尔别名 `OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true/false` | 是否采集提示词/回复/工具参数等内容（默认不采集） |

- **附着的 runtime**（`forTcp`）不能用 `telemetry`，构造即抛错；请在 runtime 服务器环境里设置 `COPILOT_OTEL_ENABLED=true`、`OTEL_EXPORTER_OTLP_ENDPOINT` 等（[opentelemetry.md L147](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/observability/opentelemetry.md)）。**Verified** / **Documented**
- `TelemetryConfig` 没有覆盖的标准变量——`OTEL_SERVICE_NAME`（CLI 默认 `github-copilot`）、`OTEL_RESOURCE_ATTRIBUTES`、`OTEL_EXPORTER_OTLP_HEADERS`（认证头）、`OTEL_EXPORTER_OTLP_CERTIFICATE`/`CLIENT_CERTIFICATE`/`CLIENT_KEY`、按信号的 `*_TRACES_*`/`*_METRICS_*`、`OTEL_LOG_LEVEL`——由 runtime 从环境读取（**Verified (Artifact 1.0.95)** `copilot help monitoring`）。传递方式：子进程用 `RuntimeConnection.forSpawnedStdio({ env: { ...process.env, OTEL_SERVICE_NAME: "my-agent" } })`；进程内 runtime 读取 `start()` 时的**进程环境快照**（`resolvedEnv` 即 `process.env`，[client.ts L1326-L1329](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1326-L1329)；[in-process-runtime.md L221-L223](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md)），所以要在创建/启动第一个客户端之前设置。**Verified** / **Documented**
- ⚠️ **隐式开启**：CLI 文档写明 OTel 在 `COPILOT_OTEL_ENABLED=true`、`OTEL_EXPORTER_OTLP_ENDPOINT` 或 `COPILOT_OTEL_FILE_EXPORTER_PATH` 任一存在时激活（**Verified (Artifact 1.0.95)**）。runtime 继承应用环境——如果你的应用本身用环境变量配置了 `OTEL_EXPORTER_OTLP_ENDPOINT`，即使不传 `telemetry`，runtime 也可能开始导出（**Inferred**）。不想要时，在子进程 `env` 中删除这些变量。
- ⚠️ **TLS 静默失败**：CLI 帮助说明，配置了 CA/mTLS 相关变量而端点解析为 `http://` 时，导出被禁用而不是明文发送，且不在控制台报告，只在进程日志中警告（`--log-level error/none` 时连警告都没有）（**Verified (Artifact 1.0.95)**；适用范围的解读为 **Inferred**）。`NODE_EXTRA_CA_CERTS` 对 OTLP 导出器无效（原生 Rust HTTP 传输），要用 `OTEL_EXPORTER_OTLP_CERTIFICATE`。

### 13.8.2 导出了什么

`copilot help monitoring`（CLI 1.0.95，**Verified (Artifact 1.0.95)**，1.0.116-5 可能有增减）：

- **Traces**：每次代理交互一棵 span 树——`invoke_agent`（编排）→ `chat <model>`（单次 LLM 调用）、`execute_tool <tool>`（单次工具调用）；计划模式下有 `plan` 子树；子代理通过上下文传播链接进同一 trace。span 属性包括模型名、token 数、耗时、成本与错误信息，遵循 OTel GenAI 语义约定。
- **Metrics**：`gen_ai.client.operation.duration`、`gen_ai.client.inference.operation.input_tokens/output_tokens`、`gen_ai.client.inference.usage.input_tokens/output_tokens/cache_read.input_tokens/cache_write.input_tokens/reasoning.output_tokens`、`gen_ai.client.operation.time_to_first_chunk`、`gen_ai.invoke_agent.duration/inference_calls/tool_calls`、`gen_ai.execute_tool.duration`、`github.copilot.tool.call.count/duration`、`github.copilot.agent.turn.count`、`github.copilot.mcp.server.connection.count`、`github.copilot.code.lines_added/lines_removed`、`github.copilot.sandbox.*` 等。
- **内容采集**默认关闭（只有元数据）；开启后包含完整提示与回复、系统指令与工具定义、工具参数与结果、沙箱规则等——可能含代码与秘密，只在可信环境开启。
- 固定 Commit 文档补充：压缩会产生带 `github.copilot.request.type = "compaction"` 的 `chat {model}` span 并计入 token 指标；技能加载/资源读取细化为 `execute_tool skill {skill}` 等 span 名，并带 `gen_ai.skill.*`、`process.executable.*`、`process.exit.code` 属性（其中部分需要内容采集）；这些是有破坏性的遥测名变更（[opentelemetry.md L149-L223](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/observability/opentelemetry.md)）。**Documented**

### 13.8.3 Trace context：把应用与 runtime 串成一条链

| 方向 | 机制 | 证据 |
|---|---|---|
| 应用 → runtime | `observability.onGetTraceContext: () => TraceContext \| Promise<TraceContext>`；SDK 在 `session.create`、`session.resume`、`session.send`（含 `sendAndWait`）之前调用，把 `traceparent`/`tracestate` 合并进 RPC 参数。回调抛错或返回空值时按 `{}` 处理。**回调本身不启用任何导出器** | **Verified** [client.ts L2680-L2682](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2680-L2682)、[L3195-L3197](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3195-L3197)、[session.ts L1049-L1051](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1049-L1051)、[telemetry.ts L16-L27](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/telemetry.ts#L16-L27)、[types.ts L3742-L3782](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3742-L3782) |
| runtime → 工具 handler | `external_tool.requested.data.traceparent/tracestate`（runtime 的 `execute_tool` span）→ `ToolInvocation.traceparent/tracestate` 原样字符串 | **Verified** [session-events.ts L16377-L16381](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16377-L16381)、[session.ts L1777-L1778](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1777-L1778)、[L1963-L1974](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1963-L1974)、[types.ts L835-L838](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L835-L838) |
| runtime → hook 回调 | `BaseHookInput.traceparent/tracestate`（该 hook 对应的 runtime span） | **Verified** [types.ts L1859-L1877](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1859-L1877) |
| 依赖 | Node SDK **不依赖**任何 OpenTelemetry 包；需要关联时由应用自己用 `@opentelemetry/api` 注入/提取 | **Verified** [telemetry.ts L5-L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/telemetry.ts#L5-L12)；**Documented** [opentelemetry.md L336-L344](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/observability/opentelemetry.md) |

```mermaid
sequenceDiagram
    participant App as 应用（HTTP 请求 span）
    participant SDK
    participant RT as runtime（OTel）
    participant Tool as 工具 handler
    App->>SDK: session.send()（AsyncLocalStorage 中有当前 trace）
    SDK->>SDK: onGetTraceContext() → {traceparent}
    SDK->>RT: session.send {prompt, traceparent, tracestate}
    RT->>RT: span invoke_agent（parent = 应用 span）
    RT->>RT: span chat gpt-5（示例模型）
    RT->>RT: span execute_tool lookup_order
    RT-->>SDK: external_tool.requested {traceparent = execute_tool span}
    SDK->>Tool: handler(args, invocation{traceparent})
    Tool->>Tool: propagation.extract → 子 span "lookup_order"
    RT-->>App: （OTLP 导出到 Collector，按 traceId 聚合）
```

**最小配置**（类型已检查）：

```typescript
import { CopilotClient } from "@microsoft/copilot-sdk";

// runtime 自己导出 traces + metrics；SDK 只把配置映射成 runtime 环境变量。
const client = new CopilotClient({
    mode: "coding-agent",
    observability: {
        telemetry: process.env.OTEL_EXPORTER_OTLP_ENDPOINT
            ? { otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT, otlpProtocol: "http/protobuf", sourceName: "my-agent" }
            : { exporterType: "file", filePath: "./copilot-otel.jsonl", sourceName: "my-agent" },
        // 可选：把应用自己的 trace 上下文传给 runtime（session.create / resume / send 前调用）
        onGetTraceContext: () => ({ traceparent: process.env.REQUEST_TRACEPARENT }),
    },
});
await client.start();
// … createSession / send …
const errors = await client.stop(); // runtime.shutdown + 传输关闭：刷新遥测
if (errors.length) console.error(errors);
```

完整的关联实现见 [`examples/streaming/src/otel.ts`](./examples/streaming/src/otel.ts)：`makeTraceContextProvider()` 优先使用 `AsyncLocalStorage` 中的请求级上下文，其次是 `@opentelemetry/api` 的当前活动 span（`propagation.inject`），都没有时返回 `{}`；`runInToolSpan()` 用 `propagation.extract({ traceparent, tracestate })` 把工具 span 挂到 runtime 的 `execute_tool` 之下。`@opentelemetry/api` 在示例依赖（仓库根目录 `package.json`）中是 `optionalDependencies`，并以动态 `import()` + 本地最小接口的方式使用（检查环境中没有该包，因此文件在类型层面不依赖它）；未安装时示例自己生成 W3C `traceparent`，仍可在后端按 traceId 检索 runtime 的 span。注意：只装 `@opentelemetry/api` 而没有注册 OTel SDK（TracerProvider + W3C propagator）时，`inject` 是空操作（**Inferred**，OTel API 的默认 no-op 行为）。

**刷新与关停**：`client.stop()` 会调用 `runtime.shutdown`（CHANGELOG 称这是为了"deterministic OTEL telemetry flush"，[CHANGELOG.md L479](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/CHANGELOG.md)），stdio 子进程的宿主遥测在传输 EOF 之后才最终完成（[client.ts L1941](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1941)）。因此务必 `await client.stop()`；`forceStop()` 跳过优雅清理，可能丢失末尾的 span（**Inferred**）。

---

## 13.9 MCP 诊断（`diagnostics` 会话选项）

**What**：`SessionOptionsBase.diagnostics` 开启会话级 MCP 诊断采集（[types.ts L2967-L2976](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2967-L2976)）。形态与语义（[mcp.md L613-L725](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)，**Documented**；RPC 存在 **Verified** dist rpc.js L5452-L5468）：

- `diagnostics: { sources: { mcp: { level: "error" | "warning" | "info" | "debug" | "trace" } } }`，默认 `off`；与客户端 `logLevel` 无关。MCP 是目前唯一的来源。
- 读取：`session.rpc.diagnostics.read({ sources: ["mcp"], cursor?, max?, waitMs? })`——读取不消费记录，每个读者自己维护不透明游标；默认 100 条、最多 500；`waitMs` 默认 0、最多 30 000（长轮询）；游标过期时 `cursorStatus === "expired"` 并可能给出 `droppedCount`。
- 每条记录：`source: "mcp"`、时间戳、级别、消息、可选 `agentId`，`details` 含类别（lifecycle / protocol / HTTP / stderr）、`serverName`、每次连接新的 `connectionId`、可选方向与数据。
- 保留上限：每会话 1 024 条、4 MiB；单条 16 KiB（超出带 `truncated`）；记录与配置都不进会话历史。
- `session.rpc.diagnostics.configure({ sources: { mcp: { level: "off" } } })` 关闭并清空缓冲，同时唤醒挂起的长轮询。
- warm 恢复时省略 `diagnostics` 保留当前配置；冷加载需要重新开启。MCP 启动是惰性的，开启或读取诊断都不会启动服务器（可用 `session.rpc.mcp.startServer({ serverName })` 在不发模型请求的情况下排查初始化）。
- **敏感性**：`warning` 及以上可含服务器 stderr，`debug`/`trace` 还可含 MCP 载荷、工具参数与路径；runtime 会去掉已识别的凭据与认证头，但不保证没有服务器提供的秘密——不要自动上传为遥测。

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    mcp: { servers: { docs: { type: "http", url: "https://example.invalid/mcp" } } },
    diagnostics: { sources: { mcp: { level: "debug" } } }, // 默认 off；debug/trace 可能包含 MCP 载荷与参数
});
const stop = new AbortController();
setTimeout(() => stop.abort(), 60_000);
let cursor: string | undefined;
while (!stop.signal.aborted) {
    const page = await session.rpc.diagnostics.read({ sources: ["mcp"], cursor, max: 100, waitMs: 10_000 });
    if (page.cursorStatus === "expired") console.warn("diagnostic entries were dropped", page.droppedCount);
    for (const entry of page.entries) {
        console.log(`${entry.timestamp} [${entry.level}] ${entry.details.serverName}: ${entry.message}`);
    }
    cursor = page.cursor;
}
await session.rpc.diagnostics.configure({ sources: { mcp: { level: "off" } } });
await session.disconnect();
await client.stop();
```

（类型已检查；`DiagnosticsConfiguration` 与读取结果类型来自生成的 `rpc.ts`，检查环境中为宽松类型，字段以官方文档为准。）更多 MCP 排障见 [10-mcp-custom-tools.md](./10-mcp-custom-tools.md) 与 [mcp-debugging.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/mcp-debugging.md)。

---

## 13.10 错误诊断

### 13.10.1 错误面一览

| 阶段 | 表现 | 来源 / 处理 | 证据 |
|---|---|---|---|
| 启动 | runtime 可执行文件或原生库找不到/不匹配平台（进程内模式**不会**回退到子进程） | 重装平台包或设置 `COPILOT_CLI_PATH`/`path` | **Documented** [debugging.md L226-L248](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md) |
| 启动 | `CLI server exited with code N\nstderr: …`、`Timeout waiting for CLI server to start`（30 s，附 stdout/stderr 尾部 8 KiB） | 读错误里的 stderr | **Verified** [client.ts L4777-L4844](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4777-L4844) |
| 握手 | `SDK protocol version mismatch: SDK supports versions 4-4, but server reports version …` | SDK 与 runtime 版本不配套 | **Verified** [client.ts L4162-L4174](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4162-L4174) |
| 配置 | `Cannot configure runtime startup options for an attached runtime: …`；`Client is not connected. Call start() first.`（原始 `client.rpc` 不自动启动） | 修正选项 / 先 `start()` | **Verified** [client.ts L1220-L1240](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1240)、[L1130-L1133](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1130-L1133) |
| 认证 | `session.error { errorType: "authentication", errorCode: "no_account", remediation: "sign_in" }`；会话 RPC 以 `Not authenticated` 拒绝并带相同字段 | `copilot login` 或 `github.token`；用 `errorCode` 判断 | **Documented** [debugging.md L321-L349](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md) |
| 模型调用 | `session.error`（`statusCode`、`providerErrorCode`、`providerCallId`、`serviceRequestId`、`url`、`remediation`）；`errorType: "rate_limit"` 且 `eligibleForAutoSwitch: true` 时，runtime 随后发出 `auto_mode_switch.requested`（或在启用 `continueOnAutoMode` 时静默切换）；`model.call_failure`（ephemeral 遥测，可能被内部重试掩盖） | 用 `providerCallId`/`serviceRequestId` 向服务端关联；`errorCode` 是可扩展字符串，必须容忍未知值 | **Verified** [session-events.ts L2969-L3034](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2969-L3034)、[L10218-L10428](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10218-L10428) |
| 等待 | `sendAndWait`：`Timeout after …ms …`（不中止工作）、`The requested run was aborted before completion.`、`The runtime returned a non-assistant response.`；`session.error` 转成的 `Error` 带 `data`（全部错误字段 + `completionEventId` + `stack`） | 超时后决定是否 `abort()` | **Verified** [session.ts L1147-L1172](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1147-L1172)、[L1254-L1267](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1254-L1267) |
| 工具 | `tool.execution_complete { success: false, error: { code?, message } }`；handler 抛错时模型只看到通用失败文本 | 在 handler 内记录详细错误，并返回 `{ textResultForLlm, resultType: "failure" }` 让模型知道原因 | **Verified** [session.ts L2025-L2079](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2025-L2079)；见 [06-tool-system.md](./06-tool-system.md) |
| 权限 | 权限 handler 抛错 → SDK `console.error` 并以 `user-not-available` 回答 | 修复 handler；不要在 handler 里抛 | **Verified** [session.ts L2133-L2148](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2133-L2148) |
| Hooks | `hook.end { success: false, error }`；`onErrorOccurred` 收到 `errorContext`（`model_call`/`tool_execution`/`system`/`user_input`）与 `recoverable`，可返回 `errorHandling: "retry" \| "skip" \| "abort"` | 集中错误策略 | **Verified** [types.ts L2129-L2151](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2129-L2151) |
| 会话 | `Session is disconnected`；`Session disconnected while waiting for a response`；`Failed to disconnect session …`；`Failed to delete session …`；恢复时 `-32075`（拒绝 transcript 修复） | 断线后重新 `start()` + `resumeSession` | **Verified** [session.ts L1545-L1559](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1545-L1559)、[L3352-L3362](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3352-L3362) |
| 连接 | runtime 崩溃/连接关闭：所有会话被标记断开，**无自动重连**；`ECONNREFUSED`（TCP） | `client.ping()` 探活；用 `copilot-runtime --server` 单独验证 | **Verified**（见 [01-architecture.md](./01-architecture.md)）；**Documented** [debugging.md L450-L471](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md) |

`session.error.data.errorCode` 中已文档化的取值（[session-events.ts L2978-L2981](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2978-L2981)，**Verified**；"一个 code 本身不定义补救或重试策略"）：

| `errorType` | `errorCode` | 含义 |
|---|---|---|
| `authentication` | `no_account` | 会话没有账户或账户无可用凭据，请求未发出；同状态的会话 RPC 拒绝也带此 code |
| `session_limits` | `ai_credit_soft_cap_exhausted` | 达到 `execution.limits` 的 AI Credits 软上限 |
| `policy` 等 | `misalignment_policy_violation`、`cyber_policy` | 策略拦截 |
| `rate_limit` | `rate_limited`（未知/缺失时的归一化值）、`user_model_rate_limited`、`user_global_rate_limited`、`user_weekly_rate_limited`、`integration_rate_limited` | CAPI 限流 |
| `quota`（HTTP 402） | 透传上游 code（可能未知或缺失） | 配额不足 |
| BYOK 提供方错误 | 见 `providerErrorCode` / `providerErrorType` / `providerErrorParam` | 直连提供方的原始错误码 |

### 13.10.2 结构化处理错误（类型已检查）

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

type SessionErrorData = { errorType?: string; errorCode?: string; statusCode?: number; providerCallId?: string; completionEventId?: string };

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    events: {
        onEvent: (event) => {
            if (event.type === "session.error") {
                const d = event.data;
                console.error(`[session.error] type=${d.errorType} code=${d.errorCode ?? "-"} status=${d.statusCode ?? "-"} ` +
                    `providerCallId=${d.providerCallId ?? "-"} serviceRequestId=${d.serviceRequestId ?? "-"} msg=${d.message}`);
            } else if (event.type === "model.call_failure") {
                console.warn(`[model.call_failure] status=${event.data.statusCode ?? "-"} code=${event.data.errorCode ?? "-"} source=${event.data.source}`);
            } else if (event.type === "session.warning") {
                console.warn(`[session.warning] ${event.data.warningType}: ${event.data.message}`);
            }
        },
    },
});

try {
    await session.sendAndWait({ prompt: "hello" }, 120_000);
} catch (error) {
    const data = (error as { data?: SessionErrorData }).data;
    if (data?.errorCode === "no_account") {
        console.error("Not signed in: run `copilot login` or pass github.token");
    } else if (error instanceof Error && error.message.startsWith("Timeout after")) {
        await session.abort(); // 超时不会中止 runtime 里的工作
    } else {
        console.error("turn failed", error, data);
    }
} finally {
    await session.disconnect().catch(() => undefined);
    for (const e of await client.stop()) console.error("stop:", e.message);
}
```

### 13.10.3 定位流程

```mermaid
flowchart TD
    A["症状"] --> B{"client.start / ping 失败?"}
    B -- 是 --> B1["读错误消息中的 stderr<br/>改用 forSpawnedStdio + logLevel debug<br/>检查平台包 / COPILOT_CLI_PATH / 协议版本"]
    B -- 否 --> C{"有 session.error?"}
    C -- 是 --> C1["按 errorType / errorCode 分支<br/>用 providerCallId / serviceRequestId 关联服务端<br/>remediation / url 提示用户"]
    C -- 否 --> D{"工具相关?"}
    D -- 是 --> D1["tool.execution_complete.error.code<br/>permission.completed.result<br/>hook.end / onPostToolUseFailure<br/>MCP: diagnostics.read"]
    D -- 否 --> E{"卡住 / 不返回?"}
    E -- 是 --> E1["是否在等 permission / user_input / elicitation / session_limits_exhausted?<br/>session.rpc.queue.pendingItems / permissions.pendingRequests<br/>超时后 abort"]
    E -- 否 --> F["runtime 进程日志 $COPILOT_HOME/logs<br/>session.rpc.debug.collectLogs<br/>OTel trace（按 traceId）"]
```

"卡住"最常见的原因是**挂起的交互请求无人回答**：没注册 `permissions.onRequest` 时权限请求会以事件形式挂起，等待通过挂起请求 RPC 解决（[types.ts L4447-L4452](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4447-L4452)，**Verified**）；`session_limits_exhausted.requested` 一旦发出，该轮会一直等待回答（§13.7）。

---

## 13.11 集成外部可观测平台

**推荐拓扑**（**Inferred**：通用 OTel 实践；runtime 只支持 OTLP/HTTP 与文件两种导出）：

```mermaid
flowchart LR
    subgraph Host["应用主机 / Pod"]
        RT["Copilot runtime<br/>OTLP/HTTP :4318"]
        App["应用 OTel SDK（可选）"]
        Rec["事件 JSONL<br/>(EventRecorder)"]
    end
    RT -->|"traces + metrics"| Col["OpenTelemetry Collector<br/>(otlp receiver: http)"]
    App -->|"traces"| Col
    Col --> J["Jaeger / Tempo（traces）"]
    Col --> P["Prometheus / Mimir（metrics）"]
    Col --> AZ["Azure Monitor / Application Insights"]
    Col --> O["Datadog / Honeycomb / Langfuse …"]
    Rec -->|"filelog / Fluent Bit"| Logs["Loki / Elasticsearch / Log Analytics"]
    J --- G["Grafana 看板"]
    P --- G
    Logs --- G
```

- `copilot help monitoring` 列出的兼容后端包括 Jaeger、Grafana、Azure Monitor、Datadog、Honeycomb、Langfuse（**Verified (Artifact 1.0.95)**）。
- **本地 Jaeger**：all-in-one 镜像直接接收 OTLP（HTTP 4318）；把 `otlpEndpoint` 指向 `http://localhost:4318` 即可（CLI 帮助中的示例同样如此）。
- **Grafana 栈**：Collector → Tempo（traces）+ Prometheus/Mimir（metrics）+ Loki（事件 JSONL）；在 Grafana 用 traceId 在 Tempo 与 Loki 之间跳转（需要在事件日志中同时记录你生成的 traceId，见 `otel.ts` 的 `traceIdOf()`）。
- **Azure Monitor / Application Insights**：runtime 不直接支持 Azure Monitor exporter；经由 OTel Collector（contrib 发行版的 Azure Monitor exporter，用连接字符串）或 Azure Monitor 的 OTLP 接入路径转发（**Inferred**，请以 Azure 官方文档为准）。
- **认证头**：`OTEL_EXPORTER_OTLP_HEADERS`（例如 `Authorization=...`）放在 runtime 进程环境中（子进程 `env` 或进程内的启动前环境），建议来自密钥管理而非硬编码。
- **内容采集**：默认关闭；对外部 SaaS 后端尤其不要开启 `captureContent`，除非已有数据处理协议与脱敏措施。

Collector 配置示意（**Inferred**，按你的后端替换 exporter；未在本研究环境运行）：

```yaml
receivers:
  otlp:
    protocols:
      http:
        endpoint: 0.0.0.0:4318      # runtime 的 otlpEndpoint 指向这里（OTLP/HTTP；runtime 不支持 gRPC）
processors:
  batch: {}
  attributes/redact:
    actions:
      - key: gen_ai.prompt          # 示例：万一开启了内容采集，在出站前删除
        action: delete
exporters:
  otlphttp/tempo:
    endpoint: http://tempo:4318
  prometheus:
    endpoint: 0.0.0.0:9464
  # azuremonitor:                   # otelcol-contrib 的 Azure Monitor exporter（连接字符串来自环境变量）
  #   connection_string: ${env:APPLICATIONINSIGHTS_CONNECTION_STRING}
service:
  pipelines:
    traces:  { receivers: [otlp], processors: [attributes/redact, batch], exporters: [otlphttp/tempo] }
    metrics: { receivers: [otlp], processors: [batch], exporters: [prometheus] }
```

**建议的看板与告警**（**Inferred**）：每请求 `invoke_agent` 时长 P50/P95；`chat` 调用次数与 `gen_ai.client.inference.usage.*` 按模型拆分；`time_to_first_chunk`；`execute_tool` 失败率与时长（按工具名）；`session.error` 按 `errorType` 计数（来自事件日志）；会话 AI Credits（`usage.getMetrics` 或 `session.shutdown`）；压缩次数与摘要 token。

---

## 13.12 六个问题的完整答案

### 1. 如何追踪一次完整的 Agent 请求？

1. **OTel 链路**：`observability.telemetry` 打开 runtime 导出；`onGetTraceContext` 返回应用请求 span 的 `traceparent`，runtime 的 `invoke_agent` 就挂在它下面；工具 handler 用 `invocation.traceparent` 建子 span（§13.8，示例 `otel.ts`）。
2. **事件关联键**（同一请求内一路传递）：`send()` 返回的 `messageId` = `user.message.data.messageId` = 根 `assistant.message.data.originatingMessageId`（[session.ts L1016-L1017 JSDoc](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1016-L1017)）；`assistant.turn_start.data.turnId/interactionId` 标识每轮；`tool.execution_*.data.toolCallId` 标识工具；`assistant.usage.data.apiCallId/providerCallId/serviceRequestId` 对应提供方与 GitHub 服务端日志；子代理事件带 `agentId`。
3. **应用自定义 ID**：`MessageOptions.clientTurnId` 原样回显在 `user.message.data.clientTurnId`，并写入该轮所有 MCP `tools/call` 的 `_meta["com.github.copilot/turnId"]`（含子代理与 Autopilot 续写；仅内存保存，恢复后不还原）（[types.ts L3428-L3437](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3428-L3437)，**Verified**）。`MessageOptions.requestHeaders` 可为该轮的出站模型请求附加自定义 HTTP 头（[types.ts L3418-L3421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3418-L3421)）；提供方是否记录这些头：**Unknown**。

```typescript
import { randomUUID } from "node:crypto";
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

// 一个"业务请求"的全部关联键：应用 requestId ↔ clientTurnId ↔ messageId ↔ turnId/interactionId ↔ toolCallId ↔ apiCallId
const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({ permissions: { onRequest: approveAll } });

const requestId = randomUUID();
const timeline: string[] = [];
const unsubscribe = session.on((e) => {
    if (e.agentId) timeline.push(`  [sub-agent ${e.agentId}] ${e.type}`);
    else if (e.type === "user.message") timeline.push(`user.message messageId=${e.data.messageId} clientTurnId=${e.data.clientTurnId}`);
    else if (e.type === "assistant.turn_start") timeline.push(`turn ${e.data.turnId} interaction=${e.data.interactionId}`);
    else if (e.type === "tool.execution_start") timeline.push(`  tool ${e.data.toolName} call=${e.data.toolCallId}`);
    else if (e.type === "assistant.usage") timeline.push(`  model ${e.data.model} apiCallId=${e.data.apiCallId} providerCallId=${e.data.providerCallId}`);
    else if (e.type === "session.idle") timeline.push(`idle aborted=${e.data.aborted ?? false}`);
});
try {
    // clientTurnId 会回显在 user.message.data.clientTurnId，并写入该轮所有 MCP tools/call 的 _meta
    const reply = await session.sendAndWait({ prompt: "What is in package.json?", clientTurnId: requestId });
    timeline.push(`reply messageId=${reply?.data.messageId} originatingMessageId=${reply?.data.originatingMessageId}`);
} finally {
    unsubscribe();
    console.log([`request ${requestId} session ${session.sessionId}`, ...timeline].join("\n"));
    await session.disconnect();
    await client.stop();
}
```

（类型已检查。）

### 2. 如何查看工具调用？

实时：`tool.execution_start` → `permission.*` → `tool.execution_progress` / `tool.shell_output` → `tool.execution_complete`（SDK 自定义工具另有 `external_tool.*`）；干预：`hooks.handlers`；历史：`getEvents()` 中的持久化工具事件；平台：`execute_tool <tool>` span 与 `github.copilot.tool.call.*` 指标。示例 `EventRecorder.summary().toolCalls` 给出每次调用的名称、来源（SDK handler / MCP）、权限结果、进度条数、耗时、结果（§13.6）。

### 3. 如何定位 runtime 错误？

先看 `session.error`（`errorType`/`errorCode`/`statusCode`/`providerCallId`/`serviceRequestId`/`remediation`），再看 `model.call_failure` 与 `session.warning`；`sendAndWait` 抛出的错误带 `data`。仍不清楚时：子进程模式 + `logLevel: "debug"` 看 `[CLI subprocess]` 输出，查 `$COPILOT_HOME/logs/process-*.log`，必要时 `session.rpc.debug.collectLogs` 打包；涉及 MCP 打开 `diagnostics`（§13.3、§13.9、§13.10）。

### 4. 如何查看模型用量？

实时 `assistant.usage`（每次 API 调用）+ `session.usage_info`（窗口）；累计 `session.rpc.usage.getMetrics()`；事后/恢复 `session.usage_checkpoint`、`session.shutdown`；价格 `client.rpc.models.list({})`；配额 `client.rpc.account.getQuota({})`；预算 `execution.limits` + `session_limits_exhausted.*`；平台 `gen_ai.client.inference.usage.*` 指标（§13.7）。

### 5. 如何记录 session events？

`events.onEvent` 注册同步、不抛异常的记录器（在 create/resume RPC 前生效，能拿到早期事件与 ephemeral 事件），写 JSONL（跳过或采样高频 delta、截断长字符串、处理 bigint、脱敏）；会话结束后用 `getEvents()` 补齐持久化事件；需要按自己节奏可靠消费时用实验性的 `session.rpc.eventLog.read` 游标（§13.5，示例 `event-recorder.ts`）。

### 6. 如何集成外部可观测平台？

runtime → OTLP/HTTP → OpenTelemetry Collector → Jaeger/Tempo、Prometheus/Mimir、Azure Monitor、Datadog 等；事件 JSONL → Loki/Elasticsearch；应用侧 span 通过 `onGetTraceContext` 与 `ToolInvocation.traceparent` 并入同一 trace；注意 `OTEL_*` 环境变量的继承、TLS 配置与内容采集开关（§13.8、§13.11）。

---

## 本章源码索引

| 文件 | 行号 | 内容 |
|---|---|---|
| `nodejs/src/types.ts` | [L232-L267](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L232-L267) | `TraceContext`、`TraceContextProvider`、`TelemetryConfig` |
| `nodejs/src/types.ts` | [L3742-L3782](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3742-L3782) | `ClientObservabilityOptions`（`logLevel`、`telemetry`、`onGetTraceContext`） |
| `nodejs/src/types.ts` | [L822-L869](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L822-L869) | `ToolInvocation`（`traceparent`、`signal`、`reportProgress`） |
| `nodejs/src/types.ts` | [L1859-L2151](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1859-L2151)、[L2249-L2320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2249-L2320) | Hook 输入/输出类型与 `SessionHooks` |
| `nodejs/src/types.ts` | [L2967-L2976](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2967-L2976) | `diagnostics` 会话选项 |
| `nodejs/src/types.ts` | [L3578-L3610](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3578-L3610) | `GetStatusResponse`（`hostDiagnostics`）、`GetAuthStatusResponse` |
| `nodejs/src/telemetry.ts` | [L1-L27](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/telemetry.ts#L1-L27) | `getTraceContext`（异常吞掉 → `{}`） |
| `nodejs/src/client.ts` | [L1165-L1177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1165-L1177) | `logDebugTiming` / `logDebug` |
| `nodejs/src/client.ts` | [L1220-L1240](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1240) | 附着 runtime 时拒绝 `logLevel`/`telemetry` 等 |
| `nodejs/src/client.ts` | [L4545-L4611](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4611) | `buildRuntimeEnv`（进程文件日志、OTel 环境变量映射） |
| `nodejs/src/client.ts` | [L4616-L4660](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4616-L4660)、[L4765-L4845](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4765-L4845)、[L4883-L4886](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4883-L4886) | `--log-level` 参数、stderr 转发与启动错误、进程内参数 |
| `nodejs/src/client.ts` | [L2680-L2682](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2680-L2682)、[L3195-L3197](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3195-L3197) | create/resume 前调用 `onGetTraceContext` |
| `nodejs/src/client.ts` | [L3918-L3940](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3918-L3940)、[L4162-L4174](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4162-L4174) | `ping`/`getStatus`/`getAuthStatus`；协议版本不匹配错误 |
| `nodejs/src/session.ts` | [L1049-L1051](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1049-L1051)、[L1760-L1873](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1760-L1873)、[L1917-L2156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2156) | send 时注入 trace context；广播事件处理；工具/权限执行与兜底告警 |
| `nodejs/src/generated/session-events.ts` | [L2928-L3034](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2928-L3034)、[L9632-L10039](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9632-L10039)、[L10175-L10428](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10175-L10428) | `session.error`、`assistant.usage`、`model.call_failure` |
| `nodejs/examples/file-logging.mjs` | [全文](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs) | 宿主文件日志 + 秘密过滤 |
| `docs/` | — | [observability/opentelemetry.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/observability/opentelemetry.md)、[troubleshooting/debugging.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md)、[features/usage-and-billing.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)、[features/session-limits.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-limits.md)、[features/mcp.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md)（诊断）、[features/task-analytics.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/task-analytics.md) |
| CLI 1.0.95 帮助 | `copilot help logging`、`copilot help monitoring`、`copilot help limits`、`copilot help billing` 的输出 | 日志级别、OTel 环境变量/信号清单、会话上限、计费说明（Artifact 1.0.95） |
| 探针 | [examples/runtime-probe](examples/runtime-probe/)（`results/`） | `assistant.usage` 字段、hook/工具事件顺序（Probe 1.0.95） |

## 待确认问题

1. **进程内（FFI）runtime 的日志去向**：是否也写 `$COPILOT_HOME/logs/process-*.log`？stderr 输出在哪里？（文档仅一句 "In-process connections do not start a separate logging process"，Unknown）
2. **Runtime 1.0.116-5 导出的 span/metric 清单**与 CLI 1.0.95 帮助是否一致；`OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT=SPAN_ONLY` 的确切语义（与旧布尔变量的差异）。（Unknown）
3. **`captureContent` 未设置时**，runtime 是否沿用继承环境中的 `OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT`；以及应用环境中的 `OTEL_EXPORTER_OTLP_ENDPOINT` 会否在未传 `telemetry` 时隐式开启 runtime 导出。（Inferred，待实测）
4. **TLS 静默禁用的适用范围**：CLI 帮助所说"端点为 http:// 时禁用导出"是否只在配置了 CA/mTLS 变量时成立。（Unknown）
5. **`session.rpc.debug.collectLogs` 与 `session.log` 的参数结构**及产物内容（生成的 `rpc.ts` 未在镜像中，发布 JS 不含类型）。（Unknown）
6. **`MessageOptions.requestHeaders` 对 CAPI / BYOK 请求的实际效果**（是否被过滤、是否出现在提供方日志中）。（Unknown）
7. **`github.onTelemetry` 转发的 `GitHubTelemetryNotification` 负载**与开启条件（实验性）。（Unknown）
8. **`client.getStatus().hostDiagnostics` 的内容**。（Unknown）
9. **`assistant.usage.cost` 与 `copilotUsage.totalNanoAiu` 的关系**，以及 `totalNanoAiu / 1e9` 与 AI Credits 的正式换算（文档要求以 GitHub 计费文档为准）。（Unknown）
10. **`forceStop()` 是否会丢失尚未导出的 OTel 数据**（Inferred，待实测）。
