# examples/benchmark — Copilot SDK v2 并发基准（方法论配套脚本）

> **重要声明**：本脚本输出的所有数字只描述**你当前这台机器、这个 runtime 构建、这个 provider 与这组参数**，
> 不是 Microsoft / GitHub 发布的官方性能指标，也不能直接外推到其他环境。官方文档没有给出任何
> QPS、延迟或单 runtime 可承载 session 数的数字（见 `../../14-performance-deployment.md` 的 Unknown 项）。

本目录是 `14-performance-deployment.md`「Benchmark 方法论」一节的可运行配套：

| 文件 | 作用 |
|---|---|
| `src/mock-llm.mjs` | 离线 OpenAI 兼容 Chat Completions mock（改编自研究阶段的 Mock 服务，整理版见 [`../runtime-probe/mock-llm.mjs`](../runtime-probe/mock-llm.mjs)），可配置首包延迟、逐块延迟、输出块数、抖动和注入 429 失败率；不写磁盘；`GET /stats` 返回最大并发请求数等计数 |
| `src/bench.ts` | 用一个 `CopilotClient` 启动 N 个 session（最多 C 个并发），每个 session 跑 T 轮，测量各项延迟、错误与内存 |

## 测什么

| 指标 | 精确定义 |
|---|---|
| `clientStart` | `await client.start()` 的耗时：runtime 启动（spawn 子进程或加载 `runtime.node`）+ `connect` 协议握手 |
| `sessionCreate` | `await client.createSession(...)` 的耗时（含 SDK 侧注册、`session.create` RPC、empty 模式下的 `session.options.update` 补丁） |
| `timeToFirstDelta` | 从调用 `sendAndWait` 到收到该轮第一个 `assistant.message_delta` 或 `assistant.tool_call_delta` 事件（需 `events.streaming: true`，脚本已开启） |
| `turn` | `sendAndWait` 从调用到返回的耗时（包含所有模型调用、工具调用、权限往返，直到该消息完成） |
| `toolRoundTrip` | 仅 `--tool`：`tool.execution_start(bench_echo)` 到随后第一个 `tool.execution_complete` 的耗时（含权限请求往返、SDK handler 执行、`handlePendingToolCall` 回传） |
| `sessionDisconnect` / `clientStop` | `session.disconnect()` 与 `client.stop()` 的耗时 |
| `turnsPerSecond` | 成功轮次数 / 墙钟时间 |
| `errors.*` | `createSession`/`sendAndWait` 抛出的异常、`session.error` 事件、`client.stop()` 返回的错误数组 |
| `memoryMiB.runtimeTree*` | runtime 进程树 RSS：`stdio` 模式下是本进程的子进程树（排除 mock），即 `copilot-runtime` 及其派生的 shell/MCP 子进程；`inprocess` 模式下是本进程 RSS（原生 runtime 就在本进程内）+ 子进程；`tcp` 模式需 `--runtime-pid` |
| `runtimeProcessHighWaterMark` | 仅 Linux + `stdio`：runtime 进程 `/proc/<pid>/status` 的 `VmHWM`（内核记录的峰值 RSS） |
| `sdkProcessPeak` | 本 Node 进程 `process.memoryUsage().rss` 的采样峰值 |
| `eventLoopDelayMs` | `perf_hooks.monitorEventLoopDelay` 统计的本进程事件循环延迟；配合 `--tool-cpu-ms` 可观察 CPU 密集型工具 handler 对整个客户端的阻塞 |

## 前提

- Node.js `^20.19.0 || >=22.12.0`（与 `@microsoft/copilot-sdk` 的 `engines` 一致）。
- 在仓库根目录执行一次 `npm install`（所有示例共用一份依赖）：会安装 `@microsoft/copilot-sdk@2.0.3-preview.5` 以及对应平台的 runtime 可选依赖包（每个平台包 >150 MB，内含 `copilot-runtime` 与 `runtime.node`）。
- 默认 provider 是本地 mock，**不需要任何 GitHub 账号或模型 API key，也不产生费用**。

## 快速开始

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖，装一次即可
# 8 个 session，4 个并发，每个 3 轮，SDK 自己 spawn 一个 stdio runtime 子进程
npm run bench -- --sessions 8 --concurrency 4 --turns 3
# 带一次自定义工具往返
npm run bench:tool -- --sessions 8 --concurrency 4
# 机器可读输出
npm run bench -- --sessions 16 --concurrency 8 --json --out result.json
```

## 参数

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--sessions N` | 4 | session 总数 |
| `--concurrency C` | =N | 同时在跑的 session 数上限（简单 worker 池） |
| `--turns T` | 2 | 每个 session 的轮数 |
| `--prompt TEXT` | 一句短提示 | 每轮的 prompt |
| `--tool` | off | 注册 `bench_echo` 自定义工具；第一轮 prompt 末尾追加 `[[tool:bench_echo]]`，mock 看到该标记会发起一次工具调用 |
| `--tool-cpu-ms MS` | 0 | 让 `bench_echo` handler 同步忙等 MS 毫秒，用来演示阻塞事件循环的后果 |
| `--transport stdio\|inprocess\|tcp` | stdio | `stdio` = `RuntimeConnection.forSpawnedStdio`（可测子进程 PID 的 RSS）；`inprocess` = `forInProcess`；`tcp` = `forTcp` 附着到已运行的 `copilot-runtime --server` |
| `--tcp HOST:PORT` | — | `tcp` 模式必填；若 server 设置了 `COPILOT_CONNECTION_TOKEN`，脚本从同名环境变量读取并传给 `connectionToken` |
| `--runtime-pid PID` | — | `tcp` 模式下用于采样 runtime RSS |
| `--runtime-path PATH` | 内置 | 指定 `copilot-runtime` 可执行文件（否则用 SDK 平台包内置的，或 `COPILOT_CLI_PATH`） |
| `--provider mock\|openai` | mock | `openai` = 任意 OpenAI 兼容端点，读取 `BENCH_BASE_URL`（必填）、`BENCH_API_KEY`、`BENCH_MODEL` |
| `--model ID` | `mock-model` / `BENCH_MODEL` | 发给 provider 的 wire model；BYOK 注册为 `bench/<id>`（非法字符替换为 `_`，原值放进 `wireModel`） |
| `--wire-api completions\|responses` | completions | mock 只实现 Chat Completions |
| `--mock-ttfb-ms` | 300 | mock 首个 SSE 块之前的人工延迟 |
| `--mock-chunk-delay-ms` | 20 | mock 每个内容块之间的延迟 |
| `--mock-chunks` | 20 | mock 文本回复的块数 |
| `--mock-jitter-ms` | 0 | 叠加在首包延迟上的随机抖动上限 |
| `--mock-fail-rate` | 0 | 0–1，按概率返回 HTTP 429（`retry-after: 1`），用于观察错误路径 |
| `--turn-timeout-ms` | 120000 | `sendAndWait` 超时（超时只停止等待，不会中止 runtime 中的工作） |
| `--sample-ms` | 500 | RSS 采样间隔（采样本身会占用本进程事件循环，过小会干扰延迟测量） |
| `--json` / `--out FILE` | — | 输出 JSON / 写入文件 |
| `--keep-home` | off | 保留 `./.bench-home/<runId>`（runtime 的 `baseDirectory`，内含 session-state）与已持久化的 session |

脚本以 `mode: "empty"` 创建客户端（`baseDirectory` 指向 `./.bench-home/<runId>`，不使用 `/tmp`），每个 session：

- `github: { capi: { enabled: false } }` + `inference.providers/models`（BYOK，`model: "bench/<id>"`）；
- `tools.availableTools` 为 `[]` 或 `["custom:bench_echo"]`（empty 模式要求显式声明）；
- `permissions.onRequest` 只批准 `bench_echo`，其余一律 `reject`；
- 结束时 `disconnect()`，默认再 `deleteSession()` 并删除 `.bench-home/<runId>`。

## 建议的实验矩阵

一次只改变一个变量，每个组合至少重复 3–5 次，报告中位数与离散度：

1. **并发扩展**：固定 `--sessions 32`，`--concurrency` 取 1/2/4/8/16/32，观察 `turn` p50/p99、`runtimeTreePeak`、mock `maxInFlight`。
2. **Transport 对比**：同参数分别跑 `--transport stdio` 与 `--transport inprocess`（in-process 下 RSS 含 Node 堆，不可与 stdio 的子进程 RSS 直接相减）。
3. **工具阻塞**：`--tool --tool-cpu-ms 0/50/200`，观察 `eventLoopDelayMs.p99` 与其他 session 的 `timeToFirstDelta` 变化。
4. **Provider 延迟敏感度**：`--mock-ttfb-ms 50/300/1500`，确认 SDK/runtime 自身开销在总延迟中的占比。
5. **错误路径**：`--mock-fail-rate 0.1`，观察 `session.error` 事件、重试与 `turnsFailed`。
6. **共享 runtime**：先 `copilot-runtime --server --port 4321`，再用多个 bench 进程 `--transport tcp --tcp 127.0.0.1:4321 --runtime-pid <pid>` 同时压测，模拟多客户端共享一个多租户 runtime。

每次运行请同时记录：`environment`（Node 版本、OS、CPU 数、内存、`runtimeVersion`）、完整 `config`、机器上的其他负载。

## 输出格式（示意，数值为占位符）

```text
Environment-specific measurement of this machine, runtime build, provider and settings; not an official SDK figure.

environment: {"node":"v22.x","platform":"linux ... x64","cpus":<n>,"totalMemMiB":<n>,"runtimeVersion":"<version>"}
metric (ms)        n    mean   p50    p90    p99    max
clientStart        1    <ms>   -      -      -      -
sessionCreate      <n>  <ms>   <ms>   <ms>   <ms>   <ms>
timeToFirstDelta   <n>  <ms>   ...
turn               <n>  <ms>   ...
toolRoundTrip      0    -      -      -      -      -
sessionDisconnect  <n>  <ms>   ...
clientStop         1    <ms>   -      -      -      -
wall               1    <ms>   -      -      -      -

throughput: {"turnsOk":<n>,"turnsFailed":<n>,"turnsPerSecond":<n>}
memory (MiB): {"runtimeTreeBaseline":<n>,"runtimeTreePeak":<n>,"runtimeProcessHighWaterMark":<n>,"sdkProcessPeak":<n>,"samples":<n>}
event-loop delay (ms): {"p50":<n>,"p99":<n>,"max":<n>}
```

## 验证状态与局限

- `src/bench.ts` 已对固定提交 `bfdaceb1` 的 SDK 源码做过 TypeScript 类型检查（无错误）；`src/mock-llm.mjs` 已在本地用 Node `fetch` 实测过流式、工具调用、`/responses` 404、注入 429 与 `/stats`。
- **端到端运行未在编写环境中执行**：v2 SDK 只接受 protocol 4 的 runtime（随 `@microsoft/copilot-sdk` 平台包分发），编写环境只有 protocol 3 的 runtime 1.0.95 且无法访问 npm registry。因此 runtime 侧的具体行为（例如 empty 模式下的事件序列、删除 session 的耗时）以你实际运行为准。
- RSS 是采样值，可能漏掉两次采样之间的瞬时峰值；Linux 下的 `VmHWM` 只覆盖 runtime 主进程本身，不含子进程。Windows 下只报告本进程 RSS。
- mock 的 token 计数是粗略估算，不代表任何真实计费；mock 只模拟 Chat Completions。
- 对真实 provider（`--provider openai`）压测会产生真实费用并触发真实限流，请先用小参数试跑。
