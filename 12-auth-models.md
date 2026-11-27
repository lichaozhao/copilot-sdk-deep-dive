# 12 · 认证、模型选择与 BYOK（Part 10）

> **版本基线**：`microsoft/copilot-sdk@bfdaceb1`（SDK `2.0.3-preview.5`，配套 runtime `1.0.116-5`，protocol 4）。
> 运行时行为证据来自本地 Copilot runtime **1.0.95（protocol 3）** 的离线探针，可能与 1.0.116-5 不同。
>
> **引用约定**：源码链接均指向固定提交；`rpc.js:N` 指已发布的 `@microsoft/copilot-sdk@2.0.3-preview.5 dist/generated/rpc.js` 第 N 行
> （[jsDelivr](https://cdn.jsdelivr.net/npm/@microsoft/copilot-sdk@2.0.3-preview.5/dist/generated/rpc.js)，镜像中缺少生成的 `rpc.ts`）；
> `CLI help <topic>` 指本地 Copilot **CLI 1.0.95** 的 `copilot help <topic>` 输出——**那是 CLI 的行为说明，不是 SDK 文档**；
> `CLI SDK typings` 指 CLI 1.0.95 安装包自带的 `copilot-sdk/generated/rpc.d.ts`（较旧，用来补全镜像中缺失的生成类型，字段可能已变化）。
> 证据标签：**Verified** / **Verified (Probe 1.0.95)** / **Verified (Artifact 1.0.95)** / **Documented** / **Inferred** / **Unknown** / **Unsupported**。

本章回答三个问题：

1. **谁在调用模型？**——GitHub 身份从哪里来、在哪一层生效（client 级 vs session 级）、如何轮换。
2. **调用哪个模型、走哪个 provider？**——Copilot API（CAPI）目录、BYOK 命名连接与模型行、选择 ID、能力覆盖。
3. **代价与边界是什么？**——计费/配额/限流信号、参数透传与请求拦截、GitHub 与 BYOK 的功能差异。

相关章节：运行时与传输见 `01-architecture.md`，会话选项见 `05-session-context.md`，工具与权限见 `06-tool-system.md` 与 `13-security-sandbox.md`，
Web 搜索的三种形态见 `07-web-search.md`，部署形态见 `14-performance-deployment.md`。

---

## 10.0 全景：三条彼此独立的“凭据通道”

SDK v2 把“身份”和“推理凭据”拆成了三条互不替代的通道。理解这一点是避免多租户串号、BYOK 误配的前提。

```mermaid
flowchart LR
    subgraph App["你的应用进程"]
        C["CopilotClient<br/>github.token / useLoggedInUser"]
        S1["Session A<br/>github.token 或 tokenProvider"]
        S2["Session B<br/>inference.providers（BYOK 凭据）"]
        CB["回调：tokenProvider /<br/>bearerTokenProvider / entra.tokenProvider"]
    end
    subgraph RT["Copilot runtime（进程内或子进程或独立 server）"]
        PID["进程级身份<br/>COPILOT_SDK_AUTH_TOKEN /<br/>env 令牌 / 已存 OAuth / gh"]
        SID["会话级 GitHub 身份<br/>(内容排除、模型路由、配额)"]
        PRV["BYOK 连接注册表<br/>(provider/id)"]
    end
    CAPI["Copilot API (CAPI)"]
    GH["GitHub API / GitHub MCP"]
    P["OpenAI / Azure / Anthropic /<br/>Google / Ollama ..."]
    C -- "env + --auth-token-env" --> PID
    S1 -- "session.create github.token /<br/>tokenProviderRegistrationId" --> SID
    S2 -- "session.create inference.providers<br/>(bearerTokenProvider 被剥离)" --> PRV
    RT -- "gitHubToken.getToken /<br/>providerToken.getToken" --> CB
    PID --> CAPI
    SID --> CAPI
    SID --> GH
    PRV --> P
```

| 通道 | 配置入口 | 作用域 | 何时生效 | 典型用途 | 证据 |
|---|---|---|---|---|---|
| ① 进程级 GitHub 身份 | `CopilotClientOptions.github.token` / `useLoggedInUser`；或 runtime 进程的环境变量、已存 OAuth、`gh` | SDK **拥有**的 runtime（in-process / spawned）；对 `forTcp` 附着的 runtime 无效 | runtime 启动时 | 单用户桌面应用、CI、服务账号 | **Verified** [`types.ts#L3784-L3811`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3784-L3811)、[`client.ts#L1220-L1241`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241) |
| ② 会话级 GitHub 身份 | `SessionOptionsBase.github.token` 或 `github.tokenProvider`（二选一） | 单个 session | `createSession` / `resumeSession`，之后按需刷新 | 多租户服务：每个会话以真实用户身份运行 | **Verified** [`types.ts#L4274-L4357`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4274-L4357) |
| ③ BYOK 推理凭据 | `SessionOptionsBase.inference.providers[]`（`apiKey` / `apiKeyCommand` / `bearerToken` / `bearerTokenProvider`） | 单个 session 的命名连接 | 每次出站模型请求 | 自带模型密钥、企业部署、本地模型 | **Verified** [`types.ts#L3893-L3921`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3893-L3921) |

两条关键结论：

- **BYOK 不会“关闭” GitHub 身份**：连接与 GitHub 身份共存，Copilot 模型是否可用由 `github.capi.enabled` 单独控制（**Verified** [`types.ts#L3177-L3186`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3177-L3186)；**Documented** [`docs/auth/byok.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/byok.md) 开篇）。`capi.enabled: false` 不会关闭 GitHub MCP server、不会抹掉会话的 GitHub 身份、也不会关闭 OpenTelemetry（**Documented** [`docs/v2-breaking-changes.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md) “CAPI policy and pass-through aliases”）。
- **client 级 token ≠ 会话身份**：client 级 token 认证的是 runtime 进程本身；会话级 token 决定内容排除、模型路由与配额检查所用的身份（**Verified** [`types.ts#L4298-L4308`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4298-L4308)）。

---

## 10.1 GitHub 登录用户（stored OAuth / `gh`）

**What**：默认认证方式。用户先用 `copilot` CLI 通过 GitHub OAuth device flow 登录，凭据存进系统 keychain，SDK 启动的 runtime 自动复用（**Documented** [`docs/auth/authenticate.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md) “GitHub signed-in user”）。

**Why**：桌面/开发场景零配置；与 Copilot CLI 共享登录态和会话目录（`~/.copilot`）。

**How**：什么都不传即可，`new CopilotClient({ mode: "coding-agent" })`。

**Internals**：

- `github.useLoggedInUser` 默认 `true`；**只要传了 `github.token`，默认值就变成 `false`**（**Verified** [`client.ts#L1350-L1353`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1350-L1353)；语义见 [`types.ts#L3792-L3799`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3792-L3799)：为 `true` 时 runtime 尝试已存 OAuth 或 `gh` CLI 凭据）。
- 为 `false` 时 SDK 给 runtime 追加 `--no-auto-login`：子进程路径见 [`client.ts#L4644-L4646`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4644-L4646)，进程内 FFI 路径见 [`client.ts#L4890-L4892`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4890-L4892)（**Verified**）。
- `mode: "empty"` 会给 runtime 设置 `COPILOT_DISABLE_KEYTAR=1`，源码注释说明原因是 keytar 读取进程级共享存储、不适合多租户，runtime 会退回到以 `COPILOT_HOME` 为作用域的文件凭据存储（**Verified**：环境变量设置 [`client.ts#L4585-L4591`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4585-L4591)；**Documented（源码注释）**：runtime 的回退行为）。

**Limitations**：

- 需要一次交互式登录，不适合无人值守服务器。
- 对 `RuntimeConnection.forTcp` 附着的 runtime，`github.useLoggedInUser` 与 `github.token` 都会被构造函数拒绝（“Cannot configure runtime startup options for an attached runtime”）（**Verified** [`client.ts#L1220-L1241`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241)）。
- 默认 in-process 宿主下，runtime 与你的应用同进程、同 OS 用户，它能读到该用户的 keychain/`gh` 凭据（**Inferred**，结合 [`README.md#L63`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L63)）。

**Best Practices**：只在“一个真人、一台机器”的场景使用；服务端一律显式 `useLoggedInUser: false`，避免意外继承运维人员的登录态。

**Example**：

```ts
import { CopilotClient } from "@microsoft/copilot-sdk";
const client = new CopilotClient({ mode: "coding-agent" }); // 默认：已登录用户
const auth = await client.getAuthStatus();                    // auth.getStatus
console.log(auth.isAuthenticated, auth.authType, auth.login);
```

**Source**：[`types.ts#L3784-L3811`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3784-L3811)、[`client.ts#L1343-L1362`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1343-L1362)、[`client.ts#L3933-L3940`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3933-L3940)。

---

## 10.2 环境变量令牌与认证优先级

**What**：runtime 会从**它自己的**环境变量读取 GitHub 令牌，优先级 `COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN`（**Documented** [`docs/auth/authenticate.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md) “Environment variables”）。

**完整优先级**（**Documented**，同文件 “Authentication priority”）：

| 顺序 | 来源 | 说明 |
|---|---|---|
| 1 | 显式 token | client 或 session 配置里直接传入的 GitHub token |
| 2 | Direct API token | `GITHUB_COPILOT_API_TOKEN` + `COPILOT_API_URL`（仅文档提及，SDK 类型中没有对应选项） |
| 3 | 环境变量令牌 | `COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN` |
| 4 | 已存 OAuth 凭据 | 先前 `copilot` CLI 登录 |
| 5 | GitHub CLI | `gh auth` 凭据 |

CLI 侧的补充说明（**Documented**，`CLI help environment` 第 15 行，**这是 CLI 行为**）：这三个变量优先于已存凭据；例外是 Codespaces 自动注入的 `GITHUB_TOKEN` 不会压过 `/login` 账号，显式导出的仍然优先。

**Internals（令牌从哪来）**：

- spawned 传输：子进程环境 = `RuntimeConnection.forSpawned*({ env })`，未提供则继承 `process.env`（**Verified** [`client.ts#L1326-L1329`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1326-L1329)、[`client.ts#L4545-L4547`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4547)）。
- in-process：runtime 收到宿主环境快照加类型化覆盖，**不修改**宿主环境（**Documented** [`docs/setup/in-process-runtime.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md) “Configure the runtime”；**Verified** 环境以 JSON 传入 `host_start`，[`ffiRuntimeHost.ts#L198-L228`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L198-L228)）。
- `forTcp`：令牌必须设在 runtime server 进程上（例如 `COPILOT_GITHUB_TOKEN`）（**Documented** [`docs/auth/server-to-server-tokens.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/server-to-server-tokens.md) 第 42、179 行）。

**Limitations / 陷阱**：

- **`useLoggedInUser: false` 会同时忽略环境变量令牌**，此时必须通过显式 `github.token` 传入（**Verified** [`types.ts#L3795-L3797`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3795-L3797)；**Documented** authenticate.md “Disabling auto-login”）。in-process 下宿主进程里的环境变量令牌同样被忽略（**Documented** server-to-server-tokens.md 第 179 行）。
- 支持的令牌前缀：`gho_`（OAuth 用户令牌）、`ghu_`（GitHub App 用户令牌）、`github_pat_`（细粒度 PAT）；**`ghp_` 经典 PAT 不受支持**（**Documented** authenticate.md “Supported token types”；[`docs/setup/github-oauth.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/github-oauth.md) “Supported token types”）。GitHub App 安装令牌 `ghs_` 用于服务器到服务器场景（见 10.5）。

**Best Practices**：CI 中优先 `COPILOT_GITHUB_TOKEN`（语义最明确）；服务端不要依赖环境变量隐式注入，改用显式 `github.token` + `useLoggedInUser: false`，便于审计“到底用了哪个身份”。

**Example**：零代码，导出变量即可：`COPILOT_GITHUB_TOKEN=... node app.js`（runtime 继承该环境）。

**Source**：authenticate.md；[`types.ts#L3792-L3799`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3792-L3799)。

---

## 10.3 Client 级 `github.token`：认证 runtime 进程

**What**：`new CopilotClient({ github: { token } })`。注释写明它是“owned-runtime GitHub authentication……not per-session identity”（**Verified** [`types.ts#L3784-L3791`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3784-L3791)）。

**Why**：服务账号、GitHub App 安装令牌、OAuth 用户令牌（“每用户一个 client”模式）都走这里。

**How / Internals**（**Verified**）：

1. 构造函数把 `github.token` 存为 `gitHubToken`，并把 `useLoggedInUser` 默认置为 `false`（[`client.ts#L1350-L1353`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1350-L1353)）。
2. `buildRuntimeEnv()` 把令牌写入子进程/宿主环境映射里的 `COPILOT_SDK_AUTH_TOKEN`（[`client.ts#L4573-L4575`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4573-L4575)）。
3. 启动参数只带**变量名** `--auth-token-env COPILOT_SDK_AUTH_TOKEN`，不带令牌本身（spawn：[`client.ts#L4640-L4643`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4640-L4643)；in-process：[`client.ts#L4887-L4889`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4887-L4889)）。因此令牌不会出现在 `ps` 的命令行里（**Inferred**），但同一 OS 用户仍可能读到子进程环境（例如 Linux `/proc/<pid>/environ`）（**Inferred**）。
4. 附着到 `forTcp` 时传 `github.token` 会直接抛错（[`client.ts#L1220-L1241`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241)）。

**Limitations**：

- 令牌生命周期由你负责；**轮换意味着重启**：子进程场景重启 SDK client，in-process 或独立 server 场景重启宿主 runtime（**Documented** server-to-server-tokens.md “Refresh tokens”）。
- 一个 client 只有一个进程级身份——多用户共享一个 client 时，不要用它承载用户身份（见 10.4）。

**Best Practices**：从密钥管理器读取后直接传入；不要同时依赖环境变量；配合 `getAuthStatus()` 在启动时自检（`authType` 取值见 10.8）。

**Example**（已在类型检查环境中通过）：

```ts
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

const installationToken = process.env.INSTALLATION_TOKEN;
if (!installationToken) throw new Error("INSTALLATION_TOKEN is required");

const client = new CopilotClient({
    mode: "coding-agent",
    // 子进程：令牌经 COPILOT_SDK_AUTH_TOKEN + --auth-token-env 传给 runtime
    runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: "./.copilot-home" }),
    github: {
        token: installationToken,
        useLoggedInUser: false, // 传 token 时本就默认 false；显式写出，绝不回退到 keychain/env/gh
    },
});

const status = await client.getAuthStatus();
console.log(status.isAuthenticated, status.authType, status.login, status.host);
await client.stop();
```

**Source**：[`client.ts#L4545-L4611`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4611)、[`client.ts#L4613-L4660`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4613-L4660)、[`client.ts#L4869-L4903`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4869-L4903)。

---

## 10.4 Session 级身份：`github.token` 与 `github.tokenProvider`（多租户）

**What**：每个 session 携带自己的 GitHub 身份。静态 `github.token` 会被 runtime 解析成完整身份（login、Copilot 计划、端点）并存到会话上；这个身份用于**内容排除、模型路由与配额检查**（**Verified** [`types.ts#L4298-L4308`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4298-L4308)）。`github.tokenProvider` 则按需获取短期凭据（[`types.ts#L4309-L4317`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4309-L4317)）。两者**互斥**：类型层面用 `never` 分支表达（[`types.ts#L4332-L4357`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4332-L4357)），运行时 `validateSessionCredentials` 再检查一次并抛出 “mutually exclusive”（[`client.ts#L2317-L2321`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2317-L2321)）（**Verified**）。

**Why**：一个共享 runtime（尤其是 `forTcp` 附着的多租户 server）上，不同会话必须以不同用户运行；官方多租户指南推荐优先使用可轮换的 provider，只有无需轮换时才用静态 token（**Documented** [`docs/setup/multi-tenancy.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/multi-tenancy.md) “Key SDK options”）。

**How / 契约**：

- 回调签名：`(args: { host, sessionId?, reason }) => { kind: "token", accessToken, expiresIn } | 取消`（**Verified** [`types.ts#L142-L167`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L142-L167)；结果类型来自生成的 rpc，字段名以 authenticate.md 示例为准）。
- `expiresIn` 是回调完成时剩余秒数；**runtime 校验之后必须仍剩一小时以上**，校验耗时也计入，所以刚好略大于 3600 的值可能被拒；生产 GitHub 令牌通常 8 小时（**Documented** authenticate.md “Rotating session-scoped GitHub tokens”；**Verified** 注释 [`types.ts#L155-L164`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L155-L164)）。
- `reason` 为 `initial`（create/resume 时）或 `refresh`。初次获取被取消、回调报错、返回无效、或令牌没有稳定账号身份 → **create/resume 失败，不会回退到环境身份**。会话建立后，runtime 在**每个消耗凭据的操作前**做异步预检，剩余 ≤1 小时才请求 `refresh`；空闲会话不会被刷新；没有后台定时器、没有 401/403 重放（**Documented** authenticate.md）。

**Internals（SDK 侧）**（**Verified**）：

```mermaid
sequenceDiagram
    participant App as 应用
    participant SDK as CopilotClient / CopilotSession
    participant RT as Copilot runtime
    App->>SDK: createSession({ github: { tokenProvider } })
    SDK->>SDK: registerGitHubTokenProvider() → registrationId = randomUUID()
    SDK->>RT: session.create { github.tokenProviderRegistrationId }
    RT->>SDK: gitHubToken.getToken { registrationId, host, sessionId?, reason:"initial" }
    SDK->>App: tokenProvider({ host, sessionId, reason })
    App-->>SDK: { kind:"token", accessToken, expiresIn }
    SDK-->>RT: token 结果
    RT-->>SDK: session.create 成功（身份已解析）
    Note over RT: 之后每次消耗凭据前预检；剩余 ≤ 1h 时
    RT->>SDK: gitHubToken.getToken { reason:"refresh" }
    App-->>RT: 新 token（经 SDK）
    Note over SDK: session.disconnect() / 连接关闭 / stop() → 注册项被删除
```

- 注册：[`client.ts#L1495-L1530`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1495-L1530)；回调分发 `acquireGitHubToken`：[`client.ts#L1479-L1493`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1479-L1493)；create 时注册与线上字段：[`client.ts#L2579-L2582`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2579-L2582)、[`client.ts#L2778-L2784`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2778-L2784)。
- 清理：会话断开时删除（[`client.ts#L2604-L2607`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2604-L2607)）；连接关闭（[`client.ts#L5369`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5369)）与 `stop()`（[`client.ts#L1831`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1831)）时全部清空。

**Limitations**：

- 回调活在**注册它的那个 SDK 进程**里。该 client 断开后，runtime 无法再刷新该会话的令牌；另一个 client `resumeSession` 时必须重新提供 `tokenProvider`（**Inferred**，依据上面的清理逻辑；resume 也会注册新的 provider，见 [`client.ts#L3061`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3061) 的同一校验路径）。
- GitHub App **安装令牌一小时过期**（**Documented** server-to-server-tokens.md 第 44 行），而 `tokenProvider` 要求校验后剩余 >1 小时——两者无法搭配；安装令牌只能走 client 级 token 并按时重启（**Inferred**）。
- `github.fetchManagedSettings: true` 的注释写明需要 `github.token`（未设则 runtime 预期 fail-closed 拒绝创建）（**Verified** [`types.ts#L4318-L4324`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4318-L4324)）；与 `tokenProvider` 组合是否被接受：**Unknown**。

**Best Practices**：会话 ID 带上租户/用户前缀并在你自己的数据库记录归属；`resumeSession`/`deleteSession` 前先做归属校验（**Documented** multi-tenancy.md “Pattern 2” 规则）；不要在多个用户间共享一个服务令牌，除非产品语义就是“服务账号”（同文件 “Per-session `github.token`”）。

**Example**（共享 runtime + 会话级可轮换身份，已类型检查）：

```ts
import { randomUUID } from "node:crypto";
import { CopilotClient, RuntimeConnection, ToolSet, BuiltInTools, type GitHubTokenProvider } from "@microsoft/copilot-sdk";

declare const tokenService: {
    acquire(userId: string, host: string, reason: string): Promise<{ value: string; secondsRemaining: number }>;
};

const client = new CopilotClient({
    mode: "empty",
    runtime: RuntimeConnection.forTcp("copilot-runtime.internal", 4321, {
        connectionToken: process.env.COPILOT_CONNECTION_TOKEN,
    }),
});

export async function openSessionFor(userId: string) {
    const tokenProvider: GitHubTokenProvider = async ({ host, reason }) => {
        const token = await tokenService.acquire(userId, host, reason);
        // runtime 校验后必须仍剩 1 小时以上
        return { kind: "token", accessToken: token.value, expiresIn: token.secondsRemaining };
    };
    return client.createSession({
        sessionId: `user-${userId}-${randomUUID()}`,
        model: "auto",
        github: { tokenProvider },
        tools: { availableTools: new ToolSet().addBuiltIn(BuiltInTools.Isolated) },
        permissions: { onRequest: () => ({ kind: "reject", feedback: "No host tools for tenants" }) },
    });
}
```

**Source**：[`types.ts#L4274-L4357`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4274-L4357)、authenticate.md、multi-tenancy.md。

---

## 10.5 服务器到服务器令牌（组织归属的自动化）

**What**：不使用任何个人令牌、把用量归属并计费到组织的自动化认证方式（**Documented** [`docs/auth/server-to-server-tokens.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/server-to-server-tokens.md)）。

| 场景 | 令牌 | 前置条件 | 生命周期 | 计费 |
|---|---|---|---|---|
| GitHub Actions | 内置 `GITHUB_TOKEN`，工作流 `permissions` 里授予 `copilot-requests: write` | 组织策略 “Allow use of Copilot CLI billed to the organization” 已开启；无需 GitHub App 或额外密钥 | Actions 作业期 | 组织 |
| 其他服务 / CI | GitHub App **安装令牌**（`ghs_`），App 具有组织权限 **Copilot Requests: Read-only**，铸造时请求 `organization_copilot_requests: read` | 组织已允许 GitHub App 安装令牌发起 Copilot 请求 | **1 小时** | 拥有该安装的组织 |

**How**：把 `ghs_` 令牌作为 client 级 `github.token` 传入并设 `useLoggedInUser: false`（10.3 的示例即此模式）；若是现成的 TCP runtime，则在 runtime 进程上设置 `COPILOT_GITHUB_TOKEN`（**Documented** 同文件第 42、179 行）。

**Limitations**：到期前需要重新铸造并**重启**对应的 client/runtime（“Refresh tokens”）；常见错误：`401`（过期/无效）、`403`（组织未启用安装令牌或缺少权限）、`no_account`/“Not authenticated”（令牌没有通过显式选项传入，而 `useLoggedInUser:false` 又忽略了环境变量）（同文件 “Troubleshooting”）。

**Best Practices**：把“铸造 → 启动 client → 55 分钟后滚动替换”做成进程级轮换（蓝绿替换 client，而不是在旧 client 上热替换）（**Inferred**）。

**Source**：server-to-server-tokens.md 全文。

---

## 10.6 GitHub OAuth App 流程（每个用户以自己的订阅调用）

**What**：你的应用作为 OAuth App / GitHub App 让用户授权，拿到用户访问令牌（`gho_`/`ghu_`）再交给 SDK；Copilot 请求以该用户身份发起、计入该用户订阅（**Documented** [`docs/setup/github-oauth.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/github-oauth.md) “How it works”）。

**How**（官方三步，意译）：① 在 GitHub 开发者设置里创建 OAuth App（或 GitHub App，后者权限更细，新项目推荐）；② 服务端用授权码向 `https://github.com/login/oauth/access_token` 换取令牌；③ 把令牌交给 SDK——要么“每用户一个 client”（client 级 `github.token`），要么“共享 runtime + 会话级 token”（`forTcp` 附着时只能用会话级）。

```ts
// 服务端：用授权码换取用户令牌（与 SDK 无关的标准 GitHub OAuth 步骤；client secret 来自环境变量）
export async function exchangeCode(code: string): Promise<string> {
    const res = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
            client_id: process.env.GITHUB_CLIENT_ID,
            client_secret: process.env.GITHUB_CLIENT_SECRET,
            code,
        }),
    });
    const data = (await res.json()) as { access_token?: string; error?: string };
    if (!data.access_token) throw new Error(`OAuth exchange failed: ${data.error ?? res.status}`);
    return data.access_token; // gho_… 或 ghu_…
}
```

**Internals / 企业场景**：用户的组织成员关系与企业身份随令牌带入；可在交给 SDK 前调用 `GET /user/orgs` 校验组织成员资格；EMU 用户流程相同，IP 限制、SAML SSO 等企业策略由 GitHub 端执行（**Documented** github-oauth.md “Enterprise and organization access”）。

**Limitations**：每个用户需要 Copilot 订阅；令牌存储、刷新与过期处理是应用的责任——SDK 只使用你给的令牌，不管理 OAuth 生命周期；受每用户的 Copilot 限流约束（**Documented** 同文件 “Token lifecycle”“Limitations”）。

**一处需要注意的文档张力**：github-oauth.md 的多用户示例使用 `mode: "coding-agent"`（“One client per user”），而 multi-tenancy.md 明确说“不要在共享服务器上使用 `coding-agent`”。两者并不完全矛盾（前者每用户独立 client，可配合 spawned 子进程隔离），但**只要这些 client 跑在同一台服务器上、能访问宿主文件系统，就应改用 `mode: "empty"` 并显式授予工具**（**Inferred**，依据 [`types.ts#L443-L455`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L443-L455) 对两种 mode 的注释）。

**Best Practices**：用 GitHub App（`ghu_`，可过期可刷新）而非长期 OAuth App 令牌；把刷新逻辑放在 `tokenProvider` 里（10.4），避免每次刷新都重建 client。

**Source**：github-oauth.md；authenticate.md “GitHub OAuth App”。

---

## 10.7 Microsoft Entra（实验性）

**What**：`CopilotClientOptions.entra` 声明宿主应用的 Entra 应用注册，供该 client 的所有会话共享；内置的 Entra 登录与令牌续期需要它，其他认证方式不受影响（**Verified** [`types.ts#L540-L545`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L540-L545)，`@experimental`）。

**How**：

- 配置字段 `clientId`、`matsAppName`、`oneAuthApplicationId`（`EntraAuthConfig`），可选 `tokenProvider`：由宿主负责获取/重新验证身份或资源令牌；续期必须静默且**固定账号**；取消或不可用**绝不会**打开 runtime 的登录流程；回调收到的取消令牌在请求或原连接结束时触发（**Verified** [`types.ts#L488-L513`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L488-L513)）。
- 握手：`connect` 请求携带 `entra` 配置与 `entraTokenProvider: true` 标志；runtime 未确认支持宿主令牌回调时抛 “This runtime does not support host-owned Entra token providers.”；遇到不支持 `connect` 的旧 runtime 且配置了 entra 时抛 “does not support Entra client configuration”（**Verified** [`client.ts#L4107-L4155`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4107-L4155)）。
- 回调分发：`registerEntraTokenProvider` 在连接上注册 `entraToken.getToken`，把请求取消与连接关闭合并为一个取消令牌；取消返回 JSON-RPC `-32800`，任何异常或空结果统一返回 `-32603 "Entra token provider failed"`（不泄露错误细节）（**Verified** [`entra.ts#L9-L66`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts#L9-L66)；注册位置 [`client.ts#L5152-L5154`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5152-L5154)）。

**Limitations**：哪些后端服务使用这一 Entra 身份（例如 Microsoft 365 Copilot 相关能力）、请求/结果的完整字段：**Unknown**（类型来自镜像缺失的生成文件）。`COPILOT_TELEMETRY_DISABLED=true` 会在进程级关闭 Copilot 自有的 GitHub 与 Entra 认证遥测（**Documented** [`nodejs/README.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md) 第 325–333 行）。

**Best Practices**：Entra 与 BYOK 的托管身份是两回事：后者是给模型 provider 的 bearer token（10.11），不需要 `entra` 选项。

**Source**：[`entra.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts)、[`types.ts#L488-L545`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L488-L545)。

---

## 10.8 账号与认证 RPC（高级）

**What**：高层 API 之外，`client.rpc.account.*`、`session.rpc.gitHubAuth.*` 等生成的 RPC 暴露了账号管理能力。

| 调用 | 作用域 | 说明（意译自生成注释） | 证据 |
|---|---|---|---|
| `client.getAuthStatus()` → `auth.getStatus` | 连接 | `isAuthenticated`、`authType`（`user`/`env`/`gh-cli`/`hmac`/`api-key`/`token`/`account`/`token-provider`/`copilot-api-token`）、`host`、`login`、`statusMessage` | **Verified** [`client.ts#L3933-L3940`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3933-L3940)、[`types.ts#L3587-L3610`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3587-L3610) |
| `client.rpc.account.getQuota(params)` | 服务器级 | 当前或（不透明地）选定用户的配额快照；参数可带账号选择或兼容性 GitHub 令牌 | **Verified** rpc.js:321-327 |
| `account.getCurrentAuth` / `getAllUsers` | 服务器级 | 当前活动凭据 / 可切换的已认证用户 | **Verified** rpc.js:329-339 |
| `account.login` / `account.logout` | 服务器级 | 校验并**存储**凭据 / 从 keychain 与持久状态中删除 | **Verified** rpc.js:341-355 |
| `session.rpc.gitHubAuth.getStatus` | 会话级 | 会话的认证状态与账号元数据 | **Verified** rpc.js:4720 |
| `session.rpc.gitHubAuth.setCredentials` | 会话级 | 更新会话用于出站模型与 API 请求的凭据 | **Verified** rpc.js:4728 |
| `session.rpc.authProviders.list` | 会话级 | 列出认证 provider 及当前传输是否支持用其登录 | **Verified** rpc.js:4813 |
| `session.rpc.accounts.list` / `getActive` / `lastErrors` | 会话级 | 列出已登录账号（含派生账号，标出会话当前选中者）/ 当前选中账号的无凭据身份元数据 / 最近一次认证尝试的校验错误 | **Verified** rpc.js:4739、4745、4751 |
| `session.rpc.accounts.switchActive` / `logout` / `setCredentials` | 会话级 | 切换会话选中的账号 / 登出指定（或当前）账号 / 为指定 host+login 安装并**持久化** GitHub 令牌（仅 GitHub 形状） | **Verified** rpc.js:4757、4765、4771 |
| `session.rpc.accounts.login.list` / `begin` / `advance` / `cancel` | 会话级 | 交互式登录流程：列出可复用身份；`begin` 按 provider 类型启动（`method` 默认 `web`，可选 `device-code`），返回不透明 flow id 与第一步；`advance` 推进（可填入所需输入）；`cancel` 释放 | **Verified** rpc.js:4781、4789、4797、4803 |

以上均为生成代码中的公开 RPC（`createServerRpc` / `createSessionRpc`），且带 `@experimental`。另有一批 `account.*`——如 `account.loginProcess`、`account.deviceCodeLogin.*`、`account.subscribeCopilotFree`——位于 `createInternalServerRpc`（rpc.js:1687 起，例如 1962、1984、2043 行），是 SDK 私有接口，不应在应用中直接调用（**Verified**；完整清单见[附录 A：JSON-RPC 方法索引](appendix-rpc-methods.md)的“createInternalServerRpc”一节）。

**Limitations / Best Practices**：`account.login` 与 `session.rpc.accounts.setCredentials` 都会把凭据持久化到 runtime 的凭据存储（生成注释分别为 “Validates and stores” 与 “Installs and persists”，**Verified** rpc.js:341-347、4771），**不要在多租户 server 上调用**；多租户场景用会话级身份（10.4），按会话传入、不落盘。`account.*` 整组在生成代码中标注 `@experimental`（rpc.js:318）。

---

## 10.9 BYOK 总览：命名连接 + 模型行

**What**：BYOK 让会话直接调用你自己的模型端点。v2 用两张表描述：`inference.providers`（`NamedProviderConfig`：**连接**=端点、wire API、传输、凭据）与 `inference.models`（`ProviderModelConfig`：**模型行**=引用连接名，拥有模型级限制、能力、名称）（**Documented** byok.md 开篇；**Verified** [`types.ts#L3893-L3913`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3893-L3913)，两者均 `@experimental`）。v1 的单数 `provider` 选项已移除，SDK 遇到 `inference.provider` 直接抛错（**Verified** [`client.ts#L2322-L2326`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2322-L2326)）。

**Why**：无需 Copilot 订阅（**Documented** [`README.md#L100`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L100)）；可用企业自有部署、本地模型；直接与 provider 结算（authenticate.md “BYOK”）。

**支持的 provider 类型**（**Documented** byok.md “Supported providers”；`type` 取值 **Verified** [`types.ts#L3193-L3197`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3193-L3197)）：

| Provider | `type` | 说明 |
|---|---|---|
| OpenAI 及任意 OpenAI 兼容端点（vLLM、LiteLLM…） | `"openai"`（默认） | `baseUrl` 含完整路径，如 `https://api.openai.com/v1` |
| Microsoft Foundry / Azure OpenAI | `"openai"` 或 `"azure"` | `/openai/v1/` 端点用 `"openai"`；原生 Azure 端点用 `"azure"` |
| Anthropic | `"anthropic"` | 始终走 Anthropic Messages API |
| Google | `"google"`（实验） | 始终走 Gemini Interactions API（`{baseUrl}/interactions`），忽略 `wireApi` |
| Ollama / Foundry Local | `"openai"` | 本地 OpenAI 兼容 API，无需 key |

**How（最小 v2 形状）**：

```ts
import { CopilotClient } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    model: "byok/my-model",                 // 选择 ID = <连接名>/<模型 id>
    github: { capi: { enabled: false } },   // 只保留 BYOK 目录（可选）
    inference: {
        providers: [{ name: "byok", type: "openai", baseUrl: "https://api.openai.com/v1", apiKey: process.env.OPENAI_API_KEY }],
        models: [{ provider: "byok", id: "my-model", wireModel: "gpt-5.4" }],
    },
});
```

**Internals**：create 时 SDK 把 `inference` 子树原样（剥离回调后）写入 `session.create` 线上负载：`reasoningEffort`、`allowMultipleToolCalls`、`reasoningSummary`、`contextTier`、`defaultProvider`、`providers`、`models`、`enableCitations`、`capabilities`（**Verified** [`client.ts#L2696-L2705`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2696-L2705)）。

**Source**：byok.md、[`docs/v2-breaking-changes.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md) “Named provider connections and model definitions”。

---

## 10.10 `NamedProviderConfig` 逐字段解析

| 字段 | 类型 / 默认 | 语义 | 证据 |
|---|---|---|---|
| `name` | string，必填 | 稳定标识，被模型行的 `provider` 与 bearer 回调引用；**不能含 `/`** | **Verified** [`types.ts#L3188-L3192`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3188-L3192) |
| `type` | `openai`/`azure`/`anthropic`/`google`，默认 `openai` | 见上表；`google` 为实验性 | **Verified** L3193-L3197（默认值）；取值 **Documented** [`docs/auth/byok.md#L255`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/byok.md#L255)；CLI 1.0.95 自带的 SDK typings 中 `ProviderConfigType` 只有 `openai`/`azure`/`anthropic`（**Verified (Artifact 1.0.95)** `rpc.d.ts` L3715-L3721），即 `google` 需要比 1.0.95 更新的 runtime（**Inferred**） |
| `localModel` | 生成类型 | 本地模型的 runtime 选项，SDK 原样转发 | **Verified** L3199-L3202 |
| `wireApi` | `completions`/`responses`，默认 `completions` | 仅 openai/azure；`completions`=Chat Completions（兼容性最好），`responses`=Responses API（多轮状态、工具命名空间、推理支持） | **Verified** L3204-L3207；**Documented** byok.md “Wire API format” |
| `transport` | `http`/`websockets`，默认 `http` | WebSockets 需要 OpenAI Responses API | **Verified** L3209-L3210 |
| `modelProvider` | `openai`/`anthropic`/`azure_openai`/`ollama`/`lm_studio`/`foundry_local`/`llama_cpp` | 只影响遥测里的 `model_provider` 归因 | **Verified** [`types.ts#L3163-L3175`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3163-L3175)、L3212-L3216 |
| `baseUrl` | string，必填 | 端点 URL（规则见下） | **Verified** L3218-L3221 |
| `apiKey` | string | API key；本地 provider 可省略 | **Verified** L3223-L3226 |
| `apiKeyCommand` | string | 每次请求前由 runtime 运行以获取新 key；失败则请求失败、不回退静态 key | **Verified** L3228-L3232；**Documented** byok.md 表格 |
| `bearerToken` | string | 直接设置 `Authorization` 头，优先于 `apiKey`；只接受静态字符串，SDK 不会刷新 | **Verified** L3234-L3238；**Documented** byok.md “Bearer authentication” |
| `bearerTokenProvider` | `(args) => Promise<string>` | 每次出站请求前回调取令牌；优先于 `apiKey`/`apiKeyCommand`/`bearerToken`；失败不回退 | **Verified** L3240-L3253（`@experimental`） |
| `azure.apiVersion` | string | 设置则走带版本的 deployment 路由；省略走 GA 无版本 `v1` 路由 | **Verified** L3255-L3264 |
| `headers` | 生成类型（name→value 映射） | 发往该 provider 的所有出站请求附加的自定义 HTTP 头 | **Verified** L3266-L3269；映射形状见 CLI SDK typings `rpc.d.ts` 第 17259–17263 行 |

**`baseUrl` 规则**（**Documented** byok.md “Type-specific notes”；[`nodejs/README.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md) “Custom Providers” 第 2069–2073 行）：

- `openai`：写到版本路径为止（`…/v1`）；Foundry 的 OpenAI 兼容端点写 `https://<resource>.openai.azure.com/openai/v1/`。
- `azure`：写资源主机（`https://my-resource.openai.azure.com`）或完整 project URL（`…/api/projects/<project>`），**不要**追加 `/openai/v1`，runtime 会构造路径并保留 project 前缀；project URL 需要较新的 runtime。
- `google`：写到 API 版本（`https://generativelanguage.googleapis.com/v1beta`）；`apiKey` 走 `x-goog-api-key` 头，`bearerToken` 优先；请求设 `store: false`，每次带完整历史。
- 本地：Ollama `http://localhost:11434/v1`；Foundry Local 端口动态，用 `foundry service status` 查询。

**凭据优先级**：`bearerTokenProvider` > `bearerToken` > `apiKeyCommand` > `apiKey`（**Documented** v2-breaking-changes.md “Credentials and transport”；与 types.ts 各字段注释一致 **Verified**）。

**Limitations**：整组 BYOK 类型标注 `@experimental`；`ProviderConfigType` 等生成类型在镜像中缺失（类型检查时退化为 `any`），字段以文档与注释为准。

---

## 10.11 `bearerTokenProvider` 与托管身份（Azure Managed Identity）

**What**：用回调按需提供 Entra ID bearer token，替代长期 API key；SDK 本身不依赖 Azure，回调由你用 `@azure/identity` 等库实现（**Verified** [`types.ts#L3124-L3161`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3124-L3161)；**Documented** [`docs/setup/azure-managed-identity.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/azure-managed-identity.md)）。

**Internals**（**Verified**）：

1. `extractBearerTokenProviders()` 在序列化前把回调从 provider 配置中**剥离**，换成线上标志 `hasBearerTokenProvider: true`，函数本身从不过线（[`client.ts#L580-L614`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L580-L614)，调用点 [`client.ts#L2584-L2588`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2584-L2588)）。
2. 回调按 provider 名注册到**会话**上；runtime 需要令牌时发起会话级 `providerToken.getToken`，SDK 按 `providerName` 找到回调，传入 `{ providerName, sessionId }`，返回 `{ token }`（[`session.ts#L2584-L2623`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2584-L2623)）。
3. runtime 在**每次出站模型请求前**调用一次，**自己不做缓存**——缓存与刷新由回调（或其包装的身份库）负责（[`types.ts#L3148-L3161`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3148-L3161)）。返回的是**不带** `Bearer ` 前缀的原始令牌。

**How**：官方 TS 示例用 `DefaultAzureCredential({ requiredEnvVars: ["AZURE_TOKEN_CREDENTIALS"] })`，作用域 `https://ai.azure.com/.default`，`baseUrl: \`${FOUNDRY_RESOURCE_URL}/openai/v1/\``、`wireApi: "responses"`；Azure 中把 `AZURE_TOKEN_CREDENTIALS` 设为 `ManagedIdentityCredential`，用户分配身份再设 `AZURE_CLIENT_ID`（**Documented** azure-managed-identity.md “Environment configuration”）。本手册的 [`examples/byok/src/providers.ts`](examples/byok/src/providers.ts) 给出了不依赖 Azure SDK 的结构化写法，并加了“提前 5 分钟刷新 + 并发合并”的缓存。

**Limitations**：

- 回调属于注册它的 SDK 会话句柄；`resumeSession` 会创建新句柄、**不会**复制旧句柄的回调注册，必须重新传入（**Documented** v2-breaking-changes.md “Provider routing on resume”）。
- 回调失败会让该次请求失败，不会回退到静态凭据（**Verified** [`types.ts#L3249`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3249)）。
- **文档冲突**：根 README FAQ 仍写“BYOK 只支持 key 认证，不支持 Entra ID / 托管身份”（[`README.md#L110`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L110)），与 byok.md、azure-managed-identity.md 以及源码中的（实验性）`bearerTokenProvider` 相矛盾。以源码为准：**机制存在但为实验性**。

**Best Practices**：回调内缓存；为多会话共享一个回调时利用 `args.sessionId` 做按会话的作用域或审计；令牌绝不写日志。

---

## 10.12 `ProviderModelConfig`、选择 ID、`defaultProvider` 与 `capi.enabled`

**三重身份**（**Verified** [`types.ts#L3272-L3347`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3272-L3347)；**Documented** byok.md “Model identity”）：

| 字段 | 含义 | 默认 |
|---|---|---|
| `id` | provider 内唯一的本地 id；会话范围的选择 ID 是 **`provider/id`** | 必填 |
| `provider` | 引用的连接名 | 必填 |
| `modelId` | “行为基准模型”，用于查能力/配置（工具支持、token 限制、提示策略） | `id` |
| `wireModel` | 真正发给 provider 的模型名（如 Azure 部署名、`org/model`） | `id` |
| `name` | 模型选择器显示名 | 选择 ID |
| `maxPromptTokens` / `maxContextWindowTokens` / `maxOutputTokens` | 模型级 token 限制 | 由已识别的规范 ID 推导 |
| `capabilities` | 该模型的能力覆盖（vision、tool calls、reasoning…） | — |
| `metadata` / `autoLocal` | provider 发布的元数据 / 设备端 Auto 注解 | — |

- 选择 ID 采用 `providerName/id`，因此 BYOK id 不会与、也无法遮蔽裸 CAPI id；重复的选择 ID 会被拒绝（**Verified** [`types.ts#L3904-L3913`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3904-L3913)）。
- 已识别的规范模型 ID 在省略 `maxPromptTokens` 时提供默认 prompt 与上下文窗口限制；1M 窗口模型默认使用标准档（文档举例 `gpt-6.1-sol` 为 272,000 prompt tokens，1M 窗口的 Claude 与 Gemini 为 200,000），选 `contextTier: "long_context"` 时使用完整窗口（**Documented** byok.md 第 21 行）。

**`defaultProvider` 与 `github.capi.enabled` 的组合**（**Documented** v2-breaking-changes.md “CAPI policy and pass-through aliases”；**Verified** 注释 [`types.ts#L3914-L3921`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3914-L3921)）：

| CAPI | `defaultProvider` | 路由 |
|---|---|---|
| 启用（创建时默认） | 省略/清空 | CAPI 目录 ID 与已注册的限定 BYOK 模型共存 |
| 禁用 | 省略/清空 | 只能用显式注册的 BYOK 模型，没有默认透传连接 |
| 禁用 | 某连接名 | 未限定的别名走该连接（透传），已注册模型优先 |
| 启用 | 某连接名 | **非法配置** |

补充（均 **Documented** 同节）：`defaultProvider` **从不**选择初始模型，CAPI 禁用时必须显式给 `model`；`auto` 不是任意网关别名；CAPI 禁用时未知的 provider 前缀直接失败，远端名像 `org/model` 这类要用 `wireModel`；CAPI 启用时，一个不属于已配置 BYOK 连接的斜杠 ID 只有在已认证的 CAPI 目录里存在才被接受，已配置连接下的未知模型绝不回退到 CAPI。resume 时省略 `defaultProvider` 表示保留，`null` 表示清除（同上表“Provider routing on resume”）。

**Example**（两条连接并存 + 模型切换，已类型检查）：

```ts
import { CopilotClient, approveAll, type NamedProviderConfig, type ProviderModelConfig } from "@microsoft/copilot-sdk";

const providers: NamedProviderConfig[] = [
    { name: "azure", type: "azure", baseUrl: process.env.AZURE_OPENAI_ENDPOINT!, apiKey: process.env.AZURE_OPENAI_API_KEY },
    { name: "local", type: "openai", baseUrl: "http://localhost:11434/v1", modelProvider: "ollama" },
];
const models: ProviderModelConfig[] = [
    { provider: "azure", id: "chat", wireModel: "my-gpt-deployment", modelId: "gpt-5.4", maxOutputTokens: 8192 },
    { provider: "local", id: "coder", wireModel: "qwen2.5-coder:7b", maxPromptTokens: 24_000, capabilities: { supports: { vision: false } } },
];

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    model: "azure/chat",
    github: { capi: { enabled: false } },
    inference: { providers, models, reasoningEffort: "medium" },
    permissions: { onRequest: approveAll },
});
await session.sendAndWait({ prompt: "Summarize the repository layout." });
await session.setModel("local/coder"); // 下一条消息生效，历史保留
await session.sendAndWait({ prompt: "Now write a unit test for the parser." });
await client.stop();
```

> `reasoningEffort: "medium"` 只对 `capabilities.supports.reasoningEffort` 为真的模型有效（[`types.ts#L3875-L3880`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3875-L3880)），此处仅作演示。

---

## 10.13 凭据不持久化、运行期注册表与“保存的 provider 配置”

**凭据从不落盘**：provider/API key 不随会话持久化，resume 时必须重新提供 provider 配置（**Documented** [`docs/features/session-persistence.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-persistence.md) “Using BYOK with resumed sessions”“What gets persisted?”）；v2 文档进一步说明：runtime 重启后需重新提供 `inference.providers` 与 `inference.models` 来重建活动目录与凭据，持久化的选择/路由不会重建这些对象；已保存的“已注册选择”若找不到其模型定义，resume 会失败而不是悄悄走默认连接（**Documented** v2-breaking-changes.md “Provider routing on resume”）。

**运行期修改**（会话级 RPC，均 `@experimental`，**Verified** rpc.js）：

| 方法 | 作用 | rpc.js |
|---|---|---|
| `session.rpc.provider.add` | 运行时追加 provider 和/或模型（同一次调用中先注册 provider 再注册模型） | 5593–5599 |
| `session.rpc.provider.updateProvider` / `updateModel` | 更新单个连接设置（保留已存凭据）/ 单个模型 | 5601–5611 |
| `session.rpc.provider.sync` | 以快照原子替换整个 BYOK 注册表（不在快照中的条目被移除） | 5613–5619 |
| `session.rpc.provider.withdraw` | 只撤回点名的宿主管理模型，不误删他人注册的条目 | 5627–5633 |
| `session.rpc.provider.getStatus` | 选中模型的**不含凭据**的配置状态（不联系 provider） | 5621–5625 |
| `session.rpc.provider.getEndpoint` | 返回会话当前使用的**端点与凭据**，供调用方直连同一后端 | 5585–5591 |

> ⚠️ `getEndpoint` 会把 BYOK 凭据交给任何能对该会话发 RPC 的连接，这对共享 runtime 的威胁模型很重要（见 `13-security-sandbox.md` 的 Secrets 一节）（**Inferred**）。

**保存的 provider 配置**（服务器级、持久、不影响任何活动会话）：`client.rpc.providers.config.read`（不返回密钥）/ `addModel` / `updateProvider` / `updateModel` / `removeModel`（**Verified** rpc.js:611-651）。`toSavedProviderConfiguration(provider)` 把一个连接转换为**不含凭据**的保存形状（只保留 `name/type/wireApi/transport/baseUrl/localModel/azure/modelProvider`）（**Verified** [`providerConfiguration.ts#L10-L23`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/providerConfiguration.ts#L10-L23)，从包根导出 [`index.ts#L18`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L18)）；官方示例 [`nodejs/examples/persist-discovered-model.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/persist-discovered-model.ts) 演示“保存一个发现的模型而不替换已有 provider 的凭据”。

**Best Practices**：把“构造 BYOK 选项”的函数做成纯函数，create 与 resume 共用（见 `examples/byok` 的 `byokSessionOptions()`）；不要把 key 写进 `providers.config.*`。

---

## 10.14 本地与自托管模型

- **Ollama**：`type: "openai"`、`baseUrl: "http://localhost:11434/v1"`、无 key；**Foundry Local**：同为 OpenAI 兼容、端口动态（**Documented** byok.md “Ollama (local)”“Microsoft Foundry Local”）。其局限：仅本地、模型可用性取决于硬件、模型支持参差（byok.md “Provider-specific limitations”）。
- `modelProvider` 可标为 `ollama`/`lm_studio`/`foundry_local`/`llama_cpp`，只影响遥测（**Verified** [`types.ts#L3163-L3175`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3163-L3175)）。失败事件 `model.call_failure` 会带上 `isByok`、`byokKind`（`local_managed`/`local_user`/`remote_user`）、`providerType`、`modelProvider` 等**固定集合**取值，绝不包含调用方提供的 provider 名（**Verified** [`session-events.ts#L10232-L10234`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10232-L10234)、[`#L10294-L10296`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10294-L10296)、[`#L10310-L10332`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10310-L10332)）。
- runtime 还有一个**本地模型管理器**（`client.rpc.localModels.configure/inspect/watch`，`@experimental`），官方示例 [`inspect-local-models.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/inspect-local-models.ts) 演示查询其状态；`NamedProviderConfig.localModel` 字段原样转发其选项（**Verified** [`types.ts#L3199-L3202`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3199-L3202)）。其下载、硬件要求等细节：**Unknown**。
- 小模型常见问题：上下文窗口小、不支持工具调用。用 `maxPromptTokens`/`maxOutputTokens` 与 `capabilities.supports.toolCalls: false` 显式声明（字段名见 CLI SDK typings `ModelCapabilitiesOverrideSupports`，第 17011–17024 行，**Verified (Artifact 1.0.95)**）。

---

## 10.15 CLI 侧 BYOK 参考（**仅限 CLI 1.0.95**，不是 SDK 选项）

Copilot CLI 用环境变量激活 BYOK（`CLI help providers`，**Documented（CLI）**）。它们**不会**自动成为 SDK 会话选项；列在这里是为了对照理解与排错。

| CLI 环境变量 | 含义（CLI） | SDK v2 对应 |
|---|---|---|
| `COPILOT_PROVIDER_BASE_URL` | 设置即激活 BYOK（必填） | `NamedProviderConfig.baseUrl` |
| `COPILOT_PROVIDER_TYPE` | `openai`（默认）/`azure`/`anthropic` | `type`（SDK 还支持实验性的 `google`） |
| `COPILOT_PROVIDER_API_KEY` | API key | `apiKey` |
| `COPILOT_PROVIDER_API_KEY_COMMAND` | 每次请求打印新 key 的命令 | `apiKeyCommand` |
| `COPILOT_PROVIDER_BEARER_TOKEN` | bearer token（优先于 API key） | `bearerToken` |
| `COPILOT_PROVIDER_WIRE_API` | `completions`（默认）/`responses` | `wireApi` |
| `COPILOT_PROVIDER_TRANSPORT` | `http`（默认）/`websockets` | `transport` |
| `COPILOT_PROVIDER_AZURE_API_VERSION` | Azure API 版本（默认无版本 v1） | `azure.apiVersion` |
| `COPILOT_PROVIDER_HEADERS` | 只发给 provider 的自定义头（换行分隔 `Name: Value`） | `headers` |
| `COPILOT_MODEL` | 同时设置模型 ID 与 wire model | 会话 `model` + 模型行 `id` |
| `COPILOT_PROVIDER_MODEL_ID` | 用于 agent 配置与 token 限制的已知模型 ID | `ProviderModelConfig.modelId` |
| `COPILOT_PROVIDER_WIRE_MODEL` | 发给 provider 的模型名 | `wireModel` |
| `COPILOT_PROVIDER_MAX_PROMPT_TOKENS` / `MAX_OUTPUT_TOKENS` | token 限制 | `maxPromptTokens` / `maxOutputTokens` |

CLI 文档中两条对 SDK 也有参考价值的说明（**Documented（CLI）**，`CLI help providers` 第 33–41、96–110 行）：

- 匹配一个**已知模型 ID** 能让 agent 使用该模型的专属配置（工具支持、token 限制、提示策略），否则退回保守默认值；token 限制的解析顺序是“手动配置 → 内置模型目录 → 默认值”。这与 SDK 的 `modelId` 语义一致。
- 凭据头的映射：bearer token 始终作为 `Authorization`；API key（含命令输出）对 openai 作为 `Authorization`、对 azure 作为 `api-key`、对 anthropic 作为 `x-api-key`；自定义头与派生凭据头冲突时，主会话的模型请求里自定义头后写入而胜出，后台辅助请求则可能相反；`API_KEY_COMMAND` 的输出总是最后注入。**建议只配置一种凭据来源**。SDK 下是否完全相同：**Inferred**（同一 runtime 实现，但未在 SDK 路径上验证）。

另：`COPILOT_OFFLINE=true` 会让 CLI 跳过一切网络访问（GitHub 认证、遥测、Web 工具、GitHub MCP、自动更新），且要求配置本地模型 provider（`CLI help environment` 第 23 行，**CLI**）；SDK 中没有同名选项，等价组合（`mode:"empty"` + BYOK 本地 provider + 不授予 Web 工具）只能逐项实现（**Inferred**）。

---

## 10.16 模型发现：`listModels()`、`onListModels` 与按会话列模型

**What**：`client.listModels()` 返回 `Model[]`；若在 client 上配置了 `models.onListModels`，则改为调用你的处理器而不查询 runtime（**Verified** [`types.ts#L3813-L3821`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3813-L3821)）。

**Internals**（**Verified** [`client.ts#L3985-L4089`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3985-L4089)）：

1. 有自定义处理器时**不启动** client、不需要连接；否则 `getStartedConnection()` 会按需自动 `start()`。
2. 用一条 promise 链做锁：并发的缓存未命中会排队，而不是各自去拉一次（L4022-L4030）。
3. 首次成功后**缓存**（返回副本，防止外部篡改）；缓存在 `stop()` 与连接关闭时清空（[`client.ts#L1893-L1894`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1893-L1894)、[`client.ts#L5378`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5378)）。
4. 走 runtime 时发送 `models.list {}`，并把缺失的 `capabilities.supports/limits` 补成空对象、`max_context_window_tokens` 补 0（嵌入模型等可能省略）（L4053-L4078）。

**BYOK 场景**：runtime 未必知道你的 provider 有哪些模型，可用 `onListModels` 返回生成的 `Model` 形状；**处理器完全替代 `models.list`，不会回退到 runtime**，结果同样会被缓存（**Documented** byok.md “Custom model listing”，第 607 行）。

**多租户陷阱**（**Inferred**）：`client.listModels()` 的缓存是**每 client 一份**、用的是连接级身份；多个用户共享一个 client 时它不能代表某个用户可用的模型。按用户/按会话列模型请用：

| API | 身份 | 说明 | 证据 |
|---|---|---|---|
| `session.rpc.model.list()` | 会话自己的认证与集成上下文 | 远程会话返回远程宿主的目录 | **Verified** rpc.js:4150 |
| `client.rpc.models.list(params)` | 可选账号选择 / 兼容性 GitHub 令牌 / 流媒体模式遮罩 | 返回含能力与计费元数据的 Copilot 模型 | **Verified** rpc.js:1051-1057 |
| `client.rpc.models.getBuiltInCatalog()` | 无需认证与网络 | runtime 内置的“已知模型 ID”目录 | **Verified** rpc.js:1059-1063 |
| `client.rpc.models.listTokenPriceUnits(params)` | 同 `models.list` | 每个模型价格的单位（AI Credits 或 nano-AIU），须与 `models.list` 用相同账号选择 | **Verified** rpc.js:1065-1071；示例 [`model-token-prices.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/model-token-prices.ts) |

**`Model` 字段**：pinned SDK 从生成的 rpc 重新导出 `Model`、`ModelCapabilities*`、`ModelPolicy*`、`ModelBilling*`、`ModelPicker*` 等类型（**Verified** [`types.ts#L168-L189`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L168-L189)），但生成文件不在镜像中。下表字段取自 CLI 1.0.95 自带 SDK 的类型声明（**Verified (Artifact 1.0.95)**，`rpc.d.ts` 第 16705–16832、10528–10600 行；2.0.3 可能有增减）：

| 字段 | 含义 |
|---|---|
| `id` / `name` | 模型 ID / 显示名 |
| `capabilities.supports` | `vision`、`toolCalls`、`reasoningEffort`、`thinking`、`adaptive_thinking` |
| `capabilities.limits` | `max_prompt_tokens`、`max_output_tokens`、`max_context_window_tokens`、`vision`（`supported_media_types`、`max_prompt_images`、`max_prompt_image_size`） |
| `policy` | `state`：`enabled`/`disabled`/`unconfigured`，`terms` |
| `billing` | `multiplier`（相对基础费率的倍数）、`tokenPrices`（`inputPrice`/`outputPrice`/`cacheReadPrice`/`cacheWritePrice`/`batchSize`/`maxPromptTokens`/`longContext`…，单位为“每计费批次的 AI Credits”）、`discountPercent`（合成的 `auto` 模型折扣）、`promo` |
| `supportedReasoningEfforts` / `defaultReasoningEffort` | 支持的推理强度及默认值 |
| `supportedContextTiers` | 不靠计价表声明的上下文档位 |
| `modelPickerCategory` / `modelPickerPriceCategory` / `warningText` / `infoMessages` / `warningMessages` / `vendor` / `metadata` | 选择器分组、价格档、提示信息、厂商、provider 元数据 |
| `provider` | `{ id, kind, label }`：原生 kind 为 `copilot` 与 `loki`；**已配置的 BYOK 与旧行省略此字段**，不要从模型 ID 推断 Copilot 品牌（**Documented** [`nodejs/README.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md) “Model provider metadata”） |

**Best Practices**：价格与倍数随计划和模型变化，**运行时读取、不要硬编码**（**Documented** [`docs/features/usage-and-billing.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/usage-and-billing.md) “Per-model AI credit pricing”）；`policy.state === "disabled"` 的模型不要出现在你的选择器里。

---

## 10.17 模型选择与调优：`model`、`setModel`、推理、上下文档位、Auto/Fusion、策略

**会话创建时**：顶层 `model`（模型 ID 保持在顶层，调优参数在 `inference` 下，[`types.ts#L3867`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3867)）。

**运行中切换**：`session.setModel(model, { reasoningEffort?, reasoningSummary?, contextTier?, modelCapabilities?, autoTier?, fusionTier? })`，实现为 `session.rpc.model.switchTo({ modelId, ... })`，**下一条消息生效，历史保留**（**Verified** [`session.ts#L3403-L3459`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3403-L3459)）。

| 参数 | 取值 | 语义 | 证据 |
|---|---|---|---|
| `inference.reasoningEffort` | `string`（模型自定义） | 只对 `capabilities.supports.reasoningEffort` 为真的模型有效；用 `listModels()` 查支持值；BYOK provider 可定义额外档位 | **Verified** [`types.ts#L2587-L2591`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2587-L2591)、[`#L3875-L3880`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3875-L3880)；运行中单独调整：`session.rpc.model.setReasoningEffort`（rpc.js:4134） |
| `inference.reasoningSummary` | `none`/`concise`/`detailed` | 支持可配置推理摘要的模型；`none` 无论是否开启推理都抑制摘要 | **Verified** [`session-events.ts#L201-L210`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L201-L210)、[`types.ts#L3881-L3885`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3881-L3885) |
| `inference.contextTier` | `default`/`long_context` | `long_context` 把会话固定在长上下文档（模型支持时） | **Verified** [`types.ts#L2593-L2597`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2593-L2597)、[`#L3886-L3890`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3886-L3890) |
| `github.capi.autoTier` | `efficiency`/`balance`/`intelligence`/`fast`（集成方专用）/扩展字符串 | 会话模型为 `auto` 时的路由偏好；冷 resume 恢复上次提交的偏好；运行中用 `setAutoTier` | **Verified** [`types.ts#L2720-L2737`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2720-L2737)、[`session-events.ts#L172-L184`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L172-L184) |
| `github.capi.fusionTier` | `standard`/`high`/`max` | Copilot Fusion 档位（对齐 CLI `--fusion-tier`），不可与 `autoTier` 同时给出；`@experimental` | **Verified** [`types.ts#L2739-L2757`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2739-L2757) |
| `github.capi.enableWebSocketResponses` | 默认 `true` | 模型声明 `ws:/responses` 时默认用 WebSocket；设 `false` 退回 HTTP（代理环境常用），等价于 `COPILOT_CLI_DISABLE_WEBSOCKET_RESPONSES` | **Verified** [`types.ts#L2759-L2772`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2759-L2772) |
| `policy.allowedModels` | 精确模型 ID 列表 | 宿主允许的模型；省略则保留 runtime 策略；运行中可用 `session.rpc.model.setAllowedModels` 替换/清空 | **Verified** [`types.ts#L3931-L3933`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3931-L3933)；rpc.js:4126 |
| `policy.enforceManagedModelDefaults` | boolean | 为真时强制执行“锁定”的托管模型控制：冲突的模型切换被拒，锁定的启动值覆盖冲突的会话选项；可覆盖的托管默认值仍可改 | **Verified** [`types.ts#L3948-L3953`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3948-L3953) |

**Auto 的“延迟提交”语义**：`setAutoTier` 不会立即生效，runtime 只记录请求，等到之后某个使用 `auto` 的用户轮次成功拿到可用模型时才提交；`pending` 只表示请求被接受；结果看 `session.model_change` 或 `session.auto_tier_switch_failed` 事件，或随时 `session.rpc.model.getCurrent()`；只有最近一次请求有效（**Verified** [`session.ts#L3461-L3480`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3461-L3480)）。`auto`、`fusion` 是 Copilot API 的路由能力；CAPI 禁用时 `auto` 不是可透传的网关别名（**Documented** v2-breaking-changes.md）。

**Limitations**：推理强度的合法值、Fusion 档位与模型的绑定由 runtime/服务端决定，SDK 不做校验（`ReasoningEffort` 就是 `string`）。

---

## 10.18 能力覆盖（`capabilities`）

**What**：当 runtime 对某个模型的能力判断不准（典型是 BYOK/本地模型），可以逐属性覆盖：

- 会话级：`inference.capabilities`，“按属性深度合并到 runtime 默认值之上”（**Verified** [`types.ts#L3891-L3892`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3891-L3892)）；
- 模型级：`ProviderModelConfig.capabilities`（[`types.ts#L3341-L3346`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3341-L3346)）；
- 切换时：`setModel(model, { modelCapabilities })`（[`session.ts#L3426`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3426)）。

覆盖类型 `ModelCapabilitiesOverride` = `{ supports?: { vision?, toolCalls?, reasoningEffort?, adaptive_thinking? }, limits?: { max_prompt_tokens?, max_output_tokens?, max_context_window_tokens?, vision? } }`（**Verified (Artifact 1.0.95)**，CLI SDK typings 第 17000–17024 行）。

**为什么重要（实测）**：在 1.0.95 的 BYOK 探针中，自定义工具返回的图片（`binaryResultsForLlm`）在模型视觉能力未知时**不会**转发给模型；声明 `supports.vision = true` 后，图片作为一条额外的 user 消息（文本 + `image_url`）转发（**Verified (Probe 1.0.95)**；v2 写法即 `inference.capabilities: { supports: { vision: true } }`；runtime 1.0.116-5 行为可能不同）。详见 `09-multimodal.md`。

**Best Practices**：优先给 BYOK 模型行设置正确的 `modelId`（让 runtime 套用已知模型的配置），再用 `capabilities` 做少量纠偏；不要为不支持工具调用的本地模型保留工具（`supports.toolCalls: false` + `tools.availableTools: []`）。

---

## 10.19 计费、配额、用量信号与会话额度

**计费模型**：SDK 与 Copilot CLI 采用同一计费模型，每个 prompt 计入用量额度（**Documented** [`README.md#L104`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L104)）。CLI 层面：用量以 **AI credits** 计量，处于旧计费平台的用户看到的是 **premium requests**（**Documented（CLI）** `CLI help billing` 第 1–5 行）。服务器到服务器令牌的用量计入拥有安装的组织（10.5）。

**SDK 可读取的信号**（**Documented** usage-and-billing.md “Overview” 表；均为会话/服务器 RPC 或事件）：

| 信号 | API | 范围 | 备注 |
|---|---|---|---|
| 每次模型调用的 token 与倍数 | `assistant.usage` 事件（`model`、`inputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`cost`） | 会话 | **ephemeral**：实时推送、resume 不回放 |
| 上下文窗口占用 | `session.usage_info` 事件 / `session.rpc.metadata.contextInfo` | 会话 | 事件只在变化时发送 |
| 累计 AI credit 与 token | `session.rpc.usage.getMetrics()`（`totalNanoAiu`、`totalPremiumRequestCost`、`modelMetrics`） | 会话 | 单位 nano-AIU；文档示例除以 1e9，但明确提醒以 GitHub 计费文档为准、上线前核实 |
| 每模型价格 | `client.rpc.models.list({})` 的 `billing.*` | 服务器 | 见 10.16 |
| 账号配额 | `client.rpc.account.getQuota({})` 的 `quotaSnapshots`（`entitlementRequests`（-1=无限）、`usedRequests`、`remainingPercentage`、`resetDate`） | 服务器 | 多租户时传该用户的 GitHub 令牌查询其配额 |
| provider 配额观测 | `session.rpc.quota.get/refresh`、`session.quota_observation` 事件 | 会话 | 区分 `authoritative_budget`/`advisory_balance`/`admission_state`；获取失败≠配额耗尽 |

**会话额度（软上限）**：`execution.limits.maxAiCredits` 为会话当前计费窗口设置 AI Credits 软上限；用量在模型调用**返回后**才检查，所以单次响应可能超出；值必须 ≥30 且大于已用量（**Documented** [`docs/features/session-limits.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/session-limits.md) 第 3–7 行；类型 [`types.ts#L4376-L4392`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4376-L4392)，`@experimental`）。相关事件：`session.session_limits_changed`、`session.usage_checkpoint`、`session_limits_exhausted.requested/completed`；`requested` **只发给通过 `session.rpc.eventLog.registerInterest` 登记过的消费者**（`session.on` 不算），发出后该轮次会**等待**你用 `session.rpc.ui.handlePendingSessionLimitsExhausted` 回答 `add`/`set`/`unset`/`cancel`；剩余 ≤10% 时下一次调用会成为“不带工具的最后一次调用”（session-limits.md “Observe budget events”）。CLI 侧补充：子代理与父会话共享额度，隐藏工作（如压缩）也计入（**Documented（CLI）** `CLI help limits` 第 10、22–23 行）。

**限流与错误**：

- SDK **没有**内置的模型调用限流器或重试队列（在 `client.ts`/`session.ts` 中检索 `retry`/`rate limit`/`429` 只找到会话断开重试、工具结果回传重试与模型列表缓存，**Inferred**）；限流由服务端/provider 施加，runtime 以事件和回调报告。
- `session.error` 的 `errorType` 举例包括 `authentication`、`authorization`、`policy`、`quota`、`rate_limit`、`context_limit`、`query`；`errorCode` 是可扩展字符串，例如 `ai_credit_soft_cap_exhausted`（`errorType: "session_limits"`）与 `no_account`；`eligibleForAutoSwitch` 只出现在 `rate_limit` 上，表示 runtime 随后会发出 `auto_mode_switch.requested`（**Verified** [`session-events.ts#L2969-L2989`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2969-L2989)）。
- `model.call_failure`（ephemeral，遥测用途）带 `errorCode`（如 `model_max_prompt_tokens_exceeded`、`model_overloaded`）、`quotaSnapshots`（例如额外支出上限触发 402 时）、`retryAttempt`、`requestFingerprint`（仅 4xx，只含计数与形状）（**Verified** [`session-events.ts#L10216-L10376`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10216-L10376)）。
- 显式登记的会话可在 `model_degraded`、`model_overloaded`、`user_model_rate_limited` 后让 runtime 用 Auto 重试一次未完成的请求（需要 `interaction.autoModeRecovery` + 处理器）（**Documented** [`docs/features/auto-mode-recovery.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/auto-mode-recovery.md) 第 5 行）。runtime 通过 `autoModeSwitch.request` 回调宿主，载荷含 `errorCode` 与 `retryAfterSeconds`，由 `interaction.onAutoModeSwitchRequest` 作答（**Verified** [`client.ts#L5779-L5799`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5779-L5799)）。SDK 自身不做模型调用的限流或重试；源码里唯一与限流相关的注释是 `listModels()` “缓存结果以避免限流”（[`client.ts#L3991`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3991)）。CLI 的 `continueOnAutoMode` 自动切换**不适用于全局限流、普通 429 与 BYOK provider**（**Documented（CLI）** `CLI help config` 第 110–112 行）。
- BYOK：受 provider 自己的限流，用量由 provider 跟踪，不计入 Copilot premium request 配额（**Documented** byok.md 第 615–618 行）。

**Example**（已类型检查）：

```ts
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    events: { streaming: true },
    execution: { limits: { maxAiCredits: 30 } }, // 软上限，文档最小值 30
});
session.on("assistant.usage", (e) =>
    console.log(`[usage] ${e.data.model} in=${e.data.inputTokens ?? 0} out=${e.data.outputTokens ?? 0} cost=${e.data.cost ?? 0}`));
session.on("session.error", (e) => {
    if (e.data.errorType === "rate_limit" || e.data.errorType === "quota") {
        console.warn(`[${e.data.errorType}] ${e.data.errorCode ?? ""} ${e.data.message}`);
    }
});
// 额度耗尽提示只发给登记过的消费者，且该轮会等待回答
await session.rpc.eventLog.registerInterest({ eventType: "session_limits_exhausted.requested" });
session.on("session_limits_exhausted.requested", async (event) => {
    await session.rpc.ui.handlePendingSessionLimitsExhausted({ requestId: event.data.requestId, response: { action: "cancel" } });
});
await session.sendAndWait({ prompt: "Refactor src/index.ts" });
const metrics = await session.rpc.usage.getMetrics();
console.log("AI credits (nano-AIU / 1e9):", (metrics.totalNanoAiu ?? 0) / 1e9);
const { quotaSnapshots } = await client.rpc.account.getQuota({});
console.log(Object.keys(quotaSnapshots));
await client.stop();
```

> 注意：`session.rpc.*`/`client.rpc.*` 的参数在类型检查环境中来自 JS（推断为 `any`），以上字段以 session-limits.md 与 usage-and-billing.md 的官方示例为准。

---

## 10.20 Provider 参数透传、请求拦截与“不支持的模型参数”

**三个透传层次**：

| 层次 | 机制 | 作用范围 | 证据 |
|---|---|---|---|
| 每轮请求头 | `MessageOptions.requestHeaders: Record<string,string>` | 该轮的出站模型请求 | **Verified** [`types.ts#L3418-L3421`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3418-L3421) |
| 每连接请求头 | `NamedProviderConfig.headers` | 该 BYOK 连接的所有出站请求 | **Verified** [`types.ts#L3266-L3269`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3266-L3269) |
| 全量拦截 | `CopilotClientOptions.models.requestHandler: CopilotRequestHandler` | runtime 本会自己发出的**所有**模型层请求（HTTP、SSE 流、WebSocket；CAPI 与 BYOK 皆可） | **Verified** [`types.ts#L3822-L3844`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3822-L3844)（`@experimental`） |

**请求处理器的内部机制**（**Verified**）：

- `start()` 时若配置了处理器，client 发送 `llmInference.setProvider` 把自己注册为 runtime 的推理回调提供者（[`client.ts#L1692-L1698`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1692-L1698)）；之后 runtime 把每个出站请求经 JSON-RPC 回送给 SDK，SDK 再用 `llmInference.httpResponseStart/httpResponseChunk` 把响应逐块交回（rpc.js:1536-1556）。
- `CopilotRequestHandler` 默认是透明转发：`sendRequest(request, ctx)` 直接 `fetch`，`openWebSocket(ctx)` 返回 `CopilotWebSocketForwarder`；继承并覆盖这两个钩子即可观察或改写（[`copilotRequestHandler.ts#L247-L262`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L247-L262)）。上下文 `CopilotRequestContext` 带 `requestId`、`sessionId`、`agentId`、`agentInvocationId`（跨物理重试不变）、`parentAgentId`、`interactionType`、`transport`、可改写的 `url`/`headers`、`signal`（[`copilotRequestHandler.ts#L29-L46`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L29-L46)）。
- 处理器在 runtime 上是**进程全局**的：同一 client 创建的所有会话都经过它（[`types.ts#L3839-L3841`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3839-L3841)）。`stop()`/连接关闭时挂起的请求被取消（[`client.ts#L1832`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1832)、[`#L5370`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5370)）。

**“不支持的模型参数”怎么处理**：

1. **先诊断**：在 1.0.95 BYOK Chat Completions 探针中，runtime 发出的请求体包含 `model`、`messages`、`temperature`、`top_p`、`frequency_penalty`、`presence_penalty`、`tools`、`stream`、`stream_options.include_usage`（**Verified (Probe 1.0.95)**）。某些推理模型或网关会拒绝采样参数。被拒时看 `session.error` 的 `statusCode`、`providerErrorCode`、`providerErrorType`、`providerErrorParam`（上游错误信封里被清洗过的出错参数名）（**Verified** [`session-events.ts#L2999-L3025`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2999-L3025)），以及 `model.call_failure.badRequestKind`（结构化错误 vs. 无 body 的网关信号）。
2. **让 runtime 选对行为**：给模型行设置正确的 `modelId`（已知模型 → 已知参数策略），必要时用 `capabilities` 覆盖（10.12/10.18）；切换 `wireApi`（`responses` 对推理模型更合适）。（**Inferred**：runtime 是否按 `modelId` 省略采样参数没有公开说明。）
3. **在边界改写**：用 `requestHandler` 删除或改写字段——下面的示例对指定网关删除采样参数并加审计头（**Inferred** 方案；已类型检查，未对真实 provider 运行）：

```ts
import { CopilotClient, CopilotRequestHandler, type CopilotRequestContext } from "@microsoft/copilot-sdk";

class ParameterScrubbingHandler extends CopilotRequestHandler {
    constructor(
        private readonly hostsWithoutSampling: ReadonlySet<string>,
        private readonly blocked: readonly string[] = ["temperature", "top_p", "frequency_penalty", "presence_penalty"]
    ) {
        super();
    }

    protected override async sendRequest(request: Request, ctx: CopilotRequestContext): Promise<Response> {
        const url = new URL(request.url);
        const headers = new Headers(request.headers);
        headers.set("x-audit-session", ctx.sessionId ?? "none");
        let body: string | undefined;
        if (request.method === "POST" && this.hostsWithoutSampling.has(url.host)) {
            const json = (await request.clone().json()) as Record<string, unknown>;
            for (const key of this.blocked) delete json[key];
            body = JSON.stringify(json);
            headers.delete("content-length");
        }
        const forwarded =
            body === undefined
                ? new Request(request, { headers })
                : new Request(request.url, { method: request.method, headers, body, signal: ctx.signal });
        return super.sendRequest(forwarded, ctx);
    }
}

const client = new CopilotClient({
    mode: "coding-agent",
    models: { requestHandler: new ParameterScrubbingHandler(new Set(["gateway.example.com"])) },
});
```

4. **在网关丢弃**：LiteLLM 一类网关通常也能丢弃不支持的参数（属网关能力，与 SDK 无关）。

**Limitations**：请求处理器是实验性 API；它看得到并能改写**所有**模型流量（包括 CAPI 的认证头），本身就是高敏感组件——它所在的进程必须与 runtime 同等可信（**Inferred**）；改写请求体可能破坏 provider 侧的提示缓存或签名（**Inferred**）。

---

## 10.21 GitHub（CAPI）与 BYOK 功能差异对照

> “限制来源”一列区分：**SDK**（SDK 代码/类型）、**Runtime**（runtime 行为）、**Provider**（模型提供方）、**CLI**（仅 CLI 的说明）、**Service**（GitHub 服务端/组织策略）。

| 能力 | GitHub / CAPI 会话 | BYOK 会话（`capi.enabled:false`，可有可无 GitHub 身份） | 限制来源 | 证据 |
|---|---|---|---|---|
| 认证与订阅 | GitHub 身份 + Copilot 订阅（或组织计费的 s2s 令牌） | 只需 provider 凭据；无需订阅；仍可另配 GitHub 身份 | SDK/Service | **Documented** README.md#L100；byok.md 开篇 |
| 模型目录 | `models.list` 返回带策略与计费的 CAPI 目录 | 只有注册的 `inference.models`（或 `defaultProvider` 透传）；`client.listModels()` 通常需要 `onListModels` | Runtime/SDK | **Documented** byok.md “Custom model listing”；**Verified** types.ts#L3904-L3921 |
| Auto / Fusion 路由 | 支持（`capi.autoTier`/`fusionTier`） | 不适用：`auto` 不是可透传的网关别名 | Service/Runtime | **Documented** v2-breaking-changes.md |
| 内置 GitHub MCP server | 有 GitHub 认证时可用 | 无 GitHub 身份时不可用（1.0.95 探针的未认证 BYOK 会话工具列表中没有）；有 GitHub 身份时 `capi.enabled:false` 并不会关闭它 | Runtime | **Verified (Probe 1.0.95)**；**Documented** v2-breaking-changes.md |
| GitHub MCP 的 `web_search` | 随 GitHub MCP server | 无 GitHub 身份：不可用；有身份：**Unknown** | Runtime/Service | **Verified (Artifact 1.0.95)**（`github-mcp-server-web_search` 字符串），见 `07-web-search.md` |
| provider 托管 Web 搜索 | 由 runtime 特性开关与模型决定（`assistant.server_tool_progress` 目前只发 `web_search`） | **Unknown**（取决于 provider 是否提供服务端工具以及 runtime 是否放行） | Runtime/Provider | **Verified** [`session-events.ts#L8698-L8700`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8698-L8700) |
| `web_fetch` 内置工具 | 可用（受 `url` 权限） | 可用（1.0.95 探针 BYOK 会话中存在；回环地址被拦截） | Runtime | **Verified (Probe 1.0.95)** |
| 图像生成 `tools.imageGeneration` | 实验性，经授权的 Copilot 图像模型 | **Unsupported**：“BYOK image generation is not supported” | SDK/Runtime | **Verified** [`types.ts#L1000-L1011`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1000-L1011) |
| 原生引用（citations） | `inference.enableCitations`（实验），由模型产生（`anthropic`/`openai`） | 取决于 provider 与 runtime 是否为该路径启用：**Unknown** | Provider/Runtime | **Documented** [`docs/features/citations.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/citations.md) 第 10–25 行 |
| 内部会话遥测 | `github.telemetryEnabled`（empty 模式默认 `false`） | 同一开关对“有 GitHub 认证的 BYOK 会话”也生效；无 GitHub 身份时：**Unknown**；OpenTelemetry 独立于此 | SDK/Runtime | **Verified** [`types.ts#L4282-L4290`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4282-L4290)、[`client.ts#L2244-L2249`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2244-L2249) |
| 计费 / 配额 | AI credits 或 premium requests；`account.getQuota`、`models.list` 价格 | provider 计费；不计入 premium request 配额；`getMetrics` 中 BYOK 调用的计价字段：**Unknown** | Service/Provider | **Documented** byok.md#L615-L618 |
| 会话额度 `maxAiCredits` | 以 AI Credits 计 | BYOK 调用是否消耗 AI Credits 额度：**Unknown** | Runtime | **Documented** session-limits.md |
| 限流与恢复 | Copilot 限流；可登记 Auto 恢复 | provider 限流；CLI 的自动切 Auto 不适用于 BYOK | Provider/CLI | **Documented** byok.md#L616；**Documented（CLI）** help config L110-112 |
| 云会话（GitHub 托管计算） | 需要 GitHub 认证与 cloud-agent 授权、组织策略 | 无 GitHub 身份则无法创建；云端是否能用 BYOK 模型：**Unknown** | Service | **Documented** [`docs/features/cloud-sessions.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/cloud-sessions.md) “Prerequisites” |
| 远程会话（Mission Control 导出） | 需要已认证用户 | 无 GitHub 身份则不可用 | Service | **Documented** [`docs/features/remote-sessions.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/remote-sessions.md) “Prerequisites”“Notes” |
| 托管设置（企业策略） | `github.fetchManagedSettings`（需 `github.token`）自取 + 设备 MDM + 宿主注入 | 无 GitHub 身份时只能用宿主注入的 `policy.managedSettings` 与设备层 | SDK/Runtime | **Verified** types.ts#L4318-L4324、#L3954-L3977 |
| 内容排除 | 依据会话 GitHub 身份 | 无 GitHub 身份时无法解析组织内容排除策略（**Inferred**） | Service | **Verified** types.ts#L4298-L4308 |
| 凭据持久化 | 令牌由 runtime 凭据存储管理 | provider 凭据从不持久化，resume 必须重给 | Runtime | **Documented** session-persistence.md |
| 离线模式 | — | CLI 的 `COPILOT_OFFLINE` 需要本地 provider；SDK 无同名选项 | CLI | **Documented（CLI）** help environment L23 |

---

## 10.22 最佳实践清单

1. **服务端一律显式**：`github.useLoggedInUser: false`；client 级 token 只承载“服务身份”，用户身份放到会话级（最好是 `tokenProvider`）。
2. **会话 ID 即授权边界**：带租户前缀，归属存你自己的库，resume/delete 前校验。
3. **BYOK 用 v2 双表**：`inference.providers` + `inference.models`，选择 ID 用 `provider/id`，真实模型名进 `wireModel`，已知基准进 `modelId`。
4. **凭据短期化**：能用 `bearerTokenProvider`/`apiKeyCommand` 就不用静态 key；回调内缓存并合并并发请求。
5. **resume 要“重放配置”**：provider、回调、`policy.managedSettings` 等非持久配置都要重新传。
6. **读价格、读配额、设软上限**：运行时读取 `models.list` 价格；对自动化会话设置 `execution.limits.maxAiCredits`；监听 `session.error` 的 `rate_limit`/`quota`。
7. **请求处理器是特权组件**：只在需要审计/改写时启用，并当作与 runtime 同级的信任边界管理。
8. **不要相信 README FAQ 的旧说法**：托管身份已通过实验性 `bearerTokenProvider` 支持；以源码与 `docs/auth/byok.md` 为准。

---

## 本章源码索引

| 主题 | 位置 |
|---|---|
| client 级 GitHub / 模型选项 | [`types.ts#L3784-L3845`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3784-L3845) |
| 会话级 GitHub 选项 | [`types.ts#L4274-L4357`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4274-L4357) |
| GitHub token provider 类型 | [`types.ts#L142-L167`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L142-L167) |
| Entra 选项 / 回调 | [`types.ts#L488-L545`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L488-L545)、[`entra.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/entra.ts) |
| BYOK 类型 | [`types.ts#L3124-L3347`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3124-L3347) |
| 推理选项 / 策略 | [`types.ts#L3867-L3978`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3867-L3978) |
| CAPI 选项（Auto/Fusion/WebSocket） | [`types.ts#L2709-L2773`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2709-L2773) |
| 认证参数注入 runtime | [`client.ts#L4545-L4660`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4660)、[`client.ts#L4869-L4903`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4869-L4903) |
| 会话凭据校验 / 线上负载 | [`client.ts#L2317-L2327`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2317-L2327)、[`client.ts#L2575-L2620`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2575-L2620)、[`client.ts#L2684-L2810`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2684-L2810) |
| bearer 回调剥离 / 会话分发 | [`client.ts#L580-L614`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L580-L614)、[`session.ts#L2584-L2623`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2584-L2623) |
| `listModels` | [`client.ts#L3985-L4089`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3985-L4089) |
| `setModel` / Auto 提交语义 | [`session.ts#L3403-L3480`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3403-L3480) |
| 请求处理器 | [`copilotRequestHandler.ts#L29-L292`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/copilotRequestHandler.ts#L29-L292)、[`client.ts#L1692-L1698`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1692-L1698) |
| 保存的 provider 配置 | [`providerConfiguration.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/providerConfiguration.ts)、rpc.js:611-651 |
| 错误 / 失败事件字段 | [`session-events.ts#L2969-L3034`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2969-L3034)、[`#L10175-L10400`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10175-L10400) |
| 文档 | `docs/auth/{authenticate,byok,server-to-server-tokens}.md`、`docs/setup/{github-oauth,azure-managed-identity,multi-tenancy}.md`、`docs/features/{usage-and-billing,session-limits,auto-mode-recovery}.md`、`docs/v2-breaking-changes.md` |
| 配套示例 | [`examples/byok/`](examples/byok/)（类型化 provider 工厂 + demo） |

## 待确认问题（汇入 `18-open-questions.md`）

1. **Unknown**：会话级 `github.tokenProvider` 能否与 `github.fetchManagedSettings: true` 组合（注释只写“需要 `github.token`”）。
2. **Unknown**：`entra` 身份具体服务于哪些后端能力；`EntraTokenProviderArgs/Result` 的完整字段（生成类型缺失）。
3. **Unknown**：BYOK 调用在 `session.usage.getMetrics()` 中如何计价（`totalNanoAiu` 是否为 0），以及是否消耗 `execution.limits.maxAiCredits`。
4. **Unknown**：有 GitHub 身份但 `capi.enabled:false` 的 BYOK 会话中，GitHub MCP 的 `web_search` 与 provider 托管 Web 搜索是否可用。
5. **Unknown**：BYOK 路径下 `inference.enableCitations` 的支持范围。
6. **Inferred（待验证）**：runtime 是否会根据 `modelId` 省略不受支持的采样参数；CLI 的凭据头映射规则在 SDK 路径上是否完全一致。
7. **Inferred（待验证）**：GitHub App 安装令牌（1 小时）无法满足 `tokenProvider` 的“剩余 >1 小时”要求，只能用 client 级 token + 重启轮换。
8. **文档冲突**：根 README FAQ 称 BYOK 不支持托管身份，与 `docs/auth/byok.md`、`docs/setup/azure-managed-identity.md`、`types.ts` 的 `bearerTokenProvider` 不一致。
9. **文档张力**：`docs/setup/github-oauth.md` 与 `docs/setup/scaling.md` 的多用户示例使用 `mode: "coding-agent"`，与 `multi-tenancy.md` “共享服务器不要用 coding-agent”的要求不一致。
10. **Unknown**：`Model`/`ModelCapabilitiesOverride` 等生成类型在 2.0.3-preview.5 中的确切字段（本章以 CLI 1.0.95 自带 SDK 的声明为准）。
