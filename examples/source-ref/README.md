# source-ref 示例（对应 17-source-reference.md 17.7.3 / 17.7.4）

- `rpc-tap.js` + `use-rpc-tap.ts`：调试用 JSON-RPC 抓包。SDK 对以 `.js` 结尾的 runtime 路径会用 node 运行（client.ts startCLIServer），tap 再启动真正的 runtime（`COPILOT_TAP_TARGET`）并把双向字节流写入 `COPILOT_TAP_LOG`。
  - 已用回显型伪 runtime 做过机械测试；未对真实 v2 runtime 测试。
  - 日志含完整载荷（可能包括 BYOK apiKey、连接令牌、工具参数），仅限本地调试，用后删除。
- `log-model-requests.ts`：通过实验性 `models.requestHandler`（`CopilotRequestHandler` 子类）记录 runtime 发出的模型层 HTTP 请求元数据。

TypeScript 文件已在固定源码上 `tsc --noEmit`（strict）通过。
