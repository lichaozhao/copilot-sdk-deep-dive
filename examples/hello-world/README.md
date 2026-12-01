# hello-world：Copilot SDK v2 最小示例（Node.js / TypeScript）

配合手册 [02-getting-started.md](../../02-getting-started.md) 使用。两个入口：

| 文件 | 场景 | 需要的凭据 |
|---|---|---|
| `src/index.ts` | 默认传输（进程内 runtime）+ 已登录用户或环境变量 token；打印 runtime 版本、认证状态、事件类型与流式回答 | GitHub Copilot 账号（`copilot login` / `gh auth login` / `COPILOT_GITHUB_TOKEN`） |
| `src/byok.ts` | BYOK：把会话指向你自己的 OpenAI 兼容端点，完全不使用 GitHub 身份；演示 `await using` 自动清理 | 你的模型提供方（如 OpenAI、本地 Ollama） |

## 前置条件

- Node.js `^20.19.0 || >=22.12.0`（与 SDK 的 `engines` 一致）
- 支持的平台：Linux（glibc/musl）、macOS、Windows，x64 或 arm64
- 不需要安装 Copilot CLI（它只是登录方式之一）

## 安装

```bash
(cd ../.. && npm install)   # 在仓库根目录安装一次，所有示例共用
```

本仓库的所有示例共用根目录 `package.json` 中的**一份**依赖（npm workspaces），本目录的 `package.json` 只保留 `scripts`。注意：直接在本目录执行 `npm install` 不会安装这些共享依赖。会安装 `@microsoft/copilot-sdk@2.0.3-preview.5`，以及**一个**与本机匹配的平台包 `@microsoft/copilot-sdk-<platform>`（内含 runtime 1.0.116-5，约 215 MB；全部示例的依赖合计约 330 MB，只装一次）。不要使用 `--omit=optional`，也不要把别的平台上装好的 `node_modules` 直接拷过来。

想把本目录拷出去作为独立工程时，补上依赖即可：`npm install --save-exact @microsoft/copilot-sdk@2.0.3-preview.5 && npm install -D typescript@^5.8.3 tsx@^4.19.0 @types/node@^22.0.0`。

## 运行：已登录用户（`src/index.ts`）

```bash
# 认证任选其一
copilot login                 # 或 gh auth login
export COPILOT_GITHUB_TOKEN="<从安全存储读取，不要写进代码>"

npm start -- "What is 2 + 2?"          # tsx 直接运行
npm run build && npm run start:dist    # 或 tsc 编译后用 node 运行
```

可选环境变量：

| 变量 | 默认 | 作用 |
|---|---|---|
| `MODEL` | `auto` | 模型 id |
| `TIMEOUT_MS` | `120000` | `sendAndWait` 的等待超时（只停止等待，不中止 runtime 工作） |
| `COPILOT_SDK_DEFAULT_CONNECTION` | （空 = 进程内） | 设为 `stdio` 改用 SDK 管理的子进程 |
| `COPILOT_CLI_PATH` | （空） | 使用你自己提供的 runtime（需协议 4） |

PowerShell：`$env:COPILOT_GITHUB_TOKEN = "<token>"; npm start`

## 运行：BYOK（`src/byok.ts`）

```bash
export OPENAI_BASE_URL="https://api.openai.com/v1"     # Ollama: http://localhost:11434/v1
export OPENAI_API_KEY="<从安全存储读取>"                  # 本地模型可不设
export MODEL="gpt-4.1-mini"                              # Ollama 例：llama3.2
npm run byok -- "Say hello in five words."
```

`byok.ts` 设置了 client 级 `github.useLoggedInUser: false`（不使用钥匙串凭据，也忽略 GitHub token 环境变量）与会话级 `github.capi.enabled: false`，因此即使机器上登录了 GitHub 也不会被使用。

## 预期输出（示意）

`index.ts` 把诊断信息写到 stderr、回答写到 stdout：

```text
[runtime] version=1.0.116-5 protocol=4
[auth] your-login via user
[session] id=5b0d6c1e-…
[event] session.start
…
[event] user.message
[event] system.message
[event] assistant.turn_start
2 + 2 = 4.
[event] assistant.message
[event] assistant.turn_end
[event] assistant.idle
[event] session.idle
```

事件列表取自 Copilot CLI 1.0.95 自带 runtime 的实测顺序并过滤为 v2 公共事件类型；在 runtime 1.0.116-5 下实际事件集合、版本号与回答文本会有差异（详见手册 2.2.4）。

## 验证状态（请务必阅读）

- **类型检查：通过**。`src/index.ts` 与 `src/byok.ts` 已在研究环境中针对固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1` 的 SDK 源码用 TypeScript 5.8.3（`strict`）检查，0 个错误；并用反例确认检查器能拦截 v1 选项名、缺失的 `mode`、不存在的事件类型。
- **未实际运行**：研究环境无法从 npm 安装 `2.0.3-preview.5`，也没有协议 4 的 runtime，因此上面的输出是示意。首次在联网机器上运行时，若与示意不符，以实际输出为准。

## 常见问题

报错原文、原因与修复方法见手册 [02-getting-started.md §2.2.8](../../02-getting-started.md)。最常见的三个：

1. `Could not resolve @microsoft/copilot-sdk-<platform>…` → 在目标平台的仓库根目录重新 `npm install`。
2. `This session is not signed in.` → 先登录或设置 `COPILOT_GITHUB_TOKEN`，或改用 `npm run byok`。
3. `Timeout after …ms waiting for session.idle` → 增大 `TIMEOUT_MS`；确认已配置 `permissions.onRequest`（本例使用 `approveAll`，仅用于演示）。
