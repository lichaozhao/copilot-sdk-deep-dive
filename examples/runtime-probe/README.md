# runtime-probe：不用 SDK、不用凭据，直接"问" Runtime

本目录是本手册研究过程中使用的**运行时探针**的整理版。它们回答的问题是："闭源 Runtime 实际上提供了什么、按什么顺序发出事件"——这些问题光读 SDK 源码回答不了（SDK 只是 JSON-RPC 客户端，见 [01-architecture.md](../../01-architecture.md)）。

| 文件 | 作用 | 依赖 |
|---|---|---|
| `rpcclient.mjs` | 约 100 行、零依赖的 `Content-Length` 分帧 JSON-RPC 2.0 客户端（stdio） | Node.js ≥ 20 |
| `tools-list.mjs` | `connect` 握手 → `status.get` → `auth.getStatus` → 按模型调用 `tools.list`，**无需认证、不创建会话、不调用模型** | 任意 `copilot-runtime` |
| `mock-llm.mjs` | 离线 Mock OpenAI 兼容 Chat Completions 服务（流式/非流式），按提示词脚本化地触发工具调用，并把 Runtime 发出的**完整请求体**落盘 | Node.js |
| `echo-mcp-server.mjs` | 零依赖 stdio MCP Server（工具 `echo`、`now`） | Node.js |
| `session-probe.mjs` | 用 Mock 模型跑完整会话：普通回合、自定义工具、内置 `bash`、`web_fetch` 访问环回地址、MCP 调用、hook 拦截，打印事件序列与权限请求 | 见下方警告 |
| `results/` | 本研究中在 Runtime 1.0.95 上实际跑出的输出 | — |

## 1. 列出 Runtime 内置工具（推荐先跑这个）

```bash
# v2 SDK 安装后（仓库根目录 `npm install`），Runtime 包装器位于根目录 node_modules 的平台包中：
node tools-list.mjs ../../node_modules/@microsoft/copilot-sdk-linux-x64/prebuilds/linux-x64/copilot-runtime gpt-5 gpt-5-codex

# 或者使用 Copilot CLI 解包后的 Runtime（Linux 上运行一次 `copilot --version` 后观察到的位置）：
node tools-list.mjs ~/.cache/copilot/pkg/linux-x64/<version>/prebuilds/linux-x64/copilot-runtime
```

脚本把 `HOME`/`COPILOT_HOME` 指向一个临时目录，不会读写你真实的 `~/.copilot`。`results/tools-list-1.0.95.txt` 是 Runtime 1.0.95 的输出：默认模型 15 个工具；`gpt-5-codex` 用 `rg` + `apply_patch` 取代 `grep` + `create/edit`。

> 在协议 4 的 Runtime（`@microsoft/copilot-sdk@2.0.3-preview.5` 自带的 1.0.116-5）上运行同一脚本，即可回填 [18-open-questions.md](../../18-open-questions.md) 中的 T11。`tools.list` 在生成 RPC 中标注为实验性（[附录 A](../../appendix-rpc-methods.md)）。

## 2. 离线跑一遍完整的 Agent Loop

> ⚠️ **`session-probe.mjs` 使用的是 Copilot CLI 包内自带的旧版（协议 v3、v1 风格选项）SDK**，因为研究环境里唯一能运行的是 CLI 1.0.95 的 Runtime（协议 3），而 v2 SDK 只接受协议 4。脚本里的 `onPermissionRequest`、`provider`、`mcpServers`、`streaming` 等都是**旧选项名**，不要复制到 v2 代码中。v2 写法见 [examples/offline-mock-llm](../offline-mock-llm/) 与 [04-api-reference.md §4.5](../../04-api-reference.md)。

```bash
MOCK_PORT=18080 node mock-llm.mjs &                       # 终端 1：Mock 模型
COPILOT_RUNTIME=/path/to/copilot-runtime \
COPILOT_BUNDLED_SDK=/path/to/<cli-payload>/copilot-sdk/index.js \
node session-probe.mjs                                     # 终端 2
```

`results/session-probe-1.0.95.txt` 是实际输出。从中可以直接读到本手册多处引用的 **Verified (Probe 1.0.95)** 结论：

- 自定义工具：`tool.execution_start` → `permission.requested`（kind `custom-tool`）→ `permission.completed` → `external_tool.requested` → `external_tool.completed` → `tool.execution_complete`；
- 内置 `bash`：权限 kind `shell`（带 `fullCommandText`）；
- `web_fetch` 访问 `http://127.0.0.1/...`：被 `WebFetchBlockedUrlError` 拦截（权限 kind `url`）；
- MCP：模型侧工具名是 `<server>-<tool>`（`probe-echo`），权限 kind `mcp`，由 Runtime 执行（没有 `external_tool.*` 事件）；
- `session.start` 等会话启动事件在**第一次发送消息时**才出现；MCP Server 同时才启动。

Mock 服务会把每个请求体写到 `$MOCK_REQ_DIR`（默认 `./captured-requests`），你可以看到 Runtime 发给模型的系统提示分段、工具 JSON Schema、图片附件编码方式（`image_url` data URI）等。**这些内容属于 GitHub 的运行时实现，请勿二次分发。**

## 3. 证据级别

本目录产出的结论在正文中统一标为 **Verified (Probe 1.0.95)**：它证明了 Runtime 1.0.95 的行为，但不保证 1.0.116-5 / 协议 4 完全相同。拿到新 Runtime 后重跑这些脚本，是关闭 [18-open-questions.md](../../18-open-questions.md) 中多数 Unknown 项最快的方法。
