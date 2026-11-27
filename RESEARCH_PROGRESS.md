# 研究进度（RESEARCH_PROGRESS）

> 本文件记录研究的阶段、结论、未决问题与验证状态；任务中断时可据此继续。最后更新：2026-11-26（CST）。**状态：全部阶段已完成，存在已记录的验证缺口（见文末）。**

## 0. 研究基线

| 项目 | 值 |
|---|---|
| 仓库 | https://github.com/microsoft/copilot-sdk （`github/copilot-sdk` 已重定向至此，仓库 id 1133883850） |
| 固定 Commit | `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`（main，2026-11-25T07:54:26Z，"Update SDK snapshot for SDK 2.0.3-preview.5"） |
| 对应 SDK 版本 | `@microsoft/copilot-sdk@2.0.3-preview.5`（npm `prerelease`；`latest` 为 2.0.2） |
| 对应 Runtime 版本 | `copilotCliVersion` = 1.0.116-5；SDK 协议版本 4 |
| 私有源仓库 | `github/copilot-agent-runtime`（sourceSha `775f64c579227a03558c2be6f8af55e4aeae57b2`，路径 `src/sdk/nodejs`）；公开仓库是其快照镜像 |
| 本地运行时探针 | Copilot CLI 1.0.95（协议 3）+ 离线 Mock OpenAI 兼容模型 |

## Phase 1：Repository Reconnaissance — ✅ 完成

- 确认 Commit SHA；以 GitHub Trees API 获取固定 Commit 的完整目录树。
- 下载并逐字节校验：Node.js SDK 全部源码（`generated/rpc.ts` 2.6 MB 超出抓取上限，改用同版本发布产物 `dist/generated/rpc.js`）、`docs/` 全部 62 篇文档、`samples/` 全部样例、根 README / CHANGELOG / 协议版本文件。
- 识别入口 `nodejs/src/index.ts`、核心实现 `client.ts`（5,863 行）/`session.ts`/`types.ts`、生成代码 `rpc.ts`/`session-events.ts`、Runtime 相关 `ffiRuntimeHost.ts`/`runtimeArtifacts.ts`/`host.ts`。
- 样例：`nodejs/examples/` 24 个文件、根 `samples/` 5 个目录；**镜像中无 `nodejs/test`、`test/harness`、`nodejs/samples`，`package.json` 无 `scripts`**。

## Phase 2：Core SDK Analysis — ✅ 完成

关键结论（Verified）：SDK 是薄 JSON-RPC 客户端；默认进程内 FFI 托管 Runtime（无崩溃隔离/沙箱）；四种传输；`mode` 必填；分帧 JSON-RPC 2.0 + `connect` 握手（协议 4）；会话 ID 客户端生成并先注册路由；工具/权限为"广播事件 + 回写 RPC"；连接关闭后无自动重连，`start()`/`createSession()` 会启动新 Runtime。产出：01、03、04、05 章，附录 A（907 生成 RPC + 13 手写 + 53 回调）、附录 B（159 种事件）。

## Phase 3：Tools & Advanced Capabilities — ✅ 完成（含实测）

- Runtime 1.0.95 `tools.list` 实测（无需认证）：15 个核心内置工具；`gpt-5-codex` 用 `rg` + `apply_patch`；BYOK 会话额外出现 `sql`。
- 离线探针验证：自定义工具调用链、权限 kind（custom-tool/shell/url/mcp）、`web_fetch` 拦截 loopback/私网/元数据/`file://`、MCP `<server>-<tool>` 命名与惰性启动、hooks 拒绝/放行语义、图片附件编码、工具结果图片的 vision 门控、自定义工具参数**不校验**。
- Runtime 制品分析：工具模块清单、内置已知 MCP 目录（playwright 21 / computer-use 14 / github-mcp-server 37 …）、托管搜索与图片生成的错误码与开关。
- 文档证据：`browser-use` / `computer-use` 为内置可选插件；`tools.imageGeneration` BYOK 不支持；托管 web search 进度事件。
- 产出：06、07、08、09、10 章。

## Phase 4：Runtime & Production — ✅ 完成

认证（三条凭据通道）、BYOK（多 provider + 模型行）、模型发现与选择、计费信号；沙箱与权限体系、Secrets、容器/MicroVM 模式、生产安全架构；并发模型、扩展、故障恢复、优雅关闭、三种参考架构、Benchmark 方法；日志、事件追踪、Token 用量、OpenTelemetry。产出：12、13、14、15 章。

## Phase 5：Samples & Agent Implementation — ✅ 完成

- 29 个官方样例全量分析（3 Beginner / 9 Intermediate / 13 Advanced / 4 Expert）+ 文档内嵌示例清单（11 章）。
- 自编示例 16 组（hello-world、offline-mock-llm、streaming、custom-tools、mcp、web-search、browser、multimodal、byok、benchmark、agent-prototype、runtime-probe、core-concepts、api-ref、samples-guide、source-ref）。
- Agent 原型（16 章 + `examples/agent-prototype`，24 个文件）。

## Phase 6：Documentation & Review — ✅ 完成

- 统一章节标题与证据标注；修正附录覆盖范围与跨章节数字。
- 链接校验：3,608 个固定 Commit 链接全部可解析，语义抽查未见错指。
- 类型检查：80 个示例 `.ts` 文件在 `bundler` 与 `NodeNext` 两种配置下 0 错误（唯一例外为官方样例原样拷贝 `samples-guide/lsp.ts`，因检查环境缺生成类型出现 2 处 implicit any）；反向测试通过。
- 58 张 Mermaid 图做了语法类型与括号配平检查。

## 验证状态与缺口

| 类别 | 状态 |
|---|---|
| SDK 侧行为（调用、序列化、事件路由、回调处理） | Verified（源码） |
| Runtime 行为 | Verified (Probe 1.0.95) / Documented；协议 4 Runtime 未实测 |
| v2 示例 | 类型检查通过；**未真实运行**（无 npm registry 访问、无协议 4 Runtime） |
| GitHub 认证相关能力（托管搜索、GitHub MCP、图片生成、云会话、托管策略） | 未实测（无凭据，按要求不使用真实凭据） |
| 浏览器类示例 | 未端到端运行（无浏览器二进制与外网） |
| 性能数据 | 无官方数据，未编造；提供 Benchmark 脚本 |

## 下一步（若继续研究）

按 [18-open-questions.md §18.13](18-open-questions.md) 的顺序：在联网且具备凭据的环境中运行 hello-world 与 runtime-probe → 列出协议 4 下各模式的工具集 → 验证插件、图片生成、权限默认行为、MCP 生命周期 → 运行 benchmark。
