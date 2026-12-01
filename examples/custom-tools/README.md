# 示例：自定义工具（Calculator / HTTP API / Playwright Browser）

> 对应章节：[10-mcp-custom-tools.md §8.2](../../10-mcp-custom-tools.md)、[06-tool-system.md §4.1](../../06-tool-system.md)。
> SDK 版本：`@microsoft/copilot-sdk@2.0.3-preview.5`（固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`）。

| 文件 | 演示点 |
|---|---|
| `src/calculator.ts` | 不使用 `eval`/`Function` 的安全表达式求值（tokenizer + 递归下降）；Zod 参数在 handler 内再次 `safeParse`；`skipPermission`/`idempotent`/`defer: "never"`；失败返回 `resultType: "failure"` |
| `src/http-api.ts` | Host allowlist + https-only + DNS 私网地址拦截（SSRF）+ 手动重定向逐跳校验 + `AbortSignal.any([invocation.signal, AbortSignal.timeout()])` + 响应大小上限 + `reportProgress` + 每个 host 由应用注入的凭据 |
| `src/browser-tool.ts` | 一个共享 Chromium、每个 Copilot session 一个 `BrowserContext`/`Page`；同一 session 的调用串行化；`context.route` 拦截非 allowlist 请求；截图通过 `binaryResultsForLlm` 返回 |
| `src/run.ts` | `ToolSet` 过滤（只开放少量内置工具 + 全部自定义工具）；`permissions.onRequest` 自动批准自定义工具、对 shell 逐条询问人工、读文件限定在工作目录；`onPreToolUse` 只做审计（不返回 `"allow"`） |

## 运行

```bash
(cd ../.. && npm install)   # 所有示例共用仓库根目录的一份依赖，装一次即可
npm run browsers        # 下载 Playwright Chromium（仅浏览器工具需要）
npm run build
npm start
```

认证：默认使用已登录的 GitHub Copilot 身份（`github.useLoggedInUser` 默认 `true`，也会读取 `COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN`）。
如需 BYOK，设置 `BYOK_BASE_URL`（OpenAI 兼容端点）、`BYOK_API_KEY` 与 `COPILOT_MODEL`；BYOK 模型的视觉能力未知时，截图不会转发给模型，可设置 `BYOK_VISION=1` 声明 `inference.capabilities.supports.vision`。

| 环境变量 | 作用 |
|---|---|
| `COPILOT_MODEL` | 模型 ID，默认 `gpt-5` |
| `ALLOWED_HOSTS` | `http_get` 与浏览器工具的 host allowlist（逗号分隔，支持 `*.example.com`），默认 `api.github.com,example.com` |
| `PROMPT` | 发送给 Agent 的提示词 |
| `GITHUB_API_TOKEN` | 可选；只会附加到发往 `api.github.com` 的请求，模型看不到 |
| `BYOK_BASE_URL` / `BYOK_API_KEY` / `BYOK_VISION` | 可选 BYOK 配置 |

## 验证状态

- 全部 `.ts` 文件已用 TypeScript 5.8.3（strict）对固定 Commit 的 SDK 源码做类型检查，无错误。
- `calculator.ts` 的求值器与 `http-api.ts` 的 URL 策略/重定向/大小上限/超时逻辑已在本地 Node 中单独运行验证。
- `browser-tool.ts` 仅通过类型检查：研究环境没有安装 Playwright 浏览器，未做端到端运行。
- 与 v2 runtime（protocol 4）的端到端运行未执行（研究环境只有 runtime 1.0.95 / protocol 3）。

## 安全提示

- SDK 不会用 Zod 校验模型传来的参数（handler 收到的是原始 `arguments`），runtime 1.0.95 也未按 JSON Schema 拒绝错误类型的参数，因此每个 handler 都先 `safeParse`。
- handler 抛出异常时模型只会看到 `Tool execution failed`；需要模型自我纠错的错误一律返回 `{ resultType: "failure", textResultForLlm }`。
- DNS 校验与 `fetch()` 实际连接之间存在 DNS rebinding 窗口；生产环境请配合出口代理或 `permissions.sandbox` 网络策略。
- `skipPermission: true` 只用于纯函数（计算器）；有网络副作用的工具保留权限检查。
