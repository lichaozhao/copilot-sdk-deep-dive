# 04 · API 参考（Part 2.4）

> 版本基线：`microsoft/copilot-sdk` @ `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`（`@microsoft/copilot-sdk` 2.0.3-preview.5，runtime 1.0.116-5，SDK protocol 4）。生成 RPC 以已发布的 `@microsoft/copilot-sdk@2.0.3-preview.5 dist/generated/rpc.js` 为准（仓库镜像缺少 `nodejs/src/generated/rpc.ts`）。
> 证据标签同 [03-core-concepts.md](03-core-concepts.md)。标注为 ` ```typescript ` 的代码块都在类型检查环境中通过了 `tsc --strict`（片段文件名标注在代码块前；标注为 ` ```ts ` 的代码块是签名摘录，不能单独编译；`client.rpc.*`/`session.rpc.*` 的参数类型由 JS 推断为 `any`，这部分类型检查较弱）。

本章不依赖任何预设清单，而是**从 [`nodejs/src/index.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts) 的导出反推**公共 API 面，再逐一给出签名、参数、返回值、异步行为、相关事件、异常（引用源码中真实的 `throw new Error` 文本）、使用限制、最小示例与源码位置。概念性解释见 [03-core-concepts.md](03-core-concepts.md)；完整的生成 RPC 方法清单见附录 [appendix-rpc-methods.md](appendix-rpc-methods.md)。

---

## 4.0 公共 API 面的来源与全貌

### 4.0.1 三个包入口

`package.json` 的 `exports` 只有三个入口（**Verified**，[package.json L12-L34](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L12-L34)）：

| 入口 | 内容 |
|---|---|
| `@microsoft/copilot-sdk` | 主入口，见下文（[index.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts)） |
| `@microsoft/copilot-sdk/extension` | 扩展专用：`joinSession()`、`JoinSessionOptions`、`JoinedSession`，并再导出 `Canvas`/`CanvasError`/`createCanvas`、`defineWorkflow`/`WorkflowResumeError`/`isWorkflowRunTerminal` 及工作流类型（[extension.ts L18-L136](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L18-L136)） |
| `@microsoft/copilot-sdk/extension-manifest.schema.json` | 扩展清单 `extension.json` 的 JSON Schema（构建产物） |

### 4.0.2 主入口的值导出（32 个）

`index.ts` 共有 **32 个值导出**（运行时存在的类/函数/常量）、**528 个显式类型导出**，外加 `export type * from "./generated/session-events.js"`（全部事件类型）。按种类整理如下（**Verified**，[index.ts L11-L290](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L11-L290)）：

| 种类 | 导出 | 来源文件 | 本章位置 |
|---|---|---|---|
| 核心类 | `CopilotClient`、`CopilotSession` | client.ts、session.ts | 4.1.1、4.1.2 |
| 工具 | `defineTool`、`ToolSet`、`BuiltInTools`、`convertMcpCallToolResult` | types.ts、toolSet.ts | 4.1.3、4.2 |
| 权限 | `approveAll`、`createAttributedPermissionResult`、`createAttributedResult`、`DisableBypassPermissionsModes` | types.ts | 4.2 |
| 连接 | `RuntimeConnection` | types.ts | 4.2 |
| 系统提示 | `SYSTEM_MESSAGE_SECTIONS` | types.ts | 4.2 |
| Canvas | `Canvas`、`CanvasError`、`createCanvas` | canvas.ts | 4.1.5 |
| 工作流 | `defineWorkflow`、`WorkflowResumeError`、`isWorkflowRunTerminal`、`WORKFLOW_AGENT_OPTION_KEYS` | workflow.ts | 4.2 |
| AHP | `AhpHost` | host.ts | 4.1.4 |
| 决策 | `CopilotDecisions`、`decisionErrorData`、`decisionErrorKind` | decisions.ts | 4.1.7 |
| 模型请求代理 | `CopilotRequestHandler`、`CopilotWebSocketHandler`、`CopilotWebSocketForwarder`、`CopilotWebSocketCloseStatus` | copilotRequestHandler.ts（经 types.ts 再导出） | 4.1.6 |
| SessionFs | `createSessionFsAdapter`、`SessionFsWriteFailure`、`SessionFsSqliteTransactionFailure` | sessionFsProvider.ts（经 types.ts） | 4.1.8、4.2 |
| 杂项 | `toSavedProviderConfiguration`、`parseTrajectoryJson` | providerConfiguration.ts、taskAnalyticsJson.ts | 4.2 |

**源码事实（Verified）**：

- 类型导出中 277 个来自 `types.ts`、201 个直接来自生成的 `rpc.js`（例如 `Model`、`SandboxConfig`、`AutopilotOptions`、`Fetch*`、`LocalModel*`、`Decision*`），30 个来自 `workflow.ts`。`index.ts` 注释说明：显式命名导出会遮蔽 `export type *` 带来的同名类型，因此 `SessionEvent`、`PermissionRequest`、`PermissionRequestedData/Event`、`AssistantMessageEvent`、`JsonValue` 用的是手写版本（[index.ts L291-L305](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L291-L305)）。
- 不在公共面上的东西：`normalizeSessionOptions`/`normalizeClientOptions`（v1 兼容层）、`defaultJoinSessionPermissionHandler`、`PermissionHandlerInvocation` 类型、`CopilotClientOptions._internalConnection`、`resumeSessionForExtension`（`@internal`）。
- `CopilotSession` 上还有一批 TypeScript 层面 public、但标注 `@internal` 的方法（`registerTools`、`registerPermissionHandler`、`registerHooks`、`setCapabilities`、`_dispatchEvent`、`clientSessionApis` 等），它们由 `CopilotClient` 在 create/resume 时调用，**应用不应直接使用**（[session.ts L2243-L2914](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2243-L2914)）。

---

## 4.1 类

### 4.1.1 `CopilotClient`

#### 构造函数

```ts
new CopilotClient(options: CopilotClientOptions)
```

| 项 | 说明 |
|---|---|
| 参数 | `CopilotClientOptions`（详见 4.3.1）；`mode` 必填 |
| 同步行为 | 只做校验与状态准备，**不**启动 runtime、不建立连接（[client.ts L1209-L1384](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1384)） |
| 异常（构造时同步抛出，**Verified**） | `mode is required and must be 'coding-agent' or 'empty'`（L1212）；`Cannot configure runtime startup options for an attached runtime: <names>`（L1238）；`Configure env and workingDirectory on RuntimeConnection.forSpawnedStdio/forSpawnedTcp, not on CopilotClientOptions. ...`（L1244）；`env is not supported with RuntimeConnection.forInProcess(): ...`（L1250）；`workingDirectory is not supported with RuntimeConnection.forInProcess(): ...`（L1260）；`connectionToken must be a non-empty string`（L1267）；`sessionFs.initialCwd is required` / `sessionFs.sessionStatePath is required` / `sessionFs.conventions must be either 'windows' or 'posix'`（L1388-L1400）；`builtinPluginDirectories must contain only absolute paths: <path>`（L1280）；`host must be a hostname or IP address without a scheme, port, or path`（L1295）；`port must be an integer from 1 through 65535`（L1299）；`CopilotClient was created with mode: 'empty' but neither 'baseDirectory' nor 'sessionFs' was set. ...`（L1378）；`Invalid COPILOT_SDK_DEFAULT_CONNECTION value '<v>'. ...`（来自 `forDefault`，[types.ts L425-L427](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L425-L427)）；兼容层抛出的 `TypeError: Unsupported runtime connection kind; use the current RuntimeConnection factories`（[optionsCompatibility.ts L172-L179](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L172-L179)） |
| 使用限制 | 进程级 `env`/`workingDirectory` 只能放在 spawned 连接上；附着 TCP 时不能设置任何 runtime 启动期选项 |

最小示例（`examples/api-ref/01-client-init.ts`）：

```typescript
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

const inProc = new CopilotClient({ mode: "coding-agent" }); // 默认 in-process
const spawned = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio({
        baseDirectory: "/var/lib/my-agent/copilot-home",
        sessionIdleTimeoutSeconds: 600,
        env: { ...process.env, NO_COLOR: "1" },
    }),
    observability: { logLevel: "info" },
    github: { token: process.env.COPILOT_GITHUB_TOKEN },
    clientInfo: { applicationName: "acme-portal", applicationVersion: "1.2.3" },
});
```

#### 方法与属性总览

| 成员 | 签名 | 返回 | 自动 start | 线上 RPC | 源码 |
|---|---|---|---|---|---|
| `rpc`（getter） | `get rpc(): ReturnType<typeof createServerRpc>` | 服务端级生成 RPC | **否**（未连接抛错） | — | [L1130-L1138](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1130-L1138) |
| `decisions`（getter，实验性） | `get decisions(): CopilotDecisions` | 懒创建的 `CopilotDecisions` | 否（调用时经 `rpc`） | `decisions.ask`、`models.list` | [L1146-L1149](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1146-L1149) |
| `start` | `start(): Promise<void>` | — | — | `connect`（回退 `ping`）等 | [L1551-L1618](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L1618) |
| `stop` | `stop(): Promise<Error[]>` | 清理错误数组 | — | `session.detach`×N、`runtime.shutdown` | [L1745-L1759](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L1759) |
| `forceStop` | `forceStop(): Promise<void>` | — | — | 无（直接断开/SIGKILL） | [L2071-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2071-L2085) |
| `[Symbol.asyncDispose]` | `(): Promise<void>` | 调用 `stop()` | — | — | [L2039-L2041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2039-L2041) |
| `createSession` | `createSession(config: CreateSessionOptions): Promise<CopilotSession>` | 新会话 | 是 | `session.create` (+ `session.options.update`) | [L2436-L2464](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2464) |
| `resumeSession` | `resumeSession(sessionId: string, config: ResumeSessionOptions): Promise<CopilotSession>` | **新的**会话句柄 | 是 | `session.resume` | [L3021-L3023](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3021-L3023) |
| `listSessions` | `listSessions(filter?: SessionListFilter): Promise<SessionMetadata[]>` | 元数据数组 | 是 | `session.list` | [L4300-L4327](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4300-L4327) |
| `getSessionMetadata` | `getSessionMetadata(sessionId: string): Promise<SessionMetadata \| undefined>` | 单个元数据 | 是 | `session.getMetadata` | [L4348-L4369](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4348-L4369) |
| `getLastSessionId` | `getLastSessionId(): Promise<string \| undefined>` | 最近更新的会话 ID | 是 | `session.getLastId` | [L4201-L4205](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4201-L4205) |
| `deleteSession` | `deleteSession(sessionId: string): Promise<void>` | — | 是 | `session.delete` | [L4225-L4246](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4225-L4246) |
| `ping` | `ping(message?: string): Promise<{ message; timestamp; protocolVersion? }>` | 探活结果 | 是 | `ping` | [L3918-L3922](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3918-L3922) |
| `getStatus` | `getStatus(): Promise<GetStatusResponse>` | `{ version, protocolVersion, hostDiagnostics? }` | 是 | `status.get` | [L3927-L3931](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3927-L3931) |
| `getAuthStatus` | `getAuthStatus(): Promise<GetAuthStatusResponse>` | `{ isAuthenticated, authType?, host?, login?, statusMessage? }` | 是 | `auth.getStatus` | [L3936-L3940](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3936-L3940) |
| `listModels` | `listModels(): Promise<Model[]>` | 模型列表（副本） | 是（设置 `onListModels` 时不启动） | `models.list` | [L3999-L4089](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3999-L4089) |
| `getForegroundSessionId` | `getForegroundSessionId(): Promise<string \| undefined>` | TUI 前台会话 | 是 | `session.getForeground` | [L4419-L4423](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4419-L4423) |
| `setForegroundSessionId` | `setForegroundSessionId(sessionId: string): Promise<void>` | — | 是 | `session.setForeground` | [L4442-L4450](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4442-L4450) |
| `onLifecycle` | `onLifecycle(type, handler)` / `onLifecycle(handler)` | 取消订阅函数 | 否（同步） | 通知 `session.lifecycle` | [L4473-L4529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4473-L4529) |
| `startAhpHost`（实验性） | `startAhpHost(options: AhpHostOptions): Promise<AhpHost>` | `AhpHost` | 是 | `host.start` | [L3613-L3703](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3613-L3703) |

所有"自动 start"的便捷方法共用 `getStartedConnection()`：加入正在进行的启动、启动失败直接抛出（同一调用内不重试）、正在 stop/forceStop 时抛 `Client disconnected during session initialization`、连接已关闭时抛 `Client not connected`（**Verified**，[L3946-L3983](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3946-L3983)）。

#### `start()`

| 项 | 说明 |
|---|---|
| 签名 | `async start(): Promise<void>` |
| 异步行为 | 并发调用共享同一个启动 Promise；步骤见 [03-core-concepts.md](03-core-concepts.md) §3.1：清理遗留进程 → 启动 FFI/子进程（附着模式跳过）→ 连接 → `verifyProtocolVersion` → 注册 network / extensionLaunchProvider / 内置插件目录 / sessionFs / llmInference → `connected`（[L1620-L1714](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1620-L1714)） |
| 异常 | `Client disconnected during session initialization`（stop/forceStop 期间，L1553 等）；`CLI server connection closed during startup`（L1697）；`SDK protocol version mismatch: SDK supports versions 4-4, but server reports version <n>. ...` 或 `... server does not report a protocol version`（L4164、L4171）；`This runtime does not support host-owned Entra token providers.`（L4141）；`This runtime does not support Entra client configuration.`（旧 runtime 无 `connect`，L4154）；子进程/FFI 启动错误。启动失败后 SDK 自动 `forceStop` 清理并把状态置为 `error`（L1701-L1713） |
| 使用限制 | 一般无需显式调用；需要提前暴露启动错误或在调用 `client.rpc.*` 前必须调用 |

#### `stop()` / `forceStop()` / `await using`

| 项 | `stop()` | `forceStop()` |
|---|---|---|
| 签名 | `async stop(): Promise<Error[]>` | `async forceStop(): Promise<void>` |
| 行为 | 每个活跃会话最多 3 次 `session.detach`（指数退避），所有会话共享 10 秒截止；owned runtime 发 `runtime.shutdown`；关闭连接；stdio 子进程关闭 stdin 后最多等待 10 秒再终止；会话磁盘数据保留（[L1716-L2021](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1716-L2021)） | 不做优雅清理：立刻把会话标记为断开、强制关闭连接、对子进程发 SIGKILL 并等待退出（[L2043-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2043-L2085)） |
| 返回/异常 | 不抛错，把清理错误收集成数组返回 | 子进程无法终止时抛 `Timed out waiting for CLI process to exit after SIGKILL: 10000ms`（[L2164-L2166](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2164-L2166)） |
| 副作用 | 待决的 `start()` 会被拒绝；之后可以再次 `start()` | 待决的 `sendAndWait` 立即拒绝（不等超时）（**Documented**，[README.md L412-L419](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L412-L419)） |

`CopilotClient` 实现了 `Symbol.asyncDispose`，`await using client = new CopilotClient(...)` 在作用域结束时调用 `stop()`（[L2039-L2041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2039-L2041)）。

最小示例（`examples/api-ref/09-lifecycle.ts` 节选）：

```typescript
const stopWithTimeout = async (c: CopilotClient, ms: number) => {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
    try {
        return await Promise.race([c.stop(), timeout]);
    } catch {
        await c.forceStop();
        return [];
    }
};
```

#### `createSession(config)`

| 项 | 说明 |
|---|---|
| 签名 | `async createSession(config: CreateSessionOptions): Promise<CopilotSession>`（注：源码中这段 JSDoc 被放在了 `resolveToolFilterOptions` 之前，IDE 悬浮提示可能看不到，[L2177-L2212](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2177-L2212)） |
| 参数 | `CreateSessionOptions`（4.3.2）；空对象 `{}` 在 coding-agent 模式下也合法（README 的错误处理示例即如此） |
| 返回值 | 已注册、可用的 `CopilotSession`；`workspacePath`、`capabilities`、`permissionModeResult` 已填充 |
| 异步行为 | 规范化选项 → 校验 → 自动 start → 获取会话 ID 的初始化锁（同 ID 的 create/resume/delete 串行化）→ 本地注册会话与全部处理器 → `session.create` → 配置 hostPolicyPreCheck / autoModeRecovery / MCP OAuth 兴趣 → 按模式 `session.options.update` 补丁（[L2436-L2987](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2987)） |
| 相关事件 | `session.start`（用 `events.onEvent` 才能保证收到）、`capabilities.changed`；生命周期 `session.created` |
| 异常（**Verified**） | `autoModeRecovery requires onAutoModeSwitchRequest`（L2442）；`github.token and github.tokenProvider are mutually exclusive`（L2320）；`inference.provider is no longer supported; use inference.providers and inference.models`（L2324）；`TypeError: provider is no longer supported; ...`（根上的 `provider`，[optionsCompatibility.ts L107-L111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L107-L111)）；`TypeError: Option group '<g>' must be an object` / `Unsupported hooks option; use hooks.handlers for hook callbacks`（[optionsCompatibility.ts L137-L152](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L137-L152)）；`Skill providers are not supported for cloud sessions.`（L2446）；`Memory stores are not supported for cloud sessions.`（L2450）；`memory.storeMemory requires memory.enabled to be true.`（L640）；`CopilotClient is in mode: 'empty' but the session config did not specify 'availableTools'. ...`（L2231-L2236）；`Invalid tools.availableTools entry '*': there is no bare wildcard. ...`（L737）；`createSessionFsProvider is required in session config when sessionFs is enabled in client options.`（L1408）及 sessionFs 能力不匹配错误（L1414-L1428）；`session.create response did not include a sessionId`（L2891）；`session.create returned sessionId <x> but the caller requested <y>`（L2895）；`The runtime does not support autoModeRecovery`（L3554）；`Cannot re-enter session initialization for <id> from its callback`（L2508-L2512）；云会话清理失败时的 `AggregateError`（L2957-L2960）；以及 runtime 返回的 JSON-RPC 错误（`ResponseError`） |
| 使用限制 | 回调（handler）不会被序列化；`tools.definitions` 名称须匹配 `/^[a-zA-Z0-9_-]+$/`；`name` 只能用于本地会话 |

最小示例（`examples/api-ref/02-session-create.ts`）：

```typescript
import { CopilotClient, approveAll, defineTool, ToolSet } from "@microsoft/copilot-sdk";
import { z } from "zod";

const client = new CopilotClient({ mode: "coding-agent" });
const getWeather = defineTool("get_weather", {
    description: "Get the current weather for a city",
    parameters: z.object({ city: z.string() }),
    handler: async ({ city }) => ({ city, temperatureC: 21 }),
});
const session = await client.createSession({
    sessionId: "user-42-task-7",
    name: "Weather helper",
    model: "gpt-5",
    workingDirectory: process.cwd(),
    inference: { reasoningEffort: "medium" },
    tools: {
        definitions: [getWeather],
        availableTools: new ToolSet().addBuiltIn(["view", "grep", "glob"]).addCustom("*"),
    },
    permissions: { onRequest: approveAll },
    events: {
        streaming: true,
        onEvent: (event) => {
            if (event.type === "session.error") console.error(event.data.message);
        },
    },
    systemMessage: { mode: "append", content: "Answer in one short paragraph." },
});
```

#### `resumeSession(sessionId, config)`

| 项 | 说明 |
|---|---|
| 签名 | `async resumeSession(sessionId: string, config: ResumeSessionOptions): Promise<CopilotSession>`（`config` 必填，可传 `{}`） |
| 返回值 | **新的** `CopilotSession` 对象（旧句柄上的回调不会被继承）；额外填充 `transcriptRecovery`、`openCanvases`（[L3457-L3484](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3457-L3484)） |
| 异步行为 | 与 create 类似，但先构造并路由新会话对象再发 `session.resume`，并把暂存事件交付给它；若 runtime 返回了不同的规范化 ID（前缀解析等），SDK 改用返回的 ID；`autoModeRecovery` 开启且 ID 为缩写 UUID 前缀时先调用 `sessions.findByPrefix`（[L3079-L3544](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3079-L3544)） |
| 相关事件 | `session.resume`（`suppressResumeEvent: true` 时不发）；`capabilities.changed`；`session.canvas.opened` 等 |
| 异常 | create 的大部分校验同样适用；另有 `No unique session matches prefix <p>`（L3100）、`Runtime returned an unrelated session ID for prefix <p>`（L3103）；会话不存在等由 runtime 以 JSON-RPC 错误返回 |
| 使用限制 | 所有不持久化的配置（BYOK provider 凭据与 `bearerTokenProvider`、`skills.provider`、`policy.managedSettings`、`filesystem.additionalDirectories`、`tools.imageGeneration`、`execution.autopilot`……）都要重新传入；未传 `permissions.onRequest` 时仍会向 runtime 声明 `permissions.request: true`（见 4.6 注意） |

最小示例（`examples/api-ref/03-session-resume.ts` 节选）：

```typescript
const lastId = (await client.getLastSessionId()) ?? sessions[0]?.sessionId;
if (lastId) {
    const resumed = await client.resumeSession(lastId, {
        permissions: { onRequest: approveAll },
        continuePendingWork: false,
        allowTranscriptRecovery: true,
    });
    if (resumed.transcriptRecovery) {
        console.warn("transcript repaired:", resumed.transcriptRecovery.invalidLineNumbers);
    }
    await resumed.disconnect();
}
```

#### `listSessions` / `getSessionMetadata` / `getLastSessionId` / `deleteSession`

| 方法 | 关键行为 | 异常 |
|---|---|---|
| `listSessions(filter?)` | 过滤字段 `workingDirectory` 在线上被改名为 `cwd`；返回的 `startTime`/`modifiedTime` 被转换成 `Date`（[L4300-L4327](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4300-L4327)，[L4371-L4399](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4371-L4399)） | 便捷方法通用错误 |
| `getSessionMetadata(id)` | O(1) 查询，不存在返回 `undefined` | 同上 |
| `getLastSessionId()` | 返回最近**更新**的会话 ID | 同上 |
| `deleteSession(id)` | 不可逆删除磁盘数据；与同 ID 的 create/resume 串行；成功后断开同 ID 的本地会话对象并丢弃其暂存事件 | `Failed to delete session <id>: <error \| Unknown error>`（[L4261](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4261)）；删除不存在的会话是错误（**Documented**，[v2-breaking-changes.md L589](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L589)） |

`SessionMetadata = { sessionId, startTime: Date, modifiedTime: Date, summary?, isRemote, context?: { workingDirectory, gitRoot?, repository?, branch? }, clientName?, lastClientName? }`（[types.ts L3553-L3573](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3553-L3573)）。

#### `listModels()`

| 项 | 说明 |
|---|---|
| 返回值 | `Model[]`（生成类型）的**副本**；缺失的 `capabilities.supports`/`limits` 会被补成 `{}` / `{ max_context_window_tokens: 0 }`（[L4049-L4075](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4049-L4075)） |
| 异步行为 | 首次成功后缓存，并发未命中会排队而不是重复请求；连接断开时缓存失效；设置了 `models.onListModels` 时直接调用该回调、不启动 runtime |
| 异常 | `Client disconnected while listing models`（L4010、L4036）及便捷方法通用错误 |

#### `ping` / `getStatus` / `getAuthStatus`

三者都是自动 start 的薄封装，分别对应 `ping`、`status.get`、`auth.getStatus`；`ping` 不在启动流程里使用（握手走 `connect`），返回 `{ message, timestamp, protocolVersion? }`（**Verified**，[L3918-L3940](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3918-L3940)）。

#### `getForegroundSessionId` / `setForegroundSessionId`

只在附着到以 TUI+server 模式（`--ui-server`）运行的 runtime 时有意义；`setForegroundSessionId` 在响应 `success: false` 时抛 `<error>` 或 `Failed to set foreground session`（**Verified**，[L4405-L4450](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4405-L4450)）。

#### `onLifecycle`

```ts
onLifecycle<K extends SessionLifecycleEventType>(eventType: K, handler: TypedSessionLifecycleHandler<K>): () => void;
onLifecycle(handler: SessionLifecycleHandler): () => void;
```

事件类型：`session.created`、`session.deleted`（无 metadata）、`session.updated`、`session.foreground`、`session.background`；metadata 为 `{ startTime: Date, modifiedTime: Date, summary? }`（[types.ts L3619-L3698](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3619-L3698)）。同步注册，不会启动客户端。

#### `startAhpHost(options)`（实验性）

| 项 | 说明 |
|---|---|
| 签名 | `async startAhpHost(options: AhpHostOptions): Promise<AhpHost>` |
| 参数 | 见 4.1.4 |
| 异常 | `An explicit authentication mode is required`（L3616）；`Custom authentication requires a nonempty requireIdentity and authenticate callback`（L3624-L3626）；`githubEnvironment requires github authentication`（L3629）；`At least one of localServer or githubEnvironment is required`（L3632）；以及 `host.start` 的 RPC 错误 |
| 使用限制 | 监听器归属本客户端连接；`token` 为机密 |

#### `rpc` 与 `decisions`

- `client.rpc`：`createServerRpc(connection)` 的结果，懒创建、按连接缓存；未连接时抛 `Client is not connected. Call start() first.`（**Verified**，[L1130-L1138](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1130-L1138)）。概览见 4.4。
- `client.decisions`：懒创建的 `CopilotDecisions`，需要 runtime 的 `DECISIONS_API` 特性（见 4.1.7）。

---


### 4.1.2 `CopilotSession`

构造函数为 `@internal`（[session.ts L833-L851](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L833-L851)），只能由 `createSession`/`resumeSession`/`joinSession` 返回。

#### 属性

| 属性 | 类型 | 说明 | 源码 |
|---|---|---|---|
| `sessionId` | `string` | 会话 ID（resume 时可能被 runtime 规范化后的 ID 替换） | [L859-L861](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L859-L861) |
| `rpc` | `ReturnType<typeof createSessionRpc>` | 会话级生成 RPC，自动注入 `sessionId`；懒创建 | [L873-L878](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L873-L878) |
| `workspacePath` | `string \| undefined` | infinite sessions 开启时的工作区目录 | [L947-L954](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L947-L954) |
| `capabilities` | `SessionCapabilities` | `{ ui?: { elicitation?, mcpApps?, canvases?, autoModeRecovery? } }`，随 `capabilities.changed` 更新 | [L984-L986](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L984-L986)、[types.ts L1105-L1125](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1105-L1125) |
| `ui` | `SessionUiApi` | `elicitation/confirm/select/input` | [L1000-L1007](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1000-L1007) |
| `workflow`（实验性） | `SessionWorkflowApi` | 工作流运行/观察 | [L669-L740](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L669-L740) |
| `openCanvases` | `OpenCanvasInstance[]` | 已打开 canvas 的防御性副本 | [L2757-L2759](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2757-L2759) |
| `permissionModeResult` | `PermissionsSetModeResult \| undefined` | 请求的 `permissions.mode` 是否生效及权威模式 | [L971-L973](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L971-L973) |
| `transcriptRecovery` | `TranscriptRecovery \| undefined` | resume 时 runtime 修复损坏 transcript 的计划（备份路径、删除的行号） | [L957-L959](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L957-L959)、[types.ts L3101-L3108](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3101-L3108) |

#### 方法总览

| 方法 | 签名 | 返回 | 线上 RPC | 源码 |
|---|---|---|---|---|
| `send` | `send(prompt: string)` / `send(options: MessageOptions)` | `Promise<string>`（用户消息 ID） | `session.send` | [L1028-L1047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1047) |
| `sendAndWait` | 见下 | `AssistantMessageEvent \| undefined` 或 `TResult` | `session.sendAndWait`（回退事件等待） | [L1105-L1537](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1105-L1537) |
| `on` | `on(type, handler)` / `on(handler)` | 取消订阅函数 | — | [L1658-L1715](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1658-L1715) |
| `abort` | `abort(): Promise<void>` | — | `session.abort` | [L3397-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3397-L3401) |
| `getEvents` | `getEvents(): Promise<SessionEvent[]>` | 完整事件历史 | `session.getMessages` | [L3303-L3309](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3303-L3309) |
| `getRawEvents` | `getRawEvents(): Promise<TrajectoryJsonValue[]>` | bigint 保真的历史 | `session.getMessages`（原始解码） | [L3317-L3323](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3317-L3323) |
| `setModel` | `setModel(model, options?)` | — | `session.model.switchTo` | [L3420-L3459](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3420-L3459) |
| `setAutoTier`（实验性） | `setAutoTier(autoTier: AutoTier \| null)` | `ModelSwitchAutoTierResult` | `session.model.switchAutoTier` | [L3496-L3498](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3496-L3498) |
| `setFusionTier`（实验性） | `setFusionTier(fusionTier: FusionTier)` | `ModelSwitchAutoTierResult` | `session.model.switchFusionTier` | [L3524-L3526](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3524-L3526) |
| `setTools`（实验性） | `setTools(tools: Tool[])` | — | `session.tools.set` | [L3571-L3586](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3571-L3586) |
| `log` | `log(message, { level?, ephemeral? }?)` | — | `session.log` | [L3604-L3609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3604-L3609) |
| `setSessionCreationHandler` | `setSessionCreationHandler(handler?: SessionCreationHandler)` | `SessionManagementPolicy` | `session.management.configure` | [L2902-L2914](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2902-L2914) |
| `disconnect` | `disconnect(): Promise<void>` | — | `session.detach` | [L3346-L3370](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3370) |
| `[Symbol.asyncDispose]` | `(): Promise<void>` | 调用 `disconnect()` | — | [L3373-L3375](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3373-L3375) |

注意：历史读取只有 `getEvents()` 与其 bigint 保真版本 `getRawEvents()` 两个变体；Node v2 源码中没有 `destroy()` 方法，释放会话一律用 `disconnect()`（v2 迁移文档中 `destroy()` 的移除条目针对 Rust SDK，[v2-breaking-changes.md L663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L663)）。

#### `send(options)`

| 项 | 说明 |
|---|---|
| 签名 | `async send(prompt: string): Promise<string>`；`async send(options: MessageOptions): Promise<string>` |
| 参数 | `MessageOptions`（4.3.4）；字符串等价于 `{ prompt }` |
| 返回值 | runtime 接纳后的**用户消息 ID**；本次运行产生的根 `assistant.message` 以 `originatingMessageId` 指回它（[L1009-L1027](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1009-L1027)） |
| 异步行为 | 只等"接纳"，不等回答；`responseSchema` 会被转成 `responseFormat: { type: "json_schema", jsonSchema: { name: "response", strict: true, schema } }`；如设置了 `observability.onGetTraceContext` 会附带 `traceparent/tracestate`（[L1049-L1073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1049-L1073)） |
| 相关事件 | `user.message` → `assistant.turn_start` → … → `assistant.message` → `session.idle` |
| 异常 | 连接错误与 runtime 的 JSON-RPC 错误；SDK 本地不检查 disconnected |
| 使用限制 | 订阅要在 `send` 之前注册——事件可能早于 `send` 的返回值到达（**Documented**，[README.md L773-L777](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L773-L777)） |

#### `sendAndWait(...)`

```ts
sendAndWait(prompt: string, timeout?: number): Promise<AssistantMessageEvent | undefined>;
sendAndWait<TResult>(options: MessageOptions | string, responseSchema: ResponseSchema<TResult>, timeout?: number): Promise<TResult>;
sendAndWait(options: MessageOptions, timeout?: number): Promise<AssistantMessageEvent | undefined>;
```

| 项 | 说明 |
|---|---|
| 返回值 | 本次请求最终的根 agent `assistant.message`（可能为 `undefined`）；类型化重载返回 `schema.parse(JSON.parse(content))` |
| 异步行为 | 默认超时 60 000 ms；超时**只停止等待**，不会中止 runtime 工作（需要时自行 `abort()`）。优先走请求相关的 `session.sendAndWait` RPC；收到 MethodNotFound 后记住并回退到事件等待（[L1331-L1421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1331-L1421)） |
| 相关事件 | 完成判定：非 autopilot 的 `session.idle`、匹配 requestId 的 `session.autopilot_stopped`、相关的 `session.error`；`assistant.idle`/`session.task_complete` 单独不会完成等待（**Documented**，[README.md L646-L656](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L646-L656)） |
| 异常（**Verified**，[L1105-L1537](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1105-L1537)） | `TypeError: The second argument must be a timeout or a schema with toJSONSchema() and parse(). ...`；`Do not specify responseSchema in options when requesting a typed response.`；`Structured output cannot be requested on an immediate steering message.`；`The runtime returned a non-assistant response.`；`The requested run was aborted before completion.`；`The requested run was aborted before a structured result was completed.`；`The requested run completed without a structured assistant response.`；`Autopilot request failed`；`Timeout after <n>ms waiting for response completion` / `... waiting for session.idle` / `... waiting for the structured response`；`Session is disconnected`；`Session disconnected while waiting for a response`；`The runtime did not return a message ID for the structured send.`；`session.error` 事件被转成 `Error`（`message` 为事件消息，`data` 含原始字段与 `completionEventId`）；Zod `parse` 失败时抛 Zod 错误 |
| 使用限制 | 子 agent 事件不会完成等待；结构化输出要求模型/端点原生支持，严格模式下对象根、属性全部 required（**Documented**，[README.md L742-L745](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L742-L745)） |

最小示例（`examples/api-ref/04-send-stream.ts` 节选）：

```typescript
import { CopilotClient, approveAll, type AssistantMessageEvent } from "@microsoft/copilot-sdk";
import { z } from "zod";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({ permissions: { onRequest: approveAll }, events: { streaming: true } });

const offDelta = session.on("assistant.message_delta", (e) => {
    if (!e.agentId) process.stdout.write(e.data.deltaContent);
});
const messageId = await session.send({ prompt: "Summarize README.md", attachments: [{ type: "file", path: "./README.md" }] });
const reply: AssistantMessageEvent | undefined = await session.sendAndWait({ prompt: "What is 2+2?" }, 120_000);
const Answer = z.object({ answer: z.number() });
const typed = await session.sendAndWait("What is 19 + 23? Reply as JSON.", Answer);
console.log(messageId, reply?.data.content, typed.answer + 1);
offDelta();
```

#### `on(...)`

| 项 | 说明 |
|---|---|
| 签名 | `on<K extends SessionEventType>(eventType: K, handler: TypedSessionEventHandler<K>): () => void`；`on(handler: SessionEventHandler): () => void` |
| 行为 | 同步注册；同一事件先交给类型化处理器，再交给通配处理器；处理器异常被吞掉 |
| 异常 | 已断开时抛 `Session is disconnected`（[L1689-L1691](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1689-L1691)） |
| 使用限制 | 想在 create/resume 期间就接收事件，改用 `events.onEvent` |

#### `abort()`

发送 `session.abort` 中止当前处理的消息，会话可继续使用（[L3377-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3377-L3401)）。中止空闲会话也会成功；新版 runtime 把失败的 abort 报告为 JSON-RPC 错误（**Documented**，[v2-breaking-changes.md L587-L589](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L587-L589)）。相关事件：`abort`、`session.idle`（`aborted: true`）。

#### `disconnect()` 与 `deleteSession()` 的区别

| | `session.disconnect()` | `client.deleteSession(id)` |
|---|---|---|
| 线上 RPC | `session.detach`（失败时再试一次） | `session.delete` |
| 磁盘数据 | **保留**，可 `resumeSession` | **永久删除**（历史、计划、产物） |
| 本地对象 | 清空所有处理器，标记断开，之后不可用 | 若同 ID 会话对象存在则同样断开 |
| 异常 | `Failed to disconnect session <id>: <error \| Unknown error>`（[L3358-L3361](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3358-L3361)） | `Failed to delete session <id>: ...` |
| 幂等 | 重复调用直接返回 | 删除不存在的会话报错 |

#### `setModel(model, options?)` / `setAutoTier` / `setFusionTier`

- `setModel` 选项：`reasoningEffort`、`reasoningSummary`、`contextTier`、`modelCapabilities`、`autoTier`（仅 `model === "auto"`，可为 `null`）、`fusionTier`（与 `autoTier` 互斥）；下一条消息生效，历史保留（[L3403-L3459](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3403-L3459)）。
- `setAutoTier(tier \| null)` 返回的 `status: "pending"` 只表示请求被接受，不表示已生效；结果看 `session.model_change` 或 `session.auto_tier_switch_failed`（[L3461-L3498](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3461-L3498)）。`AutoTier` 取值：`efficiency`、`balance`、`intelligence`、`fast`……（[generated/session-events.ts L175-L183](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L175-L183)）。

#### `setTools(tools)`（实验性）

替换"本客户端提供的"全部工具（空数组=移除全部）；调用在同一会话上串行化；runtime 拒绝时旧工具与 handler 保持不变；断开时抛 `Session is disconnected`（[L3528-L3586](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3528-L3586)）。

#### `log(message, options?)`

写入会话时间线（`session.info/warning/error` 类事件），`ephemeral: true` 时不持久化（[L3588-L3609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3588-L3609)）。

#### `setSessionCreationHandler(handler?)`

注册"会话管理"工具组创建子会话时的宿主回调（不负责启用工具组，需另行 `session.rpc.management.configure({ enabled: true })`）；回调异常对 runtime 统一报告为 `Session creation callback failed`（**Verified**，[L2898-L2914](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2898-L2914)、[L2986-L3011](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2986-L3011)；[types.ts L96-L103](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L96-L103)）。

#### `session.ui`

| 方法 | 底层 | 返回 |
|---|---|---|
| `elicitation(params)` | `session.ui.elicitation({ message, requestedSchema })` | `ElicitationResult` |
| `confirm(message)` | 布尔字段 `confirmed` 的表单 | `accept && confirmed === true` |
| `select(message, options)` | 枚举字段 `selection` | 选中值或 `null` |
| `input(message, opts?)` | 字符串字段 `value` | 文本或 `null` |

所有方法在 `capabilities.ui?.elicitation` 不为真时抛 `Elicitation is not supported by the host. Check session.capabilities.ui?.elicitation before calling UI methods.`（[L2771-L2845](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2771-L2845)）。

#### `session.workflow`（实验性）

`start(nameOrHandle, opts?)`（被接纳即返回）、`run(nameOrHandle, opts?)`（等待当前 attempt 终态）、`resume(runId, opts?)`（失败码包装成 `WorkflowResumeError`）、`getRun`、`waitForRun(runId, { signal? })`、`listRuns()` / `listRuns(opts)`（无参返回数组，有参返回分页）、`getRunDetail`、`getRunProgress`、`pause`、`cancel`（[L669-L831](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L669-L831)；类型 [workflow.ts L428-L513](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L428-L513)）。

---

### 4.1.3 `ToolSet` 与 `BuiltInTools`

```ts
class ToolSet {
    addBuiltIn(name: string): ToolSet;
    addBuiltIn(names: readonly string[]): ToolSet;
    addCustom(name: string): ToolSet;
    addMcp(toolName: string): ToolSet;
    toArray(): string[];
}
const BuiltInTools: { readonly Isolated: readonly string[] };
```

| 项 | 说明 |
|---|---|
| 行为 | 生成 `builtin:<n>`、`custom:<n>`、`mcp:<server>-<tool>` 字符串；`"*"` 表示该来源全部（[toolSet.ts L55-L111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L55-L111)） |
| 异常 | 名称不匹配 `/^[a-zA-Z0-9_-]+$/` 且不是 `*` 时抛 `Invalid <kind> tool name '<name>': tool names must match /^[a-zA-Z0-9_-]+$/ or be the wildcard '*'.`（[L20-L30](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L20-L30)） |
| `BuiltInTools.Isolated` | `ask_user`、`task_complete`、`exit_plan_mode`、`task`、`read_agent`、`write_agent`、`list_agents`、`send_inbox`、`context_board`、`skill`——承诺只在单会话边界内工作（[L117-L141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L117-L141)） |

### 4.1.4 `AhpHost`（实验性）

| 成员 | 说明 |
|---|---|
| `hostId: string` | SDK 生成的 UUID |
| `url?: string` | 本地 WebSocket URL（仅 GitHub 环境时为空） |
| `environmentId?: string` | Mission Control 环境 ID |
| `token?: string` | 连接令牌，**机密** |
| `pid?: number` | 仅旧 runtime 的独立 host 进程；in-process 监听器为空 |
| `dispose()` | 请求 runtime 停止监听并等待清理（每次调用都会转发） |
| `setAllowCreatingNewSessions(allowed)` | 修改后续远程创建准入 |
| `publishSession(id)` / `unpublishSession(id)` | 发布/撤回应用会话到持久目录 |
| `listSessions()` | 返回 `HostListSessionsResult`（含 `sessions` 数组，不是数组本身） |
| `[Symbol.asyncDispose]` | 调用 `dispose()` |

`AhpHostOptions` 字段见 [03-core-concepts.md](03-core-concepts.md) §3.27；源码 [host.ts L21-L194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts#L21-L194)。最小示例（`examples/api-ref/11-advanced.ts`）：

```typescript
const host = await client.startAhpHost({ localServer: {}, authentication: { mode: "github" } });
const { sessions } = await host.listSessions();
await host.dispose();
```

### 4.1.5 `Canvas`、`CanvasError`、`createCanvas`（实验性）

| 导出 | 签名 | 说明 |
|---|---|---|
| `createCanvas` | `createCanvas(options: CanvasOptions): Canvas` | 等价 `new Canvas(options)`（[canvas.ts L187-L199](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L187-L199)） |
| `Canvas` | `readonly declaration: CanvasDeclaration; readonly open; readonly onClose?` | 构造时把 action handler 拆到私有 Map，`declaration.actions` 只含线上元数据（[L156-L185](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L156-L185)） |
| `CanvasError` | `new CanvasError(code: string, message: string)`；静态 `CanvasError.noHandler()` | handler 抛出它时，错误 `code` 会进入 RPC 错误数据（[L89-L105](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L89-L105)） |

`CanvasOptions`：`id`、`displayName`、`description`、`icon?`、`inputSchema?`、`actions?: CanvasAction[]`（`name` 不得以 `canvas.` 开头）、`open(ctx)`（必填）、`onClose?(ctx)`（返回值忽略，错误只记录）（[L107-L143](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L107-L143)）。

### 4.1.6 `CopilotRequestHandler` 与 WebSocket 辅助类（实验性）

通过 `CopilotClientOptions.models.requestHandler` 注册后，runtime 发出的**所有模型层出站请求**（HTTP、流式 SSE、WebSocket）都会经 JSON-RPC 回调到你的进程，由 handler 代为发送并原样返回响应（**Verified**，[types.ts L3825-L3844](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3825-L3844)；注册在 `start()` 中调用 `llmInference.setProvider`，[client.ts L1689-L1694](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1689-L1694)）。

| 类 | 关键成员 | 说明 |
|---|---|---|
| `CopilotRequestHandler` | `protected sendRequest(request: Request, ctx): Promise<Response>`（默认 `fetch`）；`protected openWebSocket(ctx): Promise<CopilotWebSocketHandler>`（默认 `CopilotWebSocketForwarder`） | 不覆盖任何方法时是透明代理（[copilotRequestHandler.ts L247-L346](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L247-L346)） |
| `CopilotWebSocketHandler`（抽象） | `sendResponseMessage(data)`、`close(status?)`、抽象 `sendRequestMessage(data, ctx?)`、`[Symbol.asyncDispose]` | 无上游连接的底层基类（[L63-L140](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L63-L140)） |
| `CopilotWebSocketForwarder` | 默认连接真实上游并双向转发 | 想改写流量时继承它并调用 `super`（[L142-L245](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L142-L245)） |
| `CopilotWebSocketCloseStatus` | `normalClosure`；`(description?, errorCode?, error?)` | WebSocket 终止状态（[L48-L61](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L48-L61)） |

`CopilotRequestContext`：`requestId`、`sessionId?`、`agentId?`、`agentInvocationId?`、`parentAgentId?`、`interactionType?`、`transport: "http" \| "websocket"`、可改写的 `url`/`headers`、`signal`（[L29-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L29-L46)）。最小示例（`examples/api-ref/14-request-handler.ts`，已类型检查）：

```typescript
class AuditingHandler extends CopilotRequestHandler {
    protected override async sendRequest(request: Request, ctx: CopilotRequestContext): Promise<Response> {
        console.log("model request", ctx.sessionId, ctx.transport, new URL(ctx.url).host);
        return super.sendRequest(request, ctx);
    }
}
const client = new CopilotClient({ mode: "coding-agent", models: { requestHandler: new AuditingHandler() } });
```

### 4.1.7 `CopilotDecisions`（实验性）

| 方法 | 签名 | 说明 |
|---|---|---|
| `listModels` | `(request?: ModelsListRequest, options?: DecisionCallOptions) => Promise<DecisionModelInfo[]>` | 取 `models.list` 的 `decisionModels`，特性关闭时为空数组 |
| `ask` | `(request: DecisionsAskRequest, options?) => Promise<DecisionsAskResultWithNames>` | 调用 `decisions.ask`，结果附加 `byName` 索引 |
| `yesNo` | `(question, context: string \| DecisionContext, options?: YesNoOptions) => Promise<YesNoResult>` | 单个布尔问题；默认阈值 0.5；非布尔答案视为拒答 |

`options.signal` 仅让本地 Promise 以 `AbortError`（`The decisions call was aborted`）拒绝，runtime 不感知（[decisions.ts L20-L116](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts#L20-L116)、[L156-L187](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts#L156-L187)）。

### 4.1.8 错误类

| 类 | 何时出现 | 源码 |
|---|---|---|
| `WorkflowResumeError(code, message)` | `session.workflow.resume` 在执行前失败，`code` ∈ `WorkflowResumeErrorCode` | [workflow.ts L404-L529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L404-L529) |
| `CanvasError(code, message)` | canvas handler 主动抛出结构化错误 | [canvas.ts L83-L105](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L83-L105) |
| `SessionFsWriteFailure` | provider 的 `writeFile` 在**已改动目标后**失败时抛出（`writeChanged = true`） | [sessionFsProvider.ts L77-L80](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L77-L80) |
| `SessionFsSqliteTransactionFailure(message, errorClass?)` | SQLite 事务失败分类（`"busyOrLocked"` 表示可安全重试，默认 `"fatal"`） | [sessionFsProvider.ts L58-L75](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L58-L75) |

---


## 4.2 函数与常量

| 导出 | 签名 | 行为 / 返回 | 异常 / 限制 | 源码 |
|---|---|---|---|---|
| `defineTool` | `defineTool<T>(name: string, config: { title?, description?, parameters?, handler?, overridesBuiltInTool?, skipPermission?, defer?, metadata?, isTerminal?, idempotent?, namespace? }): Tool<T>` | 只返回 `{ name, ...config }`，价值在于从 Zod schema 推断 handler 参数类型 | 本身不校验；名字合法性由 runtime/`ToolSet` 检查 | [types.ts L977-L998](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L977-L998) |
| `approveAll` | `const approveAll: PermissionHandler` | 默认返回 `{ kind: "approve-once" }`；请求带真值 `managedApprovalRequired` 时返回 `{ kind: "no-result" }` | 在 managed settings 启用时抛 `approveAll cannot be used when managed settings are enabled` | [types.ts L1649-L1663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1649-L1663) |
| `createAttributedPermissionResult` | `(result, decisionContext: PermissionDecisionContext) => AttributedPermissionResult` | 给权限决定附上"谁、以何种方式决定"；对已归因结果会替换上下文而非嵌套 | 只有会话的拥有连接给出的"人类"归因才被 runtime 视为人的授权 | [types.ts L1539-L1552](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1539-L1552) |
| `createAttributedResult` | 重载：权限结果 → `AttributedPermissionResult`；`UserInputResponse \| ExitPlanModeResult \| ElicitationHandlerResult` → `T & { decisionContext }` | 统一的"回答归因"助手 | 同上 | [types.ts L1554-L1600](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1554-L1600) |
| `convertMcpCallToolResult` | `(callResult: { content: (text \| image \| resource)[]; isError? }) => ToolResultObject` | 文本块以 `\n` 拼接；`image` → `binaryResultsForLlm`（type image）；`resource` 的 `text` 并入文本、`blob` → type resource（`description` 为 URI，缺 mimeType 时用 `application/octet-stream`）；`isError` → `resultType: "failure"` | 对畸形输入做了防御 | [types.ts L765-L820](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L765-L820) |
| `createSessionFsAdapter` | `(provider: SessionFsProvider) => SessionFsHandler` | 把"抛异常/直接返回值"风格的 provider 适配成 runtime 反向调用的处理器；`code === "ENOENT"` 的错误映射为 ENOENT，其余为 UNKNOWN | SDK 在 create/resume 时自动调用，一般无需手动使用 | [sessionFsProvider.ts L118-L126](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L118-L126)、[L193-L419](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts#L193-L419) |
| `createCanvas` | `(options: CanvasOptions) => Canvas` | 见 4.1.5 | 实验性 | [canvas.ts L187-L199](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts#L187-L199) |
| `defineWorkflow` | `defineWorkflow<TArgs extends JsonValue, TResult extends JsonValue \| void>(definition: WorkflowDefinition<TArgs, TResult>): WorkflowHandle<TArgs, TResult>` | 深拷贝并冻结 `meta`，校验后返回不透明句柄（只能交给 `joinSession({ workflows })`） | `Workflow limit "<f>" must be a positive integer`；`Workflow limit "timeoutSeconds" must be a positive, finite number of seconds`；`... must not exceed <max> seconds`；`maxAiCredits` 校验；`Workflow phase titles must not be empty`；`Workflow phase title "<t>" is declared more than once`；agent 定义：`Workflow agent "infer" must be false`、`Workflow agents must not declare tools`、`Workflow agent field "<f>" is not supported` 等 | [workflow.ts L768-L796](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L768-L796)、[L589-L766](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L589-L766) |
| `isWorkflowRunTerminal` | `(status: WorkflowRunStatus) => boolean` | `completed/halted/paused/cancelled/error` 为终态 | — | [workflow.ts L59-L83](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L59-L83) |
| `WORKFLOW_AGENT_OPTION_KEYS` | `readonly ["label","schema","model","reasoningEffort","contextTier","agent","timeoutSeconds"]` | `ctx.agent()` 选项的键集合 | — | [workflow.ts L222-L230](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L222-L230) |
| `SYSTEM_MESSAGE_SECTIONS` | `Record<SystemMessageSection, { description: string }>` | 12 个可寻址系统提示段落及说明 | — | [types.ts L1351-L1374](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1351-L1374) |
| `BuiltInTools` | `{ Isolated: readonly string[] }` | 见 4.1.3 | — | [toolSet.ts L113-L141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L113-L141) |
| `RuntimeConnection` | `forSpawnedStdio(opts?)`、`forSpawnedTcp(opts?)`、`forTcp(host, port, opts?)`、`forInProcess(opts?)`、`forDefault(opts?)` | 只构造描述对象，不启动 runtime | `forDefault` 对非法 `COPILOT_SDK_DEFAULT_CONNECTION` 抛错；其余约束在 `CopilotClient` 构造时校验 | [types.ts L349-L429](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L349-L429) |
| `DisableBypassPermissionsModes` | `{ Disable: "disable", AllowAutoOnly: "allow-auto-only" }` | `ManagedSettingsPermissions.disableBypassPermissionsMode` 的常用取值 | 未知值原样转发（新策略失败即关闭） | [types.ts L2828-L2834](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2828-L2834) |
| `toSavedProviderConfiguration` | `(provider: NamedProviderConfig) => SavedProviderConfigurationProviderInput` | 生成**不含凭据**的已保存 provider 配置（只拷贝 name/type/wireApi/transport/baseUrl/localModel/azure/modelProvider） | — | [providerConfiguration.ts L10-L24](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/providerConfiguration.ts#L10-L24) |
| `parseTrajectoryJson` | `(text: string) => Promise<TrajectoryJsonValue>` | 用 `lossless-json` 解析归档，超出安全整数的值保留为 `bigint`，供 `taskAnalytics.classifyTrajectory` 使用（实验性） | — | [taskAnalyticsJson.ts L10-L24](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/taskAnalyticsJson.ts#L10-L24) |
| `decisionErrorData` / `decisionErrorKind` | `(error: unknown) => DecisionErrorData \| undefined` / `DecisionErrorKind \| undefined` | 只识别 decisions 的 10 种错误种类，其他 `ResponseError`（即使带 `kind`）返回 `undefined` | — | [decisions.ts L118-L154](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts#L118-L154) |
| `joinSession`（`/extension`） | `(config?: JoinSessionOptions) => Promise<JoinedSession>` | 扩展子进程接入 CLI 前台会话 | 缺 `SESSION_ID` 时抛 `joinSession() is intended for extensions running as child processes of the Copilot CLI.` | [extension.ts L123-L193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L123-L193) |

---

## 4.3 主要选项类型

### 4.3.1 `CopilotClientOptions`（[types.ts L533-L595](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L533-L595)）

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `mode` | `"coding-agent" \| "empty"` | **必填** | 见 [03-core-concepts.md](03-core-concepts.md) §3.2 |
| `runtime` | `RuntimeConnection` | `RuntimeConnection.forDefault()`（in-process） | 传输与所有权 |
| `github.token` | `string` | — | runtime 进程级令牌；附着 TCP 时禁止 |
| `github.useLoggedInUser` | `boolean` | `true`；给了 `token` 时为 `false` | 为 `false` 时忽略环境变量令牌（`COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN`）（[L3792-L3799](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3792-L3799)） |
| `github.onTelemetry` | `(n: GitHubTelemetryNotification) => void \| Promise<void>` | — | 实验性；接收 runtime 转发的 GitHub 遥测（会让每个会话开启转发） |
| `observability.logLevel` | `"none" \| "error" \| "warning" \| "info" \| "debug" \| "all"` | runtime 默认（info） | 附着 TCP 时禁止 |
| `observability.telemetry` | `TelemetryConfig`：`otlpEndpoint`、`otlpProtocol`、`filePath`、`exporterType`、`sourceName`、`captureContent` | — | 设置即启用 OTel；映射到 `OTEL_*`/`COPILOT_OTEL_*` 启动配置（[L254-L267](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L254-L267)） |
| `observability.onGetTraceContext` | `TraceContextProvider` | — | 在 `session.create/resume/send` 前注入 `traceparent/tracestate`；不会单独启用导出器 |
| `models.onListModels` | `() => Model[] \| Promise<Model[]>` | — | 替代 `listModels()` 的数据源 |
| `models.requestHandler` | `CopilotRequestHandler` | — | 实验性；接管模型层出站请求（4.1.6） |
| `plugins.builtinDirectories` | `readonly string[]` | — | 必须是绝对路径；启动时 `plugins.builtin.set` |
| `extensions.launchProvider` | `ExtensionLaunchProvider` | — | 实验性；解析扩展启动配置 |
| `installations.confirmationHandler` | `InstallationConfirmationHandler` | — | 实验性；对 runtime 发起的安装做人工确认（不启用安装能力本身） |
| `network` | `NetworkConfig`：`scope?`、`resolveProxy?`、`authenticateNegotiate?`、`authenticateBasic?` | — | 实验性；宿主接管代理解析与代理认证（[L600-L672](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L600-L672)） |
| `sessionFs` | `SessionFsConfig` | — | 会话状态 I/O 提供者（3.25） |
| `clientInfo` | `CopilotClientInfo`：`applicationName?`、`applicationVersion?`、`integrationName?`、`integrationVersion?` | — | 在 `connect` 握手中声明集成方身份，用于遥测归因（[L457-L486](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L457-L486)） |
| `entra` | `EntraAuthOptions`：`clientId`、`matsAppName`、`oneAuthApplicationId`、`tokenProvider?` | — | 实验性；Microsoft Entra 注册与宿主侧令牌获取 |

`RuntimeConnection` 各变体的字段：`OwnedRuntimeOptions { baseDirectory?, sessionIdleTimeoutSeconds? }`（[L3848-L3865](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3848-L3865)）；`ChildProcessRuntimeConnection { path?, args?, env?, workingDirectory? }`（[L283-L295](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L283-L295)）；`SpawnedTcpRuntimeConnection { port? (0=自动), connectionToken? }`；`InProcessRuntimeConnection { runOnUiThread? }`；`TcpRuntimeConnection { host, port, connectionToken? }`。

### 4.3.2 `CreateSessionOptions` / `ResumeSessionOptions`

**根级字段**（[SessionOptionsBase L2954-L3036](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2954-L3036)、[CreateSessionOptions L3041-L3061](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3041-L3061)、[ResumeSessionOptions L3067-L3098](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3067-L3098)）：

| 字段 | 适用 | 默认 | 说明 |
|---|---|---|---|
| `model` | 两者 | runtime 默认 | 模型选择 ID（BYOK 为 `provider/id`） |
| `workingDirectory` | 两者 | runtime 进程 cwd | 工具操作的相对目录 |
| `systemMessage` | 两者 | append 模式 | `append` / `replace` / `customize` |
| `clientName` | 两者 | — | 写入 User-Agent |
| `configDirectory` | 两者 | — | 覆盖配置目录 |
| `enableConfigDiscovery` | 两者 | `false` | 启用 runtime 配置发现（显式配置优先） |
| `diagnostics` | 两者 | 关闭 | 会话级 MCP 诊断采集（debug/trace 级可能含敏感负载） |
| `extensionSources` / `extensionPaths` | 两者 | — | 扩展来源选择 / 显式扩展模块路径 |
| `sessionId` | create | SDK `randomUUID()`（云会话由服务端分配） | 自定义会话 ID |
| `name` | create | — | 命名并立即持久化；≤100 UTF-16 单元、无首尾空白/控制字符/双引号；云会话拒绝 |
| `cloud` | create | — | `{ repository?: { owner, name, branch? } }` 创建云会话 |
| `allowTranscriptRecovery` | resume | `true` | 允许 runtime 修复损坏的 transcript |
| `suppressResumeEvent` | resume | `false` | 不发 `session.resume` 事件（`joinSession` 默认 `true`） |
| `continuePendingWork` | resume | `false` | 继续挂起的工具调用与权限请求（不会重放已派发的回调） |

**分组字段**（"冷恢复需重提供"指 runtime 重启后 resume 必须再次传入；表中行号均为 types.ts）：

| 分组 | 字段（默认值） | 备注 | 源码 |
|---|---|---|---|
| `inference` | `allowMultipleToolCalls`（true）、`reasoningEffort`、`reasoningSummary`、`contextTier`、`capabilities`、`providers`（实验）、`models`（实验）、`defaultProvider`（`string \| null`）、`enableCitations`（实验） | provider/model 定义冷恢复需重提供；`defaultProvider: null` 才是清除 | [L3868-L3928](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3868-L3928) |
| `policy` | `allowedModels`、`excludedManagedSettings`、`enforceManagedModelDefaults`、`managedSettings` | `managedSettings`、`excludedManagedSettings` 不持久化，resume 省略即清除/恢复全量 | [L3931-L3978](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3931-L3978) |
| `experiments` | `enableExperimentalMode`（empty=false）、`flags`、`assignments`（@internal） | `flags` 冷恢复需重提供 | [L3981-L4005](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3981-L4005) |
| `tools` | `definitions`、`availableTools`、`excludedTools`、`search`、`largeOutput`、`imageGeneration`（实验）、`manageScheduleEnabled` | 过滤不是授权；`imageGeneration` 不持久化 | [L4008-L4064](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4008-L4064) |
| `canvases` | `definitions`、`requestRenderer`（关）、`provider`；resume 另有 `open` | 实验性 | [L4067-L4090](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4067-L4090)、[L4688-L4695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4688-L4695) |
| `extensions` | `enabled`（关）、`sdkPath`、`identity` | `sdkPath` 仅 create/resume 有效 | [L4093-L4120](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4093-L4120) |
| `interaction` | `commands`、`onUserInputRequest`、`askUserVariant`（legacy）、`onElicitationRequest`、`onExitPlanModeRequest`、`onAutoModeSwitchRequest`、`autoModeRecovery`（false）、`onShellAuthenticationRequest` | 回调只发能力位 | [L4123-L4176](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4123-L4176) |
| `agents` | `definitions`、`selected`、`default`、`includedBuiltinAgents`、`excludedBuiltinAgents`、`localDiscoveryOnly`（false；empty=true）、`directories` | `includedBuiltinAgents` 不持久化 | [L4179-L4228](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4179-L4228) |
| `skills` | `enabled`、`directories`、`disabledSkills`、`includedBuiltinSkills`、`provider`（实验） | provider 不持久化，resume 需重传 | [L4231-L4272](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4231-L4272) |
| `github` | `token` \| `tokenProvider`（互斥）、`capi`、`telemetryEnabled`、`mcp`、`fetchManagedSettings`、`interactiveUser`（false） | `fetchManagedSettings` 需要 `token` | [L4275-L4357](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4275-L4357) |
| `filesystem` | `trackFileChanges`、`additionalDirectories`；create 专有 `trustWorkingDirectory`（`"session" \| "user"`） | `additionalDirectories` 需在 resume 时重提供 | [L4360-L4374](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4360-L4374)、[L4666-L4673](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4666-L4673) |
| `execution` | `limits`（实验，`{ maxAiCredits? }`）、`autopilot`（实验，`{ continuationEnabled?, maxContinues? }`） | autopilot 冷恢复需重提供 | [L4377-L4392](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4377-L4392) |
| `instructions` | `skipCustomInstructions`（false；empty=true）、`directories`、`organizationText`、`onDemandDiscovery`；create 专有 `refreshCustomInstructions`（false） | | [L4395-L4425](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4395-L4425)、[L4676-L4685](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4676-L4685) |
| `git` | `coauthorEnabled`（true；empty=false）、`enableHostGitOperations` | | [L4428-L4443](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4428-L4443) |
| `permissions` | `onRequest`、`mode`（`manual/assisted/allow-all`）、`sandbox`、`hostPolicyPreCheck`（实验） | `mode` 不支持云会话；`sandbox` 冷恢复需重提供 | [L4446-L4490](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4490) |
| `mcp` | `servers`、`disabledServers`、`onAuthRequest`、`oauthTokenStorage`（`"in-memory"`）、`authClientIdMetadataUrl`、`enableApps`（实验，false） | | [L4493-L4551](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4493-L4551) |
| `hooks` | `handlers`、`directories`、`enableRepositoryHooks` | | [L4554-L4576](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4554-L4576) |
| `events` | `streaming`（false）、`includeSubAgentStreamingEvents`（true）、`onEvent` | `onEvent` 在 RPC 前注册 | [L4579-L4608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4579-L4608) |
| `plugins` | `directories` | 显式 opt-in，不依赖 `enableConfigDiscovery` | [L4611-L4626](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4611-L4626) |
| `state` | `infiniteSessions`（启用）、`memory`、`skipEmbeddingRetrieval`、`embeddingCacheStorage`、`enableCrossSessionStore`、`createSessionFsProvider` | | [L4629-L4663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4629-L4663) |

**SDK 选项 → 线上载荷的变换**（**Verified**，[client.ts L2684-L2877](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684-L2877)、[L3214-L3414](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3214-L3414)）：回调都留在本地，只发送声明或能力位——`permissions.onRequest → permissions.request`、`hooks.handlers → hooks.hasHandlers`、`skills.provider → skills.hasProvider`、`state.memory.storeMemory → state.hasMemoryStore`、`interaction.on* → interaction.request*`、`inference.providers[].bearerTokenProvider → hasBearerTokenProvider`、`github.tokenProvider → github.tokenProviderRegistrationId`、`tools.definitions[].handler → hasHandler`、`systemMessage` 中的转换函数 → `{ action: "transform" }`、`canvases.definitions → declaration`；另外 MCP 的 `workingDirectory` 改名为 `cwd`，`mcp.envValueMode` 固定为 `"direct"`，`events.includeSubAgentStreamingEvents` 缺省补 `true`。

### 4.3.3 `MessageOptions`（[types.ts L3356-L3455](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3356-L3455)）

| 字段 | 类型 | 说明 |
|---|---|---|
| `prompt` | `string` | 必填 |
| `source` | `"user" \| "system" \| \`agent-${string}\` \| \`automation-${string}\`` | 消息来源；`automation-*` 定义任务但不携带人的权限 |
| `attachments` | `file{path, displayName?}` / `directory{path, displayName?}` / `selection{filePath, displayName, selection?, text?}` / `blob{data(base64), mimeType, displayName?}` / 扩展上下文 | 图片支持 PNG/JPEG/WebP/GIF（**Documented**，见 [09-multimodal.md](09-multimodal.md)） |
| `mode` | `"enqueue"`（默认）\| `"immediate"` | 排队 / 转向当前 turn |
| `agentMode` | `"interactive" \| "plan" \| "autopilot" \| "shell"` | 发送时所处 UI 模式，缺省为会话当前模式 |
| `requestHeaders` | `Record<string, string>` | 本 turn 出站模型请求附加的 HTTP 头 |
| `displayPrompt` | `string` | 时间线中代替 `prompt` 显示 |
| `clientTurnId` | `string` | 写入 MCP `tools/call` 的 `_meta["com.github.copilot/turnId"]` 并回显在 `user.message` |
| `responseSchema` | `ZodSchema \| JSON Schema` | 本次运行的结构化输出（不持久化，不能与 `mode: "immediate"` 同用） |

### 4.3.4 `Tool` / `ToolInvocation` / `ToolResultObject`

| 类型 | 字段 | 源码 |
|---|---|---|
| `Tool<TArgs>` | `name`、`title?`、`description?`、`parameters?`（Zod 或 JSON Schema）、`handler?`、`overridesBuiltInTool?`、`skipPermission?`、`defer?: "auto" \| "never"`（默认 auto）、`metadata?`、`isTerminal?`、`idempotent?`、`namespace?`（实验） | [types.ts L903-L965](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L903-L965) |
| `ToolInvocation` | `sessionId`、`toolCallId`、`toolName`、`arguments`、`availableTools?`（仅 `tool_search_tool`）、`traceparent?`、`tracestate?`、`signal?`、`agentId?`（实验）、`requestId?`（实验）、`reportProgress?(message)`（实验，不可枚举，产生 `tool.execution_progress`） | [L822-L869](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L822-L869) |
| `ToolHandler<TArgs>` | `(args: TArgs, invocation: ToolInvocation) => unknown \| Promise<unknown>` | [L871-L874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L871-L874) |
| `ToolResultObject` | `textResultForLlm`、`resultType: "success" \| "failure" \| "rejected" \| "denied" \| "timeout"`、`binaryResultsForLlm?: { data, mimeType, type: "image" \| "resource", description? }[]`、`error?`、`sessionLog?`、`toolTelemetry?`、`skipLargeOutputProcessing?`、`toolReferences?` | [L676-L705](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676-L705) |

### 4.3.5 `PermissionRequestResult`（[types.ts L1508-L1514](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1508-L1514)）

| kind | 额外字段 | 含义 |
|---|---|---|
| `approve-once` | — | 只批准本次 |
| `approve-for-session` | `approval?`、`domain?` | 本会话内记住 |
| `approve-for-location` | `approval`、`locationKey` | 对项目位置（git root 或 cwd）持久化 |
| `approve-permanently` | `domain` | 跨会话持久化（当前用于 URL 域名） |
| `reject` | `feedback?` | 拒绝，反馈会给到 agent |
| `user-not-available` | — | 无人可确认（handler 抛错时 SDK 自动使用） |
| `no-result` | — | 本客户端不回答，留给其他连接的客户端 |

（字段与语义 **Documented**，[README.md L2295-L2307](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2295-L2307)；类型来自生成的 `PermissionDecisionRequest["result"]`。）`PermissionRequest` 是按 `kind` 判别的生成联合，附加 `managedApprovalRequired?`（[L1481-L1495](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1481-L1495)）。

### 4.3.6 `SessionHooks`（[types.ts L2249-L2320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2249-L2320)）

| 回调 | 关键输入（另含 `BaseHookInput`） | 可返回的输出 |
|---|---|---|
| `onPreToolUse` | `toolCallId?`、`toolName`、`toolArgs` | `permissionDecision: "allow" \| "deny" \| "ask"`、`permissionDecisionReason`、`modifiedArgs`、`additionalContext`、`suppressOutput` |
| `onPreMcpToolCall` | `serverName`、`toolName`、`arguments`、`_meta?` | `metaToUse`（对象替换 / `null` 清除 / 省略保留） |
| `onPostToolUse`（仅成功） | `toolName`、`toolArgs`、`toolResult` | `modifiedResult`、`additionalContext`、`suppressOutput` |
| `onPostToolUseFailure`（仅 failure） | `toolName`、`toolArgs`、`error` | `additionalContext`（其他字段不生效） |
| `onUserPromptSubmitted` | `prompt` | `modifiedPrompt`、`additionalContext`、`suppressOutput`、`decision: "block"` + `reason` |
| `onUserPromptTransformed` | `prompt`、`transformedPrompt` | `modifiedTransformedPrompt` |
| `onSessionStart` | `source: "startup" \| "resume" \| "new"`、`initialPrompt?` | `additionalContext`、`modifiedConfig` |
| `onSessionEnd` | `reason: "complete" \| "error" \| "abort" \| "timeout" \| "user_exit"`、`finalMessage?`、`error?` | `suppressOutput`、`cleanupActions`、`sessionSummary` |
| `onErrorOccurred` | `error`、`errorContext`、`recoverable` | `errorHandling: "retry" \| "skip" \| "abort"`、`retryCount`、`userNotification`、`suppressOutput` |
| `onAgentStop` | `stopReason?`、`transcriptPath?`、`stopHookActive?` | `decision: "block"` + `reason`（作为后续消息入队） |
| `onSubagentStart` | `transcriptPath`、`agentName`、`agentDisplayName?`、`agentDescription?` | `additionalContext`（前置到子 agent 提示） |
| `onSubagentStop` | 上述 + `agentId?`、`agentType`、`stopReason: "end_turn"`、`response` | `{ decision: "block", reason }` 或 `{ modifiedResponse }` |

所有回调签名为 `(input, invocation: { sessionId }) => Output \| void \| Promise<...>`；抛错等同返回 `undefined`（[session.ts L3274-L3280](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3274-L3280)）。

---


## 4.4 生成的 RPC 面（`client.rpc` 与 `session.rpc`）

### 4.4.1 来源与分层

- 生成代码 `nodejs/src/generated/rpc.ts` 存在于固定 Commit（约 2.6 MB），但没能下载到本地镜像；同目录的 `session-events.ts` 头注释写明它由 `session-events.schema.json` 自动生成（[generated/session-events.ts L1-L4](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1-L4)），`rpc.ts` 应同理由 runtime 的 RPC schema 生成（**Inferred**）。本书以已发布的 `@microsoft/copilot-sdk@2.0.3-preview.5 dist/generated/rpc.js` 为准（[rpc.js](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）。其中共有 **907** 个生成的方法包装，分属四个工厂（与附录 [appendix-rpc-methods.md](appendix-rpc-methods.md) 的统计一致）。注意少数方法不是 `connection.sendRequest("…")` 形式的直接箭头函数，而是经 `sendCancellableRequest`（如 `localModels.watch`、`taskAnalytics.classifyTrajectory`）、`sendRequestWithSignal`（如 `session.featureFlags.read`）或 IIFE 包装（如支持 bigint 精确模式的 `user.settings.get`）发出，只按 `connection.sendRequest("` 计数会漏掉它们（**Verified**，[rpc.js:678](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)、[rpc.js:1683](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)、[rpc.js:932-937](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)、[rpc.js:4985](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）：

| 工厂 | 暴露位置 | 方法数 | 说明 |
|---|---|---|---|
| `createServerRpc(connection)` | `client.rpc.*`（公共） | 204 | 服务端级，不绑定会话（[rpc.js:5](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)） |
| `createSessionRpc(connection, sessionId)` | `session.rpc.*`（公共） | 347 | 会话级，每次调用自动展开 `{ ...params, sessionId }`，线上方法名带 `session.` 前缀（[rpc.js:3883](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)） |
| `createInternalServerRpc` | SDK 内部（如握手 `connect`） | 259 | 不属于公共 API（[rpc.js:1687](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)；`connect` 见 [rpc.js:3301](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)） |
| `createInternalSessionRpc` | SDK 内部 | 97 | 不属于公共 API（[rpc.js:6562](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)） |

- **不在生成代码里的手写调用**：高层 API 有一部分直接用 `connection.sendRequest` 发出、在 `rpc.js` 中找不到对应包装：`session.create`（[client.ts L2684](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684)）、`session.resume`（[L3214](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3214)）、`status.get`（[L3929](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3929)）、`auth.getStatus`（[L3938](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3938)）、`session.getLastId`（[L4203](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4203)）、`session.delete`（[L4252-L4253](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4252-L4253)）、`session.list`（[L4310](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4310)）、`session.getMetadata`（[L4350](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4350)）、`session.getForeground`/`session.setForeground`（[L4421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4421)、[L4444](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4444)）、`session.getMessages`（[session.ts L3304](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3304)）、`session.detach`（[session.ts L3354](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3354)）、`session.autoImprove.executeEvaluator`（[session.ts L910-L911](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L910-L911)，内部用）。`send`/`abort`/`sendAndWait`/`models.list`/`ping` 等虽然也由手写代码直接发送，但在生成代码里有同名包装（**Verified**）。
- 反方向（runtime → SDK）的回调由 `registerClientSessionApiHandlers`（`sessionFs.*`、`canvas.*`、`providerToken.getToken`、`workflow.*` 等，按 sessionId 路由到会话的 `clientSessionApis`）与 `registerClientGlobalApiHandlers`（`llmInference.*`、`gitHubToken.getToken`、`uiThread.run`、`host.exited`、`extensionLaunchProvider.resolve` 等）注册（**Verified**，[rpc.js:7347](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)、[rpc.js:7465](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)；[client.ts L5142-L5151](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5142-L5151)）。此外 `attachConnectionHandlers` 还手工注册了 `userInput.request`、`exitPlanMode.request`、`autoModeSwitch.request`、`systemMessage.transform`、`hooks.invoke`、`skillProvider.list/read`、`memoryStore.store`、`network.*`、`installations.confirm`、`host.*` 等请求处理器（[client.ts L5079-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431)）。按方法名去重，runtime → SDK 方向共有 **53** 个方法：生成的两个注册函数覆盖 35 个（会话级 23 个，[rpc.js:7347-7464](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)；全局 12 个，[rpc.js:7465-7526](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)），`client.ts` 的连接处理器与 `entra.ts` 手写注册 23 个（[client.ts L5079-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431)、[entra.ts L22-L23](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts#L22-L23)），其中 `network.resolveProxy`/`network.authenticateNegotiate`/`network.authenticateBasic`、`installations.confirm`、`entraToken.getToken` 5 个方法名两边都出现（**Verified**）。逐条列表见附录 [appendix-rpc-methods.md](appendix-rpc-methods.md) 的「回调」一节（附录以生成注册为主，本节数字按两类注册合并去重统计）。
- **两个公共工厂返回对象的每一个顶层条目（命名空间对象，或 `ping`、`send`、`abort`、`log` 这类根级方法）在 JSDoc 中都标注了 `@experimental`**（**Verified**，检查了 2.0.3-preview.5 `rpc.js` 中 `createServerRpc` 的 40 个与 `createSessionRpc` 的 59 个顶层条目，例如 `ping` 见 [rpc.js:1028-1036](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）。高层方法（`createSession`、`send`、`sendAndWait`……）是更稳定的入口；直接调用 RPC 时要接受随 runtime 版本变化的风险。
- `client.rpc` **不会**自动启动客户端；`session.rpc` 依附会话所在连接。旧 runtime 不认识的方法会返回 JSON-RPC MethodNotFound（SDK 自己就据此对 `session.sendAndWait` 做了回退，[session.ts L1388-L1391](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1388-L1391)）。
- 参数约定：生成方法一律接受**一个**参数对象（或无参）；可选参数对象传 `{}`。在本书的类型检查环境里这些方法的参数类型是从 JS 推断的 `any`，因此 `rpc` 调用的类型检查只能保证方法名存在。

最小示例（`examples/api-ref/13-raw-rpc.ts`）：

```typescript
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
await client.start(); // client.rpc 不会自动启动，未连接时 getter 直接抛错

const builtinTools = await client.rpc.tools.list({}); // 某模型可用的内置工具（实验性）
const quota = await client.rpc.account.getQuota({});

const session = await client.createSession({ permissions: { onRequest: approveAll } });
const current = await session.rpc.model.getCurrent();
const pending = await session.rpc.tools.listPendingRequests();
await session.rpc.permissions.setMode({ mode: "assisted" });
const usage = await session.rpc.usage.getMetrics();
console.log(builtinTools, quota, current, pending, usage);
```

### 4.4.2 `client.rpc`：40 个命名空间，204 个方法

| 命名空间（`client.rpc.*`） | 方法数 | 代表方法 | 用途 |
|---|---|---|---|
| `account` | 5 | `account.getAllUsers`, `account.getCurrentAuth`, `account.getQuota`, `account.login` … | 账号/认证：当前凭据、配额、登录登出 |
| `agentRegistry` | 1 | `agentRegistry.spawn` | 派生受管 server 子进程（CLI 控制器用） |
| `agents` | 6 | `agents.createFile`, `agents.discover`, `agents.generateFileContent`, `agents.getDiscoveryPaths` … | 自定义 agent 文件创作与发现 |
| `azureMl` | 11 | `azureMl.acquireFamily`, `azureMl.cancel`, `azureMl.catalog`, `azureMl.discard` … | Azure ML 本地模型目录/下载 |
| `catalog` | 6 | `catalog.getGeneratedFeed`, `catalog.getSavedFeed`, `catalog.planInstallFromReference`, `catalog.recommend` … | 能力目录（推荐、搜索、安装计划） |
| `commands` | 1 | `commands.list` | 列出可用斜杠命令 |
| `connectors` | 4 | `connectors.getAccounts`, `connectors.getCapabilities`, `connectors.list`, `connectors.refresh` | 连接器目录与账号 |
| `contentExclusion` | 1 | `contentExclusion.validatePolicies` | 内容排除策略校验 |
| `contextBoard` | 1 | `contextBoard.getConsolidationPrompt` | 上下文看板整合提示 |
| `decisions` | 1 | `decisions.ask` | 决策模型问答（`client.decisions` 的底层） |
| `environments` | 3 | `environments.delete`, `environments.get`, `environments.list` | Mission Control 环境管理 |
| `extensions` | 3 | `extensions.disable`, `extensions.discover`, `extensions.enable` | 扩展发现/启用/禁用 |
| `fetch` | 5 | `fetch.cancel`, `fetch.create`, `fetch.read`, `fetch.resolveProxy` … | 经 runtime 传输层发 HTTP 请求（实验性） |
| `hooks` | 1 | `hooks.discover` | 服务端级 hook 发现 |
| `host` | 6 | `host.dispose`, `host.listSessions`, `host.publishSession`, `host.setSessionCreationPolicy` … | AHP host 启停与发布（`startAhpHost` 的底层） |
| `instructions` | 2 | `instructions.discover`, `instructions.getDiscoveryPaths` | 自定义指令发现 |
| `llmInference` | 3 | `llmInference.httpResponseChunk`, `llmInference.httpResponseStart`, `llmInference.setProvider` | 模型请求代理（`models.requestHandler` 的底层） |
| `localModels` | 11 | `localModels.cancel`, `localModels.cancelAll`, `localModels.configure`, `localModels.deleteModel` … | 本地模型配置/下载/观测 |
| `logging` | 4 | `logging.file.close`, `logging.file.flush`, `logging.file.open`, `logging.file.write` | 文件日志句柄 |
| `lsp` | 1 | `lsp.list` | LSP 服务器列表 |
| `managedSettings` | 7 | `managedSettings.clearCache`, `managedSettings.compose`, `managedSettings.permissions.evaluate`, `managedSettings.read` … | 企业托管设置读取/组合/评估 |
| `mcp` | 20 | `mcp.applyInstall`, `mcp.applyUninstall`, `mcp.config.add`, `mcp.config.disable` … | MCP 配置增删、安装、发现 |
| `memories` | 1 | `memories.import` | 记忆导入 |
| `models` | 3 | `models.getBuiltInCatalog`, `models.list`, `models.listTokenPriceUnits` | 模型目录（`listModels` 的底层） |
| `network` | 1 | `network.setProvider` | 网络回调注册（`network` 选项的底层） |
| `permissions` | 3 | `permissions.extensionApprovals.grant`, `permissions.extensionApprovals.list`, `permissions.extensionApprovals.revoke` | 扩展授权管理 |
| `ping` | 1 | `ping` | 连通性检查 |
| `plugins` | 17 | `plugins.activate`, `plugins.applyInstall`, `plugins.builtin.set`, `plugins.disable` … | 插件安装/启用/禁用/市场 |
| `providers` | 5 | `providers.config.addModel`, `providers.config.read`, `providers.config.removeModel`, `providers.config.updateModel` … | 已保存的 provider 配置 |
| `registerExtensionLaunchProvider` | 1 | `registerExtensionLaunchProvider` | 注册扩展启动配置提供者 |
| `runtime` | 1 | `runtime.shutdown` | 关闭 runtime（`stop()` 内部使用） |
| `sandbox` | 17 | `sandbox.getHostSupport`, `sandbox.proxyCa.checkInstallationSupport`, `sandbox.proxyCa.checkRelevance`, `sandbox.proxyCa.create` … | 沙箱宿主支持与代理 CA |
| `secrets` | 3 | `secrets.addFilterValues`, `secrets.filter`, `secrets.removeFilterValues` | 秘密过滤值管理 |
| `sessionFs` | 1 | `sessionFs.setProvider` | 注册会话文件系统提供者 |
| `sessions` | 27 | `sessions.bulkDelete`, `sessions.checkInUse`, `sessions.close`, `sessions.connect` … | 会话目录批量操作（与 `listSessions` 不同的原始 RPC） |
| `shell` | 1 | `shell.buildInteractiveEnvironment` | 构建交互式 shell 环境 |
| `skills` | 15 | `skills.applyInstall`, `skills.applyUninstall`, `skills.config.setDisabledSkills`, `skills.config.setSkillDisabled` … | 技能安装/卸载/发现/配置 |
| `taskAnalytics` | 1 | `taskAnalytics.classifyTrajectory` | 轨迹分类 |
| `tools` | 1 | `tools.list` | 列出某模型可用的内置工具 |
| `user` | 2 | `user.settings.get`, `user.settings.set` | 用户设置（`settings.json`）读取/写入；`get` 可选 bigint 精确模式 |

### 4.4.3 `session.rpc`：52 个分组，347 个方法

| 分组（`session.rpc.*`） | 方法数 | 代表方法（省略 `session.` 前缀） | 用途 |
|---|---|---|---|
| `(root)` | 8 | `abort`, `cancelAllBackgroundAgents`, `interruptMainTurn`, `log` … | `send`/`sendMessages`/`abort`/`log`/`suspend`/`shutdown` 等根方法 |
| `accounts` | 10 | `accounts.getActive`, `accounts.lastErrors`, `accounts.list`, `accounts.login.advance` … | 会话级账号与登录流程 |
| `agent` | 6 | `agent.deselect`, `agent.getCurrent`, `agent.list`, `agent.reload` … | 选择/取消/列出/重载自定义 agent |
| `authProviders` | 1 | `authProviders.list` | 认证提供者列表 |
| `autopilotObjective` | 2 | `autopilotObjective.getState`, `autopilotObjective.setStayInAutopilot` | Autopilot 目标状态 |
| `canvas` | 5 | `canvas.action.invoke`, `canvas.close`, `canvas.list`, `canvas.listOpen` … | canvas 打开/关闭/动作 |
| `commands` | 6 | `commands.enqueue`, `commands.execute`, `commands.handlePendingCommand`, `commands.invoke` … | 命令执行/排队/应答 |
| `completions` | 2 | `completions.getTriggerCharacters`, `completions.request` | 补全触发字符与请求 |
| `connectors` | 10 | `connectors.connect`, `connectors.continueConnection`, `connectors.disconnect`, `connectors.getAccount` … | 会话连接器连接/状态 |
| `contentExclusion` | 1 | `contentExclusion.checkPaths` | 路径内容排除检查 |
| `customizations` | 1 | `customizations.reload` | 重载自定义项 |
| `debug` | 1 | `debug.collectLogs` | 收集日志 |
| `diagnostics` | 2 | `diagnostics.configure`, `diagnostics.read` | 会话诊断配置/读取 |
| `dynamicContext` | 2 | `dynamicContext.getConfig`, `dynamicContext.setConfig` | 动态上下文配置 |
| `eventLog` | 4 | `eventLog.read`, `eventLog.registerInterest`, `eventLog.releaseInterest`, `eventLog.tail` | 事件日志读取/尾随/兴趣注册 |
| `extensions` | 7 | `extensions.disable`, `extensions.enable`, `extensions.getPolicy`, `extensions.list` … | 会话扩展启用/禁用/对账 |
| `featureFlags` | 3 | `featureFlags.configure`, `featureFlags.read`, `featureFlags.update` | 会话特性开关 |
| `fleet` | 1 | `fleet.start` | 启动 Fleet 并行模式 |
| `gitHubAuth` | 2 | `gitHubAuth.getStatus`, `gitHubAuth.setCredentials` | 会话 GitHub 认证状态/凭据 |
| `history` | 11 | `history.abortManualCompaction`, `history.cancelBackgroundCompaction`, `history.clearContext`, `history.compact` … | 压缩、清空上下文、回滚、导入对话 |
| `instructions` | 2 | `instructions.getSources`, `instructions.reload` | 指令来源/重载 |
| `limitPrediction` | 1 | `limitPrediction.predict` | 限额预测 |
| `lsp` | 6 | `lsp.diagnose`, `lsp.initialize`, `lsp.list`, `lsp.set` … | LSP 初始化/诊断 |
| `managedSettings` | 6 | `managedSettings.awaitApplied`, `managedSettings.awaitPublished`, `managedSettings.get`, `managedSettings.getCurrentSnapshot` … | 托管设置快照/刷新 |
| `management` | 5 | `management.close`, `management.configure`, `management.create`, `management.list` … | 会话管理工具组（子会话） |
| `mcp` | 38 | `mcp.apps.callTool`, `mcp.apps.diagnose`, `mcp.apps.getHostContext`, `mcp.apps.listTools` … | MCP 服务器列表/调用/OAuth/Apps |
| `memory` | 1 | `memory.importRecord` | 导入记忆记录 |
| `metadata` | 12 | `metadata.activity`, `metadata.contextInfo`, `metadata.getClientMetadata`, `metadata.getContextAttribution` … | 上下文信息、工作目录上下文、活跃状态 |
| `mode` | 2 | `mode.get`, `mode.set` | 获取/设置会话模式（interactive/plan/autopilot） |
| `model` | 9 | `model.getCurrent`, `model.getReasoningSummaries`, `model.list`, `model.setAllowedModels` … | 当前模型、切换模型、Auto/Fusion tier |
| `name` | 3 | `name.get`, `name.set`, `name.setAuto` | 会话名称 |
| `options` | 1 | `options.update` | 运行中修改可变选项（补丁） |
| `permissions` | 28 | `permissions.additionalDirectories.list`, `permissions.clearResumeEscalation`, `permissions.configure`, `permissions.folderTrust.addSessionTrusted` … | 待决权限应答、模式、目录信任、审批 |
| `plan` | 5 | `plan.delete`, `plan.read`, `plan.readSqlTodos`, `plan.readSqlTodosWithDependencies` … | 计划文件与 SQL todos |
| `plugins` | 17 | `plugins.checkUpdate`, `plugins.disable`, `plugins.enable`, `plugins.getDefaults` … | 会话插件管理/市场 |
| `provider` | 7 | `provider.add`, `provider.getEndpoint`, `provider.getStatus`, `provider.sync` … | 会话内 BYOK provider 增删改 |
| `providers` | 6 | `providers.discover`, `providers.getCatalog`, `providers.getStatus`, `providers.models.diagnose` … | provider 发现与模型诊断 |
| `queue` | 12 | `queue.appendSteering`, `queue.clear`, `queue.duplicateAt`, `queue.insertAt` … | 消息队列查看与编辑 |
| `quota` | 3 | `quota.get`, `quota.refresh`, `quota.takeWarnings` | 配额查询 |
| `remote` | 3 | `remote.disable`, `remote.enable`, `remote.notifySteerableChanged` | 远程会话导出/转向 |
| `sandbox` | 8 | `sandbox.disableForSession`, `sandbox.ensureEnforcementAvailable`, `sandbox.getCredentialSuggestions`, `sandbox.getEnforcementStatus` … | 会话沙箱状态与授权 |
| `schedule` | 2 | `schedule.list`, `schedule.stop` | 定时任务列表/停止 |
| `shell` | 4 | `shell.cancelUserRequested`, `shell.exec`, `shell.executeUserRequested`, `shell.kill` | 执行/终止 shell 命令 |
| `skills` | 6 | `skills.disable`, `skills.enable`, `skills.ensureLoaded`, `skills.getInvoked` … | 技能列表/启用/禁用/重载 |
| `tasks` | 14 | `tasks.cancel`, `tasks.getCurrentPromotable`, `tasks.getProgress`, `tasks.list` … | 后台任务列表/取消/输出 |
| `telemetry` | 3 | `telemetry.getEngagementId`, `telemetry.reload`, `telemetry.setFeatureOverrides` | 遥测参与 ID/重载 |
| `tools` | 12 | `tools.execute`, `tools.getBuiltinAgentFlagOverrides`, `tools.getBuiltinDescriptors`, `tools.getCurrentMetadata` … | 待决工具调用应答、工具集替换、元数据 |
| `ui` | 11 | `ui.elicitation`, `ui.ephemeralQuery`, `ui.handlePendingAutoModeSwitch`, `ui.handlePendingElicitation` … | elicitation 与各类待决 UI 请求应答 |
| `usage` | 1 | `usage.getMetrics` | 会话用量指标 |
| `visibility` | 2 | `visibility.get`, `visibility.set` | 会话可见性 |
| `workflow` | 12 | `workflow.agent`, `workflow.cancel`, `workflow.getRun`, `workflow.getRunDetail` … | 工作流运行/恢复/观察（`session.workflow` 的底层） |
| `workspaces` | 20 | `workspaces.addSummary`, `workspaces.autopilotObjectiveExists`, `workspaces.createDirectory`, `workspaces.createFile` … | 工作区文件、摘要、diff |

> 完整的方法级索引（方法名、所属工厂、`rpc.js` 行号、说明）见附录 [appendix-rpc-methods.md](appendix-rpc-methods.md)（按源码自动生成：907 个生成方法、13 个手写方法、53 个 runtime→SDK 回调）。高层 API 与 RPC 的对应关系：`listModels → models.list`、`setModel → session.model.switchTo`、`setTools → session.tools.set`、`log → session.log`、`ui.* → session.ui.elicitation`、`workflow.* → session.workflow.*`、`startAhpHost → host.start`、`decisions.* → decisions.ask`。

---

## 4.5 v1 → v2 迁移速查

许多网上示例仍是 v1 写法。下表仅用于迁移对照（**Documented**，[v2-breaking-changes.md L78-L84](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L78-L84)、[L133-L141](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L133-L141)、[L192-L222](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L192-L222)、[L688-L702](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L688-L702)、[L761-L768](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L761-L768)；**Verified**：SDK 内置的迁移表 [generated/options-compatibility.ts L4-L423](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts#L4-L423)）。

| v1 写法 | v2 写法 |
|---|---|
| `import ... from "@github/copilot-sdk"` | `import ... from "@microsoft/copilot-sdk"`（扩展入口 `@microsoft/copilot-sdk/extension`） |
| `new CopilotClient()`（隐式模式）/ `"copilot-cli"` | `new CopilotClient({ mode: "coding-agent" })` 或 `{ mode: "empty" }` |
| `connection: ...` | `runtime: RuntimeConnection.for...()` |
| `cliUrl` / `RuntimeConnection.forUri(url)` | `RuntimeConnection.forTcp(host, port, { connectionToken? })` |
| `RuntimeConnection.forStdio()` / 旧的 `forTcp()`（spawn） | `forSpawnedStdio()` / `forSpawnedTcp()`；`kind` 值 `"stdio"/"tcp"/"uri"` → `"spawned-stdio"/"spawned-tcp"/"tcp"` |
| 客户端根上的 `env`、`workingDirectory`、`cliPath`/`args` | 放到 `forSpawnedStdio/forSpawnedTcp({ env, workingDirectory, path, args })` |
| `baseDirectory`、`sessionIdleTimeoutSeconds` | owned 连接选项：`forDefault({ baseDirectory, sessionIdleTimeoutSeconds })` 等 |
| `logLevel`、`telemetry`、`onGetTraceContext` | `observability.logLevel/telemetry/onGetTraceContext` |
| `gitHubToken`、`useLoggedInUser`、`onGitHubTelemetry`（客户端） | `github.token/useLoggedInUser/onTelemetry` |
| `onListModels`、`requestHandler` | `models.onListModels`、`models.requestHandler` |
| `builtinPluginDirectories`、`extensionLaunchProvider`、`installationConfirmationHandler` | `plugins.builtinDirectories`、`extensions.launchProvider`、`installations.confirmationHandler` |
| `SessionConfig` / `ResumeSessionConfig` | `CreateSessionOptions` / `ResumeSessionOptions`（基类 `SessionOptionsBase`） |
| `onPermissionRequest` | `permissions.onRequest`（`sandboxConfig` → `permissions.sandbox`，`permissionMode` → `permissions.mode`） |
| `tools: [tool1, tool2]`、`availableTools`、`excludedTools`、`toolSearch`、`largeOutput` | `tools.definitions`、`tools.availableTools`、`tools.excludedTools`、`tools.search`、`tools.largeOutput` |
| `mcpServers`、`disabledMcpServers`、`onMcpAuthRequest`、`enableMcpApps` | `mcp.servers`、`mcp.disabledServers`、`mcp.onAuthRequest`、`mcp.enableApps` |
| `streaming`、`includeSubAgentStreamingEvents`、`onEvent` | `events.streaming`、`events.includeSubAgentStreamingEvents`、`events.onEvent` |
| `reasoningEffort`、`reasoningSummary`、`contextTier`、`modelCapabilities` | `inference.reasoningEffort/reasoningSummary/contextTier/capabilities` |
| `provider: { type, baseUrl, apiKey }` | `inference.providers: [{ name, ... }]` + `inference.models: [{ provider, id, ... }]`（BYOK-only 时加 `github.capi.enabled: false`）；旧 `provider` 会抛错 |
| `customAgents`、`agent`、`defaultAgent` | `agents.definitions`、`agents.selected`、`agents.default` |
| `skillDirectories`、`disabledSkills`、`skillProvider` | `skills.directories`、`skills.disabledSkills`、`skills.provider` |
| `hooks: { onPreToolUse, ... }` | `hooks: { handlers: { onPreToolUse, ... } }` |
| `onUserInputRequest`、`onElicitationRequest`、`onExitPlanModeRequest`、`commands` | `interaction.onUserInputRequest/onElicitationRequest/onExitPlanModeRequest/commands` |
| `infiniteSessions`、`memory`、`createSessionFsProvider` | `state.infiniteSessions`、`state.memory`、`state.createSessionFsProvider` |
| `gitHubToken`、`gitHubTokenProvider`（会话） | `github.token`、`github.tokenProvider` |
| `disableResume`（线上） | `suppressResumeEvent` |
| `ModelInfo` | 生成类型 `Model` |
| 事件 `tool.execution_partial_result` | `tool.shell_output`（追加式分块） |
| `assistant.*`/`tool.*` 事件中的 `data.parentToolCallId` | 事件信封上的 `agentId` |

**源码层面的兼容行为**（**Verified**）：SDK 在运行时会把上表中的大部分 v1 扁平键（会话 90 个、客户端 14 个迁移项）静默搬到 v2 分组，因此类型擦除的 JS 代码（如 `.mjs` 扩展）仍能工作；但 TypeScript 类型只接受 v2 形状，旧的单数 `provider` 一律抛错，`runtime` 只接受四种新 `kind`（[optionsCompatibility.ts L74-L181](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L74-L181)）。新代码请始终使用 v2 形状。

---

## 4.6 常见任务 → API 速查

| 任务 | API | 关键选项 / 事件 | 易错点 |
|---|---|---|---|
| 客户端初始化 | `new CopilotClient({ mode, runtime? })`、可选 `start()` | `RuntimeConnection.*`、`github.*`、`observability.*` | `mode` 必填；`env/workingDirectory` 只在 spawned 连接上；`forTcp` 不能带启动期选项 |
| 创建会话 | `client.createSession(opts)` | `model`、`tools`、`permissions`、`events.onEvent` | empty 模式必须 `tools.availableTools`；不传 `permissions.onRequest` 时权限请求会挂起 |
| 恢复会话 | `client.resumeSession(id, opts)`、`listSessions`、`getLastSessionId` | `continuePendingWork`、`allowTranscriptRecovery`、`suppressResumeEvent` | 返回新句柄，回调与非持久化配置全部重传；resume 无 handler 时仍声明 `permissions.request: true`（**Verified**，[client.ts L3336-L3340](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3336-L3340)） |
| 发送消息 | `session.send(opts)` / `sendAndWait(opts, timeout?)` | `attachments`、`mode`、`source`、`responseSchema` | `send` 返回的是用户消息 ID；`sendAndWait` 超时不中止工作 |
| 流式输出 | `events.streaming: true` + `session.on("assistant.message_delta")` | `includeSubAgentStreamingEvents` | 增量是 ephemeral；用 `messageId` 聚合；最终以 `assistant.message` 为准 |
| 注册工具 | `defineTool` + `tools.definitions`；运行中 `setTools` | `skipPermission`、`overridesBuiltInTool`、`defer` | handler 抛错时模型只看到通用失败；失败原因用 `resultType: "failure"` 返回 |
| 配置 MCP | `mcp.servers` | `type`、`command/args/env/workingDirectory` 或 `url/headers`、`tools`、`timeout` | 工具名 `<server>-<tool>`；过滤写 `mcp:<server>-<tool>` |
| 配置模型 | `model`、`inference.*`、`setModel`、`listModels` | `reasoningEffort`、`providers/models`、`github.capi` | BYOK 选择 ID 为 `provider/id`；凭据不持久化 |
| 结束会话（可恢复） | `session.disconnect()` / `await using` | — | 断开后对象不可再用；磁盘数据保留 |
| 删除会话（不可恢复） | `client.deleteSession(id)` | — | 删除不存在的会话会报错 |
| 关闭客户端 | `client.stop()` / `forceStop()` / `await using` | — | `stop()` 返回 `Error[]` 不抛；会话数据保留 |

---

## 本章源码索引

| 主题 | 源码（钉在 `bfdaceb`） |
|---|---|
| 公共导出 | [index.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts)；[extension.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts)；[package.json L12-L34](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L12-L34) |
| `CopilotClient` | [client.ts L982-L1149](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L982-L1149)、[L1209-L1384](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1384)、[L1551-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L2085)、[L2436-L3544](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L3544)、[L3613-L4529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3613-L4529) |
| `CopilotSession` | [session.ts L615-L1715](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L615-L1715)、[L3303-L3609](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3303-L3609) |
| 工具与权限 | [types.ts L676-L998](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676-L998)、[L1479-L1668](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1479-L1668)；[toolSet.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts) |
| 选项类型 | [types.ts L533-L672](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L533-L672)、[L2954-L3098](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2954-L3098)、[L3711-L4695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3711-L4695) |
| 其他类 | [host.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts)、[canvas.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/canvas.ts)、[decisions.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts)、[copilotRequestHandler.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts)、[sessionFsProvider.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sessionFsProvider.ts)、[workflow.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts) |
| 兼容层 | [optionsCompatibility.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts)、[generated/options-compatibility.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts) |
| 生成 RPC | published `@microsoft/copilot-sdk@2.0.3-preview.5` [dist/generated/rpc.js](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)（`createServerRpc` :5、`createInternalServerRpc` :1687、`createSessionRpc` :3883、`createInternalSessionRpc` :6562、`registerClientSessionApiHandlers` :7347、`registerClientGlobalApiHandlers` :7465） |
| 迁移 | [docs/v2-breaking-changes.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md) |

## 待确认问题

1. **生成 RPC 的稳定性**：2.0.3-preview.5 的 `rpc.js` 把每一个公共包装都标为 `@experimental`；哪些方法在正式版中会被视为稳定接口？（**Unknown**）
2. **`rpc.ts` 源文件缺失**：仓库镜像中没有 `nodejs/src/generated/rpc.ts`，本章所有生成类型（`Model`、`SandboxConfig`、`AutopilotOptions`、`PermissionDecisionContext`……）的字段细节只能从文档与 JS 注释推断。（**Unknown**，需对照发布包的 `.d.ts`）
3. **resume 时 `permissions.request` 恒为 true**（未传 `onRequest` 时）的运行时影响。（**Unknown**；**Inferred**：resume 时应总是显式提供 `onRequest`）
4. **`setForegroundSessionId`/`deleteSession` 的错误形态**：v2 文档称 runtime 改为返回 JSON-RPC 错误，而 SDK 仍检查 `success: false`；两种错误文本以哪个为准取决于 runtime 版本。（**Inferred**）
5. **`client.ping()` 返回的 `protocolVersion`** 在 protocol-4 runtime 上是否总是存在。（**Unknown**）
6. **`createSession` 的 JSDoc 位置**：源码中该注释被放在 `resolveToolFilterOptions` 前，发布包的 `.d.ts` 是否因此缺少 `createSession` 的文档。（**Unknown**）
7. **`listModels()` 缓存失效时机**：源码在连接断开时清空；切换 GitHub 身份或 BYOK 配置后是否需要重建客户端才能刷新。（**Inferred**：同一连接内缓存不会自动失效）
