# offline-mock-llm：无需任何凭据的完整 agent loop

用一个本地的 **OpenAI 兼容 mock 模型服务**代替真实 LLM，让 Copilot runtime 走完一次完整的"用户消息 → 模型 → 自定义工具 → 模型 → 最终回答"回路，并打印每个回合的事件序列与宿主回调时序。不需要 GitHub 账号、Copilot 订阅或任何 API key；mock 只用 Node 内置模块。

配合手册 [01-architecture.md §1.3.11](../../01-architecture.md)（逐跳源码追踪）与 [02-getting-started.md §2.2.7](../../02-getting-started.md) 阅读。

```text
┌──────────── 你的进程 ────────────┐        ┌────────── mock-llm (127.0.0.1:18080) ──────────┐
│ src/run.ts (CopilotClient v2)    │        │ POST */chat/completions  (stream / non-stream) │
│   ├─ 自定义工具 add(a,b)          │        │ GET  */models                                  │
│   └─ permissions.onRequest       │        │ 脚本化决策：                                     │
│        ▲  JSON-RPC (进程内/stdio) │        │   最后一条是 tool 结果 → "Tool said: <结果>"     │
│        ▼                         │  HTTP  │   用户消息含 ADD  → 调用 add {a:2,b:3}           │
│ Copilot runtime (BYOK provider) ─┼───────▶│   用户消息含 BASH → 调用 bash (echo)             │
└──────────────────────────────────┘        │   其他 → "pong"                                  │
                                            └────────────────────────────────────────────────┘
```

## 文件

| 文件 | 说明 |
|---|---|
| `src/mock-llm.ts` | mock 服务（改编自本研究探针使用的 `mockllm.mjs`）：SSE 流式与非流式两种 Chat Completions 响应、`stream_options.include_usage` 用量块、脚本化工具调用；可选 `MOCK_LOG_DIR` 把请求体落盘（包含 runtime 发出的完整 system prompt） |
| `src/run.ts` | v2 客户端：`mode: "coding-agent"`、`RuntimeConnection.forDefault({ baseDirectory })`、`github.useLoggedInUser: false`、BYOK provider 指向 mock、注册 `add` 工具、包装 `approveAll` 记录权限请求、`events.onEvent` 记录事件并按回合打印 |
| `package.json` / `tsconfig.json` | ESM + NodeNext；依赖（`@microsoft/copilot-sdk@2.0.3-preview.5` 精确锁定）统一在仓库根目录的 `package.json` 中 |

## 运行

```bash
(cd ../.. && npm install)   # 在仓库根目录安装一次（所有示例共用）；只有这一步需要访问 npm registry

# 终端 1：启动 mock（默认 http://127.0.0.1:18080/v1）
npm run mock

# 终端 2：运行客户端
npm start
```

可选环境变量：

| 变量 | 默认 | 作用 |
|---|---|---|
| `MOCK_PORT` | `18080` | mock 监听端口（只绑定 127.0.0.1） |
| `MOCK_LOG_DIR` | （不落盘） | 把每个请求体写成 `NNN-chat-completions.json` |
| `MOCK_BASE_URL` | `http://127.0.0.1:18080/v1` | 客户端使用的 provider `baseUrl` |
| `DEMO_HOME` | `./.demo-home` | runtime 的 `COPILOT_HOME`（会话状态、日志都在这里，不碰 `~/.copilot`） |
| `DEMO_WORKDIR` | `./.demo-work` | 会话工作目录 |
| `DEMO_BASH` | （空） | 设为 `1` 时额外跑一个内置 `bash` 工具回合（runtime 会真的执行 `echo hello-from-bash`） |
| `COPILOT_SDK_DEFAULT_CONNECTION` | （空 = 进程内） | 设为 `stdio` 改用子进程 runtime |

## 预期输出（示意）

mock 终端（**这部分已实测**，见下方"验证状态"）：

```text
mock-llm listening on http://127.0.0.1:18080/v1 (Ctrl+C to stop)
#1 POST /v1/chat/completions stream=true messages=2 tools=17 -> text "pong"
#2 POST /v1/chat/completions stream=true messages=4 tools=17 -> tool_call add
#3 POST /v1/chat/completions stream=true messages=6 tools=17 -> text "Tool said: 5"
```

客户端终端（按 runtime 1.0.95 的实测顺序、过滤为 v2 公共事件类型后的示意；`<…>` 为在本进程内执行的回调）：

```text
runtime version=1.0.116-5 protocol=4

=== session created: 0e6f…
=== prompt "hello" -> final "pong"
  session.start
  session.managed_settings_resolved
  pending_messages.modified ×2
  session.skills_loaded
  session.mcp_servers_loaded
  session.title_changed
  user.message
  session.tools_updated
  system.message
  assistant.turn_start
  session.usage_info
  assistant.streaming_delta
  assistant.message_start
  assistant.message_delta
  assistant.usage
  model.call_finished
  assistant.message("pong")
  assistant.turn_end
  assistant.idle
  session.idle

=== prompt "ADD 2 and 3 please" -> final "Tool said: 5"
  pending_messages.modified ×2
  session.mcp_servers_loaded
  user.message
  session.tools_updated
  system.message
  assistant.turn_start
  session.usage_info
  assistant.streaming_delta ×2
  assistant.tool_call_delta
  assistant.usage
  model.call_finished
  assistant.message(toolRequests=1)
  tool.execution_start(add)
    <permission handler kind=custom-tool>
  permission.requested(custom-tool)
  permission.completed
    <handler add(2, 3) toolCallId=call_mock2>
  external_tool.requested(add)
  external_tool.completed
  tool.execution_complete(success=true)
  session.usage_info
  assistant.turn_end
  assistant.turn_start
  …（第二次模型调用的流式事件）…
  assistant.message("Tool said: 5")
  assistant.turn_end
  assistant.idle
  session.idle
```

读这段输出时注意：

1. `<permission handler …>` 和 `<handler add …>` 分别出现在 `permission.requested`、`external_tool.requested` **之前**：SDK 先启动内部处理器，再把事件交给你的监听器（源码 `session.ts` 的 `_dispatchEvent` → `_handleBroadcastEvent`）。
2. 只有**自定义**工具会产生 `external_tool.*` 事件；`DEMO_BASH=1` 的内置 bash 回合只有 `tool.execution_start` → `permission.*`（kind=`shell`）→ `tool.shell_output` → `tool.execution_complete`。
3. 在 runtime 1.0.95 上，轨迹里还夹杂着 `model.turn_started`、`model.call_start`、`model.log`、`model.message`、`model.response`、`model.tool_execution` 等事件——它们是 **1.0.95 内部/旧版事件，v2 公共类型中不存在**，上面的示意已过滤；`run.ts` 会原样打印收到的一切，不要为这些类型编写处理逻辑。v2 事件全集见 [appendix-session-events.md](../../appendix-session-events.md)。

## 验证状态（请务必阅读）

- **同一流程已在本研究中实际执行过**：使用本机 Copilot CLI 1.0.95 自带的 runtime（协议 **3**）+ CLI 内置的协议 v3（v1 风格 API）SDK，探针脚本为研究工作区的 `probe/probe3.mjs`（配合 `probe/mockllm.mjs`）。此外，**本目录的 `src/mock-llm.ts` 本身**也与 runtime 1.0.95 + 同一 v1 风格 SDK 做了端到端联调：`"hello"` → `pong`，`"ADD 2 and 3 please"` → `Tool said: 5`，上面 mock 终端的三行日志即来自那次运行；runtime 请求中携带 17 个工具定义（16 个内置 + `add`），权限 kind 为 `custom-tool`，会话事件持久化在 `<COPILOT_HOME>/session-state/<id>/events.jsonl`。
- **v2 客户端 `src/run.ts` 只做了类型检查**：已针对固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1` 的 SDK 源码用 TypeScript 5.8.3（`strict`）检查，0 个错误；`src/mock-llm.ts` 同样通过检查。由于研究环境无法离线安装 v2 SDK（`2.0.3-preview.5`）及其协议 4 runtime，`run.ts` **没有**实际运行，客户端输出为示意。v2 runtime 1.0.116-5 下的事件集合与顺序可能不同。

## 安全说明与可调整项

- 本例使用 `mode: "coding-agent"` 以贴近探针配置，因此内置工具（bash、edit 等）对模型可见，且 `approveAll` 会批准它们。mock 只会脚本化地调用 `add` 与（可选的）`bash echo`。若要更严格的隔离，可改为 `mode: "empty"`（本例已设置 `baseDirectory`，满足其要求），并在会话中加入 `tools: { definitions: [add], availableTools: new ToolSet().addCustom("add") }`。
- 所有 runtime 状态写入 `DEMO_HOME`（默认 `./.demo-home`），可随时删除。
- mock 的局限：只实现 Chat Completions（`wireApi: "completions"`，不支持 Responses API）；用量数字固定；忽略 `model` 字段；决策只看关键字。
