# 14 · 性能、并发、故障恢复与生产部署（Part 12）

> **版本基线**：`microsoft/copilot-sdk@bfdaceb1`（SDK `2.0.3-preview.5`，runtime `1.0.116-5`）。运行时证据来自本地 runtime **1.0.95** 探针，可能与 1.0.116-5 不同。
>
> **引用约定**同 `12-auth-models.md`（`rpc.js:N`、`CLI help <topic>`、证据标签）。

> **关于数字的原则**：固定提交中的官方文档与源码**没有**给出任何 QPS、延迟、单 runtime 可承载 session 数、单 session 内存占用的数字。本章不编造这些数字——凡是需要数字的地方，都标为 **Unknown** 并给出测量方法；配套脚本见 [`examples/benchmark/`](examples/benchmark/)。scaling 指南示例代码里的 `maxConcurrent = 50` 只是示例参数，不是官方容量上限（[`docs/setup/scaling.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/scaling.md) “Vertical scaling” 中的 `SessionManager` 示例）。

本章回答：一个 runtime 能扛多少会话？并发是怎么组织的？client 与 runtime 该如何复用和扩展？会话状态放在哪里？进程崩溃后如何恢复？怎样优雅关闭？最后给出三种参考架构与一套可复现的 benchmark 方法。

---

## 12.1 一个 runtime 能承载多少 session？——**Unknown**，取决于你的负载

**What（官方说法）**：“一个多租户 runtime server 可以服务多个 SDK client 与并发会话”（**Documented** [`README.md#L68`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L68)）；“单个 runtime server 是多租户的，可以处理许多并发会话”，关键资源维度是 CPU（模型请求处理）、内存（活动会话状态）、磁盘 I/O（会话持久化）、网络（对 provider 的 API 调用）（**Documented** scaling.md “Tuning a single runtime server”）。**没有**给出上限——**Unknown**。

**Why it is not a single number**（**Inferred**，按证据链推导）：

| 约束 | 为什么会成为瓶颈 | 相关证据 |
|---|---|---|
| 活动会话内存 | 会话历史、工具状态、规划上下文由 runtime 维护；会话处理第一条消息后写盘，但常驻会话仍占内存 | **Documented** [`docs/features/session-persistence.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md) “How sessions work” |
| 空闲会话累积 | 默认**没有**空闲超时；`sessionIdleTimeoutSeconds`/`--session-idle-timeout` 需显式开启 | **Verified** [`types.ts#L3857-L3864`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3857-L3864)；**Documented** scaling.md “Limitations” |
| 模型调用并发与 provider 限流 | 每轮可能多次模型调用（工具往返、子代理、压缩）；限流由 CAPI/provider 施加 | 见 `12-auth-models.md` 10.19 |
| 工具子进程 | 每个 shell 命令、每个会话的 stdio MCP/LSP 服务器都是进程 | **Verified (Probe 1.0.95)**：MCP/bash 由 runtime 执行 |
| 磁盘 I/O | `events.jsonl` 追加、checkpoints、workspace 文件 | **Documented** session-persistence.md “What gets persisted?” |
| SDK 进程事件循环 | 一个 client 的所有会话事件、权限请求、工具 handler 共用一个 Node 事件循环（12.6） | **Verified** [`session.ts#L1760-L1820`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1760-L1820) |
| 单连接多路复用 | 一个 client 只有一条 JSON-RPC 连接，所有会话的通知走同一条流 | **Verified** [`client.ts#L5079-L5093`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5093) |

**How（得到你的数字）**：用 12.10 的方法与 [`examples/benchmark`](examples/benchmark/) 在目标机器上测“RSS 随活动会话数的斜率”“p99 轮次延迟随并发的拐点”，再据此设定准入上限（12.9 架构 3 的 `RuntimePool.tryAcquire`）。

**Best Practices**：总是设置空闲超时（聊天类 15–30 分钟是官方给出的起点建议，工作流类更长并在完成时显式删除，**Documented** [`docs/setup/multi-tenancy.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/multi-tenancy.md) “`sessionIdleTimeoutSeconds`”）；对每个 runtime 做准入控制而不是无限接纳。

---

## 12.2 并发模型：client、连接、session、turn、tool

```mermaid
flowchart LR
    subgraph P["SDK 进程（单个 Node 事件循环）"]
        C["CopilotClient"]
        S1["Session A"]
        S2["Session B"]
        H["工具 handler / 权限处理器 / hooks<br/>（都在事件循环上运行）"]
    end
    subgraph R["Copilot runtime（原生线程池）"]
        Q1["A 的消息队列<br/>enqueue / immediate"]
        Q2["B 的消息队列"]
        L1["A 的 agent loop<br/>模型调用 → 工具调用（可并行）"]
        L2["B 的 agent loop"]
    end
    C == "1 条 JSON-RPC 连接<br/>（stdio / TCP / 进程内 FFI）" ==> R
    S1 -.-> Q1 --> L1
    S2 -.-> Q2 --> L2
    L1 -- "external_tool.requested" --> H
    L2 -- "permission.requested" --> H
```

| 层级 | 并发语义 | 证据 |
|---|---|---|
| client ↔ runtime | 每个 client 一条连接；会话对象注册在 client 的路由表中，通知按 `sessionId` 分发 | **Verified** [`client.ts#L5079-L5093`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5093) |
| 会话 ID | 客户端生成（`config.sessionId ?? randomUUID()`），云会话由服务端分配；会话对象在 `session.create` RPC **之前**注册，以免丢失早期事件。注意 `CreateSessionOptions.sessionId` 的注释写“If not provided, the server generates one”，与代码不符 | **Verified** [`client.ts#L2575-L2577`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2575-L2577)、[`types.ts#L3042-L3045`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3042-L3045) |
| 会话内的消息 | 默认 `mode: "enqueue"` 排队；`"immediate"` 立即发送（用于转向/steering） | **Verified** [`types.ts#L3405-L3410`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3405-L3410)；详见 `05-session-context.md` |
| 同一会话被多个 client 访问 | 行为未定义；SDK 不提供会话锁，需应用层加锁（例如 Redis） | **Documented** session-persistence.md “Limitations and considerations”；scaling.md “Limitations” |
| 一轮中的多个工具调用 | `inference.allowMultipleToolCalls` 默认 `true`；设为 `false` 只是给 provider 的提示，所有返回的调用仍会处理，handler **可能并发**执行 | **Verified** [`types.ts#L3869-L3874`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3869-L3874) |
| 不同会话之间 | runtime 内并发推进（多租户、并发会话） | **Documented** README.md#L68；细节（线程数、调度）**Unknown** |
| 未注册会话的事件 | 暂存，最多 8192 条（超出时丢弃最旧的未认领条目） | **Verified** [`client.ts#L227`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L227)、[`#L5489-L5505`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5489-L5505) |

**Best Practices**：把“会话”当作串行实体（同一会话同一时间只有一个请求处理者），把并发放在“会话之间”；对同一会话的 HTTP 请求做按会话加锁或排队（官方示例 `withSessionLock`，**Documented** [`docs/setup/backend-services.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md) “Session cleanup”）。

---

## 12.3 Client 复用

**What**：`CopilotClient` 是“连接 + runtime 宿主 + 会话路由”的容器。`createSession`/`resumeSession`/`listModels`/`ping` 都会在未连接时自动 `start()`（**Verified** [`client.ts#L1532-L1550`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1532-L1550) 注释；[`#L3946-L3977`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3946-L3977)）。

**Why reuse**：启动包含 runtime 加载/派生 + `connect` 握手 + 可选 provider 注册（网络、sessionFs、llmInference）（**Verified** `doStart` [`client.ts#L1620-L1714`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1620-L1714)）；spawned TCP 等待端口公告最多 30 秒（[`client.ts#L4832-L4844`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4832-L4844)）。每请求新建 client 会把这些成本放到每个请求上，并且丢掉 `listModels()` 缓存（**Inferred**）。

**How**：

- **单进程单 client**（或每个 runtime 端点一个 client），所有会话共享。
- **in-process 注意**：一个进程通常只能加载一个 runtime 库路径与版本；用同一库再启动别的 client 是支持的，但所有 client 共享宿主进程环境、cwd、原生库与 runtime 工作线程池（**Documented** [`docs/setup/in-process-runtime.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md) “Runtime library resolution”“Limitations”）——多建几个 in-process client **不会**带来隔离。
- **每用户一个 client**（OAuth 指南推荐的模式）意味着每用户一个 runtime（in-process 时共享进程；spawned 时每用户一个子进程），资源随用户数线性增长（**Documented** [`docs/setup/github-oauth.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/github-oauth.md) “Multi-user patterns”）；共享 runtime + 会话级令牌是更轻的替代。
- 生命周期托管：`await using client = new CopilotClient(...)` 在作用域结束时调用 `stop()`（**Verified** [`client.ts#L2023-L2041`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2023-L2041)）。

**Limitations**：client 的连接是单点：它断开时，其上所有会话对象都被标记为断开（12.7）。若需要故障域隔离，用多个 client（各自 spawned runtime 或各自 TCP 端点）。

---

## 12.4 Runtime 复用、多实例与水平扩展

**单个共享 runtime server**：`copilot-runtime --server` 作为持久进程运行，SDK 用 TCP 连接，runtime 与应用可在不同容器；多租户，可被多个 SDK client 与会话共享；进程级配置（`COPILOT_HOME`/`--config-dir`、`--session-idle-timeout`、`--log-level`、`COPILOT_GITHUB_TOKEN`、OTel 环境变量）都在 server 上设置，附着的 client 不能设置（**Documented** backend-services.md “How it works”“Step 1”“Step 2”；**Verified** [`client.ts#L1220-L1241`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241)）。

**多实例**：同一台机器上运行多个 runtime 时，每个实例要有独立的 `COPILOT_HOME`（除非你**有意**共享存储），会话状态在 `COPILOT_HOME/session-state/{sessionId}` 下（**Documented** multi-tenancy.md “`baseDirectory`”）。

**水平扩展**（**Documented** scaling.md “Horizontal scaling”）：多个 runtime server 置于负载均衡器后；关键要求是会话状态在**共享存储**上，以便任意 server 都能 resume 任意会话；或者用**粘性会话**把用户固定到某台 server（无需共享存储但负载不均）。

```mermaid
flowchart TB
    API["Agent API 实例 ×N<br/>（各持有到每个 runtime 的 client）"] --> R{"会话路由<br/>sessionId → runtime（一致性哈希）"}
    R --> RT1["runtime server 1"]
    R --> RT2["runtime server 2"]
    R --> RT3["runtime server 3"]
    RT1 --> ST[("会话状态<br/>每实例卷，或共享存储 / sessionFs")]
    RT2 --> ST
    RT3 --> ST
```

**Internals / 为什么强烈建议会话亲和**（**Inferred**）：常驻会话的活动状态在某个 runtime 进程内存里；两个 runtime 同时从共享存储加载并写同一会话，属于“同一会话并发访问”，官方明确为未定义行为且无内建锁。因此即使有共享存储，也应让同一会话的请求总是落到同一 runtime，只在该 runtime 故障时迁移（resume 到另一台）。Kubernetes `Service` 的默认负载均衡不保证这一点——官方示例中的 Deployment + Service + 共享 PVC 只是起点（**Documented** scaling.md “Kubernetes with persistent storage”），生产上需要可逐 Pod 寻址（如 StatefulSet + headless Service）并在网关做一致性哈希（12.9 架构 3）。

**Limitations**（**Documented** scaling.md “Limitations”；backend-services.md “Limitations”）：无内建会话锁、无内建负载均衡、会话状态基于文件（多 server 需共享文件系统）、默认无空闲超时、单个 runtime server 即单点故障；回环绑定默认不认证、非回环绑定必须设置连接令牌。

**健康检查**：周期性调用 `client.getStatus()`（**Documented** backend-services.md “Health checks”）；`client.ping()` 同样可用（[`client.ts#L3918-L3922`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3918-L3922)）。

---

## 12.5 会话状态存储与 `sessionFs`

**默认布局**（**Documented** session-persistence.md “What gets persisted?”）：`~/.copilot/session-state/{sessionId}/` 下有 `events.jsonl`（会话事件日志）、`workspace.yaml`（元数据）、`checkpoints/`（压缩摘要）、`plan.md`、`files/`（会话产物）。

| 数据 | 是否持久化 |
|---|---|
| 对话历史、工具调用结果、规划状态、会话产物 | 是 |
| 本会话内的权限批准 | 部分：会话所属连接标注为“人的回答”的会话级批准在 resume 时恢复；未标注/自动的批准只到进程退出为止；会话内保持的拒绝无论谁给出都恢复；approve-once 不恢复 |
| provider/API key | **否**（resume 必须重给） |
| 工具的内存状态 | 否（工具应无状态） |

- 写盘时机：会话**处理第一条消息后**才保存（session-persistence.md “How sessions work”）；`CreateSessionOptions.name` 会让会话从创建起就持久化，可在从未运行轮次时被列出和 resume（**Verified** [`types.ts#L3046-L3053`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3046-L3053)）。
- `baseDirectory`（owned runtime）设置 `COPILOT_HOME`；in-process 时缓存放在其 `cache` 子目录（**Verified** [`client.ts#L4579-L4584`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4579-L4584)）。`mode:"empty"` 构造时就要求 `baseDirectory` 或 `sessionFs`（TCP 附着除外），避免静默落到 `~/.copilot`（[`client.ts#L1364-L1383`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1364-L1383)）；empty 模式还默认 `embeddingCacheStorage: "in-memory"`、关闭跨会话存储与记忆（[`client.ts#L2253-L2258`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2253-L2258)）。

**`sessionFs`：把会话状态放进应用存储**

- **What**：client 级 `sessionFs: { initialCwd, sessionStatePath, conventions, capabilities? }` + 会话级 `state.createSessionFsProvider(session)`；连接时 SDK 发送 `sessionFs.setProvider`，此后会话作用域的文件 I/O 改走你的回调（**Verified** [`types.ts#L3493-L3534`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3493-L3534)、[`#L4658-L4662`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4658-L4662)、[`client.ts#L1680-L1690`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1680-L1690)）。provider 接口：`readFile`/`writeFile`/`appendFile`/`exists`/`stat`/`mkdir`/`readdir`/`readdirWithTypes`/`rm`/`rename`，可选 `readFileBytes`/`writeFileBytes`/`readFileRange` 与 SQLite（[`sessionFsProvider.ts#L127-L171`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L127-L171)）。
- **能力开关**：`capabilities.sqlite` 为假时 runtime **不提供 SQL 工具与 todo 跟踪**；`binary` 决定能否查看只存在于 provider 中的图片（**Verified** [`types.ts#L3517-L3533`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3517-L3533)）；二进制读写上限 50,330,880 字节（约 48 MiB）（**Documented** nodejs/README.md 第 351–352 行；**Verified** [`sessionFsProvider.ts#L16-L17`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L16-L17)）。
- **Why**：本地磁盘是临时的、状态要放对象存储、平台要强制按租户划分路径时使用（**Documented** multi-tenancy.md “`sessionFs`”）。
- **性能含义**（**Inferred**）：每一次会话作用域的文件操作都变成“runtime → SDK 进程”的 JSON-RPC 往返，再加上你后端存储的延迟；事件日志追加频繁，务必测量（benchmark 中 `sessionCreate` 与 `turn` 的变化）。
- **安全含义**：审批元数据与 sandbox 设置也写在 provider 命名空间里，租户之间必须用不同命名空间（见 `13-security-sandbox.md` 11.4）。

**清理**：`client.listSessions(filter?)`、`client.deleteSession(id)`（删除数据）、`session.disconnect()`（只断开，数据保留）（**Verified** [`client.ts#L4225`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4225)、[`#L4300`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4300)、[`session.ts#L3346-L3370`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3370)）；官方给出了带锁、带恢复的定时清理示例（backend-services.md “Session cleanup”）。

---

## 12.6 资源消耗与工具执行阻塞

### 资源：哪些是已知的

| 项目 | 已知事实 | 标签 |
|---|---|---|
| 安装体积 | `@microsoft/copilot-sdk-linux-x64@2.0.3-preview.5` 解包后 215,476,285 字节（约 205 MiB），115 个文件（含 `copilot-runtime` 与 `runtime.node`） | **Verified**（已发布 npm 包元数据，非源码） |
| 原生库驻留 | 进程内宿主在应用整个生命周期内保留已加载的原生库及其工作线程池；不要依赖卸载/替换 | **Documented** [`README.md#L63`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L63)、in-process-runtime.md “How it works”“Lifecycle behavior” |
| 每会话内存、每轮 CPU、工作线程数 | 无官方数据 | **Unknown** |
| 事件暂存 | 未注册会话的事件最多暂存 8192 条 | **Verified** [`client.ts#L227`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L227) |

### 工具执行为什么会“阻塞所有人”

**Internals（Verified）**：

1. runtime 广播 `external_tool.requested` → SDK 在**分发事件时**直接发起 `void this._executeToolAndRespond(...)`（[`session.ts#L1764-L1791`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1764-L1791)）；handler 在 SDK 进程的**主线程事件循环**上运行（[`session.ts#L1917-L1931`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L1931)）。
2. 进程内传输时，runtime 发来的每一帧都经 koffi 的 threadsafe 回调在**事件循环上**写入接收流（[`ffiRuntimeHost.ts#L303-L329`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L303-L329)）；而原生 runtime 可在原生工作线程上调用 SDK 回调，SDK 负责线程编组（in-process-runtime.md “How it works”）。`host_start` 用异步 FFI 调用以免阻塞事件循环（[`ffiRuntimeHost.ts#L212-L228`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L212-L228)）。

**推论**（**Inferred**）：一个同步的 CPU 密集 handler 会冻结该 client 上**所有会话**的事件投递、权限应答与其他工具结果回传（runtime 侧的推理与内置工具在原生线程中继续，但它们等待的 SDK 应答被卡住）。benchmark 的 `--tool --tool-cpu-ms 200` 用 `monitorEventLoopDelay` 直接观测这一效应。

**Best Practices**：

- handler 只做异步 I/O；CPU 密集工作交给 `worker_threads`/进程池或远程执行器（`13-security-sandbox.md` 11.10）。
- 响应 `invocation.signal`（runtime 完成请求或会话断开时中止，[`types.ts#L839-L840`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L839-L840)；`external_tool.completed` 触发 abort，[`session.ts#L1792-L1800`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1792-L1800)）；长任务用 `invocation.reportProgress`（[`types.ts#L859-L868`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L859-L868)）。
- `sendAndWait` 的超时只停止等待、**不会**中止 runtime 中的工作（[`session.ts#L1091`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1091)）——超时后需要时调用 `session.abort()`。
- 需要更多 CPU 并行度时，横向增加 SDK 进程（每进程一个 client），而不是在一个进程里堆 client。

---

## 12.7 故障恢复

### 发生了什么（**Verified**）

| 故障 | SDK 侧的行为 | 证据 |
|---|---|---|
| spawned runtime 退出 / TCP 连接关闭 | 先排空已解析的消息，再把**所有**会话标记为断开、清空路由、中止挂起的 shell 认证与记忆存储、清空 GitHub token provider 注册、取消请求处理器的挂起请求、释放连接与模型缓存，状态置为 `disconnected`；子进程退出但输出管道被后代占用时，10 秒后兜底 | [`client.ts#L5347-L5422`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5347-L5422) |
| 之后的调用 | `getStartedConnection()` 在连接已关闭时抛 “Client not connected”；会话 API 抛 “Session is disconnected” | [`client.ts#L3946-L3977`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3946-L3977)、[`session.ts#L1689-L1691`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1689-L1691) |
| 自动重连 | **没有**。再次调用 `start()` 会先退役已关闭的连接，再启动新的 runtime（若旧子进程仍在，先终止） | [`client.ts#L1532-L1618`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1532-L1618) |
| in-process 时 runtime panic | **整个应用进程终止** | **Documented** in-process-runtime.md WARNING |

### 如何恢复

1. **重启连接**：`await client.start()`。
2. **重新 resume 每个会话**，并**重新提供所有不持久化的配置**：BYOK 连接与模型、bearer/GitHub token 回调、`policy.managedSettings`、`policy.excludedManagedSettings`、`filesystem.additionalDirectories`、技能 provider、冷 resume 需要的 `permissions.sandbox`、`tools.imageGeneration` 等（**Documented** v2-breaking-changes.md 第 309 行一带的 “Re-supply nonpersisted configuration”；各字段注释见 `types.ts`）。
3. **挂起的工作**：`continuePendingWork: false`（默认）把挂起的工具调用与权限提示视为被中断；`true` 时它们继续等待调用方通过低层 RPC 提供结果，resume 不会重新发出权限请求或重放已派发的外部工具回调；若记录为“由 SDK handler 承接”的调用在 resume 时又注册了同名 handler，被遗弃的回调会被**中断而非重放**（**Verified** [`types.ts#L3079-L3096`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3079-L3096)）。
4. **损坏的 transcript**：`allowTranscriptRecovery`（默认 `true`）允许加载时丢弃损坏记录或移动 `session.start`；设为 `false` 时这类加载以 JSON-RPC `-32075` 失败而不改写文件；允许时返回的会话带 `transcriptRecovery`（无效行号、是否移动了 `session.start`、计划中的字节级备份路径——备份在下一次持久追加时才写入）（**Verified** [`types.ts#L3068-L3072`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3068-L3072)、[`#L3100-L3109`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3100-L3109)；**Documented** session-persistence.md “Transcript recovery”）。
5. **工具幂等**：给无副作用的工具标 `idempotent: true`，runtime 可据此判断丢失结果的调用能否安全重复（[`types.ts#L945-L951`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L945-L951)）。
6. **ephemeral 事件不回放**：如 `assistant.usage`；resume 后用 `session.rpc.usage.getMetrics()` 读累计值（**Documented** usage-and-billing.md “Per-call token counts” TIP）。

```mermaid
stateDiagram-v2
    [*] --> Connected: start()
    Connected --> Disconnected: runtime 退出 / 连接关闭<br/>(所有会话 _markDisconnected)
    Disconnected --> Connected: start()（退役旧连接，启动新 runtime）
    Connected --> SessionsRestored: 对每个会话 resumeSession(id, 重放的配置)
    SessionsRestored --> Connected
    Connected --> Stopped: stop() / forceStop()
    Stopped --> [*]
```

**Example**（健康检查 + 自动恢复，已类型检查）：

```ts
import { CopilotClient, RuntimeConnection, approveAll, type CopilotSession, type ResumeSessionOptions } from "@microsoft/copilot-sdk";

const client = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: "./.copilot-home" }),
});

/** runtime 不持久化的一切都要在 resume 时重新提供 */
function resumeOptions(): ResumeSessionOptions {
    return {
        permissions: { onRequest: approveAll },
        inference: {
            providers: [{ name: "byok", type: "openai", baseUrl: process.env.BYOK_BASE_URL!, apiKey: process.env.BYOK_API_KEY }],
            models: [{ provider: "byok", id: "chat", wireModel: process.env.BYOK_MODEL! }],
        },
        github: { capi: { enabled: false } },
        continuePendingWork: false,     // 默认：把中断的工具调用/提示视为已中断
        allowTranscriptRecovery: true,  // 默认：允许修复损坏的 transcript
    };
}

const sessions = new Map<string, CopilotSession>();

export async function healthCheckAndRecover(): Promise<void> {
    try {
        await client.ping("health");
        return;
    } catch {
        // 连接已关闭或 runtime 已退出：所有 CopilotSession 对象都已断开
    }
    await client.start(); // 退役死连接并启动新的 owned runtime
    for (const id of [...sessions.keys()]) {
        const resumed = await client.resumeSession(id, resumeOptions());
        if (resumed.transcriptRecovery) {
            console.warn(`session ${id}: transcript repaired, lines ${resumed.transcriptRecovery.invalidLineNumbers.join(",")}`);
        }
        sessions.set(id, resumed);
    }
}

setInterval(() => void healthCheckAndRecover().catch((e) => console.error("recovery failed", e)), 15_000).unref();
```

> 多进程/多 client 共享存储时，恢复要与正常请求互斥：官方 `withSessionLock` + `recoverSession` 模式在恢复期间阻止对该会话的复用，并在 `abort` 失败时阻塞复用而不阻塞其他清理（backend-services.md “Session cleanup”）。

---

## 12.8 优雅关闭

### `stop()` 的确切顺序（**Verified** [`client.ts#L1745-L2021`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L2021)，`RUNTIME_SHUTDOWN_TIMEOUT_MS = 10_000`，[`client.ts#L152`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L152)）

1. **分离所有会话**（`session.detach`）：每个会话最多 3 次尝试（退避 100 ms、200 ms），**所有会话共享一个 10 秒截止时间**；超时的会话记错误后不再重试（L1764-L1824）。方法注释说明这一步会“挂起未完成的工作以便 resume”（[`client.ts#L1716-L1735`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1716-L1735)）。
2. 把所有会话标记为断开，清空路由，中止挂起的 shell 认证、清空 token provider、取消请求处理器挂起请求、中止记忆存储（L1826-L1833）。
3. 若 runtime 归本 client 所有（子进程或 FFI，**不包括** `forTcp` 附着的外部 server），发送 `runtime.shutdown` 让其刷写清理，超时 10 秒（L1835-L1868）。
4. 释放 JSON-RPC 连接（先抑制写错误），清空模型缓存（L1870-L1894）。
5. TCP：`end()` 并等待 `close`，10 秒后强制 `destroy()`（L1896-L1928）。
6. spawned stdio 子进程：关闭 stdin（“宿主遥测在传输 EOF 之后才最终完成”），等待最多 10 秒自然退出；仍未退出则 `kill()` 并再等 10 秒，超时记错误（L1930-L1984）。
7. 释放进程内 FFI 宿主（L1985-L1999）。
8. 若启动仍在进行，等待它结束并对其后获得的资源再清理一次（L2005-L2012）。
9. 返回 `Error[]`（清理错误不抛出）。会话数据留在磁盘上，可之后 resume。

**最坏耗时**（**Inferred**）：spawned stdio 约为 10（detach）+ 10（shutdown RPC）+ 10（EOF 等待）+ 10（kill 后等待）≈ 40 秒；TCP 再加 socket 关闭等待。部署时把这个上限计入 `terminationGracePeriodSeconds`。

**`forceStop()`**：不做优雅清理——立即标记会话断开、强制释放连接、销毁 socket、释放 FFI 宿主，并对自有子进程发 `SIGKILL`、最多等 10 秒，仍不退出则抛错（**Verified** [`client.ts#L2043-L2175`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2043-L2175)）。

**in-process 的生命周期**：关闭活动会话 → 通过 JSON-RPC 请求正常关闭 → 关闭 JSON-RPC 与原生连接 → 释放 runtime 宿主；原生库可能一直加载到进程退出（**Documented** in-process-runtime.md “Lifecycle behavior”）。

**独立 runtime server 的关闭**：`stop()` 只关闭本 client 的连接；server 本身由你的进程管理器停止——先排空活动会话再停（**Documented** scaling.md “Production checklist” 中 Shutdown 一行）。

**Example**（SIGTERM 处理，已类型检查）：

```ts
import { CopilotClient, RuntimeConnection, type CopilotSession } from "@microsoft/copilot-sdk";

const client = new CopilotClient({
    mode: "empty",
    runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: "./.copilot-home", sessionIdleTimeoutSeconds: 1800 }),
});
const live = new Set<CopilotSession>();
const inFlight = new Set<Promise<unknown>>();
let draining = false;

export function track<T>(work: Promise<T>): Promise<T> {
    if (draining) return Promise.reject(new Error("server is draining"));
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work)).catch(() => undefined);
    return work;
}

async function shutdown(signal: string): Promise<void> {
    if (draining) return;
    draining = true; // 1. 停止接收新轮次（同时让 readiness 探针失败）
    console.log(`${signal}: draining ${inFlight.size} in-flight turns`);
    // 2. 给进行中的轮次一个有界宽限期，之后中止剩余的
    const grace = new Promise((resolve) => setTimeout(resolve, 20_000).unref());
    await Promise.race([Promise.allSettled([...inFlight]), grace]);
    await Promise.allSettled([...live].map((s) => s.abort()));
    // 3. stop()：detach（共享 10 s）→ runtime.shutdown（10 s）→ 关传输 → EOF/等待（10 s）→ kill
    const stopped = client.stop().then((errors) => errors.forEach((e) => console.error("stop:", e.message)));
    const deadline = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 45_000).unref());
    if ((await Promise.race([stopped, deadline])) === "timeout") {
        await client.forceStop(); // 4. 最后手段：不做优雅清理，SIGKILL 自有子进程
    }
    process.exit(0);
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
```

---

## 12.9 三种参考架构

### 架构 1：单用户本地 Agent（进程内默认）

```mermaid
flowchart LR
    U["开发者"] --> APP["桌面/CLI 应用（Node）<br/>CopilotClient mode:'coding-agent'<br/>RuntimeConnection.forDefault()"]
    APP -- "C ABI + 内存中 JSON-RPC" --> RT["原生 runtime（同进程）"]
    RT --> FS[("~/.copilot<br/>session-state")]
    RT --> SH["shell / MCP 子进程<br/>（以开发者身份）"]
    RT --> CAPI["Copilot API 或 BYOK"]
```

| 方面 | 设计 |
|---|---|
| 核心组件 | 应用进程内一个 `CopilotClient`（默认 in-process）；已登录用户凭据（keychain/`gh`）或 BYOK |
| 会话管理 | 少量长期会话；用 `name`/固定 `sessionId` 便于 `resumeSession`；与 Copilot CLI 共享 `~/.copilot`（`coding-agent` 语义） |
| runtime 部署 | 进程内；需要崩溃隔离时改 `forSpawnedStdio` |
| 工具执行 | 内置工具在本机以开发者身份运行；`permissions.onRequest` 弹窗确认；可选开启 `permissions.sandbox` |
| 安全边界 | 人在回路（审批）+ 可选 OS 沙箱；无进程边界（in-process 既无崩溃隔离也无沙箱） |
| 扩展方式 | 不需要；单机 |
| 主要限制 | runtime panic 会带走应用；工具拥有开发者的全部权限；原生库随进程常驻；一个进程一个 runtime 版本 |

证据：[`README.md#L63`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L63)、in-process-runtime.md、[`types.ts#L443-L455`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L443-L455)。

### 架构 2：多用户共享服务（`mode:"empty"` + 共享 runtime）

```mermaid
flowchart TB
    U1["用户 A"] --> API
    U2["用户 B"] --> API
    API["Agent API（Node，若干实例）<br/>CopilotClient mode:'empty'<br/>forTcp(host, port, {connectionToken})<br/>sessionFs → 应用存储"]
    API -- "会话级 github.tokenProvider" --> TOK["令牌服务"]
    API -- "TCP（私网）" --> RT["copilot-runtime --server<br/>--session-idle-timeout<br/>COPILOT_HOME=专用卷"]
    API -- "sessionFs 回调" --> OBJ[("对象存储 / 数据库<br/>每租户命名空间")]
    API --> DB[("会话归属表")]
    RT --> MODEL["CAPI（按用户身份）"]
```

| 方面 | 设计 |
|---|---|
| 核心组件 | 网关/后端 + 共享 runtime server + 令牌服务 + 会话归属表 + sessionFs 存储 |
| 会话管理 | 会话 ID 带租户/用户前缀；归属存库；resume/delete 前校验；按会话加锁；空闲超时 + 显式删除 |
| runtime 部署 | 独立 server（容器内），非回环绑定必须连接令牌；进程级设置在 server 上 |
| 工具执行 | 每会话 `tools.availableTools` 白名单（`custom:*`、`BuiltInTools.Isolated`），不暴露宿主 shell/文件工具；业务能力做成自定义工具 |
| 安全边界 | `mode:"empty"` 去除环境能力；会话级身份；默认拒绝的权限处理器；**逻辑隔离**（同进程、同 Copilot home） |
| 扩展方式 | 多个 API 实例连接同一 runtime；runtime 单点需要 12.4 的多实例 + 亲和路由 |
| 主要限制 | 会话共享一个 runtime 进程的故障域与资源；sessionFs 每次 I/O 都是 RPC 往返；回调（tokenProvider）挂在创建它的 API 实例上，实例下线后需在别处 resume 并重新注册 |

**Example**（已类型检查；存储与令牌函数为声明的外部依赖）：

```ts
import { randomUUID } from "node:crypto";
import { CopilotClient, RuntimeConnection, defineTool, type CopilotSession, type SessionFsProvider } from "@microsoft/copilot-sdk";

declare function tenantStorage(tenantId: string, sessionId: string): SessionFsProvider; // 例如 blob 存储
declare function githubTokenFor(userId: string): Promise<{ value: string; secondsRemaining: number }>;
declare function ownsSession(userId: string, sessionId: string): Promise<boolean>;

const client = new CopilotClient({
    mode: "empty",
    runtime: RuntimeConnection.forTcp(process.env.RUNTIME_HOST ?? "127.0.0.1", Number(process.env.RUNTIME_PORT ?? 4321), {
        connectionToken: process.env.COPILOT_CONNECTION_TOKEN,
    }),
    sessionFs: { initialCwd: "/workspace", sessionStatePath: "/session-state", conventions: "posix" },
});

const lookupOrder = defineTool("lookup_order", {
    description: "Look up an order by id for the signed-in user",
    parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
    handler: async (args: unknown) => JSON.stringify({ orderId: (args as { orderId: string }).orderId, status: "shipped" }),
});

export async function startChat(tenantId: string, userId: string): Promise<CopilotSession> {
    const sessionId = `${tenantId}-${userId}-${randomUUID()}`;
    return client.createSession({
        sessionId,
        model: "auto",
        github: {
            tokenProvider: async () => {
                const t = await githubTokenFor(userId);
                return { kind: "token", accessToken: t.value, expiresIn: t.secondsRemaining };
            },
        },
        tools: { definitions: [lookupOrder], availableTools: ["custom:lookup_order"] },
        permissions: { onRequest: (r) => (r.kind === "custom-tool" ? { kind: "approve-once" } : { kind: "reject" }) },
        state: { createSessionFsProvider: () => tenantStorage(tenantId, sessionId) },
    });
}

export async function resumeChat(tenantId: string, userId: string, sessionId: string): Promise<CopilotSession> {
    if (!(await ownsSession(userId, sessionId))) throw new Error("forbidden"); // resume/delete 之前先授权
    return client.resumeSession(sessionId, {
        github: {
            tokenProvider: async () => {
                const t = await githubTokenFor(userId);
                return { kind: "token", accessToken: t.value, expiresIn: t.secondsRemaining };
            },
        },
        tools: { definitions: [lookupOrder], availableTools: ["custom:lookup_order"] },
        permissions: { onRequest: (r) => (r.kind === "custom-tool" ? { kind: "approve-once" } : { kind: "reject" }) },
        state: { createSessionFsProvider: () => tenantStorage(tenantId, sessionId) },
    });
}
```

证据：multi-tenancy.md（“Key SDK options”“Pattern 2”“Common pitfalls”）、backend-services.md、[`types.ts#L4274-L4357`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4274-L4357)、[`types.ts#L3493-L3534`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3493-L3534)。

### 架构 3：企业高并发 Agent 服务

```mermaid
flowchart TB
    C["客户端 / 上游系统"] --> GW["API 网关<br/>认证、租户限流、会话归属<br/>一致性哈希：sessionId → runtime"]
    GW --> Q[["任务队列<br/>(长任务、批处理)"]]
    GW --> W1["Agent Worker 1<br/>RuntimePool（每 runtime 一个 client）<br/>准入控制"]
    Q --> W2["Agent Worker 2"]
    W1 --> RT1
    W1 --> RT2
    W2 --> RT1
    W2 --> RT2
    subgraph POOL["Runtime 池（StatefulSet，每 Pod 可逐个寻址，非 root，资源限额）"]
        RT1["runtime-0<br/>--session-idle-timeout"]
        RT2["runtime-1"]
    end
    RT1 --> PV1[("卷 / sessionFs 命名空间")]
    RT2 --> PV2[("卷 / sessionFs 命名空间")]
    W1 -- "自定义工具" --> EX["隔离执行器池<br/>(Kata / Firecracker / gVisor)"]
    W2 -- "自定义工具" --> EX
    RT1 --> EG["出口代理（白名单）"]
    RT2 --> EG
    EX --> EG
    EG --> LLM["每租户 BYOK 网关 / CAPI"]
    W1 --> POL["托管策略注入<br/>policy.managedSettings"]
    RT1 --> OT["OTel Collector"]
    RT2 --> OT
    W1 --> OT
```

| 方面 | 设计 |
|---|---|
| 核心组件 | API 网关（亲和路由、限流、归属校验）+ 队列 + Agent worker（SDK）+ runtime 池 + 隔离执行器池 + 出口代理 + 每租户 BYOK 网关/凭据 + OTel |
| 会话管理 | `sessionId → runtime` 一致性哈希；runtime 故障时把会话迁到新 runtime（共享存储/sessionFs）并 resume；按会话串行化；空闲超时 + TTL 清理 |
| runtime 部署 | 容器化 runtime server 池（每 Pod 单独寻址、连接令牌、只读根 FS、资源限额）；按租户敏感度选择 RuntimeClass（gVisor/Kata） |
| 工具执行 | 不暴露宿主 shell/文件工具；副作用走自定义工具 → 一次性执行器 VM；CPU 密集工作不在 SDK 进程里做 |
| 安全边界 | 网络（私网 + 出口白名单）+ 容器/VM + `mode:"empty"` + 默认拒绝权限 + 宿主注入的托管策略（`deny`/`limitTo`/禁止绕过）+ 每租户凭据（`bearerTokenProvider`） |
| 扩展方式 | worker 与 runtime 分别水平扩展；准入上限由 benchmark 给出；队列削峰；按租户配额 |
| 主要限制 | 无内建会话锁/负载均衡/自动重连——全部由你实现；回调（token provider、工具 handler）绑定在持有会话的 worker 上；`sessionFs` 带来额外往返延迟；容器内的 MXC 沙箱需要额外权限（见 `13-security-sandbox.md` 11.8） |

**Example**（亲和路由 + 准入控制骨架，已类型检查；`maxConcurrentTurns` 是占位值，应由 benchmark 得出）：

```ts
import { createHash } from "node:crypto";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

interface RuntimeEndpoint { id: string; host: string; port: number; maxConcurrentTurns: number }

class RuntimePool {
    private readonly clients = new Map<string, CopilotClient>();
    private readonly active = new Map<string, number>();

    constructor(private readonly endpoints: readonly RuntimeEndpoint[]) {}

    /** Rendezvous 哈希：同一 sessionId 总是落到同一个健康的 runtime */
    endpointFor(sessionId: string, healthy: (e: RuntimeEndpoint) => boolean = () => true): RuntimeEndpoint {
        const candidates = this.endpoints.filter(healthy);
        if (candidates.length === 0) throw new Error("no healthy runtime");
        const score = (e: RuntimeEndpoint) => createHash("sha256").update(`${e.id}:${sessionId}`).digest().readUInt32BE(0);
        return candidates.reduce((best, e) => (score(e) > score(best) ? e : best));
    }

    clientFor(endpoint: RuntimeEndpoint): CopilotClient {
        let client = this.clients.get(endpoint.id);
        if (!client) {
            client = new CopilotClient({
                mode: "empty",
                runtime: RuntimeConnection.forTcp(endpoint.host, endpoint.port, { connectionToken: process.env.COPILOT_CONNECTION_TOKEN }),
            });
            this.clients.set(endpoint.id, client);
        }
        return client;
    }

    /** 准入控制：超限时排队或返回 429，而不是压垮某个 runtime */
    tryAcquire(endpoint: RuntimeEndpoint): (() => void) | undefined {
        const n = this.active.get(endpoint.id) ?? 0;
        if (n >= endpoint.maxConcurrentTurns) return undefined;
        this.active.set(endpoint.id, n + 1);
        return () => this.active.set(endpoint.id, (this.active.get(endpoint.id) ?? 1) - 1);
    }

    async close(): Promise<void> {
        await Promise.allSettled([...this.clients.values()].map((c) => c.stop()));
    }
}

export const pool = new RuntimePool([
    { id: "rt-a", host: "copilot-runtime-0.copilot-runtime", port: 4321, maxConcurrentTurns: 32 },
    { id: "rt-b", host: "copilot-runtime-1.copilot-runtime", port: 4321, maxConcurrentTurns: 32 },
]);
```

证据：scaling.md（“Horizontal scaling”“Sticky sessions vs. shared storage”“Container deployments”“Production checklist”“Limitations”）、backend-services.md、`13-security-sandbox.md` 的参考架构。

---

## 12.10 Benchmark 方法论（配套 `examples/benchmark`）

### 要回答的问题

1. 在目标机器上，一个 runtime 在可接受的 p99 轮次延迟下最多支撑多少**并发活动会话**（拐点在哪）？
2. 每增加一个活动会话，runtime 进程树 RSS 增加多少（斜率）？空闲会话呢？
3. SDK/runtime 自身开销（相对 provider 延迟）有多大？transport（stdio vs in-process vs TCP）有无差异？
4. 自定义工具往返的开销是多少？CPU 密集 handler 对其他会话的影响有多大？

### 指标定义（与脚本一致）

| 指标 | 定义 |
|---|---|
| `clientStart` | `client.start()` 耗时 |
| `sessionCreate` | `createSession()` 耗时 |
| `timeToFirstDelta` | 从 `sendAndWait` 调用到首个 `assistant.message_delta`/`assistant.tool_call_delta`（`events.streaming: true`） |
| `turn` | `sendAndWait` 往返 |
| `toolRoundTrip` | `tool.execution_start(bench_echo)` → `tool.execution_complete` |
| 吞吐 | 成功轮次 / 墙钟时间 |
| 错误 | 异常 + `session.error` 事件 + `stop()` 错误 |
| 内存 | runtime 进程树 RSS 基线/峰值、Linux `VmHWM`、SDK 进程峰值 |
| 事件循环延迟 | `monitorEventLoopDelay` p50/p99/max |

### 实验设计

- **负载**：默认离线 mock（OpenAI 兼容，可配首包延迟、逐块延迟、块数、抖动、429 注入）——隔离 provider 波动，专测 SDK+runtime；真实 provider 只用于验证结论，并且注意费用与限流。
- **自变量（一次只改一个）**：并发会话数、transport、是否含工具、handler CPU 时间、mock 延迟、轮数、（可选）sessionFs。
- **控制**：同一台空闲机器；固定 CPU 频率策略；预热一轮再记录；每个组合重复 3–5 次；记录 `environment` 与完整 `config`。
- **分析**：画“并发 → p50/p99 turn”与“并发 → 吞吐”曲线找拐点；内存斜率 =（峰值 − 基线）/ 并发会话数；把 `turn − mock 延迟` 视为 SDK+runtime 开销的上界估计（**Inferred** 方法）。
- **有效性威胁**：mock 不模拟真实 token 速率与上下文增长；RSS 采样可能漏掉瞬时峰值，采样本身占用事件循环；首轮包含系统提示与工具元数据构建；磁盘缓存影响 `sessionCreate`。

### 运行

```bash
npm install                # 在仓库根目录执行一次，所有示例共用一份依赖
cd examples/benchmark
npm run bench -- --sessions 32 --concurrency 8 --turns 3 --json --out c8.json
npm run bench -- --sessions 32 --concurrency 16 --turns 3 --json --out c16.json
npm run bench -- --transport inprocess --sessions 32 --concurrency 16
npm run bench:tool -- --sessions 16 --concurrency 8 --tool-cpu-ms 200   # 观察事件循环阻塞
```

### 从测量到容量规划（**Inferred** 方法，不含任何官方数字）

```text
每 runtime 准入上限 ≈ min(
    (runtime 内存预算 − 基线 RSS) / 每活动会话 RSS 斜率,
    p99 延迟拐点处的并发数,
    provider/CAPI 限流允许的并发调用数
)
```

再按“峰值并发会话 / 每 runtime 准入上限 × 冗余系数”确定 runtime 副本数。**所有输入都必须来自你自己的测量。**

> **验证状态**：`examples/benchmark/src/bench.ts` 已对固定提交的 SDK 源码通过类型检查，`mock-llm.mjs` 已在本地实测；端到端运行需要 protocol 4 的 runtime（随 npm 平台包分发），编写环境只有 protocol 3 的 runtime 1.0.95，**未执行**。

---

## 12.11 生产部署检查清单

**容量与并发**

- [ ] 用 benchmark 得出每 runtime 的准入上限与内存斜率，并在网关/worker 实施准入控制。
- [ ] 设置空闲超时（owned：`sessionIdleTimeoutSeconds`；server：`--session-idle-timeout`），并定期 `deleteSession` 清理（带锁）。
- [ ] 每个 SDK 进程一个 client（或每个 runtime 端点一个），不要每请求新建。
- [ ] 工具 handler 只做异步 I/O；CPU 密集工作移出事件循环；监控事件循环延迟。

**状态与恢复**

- [ ] 明确会话状态位置：每实例卷（配亲和路由）或共享存储/sessionFs（仍需亲和与锁）。
- [ ] 同一会话串行访问（应用层锁）。
- [ ] 健康检查（`getStatus()`/`ping()`），失败时 `start()` + 带“配置重放”的 `resumeSession`。
- [ ] 明确 `continuePendingWork` 策略；无副作用工具标 `idempotent`。

**关闭与发布**

- [ ] SIGTERM：先停止接收 → 有界宽限 → `abort()` → `stop()`（预算按最坏 ~40 s 计）→ `forceStop()` 兜底。
- [ ] runtime server 停机前排空会话；滚动发布时按会话迁移。
- [ ] SDK 与 runtime 版本配对（protocol 4，SDK 只接受 4..4，[`client.ts#L151`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L151)）；自建 runtime 镜像时用 SDK 期望的版本。

**可观测与安全**

- [ ] 指标：活动会话数、轮次延迟、错误率（官方 checklist 同样建议）、RSS、事件循环延迟、限流/配额事件。
- [ ] OTel 开启但不采集内容；结构化审计权限与工具事件（`15-observability.md`）。
- [ ] 安全清单见 `13-security-sandbox.md` 11.13。

---

## 本章源码索引

| 主题 | 位置 |
|---|---|
| 协议版本 / 关闭超时常量 | [`client.ts#L151-L152`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L151-L152) |
| 构造（附着限制、empty 持久化校验） | [`client.ts#L1209-L1384`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1384) |
| `start` / `doStart` | [`client.ts#L1532-L1714`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1532-L1714) |
| `stop` / `forceStop` | [`client.ts#L1745-L2175`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L2175) |
| 连接关闭处理 | [`client.ts#L5079-L5431`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431) |
| 事件暂存上限 | [`client.ts#L227`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L227)、[`#L5489-L5505`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5489-L5505) |
| 工具 handler 执行 | [`session.ts#L1760-L1800`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1760-L1800)、[`#L1917-L1931`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L1931) |
| FFI 宿主（事件循环与线程） | [`ffiRuntimeHost.ts#L198-L329`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L198-L329) |
| 会话选项（resume、恢复、并发） | [`types.ts#L3038-L3109`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3038-L3109)、[`#L3867-L3874`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3867-L3874) |
| owned runtime 选项 | [`types.ts#L3847-L3865`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3847-L3865) |
| sessionFs | [`types.ts#L3493-L3534`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3493-L3534)、[`sessionFsProvider.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts) |
| 文档 | `docs/setup/{backend-services,multi-tenancy,scaling,in-process-runtime,github-oauth}.md`、`docs/features/session-persistence.md` |
| 配套示例 | [`examples/benchmark/`](examples/benchmark/)（`bench.ts`、`mock-llm.mjs`） |

## 待确认问题（汇入 `18-open-questions.md`）

1. **Unknown**：单个 runtime 的会话容量、每活动/空闲会话内存、每轮 CPU 成本、原生工作线程数——官方无数据，需按 12.10 测量。
2. **Unknown**：两个 runtime 通过共享存储同时 resume 同一会话时的具体行为（文档只说未定义、无内建锁）。
3. **Unknown**：每个会话的 stdio MCP 服务器是按会话启动还是跨会话共享（影响进程数与内存）。
4. **Unknown**：`sessionFs` 每轮触发的 I/O 次数与其对延迟的影响（需 benchmark 扩展）。
5. **文档/代码不一致**：`CreateSessionOptions.sessionId` 注释称“server generates one”，而 `createSessionInternal` 在客户端生成 UUID（云会话除外）。
6. **Inferred（待验证）**：`stop()` 在 spawned stdio 下的最坏耗时约 40 秒（四段 10 秒预算），Kubernetes 宽限期应据此设置。
7. **Unknown**：in-process 宿主下原生 runtime 回调的线程编组对高并发事件吞吐的影响。
8. **未执行**：`examples/benchmark` 的端到端运行（编写环境缺少 protocol 4 runtime）；需要在具备 `@microsoft/copilot-sdk@2.0.3-preview.5` 平台包的环境中实测。
