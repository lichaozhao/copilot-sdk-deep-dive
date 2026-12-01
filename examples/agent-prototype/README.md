# agent-prototype — 基于 Copilot SDK v2 的通用终端 Agent 原型

一个“能直接拿来改”的通用 Agent 原型（思路参考 Hermes Agent / OpenClaw 这类个人 Agent），完全基于
`@microsoft/copilot-sdk@2.0.3-preview.5` 的 **v2 API**（`mode` / `runtime` / 分组 session options）。
设计与源码讲解见手册第 16 章（Part 14）[`../../16-agent-project.md`](../../16-agent-project.md)。

> **验证状态**：`src/` 与 `test/` 已在固定 Commit `bfdaceb1` 的 SDK 源码上通过 `tsc --noEmit`（bundler 与 NodeNext 两种解析方式）；
> `test/logic.test.ts`（8 组，`npm test`）覆盖计算器、URL 策略、配置校验、MCP/过滤器、权限决策、hooks、日志与状态文件；
> 另用内存桩 SDK 做过 REPL / 工具 / 权限 / hooks / 重连 / 退出顺序的接线测试（不随项目发布）。
> **未**对真实模型和真实 runtime 执行过（研究环境没有凭据，也无法安装 v2 SDK 及其协议 4 runtime）。

## 功能

| 功能 | 实现方式 |
|---|---|
| CLI 对话 + 流式输出 | `events.streaming: true` + `assistant.message_delta`；子代理事件只显示进度行 |
| 推理过程显示 | `assistant.reasoning_delta`，`/reasoning on|off` 切换 |
| 会话持久化 | runtime 落盘；本地 `.agent/state.json` 记住上次会话；`/sessions` `/resume` `/new` |
| 模型选择 | `client.listModels()`（`/models`）、`session.setModel()`（`/model`） |
| 文件操作 / Shell | runtime 内置工具（view/create/edit/glob/grep/bash…），由权限 + hooks 管控，**不重新实现** |
| 自定义工具 | `calculator`、`http_get`（白名单）、`search_web`（Tavily/Brave/SearXNG）、`browser_*`（Playwright） |
| MCP | `mcp.servers`（stdio/http），`${env:NAME}` 注入密钥，`tools.availableTools/excludedTools` 过滤 |
| 权限控制 | 交互式 `y/n/a`，拒绝规则、自动批准策略、`managedApprovalRequired`、非交互降级 |
| Hooks | `onPreToolUse` 审计 + 不可绕过的拒绝规则（失败即拒绝），失败指导，会话结束记录 |
| 中断 / 引导 | 回合中输入文本 = 引导（`mode: "immediate"`），`+文本` = 排队（`"enqueue"`），`/abort`、Ctrl+C |
| 日志 | 每会话一个 JSONL（`events.onEvent` 在 RPC 前注册），密钥字段脱敏，`/usage` 汇总 |
| 优雅退出 | abort → 关闭浏览器 → `session.disconnect()` → `client.stop()`（超时）→ `client.forceStop()` |

## 前置条件

- Node.js `^20.19.0 || >=22.12.0`（与 SDK 的 `engines` 一致）。
- 二选一的模型访问方式：
  - **GitHub 身份**：有 Copilot 订阅的账号。用 `copilot login` 登录过，或设置 `COPILOT_GITHUB_TOKEN` / `GH_TOKEN`
    （支持 `gho_` / `ghu_` / `github_pat_`，不支持 classic `ghp_`）。
  - **BYOK**：OpenAI / Azure OpenAI / Anthropic / Google / Ollama 等 OpenAI 兼容端点。
- 可选：Playwright + Chromium（浏览器工具），搜索 API Key（Tavily / Brave）或自建 SearXNG。

## 安装

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖，装一次即可；含对应平台的 @microsoft/copilot-sdk-<platform>（内含 copilot-runtime，>150 MB）
npm run browsers            # 可选：npx playwright install chromium
cp .env.example .env        # 按需填写
cp agent.config.example.json agent.config.json
npm run typecheck
npm test                    # 纯逻辑测试，不启动 runtime、不访问网络
```

## 运行

```bash
npm start                               # 交互模式；默认恢复上次用过的会话
npm start -- --new                      # 新会话
npm start -- --resume <session-id>      # 恢复指定会话
npm start -- -p "总结一下 README.md"      # 一次性模式：跑一个回合后退出（退出码 0/1）
npm start -- --non-interactive -p "..." # 不弹任何确认；需要人工确认的请求一律 user-not-available
npm start -- --connection stdio         # 用子进程 runtime 代替进程内 FFI
```

### GitHub 身份

```bash
copilot login            # 或：export COPILOT_GITHUB_TOKEN=github_pat_...
npm start
```

启动时会打印 `client.getAuthStatus()` 的结果；未认证会给出提示。

### BYOK

```bash
export BYOK_BASE_URL=https://api.openai.com/v1
export BYOK_MODEL=gpt-4.1
export BYOK_API_KEY=sk-...           # 只放环境变量，配置文件只写变量名
npm start -- --byok --new
```

BYOK 会话的 provider 配置（含 Key）**不会被 runtime 持久化**，本原型在每次 `resumeSession` 时都重新传入。
Azure 用 `type: "azure"` + `azureApiVersion`；Ollama 用 `http://localhost:11434/v1` 且可不设 Key。

### 离线 mock 模型（无需任何凭据）

配合本手册的 [`examples/offline-mock-llm`](../offline-mock-llm)（脚本化的 OpenAI 兼容服务，默认 `127.0.0.1:18080`）：

```bash
# 终端 1
cd ../offline-mock-llm && npm run mock
# 终端 2
BYOK_BASE_URL=http://127.0.0.1:18080/v1 BYOK_MODEL=mock-model BYOK_API_KEY=dummy npm start -- --byok --new
you › hello              # mock 回复 "pong"
you › BASH run echo      # mock 调用内置 bash → 本原型弹出 shell 权限确认 → y → "Tool said: hello-from-bash…"
```

## 交互命令

| 命令 | 说明 |
|---|---|
| `/help` | 命令列表 |
| `/model [id] [effort]` | 无参数显示当前模型（`session.rpc.model.getCurrent()`）；有参数调用 `session.setModel()` |
| `/models` | `client.listModels()`（BYOK 模式由 `models.onListModels` 提供） |
| `/tools` | `session.rpc.tools.getCurrentMetadata()`，按 builtin / mcp / custom 分组 |
| `/usage` | 本地事件汇总 + `session.rpc.usage.getMetrics()`（实验性） |
| `/sessions [all]` | `client.listSessions()`；默认只显示本应用创建的会话 |
| `/resume <#n|id>` `/new` | 切换会话（先 `disconnect` 当前会话） |
| `/reasoning [on|off]` | 显示/隐藏推理流 |
| `/permissions [reset]` | 查看/清空“本会话始终允许”的规则 |
| `/abort` | 中止当前回合（`session.abort()`） |
| `/quit` | 优雅退出（也可 Ctrl+D；Ctrl+C 第一次中止回合、第二次退出） |

回合进行中：直接输入文本 = 引导当前回合（`send({ mode: "immediate" })`），以 `+` 开头 = 排队到本回合之后（`"enqueue"`）。

## 配置要点（`agent.config.json`）

- `mode`：`"coding-agent"`（默认，CLI 同款默认值，单用户本机）或 `"empty"`（需要 `runtime.baseDirectory` 与 `tools.available`）。
- `runtime.connection`：`default`（遵循 `COPILOT_SDK_DEFAULT_CONNECTION`，默认进程内）/`inprocess`/`stdio`/`tcp`。
  `tcp` 连接已运行的 `copilot-runtime --server`，此时不能设置 `baseDirectory`、`logLevel` 和 GitHub 认证选项。
- `runtime.baseDirectory`：隔离的 `COPILOT_HOME`。默认 `~/.copilot` 与 Copilot CLI 共用会话存储。
- `tools.available` / `tools.excluded`：`builtin:*`、`mcp:<server>-<tool>`、`custom:<name>` 或裸名；过滤**不等于**授权。
- `permissions.*`：自动批准策略与拒绝正则（shell / write / read / url / mcp）。
- `hooks.denyTools`（glob）与 `hooks.protectedPaths`：在 `onPreToolUse` 中强制执行，覆盖“本会话始终允许”。
- `http.allowedHosts`、`browser.allowedHosts`：`example.com`（精确）、`*.example.com`（仅子域）、`*`（任意公网主机）；
  默认拒绝回环/私网地址（SSRF 防护，存在 DNS rebinding 的 TOCTOU 局限）。
- `mcp.servers.<key>`：SDK 的 MCP 配置 + 本地 `enabled` 开关；`env` / `headers` 中用 `${env:NAME}` 引用密钥。

## 产物目录

```
.agent/
  state.json                # 上次会话、历史（只自动恢复已处理过消息的会话）
  logs/agent.jsonl          # 应用级日志（启动/退出/致命错误）
  logs/<sessionId>.jsonl    # 会话事件 + 权限决策 + hook 审计（默认不记录 delta 事件）
  screenshots/<sessionId>/  # browser_screenshot 输出
```

## 安全说明

- 拒绝规则是“护栏”而不是沙箱；处理不可信输入时请结合 runtime 的 sandbox 配置、容器或独立账号运行。
- 网页、搜索结果、MCP 返回都按“不可信数据”处理（工具结果中带有提示）。
- 日志会对 `apiKey/token/authorization/...` 等字段名脱敏，但正文内容仍可能包含敏感信息，请妥善保管 `.agent/`。
