# 18 · 未决问题、证据边界与验证清单

> 本章汇总全书所有 **Unknown / Inferred / 未完成验证** 的事项，并给出建议的验证方法。每条都标注来源章节，方便回溯上下文。
>
> 研究基线：`microsoft/copilot-sdk` @ `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`（SDK 2.0.3-preview.5，Runtime 1.0.116-5，协议 4）。运行时探针：Copilot CLI 1.0.95（协议 3）+ 离线 Mock OpenAI 兼容模型。

---

## 18.0 先读这一节：本研究的证据边界

下面这些是**全局性限制**，决定了哪些结论只能停在 Documented / Inferred：

| # | 限制 | 影响 | 处理方式 |
|---|---|---|---|
| G1 | 公开仓库是私有仓库 `github/copilot-agent-runtime` 的**快照镜像**：没有 `nodejs/test`、`test/harness`、`nodejs/samples`，`nodejs/package.json` 也没有 `scripts`（**Verified**） | 官方测试无法作为证据；README「Development」一节的 `cd test/harness && npm ci`、`npm test` 在镜像中不可执行 | 以源码 + 文档 + 自建探针替代；见 01、11、17 章 |
| G2 | `nodejs/src/generated/rpc.ts`（2.6 MB）无法在研究环境中完整抓取 | 生成类型（`Model`、`SandboxConfig`、`AutopilotOptions`、`PermissionDecisionContext`、`ToolNamespace` 等）的字段细节无法逐字段核对 | 以同版本发布产物 `dist/generated/rpc.js` 核对**方法名与 JSDoc**（附录 A），字段层面参考文档与 CLI 1.0.95 自带的旧版 `.d.ts`，并在正文标注 |
| G3 | 研究环境无法访问 npm registry，无法安装 `@microsoft/copilot-sdk@2.0.3-preview.5` 及其 >150 MB 平台包 | **v2 SDK 代码无法真实运行** | 所有 v2 示例都以固定 Commit 源码为类型基准做 `tsc` 严格类型检查（0 错误），并做了反向测试（v1 选项名、缺少 `mode`、不存在的事件名都会被拒绝） |
| G4 | 本地唯一可运行的 runtime 是 Copilot CLI 1.0.95 自带的 runtime（**协议 3**）；v2 SDK 只接受协议 4 | 运行时行为证据来自旧版本 runtime + CLI 自带的旧版（v1 风格）SDK | 文中统一标注 **Verified (Probe 1.0.95)**，并提醒 1.0.116-5 可能不同 |
| G5 | 没有 GitHub Copilot 账号凭据（也按要求不使用任何真实凭据/付费资源） | GitHub 认证路径下的工具集（GitHub MCP Server、托管 Web Search、图片生成、云会话、托管策略拉取）均无法实测 | 只给出 Documented / Artifact 证据，行为标 Unknown |
| G6 | 研究环境没有可用浏览器二进制、没有外网 | Playwright 示例、云浏览器示例未端到端运行 | 类型检查 + 逻辑单测；第三方接口以官方文档为准并附链接 |

**一句话**：凡是「SDK 怎么调用、传了什么、怎么处理回包」的结论，基本都能做到 **Verified（源码）**；凡是「Runtime 在协议 4 下具体怎么做」的结论，最多做到 **Verified (Probe 1.0.95)** 或 **Documented**。

---

## 18.1 架构、协议与生命周期

| ID | 问题 | 状态 | 已有证据 | 建议验证方法 | 来源 |
|---|---|---|---|---|---|
| A1 | `copilot_runtime_connection_open` 的三组 `(uint8*, size_t)` 参数含义（SDK 全部传 `null/0`） | Unknown | `ffiRuntimeHost.ts` 的 FFI 绑定 | 阅读 runtime 头文件/符号文档（未公开） | 01 |
| A2 | Runtime 1.0.116-5 是否实现内部方法 `session.sendAndWait`（SDK 对 MethodNotFound 有回退） | Unknown | `session.ts` 回退逻辑 | 在协议 4 runtime 上开 `logLevel: "debug"` 观察 | 01 |
| A3 | 协议 4 下事件集合与相对顺序（1.0.95 中 `assistant.usage` 早于 `assistant.message`，与官方速查图相反；且混有 v2 联合类型之外的 `model.*`（`model.call_failure`/`model.call_finished` 除外）、`sandbox.decision`、`tool.execution_partial_result`、`session.usage_record`） | Unknown | Probe 1.0.95 记录 | 用 `examples/streaming` 的事件记录器在 v2 环境中录制 | 01、05 |
| A4 | 进程内（FFI）传输下 `client.stop()` 后进程能否自然退出（官方示例以 `process.exit(0)` 结尾） | Unknown | SDK 清理后会清除保活定时器（Verified） | 运行 hello-world 时去掉显式退出观察 | 01、02 |
| A5 | Runtime 是否对自定义工具/权限回调设置超时（1.0.95 存在 `client_tool_timeout` 错误码，时长未知） | Unknown | Artifact 1.0.95 | 让工具 handler 挂起并测量 | 01、06 |
| A6 | `--session-idle-timeout` 到期后是仅卸载内存会话还是删除/归档磁盘数据；之后能否 `resumeSession` | Unknown | CLI 帮助、SDK 只负责传参 | 设置 `sessionIdleTimeoutSeconds: 30` 后检查 `COPILOT_HOME/session-state` | 01、05 |
| A7 | `session.lifecycle` / `onLifecycle` 在非 TUI+server 模式下的触发范围 | Unknown | 类型注释写 "for TUI+server mode" | 订阅后创建/删除会话观察 | 03、05 |
| A8 | 连接关闭后 `ping()/listModels()` 抛 "Client not connected" 而不自动重启（`createSession()` 会自动重启）是否为有意设计 | Inferred（代码路径） | `getStartedConnection` | — | 17 |
| A9 | README 说托管子进程会 "materialize" 运行时，但公开构建中 `ensureRuntimeBundle` 直接返回 `node_modules` 内路径（缓存物化仅用于内部 canary 渠道） | Verified 差异 | `runtimeArtifacts.ts` | 以源码为准 | 01 |
| A10 | musl 检测回退不一致：`runtimeArtifacts.isMusl()` 与 `client.ts` 中进程内路径的判断在 `process.report` 不可用时结论相反 | Verified 差异，影响 Unknown | 两处源码 | 在禁用 `process.report` 的 Alpine 容器中测试 | 02 |
| A11 | `rpc.ts` 的生成输入（schema 文件）与生成器（`../scripts/codegen`）不在公开快照中 | Unknown | 发布包 `scripts.generate` | — | 04、17 |
| A12 | 2.0.2（latest）的协议下限 | Inferred = 4 | 未读到 2.0.2 源码 | 安装 2.0.2 查看 `MIN_PROTOCOL_VERSION` | 01 |

## 18.2 Session、上下文与流式

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| S1 | `CreateSessionOptions.sessionId` 的 JSDoc 写 "server generates one"，实现是客户端 `randomUUID()`（云会话除外） | Verified 差异（以实现为准） | 05、12、14 |
| S2 | 恢复会话时省略 `mcp.servers`、`events.streaming`、`workingDirectory`、`systemMessage` 的效果；warm 与 cold resume 是否不同 | Unknown | 05 |
| S3 | `resumeSession` 未传 `permissions.onRequest` 时仍发送 `permissions.request: true`（`createSession` 不会）的运行时影响 | Unknown（建议：resume 时总是显式提供 `onRequest`） | 03、04 |
| S4 | 跨机器复制 `session-state/<id>/` 的可移植性（绝对路径、权限授予、MCP OAuth token、`events.jsonl` 跨 runtime 版本兼容窗口） | Unknown | 05 |
| S5 | 多进程/多 runtime 同时恢复同一会话时锁是否强制（`alreadyInUse`、`sessions.checkInUse`/`releaseLock`） | Unknown（文档称未定义、无内建锁） | 05、14 |
| S6 | `systemMessage.transform` 回调的调用频率（每轮还是仅在提示重建时） | Unknown | 05 |
| S7 | `disconnect()`（`session.detach`）是否中止正在运行的轮次 | Inferred：不中止（官方示例先 `abort` 再 `disconnect`） | 05 |
| S8 | `events.streaming: false` 时是否仍发 `assistant.streaming_delta` | Unknown | 05 |
| S9 | `session.start` 的发出时机（1.0.95 在首次发送时才发出）；协议 4 是否在 `session.create` 期间发出 | Unknown（建议一律用 `events.onEvent` 订阅） | 01、05 |
| S10 | `session.truncation` 何时代替/补充压缩；Session Memory rollover 适用的模型清单 | Unknown | 05 |
| S11 | 自定义 `sessionId` 的合法字符与长度校验 | Unknown | 05 |
| S12 | 进程内传输下慢事件监听器是否阻塞 runtime 线程 | Unknown | 05、14 |
| S13 | `async` 事件监听器 rejection 是否成为未处理拒绝（SDK 只吞同步异常） | Inferred：会成为 `unhandledRejection` | 05、17 |
| S14 | `listModels()` 缓存只在连接断开时清空；切换身份/BYOK 后是否需重建客户端 | Inferred | 04 |
| S15 | Streaming 增量粒度在不同 BYOK `wireApi`（completions / responses）下是否一致 | Unknown | 03 |

## 18.3 Tool System 与内置工具

| ID | 问题 | 状态 | 已有证据 | 来源 |
|---|---|---|---|---|
| T1 | v2 runtime 是否按 JSON Schema 校验自定义工具参数 | Unknown；**1.0.95 不校验**（Probe：声明 `count: number` 却收到字符串，handler 照常执行） | Probe 1.0.95 | 06、10 |
| T2 | `onPreToolUse` 返回 `allow` 会跳过 `permissions.onRequest`；返回 `undefined` 走正常流程——在 v2 runtime 上是否成立，与托管 `ask` 规则的优先级 | Verified (Probe 1.0.95)，v2 Unknown | Probe | 06、13 |
| T3 | MCP 工具 `readOnlyHint: true` 免权限提示在 v2 上是否成立，`permissions.mode: "manual"` 下是否也如此 | Verified (Probe 1.0.95)，v2 Unknown | Probe | 06、10 |
| T4 | 未提供 `permissions.onRequest` 时，请求是 pending（`types.ts` 注释）还是默认拒绝（`compatibility.md`） | 文档冲突，Unknown | 两份文档 | 06 |
| T5 | `session.abort()` 时在途自定义工具是否一定收到 `external_tool.completed`（从而 `invocation.signal` 被 abort） | Unknown | SDK 代码路径 | 06 |
| T6 | 用 `overridesBuiltInTool` 覆盖 `bash` 等内置工具后，权限请求的 kind 是 `custom-tool` 还是原 kind；是否有额外限制 | Unknown | — | 06、13 |
| T7 | `resultType: "rejected"` / `"denied"` 由自定义工具返回时，runtime 与模型如何对待 | Unknown | — | 10 |
| T8 | `ToolNamespace`、`CurrentToolMetadata`（除 `name` 外字段）、`tool_search_tool` 入参形状 | Unknown（rpc.ts 缺失） | — | 06 |
| T9 | `ToolResultObject.sessionLog` 的语义 | Unknown | — | 06 |
| T10 | 以下工具在 SDK 会话中的启用条件：`write_bash`、`view_image`、`view_file_chunked`、`update_todo`、`report_intent`、`context_board`、`send_inbox`、`run_dynamic_workflow`、`create_pull_request`、`reply_to_comment`、`store_memory`/`vote_memory` | Unknown（名称为 Verified (Artifact 1.0.95)） | runtime 制品字符串 | 06 |
| T11 | SDK 绑定的 runtime 1.0.116-5 的内置工具/内置子代理清单是否与 1.0.95 一致 | Unknown | `tools.list` 实测仅覆盖 1.0.95 | 03、06 |
| T12 | `setTools()` 替换后的工具是否自动受原 `tools.availableTools` 过滤约束 | Unknown | — | 03 |
| T13 | 内置 GitHub MCP 工具在模型侧的确切前缀（`github-…` 还是 `github-mcp-server-…`） | Unknown（Artifact 中两种字符串均出现） | — | 06 |

**建议验证脚本**：在协议 4 环境中运行
`await client.rpc.tools.list({ model: "<id>" })` 与 `await session.rpc.tools.getCurrentMetadata()`，分别在 GitHub 认证 / BYOK、`coding-agent` / `empty` 模式下各记录一次，即可回填 T10、T11、T13 与 06 章的可用性矩阵。

## 18.4 Web Search

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| W1 | SDK 会话（协议 4、CAPI 模型）是否默认启用托管（原生）Web Search；启用条件（模型、计划、策略、`NATIVE_WEB_SEARCH` 特性开关） | Unknown | 07 |
| W2 | 线上字段 `tools.webSearch`（`docs/v2-breaking-changes.md` L335）能否通过 `session.rpc.options.update` / `sessions.open` 设置，取值形状 | Unknown（Node 高层 `SessionToolOptions` 未暴露，Verified） | 07 |
| W3 | `experiments.flags: { NATIVE_WEB_SEARCH: false }` 能否在会话级关闭托管搜索 | Unknown | 07 |
| W4 | 托管搜索激活时 GitHub MCP `web_search` 是否被隐藏 | Unknown（Artifact 中有相关刷新逻辑字符串） | 07 |
| W5 | GitHub MCP `web_search` 的参数、后端、配额与数据处理条款 | Unknown | 07 |
| W6 | 「BYOK 模型 + GitHub 已认证」混合会话中 GitHub MCP 工具与托管搜索是否可用；`capi.enabled: false` 时是否可用 | Unknown | 07、12 |
| W7 | 1.0.116-5 是否保留自定义工具结果中的实验字段 `citableSources`（1.0.95 丢弃） | Unknown | 07 |
| W8 | `web_fetch` 对 DNS rebinding 是否有防护（1.0.95 已验证阻止 loopback / 私网 / link-local / `file://`） | Unknown | 07 |
| W9 | `client.rpc.fetch.send` 的请求头字段名与凭据上下文用法 | Unknown（rpc.ts 缺失） | 07 |
| W10 | BYOK 会话中强行开启 webSearch/imageGeneration 线上字段后仍无对应工具（1.0.95 Probe），新版本是否相同 | Verified (Probe 1.0.95)，v2 Unknown | 07 |

## 18.5 Browser Use 与 Computer Use

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| B1 | 内置可选插件 `browser-use`（文档记载，1.0.95 中完全不存在）在 1.0.116-5 中贡献哪些工具、基于什么实现（Playwright MCP？）、模型侧工具名 | Unknown（存在性为 Documented） | 08 |
| B2 | `computer-use` 支持的平台与 OS 权限、`COPILOT_COMPUTER_USE_LINUX` 的含义、是否需要 GitHub 认证/特定计划 | Unknown（14 个工具名为 Verified (Artifact 1.0.95)） | 08 |
| B3 | `empty` 模式下内置 opt-in 插件能否通过 `client.rpc.plugins.enable` 启用 | Unknown | 08 |
| B4 | `plugins.enable` 的作用范围：写入用户设置（`runtime.baseDirectory` 下）还是仅当前进程；多租户如何隔离 | Unknown | 08 |
| B5 | `onPreToolUse` 返回 `"ask"` 是否稳定映射为 `kind: "hook"` 的权限请求 | Unknown | 08 |
| B6 | 非截图类 MCP 图片结果是否与 `playwright-browser_take_screenshot` 走同一视觉门控与降采样 | Unknown | 08、09 |
| B7 | 子代理调用自定义工具时 `invocation.sessionId` 是否为父会话 ID | Inferred | 08 |
| B8 | Playwright 本地/云浏览器示例的端到端行为（研究环境无浏览器、无外网） | 未执行 | 08、10 |

## 18.6 多模态与图片生成

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| M1 | 内置 `image_generation` 使用的权限 kind，如何精确放行 | Unknown | 09 |
| M2 | 1.0.116-5 的 `image_generation` 参数（尺寸、质量、`input_images`、32 MiB 上限）是否与 1.0.95 一致；背后的图像模型 | Unknown（1.0.95 参数为 Artifact） | 09 |
| M3 | 内置图片生成的计费口径；`tool.execution_complete.toolUsage` 是否携带用量 | Unknown | 09 |
| M4 | `empty` 模式开启 `tools.imageGeneration` 是否还需要 `builtin:image_generation` 过滤项 | Unknown | 09 |
| M5 | `tools.maxInlineBinaryBytes`（线上字段）的默认值 | Unknown | 09 |
| M6 | 自定义 `sessionFs` 时，`file` 附件与 `view` 读图是否经 `sessionFs.readFileBytes`、是否受 50,330,880 字节上限约束 | Unknown | 09 |
| M7 | Copilot 托管模型在视觉能力未知时，工具结果图片是否同样被丢弃（BYOK Probe：需声明 `supports.vision`） | Unknown | 09 |
| M8 | 非图片 `file` 附件与 `directory` 附件在 runtime 中如何呈现给模型 | Unknown | 09 |
| M9 | GitHub 会话中图片生成初始化失败（无权限/策略禁用）是否产生 SDK 可见事件（1.0.95 BYOK 只在 runtime 日志中出现 "missing Copilot image-service credentials"） | Unknown | 09 |

## 18.7 MCP 与自定义工具

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| P1 | MCP Server 的启动时机：**1.0.95 实测为惰性启动**（`createSession` 后不启动，首次 `send` 才启动），而 `disabledServers` 的文档措辞暗示"创建/冷恢复时启动"——v2 runtime 的实际时机 | Verified (Probe 1.0.95) 与 Documented 存在张力 | 10 |
| P2 | `tools/call` 的 `_meta` 是否包含 `com.github.copilot/toolCallId`、`turnId`（文档说会；1.0.95 实测只有 hook 提供的 meta 与 runtime 追加的 `progressToken`） | Unknown（v2） | 10 |
| P3 | MCP `timeout` 的默认值；工具调用超时与初始化超时分别多少 | Unknown | 10 |
| P4 | `envValueMode: "indirect"` 的语义；SDK 固定发送 `"direct"` 意味着什么 | Unknown | 10 |
| P5 | 文档列出的 `oauthClientId`/`oauthScopes`/`oauthPublicClient`/`oauthGrantType` 在 1.0.116-5 上是否被接受（Node 类型未包含，需强制类型转换） | Unknown | 10 |
| P6 | Agent 专属 MCP Server 的启动时机、在 `CustomAgentConfig.tools` 中的引用写法、对主代理是否可见 | Unknown | 10 |
| P7 | MCP 工具名在含非法字符/server 名含 `-` 时的规范化规则；与内置/自定义工具重名的处理 | Unknown | 10 |
| P8 | 工作区 `.mcp.json` / `.github/mcp.json` 的发现是否由 `enableConfigDiscovery` 控制 | Unknown | 10 |
| P9 | `session.mcp.list()` 中 `mcp3pEnabled` 的语义与控制方式 | Unknown | 10 |
| P10 | stdio MCP Server 是按会话启动还是跨会话共享（影响进程数与内存） | Unknown | 14 |
| P11 | stdio MCP Server 的 `env` 是否与父进程环境合并 | Unknown | 07 |

## 18.8 认证、BYOK 与模型

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| U1 | 认证优先级（显式 token → 环境变量 → 已登录用户…）只有文档描述，解析在闭源 runtime 中 | Documented only | 01、12 |
| U2 | 会话级 `github.tokenProvider` 能否与 `github.fetchManagedSettings: true` 组合 | Unknown | 12 |
| U3 | Entra 身份服务于哪些后端能力；`EntraTokenProviderArgs/Result` 完整字段 | Unknown | 12 |
| U4 | BYOK 调用在 `session.usage.getMetrics()` 中如何计价，是否消耗 `execution.limits.maxAiCredits` | Unknown | 12 |
| U5 | BYOK 路径下 `inference.enableCitations` 的支持范围 | Unknown | 12 |
| U6 | runtime 是否会按模型自动省略不受支持的采样参数（Probe 中 BYOK 请求总是带 `temperature`/`top_p` 等） | Inferred | 12 |
| U7 | GitHub App 安装令牌（1 小时有效）无法满足 `tokenProvider`"剩余 > 1 小时"的要求 | Inferred | 12 |
| U8 | 文档冲突：根 README FAQ 称 BYOK 不支持托管身份，而 `docs/auth/byok.md`、`docs/setup/azure-managed-identity.md` 与 `bearerTokenProvider` 类型都支持 | Verified 冲突（以类型与专题文档为准） | 12 |
| U9 | 文档张力：`docs/setup/github-oauth.md`、`docs/setup/scaling.md` 的多用户示例用 `mode: "coding-agent"`，与 `multi-tenancy.md`"共享服务器不要用 coding-agent"矛盾 | Verified 冲突（以 multi-tenancy.md 为准） | 12 |
| U10 | `model: "auto"` 与 Fusion 档位的可用性取决于账号权益与 runtime 支持 | Unknown | 02、12 |
| U11 | CLI 层面的 `COPILOT_PROVIDER_*`、`COPILOT_OFFLINE` 环境变量对 SDK 会话是否生效 | Unknown（仅见于 CLI 1.0.95 帮助） | 02 |
| U12 | `google` provider 类型在文档中出现（`byok.md` L255），但不在 CLI 1.0.95 的类型中 | Documented，v2 运行时支持度 Unknown | 12 |
| U13 | `MessageOptions.requestHeaders` 对 CAPI / BYOK 请求的实际效果（是否被过滤） | Unknown | 12、15 |
| U14 | `getAuthStatus()` 在 1.0.116-5 上的字段/取值（Probe 只看到未登录形态） | Unknown | 02 |

## 18.9 安全、沙箱与权限

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| X1 | 2.0.3-preview.5 中 `SandboxConfig` 的确切字段（rpc.ts 缺失，正文用 CLI 1.0.95 自带 SDK 的声明） | Unknown | 13 |
| X2 | `HostPolicyPreCheckRequest/Result` 字段；`session.rpc.permissions.configure` 的参数形状，能否等价 CLI 的 `--allow-all-paths`/`--allow-url` | Unknown | 13 |
| X3 | SDK 是否有与 CLI `--secret-env-vars` 等价的会话级选项；runtime 是否从工具子进程环境中剔除 `COPILOT_SDK_AUTH_TOKEN` | Unknown（类型中未找到） | 13 |
| X4 | 在容器内运行 runtime 命令沙箱（MXC/bwrap 等）所需的最小权限集合 | Unknown | 13 |
| X5 | 共享 runtime 上，持有连接令牌的其他客户端能否对**别人创建**的会话调用 `session.provider.getEndpoint` 读取 BYOK 凭据 | Inferred 风险（会话所有权与连接的关系未文档化） | 13 |
| X6 | 研究简报中提到的 `sandbox.decision` 事件在固定 Commit 的 v2 事件索引中不存在（仅 1.0.95 发出） | Verified（v2 不存在） | 13 |

## 18.10 性能与部署

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| D1 | 单 runtime 的会话容量、每会话内存、每轮 CPU、原生线程数 | Unknown（官方无数据；**本书不编造数值**，请用 `examples/benchmark` 实测） | 14 |
| D2 | `stop()` 在 spawned stdio 下的最坏耗时约 40 秒（四段 10 秒预算），Kubernetes 宽限期应据此设置 | Inferred | 14 |
| D3 | `sessionFs` 每轮触发的 I/O 次数与延迟影响 | Unknown | 14 |
| D4 | 进程内宿主下原生回调线程编组对高并发事件吞吐的影响 | Unknown | 14 |
| D5 | `examples/benchmark` 未端到端运行（缺少协议 4 runtime） | 未执行 | 14 |

## 18.11 可观测性

| ID | 问题 | 状态 | 来源 |
|---|---|---|---|
| O1 | 进程内（FFI）runtime 的日志去向（是否写 `$COPILOT_HOME/logs/process-*.log`） | Unknown | 15 |
| O2 | 1.0.116-5 导出的 span/metric 清单与 CLI 1.0.95 帮助是否一致；`OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT=SPAN_ONLY` 的确切语义 | Unknown | 15 |
| O3 | 未传 `observability.telemetry` 时，继承环境中的 `OTEL_EXPORTER_OTLP_ENDPOINT` 是否会隐式开启导出 | Inferred，待实测 | 15 |
| O4 | `session.rpc.debug.collectLogs` 与 `session.log` 的参数结构与产物 | Unknown | 15 |
| O5 | `github.onTelemetry` 转发负载、`getStatus().hostDiagnostics` 内容 | Unknown | 15 |
| O6 | `assistant.usage.cost` 与 `copilotUsage.totalNanoAiu`、AI Credits 的正式换算 | Unknown（以 GitHub 计费文档为准） | 15 |
| O7 | `forceStop()` 是否丢失尚未导出的 OTel 数据 | Inferred | 15 |

## 18.12 样例、文档与源码中的不一致（已在正文标注）

| ID | 发现 | 状态 | 来源 |
|---|---|---|---|
| C1 | `nodejs/docs/examples.md` 等扩展文档使用 v1 风格的扁平选项，靠源码自称"私有、不是替代公开选项 API"的兼容层生效 | Verified | 11 |
| C2 | SDK 运行时会把 v1 选项名静默转换为 v2（90 个会话映射 + 14 个客户端映射），但 TypeScript 类型拒绝 v1 名称 | Verified | 04 |
| C3 | 缺少 `onExitPlanModeRequest` 时 exit-plan-mode 请求被自动批准 | Verified | 04 |
| C4 | `createSession` 的 JSDoc 被放在 `resolveToolFilterOptions` 前，发布的 `.d.ts` 是否因此缺失文档 | Unknown | 04 |
| C5 | `session.settings.evaluatePredicate` 注释称 "callable in-process only"，而样例经 stdio 调用 | Unknown | 11 |
| C6 | 原始 wire 方法 `session.destroy`（仅内部样例使用）的语义与支持状态 | Unknown | 11 |
| C7 | 普通 SDK 客户端是否算 "trusted SDK host"；`agentRegistry.*` 等方法对外部 npm 用户是否可用 | Unknown | 11 |
| C8 | 发布 `.d.ts` 是否通过 `stripInternal` 移除了 `internalRpc` | Unknown | 11、17 |
| C9 | `COPILOT_SDK_FILE_LOG_PATH`（仅出现在 `file-logging.mjs` 注释中）是否被发布版 runtime 识别 | Unknown | 11 |
| C10 | startup-policy README 引用的 "SDK contributor guide / Testing an unreleased runtime API" 不在公开仓库中 | Unknown | 11 |
| C11 | `generated/lifecycle-diagnostics.ts` 未被任何 `src` 文件导入，`lifecycleDiagnostics` 为 `@internal`，公开计划未知 | Unknown | 17 |
| C12 | CHANGELOG 在公开镜像中已冻结，版本变更需看 npm 发布与 commit 消息 | Verified | 01 |
| C13 | `docs/troubleshooting/compatibility.md` 与 `types.ts` 对"无权限处理器时的默认行为"描述不一致（见 T4） | Verified 冲突 | 06 |

## 18.12a Agent 原型（16 章）实现中暴露的问题

| ID | 问题 | 状态 |
|---|---|---|
| R1 | 权限结果的精确形状（`approve-for-session` 的 `approval`/`domain` 字段；URL 批准按 host 还是 origin 匹配） | Unknown（rpc.ts 缺失） |
| R2 | `Model`、`CurrentToolMetadata`、`UsageGetMetricsResult`、`model.getCurrent()` 返回值的字段 | Unknown |
| R3 | 已在会话内批准过的调用，`onPreToolUse` 是否仍会触发 | Unknown |
| R4 | `listSessions()` 返回的 `clientName`/`lastClientName` 是否与 `createSession` 传入的 `clientName` 一致；是否包含 Copilot CLI 创建的会话 | Unknown |
| R5 | 首轮被中止的会话是否已持久化、能否恢复 | Unknown（原型按"已持久化"处理） |
| R6 | `session.rpc.permissions.resetSessionApprovals` 接受的参数 | Unknown |
| R7 | `filesystem.trustWorkingDirectory` 对 read/write 权限请求的具体影响 | Unknown |
| R8 | 协议 4 下 `permission.requested` 与 `external_tool.requested` 的相对顺序 | Unknown（1.0.95：权限在前） |
| R9 | `onErrorOccurred` 返回 `errorHandling: "retry"` 时的实际重试语义 | Unknown |
| R10 | `apply_patch` 的参数形状（原型从中提取文件路径的做法为启发式） | Unknown |
| R11 | 进程内 Runtime 在 `stop()` 后是否仍持有原生句柄 | Unknown（同 A4） |
| R12 | BYOK 会话中是否可能出现托管搜索进度事件 | Unknown（同 W6） |

## 18.13 拿到凭据/联网后的优先验证顺序（建议）

1. **安装并运行 hello-world 与 offline-mock-llm（v2）**：确认 `status.get` 版本、`session.start` 时机、事件顺序（A3、S9）。
2. **列出工具集**：先用 [`examples/runtime-probe/tools-list.mjs`](examples/runtime-probe/) 对新 Runtime 跑一遍；再分别在 GitHub 认证与 BYOK、`coding-agent` 与 `empty` 下调用 `client.rpc.tools.list` 与 `session.rpc.tools.getCurrentMetadata`（T10、T11、T13、W1、W6）。
3. **插件**：`client.rpc.plugins.list()` → `plugins.enable({ names: ["browser-use"] })` → 新建会话看工具变化（B1–B4）。
4. **图片生成**：GitHub 认证会话开启 `tools.imageGeneration.enabled`，观察权限 kind、事件与计费字段（M1–M4、M9）。
5. **权限默认行为**：不传 `onRequest`，观察请求是挂起还是被拒（T4、S3）。
6. **MCP 生命周期**：用 `examples/mcp` 的 echo server 记录进程启动时刻（P1、P10）。
7. **容量基准**：运行 `examples/benchmark`（D1、D3）。

---

## 本章源码索引

本章不引入新的源码结论；每条问题的源码证据见对应章节的「本章源码索引」。全局限制 G1–G6 的证据：

| 证据 | 位置 |
|---|---|
| 镜像目录结构（无 test/samples） | 01 §1.1（GitHub Trees API 返回的固定 Commit 目录树） |
| `rpc.ts` 体积与替代来源 | [附录 A](appendix-rpc-methods.md) 头部说明 |
| 协议版本 4（SDK）vs 3（Runtime 1.0.95） | [client.ts L151](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L151)；Probe `connect` 返回值（01 §1.3） |
| 类型检查方法 | README「如何验证」一节 |
