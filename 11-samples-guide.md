# 11 · 官方 Samples / Examples 全量导读（Part 9）

> **版本基线**：仓库 `microsoft/copilot-sdk`，固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`（SDK `2.0.3-preview.5`，runtime `1.0.116-5`，协议版本 4）。本章所有源码链接均指向该 Commit；生成的 RPC 包装层以发布包 `@microsoft/copilot-sdk@2.0.3-preview.5` 的 `dist/generated/rpc.js` 为准（下文简写为 `rpc.js:<行号>`，链接到 CDN 文件）。
>
> **证据标签**：**Verified**（读固定 Commit 源码确认）、**Verified (Probe 1.0.95)**（本地 runtime 1.0.95 实测，v2/协议 4 行为可能不同）、**Verified (Artifact 1.0.95)**（runtime 制品中的字符串）、**Documented**（官方文档/README 陈述）、**Inferred**（基于源码推理）、**Unknown**（证据不足）、**Unsupported**（有明确证据表明不支持）。
>
> **相关章节**：架构见 `01-architecture.md`，入门见 `02-getting-started.md`，API 见 `04-api-reference.md`，工具系统见 `06-tool-system.md`，MCP 见 `10-mcp-custom-tools.md`，安全见 `13-security-sandbox.md`，源码地图见 `17-source-reference.md`，未决问题汇总见 `18-open-questions.md`。

## 11.1 本章导读（What / Why / How）

| 维度 | 内容 |
|---|---|
| **What** | 逐一拆解固定快照中 **全部** Node.js/TypeScript 样例：`nodejs/examples/` 下 24 个文件 + 顶层 `samples/` 下 5 个样例目录（共 29 个样例、36 个文件），另附“文档内嵌示例”（Documented examples）清单。 |
| **Why** | 这些样例大多不是“Hello World”，而是 SDK 团队为宿主（IDE、桌面应用、CLI 启动器、企业策略宿主）编写的**能力契约演示**：它们展示了很多 README 未展开的 RPC 语义（资源所有权、租约补偿、请求 ID 预分配、信任作用域、数值精度模式等）。读懂它们，是从“会调用 SDK”走向“能设计生产级 Agent 宿主”的捷径。 |
| **How** | 每个样例给出 10 个字段（名称 / 源码路径 / 解决的问题 / 使用的 SDK API / 核心概念 / 关键执行流程 / 如何运行 / 需要的配置 / 注意事项 / 适合的实际场景），并对每个 API 名称在固定源码或发布的 `rpc.js` 中核验存在性与“公开/内部/实验性”属性。 |
| **Internals** | 样例使用的 API 分为四层：高层 API（`CopilotClient`/`CopilotSession`）、公开生成 RPC（`client.rpc.*` / `session.rpc.*`）、内部生成 RPC（`createInternal*`，经 `internalRpc` 访问）、源码内部模块（`FfiRuntimeHost`、`runtimeArtifacts`、测试 harness）。见 11.4。 |
| **Limitations** | 快照中没有 `nodejs/test`、没有 `nodejs/samples`，官方测试无法作为证据；多数样例以源码路径（`../src`、`../dist`）导入，需要改写或私有构建环境才能运行。见 11.2 与 11.5。 |

## 11.2 清单来源与快照缺口

### 11.2.1 清单来源（已逐一 `ls` 核对）

| 来源 | 内容 | 证据 |
|---|---|---|
| `nodejs/examples/` | 24 个文件（7 个 `.mjs`、17 个 `.ts`），与 GitHub tree API 返回的 24 个 blob 一致 | **Verified**（本地 `ls` + `ghmeta/tree_nodejs.json`） |
| `samples/` | 5 个目录：`runtime-host`（5 个文件）、`startup-policy`（2）、`github-fetch`（1）、`github-release`（3）、`remaining-services`（1），合计 12 个文件 | **Verified**（本地 `ls` + `ghmeta/tree_samples.json`） |
| 文档内嵌示例 | `nodejs/docs/examples.md`（28 个代码块）、`nodejs/docs/agent-author.md`（11）、`nodejs/docs/extensions.md`（2 个 JS + 2 个示意图/目录块）、`nodejs/docs/workflows.md`（14）、`docs/getting-started.md`（12 个 TypeScript 代码块） | **Verified**（按代码围栏逐块统计，见 11.11） |

> 注：共享研究简报（`00-core-facts.md`）把 `nodejs/examples/` 记为 27 个文件；本章以本地 `ls` 与 tree API 的 **24 个**为准（二者一致），该差异已在最终报告中说明。

### 11.2.2 快照中缺失的目录：测试不能作为证据

- **镜像中不存在 `nodejs/test/` 与 `nodejs/samples/`**，顶层也没有 `test/` 目录（**Verified**：`ghmeta/top.json`、`ghmeta/tree_nodejs.json` 均无这些条目）。
- `nodejs/README.md` 的 “Development” 小节要求从仓库根目录 `cd test/harness && npm ci`，再在 `nodejs/` 下 `npm ci && npm test`（[README.md#L2676-L2689](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2676-L2689)，**Documented**）——这两个路径在公开快照中都不存在，镜像的 `nodejs/package.json` 也**没有 `scripts` 字段**（[package.json#L1-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L1-L60)，**Verified**）。
- 两个 vitest 配置文件直接引用了缺失的测试代码：`./test/e2e/network/osProxySettings.js`、`./test/e2e/harness/globalSetup.ts`、`./test/e2e/harness/proxyBundleContext.js`，并 `import base from "./vitest.config.js"`，而该基础配置也不在 `nodejs/` 中（[vitest.os-proxy.config.ts#L1-L18](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/vitest.os-proxy.config.ts#L1-L18)、[vitest.wpad.config.ts#L1-L25](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/vitest.wpad.config.ts#L1-L25)，**Verified**）。`.npmignore` 也把 `test/`、`examples/` 排除在发布包之外（[.npmignore#L1-L9](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/.npmignore#L1-L9)，**Verified**）。
- `samples/runtime-host/smoke.ts` 从 `../../nodejs/test/e2e/harness/runtimeHost.js` 导入 6 个 helper（[smoke.ts#L9-L16](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L9-L16)），该文件在快照中缺失 → 该样例在公开快照中**无法原样运行**（**Verified** 缺失，运行性 **Inferred**）。
- 关于 “`nodejs/README.md` 的 *Run the Sample* 小节提到 `cd samples`”：研究简报中有此说法，但在固定 Commit 的 `nodejs/README.md`（118,325 字节）中 **grep 不到** “Run the Sample” 或 “cd samples” 字样（**Verified** 缺失）。发布包中的 README 为 119,640 字节（与镜像不同，**Verified**：`meta/jsd_files_203p5.json`），该说法可能来自其他版本的 README——在本快照中标记为 **Unknown**；无论如何，`nodejs/samples/` 目录在本快照中**不存在**。
- 结论：本章对样例“运行结果”的描述，来自样例自身的断言（`assert.*`）与 README 期望输出（**Documented/Verified** 于样例源码），**不是**来自本地执行；v2 SDK 无法在本研究环境运行（无 npm registry；本地 runtime 1.0.95 只支持协议 3）。

## 11.3 全量清单总表（29 个样例）

图例 —— **API 面**：H = 高层 API；P = 公开生成 RPC（`client.rpc`/`session.rpc`，全部带 `@experimental`，见 11.4）；I = 内部 RPC（`createInternal*`）；S = 源码内部模块/测试 harness。**形态**：脚本（有入口）/ 库（只导出函数，需要自己写驱动）。**外部可运行性**：A–D 见 11.5。

| # | 样例 | 路径 | 形态 | API 面 | 难度 | 外部可运行性 |
|---|---|---|---|---|---|---|
| 1 | basic-example | [nodejs/examples/basic-example.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/basic-example.ts#L1-L51) | 脚本 | H | Beginner | A |
| 2 | agent-file-authoring | [nodejs/examples/agent-file-authoring.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L1-L46) | 脚本 | H+P | Intermediate | A |
| 3 | agent-list | [nodejs/examples/agent-list.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L1-L84) | 脚本 | H+P | Intermediate | A |
| 4 | content-exclusion | [nodejs/examples/content-exclusion.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/content-exclusion.ts#L1-L26) | 库 | P | Beginner | B |
| 5 | dynamic-context | [nodejs/examples/dynamic-context.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/dynamic-context.ts#L1-L17) | 库 | P（+生成类型） | Intermediate | B |
| 6 | fetch | [nodejs/examples/fetch.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L1-L142) | 脚本 | H+P | Advanced | B |
| 7 | file-logging | [nodejs/examples/file-logging.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L1-L52) | 脚本 | H+P | Advanced | B（依赖 wrapper 能力，见注） |
| 8 | git-repository | [nodejs/examples/git-repository.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/git-repository.ts#L1-L43) | 库 | I | Advanced | C |
| 9 | github-mcp-config | [nodejs/examples/github-mcp-config.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/github-mcp-config.ts#L1-L14) | 库 | I | Advanced | C |
| 10 | host-helper-services | [nodejs/examples/host-helper-services.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L1-L125) | 脚本+库 | H+P+I | Advanced | B（主入口）/ C（云任务函数） |
| 11 | ide-mcp | [nodejs/examples/ide-mcp.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts#L1-L40) | 库 | H+P | Advanced | B |
| 12 | inspect-local-models | [nodejs/examples/inspect-local-models.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L1-L77) | 脚本+库 | H+P | Advanced | B |
| 13 | internal-feature-flags | [nodejs/examples/internal-feature-flags.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L1-L131) | 脚本 | I+原始 JSON-RPC | Expert | D |
| 14 | internal-user-settings | [nodejs/examples/internal-user-settings.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L1-L283) | 库 | P+I | Expert | C |
| 15 | lsp | [nodejs/examples/lsp.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/lsp.ts#L1-L22) | 库 | P | Intermediate | B |
| 16 | manage-local-model | [nodejs/examples/manage-local-model.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/manage-local-model.ts#L1-L95) | 脚本+库 | H+P | Advanced | B |
| 17 | memory-import | [nodejs/examples/memory-import.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/memory-import.ts#L1-L18) | 库 | P | Intermediate | B |
| 18 | model-token-prices | [nodejs/examples/model-token-prices.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/model-token-prices.ts#L1-L25) | 库 | P（+生成类型） | Beginner | B |
| 19 | persist-discovered-model | [nodejs/examples/persist-discovered-model.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/persist-discovered-model.ts#L1-L53) | 脚本+库 | H+P | Intermediate | B |
| 20 | plugin-discovery | [nodejs/examples/plugin-discovery.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/plugin-discovery.ts#L1-L58) | 库 | P | Intermediate | B |
| 21 | session-folder-trust | [nodejs/examples/session-folder-trust.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L1-L82) | 脚本 | H+P | Advanced | A |
| 22 | session-import | [nodejs/examples/session-import.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-import.ts#L1-L41) | 库 | H+P | Intermediate | B |
| 23 | session-policy | [nodejs/examples/session-policy.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-policy.ts#L1-L39) | 库 | P | Advanced | B |
| 24 | skill-sources | [nodejs/examples/skill-sources.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/skill-sources.ts#L1-L46) | 库 | P | Intermediate | B |
| 25 | samples/github-fetch | [samples/github-fetch/request.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L1-L51) | 脚本 | H+I | Advanced | C |
| 26 | samples/github-release | [abandon.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/abandon.mjs#L1-L39)、[download.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/download.mjs#L1-L37)、[snapshot.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/snapshot.mjs#L1-L93) | 3 个脚本 | H+I | Advanced | C |
| 27 | samples/remaining-services | [samples/remaining-services/host.mjs](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/remaining-services/host.mjs#L1-L60) | 脚本 | H+I | Advanced | C |
| 28 | samples/runtime-host | [README.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L1-L209)、[smoke.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L1-L84)、[stage-candidate.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/stage-candidate.ts#L1-L118)、[candidate-sources.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/candidate-sources.ts#L1-L106)、[package.json](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/package.json#L1-L5) | 脚本×2+helper | H+S | Expert | D |
| 29 | samples/startup-policy | [README.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/README.md#L1-L28)、[read-settings.mts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L1-L149) | 脚本 | P+I+S | Expert | D |

统计：Beginner 3、Intermediate 9、Advanced 13、Expert 4；外部可运行性 A 4、B 16（含 host-helper-services 主入口）、C 7（含 host-helper-services 云任务函数）、D 3。（host-helper-services 同时计入 B/C，因此 A+B+C+D = 30 > 29。）

## 11.4 API 面分级与稳定性

| 层 | 访问方式 | 样例中的例子 | 稳定性证据 |
|---|---|---|---|
| **H 高层 API** | `new CopilotClient()`、`createSession()`、`session.send/sendAndWait/on/disconnect`、`defineTool`、`approveAll`、`RuntimeConnection.*`、`toSavedProviderConfiguration` | basic-example、agent-list、session-folder-trust、persist-discovered-model | 从 `index.ts` 公开导出（[index.ts#L11-L18](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L11-L18)、[#L256-L290](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L256-L290)），**Verified**。个别成员单独标注实验性，例如 `startAhpHost`（[client.ts#L3599-L3613](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3599-L3613)）。 |
| **P 公开生成 RPC** | `client.rpc.<ns>.<m>()`（`createServerRpc`）、`session.rpc.<ns>.<m>()`（`createSessionRpc`，自动注入 `sessionId`） | 24 个 examples 中的 21 个 | getter 定义于 [client.ts#L1126-L1138](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1126-L1138)、[session.ts#L870-L879](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L870-L879)。在发布的 `rpc.js` 中，`createServerRpc` 的 40 个顶层成员、`createSessionRpc` 的 59 个顶层成员 **全部** 带 `@experimental` 标注（**Verified**：脚本逐个检查 JSDoc，例如 `ping` 也是 `@experimental`，[rpc.js:1027-1036](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）。**结论：所有 `rpc.*` 调用都应视为实验性 API，需锁定版本。** |
| **I 内部生成 RPC** | `client["internalRpc"]` / `session["internalRpc"]`（TS 私有 getter，标 `@internal`），或直接调用 `createInternalServerRpc(connection)` | git-repository、github-mcp-config、host-helper-services（部分）、internal-*、samples/github-*、remaining-services、startup-policy | getter 为 `private get internalRpc()` 并注释 “Not part of the public API. @internal”（[client.ts#L1151-L1163](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1151-L1163)、[session.ts#L880-L886](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L880-L886)），`index.ts` 不导出任何 `create*Rpc` 工厂（**Verified**）。`tsconfig.json` 开启 `stripInternal`（[tsconfig.json#L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/tsconfig.json#L12)），因此发布的 `.d.ts` 很可能不含 `internalRpc`，TypeScript 中 `client["internalRpc"]` 对发布包会报类型错误（**Inferred**）；JS 运行时因 TS `private` 不做运行期封装而仍可访问（**Inferred**）。多个样例与 README 明确声明其“不属于公开 SDK API/兼容性承诺”（[internal-user-settings.ts#L23](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L23)、[remaining-services/host.mjs#L9](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/remaining-services/host.mjs#L9)、[README.md#L2713](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2713)）。 |
| **S 源码内部模块** | 直接导入 `nodejs/src/ffiRuntimeHost.ts`、`nodejs/src/runtimeArtifacts.ts`、`nodejs/test/e2e/harness/*` | startup-policy、runtime-host | `index.ts` 不导出 `FfiRuntimeHost`、`materializeRuntimeBundle`、`getRuntimePlatform`（**Verified**）；包 `exports` 只开放 `.`、`./extension`、`./extension-manifest.schema.json`（[package.json#L12-L34](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L12-L34)），深层导入会被 Node 拒绝（**Inferred**）。 |

**每个 RPC 名称都已核验**：样例中出现的 114 个不同 RPC 方法（按“wire 方法名 + 工厂”去重，按样例累计 115 次）全部在发布的 `rpc.js` 中找到，且所属工厂（public/internal × server/session）与样例的调用方式一致（**Verified**，脚本 `verify_rpc2.py` 结果 0 处不一致）。其中 12 个 settings 方法（如 `user.settings.get`，[rpc.js:934](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）使用 `settingsResponseParams` 包装，**未被**共享 RPC 索引 `appendix-rpc-methods.md` 收录（该索引 895 条，`rpc.js` 实际有 907 个 wire 方法；缺失列表恰好等于 [settingsJson.ts#L11-L24](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/settingsJson.ts#L11-L24) 的 `settingsResponseMethods`），查这些方法时请直接 grep `rpc.js`。

## 11.5 外部可运行性分级：只有 npm 包够不够？

| 级别 | 含义 | 样例 |
|---|---|---|
| **A：npm 包即可原样运行** | 以 `@microsoft/copilot-sdk` 包名导入，只用公开 API；运行时只需安装包（含可选平台包），部分需要把平台包内的 `copilot-runtime` 路径作为参数传入 | basic-example（需 Copilot 认证 + `tsx` + `zod`）、agent-file-authoring、agent-list、session-folder-trust（后三者用占位 BYOK/无认证，不发模型请求） |
| **B：只用公开 API，但需改写 import / 自写驱动** | 以 `../src/index.js` 或 `../dist/index.js` 导入，或只导出函数；把 import 改成 `"@microsoft/copilot-sdk"`、把生成类型改为 `Parameters<...>` 推导即可（见 11.8） | content-exclusion、dynamic-context、fetch、file-logging*、host-helper-services（主入口）、ide-mcp、inspect-local-models、lsp、manage-local-model、memory-import、model-token-prices、persist-discovered-model、plugin-discovery、session-import、session-policy、skill-sources |
| **C：依赖内部 RPC** | 通过 `internalRpc` 或 `createInternal*` 调用；技术上 JS 可以从 npm 包访问，但无兼容性承诺，部分方法声明“需要 trusted SDK host”或“拒绝 extension 调用” | git-repository、github-mcp-config、host-helper-services（云任务函数）、internal-user-settings、samples/github-fetch、samples/github-release、samples/remaining-services |
| **D：需要私有 runtime 仓库 / 源码构建 / 缺失的测试 harness** | 运行说明要求“同一 checkout 的 runtime”、Bazel 产物、`src/sdk` 子树、或 `nodejs/test` harness | internal-feature-flags（README 要求在 runtime 仓库根目录用 `bazel-bin` 产物运行）、samples/startup-policy（需要同 checkout 的 `runtime.node` 与“SDK contributor guide”，后者不在快照中）、samples/runtime-host（源码构建的 launcher/provider + 缺失的 e2e harness + 私有仓库脚本） |

要点（**Inferred**，依据样例头注释与源码）：

1. 多个 `.mjs` 头注释写着 “Run with the matching checkout's runtime: node src/sdk/nodejs/examples/…”（[fetch.mjs#L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L3)、[session-folder-trust.mjs#L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L3)）——路径 `src/sdk/nodejs` 正是私有仓库 `github/copilot-agent-runtime` 中 SDK 的位置（发布包 `repository.directory = "src/sdk/nodejs"`，**Verified**：`meta/npm_203p5.json`）。也就是说，这些样例的“原生”运行环境是私有 runtime 仓库；外部用户应把 runtime 路径换成平台包里的 `prebuilds/<platform>/copilot-runtime`（**Inferred**，平台包布局见 [runtimeArtifacts.ts#L256-L298](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L256-L298)）。
2. 公开快照的 `nodejs/package.json` 没有 `optionalDependencies`（**Verified**），直接在公开仓库克隆中 `import "../src/index.js"` 时，bundled runtime 解析会找不到 `@microsoft/copilot-sdk-<platform>`（[runtimeArtifacts.ts#L281-L287](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L281-L287)），需要手动安装平台包或设置 `COPILOT_CLI_PATH`（**Inferred**）。而且本研究使用的本地镜像缺少 `src/generated/rpc.ts`（2.6 MB，GitHub 上存在）。
3. `file-logging.mjs` 依赖 native wrapper 识别 `COPILOT_SDK_FILE_LOG_PATH`（[file-logging.mjs#L16-L21](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L16-L21)），该环境变量在 README/docs 中均无说明，发布版 runtime 是否支持为 **Unknown**。

## 11.6 难度分级与依据

| 级别 | 判定标准 | 样例与理由 |
|---|---|---|
| **Beginner** | 只用高层 API，或 1–2 个只读公开 RPC；无资源生命周期管理 | **basic-example**（client→session→tool→events 全链路，最适合作为第一个程序）；**model-token-prices**（两个只读 RPC 按 model id 连接）；**content-exclusion**（单个无会话校验 RPC） |
| **Intermediate** | 需要理解会话、权限、BYOK 占位、server 级与 session 级 RPC 的区别，或调用方需要持久化 RPC 返回值 | **agent-file-authoring**、**agent-list**（BYOK 离线占位 + agent 元数据）、**dynamic-context**、**lsp**、**memory-import**、**session-import**（事件结构与 `toolCallId` 关联）、**persist-discovered-model**（凭据剥离 + 两种传输）、**plugin-discovery**、**skill-sources**（调用方持久化 `skillDirectories`） |
| **Advanced** | 涉及资源所有权/租约/补偿、请求 ID 预分配与取消、长轮询与取消码、信任/策略语义，或依赖内部 RPC | **fetch**（三种响应模式与文件归属）、**file-logging**（带外授权 + 脱敏）、**inspect-local-models**（revision 长轮询 + `AbortSignal` + `-32800`）、**manage-local-model**（租约 + 补偿 + `AggregateError`）、**session-folder-trust**（会话级信任与陈旧确认拒绝）、**session-policy**（特性服务与托管策略屏障）、**ide-mcp**（IDE 端点与运行宿主路径）、**host-helper-services**、**git-repository**、**github-mcp-config**、**samples/github-fetch**、**samples/github-release**、**samples/remaining-services** |
| **Expert** | 绕过 `CopilotClient` 直接使用生成工厂/原始 JSON-RPC/FFI 宿主，或依赖源码构建与私有仓库 | **internal-feature-flags**（手动 spawn runtime + 原始 `session.create`）、**internal-user-settings**（设置事务、条件更新、bigint 精确模式）、**samples/startup-policy**（直接驱动 `FfiRuntimeHost`）、**samples/runtime-host**（AHP 宿主 + 候选平台包制作 + 来源证明） |

## 11.7 推荐学习顺序

```mermaid
flowchart LR
    S1["阶段1 基础<br/>basic-example<br/>docs/getting-started Step2-5<br/>model-token-prices<br/>content-exclusion"] --> S2["阶段2 会话与上下文<br/>session-import → memory-import<br/>dynamic-context → lsp<br/>agent-list → agent-file-authoring"]
    S2 --> S3["阶段3 扩展生态<br/>plugin-discovery → skill-sources<br/>ide-mcp<br/>nodejs/docs extensions/examples/workflows"]
    S3 --> S4["阶段4 宿主服务与资源生命周期<br/>fetch → persist-discovered-model<br/>inspect-local-models → manage-local-model<br/>file-logging → host-helper-services"]
    S4 --> S5["阶段5 策略/信任/安全<br/>session-folder-trust → session-policy<br/>startup-policy(README)"]
    S5 --> S6["阶段6 内部与源码级（贡献者）<br/>git-repository → github-mcp-config<br/>github-fetch → github-release → remaining-services<br/>internal-user-settings → internal-feature-flags<br/>startup-policy → runtime-host"]
```

学习建议（**Inferred**）：

- **阶段 1–2** 建立心智模型：SDK 是薄 JSON-RPC 客户端，Agent Loop 在 runtime（见 `01-architecture.md`）；`client.rpc`（server 级，无需会话）与 `session.rpc`（会话级）是两套作用域。
- **阶段 3–4** 学习“宿主契约”：谁拥有句柄/文件/租约、何时必须由调用方清理、取消如何映射到 JSON-RPC。
- **阶段 5** 学习安全边界：信任只在会话内生效、托管策略的“发布/应用”两个屏障、沙箱出口决策（配合 `13-security-sandbox.md`）。
- **阶段 6** 仅在需要阅读/扩展 SDK 源码或给 runtime 贡献时深入（配合 `17-source-reference.md`）。

## 11.8 运行样例的通用准备

### 11.8.1 三种运行环境

| 环境 | 适用样例 | 准备步骤 | 证据 |
|---|---|---|---|
| **① npm 使用方项目**（推荐） | A 级原样运行；B 级改写后运行 | `npm install @microsoft/copilot-sdk tsx`（TS 样例需要 `tsx`；basic-example 另需 `zod`）；Node 版本 `^20.19.0 \|\| >=22.12.0` | 安装命令见 [getting-started.md#L43-L45](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L43-L45)，engines 见 [package.json#L51-L53](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L51-L53)，**Documented/Verified** |
| **② 公开仓库克隆** | 阅读与类型浏览 | 公开 `nodejs/` 无构建脚本、无测试、无平台包依赖声明；`dist/` 不存在，导入 `../dist/index.js` 的样例无法直接运行 | **Verified**（见 11.2.2） |
| **③ 私有 runtime 仓库 `src/sdk`** | D 级、以及头注释写明 “matching checkout's runtime” 的样例 | 按样例 README 构建 launcher/provider；发布包脚本显示 `build`=`node --import tsx esbuild-copilotsdk-nodejs.ts`、`generate`=`cd ../scripts/codegen && npm run generate` | npm 元数据 `scripts` 字段（**Verified**：`meta/npm_203p5.json`；这些文件不在公开快照中） |

### 11.8.2 runtime 路径从哪里来

- 许多 `.mjs` 样例要求把 `copilot-runtime` 可执行文件路径作为第一个参数（例如 [agent-list.mjs#L8-L15](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L8-L15)）。npm 用户可使用可选平台包中的 wrapper：`node_modules/@microsoft/copilot-sdk-<platform>/prebuilds/<platform>/copilot-runtime[.exe]`——这正是 SDK 自己在 `ensureRuntimeBundle` 中解析的路径（[runtimeArtifacts.ts#L281-L298](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L281-L298)，**Verified**；作为样例参数使用为 **Inferred**）。
- 使用 `RuntimeConnection.forSpawnedStdio()` 且不给 `path` 时：先看 `env.COPILOT_CLI_PATH`（[client.ts#L1325-L1335](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1325-L1335)），再回退到 bundled runtime（[client.ts#L4619](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4619)）——因此 `host-helper-services.ts`、`inspect-local-models.ts`、`manage-local-model.ts`、`persist-discovered-model.ts` 在未设置 `COPILOT_CLI_PATH` 时也能使用平台包（**Verified** 代码路径）。
- 版本匹配：getting-started 提醒“使用与 SDK 匹配的 runtime 版本”（[getting-started.md#L2211](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2211)，**Documented**）；SDK 握手只接受协议 4（见 `01-architecture.md`）。

### 11.8.3 把“库函数式”样例跑起来（已类型检查）

24 个 examples 中有 13 个只导出函数（无入口）。做法：复制样例文件，把 `"../src/index.js"` 改为 `"@microsoft/copilot-sdk"`，再写一个驱动。下例以 `lsp.ts` 为例（**Inferred** 用法；驱动代码已在固定源码上 `tsc --noEmit` 通过，类型检查环境说明见 `17-source-reference.md` 17.7.7）：

```ts
// run-library-example.ts —— 运行 nodejs/examples/lsp.ts 的最小驱动
import { approveAll, CopilotClient, RuntimeConnection, type CopilotSession } from "@microsoft/copilot-sdk";
import { inspectLanguageServers } from "./lsp.js"; // 由 nodejs/examples/lsp.ts 复制，仅改写 import

// 替代 deep import：`import type { SessionDynamicContextConfig } from "../src/generated/rpc.js"`
export type SessionDynamicContextConfig = Parameters<
    CopilotSession["rpc"]["dynamicContext"]["setConfig"]
>[0];

const workingDirectory = process.cwd();
const client = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio(), // 调试期选子进程：崩溃隔离 + 可见 runtime stderr
    observability: { logLevel: "info" },
});
try {
    await client.start();
    const session = await client.createSession({ workingDirectory, permissions: { onRequest: approveAll } });
    try {
        console.log(JSON.stringify(await inspectLanguageServers(client, session, workingDirectory), null, 2));
    } finally {
        await session.disconnect();
    }
} finally {
    const errors = await client.stop();
    if (errors.length) throw new AggregateError(errors, "client.stop() reported errors");
}
```

说明：

1. 包的 `exports` 只开放 `.`、`./extension`、`./extension-manifest.schema.json`（[package.json#L12-L34](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L12-L34)），所以 `dynamic-context.ts`、`model-token-prices.ts` 里从 `../src/generated/rpc.js` 导入的类型（`SessionDynamicContextConfig`、`ModelsListRequest`）要改成上面的 `Parameters<...>` 推导写法（**Inferred**）。`ModelsListRequest` 在源码中确有使用（[decisions.ts#L14](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/decisions.ts#L14)，**Verified**）；`SessionDynamicContextConfig` 只存在于本地镜像缺失的 `rpc.ts` 中（**Unknown**，按样例导入推断其存在）。
2. `approveAll` 在启用托管设置（managed settings）时会抛错（[types.ts#L1649-L1663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1649-L1663)），而权限处理器抛错时 SDK 会以 `user-not-available` 回复（[session.ts#L2133-L2155](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2133-L2155)），表现为工具被拒（**Verified**）。企业环境请改用自定义 `permissions.onRequest`（见 `13-security-sandbox.md`）。
3. `client.stop()` 返回 `Error[]` 而不是抛错（[client.ts#L1745-L1760](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L1760)），几乎所有样例都把它包装成 `AggregateError`，建议照做（**Verified** 于样例）。

## 11.9 样例中反复出现的工程模式（对生产级 Agent 的启示）

| 模式 | 出现位置 | 启示（**Inferred**） |
|---|---|---|
| **`try/finally` 中 `client.stop()`，并聚合清理错误** | 几乎全部脚本，如 [file-logging.mjs#L49-L52](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L49-L52)、[snapshot.mjs#L77-L93](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/snapshot.mjs#L77-L93) | 生产宿主必须在所有路径上关闭 runtime；`stop()` 的错误需要记录而不是吞掉。 |
| **隔离的 `COPILOT_HOME` / `baseDirectory`** | [fetch.mjs#L14-L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L14-L41)、[session-folder-trust.mjs#L14-L20](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L14-L20)、[host-helper-services.ts#L112-L118](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L112-L118)、[remaining-services/host.mjs#L10-L18](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/remaining-services/host.mjs#L10-L18) | 测试与多租户宿主应为每个租户/测试分配独立配置目录，避免污染 `~/.copilot` 与系统钥匙串。 |
| **离线 BYOK 占位：`baseUrl: "http://127.0.0.1:1"` + `github.capi.enabled: false`** | [agent-list.mjs#L34-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L34-L60)、[session-folder-trust.mjs#L33-L50](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L33-L50) | 只需要会话元数据（agent 列表、信任、策略）而不需要模型时，可用不可达的 provider 创建会话，做到无认证、无网络的集成测试。 |
| **“先分配 ID，再发请求，可取消”** | `fetch.create → send → cancel`（[fetch.mjs#L50-L82](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L50-L82)）、`gitHubFetch.allocateRequestId`（[request.mjs#L24-L32](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L24-L32)）、`gitHubRelease.allocateRequestId/abandonRequest/cancel`（[abandon.mjs#L18-L23](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/abandon.mjs#L18-L23)） | 让“竞态中的取消”有对象可取消；句柄归属于创建它的连接。长任务型工具应采用同样的“句柄 + 显式释放”设计。 |
| **租约 + 补偿 + 必然释放** | [manage-local-model.ts#L16-L58](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/manage-local-model.ts#L16-L58) | 写入外部持久状态时先拿租约，失败时用 `before` 快照恢复，最后无论成败都释放；多个错误用 `AggregateError` 报告。 |
| **revision 长轮询 + `AbortSignal`** | [inspect-local-models.ts#L44-L73](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L44-L73) | 生成 RPC 的部分方法接受 `signal`，中止后以 JSON-RPC 错误码 `-32800` 结束，调用方需把它当作正常退出。 |
| **文件归属调用方** | [fetch.mjs#L105-L112](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L105-L112)、[snapshot.mjs#L55-L62](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/snapshot.mjs#L55-L62) | runtime 写出的已完成文件在取消/断开后仍保留，由调用方删除；远程客户端无法读取 runtime 主机路径。 |
| **精确数值模式（bigint）** | [internal-user-settings.ts#L139-L171](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L139-L171) | 设置类 RPC 默认拒绝不安全整数，传 `{ numericMode: "exact" }` 才保留 bigint（[settingsJson.ts#L26-L33](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/settingsJson.ts#L26-L33)）。 |
| **ESM 主模块守卫** | `import.meta.url === pathToFileURL(process.argv[1]).href`，如 [inspect-local-models.ts#L24](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L24) | 同一文件既可作库被导入，也可作脚本运行——适合写成“可测试的宿主能力模块”。 |

## 11.10 逐个样例详解（附录式，按 11.3 编号）

> 每个样例按 10 个字段描述。API 名称后的 `rpc.js:<行>` 指发布包 `dist/generated/rpc.js` 中的生成包装（全部 `@experimental`，见 11.4），`P` = 公开、`I` = 内部。

### 11.10.1 basic-example.ts（Beginner · A · H）

- **1 名称**：basic-example —— 最小端到端示例。
- **2 源码路径**：[nodejs/examples/basic-example.ts#L1-L51](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/basic-example.ts#L1-L51)
- **3 解决的问题**：用不到 50 行演示“创建客户端 → 创建会话 → 注册自定义工具 → 订阅全部事件 → 两轮 `sendAndWait`”，第二轮诱导模型调用 `lookup_fact` 工具。
- **4 使用的 SDK API**：`CopilotClient`（[client.ts#L982](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L982)）、`defineTool`（[types.ts#L981](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L981)，zod 参数经 `toJsonSchema` 转换，[schema.ts#L16-L20](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/schema.ts#L16-L20)）、`approveAll`（[types.ts#L1652](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1652)）、`createSession`（[client.ts#L2436](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436)）、`session.on(handler)`（[session.ts#L1683](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1683)）、`sendAndWait(prompt)`（[session.ts#L1105](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1105)）、`Symbol.asyncDispose`（[client.ts#L2039-L2041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2039-L2041)、[session.ts#L3373](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3373)）。全部为公开高层 API（**Verified**）。
- **5 核心概念**：`mode: "coding-agent"`（必填）；未指定 `runtime` 时走 `RuntimeConnection.forDefault()`，默认进程内 FFI（[client.ts#L1217-L1218](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1217-L1218)）；分组选项 `tools.definitions`、`permissions.onRequest`、`observability.logLevel`；通配事件订阅；`await using` 以声明逆序释放（先 session 后 client）。
- **6 关键执行流程**：
  1. `defineTool("lookup_fact", { parameters: z.object(...), handler })`（[#L15-L21](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/basic-example.ts#L15-L21)）。
  2. `await using client = new CopilotClient({ mode, observability: { logLevel: "info" } })`（[#L23-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/basic-example.ts#L23-L28)）。
  3. `createSession` 自动启动客户端（[client.ts#L2473-L2485](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2473-L2485)），注册工具与权限处理器（[#L29-L36](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/basic-example.ts#L29-L36)）。
  4. `session.on(e => console.log(...))` 打印每个事件（[#L39-L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/basic-example.ts#L39-L41)）。
  5. 两次 `sendAndWait`，打印 `result?.data.content`（[#L44-L49](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/basic-example.ts#L44-L49)）；第二次触发工具调用链（见 `06-tool-system.md`）。
  6. 作用域结束：`session[Symbol.asyncDispose]` → `disconnect()`（`session.detach`），`client[Symbol.asyncDispose]` → `stop()`。
- **7 如何运行**：文件无用法说明；在 npm 项目中 `npm install @microsoft/copilot-sdk tsx zod` 后 `npx tsx basic-example.ts`（**Inferred**，与 [getting-started.md#L185-L187](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L185-L187) 的运行方式一致）。`await using` 需要 TS 5.2+/Node 20+（[README.md#L255](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L255)，**Documented**）。
- **8 需要的配置**：GitHub Copilot 认证——未给 `github.token` 时 `useLoggedInUser` 默认为 `true`（[client.ts#L1351-L1353](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1351-L1353)，**Verified**）；已安装匹配平台包。
- **9 注意事项**：`approveAll` 在托管设置启用时抛错 → 权限被答复为 `user-not-available`（11.8.3）；`sendAndWait` 默认超时 60 秒（[session.ts#L1129-L1130](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1129-L1130)），超时不会中止 runtime 中的工作；通配订阅打印 `JSON.stringify(event.data)` 在长会话中输出量很大。
- **10 适合的实际场景**：验证安装/认证是否就绪的冒烟测试；自定义工具的起步模板；CI 中的最小集成检查。

### 11.10.2 agent-file-authoring.mjs（Intermediate · A · H+P）

- **1 名称**：agent-file-authoring —— 自定义 agent 文件的“创作向导”后端。
- **2 源码路径**：[nodejs/examples/agent-file-authoring.mjs#L1-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L1-L46)
- **3 解决的问题**：不创建会话、不访问模型，校验 agent 名称、列出工具分组、渲染 agent Markdown，并可选地在项目目录写出 agent 文件。
- **4 使用的 SDK API**：`CopilotClient` + 字面量 `runtime: { kind: "spawned-stdio", path }`（等价于 `RuntimeConnection.forSpawnedStdio`，[types.ts#L354-L364](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L354-L364)）；P：`client.rpc.agents.validateName`（[rpc.js:1455](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)）、`listToolCategories`（rpc.js:1461）、`generateFileContent`（rpc.js:1469）、`createFile`（rpc.js:1477）。
- **5 核心概念**：server 级 RPC（无需会话）；`github.useLoggedInUser: false` 表示不使用已登录账户；`generateFileContent` 只渲染不写盘（省略 tools = 允许全部，空数组 = 全部禁止，见 JSDoc rpc.js:1462-1469）；`createFile` 绝不覆盖已有文件，错误以 author-visible 结果返回（rpc.js:1470-1477）。
- **6 关键执行流程**：
  1. 读取 `argv[2]` 作为 runtime 路径并启动客户端（[#L8-L18](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L8-L18)）。
  2. `validateName` 断言 `valid === true`；`listToolCategories` 取分组（[#L19-L27](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L19-L27)）。
  3. `generateFileContent(request)` 并断言 Markdown 中含 `tools: ['read', 'search']`（[#L28-L29](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L28-L29)）。
  4. 若给了项目路径：`createFile({ location: "project", projectPath, userConfigDir, enabledCategories: ["read"] })`，断言 `kind === "success"`（[#L31-L42](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L31-L42)）。
  5. 打印 JSON；`finally` 中 `stop()`（[#L43-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L43-L46)）。
- **7 如何运行**：`node examples/agent-file-authoring.mjs <runtime-path> [project-path]`（[#L10](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-file-authoring.mjs#L10)，**Verified**）。
- **8 需要的配置**：runtime 可执行文件路径（npm 用户用平台包内 wrapper，见 11.8.2）；无需凭据。
- **9 注意事项**：样例把 `userConfigDir` 也指向项目路径，避免写入真实用户目录（**Inferred**）；`request` 用 `Object.freeze` 冻结，暗示 RPC 不应修改调用方对象（**Inferred**）。
- **10 适合的实际场景**：IDE/Web 中的“新建 Agent”向导；仓库脚手架工具批量生成 `.agent.md` 文件。

### 11.10.3 agent-list.mjs（Intermediate · A · H+P）

- **1 名称**：agent-list —— 命令目录与 agent 元数据读取。
- **2 源码路径**：[nodejs/examples/agent-list.mjs#L1-L84](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L1-L84)
- **3 解决的问题**：在不发模型请求的前提下，取得完整 slash 命令目录（含参数语法）、context board 整合提示词长度，以及会话中自定义 agent 的元数据（可选包含 prompt 正文）和内置 agent 开关。
- **4 使用的 SDK API**：P：`client.rpc.commands.list({ includeUnavailable: true })`（rpc.js:1504）、`client.rpc.contextBoard.getConsolidationPrompt()`（rpc.js:1513）、`session.rpc.agent.list()`（rpc.js:5277）、`session.rpc.tools.getBuiltinAgentFlagOverrides()`（rpc.js:5712）；H：`createSession`（`inference.defaultProvider/providers`、`github.capi.enabled`、`agents.definitions`、`permissions.onRequest: approveAll`）、`session.disconnect()`。
- **5 核心概念**：`commands.list` 默认省略需要会话/认证的命令，`includeUnavailable` 返回完整目录与参数语法（rpc.js:1497-1504 JSDoc）；`agent.list` 默认只列自定义 agent，`includePrompt` 才返回作者写的 prompt；BYOK 占位 provider（`http://127.0.0.1:1`）+ 关闭 CAPI 实现“可建会话但无模型”。
- **6 关键执行流程**：
  1. 以 spawned-stdio 启动（[#L13-L21](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L13-L21)）。
  2. 取命令目录与整合 prompt，解析 `model` 命令的 `cliArgsJson`（[#L22-L33](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L22-L33)）。
  3. 创建带一个 `reviewer` agent 的离线会话（[#L34-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L34-L60)）。
  4. 对比 `agent.list()` 与 `agent.list({ includePrompt: true })`，并读取内置 agent 开关（[#L62-L69](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L62-L69)）。
  5. 断开会话、停止客户端（[#L79-L84](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L79-L84)）。
- **7 如何运行**：`node examples/agent-list.mjs <copilot-runtime-path>`（[#L10](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/agent-list.mjs#L10)）。
- **8 需要的配置**：runtime 路径；`apiKey: "example"` 为占位值（不要在真实代码中硬编码密钥，应从环境变量读取）。
- **9 注意事项**：`metadata.agents[0].prompt === undefined` 是断言的一部分——默认不泄露 prompt 正文，宿主 UI 列表可安全展示（**Verified** 于样例断言）。
- **10 适合的实际场景**：命令面板/自动补全；agent 选择器；离线集成测试（无需 Copilot 订阅）。

### 11.10.4 content-exclusion.ts（Beginner · B · P）

- **1 名称**：content-exclusion —— 会话前校验内容排除策略。
- **2 源码路径**：[nodejs/examples/content-exclusion.ts#L1-L26](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/content-exclusion.ts#L1-L26)
- **3 解决的问题**：策略来自命令行/配置文件/宿主设置时，用 runtime **同一个解析器**预先校验并规范化，避免“宿主接受但 runtime 拒绝”的不一致。
- **4 使用的 SDK API**：P：`client.rpc.contentExclusion.validatePolicies({ policiesJson })`（rpc.js:1182）。
- **5 核心概念**：输入是 JSON **字符串**；示例故意包含未知字段 `futureRuleField`、`futurePolicyField`，演示前向兼容；格式错误报 `Invalid JSON: ` 前缀、模式违规报字段路径（JSDoc rpc.js:1175-1182）。
- **6 关键执行流程**：1. 构造策略数组并 `JSON.stringify`（[#L9-L22](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/content-exclusion.ts#L9-L22)）；2. 调用校验并打印 `result.policies`（[#L23-L25](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/content-exclusion.ts#L23-L25)）。
- **7 如何运行**：库函数 `validateContentExclusionPolicies(client)`；用 11.8.3 的驱动方式在 `client.start()` 后调用。
- **8 需要的配置**：已启动的客户端；无需会话。
- **9 注意事项**：只做校验，不会把策略应用到任何会话（**Inferred**，JSDoc 称“without starting a session”）。
- **10 适合的实际场景**：企业宿主在启动阶段验证组织下发的排除规则（如 `secrets/**`）。

### 11.10.5 dynamic-context.ts（Intermediate · B · P）

- **1 名称**：dynamic-context —— 为后台记忆 agent 配置 context board。
- **2 源码路径**：[nodejs/examples/dynamic-context.ts#L1-L17](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/dynamic-context.ts#L1-L17)
- **3 解决的问题**：读取/设置会话的 context board 元数据，供宿主的后台记忆（整合）agent 使用。
- **4 使用的 SDK API**：P：`session.rpc.dynamicContext.getConfig()`（rpc.js:5002）、`setConfig(config)`（rpc.js:5008）；类型 `SessionDynamicContextConfig` 来自 `../src/generated/rpc.js`（非公开导出，**Unknown** 于本地镜像）。
- **5 核心概念**：`getConfig` 在缺失或不完整时返回显式 `null`；`setConfig` 同时设置“内部默认 agent 的工具排除”，且**不会**打开存储（JSDoc rpc.js:4997-5008）。与 agent-list 中的 `contextBoard.getConsolidationPrompt` 搭配理解（宿主启动整合 agent 时使用 runtime 提供的 prompt）。
- **6 关键执行流程**：before = getConfig → setConfig → after = getConfig → 返回前后对比 JSON（[#L9-L17](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/dynamic-context.ts#L9-L17)）。
- **7 如何运行**：库函数 `configureContextBoard(session, config)`；需改写 import 与类型（11.8.3）。
- **8 需要的配置**：已创建的会话；配置结构以生成类型为准（不在本地镜像中）。
- **9 注意事项**：配置字段语义未在 docs 中说明（**Unknown**），建议先 `getConfig` 观察现值再小步修改。
- **10 适合的实际场景**：带“长期记忆/上下文板”的宿主（后台 rem-agent 整理会话要点）。

### 11.10.6 fetch.mjs（Advanced · B · H+P）

- **1 名称**：fetch —— 通过 runtime 的连接级 HTTP 客户端发请求。
- **2 源码路径**：[nodejs/examples/fetch.mjs#L1-L142](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L1-L142)
- **3 解决的问题**：宿主/扩展需要复用 runtime 的网络栈（代理、凭据上下文）发 HTTP 请求，并在 text / stream / file 三种响应模式间选择；验证句柄所有权与下载文件生存期。
- **4 使用的 SDK API**：`RuntimeConnection.forSpawnedStdio({ path, env, workingDirectory })`；`github.token`（示例使用本地占位值）；P：`client.rpc.fetch.create`（rpc.js:1565）、`send`（rpc.js:1573）、`read`（rpc.js:1581）、`cancel`（rpc.js:1589）。
- **5 核心概念**：句柄只属于创建它的连接；text 模式默认 1 MiB 解码上限；stream 模式先返回响应头，再用 `fetch.read` 逐块（base64）读取；file 模式直接写 runtime 主机上的 `destinationPath`，RPC 只返回元数据；HTTP 错误状态码（如 503）不视为失败；已完成文件在取消/断开后保留，由调用方删除（[README.md#L279-L297](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L279-L297)，**Documented**；JSDoc rpc.js:1560-1589）。扩展中可通过 `JoinedSession.fetch` 使用同一组方法（[extension.ts#L77-L85](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L77-L85)）。
- **6 关键执行流程**：
  1. 临时目录 + `git init`；本地 HTTP 夹具提供 `/text`、`/stream`（206）、`/file`（503，3 MiB+17 字节）（[#L14-L30](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L14-L30)）。
  2. 以 `COPILOT_HOME=home` 启动客户端（[#L37-L49](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L37-L49)）。
  3. text：`create` → `send({ responseMode: "text" })`，断言 200 与正文（[#L50-L58](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L50-L58)）。
  4. stream：循环 `read` 直到 `done`，拼接 base64；`finally` 中 `cancel`（[#L59-L82](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L59-L82)）。
  5. file：返回结构只含 8 个元数据键、JSON 小于 2 KB；文件内容等于源字节；完成后 `cancel` 返回 `{ canceled: false }`（[#L83-L107](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L83-L107)）。
  6. `stop()` 之后文件仍在，调用方删除（[#L108-L112](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L108-L112)）。
- **7 如何运行**：头注释 `node src/sdk/nodejs/examples/fetch.mjs /path/to/copilot-runtime`（[#L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L3)）与用法 `node fetch.mjs <same-checkout copilot-runtime path>`（[#L13](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L13)）。它从 `../dist/index.js` 导入（[#L10](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/fetch.mjs#L10)），外部用户需改为 `"@microsoft/copilot-sdk"`（**Inferred**）。
- **8 需要的配置**：runtime 路径；`git` 在 PATH 中；可绑定 127.0.0.1 的本地端口。
- **9 注意事项**：注意区分 **RPC `fetch.*`** 与 **内置工具 `web_fetch`**：后者在 Probe 1.0.95 中拒绝 loopback 地址（`WebFetchBlockedUrlError`，**Verified (Probe 1.0.95)**，见 `07-web-search.md`），而本样例断言 `fetch.*` 能访问 127.0.0.1——两者是不同通道（**Inferred**）。stream 模式的字节要穿过 JSON-RPC，大响应应使用 file 模式。
- **10 适合的实际场景**：宿主侧下载（遵循 runtime 代理设置）；扩展中的受控 HTTP 访问；大文件落盘后交给工具处理。

### 11.10.7 file-logging.mjs（Advanced · B* · H+P）

- **1 名称**：file-logging —— 宿主日志写入受授权文件并脱敏。
- **2 源码路径**：[nodejs/examples/file-logging.mjs#L1-L52](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L1-L52)
- **3 解决的问题**：SDK 宿主希望把自己的日志交给 runtime 的 logger 写到一个**由 native 宿主带外授权**的文件，并让 runtime 的秘密过滤器统一脱敏。
- **4 使用的 SDK API**：`RuntimeConnection.forSpawnedStdio({ path, env })`；P：`client.rpc.logging.file.open/write/flush/close`（rpc.js:737/743/749/755）、`client.rpc.secrets.filter`（rpc.js:608）；`client.stop()` 返回的错误数组。
- **5 核心概念**：请求**不能**选择路径——`open` 只能打开 native 宿主授予的目标（JSDoc rpc.js:730-737）；样例通过环境变量 `COPILOT_SDK_FILE_LOG_PATH` 让 native wrapper “在读取 RPC 请求之前绑定该宿主设置”（[#L16-L21](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L16-L21)）；`secrets.filter` 需要 runtime 环境中 `COPILOT_ENABLE_SECRET_FILTERING=true`（JSDoc rpc.js:601-608）；`open({ secretValues })` 额外登记需要脱敏的值。
- **6 关键执行流程**：1. 启动（[#L13-L27](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L13-L27)）；2. `open({ secretValues: ["example-secret"] })`（[#L28-L30](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L28-L30)）；3. `secrets.filter` 断言已脱敏（[#L31-L37](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L31-L37)）；4. `write → flush → close`（[#L38-L44](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L38-L44)）；5. 读文件断言不含秘密（[#L45-L48](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L45-L48)）；6. `stop()` 错误聚合抛出（[#L49-L52](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L49-L52)）。
- **7 如何运行**：`node examples/file-logging.mjs <runtime-path> <output-path>`（[#L10](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/file-logging.mjs#L10)）；从 `../dist/index.js` 导入，需改写。
- **8 需要的配置**：环境变量 `COPILOT_SDK_FILE_LOG_PATH`、`COPILOT_ENABLE_SECRET_FILTERING=true`；必须用子进程传输——进程内传输拒绝 `env`（[client.ts#L1248-L1253](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1248-L1253)，**Verified**）。
- **9 注意事项**：`COPILOT_SDK_FILE_LOG_PATH` 只出现在本样例注释中，README/docs 无说明，发布版 wrapper 是否支持为 **Unknown**；写入需按顺序 `await` 后再 flush/close（JSDoc）。
- **10 适合的实际场景**：合规审计日志、在日志落盘前统一脱敏、多组件共用 runtime 的秘密过滤规则。

### 11.10.8 git-repository.ts（Advanced · C · I）

- **1 名称**：git-repository —— 无网络的仓库检查与任务 worktree 创建。
- **2 源码路径**：[nodejs/examples/git-repository.ts#L1-L43](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/git-repository.ts#L1-L43)
- **3 解决的问题**：宿主在不触发 merge-base 探测与网络请求的前提下获取仓库上下文/工作区状态，并为并行任务创建 worktree、继承主仓库信任。
- **4 使用的 SDK API**：I（经 `client["internalRpc"]`）：`git.findRoot`（rpc.js:2292）、`git.workingDirectoryContext`（rpc.js:2438）、`git.workingTreeStatus`（rpc.js:2340）、`git.createWorktreeFromBase`（rpc.js:2372）、`git.inheritWorktreeTrust`（rpc.js:2402）。
- **5 核心概念**：`includeBaseCommit: false` 避免 merge-base 探测；worktree 名称冲突自动加后缀（`allowSuffix`）；信任只能从**仓库根**继承到 worktree，子目录信任不会扩大为整仓信任（JSDoc rpc.js:2389-2402）。`git.workingDirectoryContext` 的 JSDoc 明确说它是“迁移管道，不是给消费者依赖的接口”（rpc.js:2431-2438）。
- **6 关键执行流程**：`findRoot` → 若找到则并行 `workingDirectoryContext` + `workingTreeStatus`（[#L8-L18](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/git-repository.ts#L8-L18)）；`createWorktreeFromBase({ baseRef: "HEAD", allowSuffix: true })` → `inheritWorktreeTrust`，失败只告警（[#L21-L43](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/git-repository.ts#L21-L43)）。
- **7 如何运行**：库函数 `inspectGitRepository(client, cwd)`、`createTaskWorktree(client, cwd, branch, configDir?)`；需源码 checkout 中的类型（`internalRpc` 对发布 `.d.ts` 可能不可见，见 11.4）。
- **8 需要的配置**：本地 git 仓库；有权限写 worktree 目录。
- **9 注意事项**：内部 API，无兼容性承诺；生产代码可先用公开的 `session.rpc.metadata.getWorkingDirectoryContext`（session-policy 中使用）替代只读部分（**Inferred**）。
- **10 适合的实际场景**：并行编码 agent（每任务一个 worktree）、CI 机器人。

### 11.10.9 github-mcp-config.ts（Advanced · C · I）

- **1 名称**：github-mcp-config —— 会话前预览内置 GitHub MCP 暴露面。
- **2 源码路径**：[nodejs/examples/github-mcp-config.ts#L1-L14](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/github-mcp-config.ts#L1-L14)
- **3 解决的问题**：IDE/ACP 宿主在创建会话前想知道“内置 GitHub MCP 将暴露哪些工具、来源归属与工作区限制”。
- **4 使用的 SDK API**：I：`client["internalRpc"].mcp.resolveGitHubConfig({ settings, flags, session })`（rpc.js:3390）。
- **5 核心概念**：`settings.githubMcpToolsets: ["projects"]`、`flags.additionalTools: ["get_file_contents"]`、`session.disableFormDeferral: true` 三层输入；仅策略查询时不解析凭据、不探测宿主（JSDoc rpc.js:3383-3390）。
- **6 关键执行流程**：单次调用并返回结果（[#L8-L14](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/github-mcp-config.ts#L8-L14)）。
- **7 如何运行**：库函数 `previewGitHubMcpConfig(client)`。
- **8 需要的配置**：已启动客户端；如需构建无秘密描述符，需要认证所有者（JSDoc）。
- **9 注意事项**：内部 API；GitHub MCP 的 `web_search` 等能力见 `07-web-search.md`。
- **10 适合的实际场景**：在设置页展示“将启用的 GitHub 工具集”，或在策略审计中核对暴露面。

### 11.10.10 host-helper-services.ts（Advanced · B/C · H+P+I）

- **1 名称**：host-helper-services —— 宿主辅助服务合集。
- **2 源码路径**：[nodejs/examples/host-helper-services.ts#L1-L125](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L1-L125)
- **3 解决的问题**：五个宿主常见需求：跟随云任务（不拿 bearer）、读取云会话连接目标、删除云任务前要求凭据、检查本地会话是否有事件日志并构造安全的交互 shell 环境、为 MCP 配置 UI 暂存凭据。
- **4 使用的 SDK API**：I：`session["internalRpc"].remote.attachMissionControl`（rpc.js:6857）、`cloudTasks.getSession`（rpc.js:3778）、`cloudTasks.delete`（rpc.js:3762）；P：`client.rpc.sessions.hasEvents`（rpc.js:446）、`client.rpc.shell.buildInteractiveEnvironment`（rpc.js:1617）、`client.rpc.mcp.secrets.save/delete`（rpc.js:1251/1257）；公开类型 `McpSecrets*`、`SessionsHasEvents*`、`ShellBuildInteractiveEnvironment*`（[index.ts#L109-L126](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L109-L126)、[#L164-L246](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L164-L246)）。
- **5 核心概念**：凭据始终留在 runtime 所有者处、每次请求重新解析（attachMissionControl/cloudTasks JSDoc）；`cloudTasks.getSession` 把 404 作为非 ok 结果返回而非抛错；`buildInteractiveEnvironment` 只基于调用方提供的环境过滤（移除凭据/遥测变量 + Git 加固 + 额外屏蔽名），从不读取 runtime 自身环境；MCP 秘密以 `${secret:<id>}` 占位符引用，`usedKeychain` 指示是否进入系统钥匙串。
- **6 关键执行流程（主入口）**：1. 要求隔离配置目录参数（[#L107-L111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L107-L111)）；2. `forSpawnedStdio({ path: process.env.COPILOT_CLI_PATH, baseDirectory })`（[#L112-L118](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L112-L118)）；3. `stageMcpCredential`：save → delete → 返回占位符（[#L93-L105](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L93-L105)）；4. `stop()`。其余函数为库函数（[#L21-L90](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L21-L90)）。
- **7 如何运行**：`tsx examples/host-helper-services.ts <isolated-config-directory>`（[#L110](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/host-helper-services.ts#L110)）；`COPILOT_CLI_PATH` 可选（未设置则用 bundled runtime，11.8.2）。
- **8 需要的配置**：隔离目录（避免写入真实钥匙串/配置）；云任务函数需要 GitHub 认证与 Mission Control 访问权限。
- **9 注意事项**：示例中 `GITHUB_TOKEN: "example-secret-that-must-not-reach-the-shell"` 是用来证明被过滤的假值；`empty` 模式下 SDK 会设置 `COPILOT_DISABLE_KEYTAR=1` 禁用钥匙串（[client.ts#L4585-L4591](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4585-L4591)）。
- **10 适合的实际场景**：IDE 终端宿主、MCP 配置界面、云端编码任务的跟随/管理面板。

### 11.10.11 ide-mcp.ts（Advanced · B · H+P）

- **1 名称**：ide-mcp —— 把 IDE 作为会话级 MCP 服务器接入。
- **2 源码路径**：[nodejs/examples/ide-mcp.ts#L1-L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts#L1-L40)
- **3 解决的问题**：连接 IDE 的本地 HTTP 端点，读取连接状态、调用 IDE 工具（如 `get_selection`）、监听选区变化，并在结束时只清理 IDE 端点。
- **4 使用的 SDK API**：H：`session.on("ide.selection_changed", ...)`（事件定义 [session-events.ts#L2287-L2326](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2287-L2326)）；P：`session.rpc.mcp.startServer({ serverName: "ide", config })`（rpc.js:4248）、`session.rpc.mcp.ide.state()`（rpc.js:4161）、`session.rpc.mcp.callTool(...)`（rpc.js:4170）、`session.rpc.mcp.stopServer({ serverName: "ide", transport: "local-http" })`（rpc.js:4260）。
- **5 核心概念**：`startServer` 是会话级、临时的，不修改持久 MCP 配置（JSDoc rpc.js:4229-4248）；配置类型用 `Extract<Parameters<...>[0]["config"], { type: "local-http" }>` 从生成类型中“抠”出来（[#L7-L10](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts#L7-L10)）——这是不依赖 deep import 的类型技巧；IDE 调用需要本地宿主权限，IDE 断开时 `callTool` 返回 `null`，`open_diff` 等待用户操作，其他 IDE 调用 60 秒超时（JSDoc rpc.js:4163-4170）。
- **6 关键执行流程**：订阅选区事件 → `startServer` → `ide.state()` → `callTool(get_selection)` → 返回 `{ state, unsubscribe }`，异常时先退订（[#L13-L33](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts#L13-L33)）；断开：`stopServer({ transport: "local-http" })` → 再读状态（[#L35-L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts#L35-L40)）。
- **7 如何运行**：库函数 `connectToIdeExample(session, options)` / `disconnectFromIdeExample(session)`。
- **8 需要的配置**：一个正在运行、暴露本地 HTTP MCP 端点的 IDE 扩展；端点与工作区路径是 **runtime 主机**上的路径（[#L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/ide-mcp.ts#L12)）。
- **9 注意事项**：`stopServer` 带 `transport: "local-http"` 时只做端点清理，保留同名普通服务器（JSDoc rpc.js:4255-4260）；远程 SDK 客户端与 runtime 不在同一主机时路径含义不同。
- **10 适合的实际场景**：自研编辑器/IDE 插件与 Agent 共享选区、打开 diff 等交互。

### 11.10.12 inspect-local-models.ts（Advanced · B · H+P）

- **1 名称**：inspect-local-models —— 本地模型管理器状态与变更监听。
- **2 源码路径**：[nodejs/examples/inspect-local-models.ts#L1-L77](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L1-L77)
- **3 解决的问题**：桌面宿主在创建聊天会话前检查本地（on-device）模型管理器，并可长轮询其变化。
- **4 使用的 SDK API**：`RuntimeConnection.forSpawnedStdio()` + `baseDirectory`；P：`client.rpc.localModels.configure`（rpc.js:663）、`watch({ afterRevision }, signal)`（rpc.js:678）、`inspect()`（rpc.js:669）；类型 `LocalModelsConfigureRequest`、`LocalModelsSnapshot`（[index.ts#L164-L246](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L164-L246)）。
- **5 核心概念**：管理器、作业、文件、进度与取消都**归属于本 SDK 连接**（JSDoc rpc.js:656-663）；`watch` 只返回更新的 revision，连接关闭会取消等待；第二个参数 `signal` 映射为 JSON-RPC 取消；取消时错误码 `-32800` 被视为正常结束（[#L58-L67](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L58-L67)）。本地模型 JSON 有专用编解码器（[localModelJson.ts#L12-L21](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L12-L21)）。
- **6 关键执行流程**：1. `configure({ enabled: true, catalogEnabled: false, includeDev: false, streamerMode: false })`（[#L14-L22](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L14-L22)）；2. 打印 `enabled/modelsDirectory/operations`（[#L36-L43](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L36-L43)）；3. `--watch` 时循环 `watch` 直到 SIGINT（[#L44-L57](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L44-L57)）；4. 结束后 `inspect()`（[#L71-L72](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L71-L72)）。
- **7 如何运行**：用法 `inspect-local-models.ts <config-directory> [--watch]`（[#L26](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts#L26)），用 `tsx` 执行（**Inferred**）。
- **8 需要的配置**：隔离配置目录；本地模型能力依赖 runtime 与平台（**Unknown**：具体支持哪些模型源未在 docs 中说明）。
- **9 注意事项**：`catalogEnabled: false` 避免访问在线目录；不同连接互相看不到对方的作业。
- **10 适合的实际场景**：桌面应用中的“本地模型”设置页、下载进度面板。

### 11.10.13 internal-feature-flags.ts（Expert · D · I + 原始 JSON-RPC）

- **1 名称**：internal-feature-flags —— 特性开关目录、静态解析优先级与会话谓词。
- **2 源码路径**：[nodejs/examples/internal-feature-flags.ts#L1-L131](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L1-L131)
- **3 解决的问题**：面向 runtime/SDK 贡献者：验证特性开关的声明目录、静态解析的优先级（声明 → 环境 → 设置 → 显式覆盖），以及会话级设置谓词在 `options.update` 后保持不变。
- **4 使用的 SDK API**：不使用 `CopilotClient`；直接用 `vscode-jsonrpc/node` 的 `createMessageConnection` 与生成工厂：I `createInternalServerRpc` → `connect`（rpc.js:3301）、`featureFlags.listMetadata`（rpc.js:3195）、`featureFlags.resolve`（rpc.js:3203）；I `createInternalSessionRpc` → `session.settings.evaluatePredicate`（rpc.js:7184）；P `createSessionRpc` → `session.options.update`（rpc.js:5644）；原始请求 `"session.create"`（带 `SessionOpenOptions.experiments`）与 `"session.destroy"`。
- **5 核心概念**：静态解析**不**应用 `COPILOT_EXP_*` 实验分配（断言 `experimentOnly === false`，[#L31-L35](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L31-L35)），直接开关环境变量、`enabledFeatureFlags` 设置、`flagOverrides` 依次生效（[#L37-L52](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L37-L52)）；会话谓词 `githubIqEnabled` 在会话创建时锁定，`options.update` 修改设置后仍为 `true`（[#L70-L76](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L70-L76)）。
- **6 关键执行流程**：
  1. 临时 `COPILOT_HOME`，手动 `spawn(runtime, ["--server", "--stdio", "--no-auto-login", "--no-auto-update"])`，`COPILOT_CONNECTION_TOKEN` 置空（[#L99-L109](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L99-L109)）。
  2. `createMessageConnection(child.stdout, child.stdin).listen()`（[#L111-L112](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L111-L112)）。
  3. `connect({})` → `listMetadata()`，校验 `DYNAMIC_INSTRUCTIONS_RETRIEVAL_MCP` 的元数据与实验环境变量名（[#L23-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L23-L28)）。
  4. 四次 `resolve` 验证优先级（[#L30-L52](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L30-L52)）。
  5. 原始 `session.create` → 谓词 → `options.update` → 谓词 → `session.destroy`（[#L54-L77](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L54-L77)）。
  6. 与子进程退出 `Promise.race`；最后关闭 stdin 并断言退出码 0（[#L113-L131](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L113-L131)）。
- **7 如何运行**：用法 `tsx examples/internal-feature-flags.ts <copilot-runtime-path>`（[#L96](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-feature-flags.ts#L96)）；README 给出完整命令：在 **runtime 仓库根目录**设置 `COPILOT_RUNTIME_PROVIDER_LIB="$PWD/bazel-bin/src/native/runtime/runtime.node"`，用 `src/sdk/nodejs/node_modules/.bin/tsx` 运行，并传入 `"$PWD/bazel-bin/src/runtime-bin/copilot-runtime"`（[README.md#L2691-L2713](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2691-L2713)，**Documented**）。期望输出：`staticResolution` 依次为 `false/true/false/true`，`lifecycleViaExistingMethods` 为 `[true, true]`。
- **8 需要的配置**：Bazel 构建的 runtime launcher 与 provider（`runtime.node`）；`vscode-jsonrpc`；`tsx`。
- **9 注意事项**：README 明确“特性开关与设置谓词方法是内部的，不是公开 SDK API”（[README.md#L2713](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2713)）。`evaluatePredicate` 的 JSDoc 写着“callable in-process only”（rpc.js:7184 附近），而样例经 stdio 调用——语义差异为 **Unknown**（列入待确认）。`"session.destroy"` 既不在生成包装中，也未被 SDK 源码使用（**Verified** 缺失；语义 **Unknown**）。绕过 `CopilotClient` 意味着没有 `verifyProtocolVersion` 的协议版本检查（[client.ts#L4096](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4096)）。
- **10 适合的实际场景**：只适合 runtime/SDK 贡献者验证特性开关逻辑；应用开发不应依赖。

### 11.10.14 internal-user-settings.ts（Expert · C · P+I）

- **1 名称**：internal-user-settings —— 用户设置的读写事务与精确数值模式。
- **2 源码路径**：[nodejs/examples/internal-user-settings.ts#L1-L283](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L1-L283)
- **3 解决的问题**：为“设置编辑器”类宿主演示 10 种设置操作：JSON 兼容读取、校验+更新、hook 开关、托管策略保留、条件更新（含 `-0`、bigint、错误数据中的 `applied`）、整文件编辑、按键写入、对外展示脱敏。
- **4 使用的 SDK API**：P（`createServerRpc` 类型）：`user.settings.get`（rpc.js:934，支持 `{ numericMode }`）、`user.settings.set`（rpc.js:943）；I（`createInternalServerRpc` 类型）：`user.settings.validate`（3111）、`update`（3086）、`setHookDisabled`（2860）、`loadForEdit`（3100）、`normalize`（3037）、`writeAll`（3068）、`writeKey`（3062）、`applyTopKey`（3056）、`edit`（3026）、`managedSettings.ingestAndRetain`（3266）、`settings.redactValueForDisplay`（3562）；`ResponseError`（vscode-jsonrpc）；公开类型 `JsonValue`、`UserSettingsJsonValue`。
- **5 核心概念**：设置读取默认拒绝不安全整数，`numericMode: "exact"` 才保留 bigint；条件更新完成后即使响应解码失败，`applied` 也保存在错误数据中，**不要自动重试**（[settingsJson.ts#L26-L33](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/settingsJson.ts#L26-L33)，**Verified**）；`update` 合并对象字段而 `set` 替换顶层键；`ifFieldsMatch` 中缺失字段等价于 `null`（JSDoc rpc.js:3086 附近）；写整文件前先 `normalize`，否则遗留键会遮蔽规范键（JSDoc rpc.js:3037 附近）。
- **6 关键执行流程**（按函数）：`readJsonCompatibleSettings`（[#L10-L21](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L10-L21)）→ `editUserSettings`（[#L24-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L24-L46)）→ `setHookEnabled`（[#L48-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L48-L60)）→ `retainHostPolicy`（[#L66-L76](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L66-L76)）→ 三种条件更新（[#L78-L137](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L78-L137)）→ 精确模式修订号匹配（[#L139-L171](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L139-L171)）→ 整文件编辑（[#L173-L204](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L173-L204)）→ 四种写入方式对比（[#L206-L245](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L206-L245)）→ 公开 API 编辑/展示（[#L247-L283](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L247-L283)）。
- **7 如何运行**：纯库文件，无入口；参数是生成工厂返回对象的子树，需要源码 checkout 才能拿到内部工厂类型。
- **8 需要的配置**：可写的配置目录（`configDir`）；存在 `voice`、`statusLine` 等设置键（样例假设）。
- **9 注意事项**：文件注释“Internal host example; these methods are not part of the public SDK API.”（[#L23](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/internal-user-settings.ts#L23)）；12 个设置方法未被共享 RPC 索引收录（11.4）。
- **10 适合的实际场景**：CLI `/settings` 类界面、IDE 设置面板、企业策略宿主。

### 11.10.15 lsp.ts（Intermediate · B · P）

- **1 名称**：lsp —— 语言服务器清单与预热。
- **2 源码路径**：[nodejs/examples/lsp.ts#L1-L22](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/lsp.ts#L1-L22)
- **3 解决的问题**：先在不启动任何服务器的情况下读取进程级 LSP 配置，再为某个会话加载合并配置并预热语言服务器。
- **4 使用的 SDK API**：P：`client.rpc.lsp.list({ workingDirectory })`（rpc.js:1670）、`session.rpc.lsp.list({ force: true })`（rpc.js:5661）、`session.rpc.lsp.start({})`（rpc.js:5669）。
- **5 核心概念**：server 级清单使用宿主配置目录与持久化的工作区信任；会话级清单使用会话设置与激活的插件，`force` 从磁盘重载；`start` 在会话的 LSP 沙箱策略下初始化并保留服务器，客户端租约/回调/进程生命周期由 runtime 持有（JSDoc）。
- **6 关键执行流程**：global list → scoped list(force) → start → 返回 `{ globalServers, sessionServers, warmServers, errors }`（[#L8-L22](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/lsp.ts#L8-L22)）。
- **7 如何运行**：库函数 `inspectLanguageServers(client, session, workingDirectory)`；驱动见 11.8.3（已类型检查）。
- **8 需要的配置**：仓库中已有 LSP 配置（具体配置文件格式见 runtime 文档，本快照 docs 未详述，**Unknown**）。
- **9 注意事项**：`start` 会真正启动语言服务器进程，受沙箱策略约束（见 `13-security-sandbox.md`）。
- **10 适合的实际场景**：需要“跳转定义/诊断”等代码智能的编码 agent；会话启动时预热 LSP 降低首轮延迟。

### 11.10.16 manage-local-model.ts（Advanced · B · H+P）

- **1 名称**：manage-local-model —— 带租约与补偿的本地模型注册事务。
- **2 源码路径**：[nodejs/examples/manage-local-model.ts#L1-L95](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/manage-local-model.ts#L1-L95)
- **3 解决的问题**：桌面模型管理器保存或恢复一个模型注册，而不依赖其来源会话；失败时自动回滚。
- **4 使用的 SDK API**：P：`client.rpc.azureMl.acquireFamily`（rpc.js:1128）、`registration`（rpc.js:1082，`operation: "upsert" | "restore"`）、`releaseFamily`（rpc.js:1136）、`hardware`（rpc.js:1088）；公开类型 `AzureMlAcquireFamilyRequest`、`AzureMlRegistrationResult`、`ModelProviderSaveConfigurationRequest`。
- **5 核心概念**：连接级“模型家族变更租约”覆盖传输、激活、注册与清理；`registration` 捕获旧行用于补偿、不改变任何活动会话；`hardware` 只读显存，不启动模型服务器（JSDoc rpc.js:1075-1136）。
- **6 关键执行流程**：`acquireFamily` → `registration(upsert)`，若 `kind !== "written"` 抛错 → 执行 `activate(saved)` → 失败且有 `before` 时 `registration(restore)` → 无论成败 `releaseFamily` → 单个错误原样抛出，多个错误 `AggregateError`（[#L16-L58](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/manage-local-model.ts#L16-L58)）。
- **7 如何运行**：`manage-local-model.ts inspect <config-directory>` 或 `manage-local-model.ts save <config-directory> <azureml-model-name> <entries.json>`（[#L63-L65](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/manage-local-model.ts#L63-L65)），用 `tsx` 执行（**Inferred**）。
- **8 需要的配置**：隔离配置目录；`entries.json`（`ModelProviderSaveConfigurationRequest`）；`registry: "azureml"` 的模型名。
- **9 注意事项**：补偿本身也可能失败，样例把补偿错误一并聚合；Azure ML 本地模型的可用性依赖平台/硬件（**Unknown**）。
- **10 适合的实际场景**：任何“外部持久状态 + 可能失败的激活步骤”的事务化写入（模型、插件、配置）。

### 11.10.17 memory-import.ts（Intermediate · B · P）

- **1 名称**：memory-import —— 显式导入一条记忆。
- **2 源码路径**：[nodejs/examples/memory-import.ts#L1-L18](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/memory-import.ts#L1-L18)
- **3 解决的问题**：把一条用户请求的事实（如“项目用 `pnpm test` 跑测试”）导入会话的云记忆服务，不做推理、不回退到本地存储。
- **4 使用的 SDK API**：P：`session.rpc.memory.importRecord({ scope, subject, fact, reason, citations })`（rpc.js:5785）。
- **5 核心概念**：走会话的凭据、仓库、记忆策略、权限检查、秘密过滤与遥测；冲突与服务失败直接返回，无本地/宿主存储回退（JSDoc rpc.js:5785 附近）。与 `state.memory` 会话选项的关系见 `05-session-context.md`。
- **6 关键执行流程**：单次 `importRecord` → 打印 `result.status`（[#L8-L18](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/memory-import.ts#L8-L18)）。
- **7 如何运行**：库函数 `importExampleMemory(session)`。
- **8 需要的配置**：已认证、启用云记忆服务的会话（`empty` 模式默认关闭记忆，[client.ts#L2253-L2258](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2253-L2258)）。
- **9 注意事项**：`reason`、`citations` 字段帮助后续审计；不要导入含秘密的事实（虽有秘密过滤，仍应最小化）。
- **10 适合的实际场景**：从其他助手迁移记忆；团队约定的初始化“种子事实”。

### 11.10.18 model-token-prices.ts（Beginner · B · P）

- **1 名称**：model-token-prices —— 模型 token 价格与计价单位。
- **2 源码路径**：[nodejs/examples/model-token-prices.ts#L1-L25](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/model-token-prices.ts#L1-L25)
- **3 解决的问题**：把 `models.list` 中的价格与 `models.listTokenPriceUnits` 返回的单位（AI Credits 或 nano-AIU）按模型 ID 关联。
- **4 使用的 SDK API**：P：`client.rpc.models.list(selection)`（rpc.js:1057）、`client.rpc.models.listTokenPriceUnits(selection)`（rpc.js:1071）；类型 `ModelsListRequest`（生成类型，经 deep import）。
- **5 核心概念**：两次调用必须使用**相同**的账户选择参数（JSDoc rpc.js:1071 附近）；只输出同时有价格与单位的模型。计费概念见 `12-auth-models.md` 与 [docs/features/usage-and-billing.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md)。
- **6 关键执行流程**：list → listTokenPriceUnits → `Map(modelId→unit)` → `flatMap` 过滤（[#L9-L25](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/model-token-prices.ts#L9-L25)）。
- **7 如何运行**：库函数 `formatModelTokenPrices(client, selection)`；类型改为 `Parameters<CopilotClient["rpc"]["models"]["list"]>[0]`（**Inferred**）。
- **8 需要的配置**：已认证账户（模型列表面向已认证用户）。
- **9 注意事项**：高层 `client.listModels()` 与 `client.rpc.models.list()` 都保留模型的 `provider` 引用（[README.md#L27-L35](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L27-L35)）。
- **10 适合的实际场景**：成本面板、模型选择器中展示单价。

### 11.10.19 persist-discovered-model.ts（Intermediate · B · H+P）

- **1 名称**：persist-discovered-model —— 把发现的模型写入已保存的 provider 配置。
- **2 源码路径**：[nodejs/examples/persist-discovered-model.ts#L1-L53](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/persist-discovered-model.ts#L1-L53)
- **3 解决的问题**：发现一个本地模型（示例为 Ollama 兼容端点）后持久保存，且**不覆盖**已有 provider 的凭据。
- **4 使用的 SDK API**：H：`toSavedProviderConfiguration`（[providerConfiguration.ts#L10-L24](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/providerConfiguration.ts#L10-L24)，只复制 `name/type/wireApi/transport/baseUrl/localModel/azure/modelProvider`，不含 `apiKey` 等凭据）、`RuntimeConnection.forInProcess()` / `forSpawnedStdio()`；P：`client.rpc.providers.config.addModel`（rpc.js:651）。
- **5 核心概念**：持久化操作“不改变任何活动会话”（JSDoc rpc.js:651 附近）；同一脚本可选进程内或子进程传输，`baseDirectory` 与工厂结果展开合并（[#L30-L38](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/persist-discovered-model.ts#L30-L38)）。
- **6 关键执行流程**：选择传输 → `start` → `addModel({ provider: toSavedProviderConfiguration(...), model })` → 打印结果 → `stop`（[#L14-L53](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/persist-discovered-model.ts#L14-L53)）。
- **7 如何运行**：`persist-discovered-model.ts <base-directory> [stdio|inprocess]`（[#L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/persist-discovered-model.ts#L28)），用 `tsx` 执行（**Inferred**）。
- **8 需要的配置**：隔离 `baseDirectory`；示例 provider `baseUrl: "http://127.0.0.1:11434/v1"`、`type: "openai"`、模型 `llama3`。
- **9 注意事项**：凭据应通过 BYOK 会话选项或安全存储单独提供（见 `12-auth-models.md`）。
- **10 适合的实际场景**：“检测到本地模型，是否添加？”类引导流程。

### 11.10.20 plugin-discovery.ts（Intermediate · B · P）

- **1 名称**：plugin-discovery —— 插件与 MCP 发现、市场目录查询。
- **2 源码路径**：[nodejs/examples/plugin-discovery.ts#L1-L58](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/plugin-discovery.ts#L1-L58)
- **3 解决的问题**：启动器在打开会话前恢复已退役默认市场；在不改设置的前提下检查某次调用会发现哪些插件与 MCP 服务器；在会话内搜索市场并检查更新但不安装。
- **4 使用的 SDK API**：P：`client.rpc.plugins.marketplaces.migrateRetiredDefault()`（rpc.js:158）、`client.rpc.plugins.list(invocation)`（rpc.js:83）、`client.rpc.mcp.discover({ ...invocation, includeConfiguration: true })`（rpc.js:1272）、`session.rpc.options.update({ enableConfigDiscovery })`（rpc.js:5644）、`session.rpc.plugins.marketplaces.search`（rpc.js:4017）、`session.rpc.plugins.checkUpdate`（rpc.js:4040）、`session.rpc.plugins.marketplaces.checkUpdate`（rpc.js:4025）。
- **5 核心概念**：`plugins.list` 是只读发现上下文，runtime 自己解析账户/策略/信任；市场搜索不是 Agent Finder 搜索；更新检查从不刷新或修改 checkout（JSDoc）。插件目录概念见 [docs/features/plugin-directories.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/plugin-directories.md)。
- **6 关键执行流程**：三个独立函数（[#L8-L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/plugin-discovery.ts#L8-L12)、[#L15-L37](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/plugin-discovery.ts#L15-L37)、[#L40-L58](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/plugin-discovery.ts#L40-L58)）。
- **7 如何运行**：库函数，需驱动。
- **8 需要的配置**：工作目录与可选插件目录；市场搜索需要会话凭据。
- **9 注意事项**：`options.update` 只修改“真正可变”的会话选项子集（JSDoc rpc.js:5644 附近）。
- **10 适合的实际场景**：插件管理器、启动器、组织内部插件市场。

### 11.10.21 session-folder-trust.mjs（Advanced · A · H+P）

- **1 名称**：session-folder-trust —— 会话级文件夹信任与陈旧确认防护。
- **2 源码路径**：[nodejs/examples/session-folder-trust.mjs#L1-L82](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L1-L82)
- **3 解决的问题**：用户确认“信任此文件夹”时，只对**当前会话、当前工作目录**生效；若工作目录在确认前已改变，拒绝该确认。
- **4 使用的 SDK API**：H：`RuntimeConnection.forSpawnedStdio({ path, env })`、`createSession`（`workingDirectory`、`enableConfigDiscovery`、`model: "example/example-model"`、`inference.providers/models`、`github.capi.enabled: false`、`approveAll`）；P：`session.rpc.permissions.folderTrust.isTrusted`（rpc.js:6142）、`addSessionTrusted`（rpc.js:6150）、`session.rpc.metadata.setWorkingDirectory`（rpc.js:6251）。
- **5 核心概念**：`addSessionTrusted` 不修改保存的信任列表；路径必须等于当前目录，防止陈旧确认信任到别的工作区；托管策略仍适用（JSDoc rpc.js:6150 附近）；`setWorkingDirectory` 对本地会话先校验绝对且存在的路径（rpc.js:6251 附近）。
- **6 关键执行流程**：
  1. 隔离 `COPILOT_HOME`，创建两个 git 仓库并取 `realpath`（[#L14-L31](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L14-L31)）。
  2. 用同一配置创建 `session` 与 `sibling`（[#L33-L52](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L33-L52)）。
  3. 初始不受信任 → `addSessionTrusted` → 本会话受信任、兄弟会话不受信任（[#L53-L59](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L53-L59)）。
  4. 切换工作目录后再次确认旧路径被拒绝（错误含 “workspace changed before accepting folder trust”），旧目录变为不受信任（[#L61-L67](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L61-L67)）。
- **7 如何运行**：`node src/sdk/nodejs/examples/session-folder-trust.mjs /path/to/copilot-runtime`（[#L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L3)）或 `node session-folder-trust.mjs <same-checkout copilot-runtime path>`（[#L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L12)）；以包名导入，可直接配合 npm 包使用（**Inferred**）。
- **8 需要的配置**：`git`；runtime 路径；无需认证（BYOK 占位 + CAPI 关闭）。
- **9 注意事项**：路径比较前先 `realpath`（macOS `/tmp` 软链等）；信任不会跨会话共享。
- **10 适合的实际场景**：IDE/桌面应用的“是否信任此文件夹”对话框；多工作区宿主。

### 11.10.22 session-import.ts（Intermediate · B · H+P）

- **1 名称**：session-import —— 导入外部对话历史。
- **2 源码路径**：[nodejs/examples/session-import.ts#L1-L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-import.ts#L1-L41)
- **3 解决的问题**：把另一个系统中的对话（含一次工具调用）追加到会话历史，**不**运行模型、**不**执行工具。
- **4 使用的 SDK API**：P：`session.rpc.history.importConversation({ events })`（rpc.js:6324）；H：`session.getEvents()`（[session.ts#L3303-L3309](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3303-L3309)，wire 方法 `session.getMessages`）。
- **5 核心概念**：导入批次先校验再追加，runtime 生成原生事件 ID 与时间戳，并在返回前刷新事件写入器；应在发送新 prompt 之前调用（JSDoc rpc.js:6324 附近）；事件间用 `toolCallId` 关联（`assistant.message.toolRequests` ↔ `tool.execution_start/complete`）。
- **6 关键执行流程**：生成 `toolCallId` → 导入 5 个事件（user.message → assistant.message(toolRequests) → tool.execution_start → tool.execution_complete → assistant.message）→ `getEvents()` 返回完整事件（[#L9-L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-import.ts#L9-L41)）。
- **7 如何运行**：库函数 `importExampleConversation(session)`。
- **8 需要的配置**：一个新建会话（尚未发送 prompt）。
- **9 注意事项**：事件数据结构以生成的 session-events 类型为准（见 `appendix-session-events.md`）；导入内容会成为模型后续上下文的一部分，需防范提示注入（**Inferred**）。
- **10 适合的实际场景**：从其他 Agent/聊天系统迁移会话；构造可复现的测试上下文。

### 11.10.23 session-policy.ts（Advanced · B · P）

- **1 名称**：session-policy —— 会话特性服务、托管策略屏障与沙箱出口。
- **2 源码路径**：[nodejs/examples/session-policy.ts#L1-L39](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-policy.ts#L1-L39)
- **3 解决的问题**：配置一个 SDK 拥有的会话的特性服务，并观察既有的策略屏障；读取会话的权限提升、远程 MCP 出口决策、工作目录上下文与附加目录台账。
- **4 使用的 SDK API**：P：`session.rpc.featureFlags.configure/update/read`（rpc.js:4977/4993/4985）、`session.rpc.managedSettings.getCurrentSnapshot/awaitPublished/awaitApplied`（rpc.js:5554/5562/5558）、`session.rpc.permissions.getAllowAll`（rpc.js:6011）、`session.rpc.sandbox.getRemoteMcpEgress`（rpc.js:4675）、`session.rpc.metadata.getWorkingDirectoryContext`（rpc.js:6181）、`session.rpc.permissions.additionalDirectories.list`（rpc.js:6063）。
- **5 核心概念**：`configure/update` 操作会话原有特性服务，不写设置文件，扩展与无关外部对端不能访问；`awaitPublished` 只等待策略提交，`awaitApplied` 等待会话的策略摄取与已跟踪的应用；出口决策中的拒绝即禁止连接；Git 访问遵循原始会话宿主的权限（JSDoc）。
- **6 关键执行流程**：`configureSessionPolicy`：configure → update → read(["TOOL_SEARCH_DISABLED", "CATALOG_SEARCH"]) → snapshot → awaitPublished → awaitApplied → snapshot（[#L8-L29](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-policy.ts#L8-L29)）；`inspectSessionPolicy`：四个只读查询（[#L31-L39](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-policy.ts#L31-L39)）。
- **7 如何运行**：库函数，需驱动。
- **8 需要的配置**：会话；`configure/update` 的参数结构取自生成类型（通过 `Parameters<...>` 推导，[#L10-L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-policy.ts#L10-L11)）。
- **9 注意事项**：`displayOnly` 读模式仅可信 runtime 宿主可用（JSDoc rpc.js:4985 附近）；托管策略相关行为请结合 `13-security-sandbox.md`。
- **10 适合的实际场景**：企业宿主的策略诊断面板；在执行敏感操作前等待策略生效。

### 11.10.24 skill-sources.ts（Intermediate · B · P）

- **1 名称**：skill-sources —— 直接来源的技能安装与移除。
- **2 源码路径**：[nodejs/examples/skill-sources.ts#L1-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/skill-sources.ts#L1-L46)
- **3 解决的问题**：安装 HTTPS/本地技能文件，或注册本地发现目录；按调用方的发现清单移除。
- **4 使用的 SDK API**：P：`client.rpc.skills.installSource`（rpc.js:308）、`client.rpc.skills.removeSource`（rpc.js:316）；公开类型 `SkillsInstallSourceRequest/Result`、`SkillsRemoveSourceRequest/Outcome`（[index.ts#L127-L138](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L127-L138)）。
- **5 核心概念**：直接来源安装不接受/替换目录（catalog）计划，也不改变技能启用状态；**调用方负责持久化**返回的 `skillDirectories`（样例在循环中逐次传递，[#L19-L31](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/skill-sources.ts#L19-L31)）；移除文件时若缺少清单返回 `needs-inventory` 且不做任何修改（JSDoc rpc.js:308/316 附近）。技能概念见 [docs/features/skills.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/skills.md)。
- **6 关键执行流程**：`installSkillSources`：对每个 source 调 `installSource` 并更新 `skillDirectories`（[#L14-L32](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/skill-sources.ts#L14-L32)）；`removeSkillSource`：调用后按 `kind` 打印（[#L35-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/skill-sources.ts#L35-L46)）。
- **7 如何运行**：库函数，已用包名导入，只需驱动。
- **8 需要的配置**：目标存储（个人/项目）与当前的发现目录列表。
- **9 注意事项**：HTTPS 来源是外部内容，安装前应有用户确认与来源校验（**Inferred**）。
- **10 适合的实际场景**：技能管理界面、团队技能仓库同步。

### 11.10.25 samples/github-fetch（Advanced · C · H+I）

- **1 名称**：github-fetch —— 复用 runtime 凭据调用 GitHub API。
- **2 源码路径**：[samples/github-fetch/request.mjs#L1-L51](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L1-L51)
- **3 解决的问题**：宿主需要以会话或进程凭据调用 GitHub REST API，而不自己管理 token 与重试逻辑。
- **4 使用的 SDK API**：H：`RuntimeConnection.forSpawnedStdio({ path: process.env.COPILOT_CLI_PATH })`、`github.token`；I：`client["internalRpc"].gitHubFetch.allocateRequestId()`（rpc.js:3662）、`gitHubFetch.request(...)`（rpc.js:3670）。
- **5 核心概念**：请求先登记 ID 以便取消；URL 必须匹配该身份的 API 源（或 runtime 显式的调试源）；重试与合规重定向会重新解析当前凭据；跨源重定向丢弃凭据；扩展不能调用；结果为 `{ kind: "response", status, bodyBase64 }`（JSDoc rpc.js:3662/3670 附近）。注释称“源码 checkout 样例使用与 SDK 集成测试相同的内部 RPC 面”（[#L23](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L23)）。
- **6 关键执行流程**：创建客户端（[#L12-L19](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L12-L19)）→ `allocateRequestId` 后展开到 `request({ method: "GET", url, headers, apiName, retryOptions: { maxRetries: 0, enableCircuitBreaker: false } })`（[#L24-L32](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L24-L32)）→ 输出 status 与解码后的 body，非 2xx 设 `exitCode = 1`（[#L33-L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L33-L40)）→ 清理失败不覆盖主错误（[#L44-L50](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L44-L50)）。
- **7 如何运行**：`node samples/github-fetch/request.mjs <GitHub API URL> [Accept header]`（[#L10](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-fetch/request.mjs#L10)）；从 `../../nodejs/dist/index.js` 导入，需要已构建的 SDK `dist/`（私有仓库环境），外部用户需改写 import（**Inferred**）。
- **8 需要的配置**：`COPILOT_CLI_PATH`（可选）、`GITHUB_TOKEN`。
- **9 注意事项**：内部 API；release 资源主体必须用 `gitHubRelease.downloadAsset`（JSDoc）。
- **10 适合的实际场景**：宿主读取仓库元数据、PR 信息而不在宿主进程里持有 token 的场景。

### 11.10.26 samples/github-release（Advanced · C · H+I，3 个脚本）

- **1 名称**：github-release —— Copilot 发布快照、资源下载与请求放弃。
- **2 源码路径**：[abandon.mjs#L1-L39](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/abandon.mjs#L1-L39)、[download.mjs#L1-L37](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/download.mjs#L1-L37)、[snapshot.mjs#L1-L93](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/snapshot.mjs#L1-L93)
- **3 解决的问题**：自更新客户端/SDK 宿主需要：读取一次不可变的发布快照、按 SHA-256 校验下载发布资源、放弃从未派发的请求 ID 而不影响连接。
- **4 使用的 SDK API**：I：`gitHubRelease.allocateRequestId`（rpc.js:3695）、`abandonRequest`（rpc.js:3703）、`cancel`（rpc.js:3727）、`downloadAsset`（rpc.js:3735）、`getSnapshot`（rpc.js:3719）；H：`client.ping()`、`client.stop()`。注意 `download.mjs` 与 `snapshot.mjs` 用 `client.internalRpc`（点号访问 TS 私有 getter），`abandon.mjs` 用 `client["internalRpc"]`。
- **5 核心概念**：
  - **abandon**：只有本连接、未被认领、无活动守卫的 ID 才能被退役；对同一 ID 再次 `abandonRequest` 返回 `false`，`cancel` 返回 `{ canceled: false }`；之后 `ping` 证明连接仍可用（[abandon.mjs#L17-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/abandon.mjs#L17-L28)）。
  - **download**：URL 必须是受支持仓库的 HTTPS release 下载；摘要不匹配会删除文件；结果只含文件元数据，调用方负责删除（JSDoc rpc.js:3735 附近；[download.mjs#L19-L35](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/download.mjs#L19-L35)）。
  - **snapshot**：同一请求 ID + 相同选项的两次 `getSnapshot` 共享一次查找与结果（`assert.deepEqual(repeated, snapshot)`）；用 `snapshotRequestId` 下载资源以沿用快照的凭据来源；取消快照不删除已完成的下载（[snapshot.mjs#L36-L62](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/snapshot.mjs#L36-L62)）。
- **6 关键执行流程（snapshot.mjs）**：分配 ID → 并发两次 `getSnapshot({ updateChannel: "stable", buildVersion, packageIdentity: "release" })` → 校验 `outcome === "success"` → `downloadAsset({ snapshotRequestId, assetUrl })` → 校验大小与 SHA-256 → `cancel(snapshotId)` → 再次校验文件仍完好 → 输出 JSON → 清理（取消快照、删除下载目录、`stop()`，逐项收集错误，[#L77-L93](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/snapshot.mjs#L77-L93)）。
- **7 如何运行**：`node samples/github-release/download.mjs <release asset URL> <SHA-256>`（[download.mjs#L8](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/download.mjs#L8)）；`node samples/github-release/snapshot.mjs <release asset URL> [build version]`（[snapshot.mjs#L13](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/github-release/snapshot.mjs#L13)）；`abandon.mjs` 无参数（**Inferred**：`node samples/github-release/abandon.mjs`）。三者都从 `../../nodejs/dist/index.js` 导入。
- **8 需要的配置**：`COPILOT_CLI_PATH`；`GITHUB_TOKEN`（abandon 必需，snapshot 可选 `GITHUB_TOKEN || GH_TOKEN`，download 不传 token）。
- **9 注意事项**：`getSnapshot`、`abandonRequest` 拒绝扩展调用；“run time 在发布失败结果前允许一次失败报告”等细节只在 JSDoc 中（rpc.js:3719 附近）。
- **10 适合的实际场景**：桌面宿主的自更新器；企业内网镜像 Copilot 发布资源；需要可取消下载的任何宿主。

### 11.10.27 samples/remaining-services（Advanced · C · H+I）

- **1 名称**：remaining-services —— 本地 agent 注册表与大输出清理。
- **2 源码路径**：[samples/remaining-services/host.mjs#L1-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/remaining-services/host.mjs#L1-L60)
- **3 解决的问题**：宿主维护本地 agent 注册表（多 agent 进程互相发现）并按保留策略清理过期的工具大输出文件。
- **4 使用的 SDK API**：H：`RuntimeConnection.forInProcess()`；I：`client.internalRpc.agentRegistry.ensureDir`（rpc.js:3637）、`listEntries`（rpc.js:3653）、`removeEntry`（rpc.js:3645）、`tools.largeOutput.cleanup`（rpc.js:3320）。
- **5 核心概念**：注册表目录以 0700 权限创建；列表不返回连接凭据，只移除过期条目；以上三个方法都“需要 trusted SDK host 或 runtime 直连调用方”；`cleanup` 拒绝扩展调用（JSDoc）。进程内传输不接受 `env`（[client.ts#L1248-L1253](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1248-L1253)），所以样例直接改写 `process.env`（`COPILOT_HOME`、`COPILOT_OFFLINE=true`、清空各类 token）后再创建客户端（[#L10-L25](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/remaining-services/host.mjs#L10-L25)，原因 **Inferred**）。
- **6 关键执行流程**：设置环境 → `start()` → `ensureDir(location)` → `listEntries(location)` 断言为空 → `removeEntry({ ...location, pid })` → `tools.largeOutput.cleanup()` → 输出 → `stop()` 并删除临时目录（[#L27-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/remaining-services/host.mjs#L27-L60)）。
- **7 如何运行**：无用法字符串；`node samples/remaining-services/host.mjs`（**Inferred**），依赖已构建 `dist/`。
- **8 需要的配置**：无网络、无凭据（离线模式）。
- **9 注意事项**：注释明确“内部宿主 RPC 不在公开 SDK 兼容性保证之内”（[#L9](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/remaining-services/host.mjs#L9)）；修改 `process.env` 会影响同进程其他组件。
- **10 适合的实际场景**：多 agent 本地协作的发现机制；长期运行宿主的磁盘维护任务。

### 11.10.28 samples/runtime-host（Expert · D · H+S）

- **1 名称**：runtime-host —— runtime 监管的进程内 AHP 宿主（源码构建冒烟 + 候选包制作）。
- **2 源码路径**：[README.md#L1-L209](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L1-L209)、[smoke.ts#L1-L84](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L1-L84)、[stage-candidate.ts#L1-L118](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/stage-candidate.ts#L1-L118)、[candidate-sources.ts#L1-L106](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/candidate-sources.ts#L1-L106)、[package.json#L1-L5](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/package.json#L1-L5)
- **3 解决的问题**：用 SDK 的 `startAhpHost()` 让 runtime 在进程内托管完整的 AHP（Agent Host Protocol）监听器，使**标准** `@microsoft/agent-host-protocol` 客户端能与 SDK 会话共存于同一 runtime；并能把本地源码构建产物打包成可验证来源的候选平台包。
- **4 使用的 SDK API**：H：`RuntimeConnection.forSpawnedTcp({ path, workingDirectory, env })`、`createSession({ model: "claude-sonnet-5", permissions })`、`client.startAhpHost({ authentication: { mode: "github" }, localServer: {}, onExit })`（[client.ts#L3599-L3613](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3599-L3613)，`@experimental`）、`host.url`、`host.dispose()`（[host.ts#L131-L193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts#L131-L193)）、`listSessions()`、`sendAndWait`、`getEvents`；S：`getRuntimePlatform`、`materializeRuntimeBundle`（[runtimeArtifacts.ts#L162-L237](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L162-L237)）、测试 harness `connectAhp/createAhpSession/streamedTurn/assertRuntimeListener/assertHostStopped/localHostArtifacts`（快照中缺失）；私有仓库脚本 `script/runtime-platform-package.mjs`。
- **5 核心概念**：监听器在 runtime 进程内运行，没有伴随宿主或第二个 runtime；`host.pid` 对进程内监听器不存在，`onExit` 报告的是托管任务结束而不是进程死亡，**没有进程隔离边界**（[README.md#L7-L14](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L7-L14)，**Documented**）；监听器认证与 GitHub 认证相互独立；冒烟从不打印监听器 bearer token（[README.md#L46-L53](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L46-L53)）。候选包的来源证明（schema v3）记录 runtime 仓库与提交、`Cargo.lock` 中锁定的 `copilotd-hosting`（`github/copilot-host`）修订、制品与归档哈希（[README.md#L123-L193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L123-L193)）。
- **6 关键执行流程**：
  - **smoke.ts**：仅 Linux → 解析本地制品 → 以 spawned-TCP 启动 owner（[#L18-L38](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L18-L38)）→ 创建 SDK 会话 → `startAhpHost`（[#L40-L50](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L40-L50)）→ 连接 AHP 客户端并创建 AHP 会话 → 通过 `/proc` 校验监听器归属 runtime 进程（[#L51-L57](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L51-L57)）→ 并发执行 AHP 流式轮次与 SDK `sendAndWait("What is 2+2?")`（[#L62-L69](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L62-L69)）→ `listSessions` 包含两者（[#L70-L72](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L70-L72)）→ `host.dispose()` 后 SDK 会话仍可用（[#L75-L78](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/smoke.ts#L75-L78)）。
  - **stage-candidate.ts**：校验 `COPILOT_CLI_PATH` 与 `COPILOT_RUNTIME_PROVIDER_LIB` 为 checkout 内、非 `node_modules` 的绝对路径并计算哈希（[#L39-L54](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/stage-candidate.ts#L39-L54)）→ 用 SDK 的 `materializeRuntimeBundle` 组装 `dist-cli`（[#L59-L68](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/stage-candidate.ts#L59-L68)）→ 写 `0.0.0-canary.r1.g<SHA>.unsigned` 包元数据并校验（[#L71-L84](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/stage-candidate.ts#L71-L84)）→ `npm pack` + 解压 + 再校验哈希（[#L85-L99](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/stage-candidate.ts#L85-L99)）→ 写 `candidate.json`（[#L100-L118](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/stage-candidate.ts#L100-L118)）。
  - **candidate-sources.ts**：从 `Cargo.lock` 解析唯一的 `copilotd-hosting` git 来源并要求固定完整提交（[#L23-L35](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/candidate-sources.ts#L23-L35)）；校验 runtime/SDK checkout 与提交一致、SDK 必须是 `src/sdk` 子树（[#L43-L80](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/candidate-sources.ts#L43-L80)）；要求工作区无未提交改动（[#L98-L104](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/candidate-sources.ts#L98-L104)）。
- **7 如何运行**（全部 **Documented**）：手动冒烟——在 SDK 根（runtime checkout 的 `src/sdk`）设置 `COPILOT_CLI_PATH`、`COPILOT_RUNTIME_PROVIDER_LIB` 后执行 `nodejs/node_modules/.bin/tsx samples/runtime-host/smoke.ts "$PWD"`（[README.md#L35-L44](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L35-L44)）；E2E——设置 `TMPDIR`、`COPILOT_RUNTIME_HOST_E2E=1`、`GITHUB_ACTIONS=true` 后 `npm test -- test/e2e/runtime_host.e2e.test.ts`（[README.md#L55-L64](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L55-L64)）；候选包——`tsx samples/runtime-host/stage-candidate.ts <runtime-checkout> <output>` 并设置 `COPILOT_RUNTIME_HOST_CANDIDATE_MANIFEST`（[README.md#L106-L121](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L106-L121)）。
- **8 需要的配置**：Linux；源码构建的 launcher 与 provider；有效的 `GITHUB_TOKEN`/`GH_TOKEN`；Node 开发依赖 `@microsoft/agent-host-protocol@0.9.0`（[README.md#L31-L33](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L31-L33)；发布包 devDependencies 中为 `@microsoft/agent-host-protocol-v09`，**Verified**：`meta/npm_203p5.json`）；`nodejs` 与 `test/harness` 依赖。
- **9 注意事项**：E2E 使用录制回放（`GITHUB_ACTIONS=true` 强制只回放），README 明确不要覆盖共享录音（[README.md#L80-L92](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L80-L92)）；不声称进程崩溃隔离（[README.md#L94-L98](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L94-L98)）；本地未签名候选不验证 macOS 公证等发布流程（[README.md#L102-L104](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L102-L104)）。nodejs/README 也说明开发集成需要源码构建的 launcher/provider（[README.md#L212-L215](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L212-L215)）。
- **10 适合的实际场景**：把一个 runtime 同时暴露给 SDK 应用与远程 AHP 客户端（如远程 UI、跨语言测试驱动）；runtime 贡献者验证本地构建。普通应用开发者只需了解其架构含义（见 `14-performance-deployment.md`）。

### 11.10.29 samples/startup-policy（Expert · D · P+I+S）

- **1 名称**：startup-policy —— 无会话的启动期设置与托管策略解析。
- **2 源码路径**：[README.md#L1-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/README.md#L1-L28)、[read-settings.mts#L1-L149](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L1-L149)
- **3 解决的问题**：宿主在任何会话存在之前，用 runtime 的规则解析：设置文件位置、启动门控（例如关闭原生 web search）、用户/仓库设置合并、仓库设置原子编辑、托管插件控制、托管权限策略、托管设置摄取、沙箱下限，以及凭据代理 CA 相关查询。
- **4 使用的 SDK API**：S：`FfiRuntimeHost.create(...)`、`host.start()`、`host.receiveStream/sendStream`、`host.dispose()`（[ffiRuntimeHost.ts#L136-L198](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L136-L198)）；`vscode-jsonrpc` 的 `createMessageConnection/StreamMessageReader/StreamMessageWriter`；I：`sandbox.settings.getPath`（rpc.js:2622）、`featureFlags.resolveStartupGates`（3189）、`user.settings.loadWithWarning`（2919）、`user.settings.loadAndMergeRepo`（2899）、`repo.settings.edit`（3157）、`managedSettings.applyControls`（3226）、`permissions.evaluateManagedPolicy`（2806）、`managedSettings.ingest`（3258）、`sandbox.resolveFlooredConfig`（2697）；P：`sandbox.proxyCa.checkRelevance`（805）、`getStatusForConfigDir`（845）、`checkInstallationSupport`（797）。
- **5 核心概念**：`config.json` 中的过时值不会覆盖 `settings.json`；托管插件控制覆盖用户值；启动覆盖关闭 `NATIVE_WEB_SEARCH`；托管策略禁止 bypass；摄取请求禁用策略发现与网络；托管沙箱下限保持开启（[README.md#L15-L22](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/README.md#L15-L22)，**Documented**）。`resolveStartupGates` 读取的是 runtime 为**自身当前认证账户**缓存的实验分配，不能由请求指定账户（JSDoc rpc.js:3189 附近）。
- **6 关键执行流程**：写入隔离的 `settings.json`/`config.json`/仓库设置（[#L24-L33](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L24-L33)）→ `FfiRuntimeHost.create(library, undefined, env, ["--no-auto-login"])` 并 `start()`（[#L34-L47](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L34-L47)）→ 在 FFI 流上建 JSON-RPC 连接、创建内部与公开工厂（[#L48-L54](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L48-L54)）→ 依次调用并断言（[#L55-L111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L55-L111)）→ 打印汇总 JSON（[#L112-L131](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L112-L131)）→ 释放连接/宿主/临时目录并聚合错误（[#L132-L149](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L132-L149)）。
- **7 如何运行**：在 SDK 目录执行 `npx --no-install tsx samples/startup-policy/read-settings.mts /absolute/path/to/runtime.node`（[README.md#L9-L13](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/README.md#L9-L13)，**Documented**）；前置条件是按 “SDK contributor guide” 的 “Testing an unreleased runtime API” 一节准备同 checkout 的 runtime 与生成客户端——该指南不在公开快照中（**Unknown**）。
- **8 需要的配置**：`runtime.node` 路径；样例自行设置 `HOME/USERPROFILE/COPILOT_HOME/COPILOT_CACHE_HOME`、`COPILOT_OFFLINE=true`、`COPILOT_USE_KEYCHAIN=false`（[#L34-L46](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/read-settings.mts#L34-L46)）。
- **9 注意事项**：README 说明这些内部 helper 不是公开 SDK 导出，应用应使用公开的 `client.rpc.sandbox.proxyCa.checkRelevance/checkInstallationSupport`；两者都不会安装证书或请求提权（[README.md#L24-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/README.md#L24-L28)）。
- **10 适合的实际场景**：CLI 启动器、企业包装器在启动阶段统一策略；理解“设置层级/托管策略/沙箱下限”的权威实现位置（runtime 而非宿主）。

## 11.11 Documented examples（文档内嵌示例清单）

这些示例不是可执行文件，而是嵌在文档中的代码块。它们与 `nodejs/examples/` 的最大区别是：**扩展（extension）相关示例多使用 v1 风格的扁平选项**。

### 11.11.1 关键发现：扩展文档使用“遗留扁平选项”，靠私有兼容层生效

- `nodejs/docs/examples.md`、`agent-author.md`、`extensions.md` 中的 `joinSession({ tools: [ ... ], hooks: { onPreToolUse }, onPermissionRequest, onUserInputRequest })` 都是 v1 形状。v2 的类型 `JoinSessionOptions` 要求 `tools?: SessionToolOptions`（即 `{ definitions }`）、`permissions?: { onRequest }`（[extension.ts#L29-L36](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L29-L36)）。
- 它们在 JS 中仍能工作，是因为 `joinSession` 首先调用 `normalizeSessionOptions`（[extension.ts#L136-L137](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L136-L137)）：迁移表把 `tools`（数组）→ `tools.definitions`、`onPermissionRequest` → `permissions.onRequest`、`onUserInputRequest` → `interaction.onUserInputRequest`（[options-compatibility.ts#L5-L8](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts#L5-L8)、[#L309-L316](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts#L309-L316)），扁平 hook 名被收拢进 `hooks.handlers`（[optionsCompatibility.ts#L88-L143](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L88-L143)）。但源码注释明确该函数是“**Private type-erasure compatibility, not an alternative public options API**”（[optionsCompatibility.ts#L105](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L105)，**Verified**）。
- 解释（**Inferred**）：扩展文件必须是 `.mjs/.cjs/.js`，TypeScript 不受支持（[extensions.md#L52-L55](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L52-L55)），且 `@microsoft/copilot-sdk` 由 CLI 自动注入（[extensions.md#L37](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L37)）——注入的 SDK 版本由 CLI 决定（**Verified (Artifact 1.0.95)**：CLI 1.0.95 安装包内附带的是协议 3、v1 风格的 SDK），扁平写法同时兼容新旧 SDK。**v2 TypeScript 应用代码应使用分组选项**（`tools.definitions`、`permissions.onRequest`、`hooks.handlers`），见 `02-getting-started.md`。
- 文档内部不一致：`examples.md` 文字写“Register `interaction.onUserInputRequest`”，代码却用顶层 `onUserInputRequest`（[examples.md#L626-L638](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L626-L638)，**Verified**）。

### 11.11.2 `nodejs/docs/examples.md`（28 个 JS 代码块，扩展 API）

| 主题 | 代码块（行号） | 演示内容 | 形状 |
|---|---|---|---|
| 扩展骨架 / 时间线日志 | [L9-L20](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L9-L20)、[L38-L52](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L38-L52) | `joinSession`、`session.log(msg, { ephemeral })` | 遗留扁平 |
| 自定义工具（4） | [L64-L81](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L64-L81)、[L85-L112](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L85-L112)、[L116-L133](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L116-L133)、[L139-L146](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L139-L146) | JSON Schema 工具、用 `execFile` 调 shell（不拼接字符串）、调外部 API、handler 第二参数 `invocation` | 遗留扁平（`tools: [...]`） |
| Hooks（10） | [L177-L184](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L177-L184) 至 [L376-L386](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L376-L386) | 改写 prompt、注入 `additionalContext`、关键词触发 follow-up（`setTimeout` 防递归）、`onPreToolUse` 拒绝 `rm -rf`、修改工具参数、`onPostToolUse` 打开编辑器、`onPostToolUseFailure`、编辑后跑 ESLint、`onErrorOccurred` 重试、会话生命周期 | 遗留扁平（`hooks: { onX }`） |
| 事件（6） | [L396-L400](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L396-L400)、[L404-L408](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L404-L408)、[L414-L421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L414-L421)、[L427-L456](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L427-L456)、[L478-L525](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L478-L525)、[L532-L577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L532-L577) | 按类型/通配订阅、退订、复制回复到剪贴板、监视 `plan.md`（`session.workspacePath`）、监视用户手动编辑（按 `toolCallId` 过滤 agent 编辑） | 通用（`session.on` 为 v2 API） |
| 发送消息（3） | [L585-L587](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L585-L587)、[L591-L594](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L591-L594)、[L598-L603](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L598-L603) | `send`、`sendAndWait`、文件附件 | v2 一致 |
| 权限与用户输入（2） | [L611-L624](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L611-L624)、[L630-L638](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L630-L638) | 自定义权限、`ask_user` 应答 | 遗留扁平（`onPermissionRequest`/`onUserInputRequest`） |
| 完整示例 | [L649-L747](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/examples.md#L649-L747) | 工具 + hooks + 事件组合 | 遗留扁平 |

### 11.11.3 `nodejs/docs/agent-author.md`（11 个代码块）

| 代码块 | 内容 |
|---|---|
| [L11-L13](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L11-L13)、[L28-L30](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L28-L30)、[L36-L39](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L36-L39) | **agent 侧工具调用**（不是 SDK API）：`extensions_manage({ operation: "scaffold" \| "list" \| "inspect" })`、`extensions_reload({})`——这两个工具名也出现在 runtime 制品中（**Verified (Artifact 1.0.95)**） |
| [L47-L49](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L47-L49) | 扩展文件位置 `.github/extensions/<name>/extension.mjs` |
| [L63-L70](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L63-L70)、[L76-L103](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L76-L103)、[L116-L131](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L116-L131) | 最小骨架、工具注册（返回值语义：字符串=成功；对象必须带可识别的 `resultType`，否则被序列化为 JSON 文本）、全部 12 个 hook 签名 |
| [L304-L310](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L304-L310)、[L316-L319](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L316-L319)、[L325-L330](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L325-L330)、[L336-L340](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L336-L340) | `send`、`sendAndWait`、`log`、`on` |

“Gotchas” 一节值得反复阅读：stdout 保留给 JSON-RPC（不要 `console.log`）、工具名冲突导致第二个扩展加载失败、`/clear` 会重载扩展、抛错时模型只看到通用的 “Tool execution failed”（[agent-author.md#L365-L372](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/agent-author.md#L365-L372)，**Documented**）。

### 11.11.4 `nodejs/docs/extensions.md`

| 代码块 | 内容 |
|---|---|
| [L24-L34](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L24-L34) | 架构示意：CLI（父进程）↔ 扩展子进程，JSON-RPC over stdio |
| [L46-L50](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L46-L50) | 目录结构 |
| [L112-L123](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L112-L123) | `joinSession({ tools: [...], hooks: {...} })`（遗留扁平） |
| [L156-L165](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/extensions.md#L156-L165) | `requestedEnvironmentVariables: ["GITHUB_TOKEN"]`：CLI 默认从扩展进程剥离敏感变量，需显式请求并经用户批准（与 [extension.ts#L37-L65](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L37-L65) 的 JSDoc 一致，**Verified**） |

### 11.11.5 `nodejs/docs/workflows.md`（14 个代码块，Dynamic Workflows，实验性）

| 代码块 | 内容 |
|---|---|
| [L9-L43](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L9-L43) | `defineWorkflow({ meta, run })` + `joinSession({ workflows: [handle] })`（`workflows` 是 `JoinSessionOptions` 的合法字段，[extension.ts#L66-L72](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L66-L72)） |
| [L87-L95](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L87-L95)、[L99-L102](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L99-L102) | 相同 prompt+选项的 `ctx.agent` 调用会被记忆化为同一个子 agent（用唯一 `label` 区分）；普通失败返回 `null` 需判空 |
| [L142-L145](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L142-L145) | `limits: { maxTotalSubagents }` |
| [L158-L171](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L158-L171)、[L175-L185](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L175-L185)、[L189-L195](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L189-L195)、[L199-L208](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L199-L208) | `session.workflow.run/resume` 与签名 |
| [L219-L226](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L219-L226)、[L236-L238](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L236-L238)、[L242-L246](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L242-L246) | `start` + `waitForRun`、外部 `pause`、体内 `ctx.pause` 检查点 |
| [L260-L272](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L260-L272)、[L284-L289](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L284-L289)、[L293-L297](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/docs/workflows.md#L293-L297) | `listRuns/getRunDetail/getRunProgress`、`waitForRun`（可带 `AbortSignal`） |

这些 `session.workflow.*` 方法都在 `SessionWorkflowApi` 中声明（[workflow.ts#L428-L513](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/workflow.ts#L428-L513)，**Verified**）。

### 11.11.6 `docs/getting-started.md`（12 个 TypeScript 代码块，v2 形状）

| 步骤 | 代码块 | 内容 |
|---|---|---|
| Step 2 | [L170-L181](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L170-L181) | 最小程序：`new CopilotClient({ mode: "coding-agent" })` → `createSession({ model: "auto" })` → `sendAndWait` |
| Step 3 | [L431-L454](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L431-L454)、[L732-L746](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L732-L746) | `events.streaming: true` + `assistant.message_delta`；订阅/退订 |
| Step 4 | [L1024-L1072](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L1024-L1072) | `defineTool("get_weather", { parameters: JSON Schema, handler })` + `tools.definitions` |
| Step 5 | [L1481-L1541](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L1481-L1541) | readline 交互式助手 |
| What's next | [L2116-L2127](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2116-L2127)、[L2137-L2150](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2137-L2150)、[L2161-L2167](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2161-L2167)、[L2173-L2185](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2173-L2185) | 远程 MCP（`mcp.servers`）、自定义 agent（`agents.definitions`）、`systemMessage` 追加与 `mode: "customize"` 分节覆盖 |
| 独立 runtime | [L2237-L2252](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2237-L2252) | `RuntimeConnection.forTcp("localhost", 4321)` 连接 `copilot-runtime --server` |
| 遥测 | [L2432-L2443](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2432-L2443)、[L2588-L2600](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L2588-L2600) | `observability.telemetry` 的 OTLP 与文件导出 |

这些代码块大多带 `<!-- docs-validate: strict -->` 标记（全仓 docs 中 strict 118 处、hidden 434 处、skip 29 处、wrap-async 2 处，**Verified** 计数），说明上游存在文档代码校验工具，但该工具不在快照中（**Unknown**）。`nodejs/README.md` 还有 85 个 TypeScript 代码块（51 个 strict），本章未逐一编目，见 `04-api-reference.md`。

## 11.12 限制与最佳实践小结

| 类别 | 结论 |
|---|---|
| **Limitations** | ① 测试目录缺失，样例行为以断言与 README 为证；② 24 个 examples 中 23 个调用生成 RPC（其中 21 个使用公开 `rpc.*`，全部带 `@experimental`）；③ 10 个样例依赖内部 RPC 或源码内部模块；④ 多数样例假设私有 `src/sdk` 环境（`../dist`、Bazel 产物、同 checkout runtime）。 |
| **Best Practices** | ① 新项目从 basic-example + getting-started 起步，只用高层 API 与分组选项；② 需要 `rpc.*` 时锁定 SDK 与 runtime 版本，并用 `Parameters<...>` 推导类型而不是 deep import；③ 复用样例中的工程模式：`finally` 中 `stop()` 并聚合错误、隔离 `baseDirectory`、句柄/租约显式释放、调用方负责清理文件；④ 不在生产代码中使用 `internalRpc`；⑤ 用占位 BYOK provider 写无网络的集成测试。 |

## 本章源码索引

| 主题 | 位置 |
|---|---|
| examples 目录（24 个文件） | [nodejs/examples/](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples) |
| samples 目录（5 个样例） | [samples/](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples) |
| 公开导出面 | [nodejs/src/index.ts#L1-L619](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L1-L619) |
| `client.rpc` / `internalRpc` getter | [client.ts#L1126-L1163](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1126-L1163) |
| `session.rpc` / `internalRpc` getter | [session.ts#L870-L886](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L870-L886) |
| 默认连接解析与 `COPILOT_CLI_PATH` | [client.ts#L1217-L1218](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1217-L1218)、[client.ts#L1325-L1335](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1325-L1335) |
| bundled runtime 解析 | [runtimeArtifacts.ts#L256-L298](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L256-L298) |
| 遗留选项兼容层 | [optionsCompatibility.ts#L88-L154](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L88-L154)、[generated/options-compatibility.ts](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts) |
| 扩展入口 `joinSession` | [extension.ts#L136-L193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L136-L193) |
| 内部示例说明 | [nodejs/README.md#L2676-L2713](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2676-L2713) |
| 生成 RPC（发布版） | [dist/generated/rpc.js](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js) |

## 待确认问题

1. 发布版 runtime wrapper（1.0.116-5）是否识别 `COPILOT_SDK_FILE_LOG_PATH`？该变量只出现在 `file-logging.mjs` 注释中。
2. `session.settings.evaluatePredicate` 的 JSDoc 称“callable in-process only”，而 `internal-feature-flags.ts` 经 stdio 调用——“in-process”的确切含义是什么？
3. 原始 wire 方法 `session.destroy`（仅 `internal-feature-flags.ts` 使用）的语义与是否仍受支持？
4. 普通 SDK 客户端（spawned stdio）是否被视为 “trusted SDK host”？`agentRegistry.*` 等方法在外部 npm 环境中是否可用？
5. 发布包 `.d.ts` 是否确实因 `stripInternal` 移除了 `internalRpc`（需要获取发布的 `client.d.ts` 验证）？
6. 研究简报提到的 “Run the Sample: cd samples” 出自哪个版本的 README？（固定快照中不存在。）
7. “SDK contributor guide / Testing an unreleased runtime API”（startup-policy README 引用）在何处？
8. `SessionDynamicContextConfig`、`SessionOpenOptions` 等仅存在于 `rpc.ts` 的类型，其字段定义需要完整的 `rpc.ts`（本地镜像缺失）。
9. 本地模型（`localModels.*`、`azureMl.*`）支持的平台、模型来源与硬件要求未在 docs 中说明。
10. 扩展运行时由 CLI 注入的 SDK 版本与 v2 包的对应关系（扁平选项兼容层是否会被移除）。
