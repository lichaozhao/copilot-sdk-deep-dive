# 附录 A：JSON-RPC 方法索引（RPC Method Index）

> **来源**：
> 1. 生成代码：`@microsoft/copilot-sdk@2.0.3-preview.5` 发布包的 `dist/generated/rpc.js`（与固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1` 的 `nodejs/src/generated/rpc.ts` 为同一快照；后者 2.6 MB，本研究环境无法完整抓取，因此以发布产物为准）。链接：<https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js>
> 2. 手写代码：固定 Commit 下 `nodejs/src/*.ts` 中直接调用 `connection.sendRequest("…")` 的方法（例如 `session.create`），以及 SDK 注册的 Runtime→SDK 回调（`onRequest` / `onNotification`）。
>
> **证据级别**：Verified（直接从代码提取方法名与 JSDoc 描述）。描述列保留 JSDoc 首段英文原文摘要（截断至 200 字符），以免翻译失真。
>
> **如何阅读**：
> - `createServerRpc` → `client.rpc.<namespace>.<method>()`：**服务器级**公开 RPC；
> - `createSessionRpc` → `session.rpc.<namespace>.<method>()`：**会话级**公开 RPC（SDK 自动注入 `sessionId`）；
> - `createInternalServerRpc` / `createInternalSessionRpc`：SDK 内部使用（例如 `connect` 握手），不属于稳定公开 API；
> - 生成的顶层命名空间几乎全部带 `/** @experimental */` 标注（见各章说明），生产使用请锁定版本；
> - 「行号」为 `dist/generated/rpc.js` 中调用所在行。

## 统计

| 来源 | 含义 | 方法数 |
|---|---|---|
| `createServerRpc` | client.rpc（公开） | 204 |
| `createSessionRpc` | session.rpc（公开） | 347 |
| `createInternalServerRpc` | 内部（SDK 私有） | 259 |
| `createInternalSessionRpc` | 内部（SDK 私有） | 97 |
| 生成代码合计（按 工厂×方法 去重） | | 907 |
| 生成代码中不同的方法名 | | 907 |
| 仅出现在手写 SDK 源码中的方法 | 见 §手写方法 | 13 |
| Runtime→SDK 回调方法（不同名称） | 见 §回调 | 53 |

## 手写方法（不在生成代码中）

这些方法由 `client.ts` / `session.ts` 等手写代码直接通过 `connection.sendRequest` 调用（包括跨行书写的调用），是 SDK 高层 API 的底层实现。

| 方法 | 调用位置（固定 Commit） |
|---|---|
| `auth.getStatus` | [client.ts:3938](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3938) |
| `session.autoImprove.executeEvaluator` | [session.ts:910](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L910) |
| `session.create` | [client.ts:2684](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684) |
| `session.delete` | [client.ts:4252](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4252) |
| `session.detach` | [client.ts:3562](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3562), [session.ts:3354](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3354) |
| `session.getForeground` | [client.ts:4421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4421) |
| `session.getLastId` | [client.ts:4203](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4203) |
| `session.getMessages` | [session.ts:3304](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3304), [session.ts:3318](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3318) |
| `session.getMetadata` | [client.ts:4350](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4350) |
| `session.list` | [client.ts:4310](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4310) |
| `session.resume` | [client.ts:3214](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3214) |
| `session.setForeground` | [client.ts:4444](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4444) |
| `status.get` | [client.ts:3929](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3929) |

SDK 发出的通知（notification，无返回值）：

| 方法 | 位置 | 说明 |
|---|---|---|
| `extension.initialized` | [client.ts:3042](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3042) | 扩展（`joinSession`）路径在初始化完成后通知 Runtime |

## 回调：Runtime → SDK 的请求与通知

SDK 在连接上注册这些处理器（包括跨行书写、带泛型参数的注册），Runtime 通过它们反向调用宿主：工具调用之外的交互、会话文件系统、模型请求拦截、令牌获取等。`dist rpc.js` 行号来自生成的 `registerClientSessionApiHandlers` / `registerClientGlobalApiHandlers`。

| 方法 | 类型 | 注册位置 |
|---|---|---|
| `autoModeSwitch.request` | request | [client.ts:5124](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5124) |
| `canvas.action.invoke` | request | dist rpc.js:7459 |
| `canvas.close` | request | dist rpc.js:7454 |
| `canvas.open` | request | dist rpc.js:7449 |
| `entraToken.getToken` | request | [entra.ts:22](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts#L22), dist rpc.js:7511 |
| `exitPlanMode.request` | request | [client.ts:5117](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5117) |
| `extensionLaunchProvider.resolve` | request | dist rpc.js:7471 |
| `gitHubTelemetry.event` | notification | dist rpc.js:7501 |
| `gitHubToken.getToken` | request | dist rpc.js:7506 |
| `hooks.invoke` | request | [client.ts:5257](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5257) |
| `host.authenticationCancelled` | notification | [client.ts:5237](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5237) |
| `host.exited` | notification | dist rpc.js:7466 |
| `host.materializeSession` | request | [client.ts:5195](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5195) |
| `host.sessionReleased` | notification | [client.ts:5244](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5244) |
| `host.validateAuthentication` | request | [client.ts:5198](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5198) |
| `hostPolicy.preCheck` | request | [client.ts:5304](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5304) |
| `installations.confirm` | request | [client.ts:5161](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5161), dist rpc.js:7521 |
| `llmInference.httpRequestChunk` | request | dist rpc.js:7496 |
| `llmInference.httpRequestStart` | request | dist rpc.js:7491 |
| `memoryStore.store` | request | [client.ts:5284](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5284) |
| `network.authenticateBasic` | request | [client.ts:5189](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5189), dist rpc.js:7486 |
| `network.authenticateNegotiate` | request | [client.ts:5180](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5180), dist rpc.js:7481 |
| `network.resolveProxy` | request | [client.ts:5171](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5171), dist rpc.js:7476 |
| `providerToken.getToken` | request | dist rpc.js:7348 |
| `session.event` | notification | [client.ts:5087](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5087) |
| `session.lifecycle` | notification | [client.ts:5091](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5091) |
| `sessionFs.appendFile` | request | dist rpc.js:7394 |
| `sessionFs.exists` | request | dist rpc.js:7399 |
| `sessionFs.mkdir` | request | dist rpc.js:7409 |
| `sessionFs.readFile` | request | dist rpc.js:7368 |
| `sessionFs.readFileBytes` | request | dist rpc.js:7373 |
| `sessionFs.readFileRange` | request | dist rpc.js:7378 |
| `sessionFs.readdir` | request | dist rpc.js:7414 |
| `sessionFs.readdirWithTypes` | request | dist rpc.js:7419 |
| `sessionFs.rename` | request | dist rpc.js:7429 |
| `sessionFs.rm` | request | dist rpc.js:7424 |
| `sessionFs.sqliteExists` | request | dist rpc.js:7444 |
| `sessionFs.sqliteQuery` | request | dist rpc.js:7434 |
| `sessionFs.sqliteTransaction` | request | dist rpc.js:7439 |
| `sessionFs.stat` | request | dist rpc.js:7404 |
| `sessionFs.writeFile` | request | dist rpc.js:7384 |
| `sessionFs.writeFileBytes` | request | dist rpc.js:7389 |
| `sessionManagement.create` | request | [client.ts:5270](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5270) |
| `shellAuthentication.cancel` | request | [client.ts:5109](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5109) |
| `shellAuthentication.request` | request | [client.ts:5101](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5101) |
| `skillProvider.list` | request | [client.ts:5265](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5265) |
| `skillProvider.read` | request | [client.ts:5336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5336) |
| `systemMessage.transform` | request | [client.ts:5132](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5132) |
| `tasks.cancel` | request | dist rpc.js:7363 |
| `uiThread.run` | request | dist rpc.js:7516 |
| `userInput.request` | request | [client.ts:5095](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5095) |
| `workflow.abort` | request | dist rpc.js:7358 |
| `workflow.execute` | request | dist rpc.js:7353 |

## createServerRpc — client.rpc（公开）

命名空间概览：`account`(5)、`agentRegistry`(1)、`agents`(6)、`azureMl`(11)、`catalog`(6)、`commands`(1)、`connectors`(4)、`contentExclusion`(1)、`contextBoard`(1)、`decisions`(1)、`environments`(3)、`extensions`(3)、`fetch`(5)、`hooks`(1)、`host`(6)、`instructions`(2)、`llmInference`(3)、`localModels`(11)、`logging`(4)、`lsp`(1)、`managedSettings`(7)、`mcp`(20)、`memories`(1)、`models`(3)、`network`(1)、`permissions`(3)、`ping`(1)、`plugins`(17)、`providers`(5)、`registerExtensionLaunchProvider`(1)、`runtime`(1)、`sandbox`(17)、`secrets`(3)、`sessionFs`(1)、`sessions`(27)、`shell`(1)、`skills`(15)、`taskAnalytics`(1)、`tools`(1)、`user`(2)

### `account`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `account.getAllUsers` | 339 | Gets all authenticated users available for account switching. |
| `account.getCurrentAuth` | 333 | Gets the currently active authentication credentials from the global auth manager. |
| `account.getQuota` | 327 | Gets Copilot quota usage for the current or opaquely selected authenticated user. |
| `account.login` | 347 | Validates and stores authentication credentials. When login is omitted, resolves the authenticated user from the token before persistence. |
| `account.logout` | 355 | Removes user authentication from keychain and persisted state. |

### `agentRegistry`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `agentRegistry.spawn` | 1628 | Spawns a managed-server child with the supplied configuration and returns a discriminated-union result. The caller (typically the CLI controller) is responsible for attaching to the spawned child and  |

### `agents`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `agents.createFile` | 1477 | Creates an agent file in the project or user agent directory without replacing an existing file. Returns validation and filesystem errors as author-visible outcomes. |
| `agents.discover` | 1485 | Discovers custom agents across user, project, plugin, and remote sources. |
| `agents.generateFileContent` | 1469 | Renders agent Markdown without writing a file. Omitted tools allow all tools; an empty list allows none. |
| `agents.getDiscoveryPaths` | 1493 | Returns the canonical directories where a client may create custom agents that the runtime will recognize, including ones that do not exist yet. Project directories become active once created. |
| `agents.listToolCategories` | 1461 | Lists the closed agent tool groups in canonical display order for agent-file authoring. |
| `agents.validateName` | 1455 | Checks whether an agent name produces a usable filename, without filesystem access. |

### `azureMl`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `azureMl.acquireFamily` | 1128 | Acquires a connection-owned model-family mutation lease across transfer, activation, registration, and cleanup. |
| `azureMl.cancel` | 1152 | Cancels a connection-owned download; the download call reports terminal cleanup separately. |
| `azureMl.catalog` | 1096 | Lists eligible Azure ML local models and redacted warnings before a chat session exists. |
| `azureMl.discard` | 1160 | Discards an inactive model version under the server-owned Azure ML library. |
| `azureMl.download` | 1120 | Downloads and verifies a connection-owned model version, returning only after placement and manifest publication. |
| `azureMl.hardware` | 1088 | Reads local graphics memory off the caller thread for on-device model eligibility. Does not start a model server, resolve credentials, or contact a model registry. |
| `azureMl.latest` | 1104 | Revalidates the newest eligible version of one Azure ML model family. |
| `azureMl.registration` | 1082 | Updates one managed model's persisted registration under its connection-owned Azure ML family lease. Captures prior rows for compensation, preserves unrelated configuration, and remains available afte |
| `azureMl.releaseFamily` | 1136 | Releases a connection-owned family lease after its active download and cleanup operations complete. |
| `azureMl.resolve` | 1112 | Resolves immutable artifact facts without returning signed access URLs. |
| `azureMl.status` | 1144 | Returns progress for an active download owned by this connection, or null after completion. |

### `catalog`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `catalog.getGeneratedFeed` | 1428 | Retrieves one generated feed by strategy and key, such as telemetry/popular, optionally filtered by trust tier. Requires catalog-feeds and catalog-search-credential-required, and uses the same authori |
| `catalog.getSavedFeed` | 1420 | Retrieves one saved feed by its opaque ID, optionally filtered by trust tier. Requires catalog-feeds and catalog-search-credential-required, and uses the same authority, credential policy, optional se |
| `catalog.planInstallFromReference` | 1444 | Plans installing the resource an Agent Finder materialisation reference pins, without writing files and whatever its kind. The runtime retrieves the descriptor once, only from its fixed Agent Finder a |
| `catalog.recommend` | 1412 | Requests the initial page of at most ten official-product recommendations for a complete task and product, bound to an existing attached local session. Requires catalog-recommend, catalog-search-sessi |
| `catalog.search` | 1404 | Requests a bounded catalog search. This host-implemented server method is available through SDK/TUI hosts; standalone and C-ABI runtimes whose host does not implement server-method dispatch return JSO |
| `catalog.select` | 1436 | Terminates one retained catalog selection group. A selected outcome returns the native host a fresh single-use candidate handle plus the original searchId for a later explicit mcp.planInstall call; no |

### `commands`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `commands.list` | 1504 | Lists well-known built-in slash commands without an active session. By default, commands that need session state, authentication, or a synced session are omitted. Editors and terminal hosts can reques |

### `connectors`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `connectors.getAccounts` | 1643 | Returns eligible accounts. |
| `connectors.getCapabilities` | 1637 | Returns feature availability. |
| `connectors.list` | 1651 | Lists entries for the selected account. |
| `connectors.refresh` | 1659 | Refreshes entries for the selected account. |

### `contentExclusion`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `contentExclusion.validatePolicies` | 1182 | Validates candidate content-exclusion policies and returns them normalized, without starting a session. This runs the same parser the runtime's own policy enforcement uses, so a host cannot accept a p |

### `contextBoard`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `contextBoard.getConsolidationPrompt` | 1513 | Returns the runtime-owned instructions for a rem-agent that consolidates a session context board. Hosts that launch a consolidation agent use this prompt rather than copy runtime instructions. |

### `decisions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `decisions.ask` | 1171 | Asks a decision model yes/no, pick-one, or rating questions about shared context and returns normalized probabilities. Sessionless, so a host can classify or route a request before any session exists. |

### `environments`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `environments.delete` | 1025 | Deletes a user-managed GitHub Mission Control environment. GitHub-managed environments cannot be deleted. Does not stop a running host, which may register again. |
| `environments.get` | 1017 | Gets safe discovery information for a GitHub Mission Control environment without requiring a running host. |
| `environments.list` | 1009 | Lists GitHub Mission Control environments visible to the authenticated identity. Does not require a running host and excludes host relay credentials. |

### `extensions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `extensions.disable` | 1368 | Persistently disables extension IDs for future sessions. Active sessions are unchanged; use session.extensions.disable to update them. |
| `extensions.discover` | 1356 | Discovers user and enabled installed-plugin extensions from persisted Copilot home state, including enablement preferences. Launch-scoped additional plugins are not included. |
| `extensions.enable` | 1362 | Persistently enables extension IDs for future sessions. Active sessions are unchanged; use session.extensions.enable to update them. |

### `fetch`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `fetch.cancel` | 1589 | Disposes an owned handle and cancels any pending send or read. Safe before send and after disposal. Unknown and foreign handles are unchanged. Closes an unread stream without draining its body. Incomp |
| `fetch.create` | 1565 | Allocates a connection-owned HTTP request handle without network work. SDK clients and extensions can use this API without CLI admission. Cancel abandoned handles; disconnect disposes all handles. |
| `fetch.read` | 1581 | Reads one connection-owned response byte range or EOF. Response chunks cross JSON-RPC as base64; prefer fetch.send with file mode for large bodies. Call only after fetch.send returns in stream mode, w |
| `fetch.resolveProxy` | 1597 | Reports the proxy routes fetch.send would use for a URL with the runtime's ambient proxy settings (process environment, the connection's resolveProxy callback, then OS static proxy, PAC, or WPAD). Ava |
| `fetch.send` | 1573 | Sends a connection-owned handle once, with a required responseMode. Available to all SDK clients and extensions. Stream returns headers immediately; fetch.read returns body chunks over JSON-RPC, or fe |

### `hooks`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `hooks.discover` | 1046 | Discovers hook actions enabled under server-side discovery settings from user, repository, plugin, and managed-policy sources. |

### `host`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `host.dispose` | 48 | Stops a listener owned by this SDK connection and joins its cleanup without deleting sessions. |
| `host.listSessions` | 32 | Reads the complete advertised live and dormant session catalog of an existing host owned by this connection. Does not start hosting, subscribe to sessions, or guarantee resumability. |
| `host.publishSession` | 16 | Publishes an attached resident session for this listener's lifetime without copying it. |
| `host.setSessionCreationPolicy` | 56 | Changes remote creation admission on a host owned by this SDK connection without disconnecting clients. Acknowledgement means subsequent admissions use the new policy; already-admitted creation may co |
| `host.start` | 40 | Starts a connection-owned AHP host with explicit localServer and/or githubEnvironment transports as a supervised SDK participant. |
| `host.unpublishSession` | 24 | Withdraws a live or dormant application publication from an owned live host and revokes AHP attachments without deleting local session history, worktrees, or ongoing work. Returns false when already a |

### `instructions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `instructions.discover` | 1379 | Discovers instruction sources across user, repository, and plugin sources. |
| `instructions.getDiscoveryPaths` | 1387 | Returns the canonical files and directories where a client may create custom instructions that the runtime will recognize, including ones that do not exist yet. Repository targets become active once c |

### `llmInference`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `llmInference.httpResponseChunk` | 1556 | Delivers a body byte range (or a terminal transport error) for an in-flight response, correlated by requestId. Set `end` true on the last chunk. When `error` is set the response terminates with a tran |
| `llmInference.httpResponseStart` | 1548 | Delivers the response head (status + headers) for an in-flight request, correlated by the requestId the runtime supplied in httpRequestStart. Must be called exactly once per request before any httpRes |
| `llmInference.setProvider` | 1540 | Registers an SDK client as the LLM inference callback provider. |

### `localModels`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `localModels.cancel` | 714 | Requests cancellation of this connection's setup job for the given catalog identifier. An identifier never grants access to another connection's jobs. |
| `localModels.cancelAll` | 718 | Cancels this connection's active setup jobs and waits for their cleanup. Removal jobs finish instead of stopping halfway through registration cleanup. |
| `localModels.configure` | 663 | Configures this SDK connection's local model manager. Runtime admission, credentials, jobs, files, progress, and cancellation remain connection-owned. A source session supplies live registration and s |
| `localModels.deleteModel` | 708 | Removes a managed model's live and saved registration and local files under the connection-owned family lease. Preserves files if registration cleanup cannot safely finish. |
| `localModels.dismissNotice` | 724 | Dismisses one notice from this connection's local model state. |
| `localModels.inspect` | 669 | Reads this connection's local model state without scanning files or contacting a registry. Does not expose another connection's jobs. |
| `localModels.prefetch` | 688 | Loads the local model catalog under the background policy without repeating a completed successful fetch for unchanged access. |
| `localModels.prepare` | 696 | Resolves current artifact access and resource requirements without changing the caller's descriptor or starting a download. |
| `localModels.refresh` | 684 | Scans this connection's model files and schedules a catalog refresh under its current preferences and runtime admission. |
| `localModels.setup` | 702 | Downloads, updates, or repairs a model through runtime-owned acquisition, registration, activation, and compensation. The connection-owned job can finish its saved registration after its source sessio |
| `localModels.watch` | 678 | Waits for a newer local model revision and returns current state plus unacknowledged host notifications. Only this SDK connection's manager is visible. Connection closure cancels the wait. |

### `logging`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `logging.file.close` | 755 | Flushes and closes the owned file logger, reporting flush errors even when closing succeeds. The identifier cannot be reused. |
| `logging.file.flush` | 749 | Waits for preceding writes to reach the owned file and reports writer failures. |
| `logging.file.open` | 737 | Opens the exact file target granted out of band to this SDK connection by its native host. Requests cannot select paths. The resource closes on disconnect. |
| `logging.file.write` | 743 | Appends a redacted record through the runtime logger. Await writes in order before flushing or closing. |

### `lsp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `lsp.list` | 1670 | Reads the process-wide language-server inventory for a working directory without starting servers. Uses the host configuration home and persisted workspace trust. |

### `managedSettings`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `managedSettings.clearCache` | 957 | Force-refreshes enterprise managed settings for every account: wipes the persistent server-policy cache (the whole `<cacheHome>/managed-settings` directory) and drops this runtime process's in-memory  |
| `managedSettings.compose` | 998 | Merges candidate managed-settings documents for the device, server, and policy-helper channels into the effective settings the runtime would enforce on this host, using the same precedence and composi |
| `managedSettings.permissions.evaluate` | 975 | Pure, sessionless evaluation of operations against a supplied permissionsContext. Performs no policy discovery, I/O, prompting, navigation, permission grants, or sandbox changes. Obtain the context fr |
| `managedSettings.read` | 953 | Discovers device-managed settings from production MDM and managed-file sources, validates them against the runtime-owned managed-settings schema, and returns the canonical JSON without requiring a ses |
| `managedSettings.resolve` | 965 | Resolves the effective enterprise managed settings without a session, from the device channel and, when an account is available, the account's server policy through the same per-account cache sessions |
| `managedSettings.schema` | 982 | Returns the managed-settings authoring JSON schema with descriptive `x-composition` annotations aligned with the shared settings-engine vocabulary. These annotations are not a complete runtime composi |
| `managedSettings.validate` | 990 | Validates a candidate managed-settings document the way the runtime validates delivered policy, without applying it. Reports errors that would reject the document, warnings for content the runtime ign |

### `mcp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `mcp.applyInstall` | 1296 | Consumes a retained prepared MCP operation once, revalidates its original authority, requests explicit human consent through installations.confirm on the original connection, then revalidates source a |
| `mcp.applyUninstall` | 1312 | Consumes the original owned-removal plan once and requests fresh exact human confirmation on its original connection. Drift is refused; unrelated manual configuration and shared OAuth credentials are  |
| `mcp.config.add` | 1212 | Adds an MCP server to user configuration. |
| `mcp.config.disable` | 1236 | Disables MCP servers in user configuration for new sessions. |
| `mcp.config.enable` | 1230 | Enables MCP servers in user configuration for new sessions. |
| `mcp.config.list` | 1206 | Lists MCP servers from user configuration. |
| `mcp.config.reload` | 1240 | Drops this runtime process's in-memory MCP server-definition cache so the next MCP config read observes disk. |
| `mcp.config.remove` | 1224 | Removes an MCP server from user configuration. |
| `mcp.config.update` | 1218 | Updates an MCP server in user configuration. |
| `mcp.discover` | 1272 | Discovers MCP servers from user, workspace, plugin, and builtin sources. |
| `mcp.installations.cancel` | 1346 | Requests cancellation of a known operation on its original connection, including before apply or confirmation. Already-started effects retain their transaction lease and report an honest terminal or r |
| `mcp.installations.list` | 1322 | Reads receipt-owned MCP inventory for the selected account and host without activating servers or reconstructing missing ownership. Configuration ownership does not prove session-specific usability. |
| `mcp.installations.recover` | 1330 | Reconciles already-confirmed durable MCP transactions, then inspects owned inventory. Does not replay apply or reconstruct deleted ownership metadata; unresolved or unsafe evidence remains an explicit |
| `mcp.installations.status` | 1338 | Inspects a known operation only on its original connection. Remains available after account or selected-session loss; does not acquire new authority or rebind an operation. |
| `mcp.planInstall` | 1280 | Requests a side-effect-free MCP install plan from a catalog candidate handle or a caller-supplied card. This host-implemented server method is available through SDK/TUI hosts; standalone and C-ABI run |
| `mcp.planUninstall` | 1304 | Prepares a read-only removal plan for an exact owned receipt under the selected existing session. Returns the original operation ID before confirmation; neither planning nor abandonment changes config |
| `mcp.prepareInstall` | 1288 | Consumes a bound catalogue plan and retains one exact fully resolved personal remote MCP operation requiring no supplied values or configured secrets. Returns its runtime operation ID and original exp |
| `mcp.secrets.delete` | 1257 | Deletes a legacy MCP configuration credential from the runtime-owned store. Installation-owned credentials require the installation APIs. |
| `mcp.secrets.deleteServer` | 1263 | Deletes legacy credentials indexed for an MCP server. Slash-named servers require MCP configuration removal to preserve shared credential ownership. |
| `mcp.secrets.save` | 1251 | Persists a legacy MCP configuration credential in the runtime-owned store. Returns the selected backend; storage and installation-ownership errors propagate. Installation-owned credentials require the |

### `memories`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `memories.import` | 581 | Validates semantic memory JSONL and stores records under the server's account and repository policy. Dry runs submit no records. |

### `models`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `models.getBuiltInCatalog` | 1063 | Returns the running runtime's complete catalog of well-known built-in model IDs without authentication or network access. |
| `models.list` | 1057 | Lists Copilot models available to the authenticated user. |
| `models.listTokenPriceUnits` | 1071 | Reports the unit of each model's published token prices: AI Credits or nano-AIU. Pair these units with models.list prices by model ID and use identical account-selection options for both calls. When o |

### `network`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `network.setProvider` | 1606 | Registers the calling SDK client's network callbacks, replacing any previous registration. With `resolveProxy`, the client decides the proxies for every request the runtime would otherwise route by am |

### `permissions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `permissions.extensionApprovals.grant` | 903 | Persists an eligible live plugin extension permission request for the user before the host answers that request normally. |
| `permissions.extensionApprovals.list` | 911 | Lists user-scoped plugin extension approvals across sessions. |
| `permissions.extensionApprovals.revoke` | 919 | Revokes one user-scoped plugin extension approval by extension and installation identity. |

### `ping`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `ping` | 1036 | Checks server responsiveness and returns protocol information. |

### `plugins`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `plugins.activate` | 142 | Runs the sessionStart hooks of one built-in plugin without a session, so that the plugin can do its host setup before the first turn. Settings and managed policy that turn off the plugin or its hooks  |
| `plugins.applyInstall` | 75 | Consumes one verified Agent Plugin installation plan, requests explicit human consent through installations.confirm on the original connection, then reacquires and verifies every file and registers th |
| `plugins.builtin.set` | 133 | Replaces this server's trusted built-in plugin directories while no sessions are active. |
| `plugins.disable` | 125 | Disables installed plugins for new sessions. |
| `plugins.enable` | 119 | Enables installed plugins for new sessions. |
| `plugins.install` | 91 | Installs a plugin from a marketplace, GitHub repo, URL, or local path. |
| `plugins.list` | 83 | Lists plugins installed in user/global state. |
| `plugins.marketplaces.add` | 166 | Registers a new marketplace from a source (owner/repo, URL, or local path). |
| `plugins.marketplaces.browse` | 182 | Lists plugins advertised by a registered marketplace. |
| `plugins.marketplaces.list` | 152 | Lists all registered marketplaces (defaults + user-added). |
| `plugins.marketplaces.migrateRetiredDefault` | 158 | Restores a retired default marketplace in the runtime's configured profile when a retained plugin install still needs it. Uses retained managed policy without fetching catalogs or policy. Returns the  |
| `plugins.marketplaces.refresh` | 190 | Re-fetches one or all registered marketplace catalogs. |
| `plugins.marketplaces.remove` | 174 | Removes a previously-registered marketplace. When the marketplace has dependent plugins and `force` is not set, the marketplace is left intact and the result lists the dependents so the caller can dec |
| `plugins.planInstall` | 67 | Plans installation of an Agent Plugin search candidate from its verified Agent Finder materialisation without writing files. Only candidates that carry a handle can be planned. The review shows only v |
| `plugins.uninstall` | 97 | Uninstalls an installed plugin. |
| `plugins.update` | 105 | Updates an installed plugin to its latest published version. |
| `plugins.updateAll` | 113 | Updates every installed plugin to its latest published version. |

### `providers`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `providers.config.addModel` | 651 | Adds a model to the server's saved provider configuration. This durable operation does not change any live session. |
| `providers.config.read` | 619 | Reads the server's saved provider settings and credential availability without returning secrets or activating models. |
| `providers.config.removeModel` | 643 | Removes one model from the server's saved provider configuration and removes its provider only when no saved models remain. This durable operation does not change any live session. |
| `providers.config.updateModel` | 635 | Updates one saved provider model without changing its sibling models. This durable operation does not change any live session. |
| `providers.config.updateProvider` | 627 | Updates shared connection settings for a saved provider while preserving its credentials and other sensitive fields. This durable operation does not change any live session. |

### `registerExtensionLaunchProvider`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `registerExtensionLaunchProvider` | 1394 | Registers the calling SDK client as the per-entrypoint extension launch provider. Call before creating any sessions. When omitted, the runtime uses its built-in extension launcher. |

### `runtime`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `runtime.shutdown` | 1520 | Gracefully shuts down an SDK-owned runtime. The response is sent only after cleanup completes; callers may then terminate the owned runtime process. |

### `sandbox`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `sandbox.getHostSupport` | 890 | Reports whether the host running this runtime can run the command sandbox, without starting a session or spawning a sandboxed command. |
| `sandbox.proxyCa.checkInstallationSupport` | 797 | Reports whether this runtime process can offer installing the sandbox credential-proxy certificate authority into OS trust. |
| `sandbox.proxyCa.checkRelevance` | 805 | Reports whether this sandbox configuration uses the credential proxy and can need certificate-authority setup. |
| `sandbox.proxyCa.create` | 821 | Creates the persistent certificate authority of the sandbox credential proxy if none is stored, without changing OS trust, and returns the path of its public certificate. Keeps an existing certificate |
| `sandbox.proxyCa.createForConfigDir` | 853 | Creates the selected Copilot profile's sandbox credential-proxy certificate authority if none exists. Returns its public certificate path without changes to OS trust. Keeps an existing certificate aut |
| `sandbox.proxyCa.decline` | 791 | Remembers a user's decline of the ordinary certificate-authority installation offer in this explicit host context. Changes no certificate or OS trust. Hosts must not call this when an offer was never  |
| `sandbox.proxyCa.getDeclined` | 785 | Reports whether the user declined the ordinary certificate-authority installation offer in this explicit host context. A stale certificate authority still needs a new consent decision. |
| `sandbox.proxyCa.getStatus` | 813 | Reports whether the persistent certificate authority of the sandbox credential proxy exists, whether OS trust includes it, and whether it must be rotated. Changes nothing. |
| `sandbox.proxyCa.getStatusForConfigDir` | 845 | Reports whether the selected Copilot profile's sandbox credential-proxy certificate authority exists, whether OS trust includes it, and whether it needs rotation. Changes nothing. |
| `sandbox.proxyCa.remove` | 883 | Removes the persistent certificate authority of the sandbox credential proxy from OS trust. Keeps the stored certificate authority. Can show an OS authentication prompt. Sandboxed clients that read on |
| `sandbox.proxyCa.removeForConfigDir` | 777 | Removes the stored certificate authority for the selected Copilot configuration directory from OS trust. Keeps the stored certificate authority. Can show an OS authentication prompt. The sandboxConfig |
| `sandbox.proxyCa.rotate` | 829 | Replaces the persistent certificate authority of the sandbox credential proxy with a new one for the current credential hosts. If OS trust included the old one, removes it and trusts the new one, whic |
| `sandbox.proxyCa.rotateForConfigDir` | 861 | Replaces the selected Copilot profile's sandbox credential-proxy certificate authority for its current credential hosts. If OS trust included the old certificate authority, removes it and trusts the r |
| `sandbox.proxyCa.rotateIfUntrusted` | 769 | Atomically replaces a stale stored certificate authority only if OS trust does not include it. Never trusts the replacement. Returns false when no certificate authority exists, it is current, or anoth |
| `sandbox.proxyCa.trust` | 837 | Adds the persistent certificate authority of the sandbox credential proxy to OS trust, so sandboxed clients that read only OS trust accept the proxy. Call create first. Refuses a certificate authority |
| `sandbox.proxyCa.trustCertificate` | 877 | Validates and adds a supplied credential-proxy CA certificate to OS trust. Device-management hosts can distribute a certificate file and explicitly permit its credential hosts. Includes the selected p |
| `sandbox.proxyCa.trustForConfigDir` | 869 | Adds the selected Copilot profile's sandbox credential-proxy certificate authority to OS trust. Call createForConfigDir first. Refuses a certificate authority that is not constrained to the current cr |

### `secrets`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `secrets.addFilterValues` | 592 | Registers secret values for best-effort redaction in session logs and exports while this client remains connected. Repeated adds are idempotent. Discouraged for runtime code: retain an owned secret re |
| `secrets.filter` | 608 | Redacts text or JSON with the runtime's process filter, including registered values and live environment sources. Requires COPILOT_ENABLE_SECRET_FILTERING=true in the runtime's environment, as for sec |
| `secrets.removeFilterValues` | 600 | Releases values previously added by this client. Repeated or unmatched removals are no-ops; other live registrations remain effective. Only remove values once they are reasonably unlikely to be logged |

### `sessionFs`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `sessionFs.setProvider` | 1531 | Registers an SDK client as the session filesystem provider. |

### `sessions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `sessions.bulkDelete` | 476 | Closes, deactivates, and deletes a set of sessions, returning the bytes freed per session. |
| `sessions.checkInUse` | 460 | Returns the subset of the supplied session IDs that are currently held by another running process. |
| `sessions.close` | 468 | Closes a session: emits shutdown, flushes pending events, releases the in-use lock, and disposes the active session. |
| `sessions.connect` | 390 | Connects to an existing remote session and exposes it as an SDK session. |
| `sessions.enrichMetadata` | 508 | Backfills missing summary and context fields on the supplied session metadata records. |
| `sessions.findByPrefix` | 430 | Resolves a UUID prefix to a unique session ID, if exactly one session matches. |
| `sessions.findByTaskId` | 422 | Finds the local session bound to a GitHub task ID, if any. |
| `sessions.fork` | 382 | Creates a new session by forking persisted history from an existing session. |
| `sessions.getClientMetadata` | 406 | Reads client-owned metadata for multiple persisted local sessions without opening them. Results preserve request order and report missing, corrupt, unsupported, or temporarily unavailable sessions ind |
| `sessions.getLastForContext` | 438 | Returns the most-relevant prior session for a given working-directory context. |
| `sessions.getRemoteControlStatus` | 570 | Returns the current state of the remote-control singleton, including the attached session id and frontend URL when active. |
| `sessions.getSizes` | 452 | Returns the on-disk byte size of each session's workspace directory. |
| `sessions.hasEvents` | 446 | Checks whether a local session's persisted event-log path exists, including an empty log, without opening the session or scanning the session catalog. Hosts use this to prefer an exact local session o |
| `sessions.import` | 366 | Validates semantic session JSONL and imports a new local session. Dry runs create no session. |
| `sessions.list` | 398 | Lists sessions, optionally filtered by source and working-directory context. Returned entries are discriminated by `isRemote`: local entries carry only the lightweight `LocalSessionMetadataValue` shap |
| `sessions.loadDeferredRepoHooks` | 524 | Loads previously-deferred repo-level hooks on the active session, returning queued startup prompts. |
| `sessions.open` | 374 | Creates or resumes a local session and returns the opened session ID. |
| `sessions.pruneOld` | 484 | Deletes sessions older than the given threshold, with optional dry-run and exclusion list. |
| `sessions.readPersistedEvents` | 414 | Reads a page of durable events directly from a local session's persisted journal without creating, resuming, or activating the session. The first read pins the currently opened journal generation and  |
| `sessions.releaseLock` | 500 | Releases the in-use lock held by this process for a session. |
| `sessions.reloadPluginHooks` | 516 | Reloads user, plugin, and (optionally) repo hooks on the active session. |
| `sessions.save` | 492 | Flushes a session's pending events to disk. |
| `sessions.setAdditionalPlugins` | 532 | Replaces the manager-wide additional plugins registered with the session manager. |
| `sessions.setRemoteControlSteering` | 556 | Patches the steering state of the active remote-control singleton. When remote control is off, this is a no-op and the off status is returned. Today only `enabled: true` is actionable on the underlyin |
| `sessions.startRemoteControl` | 540 | Attaches the runtime-managed remote-control singleton to a session, awaiting initial setup. If remote control is already attached to a different session, the singleton is transferred (preserving the u |
| `sessions.stopRemoteControl` | 564 | Stops the remote-control singleton. When `expectedSessionId` is provided and does not match the singleton's current `attachedSessionId`, the stop is rejected with `stopped: false` and the current stat |
| `sessions.transferRemoteControl` | 548 | Atomically rebinds the remote-control singleton to a different session, preserving the underlying Mission Control connection. When `expectedFromSessionId` is provided and does not match the singleton' |

### `shell`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `shell.buildInteractiveEnvironment` | 1617 | Filters the supplied host environment with the runtime's mandatory interactive-shell credential and telemetry exclusions, adds Git hardening, and removes any extra names the host supplies. An IDE term |

### `skills`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `skills.applyInstall` | 210 | Consumes one verified Skill installation plan, requests explicit human consent through installations.confirm on the original connection, then revalidates and installs the Skill disabled. |
| `skills.applyUninstall` | 269 | Consumes an owned Skill removal plan, requests explicit human consent through installations.confirm, refuses drift, and removes the exact owned files through quarantine. |
| `skills.config.setDisabledSkills` | 277 | Replaces the global list of disabled skills. |
| `skills.config.setSkillDisabled` | 283 | Atomically adds or removes one skill from the disabled list. |
| `skills.discover` | 292 | Discovers skills across global and project sources. |
| `skills.getDiscoveryPaths` | 300 | Returns the canonical directories where a client may create skills that the runtime will recognize, including ones that do not exist yet. Project directories become active once created. |
| `skills.installSource` | 308 | Installs a user-selected HTTPS or local skill file into personal or project storage, or registers a local discovery directory. This direct-source operation preserves source installation behavior; it d |
| `skills.installations.cancel` | 244 | Requests cancellation of a known Skill installation operation before commit. Already-started durable work requires recovery instead of silent replay. |
| `skills.installations.list` | 220 | Lists owned verified Agent Finder Skill installations for the selected existing session. Listing is never gated by the Skill-install feature flag. |
| `skills.installations.recover` | 228 | Reconciles interrupted owned Skill installation work for the selected existing session, then inspects owned inventory. Recovery is never gated by the Skill-install feature flag. |
| `skills.installations.setEnabled` | 252 | Atomically persists enablement for one owned Agent Finder Skill and reconciles the selected bound session. Enablement is installation-scoped by receipt identity and is never gated by the Skill-install |
| `skills.installations.status` | 236 | Inspects a known Skill installation operation on its original runtime connection. Status is never gated by the Skill-install feature flag. |
| `skills.planInstall` | 202 | Plans installation of a verified Agent Finder Skill candidate without writing files. The returned review is safe to present to a user and installing always leaves the Skill disabled until separately e |
| `skills.planUninstall` | 261 | Prepares a read-only removal plan for an owned verified Agent Finder Skill installation. Uninstall planning is never gated by the Skill-install feature flag. |
| `skills.removeSource` | 316 | Removes a directly installed local skill or unregisters a discovery directory without deleting its contents. Directory removal needs no skill inventory. Other targets return needs-inventory without mu |

### `taskAnalytics`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `taskAnalytics.classifyTrajectory` | 1683 | Classifies a recorded Copilot or ATIF trajectory using the runtime's production analytics pipeline. No conversation session is required or created, archived tools are never executed, and classificatio |

### `tools`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `tools.list` | 1193 | Lists built-in tools available for a model. |

### `user`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `user.settings.get` | 934 | Lists every known user setting from settings.json, each with its effective value, its default, and whether it is at the default — so settings the user has never set still appear with their default val |
| `user.settings.set` | 943 | Writes one or more user settings to settings.json, replacing each provided top-level key. A key whose value is null is removed. |

## createSessionRpc — session.rpc（公开）

命名空间概览：`session.abort`(1)、`session.accounts`(10)、`session.agent`(6)、`session.authProviders`(1)、`session.autopilotObjective`(2)、`session.cancelAllBackgroundAgents`(1)、`session.canvas`(5)、`session.commands`(6)、`session.completions`(2)、`session.connectors`(10)、`session.contentExclusion`(1)、`session.customizations`(1)、`session.debug`(1)、`session.diagnostics`(2)、`session.dynamicContext`(2)、`session.eventLog`(4)、`session.extensions`(7)、`session.featureFlags`(3)、`session.fleet`(1)、`session.gitHubAuth`(2)、`session.history`(11)、`session.instructions`(2)、`session.interruptMainTurn`(1)、`session.limitPrediction`(1)、`session.log`(1)、`session.lsp`(6)、`session.managedSettings`(6)、`session.management`(5)、`session.mcp`(38)、`session.memory`(1)、`session.metadata`(12)、`session.mode`(2)、`session.model`(9)、`session.name`(3)、`session.options`(1)、`session.permissions`(28)、`session.plan`(5)、`session.plugins`(17)、`session.provider`(7)、`session.providers`(6)、`session.queue`(12)、`session.quota`(3)、`session.remote`(3)、`session.sandbox`(8)、`session.schedule`(2)、`session.send`(1)、`session.sendMessages`(1)、`session.shell`(4)、`session.shutdown`(1)、`session.skills`(6)、`session.suspend`(1)、`session.tasks`(14)、`session.telemetry`(3)、`session.tools`(12)、`session.ui`(11)、`session.usage`(1)、`session.visibility`(2)、`session.workflow`(12)、`session.workspaces`(20)

### `session.abort`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.abort` | 4686 | Aborts the current agent turn. |

### `session.accounts`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.accounts.getActive` | 4745 | Gets the selected account and its credential-free identity metadata, including resolved Copilot user information when available. |
| `session.accounts.lastErrors` | 4751 | Gets validation errors from the most recent authentication attempt, not errors for a specific account. |
| `session.accounts.list` | 4739 | Lists signed-in accounts, including derived accounts. The active entry identifies the session's selected account. |
| `session.accounts.login.advance` | 4797 | Advance an in-flight login flow, optionally fulfilling an input-required step, and return the next step. |
| `session.accounts.login.begin` | 4789 | Begin an interactive login flow for a provider kind, optionally selecting how to authorize (`method`: `web` by default, or `device-code`), and return its opaque flow id and first step. |
| `session.accounts.login.cancel` | 4803 | Cancel an in-flight login flow and release its resources. |
| `session.accounts.login.list` | 4781 | Lists cached base identities reusable by a login provider, with the active identity first. Pass an accountId to login.begin to reuse an identity. |
| `session.accounts.logout` | 4765 | Logs out the specified account, or the active account when selectionId is omitted. |
| `session.accounts.setCredentials` | 4771 | Installs and persists a GitHub authentication token for the given host and login. This credential shape is specific to GitHub, not a general token setter for every authentication provider. |
| `session.accounts.switchActive` | 4757 | Switches the session's selected authentication to an available account. |

### `session.agent`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.agent.deselect` | 5301 | Clears the selected custom agent and returns the session to the default agent. |
| `session.agent.getCurrent` | 5289 | Gets the currently selected custom agent for the session. |
| `session.agent.list` | 5277 | Lists agents available to the session. Defaults to custom agents only; pass includeBuiltInAgents to include the effective built-in agents. |
| `session.agent.reload` | 5307 | Reloads custom agent definitions and returns the refreshed list. |
| `session.agent.select` | 5297 | Selects a custom agent for subsequent turns in the session. |
| `session.agent.setPrompt` | 5283 | Sets an in-memory authored prompt override for an available agent. For built-in agents, this replaces only the static base prompt while preserving runtime-owned dynamic prompt composition and behavior |

### `session.authProviders`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.authProviders.list` | 4813 | Lists authentication providers and whether this transport supports signing in with each. Availability is determined by the runtime; unavailable providers remain in the list. |

### `session.autopilotObjective`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.autopilotObjective.getState` | 5208 | Reads the current canonical autopilot objective state for this session. |
| `session.autopilotObjective.setStayInAutopilot` | 5214 | Sets whether completing or pausing this session's objective preserves autopilot mode. This in-memory preference defaults to true and must be reapplied when attaching a client. |

### `session.cancelAllBackgroundAgents`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.cancelAllBackgroundAgents` | 4704 | Cancels every running background agent (task-registry subagents plus sidekick agents) without interrupting the main agent loop. Stops attached background shells, including promoted shells, started by  |

### `session.canvas`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.canvas.action.invoke` | 4863 | Invokes an action on an open canvas instance. |
| `session.canvas.close` | 4853 | Closes an open canvas instance. |
| `session.canvas.list` | 4833 | Lists canvases declared for the session. |
| `session.canvas.listOpen` | 4839 | Lists currently open canvas instances for the live session. |
| `session.canvas.open` | 4847 | Opens or focuses a canvas instance. |

### `session.commands`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.commands.enqueue` | 5828 | Enqueues a slash command for FIFO processing on the local session. |
| `session.commands.execute` | 5820 | Executes a slash command synchronously and returns any error. |
| `session.commands.handlePendingCommand` | 5812 | Reports completion of a pending client-handled slash command. |
| `session.commands.invoke` | 5804 | Invokes a slash command in the session. |
| `session.commands.list` | 5796 | Lists slash commands available in the session. |
| `session.commands.respondToQueuedCommand` | 5836 | Reports whether the host actually executed a queued command and whether to continue processing. |

### `session.completions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.completions.getTriggerCharacters` | 5223 | Gets the characters that should trigger host-driven completions for the session. Empty disables host-driven completions (e.g. local sessions, or a relay host that does not advertise them). |
| `session.completions.request` | 5231 | Requests host-driven completion items for the current composer input. Returns an empty list when the host has no items or does not support completions. |

### `session.connectors`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.connectors.connect` | 5513 | Initiates an idempotent Connector connection request without opening a browser. Returns connected when the service is immediately authoritative, consent_required with a validated URL, or pending with  |
| `session.connectors.continueConnection` | 5529 | Continues a pending Connector connection with caller-supplied attempt, interval, and deadline bounds. The runtime never opens the returned consent URL. |
| `session.connectors.disconnect` | 5537 | Disconnects one Connector for the pinned opaque account selection, refreshes the authoritative catalog, and removes its session-owned MCP projection. |
| `session.connectors.getAccount` | 5483 | Returns the session account selection, or null. |
| `session.connectors.getCapabilities` | 5477 | Returns feature availability and bounded polling limits for the EXPERIMENTAL session connector API. This method never performs a Connector service request. |
| `session.connectors.getStatus` | 5489 | Returns authoritative session Connector state from current availability, pinned account selection, cached catalog, and live MCP projection without performing a Connector service request. |
| `session.connectors.list` | 5497 | Returns the cached Connector catalog for the pinned opaque account selection, fetching it only when this session has no cached catalog. |
| `session.connectors.reconcile` | 5545 | Reconciles the authoritative cached or freshly requested Connector catalog into the session Connector MCP projection and returns live status. |
| `session.connectors.reconnect` | 5521 | Re-initiates an idempotent Connector connection request without browser or UI effects, with the same typed outcomes as connect. |
| `session.connectors.refresh` | 5505 | Refreshes and validates the Connector catalog for the pinned opaque account selection. |

### `session.contentExclusion`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.contentExclusion.checkPaths` | 6280 | Checks local file system absolute paths within the session working directory against its content-exclusion policy. Results preserve input order. Unsupported paths/filesystems and unavailable policy ev |

### `session.customizations`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.customizations.reload` | 5255 | For local sessions, reconciles repository context and discovered instructions, plugins, skills, agents, hooks, MCP servers, and extensions after files appear or change under the working directory. Ind |

### `session.debug`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.debug.collectLogs` | 4824 | Collects a session debug log bundle into a local archive or staging directory. Logs are redacted by default; redaction can be configured per caller-provided diagnostic entry. The runtime includes sess |

### `session.diagnostics`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.diagnostics.configure` | 5460 | Patches configured session diagnostic sources without restarting their producers. Setting a source level to off clears its retained diagnostics and invalidates cursors selecting that source. |
| `session.diagnostics.read` | 5468 | Reads a bounded batch of retained session diagnostics for the selected sources. Records are never consumed and each reader advances independently through its opaque cursor. |

### `session.dynamicContext`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.dynamicContext.getConfig` | 5002 | Reads this session's context-board metadata, or null when absent or incomplete. Metadata is not a store capability. |
| `session.dynamicContext.setConfig` | 5008 | Sets this session's context-board metadata and its internal default-agent tool exclusion. Empty fields retain their existing semantics. This operation does not open the store. |

### `session.eventLog`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.eventLog.read` | 4452 | Reads a batch of session events from a cursor, optionally waiting for new events. Supports tail-first reads via `direction: backward`. |
| `session.eventLog.registerInterest` | 4466 | Registers consumer interest in an event type for runtime gating purposes. |
| `session.eventLog.releaseInterest` | 4474 | Releases a consumer's previously-registered interest in an event type. |
| `session.eventLog.tail` | 4458 | Returns a snapshot of the current tail cursor without consuming events. |

### `session.extensions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.extensions.disable` | 3910 | Disables an extension for the session and persists the preference when the session has a settings store. Hosts synchronizing effective membership should use extensions.reconcile instead. |
| `session.extensions.enable` | 3904 | Enables an extension for the session and persists the preference when the session has a settings store. Hosts synchronizing effective membership should use extensions.reconcile instead. |
| `session.extensions.getPolicy` | 3892 | Returns the runtime-derived standalone extension admission policy for the session's actual project and managed-settings context. enforcementVersion 1 means this runtime enforces strictPluginOnlyCustom |
| `session.extensions.list` | 3898 | Lists extensions discovered for the session and their current status. |
| `session.extensions.reconcile` | 3920 | Host-only reconciliation of authoritative session-effective extension membership and enablement. Refreshes runtime-owned discovery and preferences without persisting settings, installing plugins, or r |
| `session.extensions.reload` | 3914 | Reloads extension definitions and processes for the session. |
| `session.extensions.sendAttachmentsToMessage` | 3926 | Push attachments into the next user-message turn from an extension. The host should surface them as composer pills and forward them via the next session.send call. Callable only by extension-owned con |

### `session.featureFlags`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.featureFlags.configure` | 4977 | Configures the bound session's original feature service without changing its owner or assignment account. Explicit assignments disable online fetching. Configuration does not write user settings. Exte |
| `session.featureFlags.read` | 4985 | Reads the bound session's feature service and requested runtime evaluations. Omission of readiness options returns the current snapshot without waiting for online assignments. A revision barrier uses  |
| `session.featureFlags.update` | 4993 | Updates the original session feature service through its existing config merge, explicit unset, assignment replacement, and context operations. Changes apply in request field order and do not write se |

### `session.fleet`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.fleet.start` | 5266 | Starts fleet mode by submitting the fleet orchestration prompt to the session. |

### `session.gitHubAuth`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.gitHubAuth.getStatus` | 4720 | Gets authentication status and account metadata for the session. |
| `session.gitHubAuth.setCredentials` | 4728 | Updates the session's auth credentials used for outbound model and API requests. |

### `session.history`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.history.abortManualCompaction` | 6380 | Aborts any in-progress manual compaction on a local session. |
| `session.history.cancelBackgroundCompaction` | 6368 | Cancels any in-progress background compaction on a local session. |
| `session.history.clearContext` | 6394 | Clears the session's conversation history, keeping only system and developer messages, and seeds the fresh context window with a first user message. Must be called from inside a tool handler: the clea |
| `session.history.compact` | 6332 | Compacts the session history to reduce context usage. |
| `session.history.importConversation` | 6324 | Appends imported user messages, assistant messages, tool invocations, and tool results without running a model or executing tools. Validates the batch before appending, generates native event IDs and  |
| `session.history.listRewindPoints` | 6346 | Lists the user turns that the session can rewind to. Never rejects for a busy session: rewind reads need the session's file-change captures to be settled, so a session that still holds active work ans |
| `session.history.previewRewind` | 6354 | Previews the files that a conversation-and-files rewind would restore. |
| `session.history.rewind` | 6362 | Rewinds the session conversation, optionally restoring files changed by the discarded turns. Not crash-atomic: file restore and conversation truncation are separate stores, applied in that order, so a |
| `session.history.setCompactionConfig` | 6374 | Replaces this local session's compaction settings: the model, prompt and reasoning effort its automatic and manual compactions use. Each call replaces all three: an omitted field returns to its defaul |
| `session.history.summarizeForHandoff` | 6386 | Produces a markdown summary of the session's conversation context for hand-off scenarios. |
| `session.history.truncate` | 6340 | Truncates persisted session history to a specific event. |

### `session.instructions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.instructions.getSources` | 5240 | Gets instruction sources loaded for the session. |
| `session.instructions.reload` | 5246 | For local sessions, invalidates instruction discovery and the model-facing prompt, then returns freshly discovered sources. The updated prompt takes effect on the next turn. Remote sessions must reloa |

### `session.interruptMainTurn`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.interruptMainTurn` | 4696 | Interrupts the current main agent turn while leaving running background work (subagents, sidekicks, and promoted attached shells) alive. No-op when the main loop is not processing. |

### `session.limitPrediction`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.limitPrediction.predict` | 6524 | Predicts an AI-credit session limit for the session's resolved model. Returns an unavailable result instead of falling back when the current model is unresolved auto. |

### `session.log`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.log` | 6270 | Emits a user-visible session log event. |

### `session.lsp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.lsp.diagnose` | 5681 | Probes one configured language-server process under the session's effective LSP sandbox policy, then terminates the probe process. |
| `session.lsp.initialize` | 5653 | Loads the merged LSP configuration set for the session's working directory. |
| `session.lsp.list` | 5661 | Reads language-server configuration and diagnostics using the session's settings and active plugins. Explicit force reloads the files from disk. |
| `session.lsp.set` | 5687 | Persists a user-level language-server enable override in the session's configuration home. Reload configuration to apply it. |
| `session.lsp.start` | 5669 | Initializes and retains configured language servers under the session's effective LSP sandbox policy. The runtime owns client leases, callbacks, and process lifetime. |
| `session.lsp.stop` | 5673 | Stops the session's language-server clients without changing another session or the process-wide inventory. |

### `session.managedSettings`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.managedSettings.awaitApplied` | 5558 | Waits for the session's existing policy ingest and tracked applications. Preserves enforcement failures, detached event delivery, and resource replacement checks without starting a new fetch. |
| `session.managedSettings.awaitPublished` | 5562 | Waits only for the existing policy commit, not enforcement or MCP startup. This barrier permits extension admission without a policy enforcement cycle. Preserves errors and generation checks without s |
| `session.managedSettings.get` | 5568 | Waits for the live session's in-flight managed-settings application, then returns the retained effective snapshot used by runtime enforcement and by `session.managed_settings_resolved`. It does not pe |
| `session.managedSettings.getCurrentSnapshot` | 5554 | Reads the current retained managed-settings event payload without waiting for application or publication. Returns null when no snapshot exists. It does not fetch policy or alter startup ordering. |
| `session.managedSettings.recheckPolicyHelper` | 5580 | Runs a fresh Policy Helper evaluation for the live session's current account, registration, working directory, repository and client context, bypassing only a completed cached helper result for that e |
| `session.managedSettings.refresh` | 5574 | Re-reads device policy and fetches fresh managed settings for a live session. Waits for tracked policy application, including MCP, and returns the same snapshot type as session.managedSettings.get. On |

### `session.management`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.management.close` | 4540 | Closes a live opted-in session created by the caller or one of its descendants, preserving saved history and leaving descendants open. Requires the close capability to be enabled. Self, ancestors, sib |
| `session.management.configure` | 4508 | Updates opt-in session management policy live. Enabling the master enables all tools before applying individual overrides. Opt-in is scoped to the session's configuration directory. |
| `session.management.create` | 4532 | Asks the owning host to create and supervise a separate session, preserving permissions and model restrictions. Omitted model, reasoning effort, context tier and cwd inherit the caller's current value |
| `session.management.list` | 4516 | Lists other live, opted-in sessions in the same configuration directory. Requires the list tool to be enabled. |
| `session.management.message` | 4524 | Injects peer text into an opted-in session. Wakes an idle agent and safely queues delivery to a busy agent. Acceptance does not imply an answer or completed task. |

### `session.mcp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.mcp.apps.callTool` | 4374 | Call an MCP tool from an MCP App view (SEP-1865). Enforces the visibility check that prevents an app iframe from invoking model-only tools. Returns the standard MCP `CallToolResult`. |
| `session.mcp.apps.diagnose` | 4394 | Diagnose MCP Apps wiring for a specific MCP server. Reports the session capability, feature-flag state, advertised extension, and how many tools have `_meta.ui` populated. |
| `session.mcp.apps.getHostContext` | 4386 | Read the current host context advertised to MCP App guests. |
| `session.mcp.apps.listTools` | 4366 | List tools that an MCP App view is allowed to call (SEP-1865 visibility filter). Returns tools whose `_meta.ui.visibility` is unset (default `["model","app"]`) or includes `"app"`. |
| `session.mcp.apps.readResource` | 4358 | Fetch an MCP resource (typically a `ui://` MCP App bundle, per SEP-1865) from a connected server. Requires the `mcp-apps` session capability. |
| `session.mcp.apps.setHostContext` | 4380 | Replace the host context returned to MCP App guests on `ui/initialize`. Hosts use this to advertise theme, locale, or other metadata to the guest UI. |
| `session.mcp.callTool` | 4170 | Calls a session MCP tool with the existing server admission and tool permission checks. IDE calls require local host authority, including programmatic tools not exposed to the model. Returns null only |
| `session.mcp.cancelSamplingExecution` | 4228 | Cancels an in-flight MCP sampling execution by request ID. |
| `session.mcp.disable` | 4202 | Disables an MCP server for the session. |
| `session.mcp.enable` | 4196 | Enables an MCP server for the session. |
| `session.mcp.executeSampling` | 4220 | Runs an MCP sampling inference on behalf of an MCP server. |
| `session.mcp.getToolTokenBreakdown` | 4274 | Reports how many context tokens each MCP server's tool definitions cost, per server and per tool, for the session's current tool set. Costs are counted with the session's selected model, or with the r |
| `session.mcp.headers.handlePendingHeadersRefreshRequest` | 4347 | Responds to a pending MCP dynamic headers refresh request. Hosts that subscribe to `mcp.headers_refresh_required` use this to provide short-lived per-server headers or to indicate that no dynamic head |
| `session.mcp.ide.state` | 4161 | Returns the session-owned live IDE state, retained identity, and latest observed selection. It does not scan for IDEs or start a connection. |
| `session.mcp.isServerRunning` | 4268 | Checks whether a named MCP server is currently running on the session's host. |
| `session.mcp.list` | 4176 | Lists materialized MCP servers and their connection status. Cache misses may start and wait for MCP servers. |
| `session.mcp.listConfigured` | 4182 | Lists effective MCP configuration without starting, restarting, authenticating, or waiting for servers. An optional live observation is from an already materialized matching server; this is not a read |
| `session.mcp.listTools` | 4190 | Lists the tools exposed by a connected MCP server on this session's host. This performs a live `tools/list` request. Tool UI metadata is returned independently of whether MCP Apps rendering is enabled |
| `session.mcp.moveLoadingToBackground` | 4212 | Releases any turns waiting on an in-flight MCP load without cancelling the load, letting the agent proceed while MCP servers finish connecting in the background. No-op when no MCP load is in flight or |
| `session.mcp.oauth.authenticationStateChanged` | 4290 | Notifies the session that MCP OAuth authentication succeeded and updated credentials were persisted, so cached tool definitions can be refreshed. |
| `session.mcp.oauth.cancelLogin` | 4328 | Cancels the exact owned OAuth login issued to this original session requester, without clearing shared credentials. |
| `session.mcp.oauth.complete` | 4312 | Completes a runtime-managed MCP OAuth login after the authorization server redirects to a host-managed callback URL. |
| `session.mcp.oauth.handlePendingRequest` | 4284 | Resolves a pending MCP OAuth request with a host-provided token, cancellation, or a noninteractive runtime refresh handoff when the request advertises runtimeRefreshSupported. Acceptance resolves the  |
| `session.mcp.oauth.login` | 4306 | Starts OAuth authentication for a remote MCP server. Owned servers require the original one-use prepareLogin handle and exact installation ID; manual servers retain the existing direct login behaviour |
| `session.mcp.oauth.prepareLogin` | 4298 | Prepares an inert, expiring owned OAuth login bound to the original session requester and exact installation. Does not activate, connect, read credentials or open a browser. |
| `session.mcp.oauth.probe` | 4320 | Passively probes a configured remote MCP server to classify whether OAuth is required or a cached/override token is accepted. Does not start OAuth, emit pending OAuth requests, or mutate MCP connectio |
| `session.mcp.oauth.respond` | 4336 | Responds to a pending MCP OAuth authorization request by its request id. |
| `session.mcp.prompts.get` | 4440 | Get a prompt's messages from a connected MCP server (proxies MCP `prompts/get`). Content is preserved as opaque JSON. Does not send messages to the model, execute tools, or fetch referenced resources. |
| `session.mcp.prompts.list` | 4432 | Enumerate one page of prompts a connected MCP server exposes (proxies MCP `prompts/list`). Pass `cursor` to continue from a prior result's `nextCursor`. |
| `session.mcp.reload` | 4206 | Reloads MCP server connections for the session. |
| `session.mcp.removeGitHub` | 4242 | Removes the auto-managed `github` MCP server when present. |
| `session.mcp.resources.list` | 4413 | Enumerate one page of resources a connected MCP server exposes (proxies MCP `resources/list`). Pass `cursor` to continue from a prior result's `nextCursor`. |
| `session.mcp.resources.listTemplates` | 4421 | Enumerate one page of resource templates a connected MCP server exposes (proxies MCP `resources/templates/list`). Pass `cursor` to continue from a prior result's `nextCursor`. |
| `session.mcp.resources.read` | 4405 | Fetch an MCP resource from a connected server by URI (proxies MCP `resources/read`). |
| `session.mcp.restartServer` | 4254 | Restarts an individual MCP server on the live session (stops then starts). Omit `config` for a config-free restart-by-name of an already-configured server; supply `config` to restart with a replacemen |
| `session.mcp.setEnvValueMode` | 4236 | Sets how environment-variable values supplied to MCP servers are resolved (direct or indirect). |
| `session.mcp.startServer` | 4248 | Starts an individual MCP server on the live session. Omit `config` for a config-free start-by-name of an already-configured server (reuses the server's already-registered configuration); supply `confi |
| `session.mcp.stopServer` | 4260 | Stops one MCP server on the session's host. Omit transport for a generic stop by name. Set transport to local-http with serverName ide for endpoint-only cleanup. This cancels pending IDE initializatio |

### `session.memory`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.memory.importRecord` | 5785 | Imports one user-requested memory through the session's cloud memory service. Uses the session's credentials, repository, memory policy, permission checks, secret filtering, and telemetry. Returns con |

### `session.metadata`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.metadata.activity` | 6213 | Returns a snapshot of activity flags for the session. |
| `session.metadata.contextInfo` | 6221 | Returns the token breakdown for the session's current context window for a given model. |
| `session.metadata.getClientMetadata` | 6193 | Returns the client-owned string metadata persisted with this local session. The metadata is not included in model context, events, telemetry, snapshots, or remote exports. |
| `session.metadata.getContextAttribution` | 6227 | Returns the experimental per-source attribution breakdown of the session's current context window as a flat list of entries (skills, subagents, MCP servers, built-in tools, plugin rollups, system/tool |
| `session.metadata.getContextHeaviestMessages` | 6235 | Returns the largest individual messages currently in the session's context window, most-expensive first. Companion to `metadata.getContextAttribution`. Returns an empty list until the session has init |
| `session.metadata.getWorkingDirectoryContext` | 6181 | Reads repository context only when the session host permits local Git operations. |
| `session.metadata.isProcessing` | 6207 | Reports whether the local session is currently processing user/agent messages. |
| `session.metadata.recomputeContextTokens` | 6259 | Re-tokenizes the session's existing messages against a model and returns aggregate token totals. |
| `session.metadata.recordContextChange` | 6243 | Records a working-directory/git context change and emits a `session.context_changed` event. For a local session, a report whose `cwd` diverges from the session's current working directory is ignored ( |
| `session.metadata.setWorkingDirectory` | 6251 | Updates the session's working directory. For local sessions the target is validated first (an absolute path that exists on disk) and the permission primary directory is re-based; a rejected validation |
| `session.metadata.snapshot` | 6187 | Returns a snapshot of the session's identifying metadata, mode, agent, and remote info. |
| `session.metadata.updateClientMetadata` | 6201 | Atomically patches the client-owned string metadata persisted with this local session and returns the committed bag. |

### `session.mode`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.mode.get` | 5017 | Gets the current agent interaction mode. |
| `session.mode.set` | 5025 | Sets the current agent interaction mode. |

### `session.model`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.model.getCurrent` | 4086 | Gets the session's authoritative model snapshot, including the committed Auto preference and any newer unclaimed Auto preference waiting for a future user turn. |
| `session.model.getReasoningSummaries` | 4142 | Computes whether the session's current model shows reasoning summaries and how a host should present them: the default Ctrl+T visibility, reasoning headers, the hidden-summaries hint, and whether a pe |
| `session.model.list` | 4150 | Lists models available to this session using its own auth and integration context. Connected hosts (CLI TUI, GitHub App) should call this through the session client so remote sessions return the remot |
| `session.model.setAllowedModels` | 4126 | Replaces or clears the host-supplied model allowlist for a running session. |
| `session.model.setReasoningEffort` | 4134 | Updates the session's reasoning effort without changing the selected model. |
| `session.model.startupAdmission` | 4094 | Reads the session's cached startup model state without fetching a catalog or resolving credentials. An interactive host can claim the one-time enablement prompt after applying its startup configuratio |
| `session.model.switchAutoTier` | 4110 | Requests an Auto preference change without changing the session's selected model. The latest unclaimed request wins; the runtime commits it only after a later prompt using the `auto` model mints a usa |
| `session.model.switchFusionTier` | 4118 | Requests a Copilot Fusion tier without changing the session's selected model, naming the tier as the CLI's `--fusion-tier` does. The runtime resolves the tier to the Auto routing preference it stands  |
| `session.model.switchTo` | 4102 | Switches the session to a model and optional reasoning configuration. |

### `session.name`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.name.get` | 4063 | Gets the session's friendly name. |
| `session.name.set` | 4069 | Sets the session's friendly name. |
| `session.name.setAuto` | 4077 | Persists an auto-generated session summary as the session's name when no user-set name exists. |

### `session.options`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.options.update` | 5644 | Patches the genuinely-mutable subset of session options. |

### `session.permissions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.permissions.additionalDirectories.list` | 6063 | Returns the session's model-facing additional directory ledger, separate from its tool-access grants. |
| `session.permissions.clearResumeEscalation` | 6047 | Clears, in memory only, the allow-all and assisted-approval posture that resuming the session restored from its history. No permission event is recorded, so a later resume restores the user's choice a |
| `session.permissions.configure` | 5955 | Replaces selected session permission fields, including rules, paths, URLs, exclusions, allow-all flags, user-authored judge instructions, bounded host-supplied advisory judge context, owner-authentica |
| `session.permissions.folderTrust.addSessionTrusted` | 6150 | Trusts the session's current working directory without changing the saved trusted-folders list. The path must match the current directory, so a stale confirmation cannot trust a different workspace. R |
| `session.permissions.folderTrust.addTrusted` | 6158 | Adds a folder to the user's trusted folders list. |
| `session.permissions.folderTrust.isTrusted` | 6142 | Reports whether a folder is trusted according to the user's folder trust state. |
| `session.permissions.getAllowAll` | 6011 | Reads effective escalation and the original launch baseline from the session permission owner. |
| `session.permissions.getCapabilities` | 5997 | Returns the approval modes currently available under the session's feature and managed permission policy. This read does not change permissions; mutations must still check their authoritative result b |
| `session.permissions.getMode` | 5991 | Returns the current permission mode for the session. |
| `session.permissions.getRequired` | 6025 | Reads whether permission prompts must produce session events after pending original-host permission updates settle. Hosts use this authoritative state before a temporary permission provider takes owne |
| `session.permissions.handlePendingPermissionRequest` | 5963 | Provides a decision for a pending tool permission request. |
| `session.permissions.locations.addToolApproval` | 6131 | Persists a tool approval for a permission location and applies its rules to this session's live permission service. |
| `session.permissions.locations.apply` | 6123 | Applies persisted location-scoped tool approvals and allowed directories for a working directory to this session's permission service. |
| `session.permissions.locations.resolve` | 6115 | Resolves the permission location key and type for a working directory. |
| `session.permissions.managedReviewRequired` | 6019 | Checks whether the session's current managed policy requires review of a permission request. |
| `session.permissions.modifyRules` | 6005 | Adds or removes session-scoped or location-scoped permission rules. |
| `session.permissions.notifyPromptShown` | 6055 | Notifies the runtime that a permission prompt UI has been shown to the user. |
| `session.permissions.paths.add` | 6080 | Adds a directory to the session's allow-list and activates conventional skill and agent definitions under it. |
| `session.permissions.paths.isPathWithinAllowedDirectories` | 6096 | Reports whether a path falls within any of the session's allowed directories. |
| `session.permissions.paths.isPathWithinWorkspace` | 6104 | Reports whether a path falls within the session's workspace (primary) directory. |
| `session.permissions.paths.list` | 6072 | Returns the session's recursive directory grants, exact session-approved paths, and primary working directory. |
| `session.permissions.paths.updatePrimary` | 6088 | Updates the session's primary working directory used by the permission policy. |
| `session.permissions.pendingRequests` | 5969 | Reconstructs the set of pending tool permission requests from the session's event history. |
| `session.permissions.resetSessionApprovals` | 6041 | Clears session-scoped tool approvals and, for full resets, exact session-approved paths. |
| `session.permissions.setApproveAll` | 5977 | Enables or disables automatic approval of tool permission requests for the session. |
| `session.permissions.setMode` | 5985 | Sets the permission mode for the session. `manual` follows the normal approval flow, `assisted` attaches LLM safety recommendations, and `allow-all` automatically approves permission requests. The res |
| `session.permissions.setRequired` | 6033 | Sets a direct host requirement for permission events, or registers and releases a connection-scoped provider without overriding later host controls. |
| `session.permissions.urls.setUnrestrictedMode` | 6169 | Toggles the runtime's URL-permission policy between unrestricted and restricted modes. |

### `session.plan`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.plan.delete` | 5044 | Deletes the session plan file from the workspace. |
| `session.plan.read` | 5034 | Reads the session plan file from the workspace. |
| `session.plan.readSqlTodos` | 5050 | Reads todo rows from the session SQL database for plan rendering. |
| `session.plan.readSqlTodosWithDependencies` | 5056 | Reads todo rows AND dependency edges from the session SQL database for structured progress UI. Same defensive behavior as readSqlTodos — returns empty arrays when the database, tables, or columns aren |
| `session.plan.update` | 5040 | Writes new content to the session plan file. |

### `session.plugins`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.plugins.checkUpdate` | 4040 | Compares an installed plugin version with its cached marketplace catalog. Never fetches or refreshes the checkout. |
| `session.plugins.disable` | 3969 | Disables installed plugins when permitted by the live session's retained managed policy. |
| `session.plugins.enable` | 3963 | Enables installed plugins when permitted by the live session's retained managed policy. |
| `session.plugins.getDefaults` | 4032 | Reads Team and managed soft plugin defaults for the live session. Does not install plugins or persist user preferences. |
| `session.plugins.install` | 3943 | Installs a plugin using the live session's authoritative account, working directory, and retained managed policy. |
| `session.plugins.list` | 3935 | Lists globally installed, live, built-in, and enterprise-managed desired plugins using the live session's authoritative account, working directory, and retained managed policy. |
| `session.plugins.marketplaces.add` | 3985 | Adds a marketplace when permitted by the live session's retained managed policy. |
| `session.plugins.marketplaces.browse` | 4001 | Browses a marketplace resolved through the live session's working directory and retained managed policy. |
| `session.plugins.marketplaces.checkUpdate` | 4025 | Probes a configured marketplace's revision without refreshing or creating its cached checkout. |
| `session.plugins.marketplaces.list` | 3977 | Lists registered and enterprise-managed desired marketplaces using the live session's retained policy. |
| `session.plugins.marketplaces.refresh` | 4009 | Refreshes marketplaces resolved through the live session's working directory and retained managed policy. |
| `session.plugins.marketplaces.remove` | 3993 | Removes a marketplace when permitted by the live session's retained managed policy. |
| `session.plugins.marketplaces.search` | 4017 | Searches all configured plugin marketplaces using the session's authoritative configuration, credentials, working directory, and managed policy. Returns installation state and partial errors. This is  |
| `session.plugins.reload` | 4046 | Reloads the session's plugin set, refreshing MCP servers, custom agents, hooks, and skills cache so SDK-driven changes via `server.plugins.*` take effect immediately. |
| `session.plugins.retryManaged` | 4054 | Installs or updates the plugins the session's managed settings require now, without waiting for the next automatic attempt after a failure, then reloads plugins. Reports progress and failures with the |
| `session.plugins.uninstall` | 3949 | Uninstalls a plugin when permitted by the live session's retained managed policy. |
| `session.plugins.update` | 3957 | Updates an installed plugin using the live session's authoritative account, working directory, and retained managed policy. |

### `session.provider`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.provider.add` | 5599 | Adds BYOK providers and/or models to the session's registry at runtime, extending the additive registry built from the session's `providers`/`models` options. Both fields are optional, so a call may a |
| `session.provider.getEndpoint` | 5591 | Returns the provider endpoint and credentials the session is currently configured to talk to, so the caller can make inference calls directly against the same backend the session uses. |
| `session.provider.getStatus` | 5625 | Returns credential-free provider configuration status for the selected model. This does not validate provider credentials or contact the provider. |
| `session.provider.sync` | 5619 | Atomically updates the session's BYOK provider and model registry by applying the supplied snapshot, replacing existing entries, updating models, or removing entries absent from the snapshot. |
| `session.provider.updateModel` | 5611 | Updates one model in this session's BYOK registry without replacing sibling models or unrelated provider registrations. |
| `session.provider.updateProvider` | 5605 | Updates one provider's connection settings in this session's BYOK registry while preserving its saved credential and sibling models. |
| `session.provider.withdraw` | 5633 | Withdraws named host-managed models from the session's BYOK registry, leaving every other entry untouched. The scoped counterpart to `provider.sync`: a snapshot can only describe entries the caller kn |

### `session.providers`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.providers.discover` | 4557 | Discovers reachable instances using an adapter from this session's effective provider catalog and provider-specific discovery input. |
| `session.providers.getCatalog` | 4549 | Returns adapter definitions and supported operations in this session's effective provider catalog, without running discovery. Does not list provider instances or select inference models. |
| `session.providers.getStatus` | 4565 | Gets current health and version information for a discovered model-provider instance. |
| `session.providers.models.diagnose` | 4591 | Reads current cached provider-model availability under the session's allowed-model policy. Does not fetch a catalog or change registration, selection, or configuration. |
| `session.providers.models.list` | 4575 | Lists models installed or otherwise available from a discovered model-provider instance. |
| `session.providers.models.prepareConfiguration` | 4583 | Translates a discovered model into the provider and model configuration needed to use it, and reports whether each is already registered in this session. Prepares only: it registers nothing, writes no |

### `session.queue`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.queue.appendSteering` | 6451 | Atomically appends text and attachments to an unchanged, unconsumed local steering message. Returns updated=false if delivery or withdrawal already claimed the message. |
| `session.queue.clear` | 6483 | Clears all pending queued items on the local session. |
| `session.queue.duplicateAt` | 6459 | Duplicates an addressable queued item immediately after its source. |
| `session.queue.insertAt` | 6419 | Inserts a new queued message at a public visible position. |
| `session.queue.moveItem` | 6411 | Moves an addressable queued item to a public visible position. |
| `session.queue.pendingItems` | 6403 | Returns the local session's pending user-facing queued items and steering messages. |
| `session.queue.removeAt` | 6427 | Removes an addressable queued item by its stable id. |
| `session.queue.removeMostRecent` | 6479 | Removes the most recently queued user-facing item (LIFO). |
| `session.queue.sendNow` | 6473 | Moves an addressable queued message into the live turn's steering lane. |
| `session.queue.setDrainPaused` | 6465 | Acquires or releases the queued-lane drain pause. |
| `session.queue.updateText` | 6435 | Updates the text of an addressable single-message queue item. |
| `session.queue.withdrawMessage` | 6443 | Atomically withdraws an unchanged user message of a local session: from the queued or steering lane while unconsumed, or from the running turn it started while the model has not answered it and nothin |

### `session.quota`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.quota.get` | 6501 | Gets the session's current quota and account projection without making a network request. |
| `session.quota.refresh` | 6507 | Refreshes the session's provider model catalog bypassing its cache, folds quota snapshots into session state, and returns the updated projection. Failures leave the last known quota intact. |
| `session.quota.takeWarnings` | 6513 | Returns and clears the session's pending quota warnings. Reading or refreshing quota does not drain warnings. |

### `session.remote`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.remote.disable` | 4489 | Disables remote session export and steering. |
| `session.remote.enable` | 4485 | Enables remote session export or steering. |
| `session.remote.notifySteerableChanged` | 4497 | Persists a remote-steerability change emitted by the host as a session event. |

### `session.sandbox`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.sandbox.disableForSession` | 4655 | Disables sandboxing for the remainder of the current session and approves the referenced pending sandbox-bypass permission request. The request is rejected unless the exact request is still pending an |
| `session.sandbox.ensureEnforcementAvailable` | 4667 | Checks fresh sandbox admission against the session's existing enforcement owner. |
| `session.sandbox.getCredentialSuggestions` | 4647 | Lists possible secret-bearing environment variables available to new sandboxed shells that are not already covered by credential masking. Uses local name rules and known-provider host suggestions, nev |
| `session.sandbox.getEnforcementStatus` | 4627 | Returns whether managed policy requires sandbox enforcement and whether an enforcement failure has permanently blocked the session. |
| `session.sandbox.getRemoteMcpEgress` | 4675 | Resolves endpoint-specific egress under the session sandbox and retains the original proxy lease. |
| `session.sandbox.getState` | 4633 | Reads authoritative effective sandbox policy, source attribution and temporary choices for one live session. |
| `session.sandbox.grantPathForRequest` | 4663 | Adds the path offered by a pending sandbox escalation permission request's sandboxPathGrant to the session's sandbox policy and approves the request, so the blocked operation re-runs inside the sandbo |
| `session.sandbox.resetSessionChoices` | 4641 | Clears temporary sandbox choices for one session and adopts the supplied preference under the current managed policy. |

### `session.schedule`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.schedule.list` | 6550 | Lists the session's currently active scheduled prompts. |
| `session.schedule.stop` | 6558 | Removes a scheduled prompt by id. |

### `session.send`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.send` | 4609 | Sends a user message to the session and returns its message ID. |

### `session.sendMessages`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.sendMessages` | 4619 | Sends zero or more user messages to the session in a single turn and returns their message IDs. All provided messages are appended to the conversation in order, then exactly one agent turn runs over t |

### `session.shell`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.shell.cancelUserRequested` | 6315 | Cancels a user-requested shell command by request ID. |
| `session.shell.exec` | 6291 | Starts a shell command, returning an RPC error if it cannot be spawned. The command runs as the leader of its own process group (POSIX) or in a dedicated job object (Windows), so a forced termination  |
| `session.shell.executeUserRequested` | 6307 | Executes a user-requested shell command through the session runtime. |
| `session.shell.kill` | 6299 | Sends a signal to a shell process previously started via "shell.exec". The signal targets the command's whole process group (POSIX) or job object (Windows), so descendants still in that group are sign |

### `session.shutdown`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.shutdown` | 4712 | Shuts down the session and persists its final state. Awaits any deferred sessionEnd hooks before resolving so user-supplied hook scripts complete before the runtime tears down. |

### `session.skills`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.skills.disable` | 5439 | Disables a skill for the session. |
| `session.skills.enable` | 5433 | Enables a skill for the session. |
| `session.skills.ensureLoaded` | 5449 | Ensures the session's skill definitions have been loaded from disk. |
| `session.skills.getInvoked` | 5427 | Returns the skills that have been invoked during this session. |
| `session.skills.list` | 5421 | Lists skills available to the session. |
| `session.skills.reload` | 5445 | Reloads skill definitions for the session. |

### `session.suspend`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.suspend` | 4599 | Suspends the session while preserving persisted state for later resume. |

### `session.tasks`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.tasks.cancel` | 5396 | Cancels a background task. |
| `session.tasks.getCurrentPromotable` | 5374 | Returns the first sync-waiting task that can currently be promoted to background mode. |
| `session.tasks.getProgress` | 5360 | Returns progress information for a background task by ID. |
| `session.tasks.list` | 5324 | Lists background tasks tracked by the session. |
| `session.tasks.promoteCurrentToBackground` | 5388 | Atomically promotes the first promotable sync-waiting task to background mode and returns it. |
| `session.tasks.promoteToBackground` | 5382 | Promotes an eligible synchronously-waited task so it continues running in the background. |
| `session.tasks.readOutput` | 5368 | Reads a detached shell task's output after a cursor, optionally waiting for new output or for the shell to finish. |
| `session.tasks.refresh` | 5346 | Refreshes metadata for any detached background shells the runtime knows about. |
| `session.tasks.register` | 5332 | Registers a client-owned task, or reclaims an orphaned task belonging to the same extension principal. |
| `session.tasks.remove` | 5404 | Removes a completed or cancelled background task from tracking. |
| `session.tasks.sendMessage` | 5412 | Sends a message to a background agent task. |
| `session.tasks.startAgent` | 5318 | Starts a background agent task in the session. |
| `session.tasks.update` | 5340 | Publishes generic progress or a terminal outcome for a client-owned task. |
| `session.tasks.waitForPending` | 5352 | Waits for all in-flight background tasks and any follow-up turns to settle. |

### `session.telemetry`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.telemetry.getEngagementId` | 5845 | Gets the telemetry engagement ID currently associated with the session, when available. |
| `session.telemetry.reload` | 5849 | Reloads local OpenTelemetry settings from this session's configuration directory. Retains runtime overrides, managed policy precedence, and the session's credential identity. Returns after the exporte |
| `session.telemetry.setFeatureOverrides` | 5855 | Sets feature override key/value pairs to attach to subsequent telemetry events for the session. |

### `session.tools`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.tools.execute` | 5698 | Executes one tool from the session's currently offered tool set through the native invocation pipeline. |
| `session.tools.getBuiltinAgentFlagOverrides` | 5712 | Returns the session-latched flags for built-in agent availability without filtering disabled agents. |
| `session.tools.getBuiltinDescriptors` | 5706 | Returns the Rust-owned built-in tool descriptors used to construct the session's offered tool set. |
| `session.tools.getCurrentMetadata` | 5752 | Returns lightweight metadata for the session's currently initialized tools. |
| `session.tools.getSubagentSettings` | 5766 | Returns the session's live subagent settings override, or the current persisted user settings when no override is active. Returns null in subagents when no settings block exists; defaults, model inher |
| `session.tools.handlePendingToolCall` | 5728 | Provides the result for a pending external tool call. |
| `session.tools.initializeAndValidate` | 5746 | Resolves, builds, and validates the runtime tool list for the session. |
| `session.tools.listPendingRequests` | 5740 | Lists the external tool calls of the session and its sub-agents that are still waiting for session.tools.handlePendingToolCall. |
| `session.tools.reportProgress` | 5734 | Reports progress for a pending external tool call as a tool.execution_progress event on its tool call. An empty message, or progress for an unknown or already completed request, is ignored. |
| `session.tools.set` | 5760 | Atomically replaces the complete externally implemented tool list supplied by the calling connection. Built-in, MCP/plugin, extension-discovered, subagent, and tools supplied by other connections rema |
| `session.tools.taskCompleteEventData` | 5720 | Projects a completed task_complete tool call into its label-safe session event payload. |
| `session.tools.updateSubagentSettings` | 5774 | Replaces the current session's complete live subagent settings override; nested fields are not merged. The override takes precedence over persisted user settings until cleared. Persisted user settings |

### `session.ui`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.ui.elicitation` | 5880 | Requests structured input from a UI-capable client. |
| `session.ui.ephemeralQuery` | 5872 | Runs a transient no-tools model query against the current conversation context. |
| `session.ui.handlePendingAutoModeSwitch` | 5912 | Resolves a pending `auto_mode_switch.requested` event with the user's accept/decline decision. |
| `session.ui.handlePendingElicitation` | 5888 | Provides the user response for a pending elicitation request. |
| `session.ui.handlePendingExitPlanMode` | 5928 | Resolves a pending `exit_plan_mode.requested` event with the user's response. |
| `session.ui.handlePendingSampling` | 5904 | Resolves a pending `sampling.requested` event with a sampling result, or rejects it. |
| `session.ui.handlePendingSessionLimitsExhausted` | 5920 | Resolves a pending `session_limits_exhausted.requested` event with the user's selected limit action. |
| `session.ui.handlePendingUserInput` | 5896 | Resolves a pending `user_input.requested` event with the user's response. |
| `session.ui.registerDirectAutoModeSwitchHandler` | 5936 | Registers an in-process handler for auto-mode-switch requests so the server bridge skips dispatch. Set `autoModeRecovery` to also handle Auto recovery consent offers. |
| `session.ui.snapshot` | 5864 | Reads transient prompts and native service state for an attached conversation view. |
| `session.ui.unregisterDirectAutoModeSwitchHandler` | 5944 | Unregisters a previously-registered in-process auto-mode-switch handler by its opaque handle. |

### `session.usage`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.usage.getMetrics` | 6492 | Gets accumulated usage metrics for the session. |

### `session.visibility`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.visibility.get` | 6533 | Returns the session's current Mission Control sharing status and shareable GitHub URL. Reflects whether the synced session is visible to repository readers ("repo") or restricted to its creator and co |
| `session.visibility.set` | 6541 | Sets the session's Mission Control sharing status, controlling whether the synced session is visible to repository readers. Returns the effective status and shareable GitHub URL after the change. |

### `session.workflow`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.workflow.agent` | 4947 | Runs one dynamic-workflow-scoped subagent and returns its result. |
| `session.workflow.cancel` | 4923 | Requests cancellation of a dynamic workflow run and returns its run envelope. |
| `session.workflow.getRun` | 4891 | Gets the current or settled envelope for a dynamic workflow run. |
| `session.workflow.getRunDetail` | 4907 | Gets durable and live observability detail for one dynamic workflow run. |
| `session.workflow.getRunProgress` | 4915 | Pages durable progress for one dynamic workflow run. |
| `session.workflow.journal.get` | 4957 | Reads a memoized dynamic workflow journal entry. |
| `session.workflow.journal.put` | 4965 | Stores a memoized dynamic workflow journal entry. |
| `session.workflow.listRuns` | 4899 | Lists durable dynamic workflow runs for this session in creation order. |
| `session.workflow.log` | 4939 | Records a batch of ordered dynamic workflow progress lines. |
| `session.workflow.pause` | 4931 | Pauses a running dynamic workflow and returns its settled run envelope. |
| `session.workflow.resume` | 4883 | Resumes a dynamic workflow run using its persisted name, arguments, journal, and accounting. |
| `session.workflow.run` | 4875 | Runs a registered dynamic workflow by name at the top level. |

### `session.workspaces`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.workspaces.addSummary` | 5149 | Adds a compaction summary checkpoint to the local session workspace. |
| `session.workspaces.autopilotObjectiveExists` | 5183 | Checks whether the local session workspace has an autopilot objective state file. |
| `session.workspaces.createDirectory` | 5115 | Creates a directory in the session workspace files directory. |
| `session.workspaces.createFile` | 5101 | Creates or overwrites a file in the session workspace files directory. |
| `session.workspaces.deleteAutopilotObjective` | 5177 | Deletes the autopilot objective state file from the local session workspace. |
| `session.workspaces.diff` | 5199 | Computes a diff for the session workspace. Never rejects for a busy session: a `session`-mode diff that cannot read the session's file-change captures falls back to an unstaged git diff with `isFallba |
| `session.workspaces.ensure` | 5081 | Ensures a local session workspace exists and returns it. |
| `session.workspaces.getWorkspace` | 5065 | Gets current workspace metadata for the session. |
| `session.workspaces.listCheckpoints` | 5133 | Lists workspace checkpoints in chronological order. |
| `session.workspaces.listFiles` | 5087 | Lists files stored in the session workspace files directory. |
| `session.workspaces.readAutopilotObjective` | 5163 | Reads the autopilot objective state file from the local session workspace. |
| `session.workspaces.readCheckpoint` | 5141 | Reads the content of a workspace checkpoint by number. |
| `session.workspaces.readFile` | 5095 | Reads a file from the session workspace files directory. |
| `session.workspaces.removePath` | 5121 | Removes a file or directory from the session workspace files directory. |
| `session.workspaces.renamePath` | 5127 | Renames a file or directory within the session workspace files directory. |
| `session.workspaces.saveLargePaste` | 5191 | Saves pasted content as a UTF-8 file in the session workspace. |
| `session.workspaces.statFile` | 5109 | Returns metadata for a file or directory in the session workspace files directory. |
| `session.workspaces.truncateSummaries` | 5157 | Truncates local workspace compaction summaries after a rollback. |
| `session.workspaces.updateMetadata` | 5073 | Updates workspace metadata for a local session and returns the refreshed workspace. |
| `session.workspaces.writeAutopilotObjective` | 5171 | Writes the autopilot objective state file in the local session workspace. |

## createInternalServerRpc — 内部（SDK 私有）

命名空间概览：`account`(13)、`acp`(2)、`agentRegistry`(3)、`agents`(5)、`ahp`(16)、`cafeMetrics`(5)、`cloudTasks`(9)、`connect`(1)、`featureFlags`(3)、`feedback`(3)、`git`(30)、`gitHubFetch`(4)、`gitHubOwners`(3)、`gitHubRelease`(7)、`gitHubRepository`(3)、`globalState`(3)、`host`(10)、`instructions`(3)、`managedSettings`(11)、`mcp`(15)、`mcpSource`(1)、`memories`(1)、`permissions`(3)、`persistence`(1)、`plugins`(5)、`providersSource`(1)、`remoteHosts`(12)、`repo`(4)、`runtime`(1)、`sandbox`(27)、`secrets`(1)、`sessions`(17)、`settings`(2)、`skills`(4)、`tools`(1)、`user`(29)

### `account`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `account.describeAuthInfo` | 2013 | Renders the sign-in banner and the one-line account description the runtime uses for an authentication identity. The runtime words these in several places for its own callers, so a host that announces |
| `account.deviceCodeLogin.advance` | 1992 | Awaits device authorization or answers a previous plaintext-storage request. Never saves plaintext without a later explicit decision. Rejects another connection's flow and a changed original account o |
| `account.deviceCodeLogin.begin` | 1984 | Starts device authorization through the original account owner without creating a session. The calling connection owns the flow; connection teardown cancels polling and pending persistence. |
| `account.deviceCodeLogin.cancel` | 2004 | Cancels this connection's device authorization flow and discards any pending plaintext-storage decision. |
| `account.deviceCodeLogin.openBrowser` | 1998 | Opens the verification URL for a device authorization flow owned by this connection. |
| `account.getGistSupport` | 2021 | Reports whether the supplied identity can create gists. Gists are unavailable on GitHub Enterprise Cloud with data residency, and to Enterprise Managed Users on github.com, so a host that offers gist  |
| `account.getGitHubApiUrlIfAuthenticated` | 1974 | Returns the active account's GitHub API URL when its current credential is usable, or null when no authenticated credential exists. Resolves credentials through the original account owner. |
| `account.getHostUrl` | 2051 | Resolves the base URL of the GitHub host from its configured names, normalizing a bare hostname into an `https://` URL and falling back to the public github.com host when neither name is set. Unlike ` |
| `account.getRelayBootstrapConfig` | 1968 | Resolves relay endpoints through the original account owner before any session exists. Requires a usable GitHub credential and preserves the owner's captured environment. |
| `account.getTokenEnvVar` | 2035 | Names the environment variable supplying a classic personal access token, if one is set. A classic token cannot be upgraded in place, so a host that finds one should tell the user which variable to un |
| `account.getWebUrl` | 2029 | Resolves a path on the identity's GitHub host into an absolute URL. A bound host can instead select its live credential owner with authOwnerId; this form rejects extensions, foreign owners, and a simu |
| `account.loginProcess` | 1962 | Runs a connection-owned interactive account login through the original process authentication handle, preserving device and browser flows, policy, persistence, and cancellation. |
| `account.subscribeCopilotFree` | 2043 | Enrolls the supplied identity in Copilot Free. A host offers this when a signed-in user has no Copilot subscription, so that signing up does not mean leaving for a browser. The runtime resolves the id |

### `acp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `acp.serve` | 3864 | Serves ACP through the original trusted SDK host's engine until its transport ends. Closes ACP sessions before completion. Refuses other peers and unrelated engines. |
| `acp.shutdown` | 3868 | Stops the original trusted SDK host's ACP transport and waits for its sessions to close. |

### `agentRegistry`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `agentRegistry.ensureDir` | 3637 | Creates the local agent registry with mode 0700. Requires a trusted SDK host or runtime-direct caller. |
| `agentRegistry.listEntries` | 3653 | Lists live local agents without connection credentials. Only stale entries are removed; dead-pid entries remain on disk. Requires a trusted SDK host or runtime-direct caller. |
| `agentRegistry.removeEntry` | 3645 | Removes a local agent entry. An absent entry succeeds. Requires a trusted SDK host or runtime-direct caller. |

### `agents`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `agents.customAgentInitialModelDecision` | 3517 | Resolves the model a custom agent asks for against the models actually available, and answers both the model to switch to and the warning a user should see when the agent's preference cannot be met. A |
| `agents.getAvailableBuiltins` | 3493 | Lists the shipped agents a client should offer right now, filtered by the feature flags it passes. `getBuiltins` names every agent the runtime knows about; some of those are gated, so a client renderi |
| `agents.getBuiltinDefinition` | 3501 | Loads one shipped agent's YAML definition, for a client that needs what the agent declares rather than only its name. `getBuiltins` reports which names have a definition to load: a name outside its `y |
| `agents.getBuiltinListingDefinition` | 3509 | Projects one shipped agent the way a picker lists it, reading only the metadata at the head of the definition file and stopping before the prompt body. `getBuiltinDefinition` answers the whole definit |
| `agents.getBuiltins` | 3485 | Lists the agents this runtime ships, by name. A consumer separating shipped agents from ones the user or a plugin authored should compare against these names rather than against `AgentInfo.source`: an |

### `ahp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `ahp.connectionLogs.close` | 2573 | Flushes and closes an owned connection log. The log lifetime is independent of relay authentication and retries. |
| `ahp.connectionLogs.flush` | 2567 | Waits for an owned connection log's admitted writes to reach its file. |
| `ahp.connectionLogs.open` | 2555 | Opens a redacted diagnostic log owned by this admitted SDK connection, before any relay authentication starts. |
| `ahp.connectionLogs.write` | 2561 | Appends diagnostic text through the runtime's live secret filter to an owned connection log. |
| `ahp.connections.attachSession` | 2492 | Attaches a runtime-owned SDK session facade to a session on the caller's outgoing AHP connection. Session state, history, approvals, and turn lifetimes stay in the runtime. Read session.remote.readPro |
| `ahp.connections.authenticate` | 2530 | Authenticates pending protected resources with this connection's renewable account-bound credential. Reports failures per resource. |
| `ahp.connections.connect` | 2506 | Connects and initializes an owned outgoing AHP connection. Connection errors remain in the returned state. |
| `ahp.connections.create` | 2481 | Creates an inert outgoing AHP connection owned by this admitted SDK connection. Uses its existing original auth owner and never accepts a setup bearer. |
| `ahp.connections.createSession` | 2459 | Creates a session at the remote AHP source and returns its refreshed catalog state. This does not create a local SDK attachment. |
| `ahp.connections.detachSession` | 2498 | Releases the caller's AHP session facade, settles pending requests, and releases its subscription without disposing the host session. |
| `ahp.connections.dispose` | 2544 | Disposes an owned outgoing connection, cancels its protocol work, and releases its subscriptions. |
| `ahp.connections.disposeSession` | 2473 | Disposes a session at the remote source for every attached client. This is not a local SDK detach. |
| `ahp.connections.readEvents` | 2538 | Waits for the next connection-owned event batch. Only one reader may wait at a time. Disposal releases the waiter. |
| `ahp.connections.reconnect` | 2514 | Reconnects the same outgoing client and restores its active subscriptions. |
| `ahp.connections.refresh` | 2522 | Refreshes the outgoing connection's session catalog. |
| `ahp.connections.selectSession` | 2467 | Selects a source catalog session without subscribing to its complete state. A null summary means no session matched. |

### `cafeMetrics`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `cafeMetrics.recordCliReady` | 3843 | Records only the first interactive CLI readiness observation in this process. Invalid durations produce no sample. Requires the private trusted CLI host capability. |
| `cafeMetrics.recordResumeResult` | 3849 | Records one terminal resume result. Does nothing before startup. Requires the private trusted CLI host capability. |
| `cafeMetrics.resolveAdmission` | 3837 | Resolves release eligibility once from the immutable release lookup shared with auto-update. Requires the private trusted CLI host capability. |
| `cafeMetrics.shutdown` | 3855 | Stops recording and drains within one 1.5-second deadline. flushOnly sends at most one batch without stopping recording. Requires the private trusted CLI host capability. |
| `cafeMetrics.start` | 3829 | Starts anonymous CAFE metrics for this process. The runtime selects the endpoint from COPILOT_CAFE_METRICS_URL or this connection's original auth owner. Offline and unsupported platforms refuse startu |

### `cloudTasks`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `cloudTasks.create` | 3754 | Starts a cloud coding-agent task, the remote run whose record `cloudTasks.get` later reads. Answered above any session because the task it creates is not a background task inside one. Hosts other than |
| `cloudTasks.delete` | 3762 | Deletes one cloud coding-agent task, the remote run `cloudTasks.create` started. The deletion is a soft one: the service withdraws the task from its listings rather than destroying the record, so a ho |
| `cloudTasks.get` | 3770 | Reads one cloud coding-agent task from the Copilot API. This is the task a cloud agent runs on a host's behalf, not a background task inside a session, so it is answered above any session and the `tas |
| `cloudTasks.getSession` | 3778 | Reads a Mission Control session to resolve its environment and connection target. SDK hosts and ACP clients use this before attaching to a cloud session. The runtime resolves the credential and endpoi |
| `cloudTasks.getSessionLogs` | 3786 | Reads the logs a cloud coding-agent session produced, from the Copilot API. Answered above any session, for the same reason as `cloudTasks.get`: the session being asked about runs remotely and has no  |
| `cloudTasks.getSessionReplay` | 3794 | Reconstructs the session a cloud coding-agent task recorded, by reading that task's events and ordering them for replay. Answered above any session, for the same reason as `cloudTasks.get`: the sessio |
| `cloudTasks.getSharingStatus` | 3802 | Reads whether one cloud coding-agent task is shared, from the Mission Control service. Answered above any session, for the same reason as `cloudTasks.get`: the task is a remote record with no local co |
| `cloudTasks.resolveTaskId` | 3818 | Finds the session a caller should open for one cloud coding-agent task. A task identifier alone does not say what to open: the run may already exist locally, it may exist only in the cloud, or it may  |
| `cloudTasks.setSharingStatus` | 3810 | Changes whether one cloud coding-agent task is shared, through the Mission Control service, and reports the status the task carries afterwards. The companion to `cloudTasks.getSharingStatus` and answe |

### `connect`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `connect` | 3301 | Performs the SDK server connection handshake and validates the optional connection token. Marked internal because this is JSON-RPC transport plumbing invoked automatically by an SDK client's own `conn |

### `featureFlags`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `featureFlags.listMetadata` | 3195 | Lists every feature flag this runtime declares, with the population each one is declared for, its experimental description, and the online-experiment flag it maps to. This is the static catalog: it de |
| `featureFlags.resolve` | 3203 | Computes static feature flags from the supplied population and overrides without changing runtime state or verifying audience membership. Starts from declared availability, then applies direct feature |
| `featureFlags.resolveStartupGates` | 3189 | Resolves named gates against this installation's cached online-experiment assignment, for the account the runtime is already authenticated as. Unlike `featureFlags.resolve`, which layers static availa |

### `feedback`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `feedback.upload.cancel` | 2835 | Requests cancellation of the owner-bound upload. Local archive remains available; remote cancellation is best effort, not erasure. |
| `feedback.upload.read` | 2827 | Reads connection-owned local upload progress, optionally waiting for a changed revision. Terminal outcomes return immediately. Canceling a read does not cancel the upload. |
| `feedback.upload.start` | 2819 | Starts the single saved desktop archive upload authorized at native host launch after fresh affirmative consent. Only its launch-bound owner may call this method; no file path, token, or destination i |

### `git`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `git.branchExists` | 2252 | Checks whether a local branch exists. |
| `git.branchName` | 2220 | Reads the checked-out branch name, returning an empty string on detached HEAD. |
| `git.changeCounts` | 2244 | Counts staged, unstaged, and untracked changes without submodule changes. |
| `git.commitAll` | 2260 | Stages all checkout changes and creates a commit, with normal Git hooks enabled. |
| `git.createAndPushBranch` | 2414 | Creates a branch at HEAD and pushes it with upstream tracking to the selected remote. |
| `git.createIssueWorktree` | 2388 | Creates or reuses an issue worktree. |
| `git.createPullRequestWorktree` | 2380 | Creates or reuses a pull request worktree after fetching its ref. |
| `git.createWorktree` | 2276 | Creates or reuses a named worktree without changing the source checkout. |
| `git.createWorktreeFromBase` | 2372 | Creates a worktree with collision suffixes and default-branch fallback when requested. |
| `git.currentBranch` | 2308 | Reads the branch identity, including detached@ followed by the short commit hash on detached HEAD. |
| `git.currentBranchRemote` | 2422 | Reads the remote that the branch checked out in a working tree tracks, as `branch.<name>.remote` configures it. Reports `origin` rather than failing whenever there is no tracking configuration to read |
| `git.defaultBranch` | 2316 | Resolves the default branch of a repository remote. |
| `git.detectRemoteHosts` | 2324 | Classifies repository remotes as GitHub or Azure DevOps, with an explicit no-root fallback. |
| `git.diff` | 2430 | Computes the unstaged diff of the entire Git working tree containing cwd, including untracked files. Uses the runtime's existing Git diff implementation without requiring a live model session. Reposit |
| `git.diffChanges` | 2396 | Collects bounded checkout diffs, optionally ignoring whitespace-only edits. |
| `git.findRoot` | 2292 | Discovers a repository root, optionally resolving linked worktrees to the main checkout. |
| `git.findRootChecked` | 2300 | Discovers a root without masking Git access or policy errors; a non-repository returns null. |
| `git.inheritWorktreeTrust` | 2402 | Carries persisted trust from a main repository root to a worktree. A trusted subdirectory never grants trust for the full repository. |
| `git.isValidBranchName` | 2356 | Checks whether Git accepts a branch name. |
| `git.moveWorktreeChanges` | 2364 | Creates a worktree and moves local changes, preserving stash recovery and submodule diagnostics. |
| `git.readHeadFile` | 2268 | Reads file content from HEAD with a five-megabyte output limit. |
| `git.remoteUrl` | 2236 | Reads a named remote's URL, defaulting to origin. |
| `git.remotes` | 2228 | Lists configured remote names. |
| `git.reposFromRemotes` | 2446 | Lists the GitHub repositories a working tree's remotes point at, one entry per distinct repository, so a caller can resolve a base and head repository without parsing remote URLs itself. When several  |
| `git.repositoryIdentifier` | 2332 | Reads the repository identifier and forge host for a checkout. |
| `git.switchBranch` | 2408 | Switches the checkout to an existing local branch. |
| `git.workingDirectoryContext` | 2438 | Collects the repository context of a working directory in one call: working tree root, repository identifier and host, current branch, and the HEAD and base commits. Every repository field is omitted  |
| `git.workingTreeStatus` | 2340 | Reads checkout status, preserving failures unless clean fallback is explicitly requested. |
| `git.worktreeChangeSummary` | 2348 | Summarizes checkout changes with a caller-selected file limit. |
| `git.worktreeNameAvailable` | 2284 | Checks both branch and target-directory collisions using the worktree path template. |

### `gitHubFetch`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `gitHubFetch.allocateRequestId` | 3662 | Registers one authenticated GitHub API request before it starts, so cancellation can name the operation. Each request claims its id once. Refused for extensions. |
| `gitHubFetch.cancel` | 3686 | Cancels a registered GitHub request. False means the id is no longer registered. Uses the same runtime request registry as request and executeOperation. Refused for extensions. |
| `gitHubFetch.executeOperation` | 3678 | Executes a named GitHub or Copilot job operation. The runtime derives its URL, headers, retry policy, and credential. sessionId selects session auth; omission selects process auth. A bound host connec |
| `gitHubFetch.request` | 3670 | Calls the GitHub API with session credentials, or process credentials when sessionId is absent. A bound host can select its existing auth handle with authOwnerId. The URL must match that identity's AP |

### `gitHubOwners`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `gitHubOwners.cancel` | 3617 | Abandons an owner listing started with the given request id. Answers `canceled: true` while a listing with that id is running. Answers `canceled: false` when the id was never registered, was registere |
| `gitHubOwners.list` | 3609 | Lists the logins the authenticated user may act as — their own account first, then the organizations they belong to — by asking the GitHub API under the supplied credential. No credential travels in t |
| `gitHubOwners.nextRequestId` | 3601 | Registers a cancellable owner listing and returns its request id. Separate from `gitHubOwners.list` so the id exists before the listing starts: a caller that abandons the listing the moment it begins  |

### `gitHubRelease`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `gitHubRelease.abandonRequest` | 3703 | Retires an unused allocation that this caller will never dispatch. Only an unclaimed id on this connection with no active guard is eligible. Active, foreign, unknown and previously retired ids return  |
| `gitHubRelease.allocateRequestId` | 3695 | Allocates a connection-owned request id before a release lookup, snapshot, or asset download starts. Use the id to cancel that operation. A snapshot retains its allocation until disposal or connection |
| `gitHubRelease.cancel` | 3727 | Cancels an allocated operation on this connection. For a snapshot, disposal also waits for its owned lookup and retires its credential authority. It does not delete completed caller-owned downloads. A |
| `gitHubRelease.downloadAsset` | 3735 | Streams a published Copilot release asset to a private file and computes its SHA-256. The URL must name an HTTPS release download in a supported repository. A snapshotRequestId retains that snapshot's |
| `gitHubRelease.getDownloadProgress` | 3743 | Reports how many bytes a running `gitHubRelease.downloadAsset` has written, for a progress display. The runtime sends no progress notification for a download, so a host polls this while the download r |
| `gitHubRelease.getSnapshot` | 3719 | Loads one immutable release snapshot for an update client or SDK host. The runtime retains the original credential source and resolves it for each request. Calls with the same allocated request id and |
| `gitHubRelease.lookup` | 3711 | Looks up a published release or release list. A bound host connection uses its original auth source. Other SDK callers keep the existing authInfo path. The runtime resolves credentials for each reques |

### `gitHubRepository`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `gitHubRepository.atPath` | 3576 | Resolves the GitHub repository that owns a working-tree path by reading the selected git remote configured for it, preferring `origin`. Returns a null `repository` when the path is inside a git workin |
| `gitHubRepository.getById` | 3584 | Resolves the owner and name of a GitHub repository from its numeric repository id, by asking the GitHub API under the supplied credential. Returns a null `repository` when the id names nothing the cre |
| `gitHubRepository.lookupBranchPullRequest` | 3592 | Finds the pull request a branch is open against, searching every repository in `baseRepositories` so a fork's branch finds the pull request it opened upstream. A candidate is discarded unless `headOwn |

### `globalState`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `globalState.load` | 3526 | Reads the host's machine-wide state: which plugins are installed and the one-off flags and timestamps that record what the user has already been shown or migrated. This is the state that outlives a si |
| `globalState.loadForConfigDir` | 3534 | Reads the host's machine-wide state exactly as `globalState.load` does, but from a caller-supplied configuration directory instead of the one the server resolved for itself. Use this when a consumer s |
| `globalState.writeKey` | 3540 | Records one top-level key in the host's machine-wide state, the counterpart to `globalState.load`. A host calls this to remember that it has shown an onboarding step, asked a one-off question, or comp |

### `host`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `host.authenticate` | 1748 | Validates a decrypted admission credential through the owning application, only for its supervised custom-authentication participant. |
| `host.cancelAuthentication` | 1756 | Cancels a supervised participant's pending admission validation. |
| `host.createSession` | 1714 | Requests app-owned materialization over the owning SDK participant. |
| `host.credentials` | 1706 | Runs the admitted CLI host's private credential lifecycle protocol. The runtime retains each transaction and its displaced registration. Callback admission uses the original connection in this same en |
| `host.getAuthenticationCredentials` | 1740 | Resolves the host account credential without applying Mission Control transport policy, only for its supervised GitHub hosting participant. |
| `host.getConfiguration` | 1734 | Returns listener settings only to the supervised hosting participant over its SDK connection. |
| `host.getEnvironmentCredentials` | 1728 | Resolves current authenticated credentials and remote-control policy only for the runtime-owned Mission Control hosting participant. |
| `host.getOrCreateComputeId` | 1698 | Reads or atomically creates the stable compute UUID used by hosted environments in the selected canonical settings document. Preserves concurrent edits and refuses malformed files or identities. |
| `host.ready` | 1764 | Reports a supervised hosting participant's bound AHP endpoint after its SDK handshake. |
| `host.releaseSession` | 1722 | Releases app ownership retention after AHP detaches. |

### `instructions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `instructions.clearCache` | 3476 | Drops the runtime's in-memory cache of discovered custom instructions so the next discovery reads them from disk again. A host calls this after it changes instruction files, or after it trusts a folde |
| `instructions.discoverRepoSources` | 3472 | Discovers the instruction sources for one caller-named location and returns them in the order the runtime applies them. `discover` answers for a set of project paths and derives the rest of its scope  |
| `instructions.getInitPrompt` | 3464 | Returns the prompt the `init` command runs to author repository instructions. A host offering its own initialize action sends this text so the instructions it produces match the ones the CLI produces. |

### `managedSettings`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `managedSettings.applyControls` | 3226 | Stamps an effective managed policy's individually-controlled entries onto a user settings document, returning the settings a host should actually act on. The managed layer wins on every plugin spec an |
| `managedSettings.ingest` | 3258 | Resolves managed (enterprise policy) settings for a host from every layer at once: the account's server-delivered policy, the device/MDM layer, and a platform policy helper. Hosts use this instead of  |
| `managedSettings.ingestAndRetain` | 3266 | Resolves managed policy and retains its complete authoritative layers and fail-closed decisions for a trusted host that owns process startup policy. Unlike a separate ingest followed by retainPolicy,  |
| `managedSettings.loadRemoteControl` | 3282 | Resolves the managed `remoteControl` policy for an account on its own, for a host deciding whether a remote-control session may start. Composes the same layers as `managedSettings.ingest` and returns  |
| `managedSettings.parseClientValue` | 3234 | Validates the managed settings a client is supplying for a session it is about to open, and returns them reduced to the keys a client is allowed to set. A client-supplied policy is not the same thing  |
| `managedSettings.readDevice` | 3212 | Discovers device-managed settings the way the runtime's own device layer does, and reports the sandbox floor and the load outcome alongside the validated document. This differs from `managedSettings.r |
| `managedSettings.resolveBypassDisableTransition` | 3250 | Decides what a host must do to its bypass-permissions state after a managed-policy resolution lands, given the state already in force and the account now signed in. A host holds two pieces of state —  |
| `managedSettings.resolveDeviceForceLoginOrgsGate` | 3290 | Evaluates the device-channel enterprise sign-in pin (MDM plist, registry, or managed-settings file) against a credential, without resolving any server-delivered policy. This is the gate an entry point |
| `managedSettings.resolveEffectiveValue` | 3242 | Composes the supplied server, device/MDM, device sandbox floor and policy-helper layers into the single effective managed policy a host should enforce, resolving each key across the layers by the runt |
| `managedSettings.resolveStartupPolicy` | 3274 | Resolves the managed (enterprise policy) settings a host must enforce from startup, and judges the account against the enterprise sign-in pin in the same pass. This composes the layers the way `manage |
| `managedSettings.retainPolicy` | 3218 | Retains the supplied managed layers as this runtime process's startup policy and re-applies the result to every live session. Hosts that own their own short-lived process policy use this, so a guarded |

### `mcp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `mcp.computerUse.applyConfiguration` | 3454 | Applies the runtime host's existing Computer Use platform overlay to a complete MCP server map and effective disabled list. Preserves configuration and provenance outside that overlay and starts no se |
| `mcp.config.composeAdditional` | 3334 | Validates and composes additional MCP documents in precedence order without modifying persisted configuration. |
| `mcp.config.mergeSources` | 3350 | Composes explicit MCP source inventories through the shared loader, including trusted workspace and on-device sources. This read-only result grants no execution authority. |
| `mcp.config.userServerNamesForConfigDir` | 3342 | Reads fresh persisted user MCP server names under an explicit configuration root, including invalid entries but excluding installation-owned entries. Leaves the validated cache unchanged and requires  |
| `mcp.github.resolveForInvocation` | 3443 | Resolves a secret-free built-in GitHub MCP descriptor through this connection's original credential owner. Preserves invocation tool overrides, shell filters, Azure DevOps narrowing, and cached GitHub |
| `mcp.listBuiltinServerNames` | 3382 | Lists the MCP servers the runtime supplies itself, so a host that disables the built-ins wholesale suppresses exactly the set the runtime would otherwise add. The names are fixed for a build and depen |
| `mcp.oauth.checkDcrSupport` | 3424 | Asks a remote MCP server's authorization server whether it supports Dynamic Client Registration, after a 401 has already established that OAuth is required. A host configuring a remote server interact |
| `mcp.oauth.fetchProtectedResourceMetadata` | 3416 | Reads raw protected-resource metadata after a 401 establishes that OAuth is required. Uses the metadata URL from the server's `WWW-Authenticate` challenge when provided; otherwise, tries conventional  |
| `mcp.oauth.isMicrosoftAuthorizationServer` | 3432 | Reports whether an authorization server URL belongs to Microsoft Entra ID. Entra does not support Dynamic Client Registration, so a host that finds no DCR support can still authorize against it with a |
| `mcp.oauth.staticClientConfig` | 3408 | Reads the static OAuth client a remote MCP server configuration pins, so a host can decide whether to register a client dynamically or reuse the configured one. Omits `clientConfig` when no non-empty  |
| `mcp.registry.allocateRequestId` | 3359 | Allocates an ID for one cancellable MCP registry search. The ID exists before the search starts, so callers can cancel before it starts. The networking stack supplies the cancellation namespace. The r |
| `mcp.registry.cancel` | 3375 | Abandons the registry search that uses the given request ID. It acts only on IDs from `mcp.registry.allocateRequestId`, so it never cancels another component's request. Answers `canceled: true` when i |
| `mcp.registry.search` | 3367 | Searches the MCP registry the supplied credential may read, resolving the registry endpoint from policy first. Hosts usually send credential-free `AuthIdentity`; a `token` identity can be resolved onl |
| `mcp.resolveGitHubConfig` | 3390 | Resolves built-in GitHub MCP exposure, source attribution, and workspace restrictions. Optionally builds a secretless descriptor through the calling connection's authentication owner. IDE and ACP host |
| `mcp.shouldExcludeGitHubTools` | 3398 | Reports whether the gh-replaceable GitHub MCP tools may be clipped for a session, which a host feeds back as the `excludeGhReplaceableTools` build option. The tools are redundant only when the session |

### `mcpSource`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `mcpSource.prepareGitHubAuth` | 3879 | Validates explicit account-authenticated MCP approvals and retains opaque grants in the original engine before any session opens. Requires the private CLI host capability. |

### `memories`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `memories.importSemantic` | 2198 | Validates and imports semantic memory JSONL through original-owner credentials and scoped runtime sessions. Preserves account policy and conflicts. Dry runs perform no authentication, network calls, o |

### `permissions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `permissions.evaluateManagedPolicy` | 2806 | Interprets a verbatim managed `permissions` slice into the three policy questions a host asks before granting elevated permissions: whether bypass-permissions mode is forbidden, whether a policy exist |
| `permissions.folderTrust.checkTrust` | 2797 | Reports whether a folder is trusted, reading the persisted trusted-folders list directly rather than through a session. Use this from a host that has no session yet, such as a one-shot command decidin |
| `permissions.locations.cleanupOrphaned` | 2786 | Drops stored per-location permission grants whose directory no longer exists, and reports which location keys were removed. Runs against the permission store under the runtime's own Copilot home, the  |

### `persistence`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `persistence.writeRawJsonLocked` | 2847 | Atomically replaces a JSON file's entire contents while holding the runtime's per-path lock. The lock lives in the runtime process, so a host that writes these files itself takes no part in it and can |

### `plugins`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `plugins.builtin.discover` | 1895 | Discovers bundled plugins through the installed distribution resolver and authoritative manifest scanner. |
| `plugins.builtin.resolveActivation` | 1903 | Resolves bundled Browser activation from managed-over-user whole-plugin policy through this connection's original credential owner. Preserves policy-helper and forced-refresh failures and the existing |
| `plugins.inspectInventory` | 1885 | Lists plugin inventory with invocation settings and policy without changing the existing plugin list operation. |
| `plugins.policy.resolveForInvocation` | 1876 | Resolves plugin policy through the original connection's credential owner and retains the effective managed settings layers. |
| `plugins.sources.resolve` | 1914 | Resolves persisted, explicit, and trusted live plugins with runtime-owned managed policy. Live records remain separate from persisted installations. |

### `providersSource`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `providersSource.addModel` | 3311 | Forwards a saved-model addition over the original authenticated local attachment to its owning server. Requires private CLI-host admission and fails if that attachment is no longer active; never saves |

### `remoteHosts`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `remoteHosts.authenticateResources` | 1831 | Answers advertised and explicitly requested protected resources with this connection's renewable GitHub credential. Reports independent outcomes. |
| `remoteHosts.command` | 1775 | Executes a closed native relay operation through an outgoing engine owned by this SDK connection. Does not accept arbitrary JSON-RPC methods or copy canonical session state. |
| `remoteHosts.connect` | 1791 | Connects an owned outgoing AHP engine using its original transport and renewable account credential. |
| `remoteHosts.create` | 1783 | Allocates an inert outgoing AHP connection owned by this SDK connection. Direct credential sharing requires explicit permission; credentials never cross this interface. |
| `remoteHosts.createSession` | 1839 | Creates a remote session, including native project provisioning when requested, and returns the engine's existing post-creation refresh. |
| `remoteHosts.deleteSession` | 1847 | Deletes a session through its existing outgoing host engine without creating a local session model. |
| `remoteHosts.dispose` | 1823 | Cancels pending allocation and disposes an outgoing connection. Safe before create completes and after prior disposal. |
| `remoteHosts.getState` | 1807 | Reads the existing outgoing engine snapshot without network access. |
| `remoteHosts.listSessions` | 1815 | Refreshes the owned remote host's session inventory without attaching to its sessions. |
| `remoteHosts.reconnect` | 1799 | Reconnects the same outgoing AHP engine and restores its admitted subscriptions without changing account identity. |
| `remoteHosts.subscribeSession` | 1855 | Retains a native refcounted remote session subscription and delivers projected actions to the owning SDK connection. |
| `remoteHosts.unsubscribeSession` | 1863 | Releases one native remote session subscription without deleting or stopping the remote session. |

### `repo`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `repo.settings.edit` | 3157 | Atomically edits one allowed top-level repository setting. Reads the raw file, preserves unrelated keys, applies one scalar or list edit, validates the result and writes under one file lock, so concur |
| `repo.settings.readRaw` | 3165 | Reads one repository settings file without settings normalization or layering. The existing JSONC parser accepts comments and trailing commas and applies its prototype-safety rules. Missing or blank f |
| `repo.settings.writeAll` | 3177 | Replaces the repository-overridable settings in one locked write. Allowed keys present in settings are validated and written; allowed keys absent from settings are removed. Other input keys are ignore |
| `repo.settings.writeKey` | 3171 | Writes or removes one allowed top-level repository setting through the existing validator and file lock. Preserves unrelated stored keys. Invalid keys, values, existing documents, and I/O errors rejec |

### `runtime`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `runtime.openBrowser` | 3626 | Opens an authorization URL using the same browser policy as the runtime's OAuth flows, including BROWSER and COPILOT_DEBUG_BROWSER. Refuses extension callers. |

### `sandbox`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `sandbox.checkEnforcementCommand` | 2769 | Whether one slash command stays reachable while sandbox enforcement is unavailable and the session is otherwise blocked. The permitted set is deliberately narrow — commands that only report state, and |
| `sandbox.checkPlatformSupport` | 2727 | Reports whether this machine can run an OS-level command sandbox at all. A host must ask before it offers sandboxing, because the answer is a property of the machine rather than of any setting: on Lin |
| `sandbox.checkWindowsHostLoopbackSupport` | 2733 | Reports whether this Windows host's BaseContainer implementation can reach the host's loopback interface directly, which is what a local-network policy needs to avoid routing through the egress proxy. |
| `sandbox.configsEqual` | 2689 | Compares sandbox configurations under runtime identity rules, ignoring managed routing provenance and inactive routing flags. Hosts use this result to avoid restarting services when their effective po |
| `sandbox.consumeOnboarding` | 2651 | Atomically consumes the first-enable sandbox onboarding marker in the supplied host context. Reports whether this call first recorded the marker, including prior consumption through the sandbox enable |
| `sandbox.filterPickerCandidates` | 2713 | Checks a batch of `@`-file picker suggestions against a policy prepared by `sandbox.preparePickerPolicy` and returns one allow decision per candidate, positionally aligned with the request. Batched de |
| `sandbox.getDocsUrl` | 2775 | Returns the documentation URL a host should point a user at when it declines or downgrades a sandbox setting. The runtime owns the address so every surface cites the same page and a host does not hard |
| `sandbox.getLearningModeStart` | 2673 | Probes how shell commands start under the managed learning policy and explains why a host cannot apply permissive learning mode. Hosts must await this probe instead of assuming denial capture support. |
| `sandbox.getPathGrantWarning` | 2761 | The warning to show before a user adds a sandbox path grant, when the sandbox backend cannot honor it. On Windows a read/write grant on a drive root such as `C:\` or `V:\` is accepted but gives no acc |
| `sandbox.getPolicyPresentation` | 2665 | Returns sandbox opt-out capability and managed-policy notices from the same authoritative policy rules. Hosts use this projection to keep status labels and policy notices consistent without duplicatin |
| `sandbox.getTemporaryDirectory` | 2657 | Returns the runtime's writable temporary directory for local hosts that stage files for sandboxed tools. On macOS without TMPDIR, this is the runtime's private directory, not another host library's in |
| `sandbox.getUnsupportedMessage` | 2739 | The explanation a host shows when it refuses an explicit request to turn the sandbox on for a machine that cannot run one. Carries the platform-specific remedy — install bubblewrap, update Windows — a |
| `sandbox.getUnsupportedSettingDisabledNotice` | 2745 | The notice a host shows when a stored `sandbox` setting is being ignored for this session because the machine cannot enforce it. Distinct from `sandbox.getUnsupportedMessage`, which refuses an explici |
| `sandbox.getUnsupportedStartupNotice` | 2753 | The warning a host prints at startup when a session asked for a sandbox on a machine that cannot run one. The third of the unsupported notices, and the only one that depends on the policy in force: it |
| `sandbox.normalizeInput` | 2681 | Normalizes a sandbox credential host pattern or proxy URL with the runtime validation rule before a host saves it. Invalid host patterns fail the request; invalid proxy URLs return no accepted value. |
| `sandbox.preparePickerPolicy` | 2705 | Builds the effective filesystem policy one `@`-file picker checks its suggestions against, so Git discovery and grant canonicalization run once for the picker's lifetime instead of on every debounced  |
| `sandbox.proxySecret.delete` | 2603 | Removes the stored sandbox proxy password from the credential store `sandbox.proxySecret.getLocation` names. Succeeds when no entry exists, so it is safe to call while clearing a proxy password whose  |
| `sandbox.proxySecret.get` | 2591 | Reads the stored sandbox proxy password from the credential store `sandbox.proxySecret.getLocation` names, preferring the OS keychain and falling back to the on-disk store. Reports an absent value rat |
| `sandbox.proxySecret.getLocation` | 2585 | Reports where this runtime keeps the sandbox proxy password: the credential store directory and the entry identifier within it. Both are derived from the configuration directory this runtime was start |
| `sandbox.proxySecret.save` | 2599 | Stores the sandbox proxy password in the credential store `sandbox.proxySecret.getLocation` names, replacing any existing entry. Reports whether the OS keychain accepted it or it fell back to the on-d |
| `sandbox.resolveFlooredConfig` | 2697 | Raises a user's sandbox settings to an administrator's managed sandbox floor and returns the result a session should actually run under. The floor can only tighten: an enterprise force-on is reflected |
| `sandbox.resolveForOptional` | 2721 | The sandbox a single named feature actually launches under, which is not the same as the session's sandbox. A feature is routed out of the sandbox by its own flag — `sandboxMcpServers`, `sandboxLspSer |
| `sandbox.settings.applyDefaults` | 2614 | Resolves a stored sandbox settings object into the effective one, filling every value the user left unset with its default. Read this to render or reason about the sandbox configuration a session woul |
| `sandbox.settings.getPath` | 2622 | Resolves the settings file for an explicit host context. Editors can capture their file baseline before an asynchronous settings read. |
| `sandbox.settings.load` | 2630 | Reads sandbox settings from the supplied host context and applies runtime defaults. Editors and other local hosts can inspect both the resolved settings and the sparse stored override. |
| `sandbox.settings.persistPathGrant` | 2642 | Saves an accepted sandbox path grant for future sessions. Grants remain literal, duplicate entries are not added, and reported read-only entries are removed only by their exact stored spelling. |
| `sandbox.settings.update` | 2636 | Merges and persists a sandbox settings patch under the runtime settings transaction. Filesystem, network, and seatbelt patches update userPolicy without replacing unrelated settings. |

### `secrets`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `secrets.filterForHost` | 2209 | Redacts host output with the runtime's current secret sources, including when SDK-managed secret registration is disabled. Extensions cannot call this method. Does not retain the input. |

### `sessions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `sessions.configureSessionExtensions` | 2160 | Attaches (or detaches) an in-process ExtensionController delegate for the given session in a local host adapter. Pass `controller: undefined` to detach. Internal because the controller cannot cross th |
| `sessions.createWorkspace` | 2130 | Creates the workspace record for a session that has not been opened yet. A host that hands a session off to another application — writing the record and then launching that application against the ses |
| `sessions.delete` | 2122 | Deletes one local session from disk after running the same lifecycle hooks as the session manager. |
| `sessions.forgeProposals.failStale` | 2186 | Marks stale generating proposals failed in the configured canonical store. The runtime clock and existing store transition own the cutoff and persisted update. |
| `sessions.forgeProposals.reconcile` | 2178 | Reconciles a generated artifact with canonical Forge proposals. Reuses a ready or reviewing fingerprint, completes an eligible generation, or creates and completes an on-demand generation. Existing st |
| `sessions.forgeProposals.workspaceBefore` | 2170 | Reads a Forge proposal's before-generation capture from the canonical store owned by the configured runtime host. The request cannot select a database. |
| `sessions.getBoardEntryCount` | 2154 | Gets the dynamic-context board entry count associated with a session, when available. Internal: this exists solely so CLI telemetry events (`rem_spawn_gate`, `rem_consolidation_complete`) can pair STA |
| `sessions.getEventFilePath` | 2108 | Computes the absolute path to a session's persisted events.jsonl file. Internal: filesystem paths are only meaningful in-process (CLI and runtime share a filesystem). Currently used by the CLI's contr |
| `sessions.getMetadata` | 2084 | Reads lightweight persisted metadata for one local session without opening it. |
| `sessions.getPersistedRemoteSteerable` | 2116 | Returns a session's persisted remote-steerable flag, if any has been recorded. Internal: this is CLI-specific book-keeping used by `--continue` / `--resume` to inherit the prior session's remote-steer |
| `sessions.importSemantic` | 2070 | Validates semantic session JSONL and imports canonical events into a fresh local session with rollback. Dry runs perform no authentication, network calls, or writes. |
| `sessions.listActive` | 2076 | Lists canonical live session identities owned by this engine. Includes SDK and protocol sessions without scanning saved history or consulting terminal views. |
| `sessions.listNonEmptySessionIds` | 2100 | Lists recent local session IDs that contain user-visible history, omitting housekeeping-only sessions. |
| `sessions.listRemotePage` | 2092 | Lists one step of the signed-in user's Mission Control tasks, including archived tasks, as remote session metadata. Each step follows the task list's `Link: rel="next"` header (falling back to the nex |
| `sessions.loadWorkspace` | 2138 | Reads a session's workspace record straight from disk, without opening the session. Resuming by session ID has to know where the session lives before it can connect, so the lookup cannot come from the |
| `sessions.updateWorkspaceFields` | 2146 | Merges fields into a session's workspace record on disk, creating the record when it is absent. The counterpart to `sessions.loadWorkspace`, for the same before-the-session-exists case. It preserves s |
| `sessions.validateName` | 2062 | Validates an explicit session name with the canonical session naming rules and returns an optional error. |

### `settings`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `settings.redactValueForDisplay` | 3562 | Replaces the secret-bearing parts of a settings value with a redacted placeholder, so the value can be shown to a user or written to a log. `basePath` is where the value sits in the settings tree, whi |
| `settings.removeRawKey` | 3551 | Removes one key from a settings file addressed by path, leaving every other key untouched. Takes the key exactly as written rather than a canonical setting path, because its purpose is to delete a key |

### `skills`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `skills.resources.discover` | 1928 | Loads standalone skill records and diagnostics with explicit host settings, workspace paths, and plugin sources. |
| `skills.resources.install` | 1936 | Registers a skill directory or installs a local or HTTPS definition through the original runtime owner. |
| `skills.resources.remove` | 1944 | Removes a personal or project skill or unregisters a directory with the existing scoped removal rules. |
| `skills.resources.setEnabled` | 1950 | Atomically changes one user's skill disable entry under explicit host settings paths. |

### `tools`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `tools.largeOutput.cleanup` | 3320 | Removes expired tool output files using the runtime's retention policy. Refuses extension callers. |

### `user`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `user.settings.applyTopKey` | 3056 | Validates one top-level setting subtree and writes just that key to settings.json as a single step. Doing both here closes the race a caller cannot close itself: between a separate preflight read and  |
| `user.settings.buildRuntime` | 2985 | Resolves the effective runtime settings for a host that is about to start a session, layering the given overrides over the settings documents, the environment and the platform defaults. A host cannot  |
| `user.settings.diagnoseProblems` | 3048 | Diagnoses a set of already-loaded settings layers, reporting each key that will not take effect and why. Settings load tolerantly so that one bad key does not stop a session from starting; this method |
| `user.settings.edit` | 3026 | Atomically edits one canonical user setting inside its settings-file lock. Reads, canonicalizes touched aliases, applies the edit, validates the resulting top-level setting and writes before releasing |
| `user.settings.getOrCreateAhpEnvironmentComputeId` | 3143 | Atomically returns or creates the AHP environment compute identity under the explicit host settings context. |
| `user.settings.getPath` | 2908 | Reports the on-disk path of the settings document `user.settings.loadWithWarning` and `user.settings.set` read and write. Resolved the same way those methods resolve it, so a host that shows or opens  |
| `user.settings.getPaths` | 3012 | Resolves the on-disk locations of the settings files this runtime reads, so a consumer can show or open them. The user path is the same file `user.settings.get`, `user.settings.loadWithWarning`, and ` |
| `user.settings.getUnknownKeysWarning` | 2974 | Reports the top-level keys in the user settings document that the runtime does not recognize, phrased for display to the user. This is a separate question from the warning `user.settings.loadWithWarni |
| `user.settings.listGovernanceKeys` | 3018 | Lists the top-level user-setting keys by who is allowed to govern them: `repo` keys a repository may override through `.github/copilot/settings.json`, `claudeRepo` keys a repository may override throu |
| `user.settings.loadAndMergeRepo` | 2899 | Reads a repository's settings and merges them over a supplied user layer in one step, returning the settings a consumer should act on inside that repository. Use this rather than reading the two layer |
| `user.settings.loadForConfigDir` | 2871 | Reads the user's settings document as `user.settings.loadWithWarning` does, without its warning, but from a caller-supplied configuration directory instead of the one the server resolved for itself. U |
| `user.settings.loadForEdit` | 3100 | Reads settings.json as stored for a caller that is about to edit it. Unlike `user.settings.get`, this returns file values rather than per-key metadata and defaults. Reports `missing` for an absent fil |
| `user.settings.loadForWorkingDirectory` | 3127 | Reads contextual user settings with the trusted repository overlay for one working directory. |
| `user.settings.loadRepo` | 2885 | Reads a repository's checked-in settings document as stored, normalized, together with any diagnostic raised while reading it. This is the repository half of the layering `user.settings.get` reports:  |
| `user.settings.loadWithWarning` | 2919 | Reads stored settings together with parser diagnostics. Omit context to keep the server's paths and hook environment. An optional trusted-host context selects both instead. The settings that did load  |
| `user.settings.mergeManagedAndUser` | 2933 | Folds a user settings layer over a managed (enterprise policy) layer and returns the merged settings. The managed layer's governance keys win, `autoTier` resolves through its overridable form, and the |
| `user.settings.mergeRepoValue` | 2947 | Folds a repository's settings layer into the user layer. Each repo-overridable key carries a directional policy chosen so a repository can only add restrictions and never relax the user's own. The two |
| `user.settings.migrateObsoleteOnDisk` | 3004 | Runs the one-time cleanup that removes obsolete CLI-owned settings and legacy rubber-duck keys from the user's settings document, and reports what it did. Idempotent and safe to call on every startup: |
| `user.settings.migrateStaffLogLevelOnce` | 2996 | Runs the one-time migration that moves a staff account's log level to the current default, and records that it ran. Idempotent and self-gating: it takes a lock over the global-state file and re-reads  |
| `user.settings.migrateStaffUpdateChannelOnce` | 2958 | Runs the one-time migration that moves a staff account's update channel to stable, and records that it ran. Idempotent and self-gating: it takes a lock over the global-state file, re-reads the complet |
| `user.settings.normalize` | 3037 | Rewrites legacy and snake_case setting names in a settings object to their canonical spelling. A caller editing settings.json must normalize before writing: a legacy key left in place survives the wri |
| `user.settings.repositoryDisabledNames` | 3119 | Reads advisory repository-owned resource disables under explicit host paths and persisted workspace trust. |
| `user.settings.resetStaffModelSelectionOnce` | 2966 | Runs the one-time reset that clears a staff account's pinned model selection, and reports the timestamp the host should record. Idempotent and self-gating: the reset is gated on a fixed cutoff, so a c |
| `user.settings.setHookDisabled` | 2860 | Adds or removes one hook key in the user `disabledHooks` setting, rewriting settings.json in place and leaving every other setting untouched. Reports a typed outcome rather than failing the call, so a |
| `user.settings.update` | 3086 |  |
| `user.settings.validate` | 3111 | Validates one top-level setting subtree without writing it, reporting each problem with the path it applies to. Scoped to a single top-level key on purpose: validating the whole file would reject an e |
| `user.settings.writeAll` | 3068 | Replaces the user settings file's entire content in one write. A key absent from `settings` is removed, which is what distinguishes this from `user.settings.set`: that one merges, so it can never clea |
| `user.settings.writeKey` | 3062 | Writes or removes one raw user setting under the settings transaction and file locks. Preserves unrelated keys and legacy spellings, and records explicit mutations so startup cleanup cannot delete the |
| `user.settings.writeKeys` | 3135 | Atomically writes and deletes top-level settings keys without replacing unrelated stored values or malformed documents. |

## createInternalSessionRpc — 内部（SDK 私有）

命名空间概览：`session.autopilot`(1)、`session.cafeMetrics`(2)、`session.canvas`(2)、`session.canvasSource`(1)、`session.commands`(2)、`session.connectors`(2)、`session.diagnostics`(1)、`session.eventLog`(1)、`session.extensions`(3)、`session.gitHubAuth`(9)、`session.github`(1)、`session.host`(2)、`session.mcp`(18)、`session.mcpSource`(1)、`session.model`(5)、`session.name`(1)、`session.permissions`(1)、`session.persistence`(1)、`session.plugins`(3)、`session.queue`(8)、`session.releaseView`(1)、`session.remote`(5)、`session.research`(1)、`session.retainView`(1)、`session.sandbox`(3)、`session.schedule`(7)、`session.sendAndWait`(1)、`session.sendSystemNotification`(1)、`session.settings`(2)、`session.skills`(3)、`session.ui`(3)、`session.usage`(1)、`session.workflow`(3)

### `session.autopilot`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.autopilot.evaluateIdleContinuation` | 7036 | Applies the runtime-owned Autopilot continuation policy at the session-idle decision point and routes any admitted continuation through the normal session send lifecycle. Only the SDK connection that  |

### `session.cafeMetrics`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.cafeMetrics.attach` | 7308 | Records live model-call events, including subagents, and root compaction events. Replaces any earlier recorder. Requires the private trusted CLI host capability. |
| `session.cafeMetrics.detach` | 7312 | Stops recording this session. Does nothing if it has no recorder. Requires the private trusted CLI host capability. |

### `session.canvas`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.canvas.provider.register` | 6986 | Registers an internal canvas provider connection and its contributions. |
| `session.canvas.provider.unregister` | 6992 | Unregisters an internal canvas provider connection. |

### `session.canvasSource`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.canvasSource.close` | 7002 | Closes a canvas through its original session source. Requires the privately admitted in-process CLI host. |

### `session.commands`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.commands.finalizeInvocationEffect` | 7121 | Finalizes persistence associated with a client-applied slash-command effect. |
| `session.commands.reportQueuedCommandWait` | 7129 | Reports that the host's execution of a queued command started or stopped waiting for runtime state, so lifecycle progress can attribute the wait. Observational only: it never changes command execution |

### `session.connectors`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.connectors.reconcileForStartup` | 7089 | Reconciles the authoritative Connector catalog into the session MCP projection during startup with a bounded deadline and fail-closed cleanup. |
| `session.connectors.withdrawProjection` | 7095 | Removes the runtime-owned Connector MCP projection without changing service-side connections. |

### `session.diagnostics`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.diagnostics.lifecycle.read` | 7077 | Reads a bounded page of retained experimental runtime lifecycle diagnostic events. The read is passive and never prepares conversation history or starts subsystem work. |

### `session.eventLog`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.eventLog.publish` | 6816 | Publishes an existing event type for an admitted controller. The runtime validates, timestamps, orders, projects, and stores the event. |

### `session.extensions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.extensions.configureHost` | 6588 | Configures the original host's extension service with runtime-owned settings, policy, plugin discovery, and lifecycle fences. Only the original session host may supply launch resources. |
| `session.extensions.inspectService` | 6594 | Inspects whether the selected session has an attached extension service and returns its current inventory without starting or replacing it. |
| `session.extensions.setManagementToolsEnabled` | 6580 | Updates the original host's live extension management-tool gate. Returns false when no service is configured. |

### `session.gitHubAuth`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.gitHubAuth.getAllAuthAvailable` | 6935 | Gets all authentication accounts available to the internal session host. |
| `session.gitHubAuth.getCurrentAuthInfo` | 6923 | Gets the current authentication information for internal session hosts. |
| `session.gitHubAuth.lastAuthErrors` | 6975 | Gets validation errors from the most recent authentication attempt. |
| `session.gitHubAuth.login` | 6949 | Logs in a GitHub user through the internal session host. |
| `session.gitHubAuth.logout` | 6961 | Logs out the session's current GitHub authentication. |
| `session.gitHubAuth.logoutUser` | 6969 | Logs out a specific GitHub authentication. |
| `session.gitHubAuth.refreshCopilotUser` | 6941 | Refreshes Copilot account metadata for the current authentication. |
| `session.gitHubAuth.resolveCurrentAuthInfo` | 6929 | Resolves authentication through the session's existing credential owner and applies it before returning a credential-free identity, or null when no account is available. Internal hosts use this before |
| `session.gitHubAuth.switchToAuth` | 6955 | Switches the session to another available authentication. |

### `session.github`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.github.createSecretGist` | 7343 | Creates a secret GitHub gist with the bound session's renewable credential owner and existing account restrictions. Preserves session and research export errors without returning credentials. |

### `session.host`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.host.updateControls` | 7106 | Updates transient callback and queue controls owned by the original private embedding host. Foreign and extension connections cannot update these controls. |
| `session.host.watchClose` | 7110 | Waits until this canonical session generation starts disposal or this original host attachment closes. The original host uses this subscription to release its SDK handles and callback channels. |

### `session.mcp`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.mcp.configureGitHub` | 6710 | Configures the built-in GitHub MCP server for the session's current auth context. |
| `session.mcp.externalClient.exchange` | 6681 | Private trusted CLI transport for a caller-owned live MCP client. Exchanges serializable advertisements, correlated tool and protocol callbacks, progress, reverse requests, cancellation, and catalog n |
| `session.mcp.inspectConfiguration` | 6805 | Inspects source configuration without starting servers or resolving credentials. Workspace trust comes from the bound session and only a matching activation snapshot can attest the requested directory |
| `session.mcp.oauth.authenticate` | 6752 | Authenticates an arbitrary MCP URL through the original session credential owner, with correlated host progress and authorization callbacks. |
| `session.mcp.oauth.cancelFlow` | 6744 | Cancels an exact host-driven OAuth flow on its original session requester. |
| `session.mcp.oauth.disposeStore` | 6780 | Releases an explicit host-owned MCP OAuth store on its original session requester. |
| `session.mcp.oauth.hasValidTokens` | 6760 | Checks whether the selected MCP credential owner has a valid access token. |
| `session.mcp.oauth.prepareFlow` | 6738 | Reserves a host-driven OAuth flow identity before authentication or cancellation. |
| `session.mcp.oauth.saveStaticClientSecret` | 6774 | Stores a confidential MCP client's static secret in its selected credential owner. |
| `session.mcp.oauth.storeKey` | 6796 | Derives an MCP credential key through the selected session account and store owner. |
| `session.mcp.oauth.testConnection` | 6788 | Completes a tokenless initialize handshake for an unsaved remote MCP URL, preserving session egress and the refusing authentication challenge. |
| `session.mcp.oauth.tryRefreshTokens` | 6768 | Attempts silent MCP token refresh without opening a browser. |
| `session.mcp.registerExternalClient` | 6724 | Registers a pre-connected external MCP client (e.g. IDE) on the session's host. The caller retains lifecycle ownership of the client and transport. Marked internal because the `client` and `transport` |
| `session.mcp.releaseSessionDisable` | 6694 | Releases a session-only MCP disable after the host saves that choice in its settings. The live server stays disabled. Later reloads use the saved settings instead of the released override. |
| `session.mcp.reloadWithConfig` | 6702 | Reloads MCP server connections for the session with an explicit host-provided configuration. |
| `session.mcp.setConnectedIdeInfo` | 6688 | Records the IDE the host is connected to, so the agent's system prompt can name it and its workspace folder. Null or an omitted `ide` clears the recorded value, which is how a host reports that it is  |
| `session.mcp.stopPluginServers` | 6718 | Stops the session's MCP servers owned by one plugin. Only the original embedding host may perform this control. |
| `session.mcp.unregisterExternalClient` | 6730 | Unregisters a previously registered external MCP client by server name. Marked internal as the paired companion of `registerExternalClient`: only in-process callers that registered a client this way c |

### `session.mcpSource`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.mcpSource.ideClient` | 7323 | Manages the original trusted CLI host's live IDE client on the canonical session graph. Requires the private host capability and original session ownership; remote peers cannot confer first-party trus |

### `session.model`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.model.applyStartupOverlay` | 6655 | Resolves and applies organization-managed and repository model overlays. |
| `session.model.clearStartupSeed` | 6659 | Clears an unchanged startup model/provider seed before default-model resolution. Never clears a resumed or user-selected model. |
| `session.model.describeClientCatalog` | 6668 | Describes this client's Copilot model catalog using the session's original authentication and integration. Remote clients can enrich host models without forwarding this request to that host or changin |
| `session.model.describeLoadError` | 6647 | Classifies a serialized model-catalog error and returns request identifiers, authorization details, and the bound account's Copilot settings URL. Hosts use these facts to present catalog failures with |
| `session.model.generateBranchSlug` | 6639 | Generates a branch slug with the original session's model policy and renewable credentials, including its established derived-name fallback. |

### `session.name`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.name.generate` | 6628 | Generates a friendly session name with the original session's utility-model policy and renewable credentials. Does not change the stored name. |

### `session.permissions`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.permissions.repositoryDisabledNames` | 7167 | Reads advisory repository-owned resource disables using the bound session's configuration and matching workspace trust. |

### `session.persistence`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.persistence.flush` | 6571 | Flushes durable state through the original session writer, metadata, callback, and tracking owners. |

### `session.plugins`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.plugins.inspectExtensionContributions` | 6605 | Inspects extension contributions for a changed plugin under the selected session's activation policy and installation root. |
| `session.plugins.inspectInventory` | 6617 | Inspects available and inactive plugins with live, external, and trusted bundled provenance under the bound session's configuration and policy. |
| `session.plugins.resolveActivation` | 6611 | Reconciles canonical workspace consent and plugin policy for the original embedding host, then returns effective activation. |

### `session.queue`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.queue.beginDeferredIdleDrain` | 7207 | Begins a native deferred-idle drain when background work has quiesced. |
| `session.queue.consumeSystemNotifications` | 7229 | Consumes queued native system notifications matching an internal filter. |
| `session.queue.deferSessionIdle` | 7221 | Marks session.idle as deferred by native background work state. |
| `session.queue.enqueueResumePending` | 7235 | Enqueues the internal resume-pending wake item when orphan handling needs a follow-up turn. |
| `session.queue.finishDeferredIdleDrain` | 7215 | Finishes a native deferred-idle drain and reports whether to drain queue work or emit idle. |
| `session.queue.hasPending` | 7199 | Reports whether the local session has native queued work pending. |
| `session.queue.process` | 7239 | Drains the native local-session work queue for in-process session orchestration. |
| `session.queue.snapshot` | 7193 | Returns the internal native queue snapshot for in-process session orchestration. |

### `session.releaseView`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.releaseView` | 6876 | Releases one view retention from the original connection and session generation. Unknown tokens, tokens owned by another connection, and tokens from an older generation return released false. Explicit |

### `session.remote`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.remote.attachMissionControl` | 6857 | Attaches runtime-owned Mission Control polling and steering to a retained session facade. SDK hosts and ACP clients can follow a cloud task without receiving a bearer token. |
| `session.remote.publishState` | 6849 | Publishes composer or view state through an owned AHP session. The runtime coalesces updates and owns retries. |
| `session.remote.readProjection` | 6835 | Reads this caller's read-only AHP collaboration and pending-request projection, waiting after an unchanged revision. |
| `session.remote.reattach` | 6827 | Replaces an owned session subscription in release and restore phases. Release returns a generation so the caller can check cancellation before restore. Restore requires the same lease and generation a |
| `session.remote.sendWithAdmission` | 6843 | Submits one message through its originating trusted CLI host's request-owned admission callback. The runtime owns preparation, routing, and the admitted write. |

### `session.research`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.research.listReports` | 7332 | Lists stored Markdown research reports from the bound session's authoritative state path. Preserves missing-directory, file-stat, timestamp, and stable ordering behavior without accepting a caller pat |

### `session.retainView`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.retainView` | 6866 | Retains the active session for a subscribed view without creating, resuming, or copying it. Editors and other SDK clients use this while a view outlives its original connection owner. The token belong |

### `session.sandbox`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.sandbox.getCachedEnforcementStatus` | 6894 | Reads this runtime's cached enforcement latch without contacting a remote owner or probing a sandbox backend. Hosts use this to answer owner-status callbacks without re-entering the remote status requ |
| `session.sandbox.invokeOwned` | 6906 | Invokes a closed sandbox operation through the session's original authenticated attachment or AHP owner. Requires a trusted in-process host and a matching runtime-owned session binding. Never falls ba |
| `session.sandbox.registerProxySecrets` | 6898 | Registers the live session's configured sandbox credentials with the runtime's process secret filter. Resolves credentials inside the runtime and returns no secret values. Local hosts call this after  |

### `session.schedule`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.schedule.add` | 7269 | Registers a relative-interval scheduled prompt. |
| `session.schedule.addAt` | 7285 | Registers an absolute-time scheduled prompt. |
| `session.schedule.addCron` | 7277 | Registers a recurring cron scheduled prompt. |
| `session.schedule.addSelfPaced` | 7293 | Registers a self-paced scheduled prompt. |
| `session.schedule.hasSelfPaced` | 7261 | Reports whether the session has an active self-paced scheduled prompt. |
| `session.schedule.hydrate` | 7255 | Hydrates the native schedule registry from persisted session events. |
| `session.schedule.rearmSelfPaced` | 7301 | Re-arms an active self-paced scheduled prompt. |

### `session.sendAndWait`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.sendAndWait` | 6886 | Submits one message through normal admission and waits for its request-owned completion. Returns the exact root assistant event, or an explicit aborted/no-response outcome. Cancelling or timing out th |

### `session.sendSystemNotification`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.sendSystemNotification` | 6915 | Queues or sends an internal system notification to the session according to its passive policy. |

### `session.settings`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.settings.evaluatePredicate` | 7184 | Evaluates a named Rust-owned settings predicate without exposing raw feature flags. Internal: the raw feature-flag names and composition are runtime-internal, so this predicate-evaluation helper is ke |
| `session.settings.snapshot` | 7176 | Returns a redacted snapshot of session runtime settings, with secrets and raw feature flags excluded. Internal: the runtime settings shape is a runtime-internal surface and is deliberately kept out of |

### `session.skills`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.skills.inspectInventory` | 7045 | Inspects full local and provider skill records under the selected session's discovery, activation, and managed policy. Preserves effective disabled identities and loader diagnostics without accepting  |
| `session.skills.resources.install` | 7055 | Installs a local or HTTPS skill definition or registers a skill directory under the selected session's profile and working directory. Reuses the canonical installer and refreshes the session-owned cat |
| `session.skills.resources.remove` | 7063 | Removes a personal or project skill or unregisters a directory under the selected session's profile. Uses the full session-owned provider inventory for conservative disabled-identity cleanup. |

### `session.ui`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.ui.handleHumanAskUser` | 7140 | Resolves a pending elicitation request after direct interaction in the trusted in-process client or authenticated owning host. Only a response to the built-in ask_user tool becomes trusted human evide |
| `session.ui.handleHumanExitPlanMode` | 7156 | Resolves a pending `exit_plan_mode.requested` event after direct interaction in the trusted in-process client or authenticated owning host. |
| `session.ui.handleHumanUserInput` | 7148 | Resolves a pending `user_input.requested` event after direct interaction in the trusted in-process client or authenticated owning host. |

### `session.usage`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.usage.setCodeChanges` | 7248 | Internal host-only replacement of absolute code-change totals reported by a relay host. |

### `session.workflow`

| 方法 | 行号 | 描述（JSDoc 摘要） |
|---|---|---|
| `session.workflow.pauseAtCheckpoint` | 7027 | Atomically pauses an owned dynamic workflow attempt at a durable checkpoint. |
| `session.workflow.resumeFromTool` | 7021 | Internal tool-originated dynamic workflow resume. |
| `session.workflow.runFromTool` | 7013 | Internal tool-originated dynamic workflow invocation. |

