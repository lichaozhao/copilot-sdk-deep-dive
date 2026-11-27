# 05 · 会话、上下文与流式事件（Part 3）

> **版本基线**：仓库 `microsoft/copilot-sdk`，固定 Commit [`bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`](https://github.com/microsoft/copilot-sdk/tree/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1)（SDK `2.0.3-preview.5`，Runtime `1.0.116-5`，协议版本 4）。
> **证据标签**：**Verified**（读过固定 Commit 源码，附行号链接）、**Verified (Probe 1.0.95)**（在本地 Runtime 1.0.95 / 协议 3 + 离线 Mock 模型上实测；1.0.116-5 / 协议 4 的行为可能不同）、**Verified (Artifact 1.0.95)**（在 1.0.95 制品或其 `copilot help` 输出中找到的名称/文本，只证明存在）、**Documented**（固定 Commit 的官方文档/README 所述，未在源码中确认）、**Inferred**（根据架构与代码推断）、**Unknown**（证据不足）、**Unsupported**（有明确证据表明不支持）。
> **配套示例**：[`examples/streaming/`](./examples/streaming/README.md)（交互式流式 REPL、AsyncIterable 适配器、JSONL 事件记录器、OpenTelemetry 接线）。完整事件索引见 [appendix-session-events.md](./appendix-session-events.md)，RPC 索引见 [appendix-rpc-methods.md](./appendix-rpc-methods.md)。

## 本章导读

| 主题 | 一句话结论 | 关键 API |
|---|---|---|
| 会话是什么 | `CopilotSession` 只是 runtime 中会话的**句柄**（sessionId + 连接 + 本进程的 handler）；历史、工具状态、压缩、持久化全在 runtime 里 | `client.createSession` / `client.resumeSession` |
| 会话 ID | 本地会话的 ID 由 **SDK 在客户端** `randomUUID()` 生成（除非你传入 `sessionId`），云会话由服务端分配 | `CreateSessionOptions.sessionId` |
| 持久化 | runtime 把会话写到 `$COPILOT_HOME/session-state/<id>/`（`events.jsonl`、`workspace.yaml`、`checkpoints/`、`plan.md`、`files/`），可用 `sessionFs` 改道到你的存储 | `runtime.baseDirectory`、`sessionFs` |
| 恢复 | 恢复时 SDK 新建一个会话对象；**所有回调（工具 handler、权限、hooks、onEvent……）必须重新提供**；冷恢复还需重新提供一批不持久化的配置 | `resumeSession(id, options)` |
| 上下文 | Infinite Sessions 默认开启（0.80 后台压缩 / 0.95 阻塞压缩）；系统提示可 append / customize / replace，并支持回调式 transform | `state.infiniteSessions`、`systemMessage` |
| 流式 | `events.streaming: true` 打开 `*_delta` 事件；事件是**推送**的，SDK **没有背压**；监听器同步执行、同步异常被吞 | `session.on`、`events.onEvent` |
| 完成 | 以根代理的 `session.idle` 为准（不是 `assistant.idle`，也不是 `session.task_complete`）；`sendAndWait` 超时**不会**中止 runtime 中的工作 | `sendAndWait`、`abort` |

### 八要素速览（What / Why / How / Internals / Limitations / Best Practices / Example / Source）

| 主题 | What | Why | How | Internals | Limitations | Best Practices | Example | Source |
|---|---|---|---|---|---|---|---|---|
| 创建 §3.1.1 | `createSession` 返回 runtime 会话的句柄 | 会话状态在 runtime | `sessionId?`、`name?`、`events.onEvent` | 客户端 `randomUUID()`；先注册 handler 再发 `session.create`；创建后 `options.update` 补丁 | 首条消息后才落盘（命名除外） | 带归属、不含 PII 的 ID；保存 ID | §3.1.1 代码 | client.ts L2436-L2987 |
| 生命周期 §3.1.2 | Active / Detached / Lost / Persisted / Deleted | 区分"分离"与"删除" | `disconnect()`、`deleteSession()`、`abort()` | `session.detach` / `session.delete` / `session.abort` | 断线无自动重连 | `await using` 或 try/finally | 状态图 | session.ts L3325-L3401 |
| 恢复 §3.1.3 | `resumeSession(id, options)` | 跨进程/重启继续对话 | 共用 `SessionOptionsBase` + 3 个恢复选项 | 新建会话对象、RPC 前注册、失败回滚到常驻会话 | 回调与一批配置不持久化 | 把恢复当作"重新配置" | §3.1.3 代码 | client.ts L3079-L3544 |
| 持久化 §3.1.4 | `$COPILOT_HOME/session-state/<id>/` | 可恢复、可审计 | `runtime.baseDirectory`、`sessionFs` | `COPILOT_HOME` 环境变量；provider 回调 | 需可写持久卷；日志需自行清理 | 多租户用独立目录/命名空间 | — | client.ts L4579-L4584、L1402-L1431 |
| 列举/元数据 §3.1.5 | `listSessions`/`getSessionMetadata`/`getLastSessionId` | 会话目录、清理 | 过滤 `workingDirectory` 等 | `session.list` 等 RPC | 生命周期通知范围不明 | 清理前二次确认 + 加锁 | `pruneIdleSessions` | client.ts L4201-L4529 |
| 并发 §3.1.6 | 多会话共享一条连接 | 资源复用 | 每会话串行执行器 | 同步分发；handler fire-and-forget；同 ID 初始化串行 | 无会话锁 | 应用级锁；handler 自行互斥 | — | session.ts L1724-L1873 |
| 迁移 §3.1.7 | 跨进程/跨机器继续 | 弹性部署 | 共享卷 / sessionFs / import / cloud | runtime 读写同一状态目录 | 路径可移植性未知 | 配合锁与版本固定 | — | session-persistence.md |
| 上下文 §3.2 | 压缩、记忆、系统提示、指令、层级、大输出 | 控制模型看到什么 | `state.*`、`systemMessage`、`instructions`、`tools.largeOutput` | transform 回调经 `systemMessage.transform` 回调到 SDK | 压缩有损；replace 去掉护栏 | 默认开启压缩；优先 customize | §3.2.6 代码 | types.ts L1333-L1477、L2474-L2585 |
| 流式与事件 §3.3 | 159 种推送事件 + delta | 实时 UI 与审计 | `events.streaming`、`session.on`、`events.onEvent` | 内部广播 → 类型监听器 → 通配监听器；暂存 ≤8192 | 无背压；ephemeral 不回放 | 同步监听器 + 有界缓冲；以根 `session.idle` 为完成信号 | `examples/streaming/` | session.ts L1637-L1752、client.ts L5463-L5579 |

---

## 3.1 Session 管理

### 3.1.0 心智模型：SDK 持有句柄，runtime 持有会话

**What**：一个 `CopilotClient` 拥有一条到 runtime 的 JSON-RPC 连接；同一连接上可以多路复用任意多个会话。SDK 侧的 `CopilotSession` 只保存 `sessionId`、连接引用，以及只能存在于本进程的回调（工具 handler、权限 handler、hooks、事件监听器、transform 回调等）——见 [session.ts L615-L665](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L615-L665) 的字段列表。**Verified**

**Why**：Agent Loop、模型调用、内置工具、MCP、权限引擎、上下文压缩、会话持久化都在 runtime 中（见 [01-architecture.md](./01-architecture.md)）。理解这一点就能推导出本章大部分行为：历史不在 SDK 里，`getEvents()` 要发 RPC；进程退出后句柄失效但会话仍在磁盘上；恢复时回调必须重新注册。

```mermaid
flowchart LR
    subgraph App["你的 Node.js 进程"]
        C["CopilotClient<br/>sessions: Map: sessionId → CopilotSession<br/>heldSessionEvents (≤ 8192)"]
        S1["CopilotSession A<br/>(tool/permission/hook handlers,<br/> event listeners)"]
        S2["CopilotSession B"]
        C --- S1
        C --- S2
    end
    subgraph RT["Copilot runtime（进程内 FFI / 子进程 / TCP 服务器）"]
        M["Session manager"]
        RA["Session A（内存中 = resident）<br/>对话历史 · 队列 · 压缩 · 工具状态"]
        RB["Session B"]
        M --- RA
        M --- RB
    end
    C <-->|"JSON-RPC：session.create/resume/send/abort/detach…<br/>通知：session.event / session.lifecycle"| M
    RA -->|"写入"| D[("$COPILOT_HOME/session-state/A/<br/>events.jsonl · workspace.yaml<br/>checkpoints/ · plan.md · files/")]
    RB -->|"写入"| D2[("…/session-state/B/")]
```

| 状态/资源 | 位于 | 进程退出后 | 证据 |
|---|---|---|---|
| 对话历史、工具调用结果、计划、工作区文件 | runtime + 磁盘 | 保留，可恢复 | **Documented** [session-persistence.md L527-L554](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md) |
| 消息队列、正在运行的轮次、子代理 | runtime 内存 | 随 runtime 退出而中断（可用 `continuePendingWork` 部分恢复） | **Documented** [agent-loop.md L92-L102](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md) |
| 工具/权限/hook/事件回调 | SDK 进程内存 | 丢失，恢复时必须重新提供 | **Verified** [client.ts L3109-L3172](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3109-L3172) |
| BYOK API Key、托管策略注入、部分开关 | 不持久化 | 恢复时重新提供 | **Documented** / **Verified**（见 §3.1.3 表） |

### 3.1.1 创建会话

**What**：`client.createSession(options)` 在 runtime 中创建会话并返回 `CopilotSession`。如果客户端尚未连接，会自动 `start()`（[client.ts L2473-L2485](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2473-L2485)）。**Verified**

**How**（类型已检查，可直接用于 v2）：

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    sessionId: `tenant-acme-${crypto.randomUUID()}`, // 可选：不传则由 SDK 生成 UUID
    name: "Quarterly report review",                 // 可选：命名后立即持久化
    model: "gpt-5",
    permissions: { onRequest: approveAll },
    events: { streaming: true, onEvent: (e) => console.log(e.type) },
});
console.log(session.sessionId, session.workspacePath);
```

**Internals**（**Verified**）：

1. **ID 在客户端生成**。`createSession` 计算 `config.sessionId ?? (config.cloud != null ? undefined : randomUUID())`（[client.ts L2453](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2453)），注释写明这样做是为了在 RPC **之前**完成路由注册，因为 runtime 在处理 `session.create` 期间就可能回调 SDK（例如 `sessionFs.writeFile`）（[client.ts L2568-L2577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2568-L2577)）。
   > ⚠️ 文档/代码不一致：`CreateSessionOptions.sessionId` 的 JSDoc 写的是 "If not provided, the server generates one"（[types.ts L3042-L3045](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3042-L3045)），但实现对本地会话是客户端生成。以实现为准。
2. **同一 ID 的初始化串行化**：create / resume / delete 都会先 `acquireSessionInitialization(sessionId)`，同一 ID（对 UUID 形式的 ID 还包括大小写无关的前缀重叠，[client.ts L243-L249](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L243-L249)）上的操作排队执行，在该会话自己的初始化回调里重入会直接报错（[client.ts L2499-L2556](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2499-L2556)）。
3. **先注册、后 RPC**：`initializeSession()` 依次注册工具、canvas、命令、权限 handler、交互 handler、hooks、skill provider、memory store、transform 回调、`events.onEvent`（作为通配监听器）、sessionFs provider，然后 `routeSession()`（[client.ts L2598-L2656](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2598-L2656)），之后才发送 `session.create`（[client.ts L2684-L2877](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684-L2877)）。
4. **响应校验**：响应里的 `sessionId` 必须与本地 ID 一致，否则抛错；随后设置 `capabilities`、`workspacePath`、`permissionModeResult`（[client.ts L2879-L2926](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2879-L2926)）。
5. **创建后补丁**：`skipCustomInstructions`、`agents.localDiscoveryOnly`、`git.coauthorEnabled` 等并不在 `session.create` 负载里，而是创建后通过 `session.rpc.options.update(patch)` 下发；`"empty"` 模式下还会强制默认值；补丁失败会尽力 `disconnect()` 后抛出（[client.ts L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434)）。
6. **失败回滚**：任何一步失败都会 `_markDisconnected()` 并恢复被替换的旧路由；云会话会尝试 `session.delete` 清理（[client.ts L2932-L2974](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2932-L2974)）。

```mermaid
sequenceDiagram
    participant App
    participant SDK as CopilotClient / CopilotSession
    participant RT as Copilot runtime
    App->>SDK: createSession(options)
    SDK->>SDK: start()（未连接时）
    SDK->>SDK: sessionId = options.sessionId ?? randomUUID()
    SDK->>SDK: acquireSessionInitialization(sessionId)
    SDK->>SDK: new CopilotSession + 注册 handlers / onEvent + routeSession
    SDK->>SDK: onGetTraceContext()（可选）
    SDK->>RT: session.create {sessionId, name, model, tools, events, state, …, traceparent?}
    RT-->>SDK: session.event（如 managed_settings_resolved…，已可路由）
    RT-->>SDK: {sessionId, workspacePath, capabilities, permissionModeResult}
    SDK->>RT: session.options.update（skipCustomInstructions 等，按需）
    SDK-->>App: CopilotSession
```

**`name` 选项**：创建时命名，等价于 `session.name.set`；规则为非空、首尾无空白、≤100 个 UTF-16 单元、无控制字符和双引号；**命名会让会话从一开始就持久化**（无需跑一轮即可被列出和恢复）；云会话会拒绝该选项（[types.ts L3046-L3053](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3046-L3053)）。**Verified**

**云会话**：`cloud: { repository? }` 时 ID 由服务端分配，会话对象在响应到达后才注册（[client.ts L2898-L2912](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2898-L2912)）；在此之前到达的事件只能暂存（见 §3.3.9）。`createSession` 在远端 worker 连接并报告 `session.start` 后才返回，60 秒未连接则失败（[cloud-sessions.md L206-L229](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md)）。**Verified** / **Documented**

**Limitations**
- 会话在处理第一条消息后才落盘（命名会话除外）；只创建不发送的会话不会出现在 `listSessions()` 中（[session-persistence.md L7](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）。**Documented**
- 自定义 `sessionId` 的字符集/长度限制 SDK 未校验（只有 `name` 有校验规则）。runtime 侧是否限制：**Unknown**。由于 ID 会成为磁盘目录名，建议只用 `[A-Za-z0-9._-]`（**Inferred**）。

**Best Practices**
- 用带归属信息的 ID（如 `tenant-<id>-<uuid>`）便于审计和清理（文档推荐模式见 [session-persistence.md L556-L582](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)），但**不要把邮箱等个人信息放进 ID**——它会出现在路径、日志和遥测里（**Inferred**）。
- 自己保存 `session.sessionId`；需要事件的应用一律通过 `events.onEvent` 订阅（见 §3.3）。

### 3.1.2 生命周期状态机

```mermaid
stateDiagram-v2
    [*] --> Initializing: createSession() / resumeSession()
    Initializing --> [*]: RPC 失败（回滚路由，_markDisconnected）
    Initializing --> Active: session.create / session.resume 成功

    state Active {
        [*] --> Idle
        Idle --> Running: send() / sendAndWait()
        Running --> Running: 工具调用循环 · steering(immediate) · 排队(enqueue)
        Running --> Idle: 根代理 session.idle
        Running --> Idle: abort() → abort 事件 + session.idle(aborted=true)
    }

    Active --> Detached: session.disconnect()（RPC session.detach）
    Active --> Lost: 连接关闭 / runtime 崩溃（SDK 侧 _markDisconnected）
    Detached --> Persisted
    Lost --> Persisted
    Persisted --> Initializing: resumeSession(id)（warm 或 cold）
    Active --> Deleted: client.deleteSession(id)
    Persisted --> Deleted: client.deleteSession(id)
    Persisted --> Unloaded: runtime 空闲超时（sessionIdleTimeoutSeconds）
    Unloaded --> Initializing: resumeSession(id)
    Deleted --> [*]
```

| 转移 | API → RPC | 效果 | 证据 |
|---|---|---|---|
| 发送 | `send()` → `session.send` | 返回 user message ID（不是助手回复 ID），消息被**接纳**即返回 | **Verified** [session.ts L1028-L1047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1047) |
| 中止 | `abort()` → `session.abort` | 中止当前轮，会话继续可用；空闲时调用也成功 | **Verified** [session.ts L3377-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3377-L3401)；**Documented** [v2-breaking-changes.md L587-L589](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md) |
| 分离 | `disconnect()` → `session.detach`（最多尝试 2 次） | 释放本进程资源，**磁盘数据保留**；支持 `await using` | **Verified** [session.ts L3325-L3375](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3325-L3375) |
| 连接丢失 | — | 所有挂起的 `sendAndWait` 以 "Session disconnected while waiting for a response" 失败，工具 handler 的 `signal` 被 abort，所有监听器/handler 被清空 | **Verified** [session.ts L1545-L1609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1545-L1609) |
| 删除 | `client.deleteSession(id)` → `session.delete` | 永久删除磁盘数据；取消路由；丢弃暂存事件，避免同 ID 新会话收到旧事件 | **Verified** [client.ts L4225-L4263](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4225-L4263) |
| 空闲卸载 | runtime `--session-idle-timeout N` | 无活动的会话被自动清理；有活动工作（运行中的命令、后台代理）的会话受保护。清理是否删除磁盘数据：**Unknown**（文档只说 "cleaned up"；**Inferred** 为卸载内存中的会话） | **Documented** [session-persistence.md L735-L758](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md) |

> 注意：`disconnect()` 之后会话对象不可再用（`on()` 会抛 "Session is disconnected"，[session.ts L1689-L1691](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1689-L1691)）；要继续对话必须 `resumeSession`。

### 3.1.3 恢复会话（resumeSession）

**What**：`client.resumeSession(sessionId, options)` 重新附着到一个已存在的会话（[client.ts L3021-L3023](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3021-L3023)）。`ResumeSessionOptions` 继承 `SessionOptionsBase`，额外有三个恢复专用选项（[types.ts L3067-L3098](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3067-L3098)）。**Verified**

| 选项 | 默认 | 语义 |
|---|---|---|
| `continuePendingWork` | `false` | `true`：上次挂起时仍在进行的工具调用与权限提示继续保持挂起，等待调用方通过底层 RPC（`session.tools.handlePendingToolCall`、`session.permissions.handlePendingPermissionRequest`）给出结果；**不会**重新发出已恢复的权限请求，也**不会**重新调用权限 handler 或已派发的外部工具回调。若挂起调用被记录为"由 SDK handler 处理"且本次恢复又为该工具注册了 handler，则旧回调被中断而不是重放；无 handler 的调用保持挂起。`false`：挂起工作按"中断"处理，已持久化的完成结果保留 |
| `allowTranscriptRecovery` | `true`（所有模式） | 允许 runtime 修复损坏的 transcript；设为 `false` 时，需要丢弃损坏记录或移动 `session.start` 的加载会以 JSON-RPC 错误 `-32075` 失败。修复情况通过 `session.transcriptRecovery`（计划的备份路径、无效行号、`session.start` 是否移动）报告；备份在下一次持久写入时才真正写出（[session-persistence.md L170-L192](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)，[types.ts L3100-L3108](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3100-L3108)） |
| `suppressResumeEvent` | `false` | 不发出 `session.resume` 事件，适合"只是重连、不想触发恢复副作用"的场景 |

`continuePendingWork: true` 的冷恢复还会启动一个恢复循环：不可恢复的工具得到"已中断"结果而不重放，只有被中断的 `ask_user`、有日志记录的 elicitation 和本身可恢复的工作会继续驱动模型（[agent-loop.md L92-L102](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)）。**Documented**

**Internals**（**Verified**，[client.ts L3079-L3544](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3079-L3544)）：

1. 总是 `new CopilotSession(...)`，并在 RPC 之前注册 `config` 里的全部回调和 `events.onEvent`——**SDK 不会从旧对象复制任何 handler**（[L3109-L3172](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3109-L3172)）。
2. 路由切换到新对象并记录 `pendingSessionResumes`，随后投递此前暂存的事件，再发送 `session.resume`（[L3194-L3214](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3194-L3214)）。负载与 create 基本同构，另含 `allowTranscriptRecovery`、`suppressResumeEvent`、`continuePendingWork`（[L3214-L3414](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3214-L3414)）。
3. 响应可能返回**不同的** `sessionId`（例如启用 `autoModeRecovery` 时允许用 UUID 前缀恢复，[L3090-L3107](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3090-L3107)），SDK 会改写会话 ID 并重新路由（[L3416-L3438](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3416-L3438)）。
4. 失败时恢复原来的常驻会话路由（"runtime keeps the resident session's bindings when a resume fails"，[L3497-L3524](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3497-L3524)）。
5. 同一 client 内对同一 ID 再次 resume 成功后，新对象接管路由；旧对象不再收到事件，但源码中没有对它调用 `_markDisconnected()`（**Inferred**：应自行 `disconnect()` 旧句柄，避免误用）。

**Warm vs Cold**：源码注释大量使用 "resident / warm resume" 与 "cold resume" 两个词。

| | Warm（resident）恢复 | Cold 恢复 |
|---|---|---|
| 场景 | 会话仍加载在**同一个 runtime 进程**里（例如你 `disconnect()` 后在同一 runtime 上重连，或另一个客户端仍附着） | runtime 重启、或会话从磁盘加载（不同进程/机器） |
| 历史 | 复用内存中的历史，不重新校验存储（`allowTranscriptRecovery` 不生效） | 从 `events.jsonl` 重放 |
| 省略的选项 | 很多选项"省略即保留当前值"（如 `diagnostics`、`agents.includedBuiltinAgents`、`execution.autopilot`、`tools.imageGeneration.enabled`） | 省略即恢复默认值 |
| `session.resume` 事件 | `data.sessionWasActive` 可能为 `true` | — |

**恢复时必须重新提供的内容**（**Verified** 指 JSDoc 明确写明；其余见证据列）：

| 内容 | 何时需要 | 证据 |
|---|---|---|
| 全部 SDK 回调：`tools.definitions`（含 handler）、`permissions.onRequest`、`interaction.on*`、`hooks.handlers`、`systemMessage` 中的 transform 回调、`events.onEvent`、`mcp.onAuthRequest`、`state.memory.storeMemory`、`state.createSessionFsProvider`、`github.tokenProvider`、BYOK `bearerTokenProvider` | **每次**恢复（warm 也一样，因为它们只存在于 SDK 进程） | **Verified** [client.ts L3109-L3192](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3109-L3192) |
| BYOK `inference.providers`（含 API Key） | 每次 | **Documented** [session-persistence.md L494-L525](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)（"API keys are never persisted to disk"） |
| `skills.provider` | 每次 | **Verified** [types.ts L4230](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4230)；**Documented** README L449 |
| `tools.imageGeneration`（enabled / watermark / saveToDisk） | runtime 重启后 / 冷恢复 | **Verified** [types.ts L1004-L1029](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1004-L1029) |
| `execution.autopilot` | 冷恢复 | **Verified** [types.ts L4384-L4391](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4384-L4391) |
| `permissions.sandbox` | 冷恢复 | **Verified** [types.ts L4461-L4468](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4461-L4468) |
| `permissions.hostPolicyPreCheck` | 每次 | **Verified** [types.ts L4453-L4460](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4453-L4460) |
| `policy.managedSettings`、`policy.excludedManagedSettings` | 每次（省略即清除注入层，warm/cold 行为一致） | **Verified** [types.ts L3944-L3977](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3944-L3977) |
| `experiments.flags` | runtime 重启后 | **Verified** [types.ts L3987-L3991](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3987-L3991) |
| `inference.allowMultipleToolCalls` | 冷恢复 | **Verified** [types.ts L3869-L3874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3869-L3874) |
| `agents.includedBuiltinAgents` | runtime 重启后 | **Verified** [types.ts L4186-L4193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4186-L4193) |
| `filesystem.additionalDirectories` | 每次 | **Verified** [types.ts L4368-L4373](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4368-L4373) |
| `extensionPaths` | 拥有方恢复时 | **Verified** [types.ts L3004-L3011](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3004-L3011) |
| `interaction.autoModeRecovery` | 每次 | **Verified** [types.ts L4167-L4175](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4167-L4175) |
| `diagnostics`（MCP 诊断） | 冷加载需要重新开启 | **Verified** [types.ts L2967-L2976](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2967-L2976)；**Documented** [mcp.md L706-L709](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/mcp.md) |
| `github.interactiveUser` | 冷恢复 | **Documented** [nodejs/README.md L445](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md) |
| `mcp.servers`、`events.streaming`、`workingDirectory`、`systemMessage` | 是否持久化：**Unknown**（resume 负载照常携带这些字段，省略时发送 `undefined`）。**Inferred**：一律与创建时保持一致地重新提供最稳妥 | [client.ts L3244-L3398](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3244-L3398) |

runtime 自己会持久化并在冷恢复时还原的：对话历史、工具结果、`plan.md` 与 `files/`（**Documented**）；Auto 路由偏好 `github.capi.autoTier`（**Verified** [types.ts L2720-L2729](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2720-L2729)）；`session.resume` 事件还回显 `selectedModel`、`reasoningEffort`、`contextTier`、`sessionLimits`、`eventCount`、`alreadyInUse`、`sessionWasActive` 等（[session-events.ts L2781-L2874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2781-L2874)，**Verified**）。权限授予只"部分持久化"：被会话所属连接标注为人工答复的"本会话内批准"会恢复，未标注或自动批准不会（**Documented** [session-persistence.md L552](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）。

**Example**：用同一份 `SessionOptionsBase` 创建和恢复（示例 [`stream-chat.ts`](./examples/streaming/src/stream-chat.ts) 的做法）：

```typescript
import { CopilotClient, type SessionOptionsBase } from "@microsoft/copilot-sdk";

declare const tools: SessionOptionsBase["tools"];
declare const onRequest: NonNullable<SessionOptionsBase["permissions"]>["onRequest"];

const client = new CopilotClient({ mode: "coding-agent" });
const shared: SessionOptionsBase = {
    model: "gpt-5",
    permissions: { onRequest },
    tools,
    events: { streaming: true, onEvent: (e) => console.log(e.type) },
};

const lastId = await client.getLastSessionId();
const session = lastId
    ? await client.resumeSession(lastId, { ...shared, continuePendingWork: false })
    : await client.createSession(shared);
if (session.transcriptRecovery) {
    console.warn("transcript repaired:", session.transcriptRecovery.invalidLineNumbers);
}
```

**Best Practices**
- 把"创建配置"抽成一个函数/常量，create 与 resume 共用；把恢复当成"重新配置一次会话"。
- 默认 `continuePendingWork: false`；只有在你**确实**会通过底层 RPC 处理遗留的挂起调用时才打开它（另见 [06-tool-system.md](./06-tool-system.md) 的声明式工具与 `session.rpc.tools.listPendingRequests`）。
- 生产环境保留 `allowTranscriptRecovery: true`，并监控 `session.transcriptRecovery`；需要"宁可失败也不修改 transcript"的合规场景再设为 `false`。

### 3.1.4 持久化：存什么、存在哪

**What / Where**：runtime 以 `COPILOT_HOME` 为根目录保存会话状态。SDK 把 `runtime.baseDirectory` 映射为 `COPILOT_HOME`（进程内模式还额外设置 `COPILOT_CACHE_HOME=<baseDirectory>/cache`），未设置时 runtime 使用默认的 `~/.copilot`（[client.ts L4579-L4584](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4579-L4584)，**Verified**）。目录结构（**Documented** [session-persistence.md L527-L544](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）：

```
$COPILOT_HOME/session-state/<sessionId>/
├── events.jsonl        # 会话事件日志（持久化事件的有序 JSONL）
├── workspace.yaml      # 会话元数据（含 created_by_session_id 血缘）
├── checkpoints/        # 压缩摘要：index.md、001-<title>.md …
├── plan.md             # 代理的计划状态（如有）
└── files/              # 会话产物（代理创建的文件）
```

补充事实：
- 实测 `session.workspacePath` 即该目录（`…/.copilot/session-state/<uuid>`）。**Verified (Probe 1.0.95)**（`probe3.json` 的 `workspacePath`）。`workspacePath` 仅在启用 Infinite Sessions 时有值（[session.ts L947-L954](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L947-L954)）。**Verified**
- 图像生成的 `saveToDisk` 写入该目录的 `images/` 子目录（[types.ts L1020-L1029](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1020-L1029)）。**Verified**
- `workspace.yaml` 记录会话管理功能创建的血缘 `created_by_session_id`（[session-management.md L103-L109](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/session-management.md)）。**Documented**
- 事件日志轮转：在 runtime 进程环境设置 `COPILOT_SESSION_EVENT_LOG_ROTATION_BYTES` 后，`events.jsonl` 达到阈值时可归档为 `events.N.jsonl` 并以"前驱链接 + 检查点事件"开头的新文件替换；恢复只读新头文件，读取历史时会遍历归档（[session-persistence.md L194-L232](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）。对应事件 `session.journal_link`、信封字段 `checkpoint`（见 [appendix-session-events.md](./appendix-session-events.md)）。**Documented** / **Verified**
- 与工作区相关的 RPC：`session.rpc.workspaces.*`（`listFiles`/`readFile`/`listCheckpoints`/`readCheckpoint`/`diff` …）、`session.rpc.plan.read|update|delete`，均为实验性（见 [appendix-rpc-methods.md](./appendix-rpc-methods.md)）。**Verified**（dist rpc.js L5034-L5199）

**sessionFs：把持久化改道到你的存储**（**Verified** [types.ts L3496-L3534](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3496-L3534)、[client.ts L1402-L1431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1402-L1431)）：
- 客户端级 `sessionFs: { initialCwd, sessionStatePath, conventions: "posix" | "windows", capabilities?: { sqlite?, binary?, readFileRange? } }`，连接时 SDK 注册为会话文件系统提供者；
- 每个会话必须提供 `state.createSessionFsProvider(session)`，否则 create/resume 直接抛错；声明的 capability 必须真正实现（如 `sqlite` → `provider.sqlite`）；
- provider 需要实现 `readFile/writeFile/appendFile/exists/stat/mkdir/readdir/readdirWithTypes/rm/rename`，可选 `readFileBytes/writeFileBytes/readFileRange/sqlite`（[sessionFsProvider.ts L127-L175](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L127-L175)）；
- 不声明 `sqlite` 时，runtime 不提供 SQL 工具和 todo 跟踪（[types.ts L3517-L3524](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3517-L3524)）；
- 使用 sessionFs 时，持久的权限选择（`permissions.json`、`settings.json`、`config.json`）也写到 provider 的 `sessionStatePath` 下，且**不**回退到宿主文件；同一命名空间内的会话共享这些授权（[session-persistence.md L142-L168](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)，[multi-tenancy.md L432-L467](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/multi-tenancy.md)）。**Documented**
- 事件日志轮转要求 provider 用 `rename` 实现原子替换（[session-persistence.md L223-L227](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）。**Documented**
- `"empty"` 模式要求设置 `runtime.baseDirectory` 或 `sessionFs` 之一（[types.ts L551-L561](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L551-L561)）。**Verified**

**空闲超时**：`RuntimeConnection.forDefault|forInProcess|forSpawnedStdio|forSpawnedTcp({ sessionIdleTimeoutSeconds })` → runtime 参数 `--session-idle-timeout N`（[client.ts L4648-L4656](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4648-L4656)、进程内 [L4893-L4895](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4893-L4895)）；默认 0 = 不超时（[L1356-L1359](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1356-L1359)）；附着到外部 runtime（`forTcp`）时不能设置，否则构造函数抛 "Cannot configure runtime startup options for an attached runtime"（[L1220-L1240](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1240)）。**Verified**

**Limitations**
- `~/.copilot/session-state/` 必须可写；容器中要挂载持久卷（[session-persistence.md L827-L865、L887-L894](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）。**Documented**
- 事件日志不是恒定大小：轮转只限制"头文件"增长，归档仍需你自己清理（同上 L208-L213）。**Documented**
- 磁盘上的 `events.jsonl` 格式属于 runtime 内部实现（`session.start.data.version` 为事件格式版本号，[session-events.ts L2664](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2664)），**不要**在应用里直接解析或改写它；要读历史请用 `getEvents()` 或 RPC（§3.3.6）。**Inferred**

### 3.1.5 列举、元数据与删除

| API | RPC | 返回/效果 | 证据 |
|---|---|---|---|
| `client.listSessions(filter?)` | `session.list` | `SessionMetadata[]`；过滤字段 `workingDirectory`（线上名 `cwd`）/`gitRoot`/`repository`/`branch` | **Verified** [client.ts L4300-L4327](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4300-L4327)、[types.ts L3539-L3573](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3539-L3573) |
| `client.getSessionMetadata(id)` | `session.getMetadata` | 单个会话 O(1) 查询；不存在返回 `undefined` | **Verified** [client.ts L4348-L4369](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4348-L4369) |
| `client.getLastSessionId()` | `session.getLastId` | 最近会话 ID（无则 `undefined`） | **Verified** [client.ts L4201-L4205](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4201-L4205) |
| `client.deleteSession(id)` | `session.delete` | 永久删除；失败抛错 | **Verified** [client.ts L4225-L4263](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4225-L4263) |
| `client.onLifecycle(type?, h)` | 通知 `session.lifecycle` | `session.created/deleted/updated/foreground/background` | **Verified** [client.ts L4473-L4529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4473-L4529)、[L5091-L5093](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5091-L5093) |

`SessionMetadata` 包含 `sessionId`、`startTime`、`modifiedTime`（均转换为 `Date`）、`summary?`、`isRemote`、`context?`（创建时的工作目录与 Git 信息）、`clientName?`（创建者）、`lastClientName?`（最近真正"运行"过该会话的客户端；只读式恢复不改变它）。**Verified**

> 类型注释把生命周期事件标为 "for TUI+server mode"（[types.ts L3612-L3686](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3612-L3686)）。普通 SDK 托管的 runtime 是否也发出 `session.created/deleted/updated`：**Unknown**。生产代码不要依赖它做业务逻辑。

服务器级 RPC 还提供了更多会话管理能力（均为 `client.rpc.sessions.*`，多为实验性，**Verified** 于 dist rpc.js）：`fork`（从持久化历史分叉新会话）、`import`（校验并导入语义化 JSONL 会话）、`checkInUse`（哪些会话被其他运行中的进程持有）、`releaseLock`、`save`（刷新待写事件）、`getSizes`、`pruneOld`、`bulkDelete`、`readPersistedEvents`（不激活会话地分页读取持久事件）。完整列表见 [appendix-rpc-methods.md](./appendix-rpc-methods.md)。

**Example：按空闲时间清理**（改写自 [session-persistence.md L613-L695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)；类型已检查）：

```typescript
import type { CopilotClient } from "@microsoft/copilot-sdk";

export async function pruneIdleSessions(client: CopilotClient, maxIdleMs: number, isLocked: (id: string) => boolean) {
    for (const meta of await client.listSessions()) {
        if (meta.isRemote || Date.now() - meta.modifiedTime.getTime() <= maxIdleMs) continue;
        if (isLocked(meta.sessionId)) continue; // 你的应用级锁：正在使用的会话不要删
        const latest = await client.getSessionMetadata(meta.sessionId); // 列表可能已过期
        if (latest && Date.now() - latest.modifiedTime.getTime() > maxIdleMs) {
            await client.deleteSession(meta.sessionId);
        }
    }
}
```

### 3.1.6 并行会话、线程安全与 Session↔Runtime 关系

**并行会话**：一个客户端可以同时持有多个独立会话（[nodejs/README.md L1919-L1930](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)），它们共享一条连接和一个 runtime（进程内模式下就是你的 Node 进程）。SDK 按 `sessionId` 把 `session.event` 通知路由到对应对象（[client.ts L5463-L5487](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5487)）。**Verified**。资源与扩展性考量见 [14-performance-deployment.md](./14-performance-deployment.md)。

**"线程安全"在 Node 里的含义**：

| 层面 | 事实 | 证据 |
|---|---|---|
| 事件分发 | 单线程、同步：收到通知后在同一调用栈里依次调用内部广播处理、类型监听器、通配监听器 | **Verified** [session.ts L1724-L1752](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752) |
| 工具 / 权限 handler | 以 `void this._executeToolAndRespond(...)` 方式 fire-and-forget 启动，**多个 handler 可以交错并发**（在 `await` 点切换） | **Verified** [session.ts L1779-L1791](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1779-L1791)、[L1813-L1821](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1813-L1821) |
| 并行工具调用 | `inference.allowMultipleToolCalls` 默认 `true`；设为 `false` 只是给模型提供方的提示，"handlers may run concurrently" | **Verified** [types.ts L3869-L3874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3869-L3874)；**Documented** [agent-loop.md L41-L63](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md) |
| 同一会话并发 `send()` | SDK 不加锁；runtime 用队列处理（默认 enqueue，FIFO），所以并发 send 是安全的，但顺序取决于到达 runtime 的顺序 | **Documented** [steering-and-queueing.md L272-L274、L492-L498](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/steering-and-queueing.md) |
| create/resume/delete 同一 ID | SDK 按 ID 串行化 | **Verified** [client.ts L2499-L2556](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2499-L2556) |
| 多客户端/多进程访问同一会话 | 文档明确：SDK **不提供**会话锁，同一会话的并发访问是未定义行为，需应用级锁（Redis 等） | **Documented** [session-persistence.md L887-L929](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)、[scaling.md L245](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/scaling.md) |
| runtime 侧的占用标记 | `session.start` / `session.resume` 事件带 `alreadyInUse`；`client.rpc.sessions.checkInUse` 返回"被其他运行中进程持有"的会话；`sessions.releaseLock` 释放本进程持有的锁 | **Verified** [session-events.ts L2576](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2576)、[L2785](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2785)；dist rpc.js L460、L500。锁的强制语义：**Unknown** |

**多客户端协作**：多个 SDK 客户端可以连到同一个 runtime（`forTcp`）。权限 handler 返回 `{ kind: "no-result" }` 表示"本客户端不回答，留给另一个客户端"（[nodejs/README.md L2295-L2307](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)）；附着前已被他人回答的请求作为 "settled" 事件只投递给观察者，不再触发 handler（[client.ts L5526-L5553](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5526-L5553)）。**Verified**

**Best Practices**
- 给每个会话一个"串行执行器"（Promise 链或队列），把 create/resume/send/disconnect/delete 都放进去；跨进程时用分布式锁（文档示例见 [session-persistence.md L615-L695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）。
- 工具 handler 访问共享资源时自己做互斥；不要假设一次只有一个 handler 在运行。
- 监听器保持同步且轻量：一个阻塞 100 ms 的同步监听器会阻塞整个连接上所有会话的消息处理（**Inferred**：单线程事件循环）。

### 3.1.7 跨进程恢复与跨机器迁移

| 方案 | 适用 | 做法 | 证据 / 状态 |
|---|---|---|---|
| 同机不同进程 | 进程重启、多 worker | 指向同一 `COPILOT_HOME`（或同一 `baseDirectory`），`resumeSession(id, …)` | **Documented**（[session-persistence.md L234-L256](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md) 的 "Client A / Client B" 图） |
| 共享存储 | 容器重启/迁移、多副本 | 把 `session-state/` 挂到持久卷（Azure File Share、NFS），任何 runtime 都能恢复任何会话；必须配合应用级锁 | **Documented** [session-persistence.md L827-L865](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)、[scaling.md L374、L518-L520](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/scaling.md) |
| `sessionFs` | 对象存储/数据库、租户隔离路径 | 客户端 `sessionFs` + 会话 `state.createSessionFsProvider`；恢复时连回同一命名空间 | **Verified** / **Documented**（§3.1.4） |
| 导入/分叉 | 把历史搬到新会话 | `client.rpc.sessions.import`（语义化 JSONL）、`client.rpc.sessions.fork`、`session.rpc.history.importConversation`（追加消息、工具调用与结果，不调用模型也不执行工具，见官方示例 [session-import.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-import.ts)） | **Verified**（RPC 存在与描述）；参数细节见生成类型 |
| 云会话 | 在 GitHub 托管算力上运行 | `createSession({ cloud: {...} })`；恢复走标准 `resumeSession`，不要再传 `cloud` | **Documented** [cloud-sessions.md L282-L295](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md) |
| Remote 会话 | 在 GitHub Web/移动端**只读查看** | `session.rpc.remote.enable({ mode: "export" })`；这是历史导出，不是迁移或远程控制 | **Documented** [remote-sessions.md L1-L16](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/remote-sessions.md) |

**Unknown**（需要实测确认的迁移风险）：
- 直接复制 `session-state/<id>/` 到另一台机器后冷恢复是否完全可用——事件中记录了绝对路径（`session.start.data.context.cwd` 等），工作目录不同会怎样；
- 不同 runtime 版本之间 `events.jsonl` 的前/后向兼容范围（文档只说明了较旧 runtime 可回放已知检查点事件但会丢弃链接，[session-persistence.md L229-L232](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)）；
- 持久化的权限授予、MCP OAuth token（`mcp.oauthTokenStorage`）在跨机器后的行为。

---

## 3.2 上下文管理

### 3.2.1 对话历史在哪里、谁来管

**What**：对话历史（系统/开发者消息、用户消息、助手消息、工具调用与结果）完全由 runtime 维护；每一次模型调用都会带上完整的累计上下文（[agent-loop.md L37](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)）。SDK 本身不缓存历史：`session.getEvents()` 每次都发 `session.getMessages` RPC（[session.ts L3283-L3309](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3283-L3309)）。**Documented** / **Verified**

**Why 重要**：上下文管理的所有"旋钮"都是**发给 runtime 的配置**或**对 runtime 的 RPC**，而不是你在应用里拼接 messages 数组。想让模型"忘掉"什么、"记住"什么，都要通过下面这些机制。

| 机制 | 作用对象 | 入口 | 本节 |
|---|---|---|---|
| Infinite Sessions（自动压缩） | 对话窗口 | `state.infiniteSessions` | §3.2.2 |
| Session Memory rollover | 使用上下文管理工具的模型 | 同上（阈值语义不同） | §3.2.3 |
| 手动历史操作 | 对话窗口 | `session.rpc.history.*` | §3.2.4 |
| Memory / 跨会话存储 | 跨轮次、跨会话的事实 | `state.memory`、`state.enableCrossSessionStore` | §3.2.5 |
| 系统提示 | 系统消息 | `systemMessage` | §3.2.6 |
| 自定义指令 | 系统消息中的 `custom_instructions` 段 | `instructions.*` | §3.2.7 |
| 上下文层级 | 模型窗口大小 | `inference.contextTier` | §3.2.8 |
| 用量与预算 | 计费与窗口占用 | `assistant.usage`、`session.usage_info`、`execution.limits` | §3.2.9 |
| 大工具输出落盘 | 工具结果 | `tools.largeOutput` | §3.2.10 |

用户消息在进入模型前会被 runtime 改写（例如附加时间戳等），改写结果保存在 `user.message.data.transformedContent`（[session-events.ts L7573](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L7573)）；实测 BYOK 请求中用户文本被 `<current_datetime>…</current_datetime>` 包裹，系统提示约 2 万字符。**Verified** / **Verified (Probe 1.0.95)**

### 3.2.2 Infinite Sessions：自动压缩

**What**：`state.infiniteSessions: { enabled?: true, backgroundCompactionThreshold?: 0.80, bufferExhaustionThreshold?: 0.95 }`（[types.ts L2474-L2499](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2474-L2499)）。阈值是**上下文利用率**（0.0–1.0），不是 token 数。默认开启；关闭必须写 `{ enabled: false }`（空对象不等于关闭，[v2-breaking-changes.md L306](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md)）。**Verified** / **Documented**

**How it works**（**Verified** 类型注释 + **Documented**）：
1. 利用率达到 `backgroundCompactionThreshold` 时，runtime 在后台用 LLM 对较早的历史做摘要，会话继续处理；
2. 达到 `bufferExhaustionThreshold` 时，会话阻塞直到压缩完成，防止溢出；
3. 摘要应用后写入 `checkpoints/NNN-<title>.md`，并发出 `session.compaction_complete`（含 `checkpointNumber`、`checkpointPath`、`preCompactionTokens`、`postCompactionTokens`、`tokensRemoved`、`summaryContent`、`compactionTokensUsed`）。

```mermaid
sequenceDiagram
    participant RT as runtime
    participant App as 监听器
    RT-->>App: session.usage_info {currentTokens, tokenLimit}（每次窗口变化）
    Note over RT: 利用率 ≥ 0.80
    RT-->>App: session.compaction_start {trigger:"threshold", execution:"background", …}
    RT-->>App: session.compaction_summarized（ephemeral：摘要已生成、尚未应用）
    RT-->>App: session.compaction_complete {success, pre/postCompactionTokens, checkpointPath, compactionTokensUsed}
    Note over RT: 若利用率 ≥ 0.95 且压缩未完成 → 当前轮阻塞等待
```

相关事件与类型（**Verified**，行号见 [appendix-session-events.md](./appendix-session-events.md)）：

| 事件 | 持久化 | 说明 |
|---|---|---|
| `session.compaction_start` | 是 | `trigger` ∈ `threshold` / `context_limit_retry`（如 HTTP 413 后重试）/ `manual` / `memory_pressure` / `model_switch`（[session-events.ts L700-L712](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L700-L712)）；`execution` 表示后台或阻塞 |
| `session.compaction_summarized` | 否（ephemeral） | 后台摘要已完成但未应用；随后的 `compaction_complete` 才是权威结果 |
| `session.compaction_complete` | 是 | 压缩结果与指标；摘要调用的 token 用量在 `compactionTokensUsed`（字段为 `inputTokens`/`outputTokens`/`cacheReadTokens`/`cacheWriteTokens`…） |
| `session.truncation` | 是 | 截断统计（`performedBy`、移除的消息/token 数）。何时触发截断而非压缩：**Unknown**（**Inferred**：作为窗口仍不足时的兜底） |
| `session.usage_info` | 否 | 当前窗口：`tokenLimit`、`currentTokens`、`messagesLength`、`systemTokens`、`conversationTokens`、`toolDefinitionsTokens` |

> ⚠️ 文档与生成类型的差异：[streaming-events.md L626-L628](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md) 写 `session.compaction_start` 的 data "为空 `{}`"，`compactionTokensUsed` 为 `{ input, output, cachedInput }`；而生成类型中 `compaction_start` 有十余个**可选**字段（[session-events.ts L5742-L5806](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5742-L5806)），`compactionTokensUsed` 的字段名是 `inputTokens`/`outputTokens` 等（[L6242-L6283](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L6242-L6283)）。**以生成类型为准，并把所有字段当可选处理。**

**压缩的成本**：摘要是一次独立的模型调用，不产生 `assistant.turn_start/turn_end`，用量只出现在 `compaction_complete.compactionTokensUsed` 中（[agent-loop.md L231-L239](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)）；它同样计入 AI Credits 会话上限（`copilot help limits`，**Verified (Artifact 1.0.95)**），并在 OTel 中产生带 `github.copilot.request.type = "compaction"` 的 `chat {model}` span（[opentelemetry.md L223](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/observability/opentelemetry.md)）。**Documented**

**Limitations**：压缩是有损的——早期细节被摘要替代；摘要模型、提示与推理强度可通过 `session.rpc.history.setCompactionConfig` 调整（实验性，见 §3.2.4）。阈值过低会频繁压缩（增加成本、破坏提示缓存），过高会更常触发阻塞压缩（**Inferred**）。

**Best Practices**：长任务保持默认开启；监听 `session.usage_info` 做 UI 进度条、监听 `compaction_*` 提示用户"正在整理上下文"；需要"严格可复现上下文"的批处理任务可关闭 Infinite Sessions 并自行控制输入规模。

### 3.2.3 Session Memory rollover（上下文管理型模型）

对使用上下文管理工具的模型（README 举例 `mai-code-2`），runtime **不做摘要式压缩**，而是"Session Memory rollover"：代理先把工作写入检查点，然后清空上下文窗口（发出 `session.context_cleared`）。此时 `backgroundCompactionThreshold`（或环境变量 `COPILOT_BACKGROUND_COMPACTION_THRESHOLD`）表示"通知代理开始 rollover 的利用率"，会被钳制以保证新窗口放得下恢复的检查点；`bufferExhaustionThreshold` 不适用；未配置阈值时约在窗口剩余 10% 时开始（[nodejs/README.md L1767-L1773](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)）。**Documented**。哪些模型属于这一类、能否从模型元数据判断：**Unknown**。

### 3.2.4 手动控制历史：`session.rpc.history.*`

（均为生成的会话级 RPC，多数标注实验性，**Verified** 于 dist rpc.js L6324-L6394）

| RPC | 作用 |
|---|---|
| `history.compact` | 立即压缩（trigger = `manual`） |
| `history.cancelBackgroundCompaction` / `history.abortManualCompaction` | 取消进行中的后台/手动压缩 |
| `history.setCompactionConfig` | 替换本会话压缩使用的模型、提示与推理强度（每次调用替换全部三项） |
| `history.truncate` | 把持久化历史截断到某个事件 |
| `history.listRewindPoints` / `previewRewind` / `rewind` | 回退到某个用户轮次，可选恢复被丢弃轮次改动过的文件（非崩溃原子；需要 `filesystem.trackFileChanges`） |
| `history.clearContext` | 清空模型可见的对话（保留会话身份、系统/开发者消息、配置和事件日志），并以给定 prompt 作为新窗口的第一条用户消息；**只能在工具 handler 内调用**，成功后发出 `session.context_cleared`；推荐把该工具设为 `isTerminal: true`（[context-management.md L1-L44](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/context-management.md)） |
| `history.importConversation` | 追加外部对话（消息、工具调用与结果），不调用模型、不执行工具 |
| `history.summarizeForHandoff` | 生成用于交接的 Markdown 摘要 |

上下文诊断 RPC：`session.rpc.metadata.contextInfo({ promptTokenLimit: 0, outputTokenLimit: 0 })`（按需获取 system/conversation/toolDefinitions 的 token 构成；会话初始化前返回 `null`，[usage-and-billing.md L477-L519](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)）、`metadata.getContextAttribution`（按来源归因：技能、子代理、MCP 服务器、内置工具…）、`metadata.getContextHeaviestMessages`（最占空间的消息）。**Documented** / **Verified**

### 3.2.5 Memory 与跨会话存储

**Memory（`state.memory`）**——让代理跨轮次保存与召回事实（[types.ts L2501-L2558](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2501-L2558)，**Verified**）：

| 字段 | 说明 |
|---|---|
| `enabled: boolean` | 是否启用。省略整个 `memory` 时使用 runtime 默认；`"coding-agent"` 模式下 SDK 不设置（runtime 决定），`"empty"` 模式默认关闭（[nodejs/README.md L1775-L1782](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)） |
| `mode?: "system-prompt" \| "user-prompt"` | 记忆放在系统提示（默认）还是生成的 user 角色消息中（实验性） |
| `storeMemory?(memory, { signal })` | 把记忆存到**你的应用**而不是内置后端：runtime 先校验、过滤秘密、请求授权，再调用回调；回调 resolve 后 `store_memory` 才算成功，reject 则工具调用失败且不会存到别处；`signal` 在 runtime 停止等待（如 60 秒超时）时 abort。设置后 runtime **不再检索记忆**且 `vote_memory` 不可用，召回需要你自己做（例如经 `systemMessage`）。要求 `enabled: true`，否则抛错（[client.ts L635-L651](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L635-L651)）；云会话不支持（[client.ts L2448-L2451](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2448-L2451)） |

- `StoredMemory` 字段：`sessionId`、`subject`、`fact`、`citations`、`reason`。工具名 `store_memory` / `vote_memory` 也出现在 runtime 制品中（**Verified (Artifact 1.0.95)**）。权限请求种类包含 `"memory"`（[nodejs/README.md L2196](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)）。
- `session.rpc.memory.importRecord({ scope, subject, fact, reason, citations })` 经由会话的**云记忆服务**导入一条记忆（[examples/memory-import.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/memory-import.ts)；RPC 描述 "through the session's cloud memory service"）。内置记忆的存储位置与保留策略：**Unknown**（文档指向 GitHub Copilot Memory 产品说明）。

**跨会话存储与嵌入检索**（[types.ts L4640-L4657](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4640-L4657)，**Verified**）：
- `state.enableCrossSessionStore`：开启后会话内容写入/读取共享会话存储，用于跨会话搜索与检索；`"coding-agent"` 未设置时由 runtime 默认（README 称默认开启），`"empty"` 默认关闭（[nodejs/README.md L437](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)）。
- `state.skipEmbeddingRetrieval`：跳过基于嵌入的检索——多租户部署用它防止通过共享嵌入缓存泄露跨会话信息。
- `state.embeddingCacheStorage: "persistent" | "in-memory"`：嵌入缓存落盘共享，或仅存内存。

**Best Practices（多租户）**：`enableCrossSessionStore: false`、`skipEmbeddingRetrieval: true`、`embeddingCacheStorage: "in-memory"`，并按租户隔离 `baseDirectory` / `sessionFs` 命名空间——这正是 `"empty"` 模式的默认值（见 [13-security-sandbox.md](./13-security-sandbox.md)）。

### 3.2.6 系统提示注入：`systemMessage`

**What**：三种模式（[types.ts L1419-L1477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1419-L1477)，**Verified**）：

| 模式 | 形态 | 效果 |
|---|---|---|
| `append`（默认） | `{ content }` 或 `{ mode: "append", content }` | 保留 SDK/runtime 管理的全部段落，把你的内容追加在其后 |
| `customize` | `{ mode: "customize", sections, content? }` | 按段落 ID 覆盖：`replace` / `remove` / `append` / `prepend` / `preserve` / **回调函数**（transform）；`content` 追加在所有段落之后 |
| `replace` | `{ mode: "replace", content }` | 完全替换系统提示——**移除所有 SDK 护栏，包括安全限制**（类型注释原文 "Removes all SDK guardrails including security restrictions"） |

段落 ID（`SystemMessageSection`，[types.ts L1333-L1374](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1333-L1374)）：`preamble`、`identity`（组）、`tone`、`tool_efficiency`、`environment_context`、`code_change_rules`、`guidelines`、`safety`、`tool_instructions`（组）、`custom_instructions`、`runtime_instructions`、`last_instructions`。`SYSTEM_MESSAGE_SECTIONS` 常量提供每段的描述。未知段落 ID 不会报错：带内容的覆盖被追加到附加指令，`remove` 静默忽略（[types.ts L1454-L1459](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1454-L1459)）。`last_instructions` 含子代理模型指引，替换/删除它只改提示文字，不改变实际的子代理模型或工具可用性（[nodejs/README.md L1665](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)）。**Verified** / **Documented**

**Transform 回调的内部机制**（**Verified**）：
1. `extractTransformCallbacks()` 把值为函数的 `action` 替换成线上的 `{ action: "transform" }`，函数留在 SDK 侧的 Map 中（[client.ts L745-L782](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L745-L782)）；
2. runtime 渲染系统提示时，向 SDK 发起 `systemMessage.transform` 请求 `{ sessionId, sections: { <id>: { content } } }`（[client.ts L5132-L5139](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5132-L5139)）；
3. `_handleSystemMessageTransform` 逐段调用回调（可 async）；**回调抛错时静默回退为原内容**，没有回调的段落原样返回（[session.ts L3105-L3136](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3105-L3136)）。

调用频率（每轮？每次重建提示？）：**Unknown**。**Inferred**：回调应当快速、确定、无副作用——输出抖动会破坏提示缓存（`system.message.data.contentBlocks` 中有 `cacheBreakpoint`/`isStatic` 字段用于保持缓存布局，[streaming-events.md L911-L922](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)）。

**Example**（类型已检查）：

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    systemMessage: {
        mode: "customize",
        sections: {
            tone: { action: "replace", content: "Answer in concise Simplified Chinese." },
            code_change_rules: { action: "remove" },
            // 回调式 transform：runtime 渲染该段时回调到本进程；抛错 = 保留原文
            environment_context: {
                action: (current) => current.replace(/\/home\/[^\s/]+/g, "/home/<user>"),
            },
        },
        content: "Always cite the file path for every claim about the codebase.",
    },
});
```

**Best Practices**：优先 `append`/`customize`；只有在完全自建护栏（含提示注入防护与安全规则）时才考虑 `replace`（见 [13-security-sandbox.md](./13-security-sandbox.md)）。调试时订阅持久化的 `system.message` 事件即可看到最终注入的系统/开发者提示（内容很长，记录时注意截断与脱敏）。

### 3.2.7 自定义指令（Instructions）

`instructions` 选项组（[types.ts L4395-L4425](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4395-L4425)、[L4675-L4685](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4675-L4685)，**Verified**）：

| 字段 | 说明 |
|---|---|
| `skipCustomInstructions` | 跳过自定义指令文件（如 `.github/copilot-instructions.md`、`AGENTS.md`、`CLAUDE.md`）。`"coding-agent"` 默认 `false`；`"empty"` 默认 `true`。**注意**：它不在 `session.create` 负载里，而是创建/恢复后经 `session.rpc.options.update` 下发（[client.ts L2387-L2416](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2416)） |
| `organizationText` | 由宿主注入组织级指令，进入系统提示，无需依赖文件发现 |
| `directories` | 额外的"仅发现"指令根目录（相对路径按当次请求的工作目录解析一次）；不授予一般文件访问 |
| `onDemandDiscovery` | 成功 view 文件后按需发现指令文件（`"empty"` 默认关闭） |
| `refreshCustomInstructions`（仅 create） | 创建前使进程级指令发现缓存失效（同一 runtime 中的其他会话也可能在后续轮次看到更新） |

运行中可用 `session.rpc.instructions.getSources()` 查看已加载的指令来源、`session.rpc.instructions.reload()` 重新发现（下一轮生效）（dist rpc.js L5240-L5246，**Verified**）。持久化的 `instruction.update` 事件表示"权威的开发者指令更新"，可在回放、恢复、回退、分叉、压缩后还原（[appendix-session-events.md](./appendix-session-events.md)）。

### 3.2.8 上下文层级 `contextTier`

`inference.contextTier: "default" | "long_context"`——在所选模型支持时把会话固定到长上下文层级（[types.ts L2593-L2597](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2593-L2597)、[L3886-L3890](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3886-L3890)）。它不是任意的 token 上限覆盖，仍受所选模型校验（[session-management.md L88-L89](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/session-management.md)）。`session.start`/`session.resume` 事件回显 `contextTier` 及其是否为托管策略默认值（`contextTierManaged`）。**Verified** / **Documented**。哪些模型支持、长上下文的计费差异：**Unknown**（请用 `client.listModels()` 与 `models.list` 的计费字段确认）。

### 3.2.9 Token 用量与会话预算（速览）

| 信号 | 类型 | 用途 |
|---|---|---|
| `assistant.usage` | ephemeral 事件，每次模型 API 调用一条（含子代理，带 `agentId`） | 实时 token/成本表 |
| `session.usage_info` | ephemeral 事件，窗口变化时 | 上下文占用进度条 |
| `session.rpc.usage.getMetrics()` | RPC（实验性） | 会话累计：`totalNanoAiu`、`totalPremiumRequestCost`、`modelMetrics` |
| `session.usage_checkpoint` / `session.shutdown` | 持久化事件 | 恢复后重建累计用量 / 结束时的汇总 |
| `execution.limits.maxAiCredits` | 会话选项（实验性） | AI Credits **软上限**（≥30，且须大于已用量）；达到时触发 `session_limits_exhausted.requested`（需先 `session.rpc.eventLog.registerInterest`） |

细节、字段表和示例见 [15-observability.md](./15-observability.md) §13.7。来源：[usage-and-billing.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)、[session-limits.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-limits.md)。**Documented**

### 3.2.10 大工具输出落盘：`tools.largeOutput`

**What**：工具输出超过阈值时，runtime 把完整输出写到文件，只把引用交给模型（[types.ts L2560-L2585](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2560-L2585)、[L4009-L4015](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4009-L4015)）。**Verified**

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 是否启用 |
| `maxSizeBytes` | runtime 配置的阈值（注释标 `@default 20480`） | 超过即落盘 |
| `outputDirectory` | 操作系统临时目录 | 线上字段名为 `outputDir`（[client.ts L699-L709](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L699-L709)） |

单个工具结果可用 `ToolResultObject.skipLargeOutputProcessing: true` 绕过（[types.ts L694-L698](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L694-L698)）。**Verified**

**Why**：把 MB 级的日志、构建输出直接塞进上下文既昂贵又会触发压缩；落盘后模型可用 `view`/`grep` 等工具按需读取（**Inferred**）。

**Best Practices**：多租户/共享主机上把 `outputDirectory` 设为按会话/租户隔离、权限受限的目录（默认的系统临时目录可能被同机其他进程读取，**Inferred**）；返回给模型的大结果尽量先在 handler 里做摘要，再把原文落盘。

---

## 3.3 Streaming 与事件

### 3.3.1 开启流式，认识事件信封

**What**：`events` 选项组（[types.ts L4578-L4608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4578-L4608)，**Verified**）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `streaming` | `false` | `true` 时 runtime 发送 ephemeral 的 `assistant.message_delta` 与 `assistant.reasoning_delta`；最终的 `assistant.message` / `assistant.reasoning` 无论是否流式都会发送（[nodejs/README.md L1189-L1196](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)） |
| `includeSubAgentStreamingEvents` | `true` | 是否转发子代理的流式增量（带 `agentId`）；`false` 时只转发子代理的非流式事件与 `subagent.*` 生命周期事件。它本身不开启流式 |
| `onEvent` | — | 在 `session.create`/`session.resume` RPC **之前**注册的通配监听器，保证收到创建期间的早期事件（如 `session.start`）（[client.ts L2646-L2648](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2646-L2648)、[L3170-L3172](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3170-L3172)） |

运行中也可以切换流式：`session.rpc.options.update({ events: { streaming: true } })`（[v2-breaking-changes.md L396-L413](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md)）。**Documented**

**事件信封**（每个事件都有，**Verified** 以 [session-events.ts L9403-L9443](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9403-L9443) 为例）：

| 字段 | 说明 |
|---|---|
| `id` | 事件 UUID（v4），产生时生成 |
| `timestamp` | 事件创建时间（ISO 8601） |
| `parentId` | 前一个**持久化**事件的 ID，形成链；ephemeral 事件的 `parentId` 指向最近的持久化事件，因此沿链只会走到持久化事件（[streaming-events.md L43-L48](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)） |
| `agentId?` | 子代理实例 ID；根代理与会话级事件没有 |
| `ephemeral?` | ephemeral 事件为字面量 `true`；可持久化的事件为可选布尔 |
| `checkpoint?` | 该物理记录属于回放检查点（日志轮转后的头文件前缀）而非原始历史 |
| `occurredAt?` | 转发副本（如子代理事件被复制到父会话）中事件实际发生的时间；此时 `timestamp` 是副本写入时间 |
| `type` / `data` | 判别字段与负载 |

### 3.3.2 事件分类总表

固定 Commit 的 `SessionEvent` 联合类型共 **159** 种事件（[session-events.ts L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12)），下表由 `notes/session-events-index.md` 自动生成并按前缀分组（`session.*` 共 70 种，再按语义拆成 5 组）。⭐ 为本书认为生产应用最常用的 35 种；ᴱ 表示接口声明了 `ephemeral: true`（共 86 种，从不落盘、从不回放）；其余 73 种声明为 `ephemeral?: boolean`，通常会持久化。每种事件的接口名与行号见 [appendix-session-events.md](./appendix-session-events.md)。**Verified**

| 分组 | 数量 | ephemeral / optional | 事件（⭐ 重点；ᴱ = ephemeral） | 典型用途 |
|---|---|---|---|---|
| `abort.*` | 1 | 0 / 1 | ⭐`abort` | 当前轮被中止的原因（user_initiated/remote_command/user_abort/autopilot_credit_limit） |
| `assistant.*` | 17 | 11 / 6 | `assistant.fusion_phase_activity`ᴱ, `assistant.fusion_phase_completed`, `assistant.fusion_phase_failed`, `assistant.fusion_phase_started`ᴱ, ⭐`assistant.idle`ᴱ, ⭐`assistant.intent`ᴱ, ⭐`assistant.message`, ⭐`assistant.message_delta`ᴱ, `assistant.message_start`ᴱ, ⭐`assistant.reasoning`, ⭐`assistant.reasoning_delta`ᴱ, `assistant.server_tool_progress`ᴱ, `assistant.streaming_delta`ᴱ, `assistant.tool_call_delta`ᴱ, ⭐`assistant.turn_end`, ⭐`assistant.turn_start`, ⭐`assistant.usage`ᴱ | 模型输出：轮次边界、思考/正文增量、完整消息、每次模型调用的用量 |
| `auto_mode_recovery.*` | 1 | 1 / 0 | `auto_mode_recovery.outcome`ᴱ | Auto 模式恢复的最终结果 |
| `auto_mode_recovery_consent.*` | 2 | 2 / 0 | `auto_mode_recovery_consent.completed`ᴱ, `auto_mode_recovery_consent.requested`ᴱ | Auto 恢复同意请求（需 UI 响应） |
| `auto_mode_switch.*` | 2 | 2 / 0 | `auto_mode_switch.completed`ᴱ, `auto_mode_switch.requested`ᴱ | 自动切换模型的请求与完成 |
| `capabilities.*` | 1 | 1 / 0 | `capabilities.changed`ᴱ | 会话能力变化（SDK 内部合并到 session.capabilities） |
| `command.*` | 3 | 3 / 0 | `command.completed`ᴱ, `command.execute`ᴱ, `command.queued`ᴱ | 斜杠命令排队/分发/完成（command.execute 由 SDK 内部处理） |
| `commands.*` | 1 | 1 / 0 | `commands.changed`ᴱ | 命令列表变化 |
| `elicitation.*` | 2 | 2 / 0 | `elicitation.completed`ᴱ, `elicitation.requested`ᴱ | 结构化表单/URL 征询（onElicitationRequest） |
| `exit_plan_mode.*` | 2 | 2 / 0 | `exit_plan_mode.completed`ᴱ, `exit_plan_mode.requested`ᴱ | 计划模式退出审批 |
| `external_tool.*` | 2 | 0 / 2 | ⭐`external_tool.completed`, ⭐`external_tool.requested` | SDK 自定义工具调用请求/完成（SDK 内部自动执行 handler） |
| `hook.*` | 3 | 1 / 2 | `hook.end`, `hook.progress`ᴱ, `hook.start` | Hook 执行开始/进度/结束 |
| `human_response.*` | 1 | 0 / 1 | `human_response.recorded` | 人工答复的持久化证据 |
| `ide.*` | 4 | 4 / 0 | `ide.add_file_reference`ᴱ, `ide.connection_changed`ᴱ, `ide.elicitation_complete`ᴱ, `ide.selection_changed`ᴱ | IDE 连接与选区（IDE 集成场景） |
| `instruction.*` | 1 | 0 / 1 | `instruction.update` | 开发者指令更新（持久化、可回放） |
| `mcp.*` | 8 | 7 / 1 | `mcp.headers_refresh_completed`ᴱ, `mcp.headers_refresh_required`ᴱ, `mcp.oauth_completed`ᴱ, `mcp.oauth_recovery_completed`, `mcp.oauth_required`ᴱ, `mcp.prompts.list_changed`ᴱ, `mcp.resources.list_changed`ᴱ, `mcp.tools.list_changed`ᴱ | MCP OAuth、动态 header 刷新、tools/prompts/resources 列表变化 |
| `mcp_app.*` | 1 | 1 / 0 | `mcp_app.tool_call_complete`ᴱ | MCP App 视图发起的工具调用 |
| `model.*` | 2 | 2 / 0 | ⭐`model.call_failure`ᴱ, `model.call_finished`ᴱ | 模型调用失败（遥测）与逻辑调度结束 |
| `pending_messages.*` | 1 | 1 / 0 | `pending_messages.modified`ᴱ | 待处理消息队列变化（排队/转向 UI） |
| `permission.*` | 8 | 0 / 8 | `permission.assentDetected`, `permission.carriedForward`, ⭐`permission.completed`, `permission.contextualAuthorization`, `permission.messageAuthorization`, `permission.messageAuthorizationDegraded`, `permission.messageAuthorizationRead`, ⭐`permission.requested` | 权限请求与结果（其余 6 个为历史只解码事件） |
| `sampling.*` | 2 | 2 / 0 | `sampling.completed`ᴱ, `sampling.requested`ᴱ | MCP sampling 请求与完成 |
| session.* · 生命周期/状态 | 22 | 7 / 15 | `session.autopilot_objective_changed`, ⭐`session.autopilot_stopped`ᴱ, `session.background_tasks_changed`ᴱ, `session.binary_asset`, `session.completion_receipt`, `session.custom_notification`ᴱ, ⭐`session.error`, `session.handoff`, ⭐`session.idle`ᴱ, `session.indexed_search`ᴱ, `session.info`, `session.journal_link`, `session.mode_changed`, `session.mode_notice_delivered`, `session.remote_steerable_changed`, ⭐`session.resume`, ⭐`session.shutdown`, `session.snapshot_rewind`ᴱ, ⭐`session.start`, `session.task_complete`, `session.title_changed`ᴱ, ⭐`session.warning` | 会话开始/恢复/空闲/错误/结束等主时间线 |
| session.* · 上下文/用量/预算 | 14 | 5 / 9 | ⭐`session.compaction_complete`, ⭐`session.compaction_start`, `session.compaction_summarized`ᴱ, `session.context_changed`, ⭐`session.context_cleared`, `session.plan_changed`, `session.quota_observation`ᴱ, `session.sensitivity_label_observation`ᴱ, `session.session_limits_changed`, `session.todos_changed`ᴱ, `session.truncation`, `session.usage_checkpoint`, ⭐`session.usage_info`ᴱ, `session.workspace_file_changed` | 上下文窗口、压缩、清空、用量检查点、预算与配额 |
| session.* · 模型/权限/策略 | 11 | 6 / 5 | `session.auto_mode_resolved`, `session.auto_tier_recommendation`ᴱ, `session.auto_tier_switch_failed`ᴱ, `session.managed_plugin_progress`ᴱ, `session.managed_settings_enforced`ᴱ, `session.managed_settings_resolved`ᴱ, `session.model_change`, `session.model_deselected`, `session.permission_recovery`, `session.permissions_changed`, `session.sandbox_state_changed`ᴱ | 模型选择、Auto 路由、权限模式、托管策略与沙箱 |
| session.* · 工具/扩展/MCP | 10 | 10 / 0 | `session.custom_agents_updated`ᴱ, `session.extensions.attachments_pushed`ᴱ, `session.extensions_loaded`ᴱ, `session.mcp_server_needs_reconnect`ᴱ, `session.mcp_server_removed`ᴱ, `session.mcp_server_status_changed`ᴱ, `session.mcp_server_tools_loaded`ᴱ, `session.mcp_servers_loaded`ᴱ, `session.skills_loaded`ᴱ, `session.tools_updated`ᴱ | 工具集、技能、自定义代理、扩展与 MCP 服务器状态 |
| session.* · Canvas/Schedule/Fusion | 13 | 5 / 8 | `session.canvas.closed`ᴱ, `session.canvas.opened`ᴱ, `session.canvas.recorded`, `session.canvas.registry_changed`ᴱ, `session.canvas.removed`, `session.canvas.unavailable`ᴱ, `session.fusion_completed`, `session.fusion_resolved`, `session.fusion_route_failed`, `session.fusion_route_started`ᴱ, `session.schedule_cancelled`, `session.schedule_created`, `session.schedule_rearmed` | 画布实例、定时提示、HydraFusion（实验性） |
| `session_limits_exhausted.*` | 2 | 2 / 0 | `session_limits_exhausted.completed`ᴱ, `session_limits_exhausted.requested`ᴱ | AI Credits 预算耗尽/最后一次调用前的决策请求 |
| `skill.*` | 1 | 0 / 1 | `skill.invoked` | 技能被激活 |
| `subagent.*` | 6 | 0 / 6 | ⭐`subagent.completed`, `subagent.configured`, `subagent.deselected`, ⭐`subagent.failed`, `subagent.selected`, ⭐`subagent.started` | 子代理生命周期与自定义代理选择 |
| `system.*` | 2 | 0 / 2 | ⭐`system.message`, `system.notification` | 系统/开发者提示注入与系统通知 |
| `tool.*` | 5 | 2 / 3 | ⭐`tool.execution_complete`, ⭐`tool.execution_progress`ᴱ, ⭐`tool.execution_start`, ⭐`tool.shell_output`ᴱ, `tool.user_requested` | 工具执行生命周期、进度、shell 实时输出、用户主动调用 |
| `tool_search.*` | 1 | 0 / 1 | `tool_search.activated` | 工具搜索激活记录（恢复时还原） |
| `ui.*` | 1 | 1 / 0 | `ui.ephemeral_query`ᴱ | 不改变历史的临时查询 |
| `user.*` | 1 | 0 / 1 | ⭐`user.message` | 用户消息（含 messageId、transformedContent、delivery） |
| `user_input.*` | 2 | 2 / 0 | `user_input.completed`ᴱ, `user_input.requested`ᴱ | ask_user 类问答请求与完成 |
| `workflow.*` | 3 | 3 / 0 | `workflow.run_settled`ᴱ, `workflow.run_started`ᴱ, `workflow.run_updated`ᴱ | 动态工作流运行状态 |
| **合计** | **159** | **86 / 73** | ⭐ 35 个 | |

> **不要订阅不存在的事件。** Runtime 1.0.95（协议 3）实际发出过一些 v2 公共联合类型中**不存在**的事件：`model.call_start`、`model.turn_started`、`model.turn_ended`、`model.log`、`model.message`、`model.messages_snapshot`、`model.model_call_started`、`model.model_call_success`、`model.response`、`model.call_final_result`、`model.tool_execution`、`sandbox.decision`、`tool.execution_partial_result`（**Verified (Probe 1.0.95)** + **Verified** 不在 [appendix-session-events.md](./appendix-session-events.md)）。它们是 1.0.95 的内部/旧版事件。其中 `tool.execution_partial_result` 在 v2 中被 `tool.shell_output` 取代（前者是累计快照，后者是带 `toolCallId`/`stream`/`sequence` 的追加块，[v2-breaking-changes.md L682](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md)）。TypeScript 的 `session.on("<type>", …)` 对未知类型会直接报类型错误。

**重点事件速查**（字段均取自生成类型；"持久化"一列：否 = ephemeral）：

| 事件 | 持久化 | 关键 `data` 字段 | 用途 |
|---|---|---|---|
| `user.message` | 是 | `content`、`transformedContent?`、`messageId?`（= `send()` 返回值）、`delivery?`、`source?`、`clientTurnId?` | 关联请求；查看模型实际收到的用户文本 |
| `system.message` | 是 | `role`（system/developer）、`content`、`contentBlocks?`、`metadata?` | 审计最终系统提示（很长） |
| `assistant.turn_start` / `assistant.turn_end` | 是 | `turnId`、`interactionId?`、`model?`、`parentToolCallId?` | 一对 = 一次 agent loop 模型调用（[agent-loop.md L39](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)） |
| `assistant.intent` | 否 | `intent` | "正在做什么"的短句，适合状态栏 |
| `assistant.reasoning_delta` / `assistant.reasoning` | 否 / 是 | `reasoningId`、`deltaContent` / `content` | 思考过程（取决于模型） |
| `assistant.message_delta` | 否 | `messageId`、`deltaContent` | 正文增量，按 `messageId` 拼接 |
| `assistant.message` | 是 | `messageId`、`content`、`toolRequests?`、`originatingMessageId?`、`model?`、`outputTokens?`、`apiCallId?`、`requestId?` | 一次模型调用的完整输出（可能只有工具请求、`content` 为空） |
| `assistant.usage` | 否 | `model`、`inputTokens?`、`outputTokens?`、`cacheReadTokens?`、`cacheWriteTokens?`、`reasoningTokens?`、`cost?`、`duration?`、`timeToFirstTokenMs?`、`apiCallId?`、`providerCallId?`、`initiator?` | 每次模型 API 调用一条，含子代理调用 |
| `assistant.idle` | 否 | `aborted?` | 主代理循环空闲（后台工作可能仍在跑） |
| `session.idle` | 否 | `aborted?`、`mode?` | **会话级完成信号**：没有后台代理或附着的 shell 命令在跑 |
| `session.error` / `session.warning` | 是 | `errorType`、`message`、`errorCode?`、`statusCode?`、`providerCallId?`、`originatingMessageId?`、`remediation?` / `warningType`、`message` | 错误与警告（§3.3.5） |
| `tool.execution_start` | 是 | `toolCallId`、`toolName`、`arguments?`、`mcpServerName?`、`mcpToolName?`、`turnId?` | 工具调用被宣布（尚未获批） |
| `tool.execution_progress` | 否 | `toolCallId`、`progressMessage` | MCP 进度通知或 `invocation.reportProgress()` |
| `tool.shell_output` | 否 | `toolCallId`、`text`、`stream?`、`sequence` | shell 实时输出（追加块，不回放） |
| `tool.execution_complete` | 是 | `toolCallId`、`success`、`result?{content, detailedContent?, contents?}`、`error?{message, code?}` | 工具结束（成功、失败、被拒） |
| `external_tool.requested` / `external_tool.completed` | 是 | `requestId`、`toolCallId`、`toolName`、`arguments?`、`traceparent?` / `requestId` | SDK 自定义工具的派发与完成（SDK 内部自动执行 handler） |
| `permission.requested` / `permission.completed` | 是 | `requestId`、`permissionRequest`、`promptRequest?`、`resolvedByHook?` / `requestId`、`result`、`toolCallId?` | 权限流程（[13-security-sandbox.md](./13-security-sandbox.md)） |
| `subagent.started` / `completed` / `failed` | 是 | `toolCallId`、`agentName`、`agentDisplayName`、`model?`、`durationMs?`、`totalTokens?`、`totalToolCalls?` / `error` | 子代理生命周期 |
| `session.usage_info` | 否 | `tokenLimit`、`currentTokens`、`messagesLength`… | 上下文占用 |
| `session.compaction_start` / `complete`、`session.context_cleared` | 是 | 见 §3.2.2–3.2.4 | 压缩与清空 |
| `abort` | 是 | `reason`（`user_initiated`/`remote_command`/`user_abort`/`autopilot_credit_limit`，[session-events.ts L1174-L1182](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1174-L1182)） | 当前轮被中止 |
| `session.autopilot_stopped` | 否 | `reason`（如 `task_complete`/`aborted`/`error`/`background_timeout`）、`requestId?` | Autopilot 请求停止（不是会话级空闲） |
| `session.start` / `session.resume` / `session.shutdown` | 是 | `sessionId`、`startTime`、`selectedModel?`、`alreadyInUse?` / `resumeTime`、`eventCount`、`sessionWasActive?` / `shutdownType`、`modelMetrics`、`totalNanoAiu?` | 会话主时间线 |
| `model.call_failure` | 否 | `source`、`statusCode?`、`errorCode?`、`errorType?`、`providerCallId?`、`durationMs?` | 模型调用失败的遥测（可能随后被重试掩盖） |

### 3.3.3 实测事件顺序（Probe 1.0.95）

下面的序列来自研究探针（整理版脚本与实测输出见 [examples/runtime-probe](examples/runtime-probe/)，`results/session-probe-1.0.95.txt`）：Runtime 1.0.95（协议 3）+ CLI 自带的 v1 风格 SDK + 离线 Mock OpenAI 兼容模型，`streaming: true`（v1 选项名，相当于 v2 的 `events.streaming: true`），监听器在 `createSession` 返回后才用 `session.on` 注册。**已过滤为 v2 公共联合类型中存在的事件**；被过滤掉的是上一节列出的 1.0.95 内部/旧版事件（`model.*` 中除 `model.call_finished` 外的全部、`sandbox.decision`、`tool.execution_partial_result`）。`×N` 表示连续重复。**Verified (Probe 1.0.95)**——Runtime 1.0.116-5 / 协议 4 的顺序可能不同。

**① 纯文本回答（"hello" → "pong"）**

```text
session.start → session.managed_settings_resolved → pending_messages.modified ×2 → session.skills_loaded
→ session.title_changed → session.mcp_servers_loaded → user.message → session.tools_updated → system.message
→ assistant.turn_start → session.usage_info → assistant.streaming_delta → assistant.message_start
→ assistant.message_delta → assistant.usage → model.call_finished → assistant.message → assistant.turn_end
→ assistant.idle → session.idle
```

**② 自定义工具（"ADD 2 and 3 please"，SDK 工具 `add`）**

```text
pending_messages.modified ×2 → session.mcp_servers_loaded → session.tools_updated → user.message → system.message
→ session.usage_info → assistant.turn_start → assistant.streaming_delta ×2 → assistant.tool_call_delta(add)
→ assistant.usage → model.call_finished → assistant.message(toolRequests) → tool.execution_start(add)
→ permission.requested → permission.completed → [SDK 内部开始执行 add 的 handler]
→ external_tool.requested(add) → external_tool.completed → tool.execution_complete → assistant.turn_end
→ assistant.turn_start → session.usage_info → assistant.streaming_delta → assistant.message_start
→ assistant.message_delta → assistant.streaming_delta → assistant.message_delta → assistant.usage
→ model.call_finished → assistant.message → assistant.turn_end → assistant.idle → session.idle
```

**③ 内置 bash（"BASH run echo"）**：在 `permission.completed` 之后出现 `session.background_tasks_changed ×6 → tool.shell_output → session.background_tasks_changed ×5 → tool.execution_complete`；结尾为 `assistant.idle → session.background_tasks_changed → session.idle`。**④ web_fetch** 与 ② 同构（无 `external_tool.*`，因为内置工具在 runtime 内执行）。

从实测得到的、对编程有用的结论：

1. **`assistant.usage` 先于 `assistant.message` 到达**（四个场景都如此）；而官方速查图把 usage 画在 message 之后（[streaming-events.md L1008-L1033](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)）。**不要依赖两者的相对顺序。**
2. `assistant.streaming_delta`（累计字节数）早于 `assistant.message_start` 与第一个 `message_delta`，可用作"首包已到"的信号；它在 `streaming: false` 时是否发出：**Unknown**。
3. 工具调用顺序：`tool.execution_start` → 权限 → 执行 → `tool.execution_complete`；`tool.execution_start` **不代表已获批**（[streaming-events.md L527-L529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)）。
4. SDK 工具 handler 在你的监听器收到 `external_tool.requested` **之前**就已启动——`_dispatchEvent` 先调用内部 `_handleBroadcastEvent`（[session.ts L1724-L1730](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1730)）。**Verified** + **Verified (Probe 1.0.95)**
5. 每个用户请求都会先出现一次 `system.message` 与每轮一次 `session.usage_info`。
6. `assistant.idle` 与 `session.idle` 之间可能夹着后台任务事件：bash 场景中 `session.idle` 被推迟到后台任务状态变化之后（与 `assistant.idle` 的定义一致：主循环空闲但后台工作未完成时，会话级 idle 被推迟，[session-events.ts L9582](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9582)）。
7. 在 `createSession` 返回后才注册的监听器，仍在第一次发送时收到了 `session.start`——说明 1.0.95 在首条消息时才发出（或补发）它（**Inferred**）。v2 中请一律用 `events.onEvent`，不要赌这个时机。

### 3.3.4 完成信号：到底等哪一个？

| 信号 | 含义 | 适合 |
|---|---|---|
| `assistant.idle` | 主代理循环空闲；后台代理/附着 shell 可能还在跑 | 主回答已结束的 UI 提示 |
| `session.idle`（无 `agentId`，`mode !== "autopilot"`） | 会话级空闲：没有后台代理和附着 shell 在跑；`aborted: true` 表示被中止 | **"本轮完成"的可靠信号**（[agent-loop.md L162-L229](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)） |
| `session.autopilot_stopped` | 一次 Autopilot 请求停止（`reason`）；不是会话级空闲 | Autopilot 模式 |
| `session.task_complete` | 模型主动声明任务完成（可选、尽力而为、持久化） | 业务语义上的"做完了" |

**`sendAndWait` 怎么判断完成**（**Verified** [session.ts L1075-L1329](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1075-L1329)）：

1. **新路径**：先尝试内部 RPC `session.sendAndWait`（由 runtime 做"请求级完成"关联，返回确切的根助手事件或显式的 aborted/no-response 结果），并在本地等待该完成事件也被分发给监听器后再返回（[L1331-L1421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1331-L1421)）。runtime 不支持时（`MethodNotFound`）记住并回退。
2. **旧路径（事件关联）**：先订阅再发送；`user.message.data.messageId === messageId`（或 `policy_blocked` 警告）标记请求开始；记录 `originatingMessageId` 匹配的最后一条 `assistant.message`；随后第一个非 autopilot 的根 `session.idle` 结束等待（`aborted` → 抛 "The requested run was aborted before completion."）；`session.autopilot_stopped`（`requestId` 匹配）与 `session.error`（`originatingMessageId` 匹配或缺省）也会结束（[L1190-L1328](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1190-L1328)）。
3. 带 `agentId` 的子代理事件一律忽略；`assistant.idle` 或 `session.task_complete` 单独出现**不会**结束等待（[nodejs/README.md L646-L653](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md)）。
4. 超时默认 60 000 ms；超时只结束**等待**，**不会中止** runtime 中的工作（JSDoc [L1091](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1091)；内部 RPC 描述 "Cancelling or timing out the wait does not abort agent work"）。两条路径的超时文案不同：`Timeout after …ms waiting for session.idle` / `… waiting for response completion`。
5. 返回值是本请求最后一条根 `assistant.message`（可能为 `undefined`）；传入 Zod 等 schema 作为第二个参数时返回解析后的结构化结果（结构化输出不能与 `mode: "immediate"` 同用，[L1132-L1141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1132-L1141)）。

### 3.3.5 错误事件与错误面

| 来源 | 形态 | 处理要点 |
|---|---|---|
| `session.error` | 持久化事件：`errorType`（authentication / authorization / policy / quota / rate_limit / context_limit / session_limits …）、`errorCode?`（可扩展字符串，如未登录 `no_account`、软上限耗尽 `ai_credit_soft_cap_exhausted`、限流 `rate_limited`）、`message`、`statusCode?`、`providerCallId?`、`serviceRequestId?`、`remediation?`、`url?`、`stack?`、`originatingMessageId?`、`eligibleForAutoSwitch?`（[session-events.ts L2969-L3034](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2969-L3034)） | 用 `errorType`/`errorCode` 分支，不要匹配 `message` 文本（[debugging.md L321-L325](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md)） |
| `sendAndWait` 拒绝 | `Error`，`error.data` 含 `session.error` 的全部字段及 `completionEventId`、`stack` | `catch` 中读取 `(err as {data?}).data` |
| `session.warning` | `warningType`（subscription / policy / mcp …）、`message`；`policy_blocked` 带 `originatingMessageId` | 提示用户；不一定终止 |
| `model.call_failure` | ephemeral 遥测事件 | 调用失败但可能被内部重试/回退覆盖；用于诊断，不等于本轮失败 |
| `tool.execution_complete` `success:false` | `error{message, code?}`；实测 hook 拒绝时 `code: "denied"`（**Verified (Probe 1.0.95)**） | 工具失败对模型可见，模型通常会自行恢复 |
| `subagent.failed`、`hook.end`（`success:false`） | 子代理/钩子失败 | 记录并告警 |
| JSON-RPC 错误 | 各 RPC 抛出（如 `allowTranscriptRecovery:false` 时 `-32075`） | 区分 `ResponseError` 与传输错误 |

完整的诊断流程见 [15-observability.md](./15-observability.md) §13.10。

### 3.3.6 Ephemeral 与持久化；回放

- **ephemeral（86 种）**：只实时推送，不写入 `events.jsonl`，恢复时不回放，晚订阅者拿不到（例如 `session.idle`、所有 `*_delta`、`assistant.usage`、`session.usage_info`、`tool.shell_output`）。因此"创建后再订阅"会错过启动窗口内的 ephemeral 事件（[streaming-events.md L220-L222](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)）。**Documented**
- **持久化（73 种，`ephemeral?: boolean`）**：写入事件日志，`getEvents()` 可读回。
- 读回方式：`session.getEvents()`（`session.getMessages`，[session.ts L3283-L3309](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3283-L3309)）；`session.getRawEvents()` 保留超出安全整数范围的值为 `bigint`（[L3311-L3323](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3311-L3323)；注意 `JSON.stringify` 不支持 bigint）；实验性的游标式 `session.rpc.eventLog.read`（可长轮询、可 `direction: backward`）与 `eventLog.tail`；不激活会话的 `client.rpc.sessions.readPersistedEvents`。**Verified**
- 统计模型调用次数：`assistant.turn_start` 的数量 = agent loop 的模型调用次数，但不含压缩等循环外调用（[agent-loop.md L231-L239](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)）。

### 3.3.7 子代理事件

- 子代理事件与父会话共享同一事件流，靠信封的 `agentId` 区分；根代理与会话级事件没有 `agentId`。只渲染主回答时，忽略带 `agentId` 的 `assistant.*` 事件即可（[streaming-events.md L263-L280](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)）。**Documented**
- v2 中 `assistant.message`、`assistant.message_delta`、`assistant.usage`、`tool.execution_start`、`tool.execution_complete` 不再在 `data.parentToolCallId` 中重复子代理归属；需要所属 task 调用时，用 `subagent.started.data.toolCallId` 关联（[v2-breaking-changes.md L680](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md)）。**Documented**
- 子代理调用 SDK 工具时，`ToolInvocation.agentId` 为该子代理实例（实验性，[types.ts L841-L848](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L841-L848)）。**Verified**
- `events.includeSubAgentStreamingEvents: false` 可显著减少事件量（子代理的 delta 不再转发），但 `subagent.*` 与子代理的非流式事件照常到达。**Verified**

### 3.3.8 Steering 与 Queueing：`MessageOptions.mode`

| 模式 | 运行中 | 空闲时 | 说明 |
|---|---|---|---|
| `"enqueue"`（默认） | 进入 FIFO 队列，当前轮结束后各自开启完整的一轮 | 立即开始新一轮 | 队列清空后才发 `session.idle` |
| `"immediate"`（steering） | 在当前轮的**下一次模型请求前**注入为新的用户消息 | 立即开始新一轮 | 若当前轮在注入前就结束，自动转入队列头部 |

来源：[types.ts L3405-L3410](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3405-L3410)（**Verified**）；语义见 [steering-and-queueing.md L5-L34、L262-L274、L492-L498、L660-L668](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/steering-and-queueing.md)（**Documented**）。细节：

- 已提交给工具调用的轮次，steering 在该工具完成后、同一轮内生效（尽力而为）。
- 一轮结束但后台代理仍在运行时：不带 `mode` 的单条消息与 `"immediate"` 会立即开始新一轮，而显式 `"enqueue"` 会等后台代理结束。
- `send()` 返回只表示消息被**接纳**，不表示已被消费；不要因为暂时没有回复而自动重发（同上 L64）。
- 队列变化时发出信号事件 `pending_messages.modified`（无负载）；用 `session.rpc.queue.pendingItems()` 读取当前排队与 steering 消息，另有 `queue.removeAt`/`moveItem`/`sendNow`/`withdrawMessage`/`clear` 等（实验性，dist rpc.js L6403-L6483）。`user.message.data.delivery` 记录消息是以何种方式进入循环的。**Verified**

### 3.3.9 异步编程模式

#### (a) Promise：`send` vs `sendAndWait`

| | `send(options)` | `sendAndWait(options, timeout?)` |
|---|---|---|
| RPC | `session.send` | 优先内部 `session.sendAndWait`，否则 `session.send` + 事件关联 |
| 何时 resolve | 消息被接纳 | 本请求完成（或超时/中止/错误时 reject） |
| 返回 | user message ID | 最后一条根 `assistant.message`（或结构化结果） |
| 适合 | 流式 UI、并发控制由你负责 | 脚本、批处理、简单问答 |
| 证据 | [session.ts L1028-L1047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1047) | [session.ts L1075-L1421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1075-L1421) |

两者都会在发送前调用 `onGetTraceContext`，把 `traceparent`/`tracestate` 附在请求里（[session.ts L1049-L1051](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1049-L1051)）。

#### (b) Callback：`session.on`

- `on(type, handler)`：类型化订阅，`event.data` 自动收窄；`on(handler)`：通配订阅。都返回退订函数；会话已断开时调用 `on` 会抛错（[session.ts L1637-L1715](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1637-L1715)）。
- **分发顺序**（[session.ts L1724-L1752](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752)）：① 内部广播处理 `_handleBroadcastEvent`（`external_tool.requested` → 启动工具 handler；`external_tool.completed` → abort 对应 handler 的 signal；`permission.requested` → 调权限 handler（`resolvedByHook` 时跳过）；`mcp.oauth_required`；`command.execute`；`elicitation.requested`；`capabilities.changed` → 合并 `session.capabilities`；`session.canvas.opened/closed`）→ ② 该类型的类型化监听器（按注册顺序）→ ③ 通配监听器（按注册顺序）。"settled" 的暂存事件跳过 ①。
- **异常**：每个监听器调用都包在 `try/catch` 里，**同步异常被静默吞掉**；但返回值被忽略——`async` 监听器 reject 时既不会被捕获也不会被等待，会变成 `unhandledRejection`（Node 默认据此终止进程）。**Verified**（代码）/ **Inferred**（Node 行为）。官方文档里也有 `session.on(..., async (event) => …)` 的写法（[session-limits.md L397-L403](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-limits.md)），生产代码务必在 async 监听器内部 `try/catch`。
- **暂存事件**：通知到达时会话尚未注册（例如云会话等待服务端分配 ID、或先用原始 `sessions.connect` 订阅再 `resumeSession`），事件被暂存，最多 8192 条，超出时丢弃最旧的未注册会话的事件并 `console.warn("Dropped session events held for an unregistered session", …)`（[client.ts L227](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L227)、[L5489-L5524](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5489-L5524)）。会话路由时用连接的 `fence` 保证"注册前已解析的消息先于之后的实时事件被投递"（[L5555-L5579](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5555-L5579)）。**Verified**
- **顺序保证**：同一连接上的通知按到达顺序同步分发（**Inferred**：vscode-jsonrpc 顺序处理 + 单线程）；runtime 侧以 `parentId` 链定义持久化事件的顺序（**Documented**）。跨会话之间没有全序。

#### (c) Async Iterator：把推模型变成拉模型

SDK 没有内置迭代器。示例 [`event-iterator.ts`](./examples/streaming/src/event-iterator.ts) 实现了带有界缓冲区的 `SessionEventStream` 和按请求关联的 `streamTurn()`（关联逻辑复刻 `sendAndWait`）。核心结构（**签名示意节选**，完整实现见文件）：

```typescript
export class SessionEventStream implements AsyncIterableIterator<SessionEvent> {
    // 构造时立即 session.on(...)：必须在 send() 之前创建
    constructor(session: CopilotSession, options: SessionEventStreamOptions = {}) { /* … */ }
    next(): Promise<IteratorResult<SessionEvent>>;   // 先读缓冲区，空则挂起等待
    return(): Promise<IteratorResult<SessionEvent>>; // break 出 for-await 时退订
    close(): void;
    // push()：同步、不抛异常；缓冲满时按 overflow 策略处理：
    //   "drop-oldest"（默认，优先丢最旧的 ephemeral 事件）| "drop-newest" | "error"
    //   命中 until 的终止事件永不丢弃
}

// 用法：一轮请求的事件流 + 结束原因
for await (const event of streamTurn(session, { prompt: "Summarize README.md" })) {
    if (event.type === "assistant.message_delta" && !event.agentId) process.stdout.write(event.data.deltaContent);
}
```

`streamTurn` 是 `AsyncGenerator<SessionEvent, TurnOutcome>`：用 `gen.next()` 手动迭代时，`done: true` 的 `value` 即 `{ kind: "idle" | "aborted" | "error" | "autopilot-stopped" | "closed", messageId }`。缓冲、丢弃、终止、取消逻辑已用模拟会话做过单元测试（见示例 README）。

### 3.3.10 背压：SDK 层面没有

**事实**（**Verified**）：runtime 通过 JSON-RPC **通知**（不是请求）推送 `session.event`；SDK 收到后同步调用监听器（[client.ts L5087-L5089](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5087-L5089)、[L5463-L5487](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5487)），既不等待异步处理完成，也没有任何"慢一点"的反馈通道。（对比：Rust SDK 文档描述了 512 条的有界缓冲与 `Lagged` 错误，[streaming-events.md L254-L258](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)；Node SDK 没有对应机制。）

**后果**：
1. 监听器里做慢的同步工作 → 阻塞事件循环 → 同一连接上所有会话的事件、工具请求、权限请求都被延后（**Inferred**）。spawned stdio 下 runtime 写管道可能因此阻塞；进程内 FFI 下的行为：**Unknown**。
2. 监听器里启动异步工作（写数据库、发 WebSocket）而不节流 → 未完成的 Promise 与缓冲在你的进程中无限增长。
3. 晚订阅或处理失败的 ephemeral 事件无法补救——只能从持久化历史补齐。

**策略**：
- **有界缓冲 + 明确的丢弃策略**：delta 可丢（最终 `assistant.message` 含全文），`session.idle`/`session.error`/`tool.execution_complete` 不可丢——示例 `SessionEventStream` 默认就这么做，并通过 `onDrop` 计数告警。
- **合并（coalesce）**：把 `message_delta` 按 30–100 ms 合并后再推给前端（**Inferred**）。
- **分层消费**：实时 UI 用推送事件；可靠落库用持久化事件——在 `session.idle` 后 `getEvents()`，或用实验性的 `session.rpc.eventLog.read` 游标按自己的节奏拉取。
- **降低事件量**：`includeSubAgentStreamingEvents: false`；不需要逐字输出时关闭 `streaming`。

### 3.3.11 取消

| 手段 | 作用 | 证据 |
|---|---|---|
| `session.abort()` | RPC `session.abort`：中止当前轮；会话保持可用；空闲时调用也成功。随后通常出现 `abort`（`reason`）与 `session.idle { aborted: true }`（**Inferred** 自两种事件的定义）；进行中的 `sendAndWait` 以 "The requested run was aborted before completion." 拒绝（**Verified**） | **Verified** [session.ts L3377-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3377-L3401)、[L1228-L1235](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1228-L1235)；`abort`/`idle` 字段见生成类型 |
| `session.rpc.interruptMainTurn({})` | 只中断主代理当前轮，保留后台工作（子代理、sidekick、已提升的附着 shell）（实验性） | **Verified** dist rpc.js L4696 |
| `session.rpc.cancelAllBackgroundAgents()` | 取消所有后台代理，不中断主循环（实验性） | **Verified** dist rpc.js L4704 |
| `ToolInvocation.signal` | 在 runtime 完成该请求（`external_tool.completed`）或会话断开时 abort；handler 结束后 SDK 也会 abort 它（`finally` 中） | **Verified** [types.ts L839-L840](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L839-L840)、[session.ts L1792-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1792-L1800)、[L2080-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2080-L2085) |
| `sendAndWait` 超时 | 只停止等待，**不**中止工作；需要时自己再调 `abort()` | **Verified** |
| `disconnect()` | 分离会话（`session.detach`）；是否停止 runtime 中正在运行的轮次：**Unknown**。官方清理示例先 `session.rpc.abort({})` 再 `disconnect()`（[session-persistence.md L640-L646](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)），**Inferred**：detach 本身不中止工作 | — |

**AbortSignal 惯用法**：把 `invocation.signal` 继续传给 `fetch`、`setTimeout`（`node:timers/promises`）、子进程等；被取消时返回 `{ textResultForLlm, resultType: "failure" }` 告诉模型原因（抛异常时模型只看到通用的 "Tool execution failed"，见 [06-tool-system.md](./06-tool-system.md)）。`state.memory.storeMemory`、技能提供者回调的 `options.signal` 语义相同。

### 3.3.12 完整流式示例

[`examples/streaming/src/stream-chat.ts`](./examples/streaming/src/stream-chat.ts) 把本章内容串起来（完整文件已做类型检查）。下面是**简化后的示意节选**（省略了渲染、命令解析等辅助函数，不能单独编译）：

```typescript
const recorder = new EventRecorder({ path: "./stream-chat-events.jsonl", label: "stream-chat" });
const client = new CopilotClient({ mode: "coding-agent" });

// create 与 resume 共用：handler 只活在本进程，恢复时必须再给一次
const sessionOptions: SessionOptionsBase = {
    permissions: { onRequest: permissionPolicy },
    tools: { definitions: [getTime, slowCount] },          // slowCount 演示 reportProgress + signal
    events: { streaming: true, includeSubAgentStreamingEvents: false, onEvent: recorder.record },
};
const session = resumeId
    ? await client.resumeSession(resumeId, sessionOptions)
    : await client.createSession(sessionOptions);

// 一个长寿命迭代器负责渲染；缓冲满时优先丢弃最旧的 ephemeral 事件
const stream = new SessionEventStream(session, { highWaterMark: 2000 });
void (async () => { for await (const event of stream) renderEvent(event); })();

rl.on("line", (line) => {
    // 忙碌时：/steer → mode "immediate"；其他输入 → mode "enqueue"
    void sendLine(line).catch(reportError);
});
rl.on("SIGINT", () => (busy ? void session.abort() : exitOnSecondPress()));
// 退出：等当前轮结束 → stream.close() → session.disconnect() → client.stop() → recorder.close()
```

运行方式、环境变量与已验证范围见 [examples/streaming/README.md](./examples/streaming/README.md)。

---

## 本章源码索引

| 文件 | 行号 | 内容 |
|---|---|---|
| `nodejs/src/client.ts` | [L227](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L227) | `MAX_HELD_SESSION_EVENTS = 8192` |
| `nodejs/src/client.ts` | [L635-L651](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L635-L651)、[L699-L709](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L699-L709)、[L745-L782](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L745-L782) | memory store 校验与线上映射、`largeOutput` → `outputDir`、transform 回调抽取 |
| `nodejs/src/client.ts` | [L1402-L1431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1402-L1431) | `setupSessionFs` |
| `nodejs/src/client.ts` | [L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434) | 创建/恢复后的 `options.update` 补丁 |
| `nodejs/src/client.ts` | [L2436-L2987](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2987) | `createSession` / `createSessionInternal`（ID 生成、先注册后 RPC、`session.create` 负载、回滚） |
| `nodejs/src/client.ts` | [L3021-L3544](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3021-L3544) | `resumeSession` / `resumeSessionWithInitialization`（`session.resume` 负载 L3214-L3414） |
| `nodejs/src/client.ts` | [L4201-L4529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4201-L4529) | `getLastSessionId`、`deleteSession`、`listSessions`、`getSessionMetadata`、`onLifecycle` |
| `nodejs/src/client.ts` | [L4579-L4584](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4579-L4584)、[L4648-L4656](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4648-L4656) | `COPILOT_HOME`、`--session-idle-timeout` |
| `nodejs/src/client.ts` | [L5079-L5139](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5139) | 注册 `session.event` / `session.lifecycle` 通知与 `systemMessage.transform` 请求 |
| `nodejs/src/client.ts` | [L5463-L5579](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5579) | 事件路由、暂存、投递与 fence |
| `nodejs/src/session.ts` | [L1028-L1073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1073) | `send` / `createSendParams`（含 trace context） |
| `nodejs/src/session.ts` | [L1075-L1537](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1075-L1537) | `sendAndWait`、`sendWithCompletion`、结构化等待 |
| `nodejs/src/session.ts` | [L1545-L1609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1545-L1609) | `_markDisconnected` |
| `nodejs/src/session.ts` | [L1637-L1873](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1637-L1873) | `on`、`_dispatchEvent`、`_handleBroadcastEvent` |
| `nodejs/src/session.ts` | [L1917-L2086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086) | `_executeToolAndRespond`（signal、reportProgress、结果归一化） |
| `nodejs/src/session.ts` | [L3105-L3136](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3105-L3136) | `_handleSystemMessageTransform` |
| `nodejs/src/session.ts` | [L3283-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3283-L3401) | `getEvents`、`getRawEvents`、`disconnect`、`abort` |
| `nodejs/src/types.ts` | [L1333-L1477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1333-L1477) | `SystemMessage*` |
| `nodejs/src/types.ts` | [L2474-L2585](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2474-L2585) | `InfiniteSessionConfig`、`MemoryConfiguration`、`LargeToolOutputConfig` |
| `nodejs/src/types.ts` | [L2954-L3108](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2954-L3108) | `SessionOptionsBase`、`CreateSessionOptions`、`ResumeSessionOptions`、`TranscriptRecovery` |
| `nodejs/src/types.ts` | [L3356-L3477](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3356-L3477) | `MessageOptions`、事件处理器类型 |
| `nodejs/src/types.ts` | [L3496-L3698](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3496-L3698) | `SessionFsConfig`、`SessionListFilter`、`SessionMetadata`、生命周期事件类型 |
| `nodejs/src/types.ts` | [L4395-L4425](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4395-L4425)、[L4578-L4685](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4578-L4685) | `SessionInstructionOptions`、`SessionEventOptions`、`SessionStateOptions` |
| `nodejs/src/generated/session-events.ts` | [L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12) 起 | `SessionEvent` 联合（159 种），全表见 [appendix-session-events.md](./appendix-session-events.md) |
| `docs/features/` | — | [session-persistence.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md)、[streaming-events.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/streaming-events.md)、[steering-and-queueing.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/steering-and-queueing.md)、[agent-loop.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/agent-loop.md)、[context-management.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/context-management.md)、[session-limits.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-limits.md)、[usage-and-billing.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)、[cloud-sessions.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md) |
| 探针 | [examples/runtime-probe](examples/runtime-probe/)（`session-probe.mjs` 与 `results/`） | Runtime 1.0.95 事件顺序实测 |

## 待确认问题

1. **runtime 空闲超时清理的具体语义**：`--session-idle-timeout` 到期后是仅卸载内存中的会话，还是也删除/归档磁盘数据？（Unknown）
2. **`session.lifecycle` 通知的适用范围**：类型注释称 "for TUI+server mode"，普通 SDK 托管 runtime 是否也发出 `session.created/updated/deleted`？（Unknown）
3. **恢复时省略 `mcp.servers`、`events.streaming`、`workingDirectory`、`systemMessage` 的效果**：runtime 是否从持久化状态还原？warm 与 cold 是否不同？（Unknown）
4. **跨机器复制 `session-state/<id>/` 的可移植性**：工作目录绝对路径、权限授予、MCP OAuth token 在新机器上的行为，以及 `events.jsonl` 跨 runtime 版本的兼容窗口。（Unknown）
5. **多进程同时恢复同一会话**：`alreadyInUse`、`sessions.checkInUse`/`releaseLock` 对应的锁是否强制（第二个进程会被拒绝还是并发写入）？（Unknown）
6. **`systemMessage.transform` 的调用频率与缓存影响**：每轮调用还是仅在提示重建时调用？（Unknown）
7. **`disconnect()`（`session.detach`）是否中止正在运行的轮次**：官方示例先 abort 再 disconnect，暗示不会，但未见明确说明。（Unknown / Inferred）
8. **`assistant.streaming_delta` 在 `events.streaming: false` 时是否发出**，以及协议 4 下 `assistant.usage` 与 `assistant.message` 的相对顺序（1.0.95 实测 usage 在前，官方速查图相反）。（Unknown）
9. **`session.start` 的发出时机**：1.0.95 中晚注册的监听器在首次发送时仍收到了 `session.start`；协议 4 是否在 `session.create` 期间立即发出？（Unknown；建议一律用 `events.onEvent`）
10. **`session.truncation` 何时代替/补充压缩触发**，以及 Session Memory rollover 适用的模型清单。（Unknown）
11. **自定义 `sessionId` 的合法字符与长度**由 runtime 如何校验。（Unknown）
12. **文档与生成类型的不一致**：`CreateSessionOptions.sessionId` 的 JSDoc（"server generates one"）与实现（客户端 `randomUUID()`）；`session.compaction_start` 的 data 是否为空、`compactionTokensUsed` 的字段名——本章以实现/生成类型为准。（Verified 差异，待上游修正）
13. **进程内（FFI）传输下慢监听器的影响**：是否会阻塞 runtime 线程或仅在 JS 侧排队。（Unknown）
