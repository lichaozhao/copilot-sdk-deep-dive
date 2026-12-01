# 示例：核心概念片段（第 03 章）

> 对应章节：[03-core-concepts.md](../../03-core-concepts.md)。
> SDK 版本：`@microsoft/copilot-sdk@2.0.3-preview.5`（固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`，runtime 1.0.116-5，SDK protocol 4）。

| 文件 | 演示点 | 章节 |
|---|---|---|
| `c01-client-mode.ts` | `mode: "coding-agent"` 与 `"empty"`、`RuntimeConnection`、客户端生命周期 | §3.1–§3.3、§3.6 |
| `c02-session-message-event.ts` | 创建会话、`send`/`sendAndWait`、类型化事件订阅 | §3.7、§3.9、§3.10 |
| `c03-streaming.ts` | `events.streaming` 与 `assistant.message_delta` / `assistant.reasoning_delta` | §3.11 |
| `c04-context.ts` | `systemMessage`、`instructions.*`、`filesystem.*`、`workingDirectory` | §3.12 |
| `c05-agents.ts` | `agents.definitions`（custom agents）、子代理事件、Fleet | §3.18 |
| `c06-skills.ts` | `skills.directories` / `skills.disabledSkills` 与 `SkillProvider` | §3.19 |
| `c07-ext-join.ts` | 扩展进程内的 `joinSession()`（v2 分组形状）+ `defineWorkflow` | §3.20、§3.24 |
| `c08-state-autopilot.ts` | `state.memory`、`state.infiniteSessions`、autopilot 模式与 `execution.autopilot` | §3.28–§3.30 |
| `c09-cloud-remote-auth.ts` | 会话级 `github.tokenProvider`、`cloud` 会话、`session.rpc.remote` | §3.5、§3.31 |
| `c10-plugins.ts` | 插件目录相关选项 | §3.20 |

## 验证方式

- 全部文件都用 `tsc --strict --noEmit` 做过类型检查，类型基准是固定 Commit 的 `nodejs/src`，检查结果为 0 个错误。
- `client.rpc.*` / `session.rpc.*` 的参数在检查环境里是 `any`（仓库镜像缺少生成的 `rpc.ts`），只验证了方法名存在。

## 运行与限制

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖，装一次即可
npm run typecheck
npx tsx c02-session-message-event.ts
```

- `c07-ext-join.ts` **不能**直接用 `tsx` 运行：`joinSession()` 只能在被 Copilot CLI/runtime 作为扩展拉起的子进程里工作（见 [03-core-concepts.md §3.20](../../03-core-concepts.md)）。
- `c09-cloud-remote-auth.ts` 中的 `declare function acquireUserToken(...)` 是占位符，需要接入你自己的身份系统；cloud 会话会消耗 GitHub 托管算力。
- 需要可用的 Copilot 身份（已登录用户或 `github.token`）；会创建会话、发送提示词的脚本会真实消耗模型调用。
