# 示例：API 参考片段（第 04 章）

> 对应章节：[04-api-reference.md](../../04-api-reference.md)。
> SDK 版本：`@microsoft/copilot-sdk@2.0.3-preview.5`（固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`，runtime 1.0.116-5，SDK protocol 4）。

这里的每个文件都是一个独立的 ES module 脚本，对应第 04 章的一个小节，只使用 v2 选项形状（分组式会话选项、`permissions.onRequest`、`RuntimeConnection.*` 等）。

| 文件 | 演示点 | 章节 |
|---|---|---|
| `01-client-init.ts` | `CopilotClient` 构造（in-process 默认 / `RuntimeConnection.forSpawnedStdio`）、`start`、`ping`/`getStatus`/`getAuthStatus`、`stop` | §4.1.1 |
| `02-session-create.ts` | `createSession` 的分组式选项：`tools`、`permissions`、`events`、`inference`、`systemMessage` | §4.1.1 |
| `03-session-resume.ts` | `listSessions` / `getSessionMetadata` / `getLastSessionId` / `resumeSession` / `deleteSession`、`transcriptRecovery` | §4.1.1 |
| `04-send-stream.ts` | `send` / `sendAndWait`（含结构化输出重载）/ `on`（类型化 + 通配）/ `events.streaming` 增量事件 / `abort` | §4.1.2 |
| `05-tools.ts` | `defineTool`、`ToolSet`/`BuiltInTools`、仅声明的工具、`setTools`、`convertMcpCallToolResult` | §4.1.3、§4.2 |
| `06-mcp.ts` | `mcp.servers`（local / http）与 MCP OAuth 回调 | §4.3.2 |
| `07-model.ts` | `listModels`、`model` + `inference.*`、`setModel`、`setAutoTier`、BYOK `inference.providers`/`inference.models` | §4.3.2 |
| `08-permissions-hooks.ts` | 自定义 `PermissionHandler`、`createAttributedPermissionResult`、`hooks.handlers` | §4.2、§4.3.5、§4.3.6 |
| `09-lifecycle.ts` | `await using`、`disconnect` 与 `deleteSession` 的区别、`onLifecycle`、带超时的 `stop` → `forceStop` | §4.1.1、§4.1.2 |
| `10-interaction.ts` | `interaction.commands`（斜杠命令）、elicitation、`onUserInputRequest`、exit-plan、shell 认证、`session.ui` | §4.1.2、§4.3.2 |
| `11-advanced.ts` | Canvas、Decisions、AHP host、SessionFs、`session.log`（均为实验性） | §4.1.4–§4.1.7 |
| `12-empty-mode.ts` | `mode: "empty"` 的最小可用配置（显式 `tools.availableTools`） | §4.3.1 |
| `13-raw-rpc.ts` | 生成 RPC：`client.rpc`（服务端级）与 `session.rpc`（会话级） | §4.4 |
| `14-request-handler.ts` | `CopilotRequestHandler`：观察/改写模型层出站请求（实验性） | §4.1.6 |

## 验证方式

- 全部文件都用 `tsc --strict --noEmit` 做过类型检查，类型基准是固定 Commit 的 `nodejs/src`（把 `@microsoft/copilot-sdk` 路径映射到 `nodejs/src/index.ts`），检查结果为 0 个错误。
- 仓库镜像缺少生成的 `nodejs/src/generated/rpc.ts`，类型检查时用的是已发布包的 `dist/generated/rpc.js`，所以 `client.rpc.*` / `session.rpc.*` 只验证了方法名存在，参数类型为 `any`。
- 本目录的 `tsconfig.json` 是对外的标准工程配置（NodeNext）；依赖统一放在仓库根目录的 `package.json`（npm workspaces），本目录的 `package.json` 只保留 `scripts`。

## 运行

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖，装一次即可
npm run typecheck
npx tsx 01-client-init.ts
```

- 需要可用的 Copilot 身份：已登录用户或 `github.token`（见 [03-core-concepts.md §3.5](../../03-core-concepts.md)）。会创建会话、发送提示词的脚本会真实消耗模型调用。
- `11-advanced.ts` 中的 `declare function makeProvider(...)` 是占位符，需要你自己实现 `SessionFsProvider` 后才能运行；Decisions 需要 runtime 打开 `DECISIONS_API` 特性；AHP host 会在本机开启监听器，用完一定要 `dispose()`。
- 标注为实验性的 API（Canvas、Decisions、AHP、`setTools`、`setAutoTier`、生成 RPC 等）在后续版本中可能变化。
