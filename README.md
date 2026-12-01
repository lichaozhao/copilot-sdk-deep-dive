# Microsoft Copilot SDK（Node.js / TypeScript）深度源码研究与完整开发指南

> 从零基础使用，到理解底层实现，再到设计和开发生产级 Agent 的完整技术学习手册。
> 全书以**固定 Commit 的实际源码**为第一依据，所有重要结论都带证据标注与可点击的源码行号链接。

---

## 0. 研究基线（请先确认版本）

| 项目 | 值 |
|---|---|
| 仓库 | <https://github.com/microsoft/copilot-sdk>（原 `github/copilot-sdk` 已重定向到这里） |
| **固定 Commit** | [`bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`](https://github.com/microsoft/copilot-sdk/commit/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1)（main，2026-11-25 07:54 UTC） |
| 对应 npm 包 | `@microsoft/copilot-sdk@2.0.3-preview.5`（`prerelease` 标签）；写作时 `latest` 标签为 `2.0.2` |
| 绑定的 Runtime | `copilotCliVersion` = `1.0.116-5`；SDK ↔ Runtime 协议版本 **4** |
| Node.js | `^20.19.0 \|\| >=22.12.0`（来自 `package.json` 的 `engines`） |
| 运行时探针 | 本地 Copilot CLI 1.0.95 自带的 Runtime（协议 3）+ 自写的离线 Mock OpenAI 兼容模型 |
| 研究日期 | 2026-11-25 ~ 2026-11-26（CST） |

> ⚠️ 这是一个**快照镜像**仓库（源头是私有仓库 `github/copilot-agent-runtime`），镜像中**没有** `nodejs/test`、`test/harness`、`nodejs/samples`，`nodejs/package.json` 也没有 `scripts`。本书因此无法引用官方测试；替代证据见 §6。

---

## 1. 证据标注约定

| 标注 | 含义 |
|---|---|
| **Verified** | 直接阅读固定 Commit 的源码确认（附 `文件#L行号` 链接） |
| **Verified (Probe 1.0.95)** | 在本地实际运行 Runtime 1.0.95（协议 3）观察到；**新版 Runtime 可能不同** |
| **Verified (Artifact 1.0.95)** | 在 Runtime 1.0.95 二进制中找到的字符串/内置目录，只证明"存在这个名字/消息"，不证明语义 |
| **Documented** | 官方文档/README 明确描述，但未在源码中验证（行为发生在闭源 Runtime 内） |
| **Inferred** | 根据架构或代码推断 |
| **Unknown** | 资料不足，无法确认（全部汇总在 [18-open-questions.md](18-open-questions.md)） |
| **Unsupported** | 有明确证据表明不支持（例如 `ImageGenerationConfig` 注释写明 "BYOK image generation is not supported"） |

**原则**：没有找到 ≠ 不支持。凡是"找不到"的能力，正文都沿着 Runtime → CLI → 配置 → Feature Flag → 认证 → MCP → Custom Tool → 外部服务 → 版本限制 这条链逐一排查后才下结论。

---

## 2. 一页纸结论：最重要的技术发现

1. **SDK 是一个"薄"的 JSON-RPC 客户端，不包含 Agent Runtime。** Agent Loop、模型调用、内置工具、MCP 宿主、权限引擎、上下文压缩、会话持久化全部在闭源的原生 Runtime（`copilot-runtime` 包装器 + `runtime.node`，按平台拆成 8 个 npm 可选依赖包，每个 >150 MB）中。SDK 负责启动/连接 Runtime、序列化配置、路由事件、执行你注册的回调（工具、权限、Hooks、用户输入……）。→ [01](01-architecture.md)
2. **v2 默认"进程内"托管 Runtime**：`RuntimeConnection.forInProcess()` 用 koffi FFI 加载 `runtime.node`，在你的进程里跑同一套分帧 JSON-RPC；**没有崩溃隔离、没有沙箱**。需要隔离时改用 `forSpawnedStdio()` / `forSpawnedTcp()`，或用 `forTcp(host, port)` 连接独立的 `copilot-runtime --server`。→ [01 §1.2](01-architecture.md)
3. **`mode` 是必填项**：`"coding-agent"` 得到与 Copilot CLI 等价的默认行为；`"empty"` 关闭一切环境能力（记忆、跨会话存储、仓库 hooks、技能、宿主 Git……），并强制每个会话显式声明 `tools.availableTools`——这是多租户服务的基础。→ [03](03-core-concepts.md)、[14](14-performance-deployment.md)
4. **协议**：`Content-Length` 分帧的 JSON-RPC 2.0（vscode-jsonrpc），`connect` 握手协商版本，SDK 只接受协议 **4**；公开的生成 RPC 有 **907** 个方法（`client.rpc.*` 204 个、`session.rpc.*` 347 个，其余为内部），几乎全部标注 `@experimental`；会话事件 **159** 种。→ [附录 A](appendix-rpc-methods.md)、[附录 B](appendix-session-events.md)
5. **工具调用是"广播事件 + 回写 RPC"**：Runtime 广播 `external_tool.requested` → SDK 执行你的 handler → `session.tools.handlePendingToolCall` 回写；权限请求同理（`permission.requested`）。handler 抛出的异常**不会**传给模型（模型只看到 "Tool execution failed"），需要返回 `{ textResultForLlm, resultType: "failure" }`。Runtime 1.0.95 **不校验**自定义工具参数，handler 必须自己校验。→ [06 §4.1](06-tool-system.md)
6. **内置工具属于 Runtime，不属于 SDK**：Runtime 1.0.95 的 `tools.list`（无需认证）返回 15 个核心工具：`bash/read_bash/stop_bash/list_bash`、`view/create/edit`、`glob/grep`、`web_fetch`、`skill`、`task/read_agent/list_agents/write_agent`（`gpt-5-codex` 改用 `rg` 与 `apply_patch`）；会话中还会按条件出现 `sql`、`ask_user`、`task_complete`、`exit_plan_mode`、记忆/画布/调度等工具。**同一个工具在 CLI 里能用、在 SDK 里不一定有**——取决于 `mode`、是否注册了对应回调、认证方式、Feature Flag、托管策略、`availableTools` 过滤与模型。→ [06 §4.2–4.4](06-tool-system.md)
7. **Web Search 有三条官方路径，外加两条自建路径**：Provider 托管的原生搜索（事件 `assistant.server_tool_progress`，特性开关 `NATIVE_WEB_SEARCH`）、内置 GitHub MCP Server 的 `web_search`（需要 GitHub 身份）、内置 `web_fetch`（只抓取不搜索，阻止 loopback/私网）；纯 BYOK 场景用**自定义搜索工具**或**第三方搜索 MCP**。Node 高层 API 没有暴露 `tools.webSearch`。→ [07](07-web-search.md)
8. **Browser Use / Computer Use**：官方文档记载为 Runtime 内置的**可选插件** `browser-use`、`computer-use`，需 `client.rpc.plugins.enable(...)` 或设置启用，并受托管策略约束（Runtime 1.0.95 中 `browser-use` 尚不存在，`computer-use` 带 14 个桌面工具）。可控、可移植的方案是 **Playwright 自定义工具 / Playwright MCP / 远程 CDP 云浏览器**。→ [08](08-browser-computer-use.md)
9. **图片**：输入支持 `file`/`blob` 附件（PNG/JPEG/WebP/GIF）；工具结果可返回图片（`binaryResultsForLlm`），但**只有模型声明了 vision 能力时才会转发给模型**（Probe 实测，BYOK 需 `inference.capabilities.supports.vision`）。图片**生成**是实验性的 `tools.imageGeneration`，走 Copilot 图像模型，**BYOK 不支持**；否则用外部图像 API 封装成自定义工具。→ [09](09-multimodal.md)
10. **MCP**：`mcp.servers` 支持 stdio / http / sse；模型侧工具名为 `<server>-<tool>`（实测）；MCP 调用由 Runtime 执行；Runtime 1.0.95 中 MCP Server 是**首次发送消息时才惰性启动**的。→ [10](10-mcp-custom-tools.md)
11. **认证是三条独立的凭据通道**：Runtime 进程身份（`github.token` / 已登录用户）、会话级身份（`github.token` / `github.tokenProvider`，用于多租户）、BYOK Provider 密钥（`inference.providers`，不落盘）。→ [12](12-auth-models.md)
12. **SDK 不提供沙箱**：Runtime 有可选的命令沙箱（`permissions.sandbox`）和完整的权限体系；容器、MicroVM 是你需要自行集成的架构模式。→ [13](13-security-sandbox.md)
13. **没有官方容量数据**：本书不编造 QPS/并发上限，而是给出可复现的 Benchmark 方法与脚本。→ [14](14-performance-deployment.md)

---

## 3. 章节索引

文件编号与原始需求的 Part 编号对应如下（章内小节编号沿用 Part 编号，例如 06 章的小节为 4.x）。

| 文件 | 对应需求 | 内容 | 适合回答的问题 |
|---|---|---|---|
| [01-architecture.md](01-architecture.md) | Part 1 | 仓库结构、SDK/Runtime/模型/外部服务的职责划分、四种传输、进程生命周期、协议与一条完整调用链（9 张 Mermaid 图） | SDK 到底是什么？如何启动/连接 Runtime？崩溃怎么办？ |
| [02-getting-started.md](02-getting-started.md) | Part 2.1–2.2 | 环境、安装、认证、平台差异、Hello World 逐行讲解、33 条真实报错对照 | 怎么在 30 分钟内跑起来？ |
| [03-core-concepts.md](03-core-concepts.md) | Part 2.3 | 31 个核心概念（Client/Session/Event/Tool/MCP/Hook/Permissions/Context/Lifecycle + v2 的 Mode、Agents、Skills、Plugins、Canvas、Workflow、SessionFs…） | 概念之间是什么关系？ |
| [04-api-reference.md](04-api-reference.md) | Part 2.4 | 从 `index.ts` 导出反推的完整 Public API、选项类型表、生成 RPC 概览、v1→v2 迁移表 | 某个 API 的签名/异常/限制是什么？ |
| [05-session-context.md](05-session-context.md) | Part 3 | 会话创建/恢复/持久化/并发、上下文与压缩、System Prompt、Streaming 事件模型与顺序 | 会话如何恢复？事件按什么顺序到达？ |
| [06-tool-system.md](06-tool-system.md) | Part 4（最高优先级） | 工具架构、完整调用链、内置工具清单、工具分类、可用性矩阵 | 哪些工具来自 SDK / Runtime / CLI / MCP / 模型？ |
| [07-web-search.md](07-web-search.md) | Part 5 | Web Search / Web Fetch / 托管搜索 / MCP 搜索 / 自定义搜索的区别、实现与安全 | SDK 能否用 CLI 的搜索？BYOK 怎么办？ |
| [08-browser-computer-use.md](08-browser-computer-use.md) | Part 6（最高优先级） | 内置插件、Playwright、CDP、Playwright MCP、云浏览器、Computer Use 设计 | 如何用本地/云浏览器？如何做 Computer Use？ |
| [09-multimodal.md](09-multimodal.md) | Part 7 | 图片输入、理解、生成、图片类工具结果、外部图像 API | 图片怎么传？能否生成图片？ |
| [10-mcp-custom-tools.md](10-mcp-custom-tools.md) | Part 8 | MCP 配置/发现/生命周期/权限/远程/OAuth；自定义工具三例（计算器、HTTP、浏览器）；选型原则 | MCP 还是 Custom Tool？ |
| [11-samples-guide.md](11-samples-guide.md) | Part 9 | 29 个官方样例全量清单（24 个 `nodejs/examples` + 5 个 `samples/`）+ 文档内嵌示例，难度分级与学习顺序 | 官方样例分别展示什么？ |
| [12-auth-models.md](12-auth-models.md) | Part 10 | GitHub 认证、Token Provider、Entra、BYOK、模型发现/选择/能力覆盖、计费、GitHub vs BYOK 差异 | 如何配置 BYOK？两种认证差在哪？ |
| [13-security-sandbox.md](13-security-sandbox.md) | Part 11 | 沙箱、Shell 执行位置、文件/网络控制、权限审批实现、Secrets、容器/MicroVM、生产安全架构 | 如何管理权限和沙箱？ |
| [14-performance-deployment.md](14-performance-deployment.md) | Part 12 | 并发模型、复用、扩展、故障恢复、优雅关闭、三种参考架构、Benchmark 方法 | 如何支持多用户？如何部署？ |
| [15-observability.md](15-observability.md) | Part 13 | SDK/Runtime 日志、事件追踪、工具追踪、Token 用量、OpenTelemetry、错误诊断 | 如何追踪一次完整请求？ |
| [16-agent-project.md](16-agent-project.md) | Part 14 | 类 Hermes / OpenClaw 通用 Agent 原型的设计与实现 | 如何基于 SDK 构建完整 Agent？ |
| [17-source-reference.md](17-source-reference.md) | — | 源码地图、生成代码说明、关键调用链 file:line 逐跳、docs 地图、调试/扩展 SDK 的方法 | 去哪里读源码？ |
| [18-open-questions.md](18-open-questions.md) | — | 证据边界、全部 Unknown/Inferred 事项、拿到凭据后的验证顺序 | 哪些还没确认？ |
| [appendix-rpc-methods.md](appendix-rpc-methods.md) | 附录 A | 907 个生成 RPC + 13 个手写方法 + 53 个 Runtime→SDK 回调 | 某个 RPC 是否存在？ |
| [appendix-session-events.md](appendix-session-events.md) | 附录 B | 159 种会话事件（持久化属性 + 源码行号） | 某个事件是否存在？ |
| [RESEARCH_PROGRESS.md](RESEARCH_PROGRESS.md) | — | 研究阶段记录 | 研究过程与状态 |

---

## 4. 三条学习路径

### Path A：快速入门（约 2 小时）

| 步骤 | 内容 | 时间 |
|---|---|---|
| 1 | 读本页 §2「一页纸结论」 | 10 min |
| 2 | [02](02-getting-started.md) §2.1 环境准备 → §2.2 Hello World，运行 [`examples/hello-world`](examples/hello-world/) | 40 min |
| 3 | [03](03-core-concepts.md) 中 Client、Session、Event、Tool、Permissions 五个概念 | 25 min |
| 4 | 运行 [`examples/streaming`](examples/streaming/) 的 `stream-chat.ts`，观察事件 | 15 min |
| 5 | [10](10-mcp-custom-tools.md) §8.2，给会话加上 [`examples/custom-tools`](examples/custom-tools/) 的计算器工具 | 30 min |

没有 Copilot 订阅也可以：用 [`examples/hello-world/src/byok.ts`](examples/hello-world/) 接自己的 OpenAI 兼容端点，或用 [`examples/offline-mock-llm`](examples/offline-mock-llm/) 在完全离线的情况下观察 Agent Loop。

### Path B：深入掌握（2–4 天）

1. [01](01-architecture.md) 全章：传输、生命周期、协议、调用链。
2. [03](03-core-concepts.md) + [04](04-api-reference.md)：概念与 API 面，配合 `examples/core-concepts`、`examples/api-ref`。
3. [05](05-session-context.md)：会话恢复、上下文压缩、事件模型。
4. [06](06-tool-system.md) + [10](10-mcp-custom-tools.md)：工具系统与 MCP，运行 `examples/mcp`。
5. [12](12-auth-models.md)：认证与 BYOK，运行 `examples/byok`。
6. [15](15-observability.md)：用事件记录器和 OTel 把一次请求完整追踪下来。
7. [11](11-samples-guide.md)：按 Beginner → Intermediate 顺序读官方样例。

### Path C：专家进阶（1–2 周）

1. 沿 [01 §1.3](01-architecture.md) 与 [17 §17.4](17-source-reference.md) 的 file:line 逐跳阅读 `client.ts`（启动、握手、事件路由、断线处理）与 `session.ts`（工具/权限回调）。
2. 用 [附录 A](appendix-rpc-methods.md)/[附录 B](appendix-session-events.md) 熟悉生成的 RPC 面与事件面；学会用 `client.rpc` / `session.rpc` 调用高层 API 没有包装的能力。
3. [06 §4.3–4.4](06-tool-system.md)、[07](07-web-search.md)、[08](08-browser-computer-use.md)、[09](09-multimodal.md)：搞清每种能力的真实来源与启用条件。
4. [13](13-security-sandbox.md) + [14](14-performance-deployment.md)：设计 `mode: "empty"` 的多租户服务、Runtime 池、隔离的工具执行器；用 `examples/benchmark` 做容量测试。
5. [16](16-agent-project.md)：读懂并扩展 `examples/agent-prototype`。
6. [18](18-open-questions.md)：把未决问题当作练习，在拿到凭据/新 Runtime 后逐条验证。
7. 进阶练习：用 [17 §17.7](17-source-reference.md) 的方法抓取原始 JSON-RPC 流量；读懂并运行 [`examples/runtime-probe`](examples/runtime-probe/)——一个约 100 行的分帧 JSON-RPC 客户端，直接调用 `tools.list` 并离线跑完整 Agent Loop。

---

## 5. 示例索引

所有 TypeScript 示例都使用 v2 API（`mode`、`runtime`、分组选项），**不使用任何不存在的 API**。

**安装（一次即可）**：所有示例共用仓库根目录 [package.json](package.json) 中的**一份**依赖（npm workspaces：`examples/*`），各示例的 `package.json` 只保留 `scripts`。在仓库根目录执行：

```bash
npm install          # 全部示例的依赖装到根目录 node_modules（约 330 MB，其中平台 runtime 包约 215 MB）
npm run typecheck    # 对所有示例执行 typecheck（streaming 目前有 2 处与 SDK 2.0.3-preview.5 类型不符的既有错误）
npm test             # 运行带测试的示例（目前是 agent-prototype）
npm run browsers     # 可选：下载 Playwright Chromium
```

之后进入任一示例目录照常使用 `npm start` / `npm run …` / `npx tsx …`。注意：在示例目录里单独执行 `npm install` 不会安装这些共享依赖；也不要使用 `--omit=optional`（会漏装平台 runtime 包）。

| 目录 | 内容 | 相关章节 | 验证状态 |
|---|---|---|---|
| [examples/hello-world](examples/hello-world/) | 最小示例 + BYOK 变体 | 02 | 类型检查通过（bundler 与 NodeNext 两种配置） |
| [examples/offline-mock-llm](examples/offline-mock-llm/) | 离线 Mock OpenAI 兼容模型 + v2 客户端，无需任何凭据观察 Agent Loop | 02、06 | v2 代码类型检查通过；同一流程已用 Runtime 1.0.95 + CLI 自带 SDK 实际跑通 |
| [examples/streaming](examples/streaming/) | 流式 REPL、AsyncIterator 适配器、JSONL 事件记录器、OTel | 05、15 | 类型检查通过；迭代器/记录器用伪 session 做过单测 |
| [examples/custom-tools](examples/custom-tools/) | 计算器、HTTP API、Playwright 浏览器工具 | 10 | 类型检查通过；计算器/HTTP 逻辑本地运行过；浏览器工具未运行（无浏览器） |
| [examples/mcp](examples/mcp/) | 零依赖 stdio MCP Server、stdio/远程 HTTP/Agent 专属 MCP 配置 | 10 | 类型检查通过；echo server 已与 Runtime 1.0.95 实测 |
| [examples/web-search](examples/web-search/) | 可插拔搜索工具（Tavily/Brave/SearXNG）、URL 权限白名单、搜索 MCP | 07 | 类型检查通过；需 API Key 与外网，未运行 |
| [examples/browser](examples/browser/) | 浏览器会话管理、浏览器工具、远程 CDP、Playwright MCP、Computer Use 骨架、内置 browser-use 启用 | 08 | 类型检查通过；未运行 |
| [examples/multimodal](examples/multimodal/) | 图片输入、图片工具结果、外部图像生成、内置图像生成开关 | 09 | 类型检查通过；图片输入/vision 门控行为由 Probe 1.0.95 实测 |
| [examples/byok](examples/byok/) | OpenAI / Azure / Anthropic / Ollama / Foundry（托管身份）配置 | 12 | 类型检查通过 |
| [examples/benchmark](examples/benchmark/) | 并发会话基准测试 + 可调延迟的 Mock 模型 | 14 | 类型检查通过；Mock 已实测；基准未端到端运行 |
| [examples/agent-prototype](examples/agent-prototype/) | 类 Hermes/OpenClaw 的通用 Agent 原型（完整项目，24 个文件） | 16 | 类型检查通过（两种配置）；自带 8 个单元测试通过；用内存中的假 SDK 跑通了 REPL、恢复、单次模式、SIGTERM 中途退出等流程；**未连接真实模型/Runtime 运行** |
| [examples/runtime-probe](examples/runtime-probe/) | 不经 SDK 直接调用 Runtime：`tools.list` 探针、离线 Mock 模型、MCP echo server、完整会话探针及其在 Runtime 1.0.95 上的实测输出 | 01、06、18 | 已在 Runtime 1.0.95 上实际运行（结果见 `results/`）；`session-probe.mjs` 使用 CLI 自带的旧版 SDK，仅用于行为研究 |
| [examples/core-concepts](examples/core-concepts/)、[examples/api-ref](examples/api-ref/) | 03/04 章代码片段的可编译版本 | 03、04 | 类型检查通过 |
| [examples/samples-guide](examples/samples-guide/)、[examples/source-ref](examples/source-ref/) | 运行官方"库函数式"样例的驱动；JSON-RPC 抓包 tap；模型请求日志 | 11、17 | 类型检查通过（`samples-guide/lsp.ts` 是官方样例原样拷贝，在本手册的检查环境中因生成类型缺失出现 2 处 implicit any，见其 README） |

---

## 6. 本手册如何验证（以及验证到了哪一步）

| 手段 | 做了什么 | 结果 |
|---|---|---|
| 源码阅读 | 下载固定 Commit 的全部 Node.js 源码、全部 docs 与 samples，按字节数与 GitHub 树校验一致 | `rpc.ts`（2.6 MB）无法抓取，改用同版本发布产物 `dist/generated/rpc.js` |
| 源码链接校验 | 脚本校验全书 **3,608** 个指向 `bfdaceb` 的链接：路径存在、行号在文件范围内；并对 1,200 余个带上下文标识符的链接做语义抽查 | 全部链接可解析；抽查未发现错指 |
| 类型检查 | 以固定 Commit 源码为类型基准（`paths` 映射 `@microsoft/copilot-sdk` → `src/index.ts`），TypeScript 5.8 `strict` 分别以 `bundler` 与 `NodeNext`（ESM）两种模块解析检查全部 **80** 个示例 `.ts` 文件及章节中的可编译片段；反向测试确认 v1 选项名、缺少 `mode`、不存在的事件名都会报错 | 0 错误（唯一例外见 §5 表中 `lsp.ts` 说明）；全书 58 张 Mermaid 图做了语法类型与括号配平检查 |
| 运行时探针 | 正文中的 probe1–probe8、probe-adv 等是研究过程中的探针编号（probe1/2 = `tools.list`；probe3–5 = 自定义工具/bash/web_fetch/MCP/hooks/图片；probe6–8 = MCP 启动时序；probe-adv = 网络边界与 BYOK 下的 webSearch/imageGeneration），整理后的可复现脚本见 [examples/runtime-probe](examples/runtime-probe/)。在本地运行 Copilot CLI 1.0.95 的 Runtime：原始 JSON-RPC 调 `connect`/`tools.list`；用 CLI 自带 SDK + 离线 Mock 模型跑完整会话（自定义工具、bash、web_fetch、MCP、Hooks、图片附件、图片工具结果、vision 门控、MCP 惰性启动、参数校验…） | 结论统一标为 **Verified (Probe 1.0.95)** |
| Runtime 制品分析 | 扫描 `runtime.node` 中的字符串与内置 JSON 目录（工具模块路径、已知 MCP Server 目录、错误码） | 标为 **Verified (Artifact 1.0.95)** |
| 未做 | 安装并运行 v2 SDK（无 npm registry 访问）；协议 4 Runtime；任何需要 GitHub 凭据或付费服务的操作 | 见 [18 §18.0](18-open-questions.md) |

---

## 7. 验收问题对照表（20 问）

| # | 问题 | 简答 | 详见 |
|---|---|---|---|
| 1 | 整体架构？ | App → `CopilotClient`/`CopilotSession` → 分帧 JSON-RPC（协议 4）→ 闭源原生 Runtime（默认进程内 FFI，可选子进程/TCP）→ 模型（CAPI 或 BYOK）+ 内置工具/MCP | [01 §1.0、§1.2](01-architecture.md) |
| 2 | 核心 API？ | `CopilotClient`（start/stop/createSession/resumeSession/listModels/listSessions/deleteSession/rpc…）、`CopilotSession`（send/sendAndWait/on/abort/disconnect/setModel/setTools/rpc…）、`defineTool`、`approveAll`、`ToolSet`/`BuiltInTools`、`RuntimeConnection` | [04](04-api-reference.md) |
| 3 | SDK 与 Runtime 如何通信？ | vscode-jsonrpc 分帧 JSON-RPC；`connect` 握手；`session.event` 通知推送事件；工具/权限走"广播事件 + 回写 RPC"；53 个 Runtime→SDK 回调 | [01 §1.3](01-architecture.md)、[附录 A](appendix-rpc-methods.md) |
| 4 | 如何创建、管理、恢复 Session？ | `createSession`（ID 客户端生成）、`resumeSession`（重新提供 handler 等非持久化配置，`continuePendingWork`）、`listSessions`/`getLastSessionId`/`deleteSession`；`disconnect` 只断开不删除 | [05 §3.1](05-session-context.md) |
| 5 | Tool Calling 完整过程？ | 声明随 `session.create` 下发 → 模型产生调用 → 权限检查 → `external_tool.requested` → SDK 执行 handler → `handlePendingToolCall` → `tool.execution_complete` → 下一轮模型调用 | [06 §4.1](06-tool-system.md) |
| 6 | SDK、Runtime、CLI 分别提供哪些工具？ | SDK 本身不提供内置工具（只提供 `defineTool`/`ToolSet` 等管道）；内置工具全在 Runtime；CLI 独有的是 TUI 斜杠命令等交互能力 | [06 §4.2–4.3](06-tool-system.md) |
| 7 | 如何使用 Web Search？ | GitHub 认证会话可用托管搜索/GitHub MCP `web_search`；BYOK 用自定义搜索工具或搜索 MCP；网页抓取用 `web_fetch` | [07](07-web-search.md) |
| 8 | 如何使用本地浏览器？ | Playwright 自定义工具（每会话一个 BrowserContext）或 Playwright MCP；或启用内置 `browser-use` 插件（Documented） | [08 §6.1–6.2](08-browser-computer-use.md) |
| 9 | 如何使用云浏览器？ | `chromium.connectOverCDP(wsEndpoint)` 连接 Browserbase/Browserless/Steel 等，或 Azure Playwright 服务 | [08 §6.3](08-browser-computer-use.md) |
| 10 | 如何实现 Computer Use？ | 内置 `computer-use` 可选插件（Documented/Artifact）；或"截图 + 动作"自定义工具循环，配合声明了 vision 的模型与人工审批 | [08 §6.4](08-browser-computer-use.md) |
| 11 | 如何实现 Image Generation？ | GitHub 认证会话开启 `tools.imageGeneration`（实验性，BYOK 不支持）；或把外部图像 API 封装成自定义工具 | [09 §7.3、§7.7](09-multimodal.md) |
| 12 | 如何使用 MCP？ | `mcp.servers`（stdio/http/sse），工具名 `<server>-<tool>`，用 `ToolSet.addMcp` 过滤，`onAuthRequest` 处理 OAuth | [10 §8.1](10-mcp-custom-tools.md) |
| 13 | 如何创建 Custom Tool？ | `defineTool(name, { description, parameters: zod/JSON Schema, handler })`，在 handler 内自行校验参数、用失败结果向模型解释错误 | [10 §8.2](10-mcp-custom-tools.md) |
| 14 | 如何配置 BYOK？ | `inference.providers` + `inference.models`/`defaultProvider` + `github.capi.enabled: false`，`type` 选 openai/azure/anthropic/google，密钥从环境变量读取 | [12 §10.9–10.12](12-auth-models.md) |
| 15 | 如何管理权限和沙箱？ | `permissions.onRequest`/`mode`/`sandbox`、Hooks、托管策略、`availableTools` 过滤；SDK 无沙箱，隔离靠容器/VM | [13](13-security-sandbox.md) |
| 16 | 如何支持多用户并发？ | `mode: "empty"`、会话级 `github.token`/`tokenProvider`、每会话工具白名单、`sessionFs`、共享 Runtime Server 或 Runtime 池 | [14 §12.9](14-performance-deployment.md) |
| 17 | 如何部署生产级 Agent？ | 三种参考架构 + 优雅关闭 + 故障恢复 + 可观测性 + 安全清单 | [14](14-performance-deployment.md)、[15](15-observability.md)、[13](13-security-sandbox.md) |
| 18 | 官方 Samples 分别展示什么？ | 29 个样例逐一分析（3 Beginner / 9 Intermediate / 13 Advanced / 4 Expert） | [11](11-samples-guide.md) |
| 19 | 如何构建 Hermes/OpenClaw 类 Agent？ | `examples/agent-prototype`：流式 CLI、会话持久化、模型切换、自定义工具、MCP、搜索、浏览器、权限、Hooks、日志、优雅退出 | [16](16-agent-project.md) |
| 20 | 哪些功能当前无法直接实现？为什么？ | 例如：BYOK 图像生成（Unsupported）；纯 BYOK 下的内置/托管搜索（需 GitHub 身份 → 用自定义/MCP 搜索）；Node 高层 API 不能设置 `tools.webSearch`；SDK 层沙箱；官方容量数据；旧 Runtime 无 `browser-use` | [18](18-open-questions.md)、[06 §4.3](06-tool-system.md) |

---

## 8. 研究完整性自检

| 检查项 | 状态 | 说明 |
|---|---|---|
| 已分析仓库整体架构 | ✅ | 01 §1.1 |
| 已分析 Node.js SDK Public API | ✅ | 04（由 `index.ts` 导出反推）；生成类型的字段细节受 `rpc.ts` 缺失限制（G2） |
| 已研究 SDK 与 Runtime 的关系 | ✅ | 01 |
| 已分析 Session 生命周期 | ✅ | 05 |
| 已分析 Streaming | ✅ | 05 §3.3（协议 4 下的事件顺序待实测，见 18 A3） |
| 已分析 Tool Calling 实现 | ✅ | 06 §4.1（源码 + Probe） |
| 已建立 Built-in Tools 清单 | ⚠️ 部分 | 06 §4.2：基于 Runtime 1.0.95 实测 + 制品 + 文档；1.0.116-5 未实测 |
| 已建立 Tool Availability Matrix | ⚠️ 部分 | 06 §4.4：GitHub 认证列无法实测，含 Unknown 单元格 |
| 已研究 Web Search | ✅ | 07（GitHub 认证路径为 Documented/Artifact） |
| 已研究 Browser Use | ⚠️ 部分 | 08：`browser-use` 插件内部实现未知 |
| 已研究 Computer Use | ⚠️ 部分 | 08：插件平台/启用细节未知 |
| 已研究 Image Generation | ⚠️ 部分 | 09：需 GitHub 认证，未实际运行 |
| 已研究 MCP | ✅ | 10（Probe 实测） |
| 已研究 Custom Tools | ✅ | 10（Probe 实测） |
| 已遍历全部 Node.js Samples | ✅ | 11：29 个样例 + 文档内嵌示例，逐一核对 API |
| 已研究 Authentication / BYOK | ✅ | 12（GitHub 认证路径未实测） |
| 已研究 Sandbox / Security | ✅ | 13 |
| 已研究并发与部署 | ✅ | 14（无官方容量数据，提供 Benchmark） |
| 已研究 Observability | ✅ | 15 |
| 已提供完整 Agent 原型 | ✅ | 16 + `examples/agent-prototype`（类型检查通过，未连真实模型运行） |
| 已检查所有重要源码引用 | ✅ | 自动校验全部固定 Commit 链接 + 语义抽查 |
| 已记录无法确认的问题 | ✅ | 18 |

**未在本研究中完成的事项**：v2 SDK 的真实运行、协议 4 Runtime 的行为验证、任何需要 GitHub 凭据的能力（托管搜索、GitHub MCP、图片生成、云会话）、浏览器类示例的端到端运行。原因与验证计划见 [18](18-open-questions.md)。

---

## 9. 目录结构

```text
copilot-sdk-deep-dive/
├── README.md                      ← 你在这里
├── RESEARCH_PROGRESS.md
├── 01-architecture.md … 18-open-questions.md
├── appendix-rpc-methods.md        ← 附录 A
├── appendix-session-events.md     ← 附录 B
├── package.json                   ← 所有示例共用的一份依赖（npm workspaces）
├── package-lock.json
└── examples/
    ├── hello-world/   offline-mock-llm/   streaming/   custom-tools/   mcp/
    ├── web-search/    browser/            multimodal/  byok/           benchmark/
    ├── agent-prototype/   runtime-probe/
    └── core-concepts/ api-ref/  samples-guide/  source-ref/
```

## 10. 使用提示

- 生成的 RPC 几乎全部标注 `@experimental`，Runtime 每周都有新快照：**请锁定 `@microsoft/copilot-sdk` 的精确版本**，升级时对照官方 `docs/v2-breaking-changes.md` 与本书附录重新核对。
- 网上大量示例仍使用 v1 写法（`onPermissionRequest`、`cliUrl`、`mcpServers`、顶层 `streaming`、`provider`……）。SDK 运行时会兼容转换部分旧名称，但 TypeScript 类型会拒绝它们；迁移表见 [04 §4.5](04-api-reference.md)。
- 文中引用的官方文档段落均为转述；第三方服务（Tavily、Brave、Browserbase、Browserless、Steel、OpenAI/Azure 图像接口等）以其官方文档为准，链接附在对应章节。
