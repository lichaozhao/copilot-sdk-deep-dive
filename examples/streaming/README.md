# examples/streaming — 流式输出、取消、事件记录与 OpenTelemetry

配套章节：[05-session-context.md](../../05-session-context.md)（§3.3 Streaming）与 [15-observability.md](../../15-observability.md)。

本示例基于固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`（`@microsoft/copilot-sdk@2.0.3-preview.5`，Runtime `1.0.116-5`，协议 4）的 v2 API 编写，只使用 v2 选项形态（`mode`、`runtime`、`events.*`、`permissions.*`、`tools.*`、`observability.*`）。

## 文件

| 文件 | 作用 | 演示的 SDK 机制 |
|---|---|---|
| `src/stream-chat.ts` | 交互式流式 REPL | `events.streaming`、`events.onEvent`、`assistant.message_delta` 渲染、`session.abort()`（Ctrl+C）、`mode: "immediate"`（`/steer`）与 `mode: "enqueue"`（忙碌时输入）、`invocation.reportProgress` → `tool.execution_progress`、`invocation.signal` 取消、`--resume` 时重新提供 handler |
| `src/event-iterator.ts` | `SessionEventStream`：把 `session.on` 的推模型适配成 `for await` 的拉模型，带有界缓冲区；`streamTurn()`：按 messageId 关联一轮请求 | SDK 无背压 → 自带缓冲与丢弃策略（默认优先丢弃最旧的 ephemeral 事件）；终止事件永不丢弃；`AbortSignal` 结束迭代 |
| `src/event-recorder.ts` | `EventRecorder`：JSONL 落盘 + Token 用量聚合 + 工具调用时间线 | `assistant.usage`、`session.usage_info`、`session.compaction_complete`、`session.usage_checkpoint`、`tool.execution_*`、`external_tool.requested`、`permission.completed`、`session.error`、`model.call_failure` |
| `src/otel.ts` | Runtime OTel 导出 + 应用侧 trace 关联 | `observability.telemetry`（OTLP HTTP 或 JSONL 文件）、`observability.onGetTraceContext`、`ToolInvocation.traceparent/tracestate`、hook 输入中的 `traceparent` |

## 运行

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖；@opentelemetry/api 在其中是 optionalDependencies，缺失也能运行
npm run chat           # 交互式 REPL（默认进程内 runtime；需要已登录的 GitHub Copilot 身份）
npm run chat -- --resume-last          # 恢复最近一次会话
npm run chat -- --resume <sessionId>   # 恢复指定会话
npm run otel           # 无 OTEL_EXPORTER_OTLP_ENDPOINT 时写 ./copilot-otel.jsonl
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npm run otel   # 发送到本地 collector / Jaeger
```

REPL 命令：`/steer <text>`（插话转向当前轮）、`/abort`、`/usage`（本地聚合）、`/metrics`（实验性 `session.rpc.usage.getMetrics()`）、`/exit`。忙碌时直接输入的内容会以 `mode: "enqueue"` 排队。Ctrl+C：忙碌时中止当前轮，空闲时 1.5 秒内连按两次退出。

环境变量：

| 变量 | 作用 |
|---|---|
| `COPILOT_LOG_LEVEL` | 传给 `observability.logLevel`（`none`/`error`/`warning`/`info`/`debug`/`all`） |
| `STREAM_CHAT_ALLOW_ALL=1` | 放开 shell/write/mcp 等权限；默认只放行 `read`、`url`、`custom-tool` |
| `STREAM_CHAT_EVENTS` | JSONL 事件文件路径（默认 `./stream-chat-events.jsonl`） |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `otel.ts` 使用 OTLP/HTTP 导出（`http/protobuf`） |
| `COPILOT_OTEL_CAPTURE_CONTENT=true` | `otel.ts` 打开内容采集（提示词、回复、工具参数）；仅在可信环境中使用 |

## 设计要点

1. **先订阅，后发送。** `SessionEventStream` 在构造时就调用 `session.on(...)`；`streamTurn()` 先创建流再 `send()`，`send()` 返回前到达的事件进入缓冲区。会话创建期间的事件（如 `session.start`）只能用 `events.onEvent` 捕获——SDK 在 `session.create` RPC 之前注册它。
2. **没有背压。** Runtime 推送 `session.event` 通知，SDK 同步分发给所有监听器，不等待也不反馈。慢消费者必须自己缓冲并选择丢弃策略；delta 事件可丢（最终 `assistant.message` 含完整内容），终止事件（`session.idle`）不可丢。
3. **监听器必须同步且不抛异常。** SDK 只吞掉同步异常；`async` 监听器的 rejection 会成为 `unhandledRejection`（Node 默认会终止进程）。示例中的监听器都是同步函数，异步工作放在 `for await` 循环或带 `.catch()` 的 Promise 里。
4. **取消要显式。** `sendAndWait` 超时不会中止 runtime 中的工作；需要调用 `session.abort()`。工具 handler 通过 `invocation.signal` 感知取消（runtime 完成该请求或会话断开时触发）。
5. **恢复会话要重新提供 handler。** 工具 handler、权限 handler、hooks、`events.onEvent` 都只存在于本进程；`--resume` 时同一份 `SessionOptionsBase` 会再次传给 `resumeSession`。
6. **事件里有敏感数据。** JSONL 记录器默认截断超长字符串、跳过高频 delta；生产环境请提供 `redact`，并按租户隔离存储。

## 验证状态

- 4 个 `.ts` 文件已用固定 Commit 的 SDK 源码做 `tsc --noEmit` 类型检查（`strict`；分别在 `moduleResolution: "bundler"` 与本项目 `tsconfig.json` 所用的 `NodeNext` 两种配置下），`examples/` 下 0 错误（生成的 `rpc.ts` 以发布包 `dist/generated/rpc.js` 代替，因此 `session.rpc.*` 与部分生成类型在检查环境中是 `any`）。
- `event-iterator.ts` 与 `event-recorder.ts` 的缓冲、丢弃、终止、取消、聚合与 JSONL 逻辑，已用模拟会话（fake `on`/`send`）在 Node 24 下跑过单元测试。
- 与真实 runtime 的端到端运行**未在本研究环境执行**（无 npm registry 访问；本地 runtime 1.0.95 只支持协议 3）。事件顺序以 Runtime 1.0.95 探针结果为参照，见 05 章。
- `otel.ts` 没有在类型层面依赖 `@opentelemetry/api`（检查环境中没有该包）：文件内声明了最小本地接口 `OtelApiLike`，并在运行时动态 `import()`；未安装时退化为自己生成 W3C `traceparent`。
