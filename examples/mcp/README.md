# 示例：在 Copilot SDK 中使用 MCP Server

> 对应章节：[10-mcp-custom-tools.md §8.1](../../10-mcp-custom-tools.md)。
> SDK 版本：`@microsoft/copilot-sdk@2.0.3-preview.5`（固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`）。

| 文件 | 演示点 |
|---|---|
| `mcp-server/echo-server.mjs` | 零依赖的 stdio MCP server（逐行 JSON-RPC 2.0）：`initialize`、`tools/list`、`tools/call`、`ping`；工具 `echo`/`now`/`whoami`/`fail`；`whoami` 回显 `COPILOT_AGENT_SESSION_ID` 与请求 `_meta`；日志只写 stderr |
| `src/stdio-client.ts` | `mcp.servers` stdio 配置；`ToolSet.addMcp("echo-echo")` 等精确过滤；`session.rpc.mcp.startServer/listTools`；`session.mcp_server_status_changed` 等事件；`kind: "mcp"` 权限；`onPreMcpToolCall` 注入 `_meta`；`clientTurnId`；`diagnostics` 读取 |
| `src/remote-http.ts` | `type: "http"` 远程 server；从环境变量构造 `headers`；`mcp.onAuthRequest` 的 host-managed OAuth 草图（origin 校验、`runtimeRefresh` 交还、取消）；`oauthTokenStorage: "in-memory"`；只批准 `readOnly` 的 MCP 工具 |
| `src/agent-scoped-mcp.ts` | `CustomAgentConfig.mcpServers`：只属于某个 custom agent 的 MCP server；`AGENT_MODE=selected` 时用 `agents.selected` 直接激活该 agent |

## 运行

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖，装一次即可
npm run build
npm run stdio                                   # 本地 stdio server
REMOTE_MCP_URL=https://mcp.example.com/mcp npm run remote
AGENT_MODE=selected npm run agent
```

先单独验证 server（官方调试指南推荐先脱离 SDK 测试 server）：

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"echo","arguments":{"text":"hi"}}}' \
  | node mcp-server/echo-server.mjs
```

## 已观察到的运行时行为（runtime 1.0.95 / protocol 3，离线 mock 模型；v2 runtime 1.0.116-5 可能不同）

- 模型看到的工具名是 `<server>-<tool>`（例如 `echo-echo`、`echo-whoami`）；MCP 调用由 runtime 执行，不产生 `external_tool.*` 事件。
- 首次发送消息时才启动 server（`session.mcp_server_status_changed` pending → connected → `session.mcp_servers_loaded`），runtime 会把 `tools/list` 结果缓存到 `$HOME/.cache/copilot/mcp-tools/`。
- 带 `readOnlyHint: true` 注解的工具**没有**触发权限请求；去掉注解后触发 `permission.requested`，`kind: "mcp"`，`toolName` 为 `echo-echo` 这样的 wire 名，`readOnly: false`。
- `onPreMcpToolCall` 返回的 `metaToUse` 原样到达 server（server 还收到 runtime 加的 `progressToken`）；1.0.95 的 hook 输入 `_meta` 为 `null`，也没有发送文档中的 `com.github.copilot/toolCallId`。
- server 设置 `isError: true` → `tool.execution_complete.success = false`，错误文本 `MCP server 'echo': ...` 会交给模型。
- runtime 为 stdio server 设置的 `COPILOT_AGENT_SESSION_ID` 等于 session ID。

## 验证状态

- `src/*.ts` 已用 TypeScript 5.8.3（strict）对固定 Commit 的 SDK 源码类型检查通过。
- `echo-server.mjs` 已用 stdin 手动协议测试，并在本书的离线 Probe（probe6/probe7，runtime 1.0.95）中被 runtime 实际加载和调用。
- 三个客户端脚本未对 v2 runtime 做端到端运行（研究环境没有 protocol 4 runtime 和 Copilot 认证）。
