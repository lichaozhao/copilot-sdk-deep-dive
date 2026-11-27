# 01 · 架构总览：Copilot SDK 是什么、由什么组成、如何与 Runtime 通信（Part 1）

> **本章定位**：手册 Part 1。先回答"这个 SDK 到底是什么、不是什么"，再自顶向下拆解 Node.js/TypeScript SDK 的仓库布局、进程架构、传输层与 JSON-RPC 协议，最后用一条完整调用链（User Input → SDK → Runtime → Model → Tool → Runtime → SDK → Application）把所有部件串起来。
>
> **版本基线**（全章适用）：
>
> | 项 | 值 | 证据 |
> |---|---|---|
> | 固定 Commit | `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`（main，2026-11-25，提交信息 "Update SDK snapshot for SDK 2.0.3-preview.5"） | **Verified**（GitHub commit 元数据） |
> | SDK 版本 | `@microsoft/copilot-sdk@2.0.3-preview.5`（npm `prerelease` tag）；`latest` tag 为 `2.0.2` | **Verified**（npm 元数据） |
> | 配套 Runtime | `1.0.116-5`（2.0.2 配套 `1.0.115`） | **Verified** |
> | 协议版本 | 4（SDK 只接受 4..4） | **Verified** |
> | 本研究可运行的 Runtime | Copilot CLI 1.0.95 自带 runtime（协议 **3**），配合 CLI 内置的 v1 风格 SDK 与离线 mock 模型做探针 | **Verified (Probe 1.0.95)** |
>
> **证据标签**：**Verified**（读过固定 Commit 源码，附行号链接）· **Verified (Probe 1.0.95)**（在本地 runtime 1.0.95 上实测；runtime 1.0.116-5 / 协议 4 下行为可能不同）· **Verified (Artifact 1.0.95)**（runtime.node 1.0.95 中的字符串/目录，只证明存在、不证明语义）· **Documented**（固定 Commit 中官方文档的陈述，未在源码中证实）· **Inferred**（由架构/代码推理）· **Unknown**（证据不足）· **Unsupported**（有明确证据表明不支持）。
>
> 下文链接统一指向固定 Commit：`https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/<path>#L<起>-L<止>`。生成文件 `nodejs/src/generated/rpc.ts`（2.6 MB）无法在研究环境完整获取，相关引用以发布产物 `@microsoft/copilot-sdk@2.0.3-preview.5 dist/generated/rpc.js:<行号>` 为准（<https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js>）。完整方法清单见 [appendix-rpc-methods.md](appendix-rpc-methods.md)，完整事件清单见 [appendix-session-events.md](appendix-session-events.md)。

---

## 1.0 先给结论：SDK 是什么、不是什么

| 问题 | 结论 | 证据 |
|---|---|---|
| SDK 是什么？ | 一个**薄的 JSON-RPC 客户端库**：负责定位/启动/连接 Copilot runtime、完成协议握手、把 TypeScript 选项序列化为 `session.create` 等请求、把 runtime 推送的 `session.event` 通知分发给你的回调，并在你的进程里执行"只有宿主能做"的回调（自定义工具、权限决策、Hooks、用户输入、网络代理、会话文件系统等）。 | **Verified**：依赖只有 `koffi`/`lossless-json`/`vscode-jsonrpc`/`zod`（[package.json L45-L50](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L45-L50)），没有任何模型 SDK 或 agent 框架依赖 |
| SDK 里有 agent runtime 吗？ | **没有**。Agent loop、模型调用、内置工具、MCP 宿主、权限引擎、上下文压缩、会话持久化全部在**闭源的原生 Copilot runtime**（Rust 实现：`copilot-runtime` 启动器 + `runtime.node` 动态库）里。SDK 通过平台包 `@microsoft/copilot-sdk-<platform>` **携带并加载**这个二进制。 | **Documented**：根 README "All SDKs drive the Copilot agent runtime over protocol-4 JSON-RPC… loads the native Rust runtime"（[README.md L53](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L53)）；**Verified**：平台包解析逻辑见 [runtimeArtifacts.ts L256-L299](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L256-L299)；**Verified (Probe 1.0.95)**：runtime 进程日志中的模块路径形如 `rust:copilot_runtime::session::...` |
| 和 Copilot CLI 的关系？ | 同一个引擎，不同前端。README 称 SDK "exposes the same engine behind Copilot CLI"；runtime 是独立于 CLI 的组件，二进制随 Copilot CLI 的发行包（`github-copilot-<version>-<platform>.tgz` 中的 `prebuilds/<platform>/copilot-runtime`）一起发布；SDK **不需要**单独安装 CLI，也**不会**在 `PATH` 上查找 `copilot`。CLI 只是"登录并存储凭据"的一种方式。 | **Documented**：[README.md L21](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L21)、[L53](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L53)、[L123-L127](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L123-L127)；[docs/setup/local-cli.md L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/local-cli.md#L11)；[docs/getting-started.md L27](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L27)。**Verified (Artifact 1.0.95)**：本地 CLI 1.0.95 安装包含 `prebuilds/linux-x64/{copilot-runtime,runtime.node,cli-native.node}`，以及一份注入给 CLI 扩展使用的 `copilot-sdk/` 副本 |
| 为什么叫 `copilotCliVersion`？ | 历史命名：SDK 固定的"CLI 版本"实际就是 runtime 版本（runtime 随 CLI 发行）。本 Commit 中为 `1.0.116-5`。 | **Verified**：[package.json L8](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L8)、[cliVersion.ts L1](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/cliVersion.ts#L1) |

一句话：**你写的是"宿主"（host），SDK 是宿主与 runtime 之间的协议适配层，真正的 Agent 在 runtime 里。** 这决定了本手册后续所有章节的阅读方式——凡是"Agent 怎么想、怎么调用模型、内置工具怎么跑"的问题，答案都在 runtime 的协议契约（RPC 方法 + 事件）里，而不在 SDK 的 TypeScript 代码里。

---

## 1.1 仓库概览

### 1.1.1 仓库性质：私有仓库的公开快照镜像

**What**：`microsoft/copilot-sdk`（原 `github/copilot-sdk`，同一 repo id 1133883850）是一个**只读快照镜像**。真正的开发发生在私有仓库 `github/copilot-agent-runtime` 的 `src/sdk/` 子树中，由机器人 `copilot-sdk-mirror-writer[bot]` 按 SDK 版本推送快照。

**Evidence**：

- 固定 Commit 的作者是 `copilot-sdk-mirror-writer[bot]`，提交信息尾部携带 `SDK-Release-Identity: {"sdkVersion":"2.0.3-preview.5","sourceSha":"775f64c5…","runtimeVersion":"1.0.116-5","channel":"prerelease","promotion":false}`；同一天还有 preview.3、preview.4 两个快照提交。**Verified**（GitHub commit 元数据）。
- npm 发布包的 `repository` 字段指向 `git+https://github.com/github/copilot-agent-runtime.git`，`directory: "src/sdk/nodejs"`；`copilotRuntime.sourceSha` 与上面的 `sourceSha` 一致。**Verified**（npm 元数据）。而镜像里的 `nodejs/package.json` 仍写着 `github/copilot-sdk.git` 与 `"version": "0.0.0-dev"`（[package.json L3-L7](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L3-L7)），且**没有** `scripts`/`devDependencies`/`optionalDependencies`——这些只存在于发布产物中。**Verified**。
- runtime 文档明确："The SDK lives in the runtime repository at `src/sdk`; its source revision is the runtime commit, not a separate `microsoft/copilot-sdk` commit."（[docs/runtime-supervised-host.md L13-L15](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/runtime-supervised-host.md#L13-L15)）**Documented**。
- 发布说明工作流自述 "This repository is a read-only source mirror: do NOT modify `CHANGELOG.md`…"（[.github/workflows/release-changelog.md L29](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/.github/workflows/release-changelog.md#L29)）。**Verified**。

**Why it matters**：(1) 你无法在公开仓库里看到 runtime 源码，也无法完整复现构建/测试；(2) 镜像会裁剪文件（见 1.1.5），README 中引用的测试目录可能不存在；(3) issue/PR 的"真相源"在私有仓库，公开仓库只反映快照。

### 1.1.2 顶层目录

下表依据 GitHub tree API 对固定 Commit 的顶层列表（大小为字节）。"本地镜像"列表示本研究是否逐字节获取了该路径（未获取的路径只能确认存在，内容标为 **Unknown**）。

| 路径 | 类型/大小 | 作用 | 本地镜像 |
|---|---|---|---|
| `nodejs/` | dir | Node.js/TypeScript SDK（本手册主角） | ✅（除 `src/generated/rpc.ts`） |
| `python/` `go/` `dotnet/` `java/` `rust/` | dir | 另外五种语言 SDK，同一协议、同一 runtime | ❌（内容 Unknown） |
| `docs/` | dir，62 个 `.md` | 跨语言文档：`setup/`(10)、`features/`(25)、`hooks/`(9)、`auth/`(4)、`troubleshooting/`(4)、`observability/`(2)、`integrations/`(2)、`developer-docs/`(1)、根级 5 篇（含 `getting-started.md` 78 KB、`v2-breaking-changes.md` 85 KB、`runtime-supervised-host.md`） | ✅ |
| `samples/` | dir，12 个文件 | 5 个源码级示例：`runtime-host`、`startup-policy`、`github-fetch`、`github-release`、`remaining-services` | ✅ |
| `.github/` | dir | `CODEOWNERS`（`* @github/copilot-sdk`）、`lsp.json`（C#/Go 语言服务器）、`aw/`、`workflows/release-changelog.{md,lock.yml}` | 部分（`release-changelog.md`、`CODEOWNERS`、`lsp.json`） |
| `BUILD.bazel` | 9,295 B | 根级 Bazel 构建定义；结合 README 中 `bazel-bin/src/native/runtime/runtime.node` 等路径（[nodejs/README.md L2702-L2709](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2702-L2709)），推测上游用 Bazel 编排 runtime 与多语言构建（**Inferred**） | ❌（内容 Unknown） |
| `sdk-protocol-version.json` | 19 B | `{ "version": 4 }`，所有语言 SDK 共享的协议版本源 | ✅ |
| `CHANGELOG.md` | 62,878 B | 冻结的变更日志（见 1.1.6） | ✅ |
| `README.md` | 15,927 B | 总览、架构、FAQ | ✅ |
| `vitest.config.ts` | 275 B | 根级 Vitest 配置 | ❌ |
| `assets/`、`.vscode/` | dir | 资源、编辑器配置 | ❌ |
| `LICENSE`、`SECURITY.md`、`SUPPORT.md`、`CODE_OF_CONDUCT.md`、`.editorconfig`、`.gitattributes`、`.gitignore` | 文件 | 常规仓库元文件（MIT 许可） | 部分 |

**Verified**：顶层列表、docs/samples/nodejs 子树均来自对固定 Commit 的 tree 查询；`sdk-protocol-version.json` 内容见 [sdk-protocol-version.json L1-L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/sdk-protocol-version.json#L1-L3)。

### 1.1.3 多语言 SDK 是如何组织的

**What**：六种语言 SDK（Node.js/TypeScript、Python、Go、.NET、Rust、Java）共享**同一个 runtime 和同一套协议**，各自只是"协议绑定 + 运行时获取策略 + 语言习惯 API"。根 README 的 SDK 表列出了包名与安装方式（[README.md L23-L32](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L23-L32)）。**Documented**。

**How（共享的东西）**：

| 共享资产 | 证据 |
|---|---|
| 协议版本号：根 `sdk-protocol-version.json` → 由脚本生成 `nodejs/src/sdkProtocolVersion.ts`（文件头注明 "Code generated by update-protocol-version.ts. DO NOT EDIT."） | **Verified**：[sdkProtocolVersion.ts L5-L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sdkProtocolVersion.ts#L5-L11)；发布包脚本 `update:protocol-version` |
| RPC 与事件类型：`generated/rpc.ts`、`generated/session-events.ts` 由 codegen 从 schema 生成（发布包脚本 `generate`: `cd ../scripts/codegen && npm run generate`，即 SDK 目录之外的共享 codegen） | **Verified**（npm 元数据中的 scripts）；生成文件头见 [generated/lifecycle-diagnostics.ts L1-L4](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/lifecycle-diagnostics.ts#L1-L4) |
| v1→v2 选项迁移表：`generated/options-compatibility.ts` "Generated from src/native/sdk-params/options-compatibility.json" | **Verified**：[generated/options-compatibility.ts L2](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/options-compatibility.ts#L2) |
| 行为契约文档：`docs/` 中多数页面并列给出六种语言示例 | **Documented** |

**How（不同的东西）——运行时获取策略**：

| 语言 | 默认如何拿到 runtime | 证据 |
|---|---|---|
| Node.js | npm optionalDependencies：8 个 `@microsoft/copilot-sdk-<platform>` 平台包 | **Verified**（npm 元数据）；[runtimeArtifacts.ts L243-L245](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L243-L245) |
| .NET | 按 RID 获取 runtime 资产 | **Documented**：[README.md L44-L45](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L44-L45) |
| Python | 首次使用下载，或 `python -m copilot download-runtime --in-process` | **Documented**：[docs/setup/bundled-cli.md L5-L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/bundled-cli.md#L5-L11) |
| Rust | 默认 feature 打包 | **Documented** |
| Go | 需运行 bundler 工具或提供 runtime 包 | **Documented**：[docs/getting-started.md L77-L84](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L77-L84) |
| Java | 添加平台 classifier 依赖 | **Documented** |

**Limitations**：五个非 Node 语言目录未在本研究镜像中，其实现细节一律 **Unknown**；本手册只讨论 Node.js SDK。

### 1.1.4 Node.js SDK 源码布局（`nodejs/src`，逐文件）

`nodejs/` 目录本身只有：`README.md`（118 KB，事实上的 API 参考）、`docs/`（4 篇，均为 CLI 扩展/agent 作者指南）、`examples/`（24 个文件）、`package.json`、`tsconfig.json`、`.npmignore`、两个 `vitest.*.config.ts`、`src/`。**Verified**（tree 查询与本地镜像一致）。

| 文件 | 行数 | 一句话职责 |
|---|---:|---|
| `index.ts` | 619 | 包入口：导出 `CopilotClient`、`CopilotSession`、`RuntimeConnection`、`defineTool`、`approveAll`、`ToolSet`/`BuiltInTools` 及大量生成类型（[index.ts L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L11)、[L256-L258](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L256-L258)） |
| `client.ts` | 5,863 | `CopilotClient`：传输选择、runtime 启动/停止、协议握手、会话创建/恢复、通知路由、所有 runtime→SDK 回调注册、AHP host |
| `session.ts` | 3,687 | `CopilotSession`：`send`/`sendAndWait`、事件订阅与分发、工具/权限/Hook/输入等回调的执行与回写 |
| `types.ts` | 4,695 | 公开类型：`CopilotClientOptions`、`RuntimeConnection` 工厂、分组的会话选项、`Tool`/`defineTool`、`approveAll` 等 |
| `ffiRuntimeHost.ts` | 463 | 进程内宿主：用 `koffi` 加载 `runtime.node`，通过 C ABI 收发 JSON-RPC 帧 |
| `runtimeArtifacts.ts` | 299 | 平台识别（含 musl 检测）与平台包定位/校验，内部渠道下的缓存物化 |
| `cliVersion.ts` | 3 | 固定 runtime 版本 `COPILOT_CLI_VERSION = "1.0.116-5"` 与内部开关 `COPILOT_CLI_USE_NPM_PACKAGE = false` |
| `sdkProtocolVersion.ts` | 19 | 生成的协议版本常量 `SDK_PROTOCOL_VERSION = 4` |
| `optionsCompatibility.ts` | 181 | 运行期把旧的扁平选项迁移到 v2 分组选项（"Private type-erasure compatibility, not an alternative public options API"） |
| `localModelJson.ts` | 230 | JSON-RPC 编解码器：默认 `JSON.stringify/parse`，对少数方法按需启用 `lossless-json` 保留大整数 |
| `jsonValue.ts` | 210 | 严格 JSON 校验（循环、非有限数、越界整数等） |
| `jsonrpcTypes.ts` | 50 | 与 vscode-jsonrpc 解耦的 `CancellationToken`/`MessageConnection` 声明类型 |
| `rpcCancellation.ts` | 38 | 把 `AbortSignal` 桥接为标准 JSON-RPC 取消（`$/cancelRequest`） |
| `toolSet.ts` | 141 | `ToolSet` 过滤器构造器与 `BuiltInTools.Isolated` 白名单 |
| `schema.ts` | 24 | Zod（含 `toJSONSchema()` 的对象）→ JSON Schema |
| `telemetry.ts` | 27 | 调用用户提供的 `onGetTraceContext` 取得 W3C trace context |
| `sessionFsProvider.ts` | 435 | 自定义会话文件系统（`sessionFs.*` 回调）适配器 |
| `copilotRequestHandler.ts` | 1,069 | 实验性"模型流量拦截"：runtime 的 HTTP/SSE/WebSocket 模型请求经 `llmInference.*` 回调交给宿主转发 |
| `installationConfirmation.ts` | 110 | `installations.confirm` 人工确认回调适配 |
| `entra.ts` | 66 | 宿主自有 Entra token provider（`entraToken.getToken`） |
| `host.ts` | 194 | `AhpHost` 句柄（runtime 托管的 AHP 监听器） |
| `extension.ts` | 193 | `@microsoft/copilot-sdk/extension` 入口：`joinSession()` 供 CLI 扩展子进程通过父进程 stdio 加入会话 |
| `canvas.ts` | 199 | 扩展自有 Canvas 声明与处理 |
| `decisions.ts` | 187 | 实验性 `client.decisions`（是/否、单选、评分类一次性决策） |
| `workflow.ts` | 825 | 实验性动态工作流定义与运行跟踪 |
| `providerConfiguration.ts` | 24 | 把发现的 provider 转成无凭据的已保存配置 |
| `settingsJson.ts` | 54 | 设置类 RPC 的精确数值响应标记 |
| `taskAnalyticsJson.ts` | 24 | 无损解析轨迹 JSON（大整数→bigint） |
| `generated/session-events.ts` | 19,460 | 159 种会话事件的类型（见 [appendix-session-events.md](appendix-session-events.md)） |
| `generated/rpc.ts` | （2.6 MB，未入本地镜像） | 907 个生成的 RPC 方法包装（`client.rpc` 204、`session.rpc` 347、SDK 内部 259 + 97）与两个 runtime→SDK 处理器注册函数（共覆盖 35 个回调方法）；逐条清单见 [appendix-rpc-methods.md](appendix-rpc-methods.md) |
| `generated/options-compatibility.ts` | 423 | v1→v2 选项迁移映射表 |
| `generated/lifecycle-diagnostics.ts` | 242 | 实验性生命周期诊断事件类型 |

**Verified**：行数由本地镜像统计；职责由各文件头注释与导出符号核对。

**Internals 提示**：`client.ts` + `session.ts` + `types.ts` 三个文件占手写代码的约 80%。阅读顺序建议：`types.ts` 的 `RuntimeConnection`（[L273-L430](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L273-L430)）→ `client.ts` 构造函数（[L1209-L1384](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1384)）→ `doStart`（[L1620-L1714](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1620-L1714)）→ `attachConnectionHandlers`（[L5079-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431)）→ `session.ts` 的 `_dispatchEvent`（[L1724-L1752](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752)）。

### 1.1.5 示例、文档与测试的现状

| 内容 | 现状 | 证据 |
|---|---|---|
| `nodejs/test/` | **镜像中不存在**。但上游显然存在：`.npmignore` 排除 `test/`（[.npmignore L2](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/.npmignore#L2)），两个 Vitest 配置导入 `./vitest.config.js` 与 `./test/e2e/...`（[vitest.os-proxy.config.ts L1-L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/vitest.os-proxy.config.ts#L1-L3)），README 的 Development 一节要求在仓库根目录执行 `cd test/harness && npm ci` 与 `cd nodejs && npm ci && npm test`（[nodejs/README.md L2676-L2689](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2676-L2689)），`docs/runtime-supervised-host.md` 引用 `nodejs/test/e2e/harness/ahpTestDriver.ts`。在公开镜像里这些命令**无法执行**：`test/harness` 与 `nodejs/test` 都不存在，而且镜像中的 `nodejs/package.json` **没有 `scripts` 字段**（[package.json L1-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L1-L60)），`npm test` 无脚本可跑——`test`、`generate` 等脚本只存在于发布到 npm 的包元数据中（见 1.1.6）。 | **Verified**（tree 查询中无 `test/`、`nodejs/test`、`nodejs/vitest.config.ts`；`package.json` 无 `scripts`） |
| `nodejs/samples/` | **不存在**。固定 Commit 的 `nodejs/README.md` 中也**没有** "Run the Sample" / `cd samples` 一类章节；README 唯一的本地开发指引就是上一行的 Development 一节。若在其它资料里看到 `cd samples`，它不适用于本快照。 | **Verified**（tree 查询无该目录；`nodejs/README.md` 与 `docs/` 中 grep "cd samples"、"Run the Sample" 均无匹配） |
| `nodejs/examples/`（24 个：19 `.ts` + 5 `.mjs`） | 多为**源码检出态**示例：16 个从 `../src/index.js` 导入、5 个从 `../src/generated/rpc.js` 导入、`fetch.mjs` 从 `../dist/index.js` 导入，只有少数（如 `basic-example.ts`）从包名 `@microsoft/copilot-sdk` 导入；不随 npm 包发布（`.npmignore` 排除 `examples/`） | **Verified** |
| `nodejs/docs/`（4 篇） | `agent-author.md`、`examples.md`、`extensions.md`、`workflows.md`：面向 **Copilot CLI 扩展**（`joinSession()`）作者，而非独立应用；随 npm 包发布（`files` 含 `docs/**/*`，[package.json L54-L59](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L54-L59)） | **Verified** |
| 顶层 `samples/` | 5 个目录全部是**源码构建态**示例：`runtime-host`（Linux-only，需本地源码构建的 runtime 与 `COPILOT_RUNTIME_PROVIDER_LIB`，[samples/runtime-host/README.md L19-L29](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/runtime-host/README.md#L19-L29)）；`startup-policy`（直接使用内部 `FfiRuntimeHost` 与生成的内部 RPC，[samples/startup-policy/README.md L24-L25](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/samples/startup-policy/README.md#L24-L25)）；`github-fetch`、`github-release`、`remaining-services` 从 `../../nodejs/dist/index.js` 导入并调用 `client["internalRpc"]` 等**非公开** API | **Verified** |

**Best Practice**：把官方 `nodejs/examples` 与 `samples/` 当作"协议用法参考"而不是可直接运行的样例；可运行的入门示例请用本手册的 [examples/hello-world](examples/hello-world/) 与 [examples/offline-mock-llm](examples/offline-mock-llm/)。更系统的样例导读见 11-samples-guide.md。

### 1.1.6 构建与发布流程

```mermaid
flowchart LR
    subgraph Private["私有仓库 github/copilot-agent-runtime"]
        RT["Rust runtime 源码<br/>(copilot-runtime + runtime.node)"]
        SCHEMA["协议 schema / sdk-params"]
        SDKSRC["src/sdk/nodejs<br/>(TypeScript 源码)"]
        CODEGEN["scripts/codegen<br/>npm run generate"]
        SCHEMA --> CODEGEN --> SDKSRC
    end
    subgraph CI["GitHub Actions (npm OIDC trusted publishing)"]
        BUILD["build: esbuild-copilotsdk-nodejs.ts<br/>+ tsc 仅生成 .d.ts"]
        PACK["package: set-version → verify:dependency-policy<br/>→ scripts/package-sdk.ts"]
        PLAT["8 个平台包<br/>@microsoft/copilot-sdk-PLATFORM"]
        MAIN["主包 @microsoft/copilot-sdk"]
        BUILD --> PACK --> MAIN
        RT --> PLAT
    end
    SDKSRC --> BUILD
    subgraph Public["公开仓库 microsoft/copilot-sdk"]
        MIRROR["copilot-sdk-mirror-writer[bot]<br/>'Update SDK snapshot for SDK x.y.z'"]
        NOTES["release-changelog 工作流<br/>(workflow_dispatch, 更新 GitHub Release 说明)"]
    end
    SDKSRC -. 快照 .-> MIRROR
    MAIN --> NPM[("npm registry<br/>dist-tags: latest / prerelease / unstable")]
    PLAT --> NPM
    MIRROR --> NOTES
```

| 环节 | 事实 | 证据 |
|---|---|---|
| 脚本来源 | 镜像中的 `nodejs/package.json` **没有 `scripts`**（也没有 `devDependencies` / `optionalDependencies`），只有 name、version、exports、dependencies、engines、files 等字段（[package.json L1-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L1-L60)）；下表中的脚本与平台包依赖均取自 npm 上发布包 `@microsoft/copilot-sdk@2.0.3-preview.5` 的 package.json 元数据 | **Verified** |
| 构建 | `build`: `node --import tsx esbuild-copilotsdk-nodejs.ts`；`tsconfig.json` 设置 `emitDeclarationOnly: true`（tsc 只产出 `.d.ts`，JS 由 esbuild 生成 ESM `dist/*.js` 与 CJS `dist/cjs/*.js`） | **Verified**：发布包 scripts；[tsconfig.json L8-L12](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/tsconfig.json#L8-L12)；发布包文件清单含 `dist/` 与 `dist/cjs/` 两套 |
| 打包 | `package`: `clean → build → node scripts/set-version.js → pack:release（verify:dependency-policy + tsx scripts/package-sdk.ts）→ npm version 0.0.0-dev`（打包后把源码版本号还原为占位符，解释了镜像中的 `0.0.0-dev`） | **Verified**（npm 元数据 scripts） |
| 其它脚本 | `generate`、`update:protocol-version`、`prepare:runtime`、`set:cli-version`、`release:manifest`、`verify:release-packages`、`test`（vitest）、`typecheck`、`lint`、`format` | **Verified**（npm 元数据 scripts） |
| 发布身份 | `_npmUser` 为 "GitHub Actions"，带 `trustedPublisher: github`（npm OIDC 可信发布）；主包与平台包使用不同的 `oidcConfigId` | **Verified**（npm 元数据） |
| 平台包 | 8 个 optionalDependencies，与主包**同版本精确锁定**；每个平台包声明 `os`/`cpu`/`libc`（如 linux-x64：`os: linux`、`cpu: x64`、`libc: glibc`），2.0.3-preview.5 的 linux-x64 解包约 215 MB（115 个文件），超过 jsDelivr 的 150 MB 限制 | **Verified**（npm 元数据） |
| dist-tags | `latest = 2.0.2`、`prerelease = 2.0.3-preview.5`、`unstable = 2.0.2-unstable.45286541461.g05667ac` | **Verified**（jsDelivr 版本列表） |
| 公开镜像 | 机器人提交快照，提交信息携带 `SDK-Release-Identity` | **Verified** |
| 发布说明 | `release-changelog.md` 是 Agentic 工作流源文件（frontmatter 含 `safe-outputs.update-release`、`copilot-requests: write`，同目录有编译产物 `.lock.yml`）：手动触发、输入 tag，**只更新 GitHub Release 说明**，"Do not use the frozen `CHANGELOG.md` as the version baseline"，并排除 `runtime-*` release（那些 release 只承载 runtime 获取资产） | **Verified**：[release-changelog.md L1-L23](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/.github/workflows/release-changelog.md#L1-L23)、[L29](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/.github/workflows/release-changelog.md#L29)、[L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/.github/workflows/release-changelog.md#L40)、[L50-L56](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/.github/workflows/release-changelog.md#L50-L56)；".lock.yml 为 gh-aw 编译产物" 属 **Inferred** |
| CHANGELOG.md | 头部仍写"由 AI agent 在稳定版发布时自动生成"，但最后一个版本条目是 `v1.0.14`（2026-09-16），之上只有 `[Unreleased]`，**没有任何 v2.x 条目**——与"frozen"一致；v2 的变更请看 GitHub Releases 与 `docs/v2-breaking-changes.md` | **Verified**：[CHANGELOG.md L1-L8](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/CHANGELOG.md#L1-L8)、[L78](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/CHANGELOG.md#L78) |

### 1.1.7 SDK ↔ Runtime 版本关系

| SDK 版本（npm） | dist-tag | 配套 runtime（`copilotRuntime.version`） | runtime sourceSha | 协议 |
|---|---|---|---|---|
| `2.0.3-preview.5` | `prerelease` | `1.0.116-5` | `775f64c5…` | 4 |
| `2.0.2` | `latest` | `1.0.115` | `c05d4c44…` | 4（**Inferred**：v2 文档称所有 v2 SDK 仅支持 v4） |
| Copilot CLI 1.0.95 自带 runtime（本研究探针） | — | `1.0.95` | — | **3**（**Verified (Probe 1.0.95)**：`connect` → `{protocolVersion:3, version:"1.0.95"}`） |

**How the pin works**：

1. 编译期：`COPILOT_CLI_VERSION = "1.0.116-5"`（[cliVersion.ts L1](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/cliVersion.ts#L1)）用于定位/命名运行时包（`ensureRuntimeBundle(COPILOT_CLI_VERSION)`，[client.ts L791-L793](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L791-L793)）；`package.json` 的 `copilotCliVersion` 是同一个值（[package.json L8](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L8)）。README 说明源码中这两处是开发占位符、由公开快照替换为真实版本（[nodejs/README.md L17-L19](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L17-L19)）。**Verified/Documented**。
2. 安装期：平台包与主包同版本锁定，所以 `npm install @microsoft/copilot-sdk@2.0.3-preview.5` 得到的一定是 runtime 1.0.116-5。**Verified**（npm 元数据）。
3. 运行期：握手时比较协议版本，SDK 只接受 `[MIN_PROTOCOL_VERSION, SDK_PROTOCOL_VERSION] = [4, 4]`（[client.ts L151](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L151)、[sdkProtocolVersion.ts L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sdkProtocolVersion.ts#L11)），不匹配直接抛错（见 1.3.2）。**Verified**。文档的兼容表与此一致："new SDKs reject v3 or earlier before creating or resuming sessions"（[docs/troubleshooting/compatibility.md L289-L297](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/compatibility.md#L289-L297)）。**Documented**。

**Limitations / 实践含义**：

- **用自带二进制（`COPILOT_CLI_PATH` 或 `forSpawnedStdio({ path })`）或附着外部 runtime（`forTcp`）时，版本兼容由你负责**（[docs/setup/local-cli.md L30-L36](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/local-cli.md#L30-L36)）。例如把 v2 SDK 指向本机 Copilot CLI 1.0.95 的 runtime 会在启动时报 `SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 3`。**Inferred**（由源码错误分支 + 探针观测到的协议 3 推出）。
- 运行时自检：`await client.getStatus()` 返回 `{ version, protocolVersion }`（[client.ts L3927-L3931](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3927-L3931)、[types.ts L3578-L3585](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3578-L3585)）。

### 1.1.8 职责边界：SDK vs Runtime vs Model vs 外部工具/服务

| 关注点 | SDK（你的进程中的 TypeScript） | Runtime（原生 Rust，闭源） | Model（LLM 提供方） | 外部工具/服务 |
|---|---|---|---|---|
| 进程/连接 | 定位并加载/启动 runtime，建立 JSON-RPC 连接，握手，停止与清理 | 实现 JSON-RPC server、会话管理器、多客户端/多会话 | — | — |
| Agent loop | **无**（只发送 `session.send`/`session.sendAndWait` 并等待事件） | 规划、构造提示词（system prompt 约 20.7k 字符，**Verified (Probe 1.0.95)**）、多轮工具调用、终止判定、上下文压缩 | 生成文本与工具调用 | — |
| 模型调用 | 只传配置（`model`、`inference.providers`、`github.capi`）；可选的实验性 `models.requestHandler` 让宿主代理模型 HTTP 流量 | 发起 HTTP/SSE/WebSocket 请求（CAPI 或 BYOK），流式解析、重试/降级 | OpenAI 兼容 / Azure / Anthropic / Google / Copilot API | — |
| 内置工具 | 只做过滤（`tools.availableTools`/`excludedTools`） | 执行 bash/view/edit/grep/glob/web_fetch/task… | — | Shell 子进程、文件系统、网络 |
| 自定义工具 | **执行 handler**（收到 `external_tool.requested` → 回写 `session.tools.handlePendingToolCall`） | 决定何时调用、做权限检查、把结果喂回模型 | — | 你的业务系统 |
| MCP | 只传 `mcp.servers` 配置与可选 OAuth 回调 | 启动 stdio MCP 进程/连接 HTTP MCP、执行调用 | — | MCP Server |
| 权限 | 执行 `permissions.onRequest` 回调并回写决策 | 权限引擎、策略、sandbox、广播 `permission.requested` | — | 企业托管策略（managed settings） |
| 事件 | 接收 `session.event` 通知，按类型分发给监听器 | 产生 159 种会话事件并持久化非 ephemeral 事件 | — | — |
| 认证 | 传递 `github.token`/会话级 token/token provider 回调；BYOK 凭据 | 解析 GitHub 身份、计划、端点；keychain/环境变量；BYOK 请求头 | 校验凭据 | GitHub API |
| 持久化 | 无（`sessionFs` 可把会话 I/O 交给宿主） | `~/.copilot`（或 `COPILOT_HOME`）下的 `session-state/<id>/events.jsonl` 等 | — | — |
| 可观测性 | 把 `observability.telemetry` 转为环境变量；可选 trace context 回调 | OTel spans/metrics 导出、进程日志 | — | OTLP Collector |

**Evidence**：SDK 侧职责均可在 `client.ts`/`session.ts` 中定位（见 1.2、1.3 各节链接）；runtime 侧职责主要依据 **Documented**（[docs/setup/choosing-a-setup-path.md L7-L36](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/choosing-a-setup-path.md#L7-L36)）与 **Verified (Probe 1.0.95)**（模型 HTTP 请求由 runtime 进程发出并到达 mock 服务器；会话持久化目录由 runtime 写入）。

---

## 1.2 架构

### 1.2.1 组件总览

```mermaid
flowchart TB
    subgraph App["你的应用进程（Node.js）"]
        UserCode["应用代码<br/>(UI / API / Worker)"]
        subgraph SDK["@microsoft/copilot-sdk"]
            Client["CopilotClient<br/>client.ts"]
            Session["CopilotSession<br/>session.ts"]
            Gen["generated/rpc.ts<br/>client.rpc.* / session.rpc.*"]
            Conn["vscode-jsonrpc MessageConnection<br/>+ JSON 编解码 (localModelJson.ts)"]
            Callbacks["宿主回调执行器<br/>工具 / 权限 / Hooks / 输入 / 网络 / sessionFs"]
            FFI["FfiRuntimeHost<br/>koffi + runtime.node"]
        end
        InProc["原生 Copilot runtime（进程内，默认）"]
    end
    subgraph Child["子进程（forSpawnedStdio / forSpawnedTcp）"]
        RTChild["copilot-runtime + runtime.node"]
    end
    subgraph Server["独立 runtime 服务器（forTcp）"]
        RTServer["copilot-runtime --server"]
    end
    subgraph Ext["外部世界"]
        Model["模型提供方<br/>Copilot API / BYOK"]
        MCP["MCP servers"]
        GH["GitHub API / 托管策略 / 遥测"]
        OS["Shell / 文件系统 / 网络"]
    end
    UserCode --> Client
    UserCode --> Session
    Client --> Gen
    Session --> Gen
    Gen --> Conn
    Conn -- "C ABI 内存帧" --> FFI
    FFI --> InProc
    Conn -- "stdio 管道" --> RTChild
    Conn -- "明文 TCP" --> RTServer
    Conn -- "session.event 通知 / runtime→SDK 请求" --> Callbacks
    Callbacks --> Session
    InProc --> Model
    InProc --> MCP
    InProc --> GH
    InProc --> OS
    RTChild --> Model
    RTServer --> Model
```

**What**：SDK 内部只有三层——**API 层**（`CopilotClient`/`CopilotSession` + 生成的 RPC 包装）、**连接层**（vscode-jsonrpc 的 `MessageConnection` + 自定义编码器）、**传输层**（进程内 FFI / 子进程 stdio / TCP）。所有"智能"都在虚线另一侧的 runtime。**Verified**：类成员 `ffiHost`、`cliProcess`、`socket`、`connection` 分别对应三种传输与连接（[client.ts L982-L1000](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L982-L1000)）。

**Why 这样分层**：同一套 JSON-RPC 帧在三种传输上完全一致——FFI 宿主的文件头写明"this is a transport swap, not a new protocol"（[ffiRuntimeHost.ts L5-L16](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L5-L16)）。因此除进程/环境相关选项外，会话、事件、工具、Hooks 的行为与传输无关。**Verified**。

### 1.2.2 四种传输方式（以及一种内部方式）

`CopilotClientOptions.runtime` 接受 `RuntimeConnection` 工厂的返回值（[types.ts L273-L430](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L273-L430)）；省略时等于 `RuntimeConnection.forDefault()`（[client.ts L1217-L1218](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1217-L1218)）。

| 维度 | `forInProcess()`（默认） | `forSpawnedStdio()` | `forSpawnedTcp()` | `forTcp(host, port)` |
|---|---|---|---|---|
| `kind` | `"inprocess"` | `"spawned-stdio"` | `"spawned-tcp"` | `"tcp"` |
| 谁启动 runtime | SDK 在本进程内 `host_start` | SDK `spawn` 子进程，`--stdio` | SDK `spawn` 子进程，监听 TCP 端口 | 你自己（`copilot-runtime --server`） |
| 谁拥有生命周期 | SDK（`stop()` 发 `runtime.shutdown` 并释放宿主） | SDK（shutdown RPC → 关 stdin → 必要时 kill） | SDK（shutdown RPC → 关 socket → kill） | **外部**；SDK 只断开自己的连接 |
| 崩溃隔离 | **无**：Rust panic 直接终止你的应用 | 有 | 有 | 有（且可跨机器） |
| `env` / `workingDirectory` | **拒绝**（抛错） | 支持（`env` 替换继承环境，`{}` 表示清空） | 支持 | 不适用 |
| `path` / `args` | 不支持（可用 `COPILOT_CLI_PATH` 指向 runtime 包） | 支持 | 支持 | 不适用 |
| `baseDirectory` / `sessionIdleTimeoutSeconds` | 支持 | 支持 | 支持 | **拒绝** |
| `github.token` / `useLoggedInUser` / `observability.logLevel` / `observability.telemetry` | 支持（对本宿主生效，不改写宿主进程环境） | 支持 | 支持 | **拒绝**（"Cannot configure runtime startup options for an attached runtime"） |
| 连接令牌 | 不需要 | 不需要 | 未指定时自动 `randomUUID()`，经 `COPILOT_CONNECTION_TOKEN` 传给子进程并在 `connect` 中回传 | 可选 `connectionToken`（服务器绑定非回环地址时必需） |
| 启动就绪判定 | `host_start` + `connection_open` 返回非 0 | spawn 后立即就绪 | 等待 stdout 出现 `listening on port N`（30 s 超时） | `socket.connect`（10 s 超时） |

**Evidence**：

- 工厂定义 **Verified**：[types.ts L350-L429](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L350-L429)；`forDefault` 读取 `COPILOT_SDK_DEFAULT_CONNECTION`（`stdio`/`inprocess`，大小写不敏感，空=进程内，其他值抛错）[types.ts L415-L428](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L415-L428)。
- 构造期校验 **Verified**：附着连接拒绝 runtime 启动选项 [client.ts L1220-L1241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241)；顶层 `env`/`workingDirectory` 拒绝 [L1242-L1247](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1242-L1247)；进程内拒绝 `env`/`workingDirectory` [L1248-L1264](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1248-L1264)；`forTcp` 的 host/port 校验 [L1287-L1303](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1287-L1303)；自动令牌 [L1308-L1314](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1308-L1314)。
- 崩溃隔离 **Documented**：[docs/setup/in-process-runtime.md L5-L6](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L5-L6)、[README.md L63-L68](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L63-L68)。
- 遥测：进程内时 `observability.telemetry` 是"host-scoped"（[types.ts L305-L315](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L305-L315)，**Verified**），即只进入传给 `host_start` 的环境快照（见 1.2.4），不会 `process.env` 赋值；附着连接拒绝它，需要在服务器侧用 `OTEL_*` 环境变量配置（[docs/setup/backend-services.md L143](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md#L143)，**Documented**）。

**第五种（内部）方式**：`kind: "parent-process"`——CLI 扩展通过 `joinSession()` 以子进程身份运行，用自己的 stdin/stdout 与父进程（Copilot CLI/runtime）通信（[extension.ts L136-L148](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L136-L148)、[client.ts L4994-L5016](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4994-L5016)）。它不属于公开 API。**Verified**。

```mermaid
flowchart TD
    A["new CopilotClient(options)"] --> B{"options.runtime 是否显式给出?"}
    B -- 是 --> K["使用该连接 (显式优先于环境变量)"]
    B -- 否 --> C["RuntimeConnection.forDefault()"]
    C --> D{"COPILOT_SDK_DEFAULT_CONNECTION"}
    D -- "未设置 / 空 / inprocess" --> E["forInProcess() : kind=inprocess"]
    D -- "stdio" --> F["forSpawnedStdio() : kind=spawned-stdio"]
    D -- "其他值" --> G["抛错 Invalid COPILOT_SDK_DEFAULT_CONNECTION value"]
    K --> H{"kind"}
    H -- "tcp" --> I["附着: 拒绝 runtime 启动类选项"]
    H -- "spawned-*" --> J["可设 path / args / env / workingDirectory"]
    H -- "inprocess" --> L["拒绝 env / workingDirectory"]
```

**Best Practices**：

- 桌面/CLI 工具、单用户场景：默认进程内即可；但凡需要"runtime 崩溃不拖垮宿主"（长驻服务、Electron 主进程等），显式选 `forSpawnedStdio()`。
- 多实例共享一个 runtime、或 runtime 与应用分容器部署：`forTcp(host, port, { connectionToken })` + `mode: "empty"`（见 14-performance-deployment.md）。
- 优先在代码里显式指定 `runtime`；`COPILOT_SDK_DEFAULT_CONNECTION` 只用于"不改代码、由部署切换"的场景（[docs/setup/in-process-runtime.md L186-L188](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L186-L188)，**Documented**）。

### 1.2.3 SDK 如何启动 runtime（`start()` → `doStart()`）

```mermaid
sequenceDiagram
    autonumber
    participant App as 应用
    participant C as CopilotClient
    participant T as 传输层
    participant R as runtime
    App->>C: start() 或首次 createSession/ping
    C->>C: 共享 startPromise, state=connecting
    alt 存在遗留子进程
        C->>T: killCliProcess() SIGKILL, 最多等 10s
    end
    alt kind = inprocess
        C->>T: startInProcessFfi(): 解析 runtime.node, koffi 加载
        T->>R: copilot_runtime_host_start(argv, env)
        T->>R: copilot_runtime_connection_open(...)
    else kind = spawned-stdio / spawned-tcp
        C->>T: startCLIServer(): spawn copilot-runtime --headless --no-auto-update ...
        Note over T,R: TCP 模式等待 stdout 出现 listening on port N
    else kind = tcp
        Note over C,T: 不启动任何进程
    end
    C->>T: connectToServer(): 建立 MessageConnection, 注册所有通知/请求处理器
    C->>R: connect(token?, supportedTaskKinds, clientInfo?, entra?)
    R-->>C: 返回 protocolVersion 与 version 等
    C->>C: 校验协议版本必须在 4 到 4 之间
    opt 按需注册
        C->>R: network.setProvider / registerExtensionLaunchProvider
        C->>R: plugins.builtin.set / sessionFs.setProvider / llmInference.setProvider
    end
    C->>C: state=connected
    C-->>App: resolve
```

**How（逐步对应源码）**：

1. `start()` 处理并发与重入：已有启动则共享同一个 Promise；停止过程中调用会抛 `Client disconnected during session initialization`；若上一个连接已关闭但未退役，先退役再重启（[client.ts L1551-L1618](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L1618)）。**Verified**。
2. `doStart()` 依次：杀遗留子进程 → 进程内宿主或子进程 → `connectToServer()` → `verifyProtocolVersion()` → 可选注册 → `state = "connected"`；任何一步失败都会 `doForceStop()` 并置 `state = "error"`（[client.ts L1620-L1714](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1620-L1714)）。**Verified**。
3. 子进程启动参数（`startCLIServer`，[client.ts L4616-L4846](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4616-L4846)）。**Verified**：

| 参数/行为 | 条件 | 行号 |
|---|---|---|
| `[...args, "--headless", "--no-auto-update"]` | 总是（`args` 来自连接选项，排在最前） | [L4624](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4624) |
| `--log-level <level>` | 设置了 `observability.logLevel` | [L4626-L4628](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4626-L4628) |
| `--stdio` / `--port N` | stdio 模式 / TCP 模式且端口 > 0（0 表示由 runtime 选择） | [L4631-L4638](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4631-L4638) |
| `--auth-token-env COPILOT_SDK_AUTH_TOKEN` | 设置了 `github.token`（令牌本身只放在环境变量，不出现在命令行） | [L4641-L4643](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4641-L4643) |
| `--no-auto-login` | `useLoggedInUser` 为 false（给了 token 时默认 false） | [L4644-L4646](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4644-L4646) |
| `--session-idle-timeout N` | `sessionIdleTimeoutSeconds > 0` | [L4648-L4656](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4648-L4656) |
| 环境 = `buildRuntimeEnv()` | 删除 `NODE_DEBUG`，注入 SDK 管理的变量（见下表） | [L4545-L4611](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4611) |
| 预检 | 可执行文件存在、工作目录存在且可进入，否则抛出明确错误 | [L4662-L4720](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4662-L4720) |
| spawn | `.js` 入口用当前 Node（Bun 下用 `node`）执行，否则直接执行；`windowsHide: true` | [L4727-L4743](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4727-L4743) |
| stderr | 每行加前缀 `[CLI subprocess]` 转发到宿主 stderr，并缓存用于错误信息 | [L4765-L4775](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4765-L4775) |

4. `buildRuntimeEnv()` 注入的变量（子进程与进程内宿主共用）。**Verified**（[client.ts L4545-L4611](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4611)）：

| 变量 | 来源/条件 |
|---|---|
| `COPILOT_SDK_AUTH_TOKEN` | `github.token` |
| `COPILOT_CONNECTION_TOKEN` | spawned-tcp 的有效令牌 |
| `COPILOT_HOME` | `runtime.baseDirectory`（不设则 runtime 默认 `~/.copilot`） |
| `COPILOT_CACHE_HOME` | 仅进程内：`<baseDirectory>/cache` |
| `COPILOT_DISABLE_KEYTAR=1` | `mode: "empty"`（禁用系统钥匙串，凭据落到 `COPILOT_HOME` 下的文件存储） |
| `COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1` | 非 empty 模式（开启进程日志文件） |
| `COPILOT_OTEL_ENABLED`、`OTEL_EXPORTER_OTLP_ENDPOINT`、`OTEL_EXPORTER_OTLP_PROTOCOL`、`COPILOT_OTEL_FILE_EXPORTER_PATH`、`COPILOT_OTEL_EXPORTER_TYPE`、`COPILOT_OTEL_SOURCE_NAME`、`OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT`(`SPAN_ONLY`/`NO_CONTENT`)、`OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT` | `observability.telemetry` 各字段 |
| 代理/CA 相关（`HTTP(S)_PROXY`、`NODE_EXTRA_CA_CERTS`…） | 仅内部测试选项 `internalTestOptions` |

在 Windows 上环境变量键会统一大写后再合并（[client.ts L4531-L4539](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4531-L4539)）。**Verified**。

**Verified (Probe 1.0.95)**：探针以 `--headless --no-auto-update --stdio --no-auto-login` 启动 runtime 1.0.95，`ping` 返回 `{message:"pong: hi", protocolVersion:3}`，`connect` 返回 `{ok:true, protocolVersion:3, version:"1.0.95", taskKinds:["agent","shell","client"]}`，`status.get` 返回 `{version:"1.0.95", protocolVersion:3}`，`auth.getStatus` 返回 `{isAuthenticated:false, statusMessage:"Not authenticated"}`——启动、握手与认证状态查询都**不需要**凭据。（runtime 1.0.116-5 / 协议 4 下字段可能不同。）

### 1.2.4 进程内原生 runtime：koffi + `runtime.node`

**What**：默认传输。SDK 用 [koffi](https://koffi.dev/)（纯 JS 侧声明 C 函数签名的 FFI 库）加载平台包中的 `runtime.node`（Rust 编译的动态库），通过 7 个导出符号收发 JSON-RPC 字节帧。README 强调：它**不**嵌入 Node.js 解释器、**不**启动独立 runtime 进程，但原生库在应用进程生命周期内保持加载（[README.md L53-L63](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L53-L63)）。**Documented**。

**Internals —— C ABI**（[ffiRuntimeHost.ts L52-L108](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L52-L108)，前缀 `copilot_runtime_` 见 [L23](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L23)）。**Verified**：

| 符号 | koffi 签名 | 用途 |
|---|---|---|
| `copilot_runtime_host_start` | `uint32 (uint8* argvJson, size_t, uint8* envJson, size_t)` | 同步构造原生引擎；SDK 用 `.async()` 放到工作线程避免阻塞事件循环，返回 serverId（0=失败） |
| `copilot_runtime_host_shutdown` | `bool (uint32 serverId)` | 关闭宿主（同样异步调用，"waits for probe reaping"） |
| `copilot_runtime_connection_open` | `uint32 (uint32 serverId, outboundCallback, void*, uint8*, size_t, uint8*, size_t, uint8*, size_t)` | 打开一条内存连接并注册"服务端→客户端"回调；SDK 对后三组缓冲区都传 `null/0`（其语义 **Unknown**） |
| `copilot_runtime_connection_write` | `bool (uint32 connId, uint8*, size_t)` | 写入一帧（入队即返回，所以同步调用即可） |
| `copilot_runtime_connection_close` | `bool (uint32 connId)` | 关闭连接；需要等待在途回调，因此异步调用并可能重试 |
| `copilot_runtime_connection_set_ui_thread_handler` | `bool (uint32, bool)` | 启用"UI 线程调度"（`runOnUiThread`） |
| `copilot_runtime_connection_run_ui_action` | `bool (uint32, uint32 actionId)` | 在宿主主线程上执行原生 UI 动作（必须同步调用） |
| 回调类型 `copilot_runtime_outbound` | `void (void* userData, uint8* bytes, size_t len)` | 原生侧推送帧；koffi 在 JS 事件循环上投递，指针只在回调期间有效，SDK 立即复制 |

**Internals —— 数据通路**：

```mermaid
flowchart LR
    W["StreamMessageWriter<br/>(Content-Length 帧)"] --> S["sendStream (Writable)"]
    S -- "connection_write(connId, bytes)" --> N["runtime.node<br/>入站通道"]
    N -- "outbound 回调 (koffi.register)" --> F["feedInbound(): 复制字节"]
    F --> P["receiveStream (PassThrough)"]
    P --> Rd["StreamMessageReader"]
```

- 启动参数：若设置了 `COPILOT_CLI_PATH`，argv 为 `[入口, "--embedded-host", "--no-auto-update", ...args]`（`.js` 入口前加 `node`），否则只有 `args`；`args` 可能包含 `--log-level`、`--auth-token-env COPILOT_SDK_AUTH_TOKEN`、`--no-auto-login`、`--session-idle-timeout`、`--cli-login-sync-integration-id=<GITHUB_COPILOT_INTEGRATION_ID>`（[ffiRuntimeHost.ts L110-L118](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L110-L118)、[client.ts L4870-L4903](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4870-L4903)）。**Verified**。
- 环境：`buildRuntimeEnv()` 的结果序列化为 JSON 传给 `host_start`（[ffiRuntimeHost.ts L120-L134](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L120-L134)）——这就是"typed 选项是 host-scoped、不修改宿主环境"的实现方式。**Verified**；文档："The in-process runtime receives a host environment snapshot plus supported typed overrides. It does not mutate the host environment."（[docs/setup/in-process-runtime.md L221](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L221)）**Documented**。
- 工作目录：原生宿主没有 cwd 参数，使用进程当前目录；SDK 故意不修改全局 cwd，因此拒绝 `workingDirectory`（[ffiRuntimeHost.ts L207-L210](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L207-L210)）。**Verified**。
- 保活：内存传输没有 socket/pipe 句柄，SDK 持有一个周期 `1 << 30` ms 的空 `setInterval` 让 Node 事件循环在等待帧时不退出，并在 `connection_close` 确认静默后才清除（[ffiRuntimeHost.ts L25-L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L25-L28)、[L262-L266](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L262-L266)、[L420-L428](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L420-L428)）。**Verified**。这也意味着：**忘记 `client.stop()` 的进程不会自然退出**（**Inferred**）。
- 库定位：未设 `COPILOT_CLI_PATH` 时取平台包中 `copilot-runtime` 旁边的 `runtime.node`；设了则取入口同目录的 `runtime.node`，否则 `prebuilds/<platform-arch>/runtime.node`（[client.ts L796-L839](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L796-L839)）。koffi 本身在首次进入进程内路径时才 `import()`，子进程/TCP 用户不会加载原生依赖（[client.ts L4875-L4880](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4875-L4880)）。**Verified**。
- 每进程一个库：`loadLibrary` 缓存首个库路径，换路径会抛 "An in-process FFI runtime library is already loaded from …"（[ffiRuntimeHost.ts L52-L61](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L52-L61)）；同一个库可被多个 client 复用（[docs/setup/in-process-runtime.md L229](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L229)）。**Verified/Documented**。
- 回调线程：原生 runtime 可在工作线程上调用 SDK 回调，koffi 用 threadsafe function 把它们投递回 JS 事件循环（[ffiRuntimeHost.ts L303-L335](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L303-L335)）；回调中的异常被捕获并打印，避免跨 Node-API 边界抛出。**Verified**。
- UI 线程：macOS 交互式 Entra 登录等需要主线程的原生动作，通过 `forInProcess({ runOnUiThread })` + `uiThread.run` 回调执行（[client.ts L1466-L1475](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1466-L1475)、[docs/v2-breaking-changes.md L62](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L62)）。**Verified/Documented**。

**Limitations**（[docs/setup/in-process-runtime.md L251-L261](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L251-L261)，**Documented**）：无沙箱、无崩溃隔离；所有 client 共享进程环境/cwd/原生库/工作线程池；不能按 client 设置工作目录（改用会话级 `workingDirectory`）；一个进程一个 runtime 版本；macOS 加固运行时需允许加载签名库；缺少原生资产时**不会**自动回退到子进程（[L203](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L203)）。

### 1.2.5 附着到已有 runtime（`forTcp`）

**What/How**：`RuntimeConnection.forTcp(host, port, { connectionToken? })` 只建立 TCP 连接，`isExternalServer = true`，不 spawn、不发送 `runtime.shutdown`（`stop()` 中 shutdown 只对 `cliProcess || ffiHost` 且非外部服务器执行，[client.ts L1838-L1843](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1838-L1843)）。`host` 必须是不带 scheme/端口/路径/IPv6 方括号的主机名或 IP，`port` 为 1–65535 的整数（[client.ts L1287-L1303](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1287-L1303)）。连接超时 10 s，失败信息 `Failed to connect to CLI server: …`（[client.ts L5021-L5077](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5021-L5077)）。**Verified**。

**Why 拒绝启动类选项**：附着的客户端不拥有服务器，设置 `github.token`、`useLoggedInUser`、`logLevel`、`telemetry`、`baseDirectory`、`sessionIdleTimeoutSeconds` 都不会生效，SDK 选择**显式报错**而不是静默忽略（[docs/v2-breaking-changes.md L117-L125](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L117-L125)，**Documented**；实现见 [client.ts L1220-L1241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241)，**Verified**）。会话级选项（包括会话级 `github.token`）照常可用。

**Security**：协议是明文 TCP（无 TLS）；服务器默认只绑定回环且无需认证，绑定非回环地址时**必须**设置 `COPILOT_CONNECTION_TOKEN`，否则拒绝启动（[docs/setup/backend-services.md L75-L83](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md#L75-L83)）。**Documented**。令牌在 `connect` 握手中发送（[client.ts L4121](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4121)），**Verified**。详见 13-security-sandbox.md。

### 1.2.6 会话管理

**What**：会话（session）是 runtime 中的一个对话状态机；`CopilotSession` 是它在 SDK 侧的代理对象。

**How / Internals**：

1. **ID 在客户端生成**：非云会话 `sessionId = config.sessionId ?? randomUUID()`；云会话由服务端分配（[client.ts L2453](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2453)、[L2568-L2577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2568-L2577)）。**Verified**。
2. **先注册、后 RPC**：SDK 在发 `session.create` **之前**就构造 `CopilotSession`、注册工具/权限/Hooks/输入/事件处理器并放入路由表，因为 runtime 在处理 `session.create` 的过程中就可能回调（例如 `sessionFs.writeFile`）或发事件（[client.ts L2598-L2677](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2598-L2677)）。`events.onEvent` 正是借此保证能收到 `session.start` 等早期事件（[types.ts L4598-L4607](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4598-L4607)）。**Verified**。
3. **线路负载**：`session.create` 的参数由分组选项映射而来（[client.ts L2684-L2877](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684-L2877)）：工具只发送声明（`parameters` 经 `toJsonSchema`，`hasHandler: !!handler`），handler 留在本进程；`permissions.request = !!onRequest`；`hooks.hasHandlers`；`mcp.envValueMode: "direct"`；`events.includeSubAgentStreamingEvents` 默认 `true`。**Verified**。
4. **同 ID 串行化**：对同一（或 UUID 前缀重叠的）会话 ID 的创建/恢复按顺序执行，且禁止在该会话自己的回调里重入初始化（[client.ts L2499-L2556](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2499-L2556)）。**Verified**。
5. **模式默认值**：`empty` 模式在发送前合并安全默认值（关闭遥测、内存 OAuth 存储、禁用记忆/跨会话存储/技能/仓库 Hooks/宿主 git 操作、只发现本地 agents，并移除 system prompt 的 `environment_context` 段），创建后再用 `session.options.update` 打补丁（[client.ts L2244-L2315](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2244-L2315)、[L2343-L2377](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2343-L2377)、[L2387-L2434](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2387-L2434)）。**Verified**。
6. **断开 ≠ 删除**：`session.disconnect()` 发送 `session.detach`（最多 2 次），成功后清空本地处理器；磁盘数据保留，可 `client.resumeSession(id, …)`；`client.deleteSession(id)` 才删除数据（[session.ts L3346-L3370](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3370)）。**Verified**。
7. **磁盘布局**：**Verified (Probe 1.0.95)**——在 `COPILOT_HOME` 下出现 `session-state/<sessionId>/{events.jsonl, workspace.yaml, checkpoints/, files/, research/, .workspace-fork.lock}` 与 `session-state/.session-operation-locks/<id>.lock`；`workspace.yaml` 记录 `id`、`cwd`、`client_name: sdk`、`name` 与时间戳；`logs/process-<ts>-<pid>.log` 为进程日志。文档给出的默认位置是 `~/.copilot/session-state/{sessionId}/`（[docs/setup/bundled-cli.md L290](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/bundled-cli.md#L290)，**Documented**）。
8. **空闲回收**：`runtime.sessionIdleTimeoutSeconds` → `--session-idle-timeout`，仅对 SDK 拥有的 runtime 有效（[types.ts L3857-L3864](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3857-L3864)）。**Verified**；回收后的会话能否透明恢复 **Unknown**（需 runtime 行为验证）。

更深入的会话持久化、恢复、上下文管理见 05-session-context.md。

### 1.2.7 Agent 执行与模型调用

**What**：Agent loop 完全在 runtime 中；SDK 只负责把"用哪个模型、用哪个 provider、模型能力覆盖"等配置送达，并在 loop 运行过程中接收事件、回答回调。

**How**：

- 配置面：`model`（顶层）、`inference.{reasoningEffort, allowMultipleToolCalls, contextTier, capabilities, providers, models, defaultProvider}`、`github.capi`（[client.ts L2686-L2706](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2686-L2706)、[types.ts L3868-L3928](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3868-L3928)）。**Verified**。
- BYOK 凭据：`bearerTokenProvider` 回调**不会**序列化，SDK 把它替换为 `hasBearerTokenProvider: true`，runtime 需要令牌时回调 `providerToken.getToken`（[client.ts L580-L614](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L580-L614)；`@microsoft/copilot-sdk@2.0.3-preview.5 dist/generated/rpc.js:7348`）。**Verified**。
- 模型请求由 runtime 发出（**Verified (Probe 1.0.95)**，BYOK OpenAI Chat Completions）：请求头含 `user-agent: OpenAI/JS 5.20.1`、`x-initiator`、`x-interaction-type`；请求体含 `model, messages, temperature, top_p, frequency_penalty, presence_penalty, tools, stream, stream_options:{include_usage:true}`；system prompt 约 2 万字符，按 tool_calling / environment_context / code_change_instructions / task_completion 等分节组织；用户文本被包裹在 `<current_datetime>…</current_datetime>` 前缀之后。本研究复跑时，一个 BYOK coding-agent 会话向模型发送了 17 个工具定义（16 个内置 + 1 个自定义 `add`）。（runtime 1.0.116-5 下可能不同。）
- 可选拦截：设置实验性 `models.requestHandler` 后，SDK 在启动时发 `llmInference.setProvider`，此后 runtime 的模型 HTTP/SSE/WebSocket 请求会经 `llmInference.httpRequestStart/httpRequestChunk` 回调交给宿主代发（[client.ts L1689-L1694](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1689-L1694)、[types.ts L3823-L3844](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3823-L3844)；`dist/generated/rpc.js:7491-7500`）。**Verified**。这是 SDK 唯一能"看到"模型流量的地方。

模型选择、认证与计费细节见 12-auth-models.md。

### 1.2.8 工具执行：三个执行地点

| 工具类别 | 谁执行 | 事件特征 | 证据 |
|---|---|---|---|
| 内置工具（bash、view、edit、grep、glob、web_fetch、task…） | runtime | `tool.execution_start` → `permission.*` → `tool.execution_complete`；bash 还有 `tool.shell_output`、`session.background_tasks_changed`；**没有** `external_tool.*` | **Verified (Probe 1.0.95)**：`BASH run echo` 回合，权限 kind=`shell` |
| MCP 工具 | runtime（宿主 MCP server） | 同上，无 `external_tool.*` | **Verified (Probe 1.0.95)**（stdio MCP server 的工具以 `<server>-<tool>` 名称出现，由 runtime 直接调用） |
| 自定义工具（`tools.definitions` 带 `handler`） | **SDK（你的进程）** | `tool.execution_start` → `permission.*` → `external_tool.requested` → `external_tool.completed` → `tool.execution_complete` | **Verified**：[session.ts L1764-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1764-L1800)、[L1917-L2086](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2086)；**Verified (Probe 1.0.95)** |
| 仅声明的工具（无 `handler`） | 你手动 | `external_tool.requested` 带 `hasHandler:false`，SDK 不处理，需自行调用 `session.rpc.tools.handlePendingToolCall` | **Verified**：[session.ts L1764-L1767](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1764-L1767) |

**权限**：runtime 的权限引擎决定是否需要询问；需要时广播 `permission.requested`，SDK 若注册了 `permissions.onRequest` 就执行并通过 `session.permissions.handlePendingPermissionRequest` 回写；handler 抛错时自动回答 `{kind:"user-not-available"}`；返回 `{kind:"no-result"}` 则把决定留给其他客户端（[session.ts L2100-L2156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156)）。**没有注册 handler 时请求保持挂起**，直到有人通过待处理权限 RPC 回答（[types.ts L4446-L4452](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4452)）。**Verified**。完整的工具系统见 06-tool-system.md，自定义工具与 MCP 见 10-mcp-custom-tools.md。

### 1.2.9 事件流

```mermaid
flowchart TD
    N["runtime 通知 session.event {sessionId, event}"] --> H["handleSessionEventNotification<br/>client.ts L5463"]
    H --> Q{"会话已注册且不在 claim 中?"}
    Q -- "否（同一连接）" --> HOLD["holdSessionEvent: 暂存 (全局上限 8192)<br/>会话注册后经 connection fence 按序补发"]
    Q -- "是" --> D["CopilotSession._dispatchEvent<br/>session.ts L1724"]
    D --> B["_handleBroadcastEvent (内部)<br/>external_tool.* / permission.requested / mcp.oauth_required /<br/>command.execute / elicitation.requested / capabilities.changed / canvas"]
    B --> T["typed 监听器 session.on(type, h)"]
    T --> W["wildcard 监听器 session.on(h)"]
```

**Internals**（**Verified**）：

- 通知入口在 `attachConnectionHandlers` 注册（[client.ts L5087-L5089](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5087-L5089)），路由逻辑见 [L5463-L5487](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5487)。
- 暂存：未注册会话的事件被暂存，总数超过 `MAX_HELD_SESSION_EVENTS = 8192` 时丢弃最早未注册会话的全部事件并 `console.warn`（[client.ts L220-L227](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L220-L227)、[L5495-L5524](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5495-L5524)）。补发时若请求事件与其"结算事件"（`SETTLED_BY`：`permission.requested→permission.completed`、`external_tool.requested→external_tool.completed`、`elicitation.requested→elicitation.completed`、`mcp.oauth_required→mcp.oauth_completed`、`command.execute→command.completed`）都在暂存中，则只给观察者看、不再触发处理器（[L230-L236](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L230-L236)、[L5533-L5553](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5533-L5553)）。
- 分发顺序：内部广播处理 → typed → wildcard；监听器抛出的异常被**吞掉**（[session.ts L1724-L1752](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1724-L1752)）。工具/权限处理器以 fire-and-forget 方式**同步启动**（直到其第一个 `await`），所以它们先于你的监听器看到 `external_tool.requested`/`permission.requested`——**Verified (Probe 1.0.95)**：复跑轨迹中 `<permission handler kind=custom-tool>` 出现在监听器收到的 `permission.requested` 之前，`<handler add(2, 3)>` 出现在 `external_tool.requested(add)` 之前。
- 持久化与 ephemeral：事件信封含 `id`、`timestamp`、`parentId`、`type`、`data`、可选 `agentId`/`ephemeral` 等（见 [appendix-session-events.md](appendix-session-events.md)）。**Verified (Probe 1.0.95)**：复跑会话的 `events.jsonl` 只包含 23 条非 ephemeral 事件（`session.start`、`user.message`、`system.message`、`assistant.turn_start`、`assistant.message`、`tool.execution_start`、`permission.requested/completed`、`external_tool.requested/completed`、`tool.execution_complete`、`assistant.turn_end`、`session.shutdown` 等），而 `assistant.message_delta`、`assistant.usage`、`session.idle` 等 ephemeral 事件只在线上推送。
- 流式开关：`events.streaming` 控制 `assistant.message_delta`/`assistant.reasoning_delta`；`includeSubAgentStreamingEvents` 默认 true（[types.ts L4579-L4607](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4579-L4607)）。历史回放用 `session.getEvents()`（`session.getMessages`，[session.ts L3303-L3309](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3303-L3309)）。**Verified**。

事件语义与订阅模式详见 03-core-concepts.md 与 15-observability.md。

### 1.2.10 认证在架构中的位置

| 层级 | 机制 | 线路 | 证据 |
|---|---|---|---|
| 传输认证 | TCP 连接令牌 | `connect.token`；spawned-tcp 自动生成并经 `COPILOT_CONNECTION_TOKEN` 传给子进程 | **Verified**：[client.ts L4121](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4121)、[L4576-L4578](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4576-L4578) |
| runtime 级 GitHub 身份 | `github.token` / `github.useLoggedInUser` | 环境变量 `COPILOT_SDK_AUTH_TOKEN` + `--auth-token-env`；`--no-auto-login`。`useLoggedInUser:false` 时连 `COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN` 也被忽略 | **Verified**：[types.ts L3784-L3811](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3784-L3811)、[client.ts L1350-L1353](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1350-L1353) |
| 会话级 GitHub 身份（多租户） | `session github.token` 或 `github.tokenProvider` | `session.create.github.token`；provider 走 `gitHubToken.getToken` 回调（二者互斥） | **Verified**：[client.ts L2317-L2327](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2317-L2327)、[L1463-L1465](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1463-L1465)、[types.ts L4298-L4317](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4298-L4317) |
| BYOK | `inference.providers[].apiKey/bearerToken/bearerTokenProvider/apiKeyCommand` | 静态凭据随 `session.create` 发送；provider 回调走 `providerToken.getToken` | **Verified**：[types.ts L3187-L3270](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3187-L3270) |
| Entra（实验性） | `entra` + 可选 `tokenProvider` | `connect` 参数 + `entraToken.getToken` 回调 | **Verified**：[client.ts L4115-L4120](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4115-L4120)、[entra.ts L9](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts#L9) |

文档给出的优先级：显式 token → `GITHUB_COPILOT_API_TOKEN`+`COPILOT_API_URL` → 环境变量（`COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN`）→ CLI 登录存储的 OAuth 凭据 → `gh auth`（[docs/auth/authenticate.md L588-L598](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L588-L598)，**Documented**——解析发生在 runtime 内，SDK 源码无法证实）。上手配置见 02-getting-started.md，深入见 12-auth-models.md。

### 1.2.11 生命周期管理

```mermaid
stateDiagram-v2
    [*] --> disconnected: new CopilotClient()
    disconnected --> connecting: start() / 自动启动
    connecting --> connected: 握手 + 注册完成
    connecting --> error: 启动失败 (已 doForceStop)
    error --> connecting: 再次 start()
    connected --> disconnected: stop() / forceStop()
    connected --> disconnected: 传输关闭或子进程退出 (drain 后 markDisconnected)
    disconnected --> connecting: start() / createSession() 重启新 runtime
```

| 操作 | 行为 | 证据 |
|---|---|---|
| 自动启动 | `createSession`/`resumeSession`（经 `getSessionInitializationSignal`）、`ping`/`getStatus`/`getAuthStatus`/`listModels`/`getLastSessionId` 等（经 `getStartedConnection`）在未连接时自动 `start()`；**`client.rpc.*` 不会**，未连接时抛 `Client is not connected. Call start() first.` | **Verified**：[client.ts L2473-L2485](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2473-L2485)、[L3946-L3977](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3946-L3977)、[L1130-L1138](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1130-L1138)；**Documented**：[docs/v2-breaking-changes.md L577-L583](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L577-L583) |
| `stop(): Promise<Error[]>` | ① 并行 detach 所有会话，共享 10 s 截止时间，每个最多 3 次（退避 100/200 ms）；② 对 SDK 拥有的 runtime 发 `runtime.shutdown`（10 s 超时）；③ 抑制写错误后 dispose 连接；④ TCP：`end()`，10 s 后 `destroy()`；⑤ stdio 子进程：关闭 stdin 并等待最多 10 s（让宿主完成遥测导出），仍未退出则 `kill()` 再等 10 s；⑥ 释放 FFI 宿主；返回清理错误列表 | **Verified**：[client.ts L1745-L2021](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L2021) |
| `forceStop()` | 本地标记会话断开、立即 dispose 连接/销毁 socket/释放 FFI、对子进程 `SIGKILL` 并最多等 10 s；挂起的 `sendAndWait` 立即 reject | **Verified**：[client.ts L2071-L2175](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2071-L2175)；**Documented**：[nodejs/README.md L412-L419](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L412-L419) |
| `await using` | `client[Symbol.asyncDispose]` = `stop()`；`session[Symbol.asyncDispose]` = `disconnect()` | **Verified**：[client.ts L2039-L2041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2039-L2041)、[session.ts L3372-L3375](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3372-L3375) |
| 会话空闲超时 | `runtime.sessionIdleTimeoutSeconds`（仅自有 runtime） | 见 1.2.6 |
| 磁盘数据 | `stop()`/`disconnect()` 都保留会话数据；删除需 `deleteSession` | **Verified**：[client.ts L1716-L1733](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1716-L1733) 注释 |

### 1.2.12 Runtime 崩溃处理与连接恢复

**What happens**（**Verified**，[client.ts L5347-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5347-L5431)）：

1. 触发源：`connection.onClose`（读端 EOF/socket 关闭）、自有子进程 `exit`、stdin 管道错误（记录为 `CLI server connection failed: …`，[L4946-L4967](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4946-L4967)）。
2. `disconnectAfterDrain()`：先使所有在途会话初始化失效，再用本地屏障消息 `$/sdkDrain` 等待"已解析但未分发"的消息全部分发完（保证如 `session.idle` 这样的终止事件不丢），然后 `markDisconnected()`。子进程退出但 stdout 被后代进程占用时，最多等待 10 s 的 `unref` 定时器兜底。
3. `markDisconnected()`：`state = "disconnected"`、断开 AHP host、所有会话 `_markDisconnected()`（挂起的 `sendAndWait` 以 `Session disconnected while waiting for a response` reject、工具 `AbortSignal` 被触发、处理器清空，[session.ts L1546-L1606](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1546-L1606)）、清空路由与暂存事件、取消挂起的认证/模型拦截请求、dispose 连接、清空 RPC 与模型列表缓存。
4. 握手阶段若子进程退出，`processExitPromise` 以 `CLI server exited with code N\nstderr: …` 失败（[client.ts L4793-L4814](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4793-L4814)）。

**Recovery**：

- **没有自动重连**，也不会自动重试请求。`ping()` 等便捷方法在连接已关闭时抛 `Client not connected`（[client.ts L3955-L3956](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3955-L3956)）；显式 `start()` 会先退役死连接、杀掉可能残留的子进程，再启动新 runtime（[L1582-L1600](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1582-L1600)、[L1633-L1637](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1633-L1637)）；`createSession()` 因 `!this.connection` 也会重启。**Verified**。
- 旧的 `CopilotSession` 对象永久失效（绑定在旧连接上），需要 `client.resumeSession(id, config)` 并**重新提供**工具、权限、Hooks 等处理器（[docs/v2-breaking-changes.md L583](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L583)，**Documented**）。
- 进程内传输：runtime panic 会直接终止宿主进程，上述恢复逻辑没有机会执行（[docs/setup/in-process-runtime.md L5-L6](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L5-L6)，**Documented**）。

**Best Practices**：为长驻服务实现一个"supervisor"：监听会话报错/连接失效 → `client.start()` → 对业务上仍活跃的会话 `resumeSession`（必要时 `continuePendingWork: true`）→ 重放未完成的用户请求（幂等前提下）。见 14-performance-deployment.md。

### 1.2.13 Runtime 托管的 AHP Host（简述）

**What**：`client.startAhpHost(options)`（实验性）让 runtime 在进程内启动一个完整的 AHP 监听器（本地 WebSocket 和/或 GitHub Mission Control 注册），供标准 AHP 客户端连接；SDK 不再启动第二个 runtime，也不中转流量（[client.ts L3599-L3700](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3599-L3700)、[nodejs/README.md L62-L135](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L62-L135)）。**Verified/Documented**。AHP 全称推测为 Agent Host Protocol（依据标准客户端包名 `@microsoft/agent-host-protocol@0.9.0`，[docs/runtime-supervised-host.md L17-L19](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/runtime-supervised-host.md#L17-L19)）——**Inferred**。

**How**：必须显式选择认证模式（`github`/`none`/`custom`）并至少选择 `localServer` 或 `githubEnvironment` 之一，否则抛错；SDK 生成 `hostId` 调用 `host.start`；可选的 `createSession`/`resumeSession` 工厂让 AHP 会话在你的应用中物化（runtime 回调 `host.materializeSession`，[client.ts L5195-L5197](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5195-L5197)）。Host 归属于启动它的连接：连接丢失或 runtime 关闭即停止监听，但不删除会话。**Verified**。

**Limitations**：`host.pid` 对进程内监听器为空、不提供进程隔离（[nodejs/README.md L102-L106](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L102-L106)）；开发态需要源码构建的 provider（`COPILOT_RUNTIME_PROVIDER_LIB`，[L212-L215](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L212-L215)）。**Documented**。生产部署讨论见 14-performance-deployment.md。

---

## 1.3 通信协议

### 1.3.1 帧格式与编解码

**What**：三种传输上跑的都是 **LSP 风格的 `Content-Length` 分帧 JSON-RPC 2.0**：每帧 `Content-Length: <字节数>\r\n\r\n<UTF-8 JSON>`。SDK 直接复用 `vscode-jsonrpc` 的 `StreamMessageReader`/`StreamMessageWriter`，只替换了内容编解码器。**Verified**：FFI 宿主文件头（[ffiRuntimeHost.ts L10-L15](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L10-L15)）；三处建立连接的代码几乎相同——FFI [client.ts L4909-L4936](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4909-L4936)、stdio [L4969-L4988](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4969-L4988)、TCP [L5050-L5069](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5050-L5069)。**Verified (Probe 1.0.95)**：本研究的探针客户端 `rpcclient.mjs` 只实现了这种分帧（按 `\r\n\r\n` 切头、读 `Content-Length` 字节）就能与 runtime 1.0.95 直接对话。

**Internals —— 编解码器**（`createLocalModelJsonCodec`，[localModelJson.ts L12-L230](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L12-L230)）。**Verified**：

- 绝大多数消息用标准 `JSON.stringify`（[L136](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L136)）与 `JSON.parse`（[L157](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L157)）。
- **只对特定方法**惰性加载 `lossless-json`：`localModels.*`（configure/inspect/watch/prepare/setup/deleteModel）、`user.settings.*`/`settings.redactValueForDisplay` 等设置类方法、`session.getMessages` 的原始历史（`getRawEvents()`）、`taskAnalytics.classifyTrajectory`——用于在 JS 安全整数范围之外保留精度（变为 `bigint`）；设置类响应若含不安全整数且调用方未请求精确模式，编解码器会就地合成一个 `-32603` 错误响应而不是静默丢精度（[L17-L42](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L17-L42)、[L177-L207](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L177-L207)）。
  > 注：常见的概括是"SDK 用 lossless-json 做编码器"；源码显示 lossless-json 是**按方法选择性**启用的，对普通会话流量（`session.send`、`session.event` 等）没有影响。
- 编码失败（如参数里有 `BigInt`、循环引用）只让**该请求**失败：`jsonMessageEncoder` 把错误记入 `messageEncodeErrors`，连接级 `onError` 会忽略这类错误而不把连接判死（[client.ts L276-L297](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L276-L297)、[L5423-L5430](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5423-L5430)）。
- 本地屏障：`createMessageConnection` 包装了 vscode-jsonrpc 的消息队列，插入只存在于本地队列、**从不上线**的 `$/sdkDrain`/`$/sdkFence` 标记，用于"关闭前把已解析消息全部分发完"和"会话注册后按序补发暂存事件"；它还用 `AsyncLocalStorage` 记录每个入站请求所属会话，以识别回调中的重入（[client.ts L299-L420](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L299-L420)）。
- 关闭期间写失败（如回复一个刚完成的回调时管道已断开）被 `TeardownResilientStreamMessageWriter` 吞掉，避免未处理的 rejection（[client.ts L891-L931](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L891-L931)）。

### 1.3.2 握手与协议协商

```mermaid
sequenceDiagram
    participant C as CopilotClient.verifyProtocolVersion
    participant R as runtime
    C->>R: connect(token, supportedTaskKinds=[agent, client, shell], clientInfo?, entra?, enableGitHubTelemetryForwarding?)
    alt runtime 支持 connect
        R-->>C: protocolVersion, version, taskKinds ...
    else MethodNotFound 或 "Unhandled method connect"
        C->>R: ping (旧服务器回退, 令牌被丢弃)
        R-->>C: message, timestamp, protocolVersion
    end
    C->>C: 无版本号或不在 4..4 范围 则抛 SDK protocol version mismatch
```

**How**（[client.ts L4096-L4177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4096-L4177)，**Verified**）：

1. 参数：`token`（TCP 连接令牌）、`supportedTaskKinds: ["agent","client","shell"]`、可选 `entra`/`entraTokenProvider`、`enableGitHubTelemetryForwarding`（配置了 `github.onTelemetry` 时），以及由 `clientInfo` 映射来的 `{editorName, editorVersion, extensionName, extensionVersion}`（[L685-L693](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L685-L693)）。`connect` 是 `createInternalServerRpc` 中的内部方法（`@microsoft/copilot-sdk@2.0.3-preview.5 dist/generated/rpc.js:3301`："Performs the SDK server connection handshake and validates the optional connection token"）。
2. 子进程场景下用 `raceAgainstExit` 让握手与"子进程退出"赛跑，进程一挂立刻带着 stderr 报错。
3. 旧服务器回退到 `ping`；此时若配置了 Entra 直接报错。
4. 版本检查：`MIN_PROTOCOL_VERSION = 4`、`getSdkProtocolVersion() = 4`；报错文本：`SDK protocol version mismatch: SDK supports versions 4-4, but server reports version N. Please update your SDK or server to ensure compatibility.`（或 "server does not report a protocol version"）。

**Verified (Probe 1.0.95)**：runtime 1.0.95 对 `connect`（不带令牌）返回 `{ok:true, protocolVersion:3, version:"1.0.95", taskKinds:["agent","shell","client"]}`——因此 v2 SDK 与 CLI 1.0.95 自带的 runtime **不兼容**（会命中上面的 mismatch 分支，**Inferred**）。

### 1.3.3 请求/响应（SDK → runtime）

SDK 发往 runtime 的请求有两类：

1. **生成的 RPC 包装**：`client.rpc.*`（`createServerRpc`，204 个）与 `session.rpc.*`（`createSessionRpc`，347 个，自动注入 `sessionId`，例如 `send: async (params) => connection.sendRequest("session.send", { ...params, sessionId })`，`dist/generated/rpc.js:4609`），以及 SDK 内部使用的 `createInternalServerRpc`（259，含 `connect` 握手）/`createInternalSessionRpc`（97，含 `session.sendAndWait`）。四个工厂合计 907 个方法（按工厂×方法去重；`ping`、`connect`、`registerExtensionLaunchProvider` 这类不带点号的方法名也计入），逐条清单见 [appendix-rpc-methods.md](appendix-rpc-methods.md)。**Verified**（对 `dist/generated/rpc.js` 重新计数一致）。
2. **手写代码直接按方法名调用**（不经生成包装）。**Verified**：

| 方法 | 调用点 | 用途 |
|---|---|---|
| `session.create` / `session.resume` | [client.ts L2684](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684) / [L3214](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3214) | 创建/恢复会话（分组选项映射为线路负载） |
| `session.send` | [session.ts L1041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1041) | 提交用户消息，立即返回 messageId |
| `session.sendAndWait` | [session.ts L1378-L1385](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1378-L1385) | 提交并等待"请求相关"的完成（内部方法，runtime 不支持时回退） |
| `session.abort` / `session.detach` / `session.getMessages` | [session.ts L3398](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3398) / [L3354](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3354) / [L3304](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3304) | 中止当前回合 / 断开 / 读取持久化历史 |
| `session.delete`、`session.list`、`session.getMetadata`、`session.getLastId`、`session.getForeground`/`setForeground` | [client.ts L4253](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4253)、[L4310](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4310)、[L4350](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4350)、[L4203](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4203)、[L4421-L4444](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4421-L4444) | 会话目录管理 |
| `ping`、`status.get`、`auth.getStatus`、`models.list` | [client.ts L678](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L678)、[L3929](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3929)、[L3938](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3938)、[L4054](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4054) | 健康检查、版本、认证状态、模型列表（带缓存） |
| `plugins.builtin.set`、`sessionFs.setProvider`、`llmInference.setProvider` | [client.ts L1673-L1694](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1673-L1694) | 启动期按需注册 |
| `session.eventLog.registerInterest` | [client.ts L2920-L2923](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2920-L2923) | 配置 `mcp.onAuthRequest` 时订阅 `mcp.oauth_required` |
| `sessions.findByPrefix`、`session.autoImprove.executeEvaluator` | [client.ts L3094-L3097](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3094-L3097)、[session.ts L910-L911](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L910-L911) | 恢复会话时把缩写 ID 前缀解析为完整 ID / 实验性 AutoImprove 评估器（需宿主能力令牌与 `AbortSignal`） |

> **口径说明**：上表列的是手写代码**按方法名直接调用**的全部方法，其中一部分同时也有生成包装（如 `session.send`、`session.abort`、`ping`、`models.list`、`sessions.findByPrefix`）。附录 A 的「手写方法」表只收录**不在**生成代码中的方法，共 11 个；逐行核对源码，另有 `session.delete`（[client.ts L4252-L4253](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4252-L4253)）、`session.autoImprove.executeEvaluator` 两个请求和下面的 `extension.initialized` 通知同样只出现在手写代码中，附录当前未收录。**Verified**。

SDK → runtime 的**通知**只有扩展模式下的 `extension.initialized`（[client.ts L3042](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3042)）和 vscode-jsonrpc 在取消时自动发送的标准 `$/cancelRequest`。**Verified**。

### 1.3.4 通知（runtime → SDK）

| 通知 | 处理 | 证据 |
|---|---|---|
| `session.event` `{sessionId, event}` | 会话事件主通道（见 1.2.9） | [client.ts L5087-L5089](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5087-L5089) |
| `session.lifecycle` `{type, sessionId, metadata?}` | `client.onLifecycle()`；类型 `session.created/deleted/updated/foreground/background`；处理器异常被忽略 | [client.ts L5601-L5654](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5601-L5654)、[nodejs/README.md L566-L572](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L566-L572) |
| `host.exited`、`host.authenticationCancelled`、`host.sessionReleased` | AHP host 生命周期 | `dist/generated/rpc.js:7466`；[client.ts L5237-L5251](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5237-L5251) |
| `gitHubTelemetry.event` | `github.onTelemetry`（实验性），异常被忽略 | `dist/generated/rpc.js:7501`；[client.ts L1451-L1462](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1451-L1462) |

### 1.3.5 runtime → SDK 请求（宿主回调）完整清单

这是理解"SDK 为什么不只是 RPC 客户端"的关键：runtime 在执行过程中会**反向请求**宿主做决定或提供能力。全部在 `attachConnectionHandlers()` 中注册（[client.ts L5079-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431)）。**Verified**：

| 方法 | 对应的公开配置 | 注册位置 |
|---|---|---|
| `userInput.request` | `interaction.onUserInputRequest`（启用旧版 `ask_user`） | [client.ts L5095-L5099](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5095-L5099) |
| `shellAuthentication.request` / `.cancel` | `interaction.onShellAuthenticationRequest`（sudo/ssh/git 密码提示） | [L5101-L5115](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5101-L5115) |
| `exitPlanMode.request` | `interaction.onExitPlanModeRequest` | [L5117-L5122](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5117-L5122) |
| `autoModeSwitch.request` | `interaction.onAutoModeSwitchRequest` | [L5124-L5130](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5124-L5130) |
| `systemMessage.transform` | `systemMessage: { mode: "customize", sections: { x: { action: fn } } }` | [L5132-L5139](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5132-L5139) |
| `providerToken.getToken`、`workflow.execute`/`abort`、`tasks.cancel`、`sessionFs.*`（16 个：readFile/readFileBytes/readFileRange/writeFile/writeFileBytes/appendFile/exists/stat/mkdir/readdir/readdirWithTypes/rm/rename/sqliteQuery/sqliteTransaction/sqliteExists）、`canvas.open`/`close`/`action.invoke` | BYOK `bearerTokenProvider`、工作流、`sessionFs`、Canvas（按 `sessionId` 路由到会话的 `clientSessionApis`） | [L5142-L5146](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5142-L5146)；`dist/generated/rpc.js:7347-7464` |
| `host.exited`、`extensionLaunchProvider.resolve`、`network.*`、`llmInference.httpRequestStart`/`httpRequestChunk`、`gitHubTelemetry.event`、`gitHubToken.getToken`、`entraToken.getToken`、`uiThread.run`、`installations.confirm` | 连接级全局处理器 | [L5151](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5151)；`dist/generated/rpc.js:7465-7526` |
| `entraToken.getToken`（带连接关闭取消） | `entra.tokenProvider` | [L5152-L5154](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5152-L5154)、[entra.ts L9-L66](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts#L9-L66) |
| `installations.confirm`（带请求取消令牌） | `installations.confirmationHandler` | [L5155-L5166](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5155-L5166) |
| `network.resolveProxy` / `authenticateNegotiate` / `authenticateBasic`（带取消） | `network.*` | [L5167-L5194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5167-L5194) |
| `host.materializeSession`、`host.validateAuthentication` | `startAhpHost` 的会话工厂 / 自定义认证 | [L5195-L5236](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5195-L5236) |
| `hooks.invoke` | `hooks.handlers`（onPreToolUse 等 12 种） | [L5257-L5262](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5257-L5262) |
| `skillProvider.list` / `skillProvider.read` | `skills.provider`（实验性） | [L5265-L5269](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5265-L5269)、[L5336-L5345](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5336-L5345) |
| `sessionManagement.create` | 会话创建归属（内部） | [L5270-L5282](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5270-L5282) |
| `memoryStore.store` | `state.memory.storeMemory`（实验性） | [L5284-L5302](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5284-L5302) |
| `hostPolicy.preCheck` | `permissions.hostPolicyPreCheck`（实验性） | [L5304-L5335](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5304-L5335) |

**数量与口径**（**Verified**：逐行核对 `client.ts`、`entra.ts` 与 `dist/generated/rpc.js:7347-7526`）：

- 生成的注册函数覆盖 **35** 个方法：`registerClientSessionApiHandlers` 23 个（`providerToken.getToken`、`workflow.*` 2 个、`tasks.cancel`、`sessionFs.*` 16 个、`canvas.*` 3 个），`registerClientGlobalApiHandlers` 12 个（含 `host.exited`、`gitHubTelemetry.event` 两个通知）。
- 手写注册 **23** 个：`client.ts` 中 22 个 `onRequest`/`onNotification`，加上 `entra.ts` 的 `entraToken.getToken`。其中 `installations.confirm`、`network.*`（3 个）、`entraToken.getToken` 与生成注册同名；源码注释说明直接注册是为了让回调拿到传输层的请求取消令牌（[client.ts L5155-L5194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5155-L5194)）。同名时由后注册的手写处理器生效（vscode-jsonrpc 按方法名保存单个处理器，**Inferred**：本地无 vscode-jsonrpc 源码可核对）。
- 去重后 runtime→SDK 方法共 **53** 个：47 个请求 + 6 个通知（`session.event`、`session.lifecycle`、`host.exited`、`host.authenticationCancelled`、`host.sessionReleased`、`gitHubTelemetry.event`）。
- [appendix-rpc-methods.md](appendix-rpc-methods.md) 的「回调」表已按源码重新生成，完整收录这 **53** 个方法（含跨行书写、带泛型参数的手写注册，如 `userInput.request`、`shellAuthentication.request`/`.cancel`、`exitPlanMode.request`、`autoModeSwitch.request`、`systemMessage.transform`、`host.validateAuthentication`、`hooks.invoke`、`skillProvider.list`/`.read`、`sessionManagement.create`、`memoryStore.store`、`hostPolicy.preCheck` 等）。

**注意**：自定义工具调用、权限请求、MCP OAuth、slash 命令、表单 elicitation **不是** runtime→SDK 请求，而是**广播事件**（`external_tool.requested`、`permission.requested`、`mcp.oauth_required`、`command.execute`、`elicitation.requested`），SDK 收到事件后再用普通 RPC（如 `session.tools.handlePendingToolCall`）回写。这种"事件 + 回写"的设计允许多个客户端观察同一会话、由其中之一作答（`no-result` 语义即来源于此）。**Verified**：[session.ts L1760-L1873](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1760-L1873)。

### 1.3.6 流式输出

协议层**没有**"流式响应"的 RPC；所有流式内容都以 `session.event` 通知的形式推送。**Verified**。

- 打开 `events.streaming: true` 后 runtime 推送 ephemeral 的 `assistant.message_delta` / `assistant.reasoning_delta`（字段 `deltaContent`）；无论是否流式，最终都会有完整的 `assistant.message` / `assistant.reasoning`（[nodejs/README.md L1141-L1196](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1141-L1196)，**Documented**；字段定义见 [appendix-session-events.md](appendix-session-events.md)）。
- **Verified (Probe 1.0.95)**：流式模式下还观察到 `assistant.streaming_delta`、`assistant.message_start`，以及工具参数的增量 `assistant.tool_call_delta`（三者都在 v2 事件联合类型中）。
- 工具进度：handler 内调用 `invocation.reportProgress(msg)` → `session.tools.reportProgress` → runtime 发出 `tool.execution_progress`（[session.ts L1975-L1992](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1975-L1992)、[types.ts L859-L868](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L859-L868)）。**Verified**。

### 1.3.7 错误传播

| 错误来源 | 传播方式 | 证据 |
|---|---|---|
| runtime 拒绝一个 RPC | JSON-RPC error → vscode-jsonrpc `ResponseError`（`code`/`message`/`data`）原样 reject 给调用者；v2 起 `session.abort`/`session.delete`/`session.setForeground` 失败也以 JSON-RPC 错误返回，不再是 `success:false` | **Verified**（SDK 不包装 `sendRequest` 的拒绝）；**Documented**：[docs/v2-breaking-changes.md L585-L589](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L585-L589) |
| `sendAndWait` 期间的会话错误 | 新路径：`session.sendAndWait` 的错误 `data` 带 `stack` 与 `completionEventId`，SDK 拷贝 stack 并等待对应完成事件分发后再抛出；旧路径：收到与本消息相关的 `session.error` 事件，构造 `Error(message)` 并附 `data`（含 `completionEventId`） | **Verified**：[session.ts L1389-L1408](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1389-L1408)、[L1254-L1266](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1254-L1266) |
| 未登录 | 发送消息时出现 `session.error`（`errorType:"authentication"`、`errorCode:"no_account"`、消息 `This session is not signed in.`、`remediation:"sign_in"`）；建议用 `errorCode` 判断而不是匹配文本 | **Documented**：[docs/troubleshooting/debugging.md L325](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md#L325) |
| 工具 handler 抛错 | SDK 回写 `handlePendingToolCall({requestId, error: message})`（空消息用错误名兜底，投递失败重试 1 次）；**模型只看到通用文本 `Tool execution failed`**，真实异常只进 runtime 日志——要让模型知道原因，返回 `{ textResultForLlm, resultType: "failure" }` | **Verified**：[session.ts L2025-L2079](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2025-L2079)；**Documented**：[nodejs/README.md L1277-L1279](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1277-L1279) |
| 工具结果不可序列化 | 对 `ToolResultObject` 先 `JSON.stringify` 校验（含 `toolTelemetry`），失败转为错误回写，避免调用永远悬挂 | **Verified**：[session.ts L2005-L2016](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2005-L2016) |
| 权限 handler 抛错 | 打印错误并回答 `{kind:"user-not-available"}` | **Verified**：[session.ts L2133-L2148](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2133-L2148) |
| MCP OAuth handler 抛错 | 回答 `{kind:"cancelled"}` | **Verified**：[session.ts L2183-L2193](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2183-L2193) |
| 事件监听器 / 生命周期监听器抛错 | **静默吞掉**（不会影响其他监听器，也不会被你看到——务必在监听器内部自行 try/catch 并记录） | **Verified**：[session.ts L1736-L1750](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1736-L1750)、[client.ts L5636-L5653](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5636-L5653) |
| runtime→SDK 请求的处理器抛错 | vscode-jsonrpc 把异常转换为 JSON-RPC 错误响应返回给 runtime（例如找不到会话时 `No session found for sessionId: …`） | **Verified**：[client.ts L5142-L5146](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5142-L5146)；"转换为错误响应"属 vscode-jsonrpc 语义，**Inferred** |

### 1.3.8 取消

| 层级 | 机制 | 证据 |
|---|---|---|
| 回合 | `session.abort()` → `session.abort`；会话保持可用。等待中的 `sendAndWait` 以 `The requested run was aborted before completion.` 失败；中止空闲会话也算成功 | **Verified**：[session.ts L3397-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3397-L3401)、[L1168-L1170](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1168-L1170)；**Documented**：[docs/v2-breaking-changes.md L589](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md#L589) |
| 单次工具调用 | `ToolInvocation.signal`：收到同一 `requestId` 的 `external_tool.completed`（调用已被结算，例如被别的客户端回答或被中止）、会话断开、或 handler 结束时被 abort | **Verified**：[session.ts L1792-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1792-L1800)、[L2080-L2085](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2080-L2085)、[types.ts L839-L840](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L839-L840) |
| runtime 取消宿主回调 | runtime 发 `$/cancelRequest` → vscode-jsonrpc `CancellationToken`；`runCancellableCallback` 把它转换成回调收到的 `AbortSignal`，并以 `ResponseError(-32800, "<label> request cancelled")` 应答，之后的结果被丢弃；连接关闭时报 `<label> connection closed`。用于 `network.*`、`hostPolicy.preCheck`；`installations.confirm`、`memoryStore.store`、`skillProvider.*`、`entraToken.getToken` 也拿到取消令牌 | **Verified**：[client.ts L469-L513](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L469-L513)、[L5155-L5194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5155-L5194)、[L5284-L5345](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5284-L5345) |
| SDK 取消自己的请求 | `sendAndWait` 为 `session.sendAndWait` 创建 `CancellationTokenSource`，等待结束（成功/超时/失败）时总会 `cancel()`——这只取消"等待"，按 RPC 文档 "Cancelling or timing out the wait does not abort agent work"；少数生成方法接受 `AbortSignal`（`localModels.watch`、`taskAnalytics.classifyTrajectory`、`feedback.upload.read`），经 `sendCancellableRequest` 桥接 | **Verified**：[session.ts L1338](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1338)、[L1411-L1419](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1411-L1419)、[rpcCancellation.ts L8-L38](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/rpcCancellation.ts#L8-L38)；`dist/generated/rpc.js:678, 1683, 2827, 6878-6886` |

**Best Practice**：用户点"停止"时调用 `session.abort()`；你自己的超时用 `sendAndWait(opts, ms)` 的超时**加上**显式 `abort()`（超时本身不会停止 runtime 的工作）。工具 handler 里把 `invocation.signal` 传给 `fetch`/子进程，以便及时停止。

### 1.3.9 超时一览

| 项 | 值 | 证据 |
|---|---|---|
| `sendAndWait` 默认超时 | 60,000 ms；支持超过 2³¹−1 ms 乃至 `Infinity`（`setLongTimeout` 分段计时） | **Verified**：[session.ts L1129-L1130](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1129-L1130)、[L560-L577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L560-L577) |
| 超时报错文本 | `Timeout after Nms waiting for session.idle`（相关完成路径）/ `Timeout after Nms waiting for response completion`（旧路径） | **Verified**：[session.ts L1369](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1369)、[L1294-L1301](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1294-L1301) |
| `RUNTIME_SHUTDOWN_TIMEOUT_MS` | 10,000 ms：会话 detach 共享截止、`runtime.shutdown`、TCP `end()`→`destroy()`、stdin EOF 后等待退出、`kill()` 后等待、`SIGKILL` 后等待、子进程退出后 drain 兜底 | **Verified**：[client.ts L152](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L152)、[L1766-L1772](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1766-L1772)、[L1848-L1852](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1848-L1852)、[L1910-L1914](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1910-L1914)、[L1943](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1943)、[L1961](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1961)、[L2163](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2163)、[L5418-L5420](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5418-L5420) |
| detach 重试 | 每会话最多 3 次，退避 100/200 ms | **Verified**：[client.ts L1778-L1815](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1778-L1815) |
| 云会话清理、Auto 模式恢复清理 | 各 10,000 ms | **Verified**：[client.ts L153-L154](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L153-L154) |
| spawned-tcp 启动 | 30,000 ms（`Timeout waiting for CLI server to start`，附最后 8 KB stdout/stderr） | **Verified**：[client.ts L4832-L4844](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4832-L4844) |
| TCP 连接 | 10,000 ms（`Timeout connecting to CLI server`） | **Verified**：[client.ts L5043-L5047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5043-L5047) |
| FFI 清理重试间隔 | 100 ms（`connection_close` 未静默时重试） | **Verified**：[ffiRuntimeHost.ts L28](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L28)、[L368-L376](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L368-L376) |
| AHP 会话物化 | 30 s | **Documented**：[nodejs/README.md L193-L194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L193-L194) |
| 网络回调 | runtime 等 `resolveProxy` 最多 10 s（结果缓存 5 s）、`authenticateNegotiate` 最多 30 s、`authenticateBasic` 不超时 | **Documented**：[nodejs/README.md L41-L43](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L41-L43) |
| 工具 / 权限 handler | SDK 侧**没有**超时（`_executeToolAndRespond`、`_executePermissionAndRespond` 中无计时器）；runtime 侧是否有超时 **Unknown**（`ToolResultType` 含 `"timeout"`，[types.ts L676](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L676)） | **Verified**（SDK 部分）/ **Unknown**（runtime 部分） |

### 1.3.10 连接恢复（协议视角）

- 连接一旦关闭，所有在途请求被 vscode-jsonrpc 拒绝，会话对象失效（见 1.2.12）；协议层**没有**会话"重新附着"到同一对象的机制，恢复靠 `session.resume`（`client.resumeSession`）在新连接上建立新的 `CopilotSession`。**Verified**。
- 在新连接上恢复前收到的事件会被暂存并在注册后按序补发；对已经在别处被结算的请求类事件，只通知观察者、不重复触发处理器（`SETTLED_BY` 机制，1.2.9）。**Verified**。
- 恢复时可选 `continuePendingWork: true`：runtime 继续上次挂起的工具调用与权限请求（默认 false，视为中断）；已分派过的外部工具回调不会被重放（[types.ts L3079-L3096](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3079-L3096)，**Verified**；详见 05-session-context.md）。

### 1.3.11 一条完整调用链：User Input → SDK → Runtime → Model → Tool → Runtime → SDK → Application

场景：用户输入 "ADD 2 and 3 please"，模型（离线 mock）决定调用自定义工具 `add`，工具在宿主进程里执行，结果回到模型，模型给出最终回答。这正是 [examples/offline-mock-llm](examples/offline-mock-llm/) 的流程。

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant A as 应用代码
    participant S as CopilotSession (SDK)
    participant C as CopilotClient (SDK)
    participant R as Copilot runtime
    participant M as 模型 (BYOK mock)
    U->>A: 输入 ADD 2 and 3 please
    A->>S: sendAndWait(prompt)
    S->>R: session.sendAndWait (分帧 JSON-RPC)
    R-->>C: session.event user.message / system.message / assistant.turn_start
    R->>M: POST /v1/chat/completions (stream, 17 tools)
    M-->>R: SSE tool_calls add(a=2, b=3)
    R-->>C: assistant.tool_call_delta / assistant.message(toolRequests) / tool.execution_start
    R-->>C: permission.requested (kind custom-tool)
    C->>S: _dispatchEvent -> _handleBroadcastEvent
    S->>S: permissions.onRequest(request) 返回 approve-once
    S->>R: session.permissions.handlePendingPermissionRequest
    R-->>C: permission.completed / external_tool.requested(add)
    C->>S: _executeToolAndRespond -> handler(args, invocation)
    S->>R: session.tools.handlePendingToolCall(requestId, result 5)
    R-->>C: external_tool.completed (SDK abort invocation.signal)
    R-->>C: tool.execution_complete / assistant.turn_end / assistant.turn_start
    R->>M: 第二次模型调用 (含 role=tool 结果)
    M-->>R: SSE 文本 Tool said: 5
    R-->>C: assistant.message_delta ... assistant.message / assistant.turn_end / assistant.idle / session.idle
    R-->>S: session.sendAndWait 响应 (response + completionEventId)
    S->>S: 等待 completionEventId 对应事件已分发
    S-->>A: AssistantMessageEvent
    A-->>U: 显示 Tool said: 5
```

**逐跳源码追踪**：

| # | 跳 | 发生了什么 | 源码 / 证据 |
|---|---|---|---|
| 1 | App → SDK | `sendAndWait` 规范化参数（字符串 → `{prompt}`），解析超时（默认 60 s），尝试相关完成路径 | [session.ts L1115-L1146](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1115-L1146) **Verified** |
| 2 | SDK 组包 | `createSendParams`：trace context、`prompt`、`source`、`attachments`、`mode`、`agentMode`、`requestHeaders`、可选 `responseFormat` | [session.ts L1049-L1073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1049-L1073) **Verified** |
| 3 | SDK → runtime | 发送内部 RPC `session.sendAndWait`（带取消令牌）；runtime 报 MethodNotFound 时记住"不支持"，改走 `session.send` + 事件观察（旧路径） | [session.ts L1331-L1392](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1331-L1392)、[L1036-L1047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1036-L1047)、[L1190-L1329](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1190-L1329) **Verified** |
| 4 | 编码 + 传输 | `JSON.stringify` → `Content-Length` 帧 → 进程内 `connection_write`（或 stdin / socket） | [localModelJson.ts L45-L155](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L45-L155)、[ffiRuntimeHost.ts L162-L173](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L162-L173)、[L275-L283](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L275-L283) **Verified** |
| 5 | runtime 内部 | 接纳消息、构造提示词与工具清单、开启回合，推送 `user.message`→`system.message`→`assistant.turn_start` | **Verified (Probe 1.0.95)** |
| 6 | runtime → 模型 | BYOK OpenAI Chat Completions 流式请求（17 个工具定义） | **Verified (Probe 1.0.95)**（mock 日志 `#2 … stream=true messages=4 tools=17 -> tool_call add`） |
| 7 | 模型 → runtime | SSE 返回 `tool_calls`；runtime 推送 `assistant.tool_call_delta`、`assistant.usage`、`model.call_finished`、带 `toolRequests` 的 `assistant.message`、`tool.execution_start(add)` | **Verified (Probe 1.0.95)** |
| 8 | runtime → SDK（权限） | 权限检查（kind `custom-tool`）→ 广播 `permission.requested` → `handleSessionEventNotification` → `_dispatchEvent` → `_handleBroadcastEvent` → `_executePermissionAndRespond` → `session.permissions.handlePendingPermissionRequest`（`dist/generated/rpc.js:5963`）→ runtime 推送 `permission.completed` | [client.ts L5463-L5487](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5487)、[session.ts L1801-L1821](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1801-L1821)、[L2100-L2132](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2132) **Verified** + **Verified (Probe 1.0.95)** |
| 9 | runtime → SDK（工具） | 广播 `external_tool.requested {requestId, toolName, toolCallId, arguments}` → `_executeToolAndRespond` 构造 `ToolInvocation`（含 `signal`、`reportProgress`）→ 调用 handler → 归一化结果（`null`→`""`、字符串原样、`ToolResultObject` 校验、其它 `JSON.stringify`）→ `session.tools.handlePendingToolCall`（`dist/generated/rpc.js:5728`） | [session.ts L1764-L1791](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1764-L1791)、[L1917-L2024](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1917-L2024) **Verified** |
| 10 | runtime 收尾工具 | `external_tool.completed`（SDK abort 该调用的 signal）→ `tool.execution_complete(success=true)` → `assistant.turn_end` | [session.ts L1792-L1800](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1792-L1800) **Verified** + **Verified (Probe 1.0.95)** |
| 11 | runtime → 模型 → runtime | 第二回合：请求中带 `role: "tool"` 结果，mock 返回 `Tool said: 5`；runtime 推送增量与最终 `assistant.message`、`assistant.turn_end`、`assistant.idle`、`session.idle` | **Verified (Probe 1.0.95)**（mock 日志 `#3 … messages=6 … -> text "Tool said: 5"`） |
| 12 | runtime → SDK → App | `session.sendAndWait` 响应携带最终消息与 `completionEventId`；SDK 等该事件已分发给你的监听器后才 resolve，保证"返回值"与"事件流"顺序一致 | [session.ts L1357-L1387](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1357-L1387)、[L1147-L1171](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1147-L1171) **Verified**（runtime 1.0.116-5 是否实现该方法 **Unknown**，否则走第 3 跳的旧路径，结果等价） |

**观测到的事件顺序（Probe 1.0.95，已过滤为 v2 公共事件类型）**——本研究用 runtime 1.0.95 + CLI 内置 v1 风格 SDK + 本手册的 TypeScript mock 复跑了"ADD"回合（与研究阶段最初的 probe3 结果一致）；`[...]` 为宿主回调在本进程内执行的时间点：

```text
pending_messages.modified ×2
session.mcp_servers_loaded
user.message
session.tools_updated
system.message
assistant.turn_start
session.usage_info
assistant.streaming_delta ×2
assistant.tool_call_delta        (add)
assistant.usage
model.call_finished
assistant.message                (toolRequests)
tool.execution_start             (add)
  [permissions.onRequest 被调用: kind=custom-tool]
permission.requested             (custom-tool)
permission.completed
  [工具 handler add(2, 3) 被调用]
external_tool.requested          (add)
external_tool.completed
tool.execution_complete          (success=true)
session.usage_info
assistant.turn_end
assistant.turn_start
assistant.streaming_delta / assistant.message_start / assistant.message_delta ...
assistant.usage
model.call_finished
assistant.message                ("Tool said: 5")
assistant.turn_end
assistant.idle
session.idle
```

> ⚠️ **1.0.95 内部/旧版事件，v2 公共类型中不存在**：同一轨迹中还夹杂着 `model.turn_started`、`model.call_start`、`model.log`、`model.model_call_started`、`model.model_call_success`、`model.message`、`model.call_final_result`、`model.tool_execution`、`model.turn_ended`、`model.response`、`model.messages_snapshot`；bash 回合另有 `sandbox.decision`、`tool.execution_partial_result`；持久化的 `events.jsonl` 中还有 `session.usage_record`。它们都**不在** v2 的 `SessionEvent` 联合类型中（[appendix-session-events.md](appendix-session-events.md)），请勿订阅；本研究的类型检查也确认 `session.on("model.call_start", …)` 无法通过编译。runtime 1.0.116-5 / 协议 4 下的确切顺序 **Unknown**，但 SDK 侧的分发顺序（广播处理器先于监听器）由源码保证。

**Lessons**：

1. 想在 UI 上显示"正在调用工具 X"，订阅 `tool.execution_start`（内置/MCP/自定义工具都会发），而不是 `external_tool.requested`（只有自定义工具才有）。
2. 想"审计"自定义工具的输入输出，在 handler 里做，而不是在监听器里做——handler 先于监听器执行。
3. `assistant.idle` 只表示主 agent 循环空闲，后台任务/附着的 shell 可能仍在运行；`session.idle` 才表示整个会话空闲（见 [appendix-session-events.md](appendix-session-events.md) 中两者的描述）。

---

## 本章源码索引

| 主题 | 文件与行号（固定 Commit） |
|---|---|
| 包信息、依赖、engines、exports | [nodejs/package.json L1-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L1-L60) |
| 版本固定 | [nodejs/src/cliVersion.ts L1-L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/cliVersion.ts#L1-L3)、[sdkProtocolVersion.ts L5-L19](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/sdkProtocolVersion.ts#L5-L19)、[sdk-protocol-version.json L1-L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/sdk-protocol-version.json#L1-L3) |
| 连接工厂与类型 | [types.ts L269-L441](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L269-L441) |
| 客户端选项 | [types.ts L533-L595](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L533-L595)、[L3784-L3865](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3784-L3865) |
| 构造函数校验 | [client.ts L1209-L1384](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1384) |
| 启动 | [client.ts L1551-L1714](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L1714) |
| 停止 / 强停 | [client.ts L1745-L2175](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L2175) |
| runtime 环境与子进程 | [client.ts L4545-L4846](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4846) |
| 三种连接 | [client.ts L4851-L5077](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4851-L5077) |
| 回调注册 / 崩溃处理 | [client.ts L5079-L5431](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5079-L5431) |
| 事件路由 / 暂存 | [client.ts L220-L260](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L220-L260)、[L5463-L5600](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5463-L5600) |
| 握手 | [client.ts L4096-L4177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4096-L4177) |
| 连接封装 / 编码 | [client.ts L276-L420](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L276-L420)、[L891-L931](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L891-L931)、[localModelJson.ts L12-L230](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/localModelJson.ts#L12-L230) |
| 会话创建 | [client.ts L2436-L2987](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2987) |
| 发送与等待 | [session.ts L1028-L1420](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1420) |
| 事件分发与回调执行 | [session.ts L1658-L2156](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1658-L2156) |
| 断开 / 中止 | [session.ts L1546-L1606](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1546-L1606)、[L3346-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3401) |
| 进程内 FFI | [ffiRuntimeHost.ts L1-L463](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L1-L463)、[client.ts L791-L850](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L791-L850)、[L4870-L4936](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4870-L4936) |
| 平台包解析 | [runtimeArtifacts.ts L148-L299](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L148-L299) |
| 取消桥接 | [client.ts L469-L513](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L469-L513)、[rpcCancellation.ts L8-L38](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/rpcCancellation.ts#L8-L38) |
| AHP host | [client.ts L3599-L3700](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3599-L3700)、[host.ts L131](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/host.ts#L131) |
| 生成的 RPC / 回调注册 | `@microsoft/copilot-sdk@2.0.3-preview.5 dist/generated/rpc.js`：`createServerRpc` :5、`createInternalServerRpc` :1687、`createSessionRpc` :3883、`createInternalSessionRpc` :6562、`registerClientSessionApiHandlers` :7347、`registerClientGlobalApiHandlers` :7465 |
| 文档 | [README.md L51-L68](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L51-L68)、[docs/setup/in-process-runtime.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md)、[docs/setup/backend-services.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md)、[docs/runtime-supervised-host.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/runtime-supervised-host.md)、[.github/workflows/release-changelog.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/.github/workflows/release-changelog.md) |

## 待确认问题

1. **README 的 Development 指引在公开镜像中不可执行**：`cd test/harness && npm ci`、`cd nodejs && npm ci && npm test`（[nodejs/README.md L2676-L2689](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2676-L2689)）依赖的 `test/harness`、`nodejs/test` 都不在镜像中，镜像的 `nodejs/package.json` 也没有 `scripts`（**Verified**）。上游私有仓库是否有完整测试套件 —— **Inferred**（有：`.npmignore` 与 vitest 配置都引用 `test/`），公开不可验证。
2. **附录 A 的覆盖范围（已解决）**：研究过程中发现附录初版漏收跨行书写的调用与注册；附录已按源码重新生成，现收录 907 个生成方法、13 个手写方法、`extension.initialized` 通知与 53 个 runtime→SDK 回调（**Verified**）。
3. **`copilot_runtime_connection_open` 的三组 `(uint8*, size_t)` 参数**：SDK 全部传 `null/0`，语义 **Unknown**。
4. **runtime 1.0.116-5 是否实现内部方法 `session.sendAndWait`**：SDK 对 `MethodNotFound` 会回退，行为等价；实际走哪条路径 **Unknown**（无法离线运行 v2 runtime）。
5. **runtime 1.0.116-5 / 协议 4 的事件集合与顺序**：本章顺序来自 runtime 1.0.95（协议 3），其中混有 v2 联合类型之外的 `model.*`、`sandbox.decision`、`tool.execution_partial_result`、`session.usage_record`；新 runtime 是否仍向 v2 客户端发送未声明的事件类型 —— **Unknown**。
6. **进程内传输下 `client.stop()` 后进程能否自然退出**：保活定时器在清理后被清除（**Verified**），但官方 getting-started 仍以 `process.exit(0)` 结尾（[docs/getting-started.md L179-L180](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L179-L180)）；原生工作线程池是否阻止退出 —— **Unknown**。
7. **"materialize" 与源码不一致**：README 称托管子进程连接会"materialize the bundled copilot-runtime"（[nodejs/README.md L316](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L316)），但在 `COPILOT_CLI_USE_NPM_PACKAGE = false` 的公开构建中，`ensureRuntimeBundle` 直接返回 `node_modules` 内的 `copilot-runtime` 路径（只 `chmod +x`），缓存物化仅用于内部 canary 渠道（[runtimeArtifacts.ts L256-L299](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L256-L299)）。以源码为准，文档措辞待确认。
8. **lossless-json 的适用范围**：源码显示只对特定方法启用（见 1.3.1），常规流量走 `JSON.stringify`/`JSON.parse`。若其它资料概括为"自定义编码器使用 lossless-json"，指的是这条按方法启用的路径，并非全部消息都经 lossless-json 编解码（**Verified**）。
9. **2.0.2 的协议下限**：推断为 4（**Inferred**），未读到 2.0.2 源码。
10. **认证优先级**：只有文档描述（[docs/auth/authenticate.md L588-L598](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L588-L598)），解析发生在闭源 runtime 中（**Documented** only）。
11. **会话空闲回收后的恢复语义**（`--session-idle-timeout`）—— **Unknown**。
12. **runtime 侧是否对自定义工具/权限回调设置超时** —— **Unknown**（SDK 侧无超时）。
13. **`BUILD.bazel`、根 `vitest.config.ts`、其它五种语言目录的内容** —— 未入镜像，**Unknown**。
14. **AHP 全称**（Agent Host Protocol）与 `.lock.yml` 为 gh-aw 编译产物 —— **Inferred**。
