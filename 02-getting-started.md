# 02 · 快速上手：环境准备与第一个 Hello World（Part 2.1–2.2）

> **本章定位**：手册 Part 2。目标是让你在 15 分钟内跑通第一个基于 Microsoft Copilot SDK（Node.js/TypeScript，v2 API）的程序，并且**知道每一行背后发生了什么**。环境准备部分逐项给出依据（源码/文档行号）；Hello World 部分给出完整工程、运行命令、预期输出、逐行解析，以及一张由**源码中真实报错字符串**整理出的排错表。
>
> **配套工程**：[examples/hello-world](examples/hello-world/)（登录用户 / BYOK 两个入口）与 [examples/offline-mock-llm](examples/offline-mock-llm/)（无需任何凭据的离线 agent loop）。
>
> **版本基线**：`@microsoft/copilot-sdk@2.0.3-preview.5`（runtime 1.0.116-5，协议 4），固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1`。证据标签含义同 [01-architecture.md](01-architecture.md)：**Verified** / **Verified (Probe 1.0.95)** / **Verified (Artifact 1.0.95)** / **Documented** / **Inferred** / **Unknown** / **Unsupported**。
>
> **诚实声明**：本研究环境没有 npm registry 访问权，也无法运行协议 4 的 runtime，因此本章的 v2 代码**全部经过针对固定 Commit 源码的 TypeScript 类型检查（tsc 5.8.3，零错误）**，但没有在 v2 runtime 上实际执行；运行期行为以 Copilot CLI 1.0.95 自带 runtime（协议 3）的探针结果为佐证，凡此类结论均标注 **Verified (Probe 1.0.95)**。

---

## 2.1 环境准备

### 2.1.1 版本矩阵

| 组件 | 要求 / 取值 | 证据 |
|---|---|---|
| Node.js | `^20.19.0 \|\| >=22.12.0` | **Verified**：[nodejs/package.json L51-L53](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L51-L53)；**Documented**：[nodejs/README.md L9](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L9) |
| 为什么是这两个下限 | 二者恰好是 Node 默认启用 `require(esm)` 的版本线，推测与包同时提供 ESM/CJS 两套产物、依赖 ESM 模块有关 | **Inferred**（源码与文档均未说明） |
| 模块系统 | ESM 与 CJS 都可用：`exports["."]` 同时提供 `import`（`dist/index.js`）与 `require`（`dist/cjs/index.js`）条件；包本身 `"type": "module"` | **Verified**：[package.json L10-L35](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L10-L35) |
| TypeScript | 任意 5.x 均可消费类型声明；使用 `await using` 需要 **TypeScript ≥ 5.2**，且编译环境要能看到 `AsyncDisposable`/`Symbol.asyncDispose` 声明（`lib` 含 `"ESNext.Disposable"`/`"ESNext"`，或引入了声明它们的 `@types/node`） | **Documented**：[nodejs/README.md L255](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L255)；**Verified**：本研究用 tsc 5.8.3 验证——`lib: ["ES2022"]` 且无 `@types/node` 时报 `TS2318: Cannot find global type 'AsyncDisposable'` 与 `TS2550: Property 'asyncDispose' does not exist on type 'SymbolConstructor'`，加入 `"ESNext.Disposable"` 后通过 |
| SDK 版本 | 本手册：`2.0.3-preview.5`（dist-tag `prerelease`）；稳定版：`2.0.2`（dist-tag `latest`） | **Verified**（npm 元数据） |
| 自带 runtime | `1.0.116-5`（2.0.2 为 `1.0.115`） | **Verified**：[cliVersion.ts L1](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/cliVersion.ts#L1) |
| 运行期依赖 | `koffi 3.3.7`（FFI）、`lossless-json 4.3.3`、`vscode-jsonrpc 10.0.0`、`zod 4.6.7`（全部精确版本） | **Verified**：[package.json L45-L50](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L45-L50) |
| 操作系统 / CPU | Linux（glibc 或 musl）、macOS、Windows；仅 **x64 / arm64** | **Verified**：[runtimeArtifacts.ts L31-L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L31-L40)、[L222-L237](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L222-L237) |
| Copilot CLI | **不需要安装**。它只是"登录并存储凭据"的途径之一；SDK 也不会去 `PATH` 上找 `copilot` | **Documented**：[docs/getting-started.md L27](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L27)、[README.md L123-L127](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L123-L127) |
| 订阅 | 使用 GitHub 身份需要 Copilot 订阅（含免费额度）；**BYOK 不需要** | **Documented**：[README.md L98-L100](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L98-L100) |

### 2.1.2 安装 SDK

```bash
# 本手册使用的预发布版（与固定 Commit 对应），建议精确锁定
npm install @microsoft/copilot-sdk@2.0.3-preview.5

# 或者：稳定版（latest = 2.0.2，配套 runtime 1.0.115）
npm install @microsoft/copilot-sdk

# 开发依赖（运行 .ts 与编译）
npm install -D typescript tsx @types/node
```

**What 会被安装**（**Verified**，npm 元数据）：

| 包 | 内容 | 体积 |
|---|---|---|
| `@microsoft/copilot-sdk` | `dist/`（ESM + CJS + `.d.ts`，含 2.6 MB 级的生成 RPC 声明）、`docs/`、`README.md` | 解包约 4.98 MB，104 个文件 |
| 4 个运行期依赖 | koffi、lossless-json、vscode-jsonrpc、zod | — |
| **恰好一个**平台包 `@microsoft/copilot-sdk-<platform>` | `prebuilds/<platform>/copilot-runtime[.exe]` + `runtime.node` 等 runtime 资产；npm 依据平台包声明的 `os`/`cpu`/`libc` 只装匹配的那一个 | linux-x64 解包约 215 MB（115 个文件） |

8 个平台包：`linux-x64`、`linux-arm64`、`linuxmusl-x64`、`linuxmusl-arm64`、`darwin-x64`、`darwin-arm64`、`win32-x64`、`win32-arm64`，版本与主包精确一致（**Verified**，npm 元数据；平台名单见 [runtimeArtifacts.ts L31-L40](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L31-L40)）。README 说明：平台包包含该 SDK 版本经过验证的 runtime，**启动时不会下载任何东西**；设置 `COPILOT_CLI_PATH` 可改用已有安装（[nodejs/README.md L11-L15](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L11-L15)，**Documented**）。

**runtime 是如何被找到的**：

```mermaid
flowchart TD
    S["client.start()"] --> K{"传输 kind"}
    K -- "spawned-stdio / spawned-tcp" --> P{"连接选项 path ?"}
    P -- 有 --> USE["使用该路径 (原样, 相对路径按 workingDirectory 解析)"]
    P -- 无 --> E{"COPILOT_CLI_PATH (取自 spawn env 或 process.env)"}
    E -- 有 --> USE
    E -- 无 --> B["ensureRuntimeBundle(1.0.116-5)"]
    B --> PL["getRuntimePlatform(): linux / linuxmusl / darwin / win32 + x64 / arm64"]
    PL --> PK["resolvePackageRoot(@microsoft/copilot-sdk-PLATFORM)"]
    PK -- 未找到 --> ERR1["Could not resolve ... Reinstall @microsoft/copilot-sdk"]
    PK --> V["校验 prebuilds/PLATFORM/copilot-runtime 与 runtime.node 存在且非空"]
    V -- 失败 --> ERR2["... is missing required Copilot CLI runtime files"]
    V --> X["chmod +x (POSIX)，Windows 下转为扩展长度路径后 spawn"]
    K -- "inprocess" --> C{"process.env.COPILOT_CLI_PATH ?"}
    C -- 有 --> L1["入口同目录 runtime.node, 否则 prebuilds/PLATFORM-ARCH/runtime.node"]
    C -- 无 --> L2["平台包中 copilot-runtime 旁边的 runtime.node"]
    L1 --> KO["koffi.load()"]
    L2 --> KO
```

依据（**Verified**）：子进程路径解析 [client.ts L1326-L1336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1326-L1336)、[L4617-L4619](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4617-L4619)、[L4672-L4695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4672-L4695)；平台包解析 [runtimeArtifacts.ts L243-L299](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L243-L299)；进程内库解析 [client.ts L796-L839](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L796-L839)、[L4870-L4874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4870-L4874)；Windows 长路径 [client.ts L841-L850](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L841-L850)。

**Limitations / 坑**：

- 用 `--omit=optional`（或旧的 `--no-optional`）安装、或把在 A 平台安装好的 `node_modules` 拷到 B 平台（例如 macOS 上 `npm install` 后整体 `COPY` 进 Linux 容器），都会缺少正确的平台包，启动时报 `Could not resolve @microsoft/copilot-sdk-<platform>…`（[runtimeArtifacts.ts L279-L285](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L279-L285)，**Verified**）。正确做法：在目标平台（或目标基础镜像内）执行 `npm ci`。（拷贝场景为 **Inferred**。）
- Alpine 等 musl 发行版会装 `linuxmusl-*` 平台包；判断依据是 `process.report.getReport().header.glibcVersionRuntime` 是否存在（[runtimeArtifacts.ts L212-L220](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L212-L220)，**Verified**）。
- 离线/内网：需要把主包**和**目标平台包一起同步到私有 registry；或者从 Copilot CLI release 的 `github-copilot-<version>-<platform>.tgz` 中解出完整包目录，并用 `COPILOT_CLI_PATH` 指向其中的 `prebuilds/<platform>/copilot-runtime`（必须保持包内目录结构，runtime 会从包根加载内置 agents/skills/搜索工具，[docs/setup/local-cli.md L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/local-cli.md#L11)，**Documented**）。此时版本兼容由你负责（协议必须为 4）。
- 一个进程只能加载一个 runtime 库：同一进程内两个 client 指向不同的 runtime 包会报错（[ffiRuntimeHost.ts L52-L61](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L52-L61)，**Verified**）。

### 2.1.3 Windows / macOS / Linux 差异

| 主题 | Windows | macOS | Linux | 证据 |
|---|---|---|---|---|
| 平台包 | `win32-x64` / `win32-arm64` | `darwin-x64` / `darwin-arm64` | `linux-*`（glibc）/ `linuxmusl-*`（musl） | **Verified**：[runtimeArtifacts.ts L222-L245](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L222-L245) |
| 启动器文件名 | `copilot-runtime.exe` | `copilot-runtime` | `copilot-runtime` | **Verified**：[runtimeArtifacts.ts L168-L170](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L168-L170)、[L286](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L286) |
| 可执行位 | 不处理 | 自动 `chmod +x` | 自动 `chmod +x`（`noexec` 挂载点上仍会 `EACCES`，**Inferred**） | **Verified**：[runtimeArtifacts.ts L138-L146](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L138-L146) |
| 长路径 | 平台包里的 runtime 路径在 spawn 前转为 `\\?\` 扩展长度形式，规避嵌套 `node_modules` 超过 MAX_PATH；**显式传入的 `path` 不改写** | — | — | **Verified**：[client.ts L841-L850](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L841-L850)、[L4617-L4619](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4617-L4619) |
| 环境变量键 | 合并前统一转大写（大小写不敏感语义） | 区分大小写 | 区分大小写 | **Verified**：[client.ts L4531-L4539](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4531-L4539) |
| 子进程窗口 | `windowsHide: true`，不弹控制台 | — | — | **Verified**：[client.ts L4730-L4742](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4730-L4742) |
| SDK 运行时缓存目录（仅内部 canary 渠道使用；公开构建直接从 `node_modules` 运行） | `%LOCALAPPDATA%\copilot-sdk\runtime` | `~/Library/Caches/copilot-sdk/runtime` | `$XDG_CACHE_HOME/copilot-sdk/runtime` 或 `~/.cache/copilot-sdk/runtime` | **Verified**：[runtimeArtifacts.ts L148-L160](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L148-L160)、[L256-L277](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L256-L277)、[cliVersion.ts L3](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/cliVersion.ts#L3) |
| Copilot 数据目录 | `COPILOT_HOME`，默认 `~/.copilot`（`runtime.baseDirectory` 可改）；进程内宿主另设 `COPILOT_CACHE_HOME=<baseDirectory>/cache` | 同左 | 同左 | **Verified**：[types.ts L3848-L3856](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3848-L3856)、[client.ts L4579-L4584](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4579-L4584) |
| 进程内加载限制 | — | 加固运行时（hardened runtime）的宿主需允许加载 runtime 的签名库；被 Gatekeeper 隔离时可 `xattr -d com.apple.quarantine` | 必须匹配 C 库（glibc/musl） | **Documented**：[docs/setup/in-process-runtime.md L57](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L57)、[L259](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L259)、[docs/troubleshooting/debugging.md L666-L672](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md#L666-L672) |
| 自带二进制排错 | 路径用正斜杠或转义 | GUI 应用不继承 shell `PATH`，传完整路径 | `chmod +x`、`ldd` 检查共享库 | **Documented**：[docs/troubleshooting/debugging.md L633-L696](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md#L633-L696) |

### 2.1.4 认证：五种方式与优先级

```mermaid
flowchart TD
    Q{"你的场景"} -->|本机开发, 已用 Copilot CLI 或 gh 登录| A["默认: 已登录用户<br/>(useLoggedInUser 默认 true)"]
    Q -->|CI / 容器 / 无交互| B["环境变量<br/>COPILOT_GITHUB_TOKEN > GH_TOKEN > GITHUB_TOKEN"]
    Q -->|应用自己拿到 token| C["client 级 github.token<br/>(经 COPILOT_SDK_AUTH_TOKEN 传给自有 runtime)"]
    Q -->|多用户服务| D["会话级 github.token 或 github.tokenProvider<br/>+ mode: empty"]
    Q -->|不用 GitHub 身份| E["BYOK: github.capi.enabled=false<br/>+ inference.providers / defaultProvider"]
```

| 方式 | 怎么做 | 要点 | 证据 |
|---|---|---|---|
| A. 已登录用户（默认） | 事先运行 `copilot login`（Copilot CLI）或 `gh auth login`；代码中什么都不写 | 凭据存于系统钥匙串；`mode: "empty"` 会设置 `COPILOT_DISABLE_KEYTAR=1`，此时不使用钥匙串 | **Documented**：[docs/setup/bundled-cli.md L215-L224](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/bundled-cli.md#L215-L224)、[docs/auth/authenticate.md L15-L22](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L15-L22)；**Verified**：[client.ts L4585-L4591](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4585-L4591) |
| B. 环境变量 | `export COPILOT_GITHUB_TOKEN=…`（优先）/ `GH_TOKEN` / `GITHUB_TOKEN` | 由 runtime 读取，无需改代码；Codespaces 自动注入的 `GITHUB_TOKEN` 不会盖过 `/login` 账号 | **Documented**：[docs/auth/authenticate.md L455-L468](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L455-L468)、[docs/setup/local-cli.md L208-L219](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/local-cli.md#L208-L219)；**Verified (Probe 1.0.95)**：`copilot help environment` 输出 |
| C. client 级 `github.token` | `new CopilotClient({ mode, github: { token } })` | 令牌只进入环境变量 `COPILOT_SDK_AUTH_TOKEN`，命令行只出现 `--auth-token-env COPILOT_SDK_AUTH_TOKEN`；给了 token 时 `useLoggedInUser` 默认变为 false；**附着的 `forTcp` 客户端不允许** | **Verified**：[client.ts L1350-L1353](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1350-L1353)、[L4573-L4575](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4573-L4575)、[L4641-L4643](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4641-L4643) |
| D. 会话级身份 | `createSession({ github: { token } })` 或 `github: { tokenProvider }`（二者互斥） | 每个会话一个 GitHub 身份（内容排除、模型路由、配额都按它计算），用于多租户 | **Verified**：[types.ts L4298-L4317](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4298-L4317)、[client.ts L2317-L2321](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2317-L2321) |
| E. BYOK | `github: { capi: { enabled: false } }` + `inference: { defaultProvider, providers: [...] }` + 显式 `model` | 不需要 GitHub 身份与订阅；仅支持基于 key 的认证（不支持 Entra/托管身份作为 BYOK 凭据，可用 `bearerTokenProvider` 自行换取令牌） | **Documented**：[README.md L106-L110](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L106-L110)、[nodejs/README.md L1984-L2073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1984-L2073)；**Verified**：[types.ts L3914-L3921](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3914-L3921) |

**关闭自动登录**：`github: { useLoggedInUser: false }` → SDK 追加 `--no-auto-login`，并且 runtime 会**连环境变量 token 一并忽略**，只认显式 `github.token`（[types.ts L3792-L3799](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3792-L3799)、[client.ts L4644-L4646](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4644-L4646)，**Verified**；[docs/auth/authenticate.md L600-L602](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L600-L602)，**Documented**）。BYOK 场景推荐这样做，避免意外使用开发机上的个人账号。

**优先级**（runtime 内部解析，**Documented**，[docs/auth/authenticate.md L588-L598](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L588-L598)）：显式 token → `GITHUB_COPILOT_API_TOKEN`+`COPILOT_API_URL` → `COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN` → CLI 登录存储的 OAuth 凭据 → `gh auth`。

**自检**：`await client.getAuthStatus()` 返回 `{ isAuthenticated, authType?, host?, login?, statusMessage? }`，`authType` 取值包括 `"user" | "env" | "gh-cli" | "hmac" | "api-key" | "token" | "account" | "token-provider" | "copilot-api-token"`（[types.ts L3590-L3610](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3590-L3610)，**Verified**）。**Verified (Probe 1.0.95)**：未登录时返回 `{isAuthenticated:false, statusMessage:"Not authenticated"}`——启动 runtime 与查询认证状态都不需要凭据，真正需要凭据的是**发送消息**（届时出现 `session.error`，见 2.2.8）。

更完整的认证、模型与计费讨论见 12-auth-models.md。

### 2.1.5 环境变量一览

**SDK 自己读取的变量**（**Verified**）：

| 变量 | 作用 | 证据 |
|---|---|---|
| `COPILOT_SDK_DEFAULT_CONNECTION` | 未显式指定 `runtime` 时选择默认传输：`inprocess`（或空/未设）/ `stdio`，大小写不敏感；其他值在构造 client 时抛错。显式连接优先 | [types.ts L415-L428](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L415-L428) |
| `COPILOT_CLI_PATH` | 覆盖平台包中的 runtime：子进程模式指向 `copilot-runtime` 可执行文件（取自连接的 `env`，否则 `process.env`）；进程内模式用它定位 `runtime.node` | [client.ts L1326-L1336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1326-L1336)、[L4870-L4874](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4870-L4874) |
| `GITHUB_COPILOT_INTEGRATION_ID` | 仅进程内：转为 `--cli-login-sync-integration-id=<值>` 传给 runtime | [client.ts L4872-L4898](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4872-L4898) |
| `SESSION_ID` | 仅 CLI 扩展：`joinSession()` 用它确定要加入的会话 | [extension.ts L136-L143](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/extension.ts#L136-L143) |

**SDK 为自有 runtime 设置的变量**（**Verified**，[client.ts L4545-L4611](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4611)）：`COPILOT_SDK_AUTH_TOKEN`、`COPILOT_CONNECTION_TOKEN`、`COPILOT_HOME`、`COPILOT_CACHE_HOME`（进程内）、`COPILOT_DISABLE_KEYTAR=1`（empty 模式）、`COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1`（非 empty 模式）、`COPILOT_OTEL_*`/`OTEL_*`（来自 `observability.telemetry`）。不要手动设置它们，用对应的类型化选项代替。

**runtime 读取的变量**（与 SDK 无关的代码路径，供部署参考）：

| 变量 | 作用 | 证据 |
|---|---|---|
| `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN` | GitHub 身份（按此优先级） | **Documented**：[docs/auth/authenticate.md L461-L464](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md#L461-L464) |
| `COPILOT_HOME` | 配置与状态目录，默认 `$HOME/.copilot` | **Verified (Probe 1.0.95)**：`copilot help environment`；SDK 中由 `baseDirectory` 设置 |
| `COPILOT_TELEMETRY_DISABLED=true` | 进程级关闭 Copilot 自有的 GitHub/Entra 认证遥测（必须恰好为 `"true"`）；进程内模式需设置在宿主进程环境中 | **Documented**：[nodejs/README.md L325-L333](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L325-L333) |
| `COPILOT_CONNECTION_TOKEN` | 独立 runtime 服务器的共享密钥（非回环绑定必需） | **Documented**：[docs/setup/backend-services.md L75-L83](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md#L75-L83) |
| `COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1` | 把脱敏的进程日志写到 `<COPILOT_HOME>/logs`（可用 `--log-dir` 改） | **Documented**：[docs/setup/backend-services.md L85](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md#L85)；**Verified (Probe 1.0.95)**：生成了 `logs/process-<ts>-<pid>.log` |
| `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` | 出站代理（若注册了 `network.resolveProxy`，则由回调接管） | **Verified (Probe 1.0.95)**：`copilot help environment`；**Documented**：[nodejs/README.md L41](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L41) |
| `GH_HOST` / `COPILOT_GH_HOST` | GitHub Enterprise（数据驻留）主机名 | **Verified (Probe 1.0.95)**：`copilot help environment` |
| `COPILOT_OFFLINE=true` | 离线模式：跳过 GitHub 认证、遥测、web 工具、GitHub MCP 与自动更新，需要本地模型提供方 | **Verified (Probe 1.0.95)**：`copilot help environment`；官方源码示例 `samples/remaining-services/host.mjs` 也设置了它 |
| `OTEL_*` / `COPILOT_OTEL_*` | OpenTelemetry 导出（SDK 推荐用 `observability.telemetry`） | **Verified (Probe 1.0.95)**：`copilot help monitoring`；见 15-observability.md |
| `COPILOT_PROVIDER_*` | **CLI 层面**的 BYOK 配置；SDK 会话应使用 `inference.providers`，这些变量是否影响 SDK 会话 **Unknown** | **Verified (Probe 1.0.95)**：`copilot help environment` |

> 注：`copilot help environment` 输出来自本机安装的 Copilot CLI 1.0.95，描述的是 CLI/runtime 1.0.95 的行为；runtime 1.0.116-5 可能有增减。

### 2.1.6 选择连接方式（快速决策）

| 你的情况 | 建议 | 参考 |
|---|---|---|
| 本地脚本、CLI 工具、原型 | 默认（进程内），什么都不配 | [01-architecture.md](01-architecture.md) §1.2.2 |
| 需要 runtime 崩溃不影响应用、或要为 runtime 单独设 `env`/工作目录/可执行文件 | `runtime: RuntimeConnection.forSpawnedStdio({...})` | 同上 |
| 部署时想不改代码切换 | 设置 `COPILOT_SDK_DEFAULT_CONNECTION=stdio` | [docs/setup/in-process-runtime.md L186-L188](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md#L186-L188) |
| 多个应用实例共享一个 runtime | 自己运行 `copilot-runtime --server`，客户端用 `forTcp(host, port, { connectionToken })` + `mode: "empty"` | 14-performance-deployment.md |

---

## 2.2 Hello World

### 2.2.1 工程结构

```text
hello-world/
├── package.json        # type: module + scripts；依赖在仓库根目录 package.json（锁定 @microsoft/copilot-sdk@2.0.3-preview.5）
├── tsconfig.json       # NodeNext + ES2022 + ESNext.Disposable
└── src/
    ├── index.ts        # 已登录用户 / 环境变量 token
    └── byok.ts         # BYOK：OpenAI 兼容端点，无需 GitHub 身份
```

完整文件位于 [examples/hello-world](examples/hello-world/)。下面的 `package.json` 是**独立工程**的写法；在本仓库中，所有示例共用根目录 [package.json](package.json) 中的一份依赖（npm workspaces，在仓库根目录 `npm install` 一次即可），因此 `examples/hello-world/package.json` 只保留 `scripts` 等字段，不含 `dependencies`/`devDependencies`。

**package.json**

```json
{
  "name": "copilot-sdk-hello-world",
  "version": "1.0.0",
  "private": true,
  "description": "Minimal Microsoft Copilot SDK v2 (Node.js/TypeScript) hello world: default in-process runtime, logged-in user or BYOK",
  "type": "module",
  "engines": {
    "node": "^20.19.0 || >=22.12.0"
  },
  "scripts": {
    "start": "tsx src/index.ts",
    "byok": "tsx src/byok.ts",
    "typecheck": "tsc --noEmit -p .",
    "build": "tsc -p .",
    "start:dist": "node dist/index.js",
    "byok:dist": "node dist/byok.js"
  },
  "dependencies": {
    "@microsoft/copilot-sdk": "2.0.3-preview.5"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.8.3"
  }
}
```

要点：`"type": "module"` 让 `.ts` 编译产物按 ESM 运行（脚本使用顶层 `await`）；SDK 精确锁定 `2.0.3-preview.5`，平台包随之精确锁定（见 2.1.2）；`tsx` 用于免编译直接运行，`typescript` 用于类型检查与编译。

**tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022", "ESNext.Disposable"],
    "types": ["node"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "rootDir": "src",
    "outDir": "dist",
    "sourceMap": true
  },
  "include": ["src/**/*.ts"]
}
```

要点：`module`/`moduleResolution: NodeNext` 会按包的 `exports` 条件解析到 `dist/index.d.ts`；`lib` 中的 `ESNext.Disposable` 是 `byok.ts` 中 `await using` 所需（已安装 `@types/node` 时其实也能通过，见 2.1.1 的实测）；`skipLibCheck: true` 避免对 SDK 庞大的生成声明（`rpc.d.ts` 约 2 MB）做无意义的全量检查。

### 2.2.2 `src/index.ts`

```typescript
/**
 * Hello World — Microsoft Copilot SDK v2 (Node.js / TypeScript)
 *
 * 传输层：未指定 runtime → RuntimeConnection.forDefault() → 进程内（in-process）原生 runtime
 *        （设置 COPILOT_SDK_DEFAULT_CONNECTION=stdio 可改为 SDK 管理的子进程）
 * 认证：  已登录用户（copilot login / gh auth）或 COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN
 * 运行：  npm start -- "你的问题"        （可用 MODEL 覆盖模型，默认 "auto"）
 */
import { CopilotClient, approveAll, type SessionEvent } from "@microsoft/copilot-sdk";

const model = process.env.MODEL ?? "auto";
const prompt = process.argv.slice(2).join(" ") || "What is 2 + 2? Reply in one short sentence.";
const timeoutMs = Number(process.env.TIMEOUT_MS ?? 120_000);

// v2 中 mode 为必填："coding-agent" = 与 Copilot CLI 相同的默认能力；"empty" = 全部关闭、逐项显式开启
const client = new CopilotClient({ mode: "coding-agent" });

// 诊断信息写 stderr，回答正文写 stdout；流式增量事件过于密集，这里不逐条打印
function logEvent(event: SessionEvent): void {
    if (event.type === "assistant.message_delta" || event.type === "assistant.streaming_delta") {
        return;
    }
    console.error(`[event] ${event.type}`);
}

let exitCode = 0;
try {
    // 可省略：createSession() 会自动 start()。显式调用便于区分"runtime 启动失败"与"会话失败"
    await client.start();
    const status = await client.getStatus();
    console.error(`[runtime] version=${status.version} protocol=${status.protocolVersion}`);

    const auth = await client.getAuthStatus();
    if (auth.isAuthenticated) {
        console.error(`[auth] ${auth.login ?? "(unknown login)"} via ${auth.authType ?? "unknown"}`);
    } else {
        console.error(
            `[auth] not signed in (${auth.statusMessage ?? "unknown"}): run "copilot login", ` +
                `export COPILOT_GITHUB_TOKEN, or try "npm run byok"`
        );
    }

    const session = await client.createSession({
        model,
        // 仅用于演示：批准所有权限请求（shell / write / url / custom-tool ...）
        permissions: { onRequest: approveAll },
        // streaming 打开 assistant.message_delta；onEvent 在 session.create 发出前注册，能收到 session.start 等早期事件
        events: { streaming: true, onEvent: logEvent },
    });
    console.error(`[session] id=${session.sessionId}`);

    let streamed = false;
    session.on("assistant.message_delta", (event) => {
        if (event.agentId) {
            return; // 子代理（sub-agent）的增量不属于本轮主回答
        }
        streamed = true;
        process.stdout.write(event.data.deltaContent);
    });

    try {
        // 返回本次请求对应的最终 assistant.message；超时只停止等待，不会中止 runtime 中的工作
        const reply = await session.sendAndWait({ prompt }, timeoutMs);
        if (!streamed) {
            process.stdout.write(reply?.data.content ?? "(no assistant message)");
        }
        process.stdout.write("\n");
    } finally {
        // 断开会话：释放本地处理器，磁盘上的会话数据保留（可 resumeSession）
        await session.disconnect();
    }
} catch (error) {
    exitCode = 1;
    console.error(`[error] ${error instanceof Error ? error.message : String(error)}`);
} finally {
    // 优雅停止：detach 会话 → runtime.shutdown → 关闭连接 → 释放原生 host；返回清理阶段的错误列表
    const errors = await client.stop();
    for (const stopError of errors) {
        console.error(`[stop] ${stopError.message}`);
    }
}
// 与官方 getting-started 一致：清理完成后显式退出
process.exit(exitCode);
```

> 类型检查状态：本文件与 `byok.ts` 已针对固定 Commit 的 SDK 源码用 tsc 5.8.3（`strict`）检查，**0 个错误**；同时用"故意写错"的反例验证了检查器确实能拦截 v1 选项名（`connection`、`onPermissionRequest`、`provider`）、缺失的 `mode`、不存在的事件类型等。**未在 v2 runtime 上实际运行**（见章首声明）。

### 2.2.3 安装与运行

```bash
# 1+2a) 直接在本仓库中运行：在仓库根目录安装一次依赖，所有示例共用
#       （会额外安装一个与本机匹配的 @microsoft/copilot-sdk-<platform> 平台包）
npm install
cd examples/hello-world

# 1+2b) 或者作为独立工程：复制目录（或手动创建上面的三个文件），再补上 2.2.1 中的依赖
cp -r examples/hello-world ./copilot-hello && cd copilot-hello
npm install --save-exact @microsoft/copilot-sdk@2.0.3-preview.5
npm install -D typescript@^5.8.3 tsx@^4.19.0 @types/node@^22.0.0

# 3) 准备认证（任选其一）
copilot login                      # 需要已安装 Copilot CLI；或使用 gh auth login
export COPILOT_GITHUB_TOKEN="$(your-secret-manager read copilot-token)"   # 不要把 token 写进代码或命令历史

# 4a) 用 tsx 直接运行 TypeScript
npm start -- "What is 2 + 2?"

# 4b) 或者先编译再用 node 运行
npm run build
node dist/index.js "What is 2 + 2?"

# 可选：改用 SDK 管理的子进程（崩溃隔离、可看到 [CLI subprocess] 日志）
COPILOT_SDK_DEFAULT_CONNECTION=stdio npm start
# 可选：指定模型、超时
MODEL=gpt-5 TIMEOUT_MS=180000 npm start -- "Explain JSON-RPC in one paragraph"
```

Windows PowerShell 中设置环境变量的写法：`$env:COPILOT_GITHUB_TOKEN = "<token>"`、`$env:COPILOT_SDK_DEFAULT_CONNECTION = "stdio"`，然后 `npm start`。

### 2.2.4 预期输出

下面是**示意输出**：事件类型取自 Probe 1.0.95 的实测顺序并已过滤为 v2 公共事件类型（[appendix-session-events.md](appendix-session-events.md)）；在 runtime 1.0.116-5、Copilot API 模型、你的账号与仓库配置下，具体事件集合、版本号与回答文本都会不同——**Inferred**。`[...]` 前缀的行写到 stderr，回答正文写到 stdout，二者在终端中会交错。

```text
[runtime] version=1.0.116-5 protocol=4
[auth] your-login via user
[session] id=5b0d6c1e-8a3f-4c55-9f0e-2b7d1a9c4e10
[event] session.start
[event] session.managed_settings_resolved
[event] pending_messages.modified
[event] pending_messages.modified
[event] session.skills_loaded
[event] session.mcp_servers_loaded
[event] session.title_changed
[event] user.message
[event] session.tools_updated
[event] system.message
[event] assistant.turn_start
[event] session.usage_info
[event] assistant.message_start
2 + 2 = 4.
[event] assistant.usage
[event] model.call_finished
[event] assistant.message
[event] assistant.turn_end
[event] assistant.idle
[event] session.idle
```

观察要点：

1. `[session] id=…` 先于 `session.start` 出现：**Verified (Probe 1.0.95)**——runtime 1.0.95 在**第一条消息**被处理时才发出 `session.start` 等会话初始化事件（与文档"A session is saved to disk once it handles a message"一致，[docs/setup/local-cli.md L223](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/local-cli.md#L223)）。`events.onEvent` 的价值在于：无论 runtime 何时发出早期事件，你都不会错过（**Verified**：[types.ts L4598-L4607](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4598-L4607)）。
2. 在 runtime 1.0.95 上，同一位置还会出现 `model.turn_started`、`model.call_start` 等事件——它们是 **1.0.95 内部/旧版事件，v2 公共类型中不存在**，上面的示意输出已将其过滤；不要为它们编写处理逻辑。
3. 如果你的账号未登录，`[auth]` 一行会提示 `not signed in (Not authenticated)`（**Verified (Probe 1.0.95)** 的 `statusMessage`），随后 `sendAndWait` 会以 `This session is not signed in.` 失败（**Documented**，见 2.2.8）。

### 2.2.5 逐行解析

| 行（`src/index.ts`） | 代码 | 背后发生了什么 | 依据 |
|---|---|---|---|
| L9 | `import { CopilotClient, approveAll, type SessionEvent }` | 只导入三个符号；`SessionEvent` 是 159 种事件的可辨识联合类型 | **Verified**：[index.ts L11](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/index.ts#L11)、[types.ts L1652-L1663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1652-L1663) |
| L11-L13 | `model`、`prompt`、`timeoutMs` | 默认模型 `"auto"`（官方 getting-started 同样使用 `auto`，可用性取决于账号权益，**Unknown**）；超时默认 120 s（SDK 默认 60 s） | **Documented**：[docs/getting-started.md L170-L181](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L170-L181) |
| L16 | `new CopilotClient({ mode: "coding-agent" })` | 构造函数**只做校验，不做 I/O**：`mode` 必填；未给 `runtime` → `RuntimeConnection.forDefault()` → 读取 `COPILOT_SDK_DEFAULT_CONNECTION`，默认进程内；`coding-agent` 模式在启动时会开启进程日志（`COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1`） | **Verified**：[client.ts L1209-L1218](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1218)、[types.ts L415-L428](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L415-L428)、[client.ts L4592-L4594](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4592-L4594) |
| L19-L24 | `logEvent` | 通配监听器收到所有事件（含 ephemeral）；监听器里抛出的异常会被 SDK 吞掉，所以这里保持简单 | **Verified**：[session.ts L1744-L1751](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1744-L1751) |
| L29 | `await client.start()` | `doStart()`：定位平台包 → koffi 加载 `runtime.node` → `copilot_runtime_host_start` → `connection_open` → 建立 JSON-RPC 连接 → `connect` 握手并校验协议 = 4 → `state = "connected"` | **Verified**：[client.ts L1620-L1714](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1620-L1714)、[L4870-L4936](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4870-L4936)、[L4096-L4177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4096-L4177) |
| L30-L31 | `client.getStatus()` | 原始请求 `status.get` → `{ version, protocolVersion }` | **Verified**：[client.ts L3927-L3931](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3927-L3931) |
| L33-L41 | `client.getAuthStatus()` | 原始请求 `auth.getStatus`；不需要凭据即可调用，用来在发送消息前给出友好提示 | **Verified**：[client.ts L3936-L3940](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3936-L3940)；**Verified (Probe 1.0.95)** |
| L43-L49 | `client.createSession({...})` | 合并模式默认值 → 客户端生成 UUID → **先**构造会话对象并注册 `onRequest`、`onEvent` → 发送 `session.create`（线路上 `permissions.request = true`、`events.streaming = true`、`includeSubAgentStreamingEvents = true`）→ 校验返回的 `sessionId` → 设置 `capabilities` | **Verified**：[client.ts L2436-L2464](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2464)、[L2558-L2987](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2558-L2987) |
| L46 | `permissions: { onRequest: approveAll }` | 每个需要授权的工具调用（shell/write/url/custom-tool…）都返回 `{ kind: "approve-once" }`；若启用了托管设置会**抛错**，若请求带 `managedApprovalRequired` 则返回 `no-result`。不设 `onRequest` 时请求会一直挂起 | **Verified**：[types.ts L1649-L1663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1649-L1663)、[types.ts L4446-L4452](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4452) |
| L48 | `events: { streaming: true, onEvent }` | `streaming` 让 runtime 推送 `assistant.message_delta`；`onEvent` 在 `session.create` 发出之前注册 | **Verified**：[types.ts L4579-L4607](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4579-L4607)、[client.ts L2646-L2648](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2646-L2648) |
| L53-L59 | `session.on("assistant.message_delta", …)` | 类型化订阅：`event.data.deltaContent` 有精确类型；`agentId` 非空表示来自子代理 | **Verified**：[session.ts L1658-L1715](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1658-L1715) |
| L63 | `await session.sendAndWait({ prompt }, timeoutMs)` | 优先发内部 RPC `session.sendAndWait`（runtime 负责把完成与本消息关联）；不支持时回退为 `session.send` + 观察 `session.idle`。返回本次请求的最终 `assistant.message` 事件（或 `undefined`）。**超时只停止等待，不会中止 runtime 的工作** | **Verified**：[session.ts L1075-L1171](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1075-L1171)、[L1331-L1420](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1331-L1420) |
| L64-L67 | 未收到增量时打印完整内容 | 不管是否流式，最终 `assistant.message` 总会到达 | **Documented**：[nodejs/README.md L1196](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1196) |
| L70 | `await session.disconnect()` | `session.detach`（响应 `success:false` 时再试一次）→ 清空本地处理器；磁盘上的会话保留，可 `resumeSession` | **Verified**：[session.ts L3346-L3370](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3370) |
| L72-L74 | `catch` | 启动失败（缺平台包、协议不匹配）、会话错误（未登录、超时）都会在这里以 `Error.message` 形式出现，对照 2.2.8 | — |
| L77-L80 | `await client.stop()` | detach 剩余会话 → `runtime.shutdown` → 关闭连接 → 释放进程内宿主（清除保活定时器）；**不抛异常**，而是返回 `Error[]` | **Verified**：[client.ts L1745-L2021](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1745-L2021) |
| L83 | `process.exit(exitCode)` | 与官方 getting-started 的写法一致，确保进程退出；在进程内传输下不调用它是否也能自然退出 **Unknown** | **Documented**：[docs/getting-started.md L179-L180](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L179-L180) |

**Best Practices**（本例刻意演示、生产需替换的部分）：

- `approveAll` 只适合演示；生产中实现自己的 `PermissionHandler`，至少对 `shell`/`write`/`url` 做白名单（见 13-security-sandbox.md）。
- 给 `sendAndWait` 设置符合业务的超时，并在超时后显式 `session.abort()`。
- 对多用户服务改用 `mode: "empty"` + 会话级 token + 显式工具白名单（见 03-core-concepts.md、14-performance-deployment.md）。

### 2.2.6 BYOK 变体：`src/byok.ts`

```typescript
/**
 * BYOK 变体：不使用 GitHub 身份，直接调用你自己的 OpenAI 兼容端点。
 *
 *   OPENAI_BASE_URL  必填，例如 https://api.openai.com/v1 或 http://localhost:11434/v1（Ollama）
 *   OPENAI_API_KEY   可选（本地 Ollama 等可不设置）；脚本不会打印它
 *   MODEL            必填，例如 gpt-4.1-mini、llama3.2
 *
 * 运行：npm run byok -- "你的问题"
 */
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
        console.error(`[config] environment variable ${name} is required`);
        process.exit(2);
    }
    return value;
}

const baseUrl = requireEnv("OPENAI_BASE_URL");
const model = requireEnv("MODEL");
const apiKey = process.env.OPENAI_API_KEY;
const prompt = process.argv.slice(2).join(" ") || "Say hello in five words.";

{
    // `await using`（TypeScript >= 5.2，lib 含 ESNext.Disposable）：离开代码块时
    // 先 session[Symbol.asyncDispose]()（= disconnect），再 client[Symbol.asyncDispose]()（= stop）
    await using client = new CopilotClient({
        mode: "coding-agent",
        // 不使用已登录凭据，并忽略 COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN
        github: { useLoggedInUser: false },
    });

    await using session = await client.createSession({
        model,
        // 关闭 Copilot API（CAPI）模型；defaultProvider 要求 capi.enabled=false
        github: { capi: { enabled: false } },
        inference: {
            // 未带 provider 前缀的模型 id 由这个具名连接解析
            defaultProvider: "byok",
            providers: [{ name: "byok", type: "openai", baseUrl, apiKey }],
        },
        // 仅用于演示；生产环境请实现自己的 PermissionHandler
        permissions: { onRequest: approveAll },
    });

    const reply = await session.sendAndWait({ prompt }, 120_000);
    console.log(reply?.data.content ?? "(no assistant message)");
}
process.exit(0);
```

运行：

```bash
# OpenAI
export OPENAI_BASE_URL="https://api.openai.com/v1"
export OPENAI_API_KEY="$(your-secret-manager read openai-key)"
export MODEL="gpt-4.1-mini"
npm run byok -- "Say hello in five words."

# 本地 Ollama（无需 key）
OPENAI_BASE_URL="http://localhost:11434/v1" MODEL="llama3.2" npm run byok
```

**解析**：

| 代码 | 含义 | 依据 |
|---|---|---|
| `github: { useLoggedInUser: false }`（client 级） | 追加 `--no-auto-login`，runtime 不使用钥匙串凭据，也忽略 `COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN` | **Verified**：[types.ts L3792-L3799](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3792-L3799)、[client.ts L4644-L4646](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4644-L4646) |
| `github: { capi: { enabled: false } }`（会话级） | 关闭 Copilot API 模型；`defaultProvider` 要求这一设置 | **Verified**：[types.ts L2717-L2719](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2717-L2719)、[L3914-L3921](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3914-L3921) |
| `inference.providers: [{ name: "byok", type: "openai", baseUrl, apiKey }]` | 具名 provider 连接（`type` 默认 `openai`，可选 `azure`/`anthropic`/`google`；`wireApi` 默认 `completions`）；`apiKey` 可省略（本地模型） | **Verified**：[types.ts L3187-L3270](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3187-L3270)；**Documented**：[nodejs/README.md L1984-L2020](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1984-L2020) |
| `defaultProvider: "byok"` + 顶层 `model` | 未带 `provider/` 前缀的模型 id 由该连接解析；`defaultProvider` **不会**替你选模型，`model` 必须显式给出 | **Verified**：[types.ts L3914-L3921](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3914-L3921)；**Documented**：[nodejs/README.md L2069-L2073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L2069-L2073) |
| `await using client/session` | 离开代码块时逆序释放：先 `session.disconnect()`，后 `client.stop()` | **Verified**：[client.ts L2039-L2041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2039-L2041)、[session.ts L3372-L3375](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3372-L3375) |

**Limitations**：BYOK 下 Copilot 托管的能力不可用或受限——例如 **BYOK 图像生成明确不支持**（**Unsupported**：[types.ts L1004-L1012](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1004-L1012) 中 `ImageGenerationConfig.enabled` 的文档 "BYOK image generation is not supported"，见 09-multimodal.md）；没有 GitHub 身份时 GitHub MCP server、托管 web search 等依赖 GitHub 认证的工具也不会出现（**Verified (Probe 1.0.95)**：未认证 BYOK 会话的工具集中没有它们，见 06-tool-system.md、07-web-search.md）。凭据仅支持 key/bearer 方式（[README.md L110](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L110)，**Documented**）。

### 2.2.7 离线、无凭据的完整 agent loop

想在**没有任何账号与 API key** 的情况下观察完整的"模型 → 工具 → 模型"回路，用 [examples/offline-mock-llm](examples/offline-mock-llm/)：

1. `npm run mock` 启动一个只依赖 Node 内置模块的 OpenAI 兼容 mock（流式/非流式、脚本化的工具调用）；
2. `npm start` 运行 v2 客户端：BYOK provider 指向 `http://127.0.0.1:18080/v1`，注册自定义工具 `add`，打印每个回合的事件序列与回调时序。

该 mock 已在本研究中与 runtime 1.0.95（协议 3）+ CLI 内置 v1 风格 SDK 端到端联调通过（"hello" → `pong`，"ADD 2 and 3 please" → `Tool said: 5`，**Verified (Probe 1.0.95)**）；v2 客户端代码只做了类型检查。事件顺序的逐跳解读见 [01-architecture.md](01-architecture.md) §1.3.11。

### 2.2.8 常见错误与排查

下表的"报错原文"均取自固定 Commit 源码中的 `throw new Error(…)`（或文档明确给出的报错文本），按出现阶段排序。

| # | 报错原文（节选） | 位置 | 常见原因 | 修复 |
|---|---|---|---|---|
| 1 | `mode is required and must be 'coding-agent' or 'empty'` | [client.ts L1211-L1213](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1211-L1213) | v1 写法 `new CopilotClient()` | 显式传 `mode` |
| 2 | `CopilotClient was created with mode: 'empty' but neither 'baseDirectory' nor 'sessionFs' was set…` | [client.ts L1364-L1383](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1364-L1383) | empty 模式要求显式持久化位置 | `runtime: RuntimeConnection.forInProcess({ baseDirectory })`（或 spawned 的同名选项）或配置 `sessionFs` |
| 3 | `CopilotClient is in mode: 'empty' but the session config did not specify 'availableTools'…` | [client.ts L2229-L2238](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2229-L2238) | empty 模式每个会话都要显式选择工具 | `tools: { availableTools: new ToolSet().addBuiltIn(BuiltInTools.Isolated) }` 等 |
| 4 | `Invalid availableTools entry '*': there is no bare wildcard…` | [client.ts L730-L743](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L730-L743) | 写了 `availableTools: ["*"]` | 用 `ToolSet().addBuiltIn("*")` / `.addMcp("*")` / `.addCustom("*")` |
| 5 | `Configure env and workingDirectory on RuntimeConnection.forSpawnedStdio/forSpawnedTcp, not on CopilotClientOptions…` | [client.ts L1242-L1247](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1242-L1247) | v1 风格的顶层 `env`/`workingDirectory` | 移到 spawned 连接选项；会话工作目录用 `createSession({ workingDirectory })` |
| 6 | `env is not supported with RuntimeConnection.forInProcess()…` / `workingDirectory is not supported with RuntimeConnection.forInProcess()…` | [client.ts L1248-L1264](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1248-L1264) | 进程内模式共享宿主进程环境与 cwd | 改用类型化选项、会话级 `workingDirectory`，或换 `forSpawnedStdio` |
| 7 | `Invalid COPILOT_SDK_DEFAULT_CONNECTION value '…'. Expected 'inprocess', 'stdio', or unset.` | [types.ts L425-L427](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L425-L427) | 环境变量拼写错误（如 `tcp`） | 只用 `inprocess`/`stdio`；TCP 需在代码中选择 |
| 8 | `Cannot configure runtime startup options for an attached runtime: github.token, …` | [client.ts L1220-L1241](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1220-L1241) | `forTcp` 客户端设置了 `github.token`/`useLoggedInUser`/`logLevel`/`telemetry`/`baseDirectory`/`sessionIdleTimeoutSeconds` | 在 runtime 服务器侧配置；身份改用会话级 `github.token` |
| 9 | `host must be a hostname or IP address without a scheme, port, or path` / `port must be an integer from 1 through 65535` | [client.ts L1287-L1300](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1287-L1300) | `forTcp("http://localhost:4321", …)` | `forTcp("localhost", 4321)` |
| 10 | `Could not resolve @microsoft/copilot-sdk-<platform>. Reinstall @microsoft/copilot-sdk so its platform package is installed.` | [runtimeArtifacts.ts L279-L285](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L279-L285) | `--omit=optional`、跨平台拷贝 `node_modules`、私有 registry 未同步平台包 | 在目标平台重新 `npm ci`；或设置 `COPILOT_CLI_PATH` |
| 11 | `@microsoft/copilot-sdk-<platform> is missing required Copilot CLI runtime files. Reinstall @microsoft/copilot-sdk.`（cause：`Copilot runtime wrapper not found at …` / `… is empty.`） | [runtimeArtifacts.ts L286-L296](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L286-L296)、[L67-L79](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L67-L79) | 平台包下载不完整/被裁剪（例如镜像构建时删除了大文件） | 清理缓存后重装 |
| 12 | `Unsupported Copilot CLI architecture: ia32.` / `Unsupported Copilot CLI platform: freebsd-x64.` / `Unsupported architecture '…' for in-process FFI hosting.` | [runtimeArtifacts.ts L222-L237](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L222-L237)、[client.ts L814-L818](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L814-L818) | 32 位 Node、非支持平台 | 换 x64/arm64 的 Linux/macOS/Windows，或通过 `forTcp` 连接运行在受支持平台上的 runtime |
| 13 | `FFI runtime library not found at '…'.` | [ffiRuntimeHost.ts L184-L188](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L184-L188) | 进程内模式下 `COPILOT_CLI_PATH` 指向的目录旁没有 `runtime.node` | 指向完整解压的 runtime 包中的 `prebuilds/<platform>/copilot-runtime` |
| 14 | `An in-process FFI runtime library is already loaded from '…'; loading a different library from '…' in the same process is not supported.` | [ffiRuntimeHost.ts L52-L61](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L52-L61) | 同一进程两个 client 用了不同的 runtime | 统一 runtime，或其一改用子进程 |
| 15 | `copilot_runtime_host_start failed (library '…').` / `copilot_runtime_connection_open failed.` | [ffiRuntimeHost.ts L229-L259](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L229-L259) | 原生 runtime 初始化失败（原因不会以文本返回） | 临时设 `COPILOT_SDK_DEFAULT_CONNECTION=stdio` 并 `observability: { logLevel: "debug" }`，查看 `[CLI subprocess]` stderr 与 `~/.copilot/logs` |
| 16 | `Copilot CLI not found at <path>. Set COPILOT_CLI_PATH to use a custom installation.` | [client.ts L4678-L4695](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4678-L4695) | 显式 `path` 写错；**相对路径按子进程工作目录解析** | 使用绝对路径 |
| 17 | `Working directory <dir> does not exist or is not a directory.` / `… cannot be entered: …` | [client.ts L4697-L4720](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4697-L4720) | spawned 连接的 `workingDirectory` 无效 | 修正目录或权限 |
| 18 | `Failed to start CLI server: spawn … EACCES` / `CLI server exited with code N\nstderr: …` | [client.ts L4777-L4830](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4777-L4830) | 无执行权限（`noexec` 挂载）、缺共享库、runtime 启动即崩溃 | 看附带的 stderr；`chmod +x`、`ldd` |
| 19 | `Timeout waiting for CLI server to start` | [client.ts L4832-L4844](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4832-L4844) | spawned-tcp 30 s 内没有打印 `listening on port N` | 看报错附带的 stdout/stderr 尾部 |
| 20 | `Failed to connect to CLI server: connect ECONNREFUSED …` / `Timeout connecting to CLI server` | [client.ts L5043-L5075](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L5043-L5075) | `forTcp` 的服务器未启动、端口错误、防火墙 | 确认 `copilot-runtime --server --port N` 在运行 |
| 21 | `SDK protocol version mismatch: SDK supports versions 4-4, but server reports version N…` | [client.ts L4162-L4174](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4162-L4174) | `COPILOT_CLI_PATH`/`forTcp` 指向的 runtime 版本不匹配（例如 Copilot CLI 1.0.95 自带的 runtime 是协议 3） | 去掉覆盖、使用 SDK 自带 runtime，或升级 runtime |
| 22 | `Client is not connected. Call start() first.` | [client.ts L1130-L1133](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1130-L1133) | 在 `start()` 之前访问 `client.rpc.*`（原始 RPC 不会自动启动） | 先 `await client.start()` |
| 23 | `Client not connected` | [client.ts L3955-L3956](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L3955-L3956) | runtime 已崩溃/连接已关闭后调用 `ping()` 等 | `await client.start()` 重启，再 `resumeSession` |
| 24 | `Client disconnected during session initialization` | [client.ts L1551-L1554](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L1554) | 在 `stop()`/`forceStop()` 进行中调用 `start()`/`createSession()` | 等 `stop()` 完成后再启动 |
| 25 | `Session is disconnected` | [session.ts L1539-L1542](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1539-L1542)、[L1689-L1691](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1689-L1691) | 在 `disconnect()`/`stop()` 之后继续使用会话对象 | `resumeSession(id, config)` 得到新对象 |
| 26 | `Session disconnected while waiting for a response` | [session.ts L1552-L1553](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1552-L1553) | 等待期间 client 停止或 runtime 崩溃 | 见 01-architecture.md §1.2.12 的恢复流程 |
| 27 | `Timeout after 60000ms waiting for session.idle`（或 `… waiting for response completion`） | [session.ts L1369](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1369)、[L1294-L1301](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1294-L1301) | 任务确实很长；**没设 `permissions.onRequest`，工具调用在等权限**；模型端卡住 | 增大超时并 `abort()`；配置 `onRequest`；订阅 `permission.requested` 排查 |
| 28 | `This session is not signed in.`（`session.error`，`errorCode: "no_account"`） | [docs/troubleshooting/debugging.md L321-L325](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md#L321-L325)（**Documented**） | 没有任何可用的 GitHub 凭据 | `copilot login` / 设置 `COPILOT_GITHUB_TOKEN` / 改用 BYOK |
| 29 | `approveAll cannot be used when managed settings are enabled` | [types.ts L1652-L1655](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1652-L1655) | 设置了 `github.fetchManagedSettings: true`（或托管策略） | 实现尊重 `managedApprovalRequired` 的自定义 handler |
| 30 | `provider is no longer supported; use inference.providers and inference.models` / `inference.provider is no longer supported; …` | [optionsCompatibility.ts L106-L111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/optionsCompatibility.ts#L106-L111)、[client.ts L2322-L2326](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2322-L2326) | v1 的 `provider: {...}` | 改为 `inference: { providers: [...], defaultProvider }` |
| 31 | `github.token and github.tokenProvider are mutually exclusive` | [client.ts L2317-L2321](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2317-L2321) | 会话级同时给了两者 | 二选一 |
| 32 | `The requested run was aborted before completion.` | [session.ts L1168-L1170](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1168-L1170) | 等待期间有人调用了 `session.abort()` | 预期行为；按需重试 |
| 33 | `TS2318: Cannot find global type 'AsyncDisposable'` / `TS2550: Property 'asyncDispose' does not exist on type 'SymbolConstructor'`（编译期） | TypeScript | 使用 `await using` 但 `lib` 未包含 `ESNext.Disposable` 且未引入 `@types/node` | 在 `lib` 中加入 `"ESNext.Disposable"`，或安装 `@types/node`；TypeScript ≥ 5.2 |

**排错三板斧**：

1. 打开调试日志：`observability: { logLevel: "debug" }`——SDK 会在 stderr 打印 `[copilot-sdk] …` 计时信息（[client.ts L1165-L1177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1165-L1177)），子进程模式下 runtime 的 stderr 以 `[CLI subprocess]` 前缀转发（**Verified**）。
2. 查看 runtime 进程日志：`coding-agent` 模式默认开启，位于 `<COPILOT_HOME>/logs/process-<timestamp>-<pid>.log`（**Documented**：[docs/troubleshooting/debugging.md L123-L132](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md#L123-L132)；**Verified (Probe 1.0.95)**）。
3. 隔离变量：先 `await client.ping()` 与 `getStatus()` 验证"启动+握手"，再 `getAuthStatus()` 验证身份，最后才发消息——本例的 `index.ts` 正是按这个顺序组织的。

---

## 本章源码索引

| 主题 | 位置 |
|---|---|
| Node 版本、依赖、exports | [nodejs/package.json L10-L60](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/package.json#L10-L60) |
| 安装与平台包说明 | [nodejs/README.md L5-L25](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L5-L25) |
| 平台识别与平台包解析 | [runtimeArtifacts.ts L31-L299](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L31-L299) |
| runtime 路径解析（子进程 / 进程内 / Windows） | [client.ts L791-L850](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L791-L850)、[L1326-L1336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1326-L1336)、[L4616-L4720](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4616-L4720)、[L4870-L4903](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4870-L4903) |
| 默认连接与环境变量 | [types.ts L350-L429](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L350-L429)、[client.ts L4531-L4611](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4531-L4611) |
| 认证选项 | [types.ts L3784-L3811](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3784-L3811)、[L4275-L4357](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4275-L4357)、[L3590-L3610](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3590-L3610) |
| BYOK 选项 | [types.ts L3187-L3270](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3187-L3270)、[L3868-L3928](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3868-L3928)、[nodejs/README.md L1984-L2073](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md#L1984-L2073) |
| `approveAll` / 权限选项 | [types.ts L1641-L1663](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1641-L1663)、[L4446-L4479](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4446-L4479) |
| 事件选项 | [types.ts L4579-L4608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4579-L4608) |
| 启动 / 握手 / 停止 | [client.ts L1551-L2041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1551-L2041)、[L4096-L4177](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4096-L4177) |
| 会话创建 | [client.ts L2436-L2987](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2436-L2987) |
| 发送 / 等待 / 断开 | [session.ts L1028-L1420](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1028-L1420)、[L3346-L3401](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L3346-L3401) |
| 官方入门与排错 | [docs/getting-started.md L1-L187](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/getting-started.md#L1-L187)、[docs/setup/bundled-cli.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/bundled-cli.md)、[docs/auth/authenticate.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/auth/authenticate.md)、[docs/troubleshooting/debugging.md](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/troubleshooting/debugging.md) |
| 本章示例 | [examples/hello-world](examples/hello-world/)、[examples/offline-mock-llm](examples/offline-mock-llm/) |

## 待确认问题

1. **v2 Hello World 未实际运行**：本研究无法安装 `@microsoft/copilot-sdk@2.0.3-preview.5`（无 registry 访问）也无法运行协议 4 的 runtime；示例仅经类型检查。首次在联网环境运行后，应回填真实输出（事件集合、`status.version`、`authType` 取值）。
2. **Node 版本下限的原因**（`^20.19.0 || >=22.12.0`）：推测与 `require(esm)` 默认启用有关 —— **Inferred**。
3. **进程内传输下不调用 `process.exit()` 是否会挂住进程** —— **Unknown**（官方示例显式退出；SDK 会在清理后清除保活定时器）。
4. **`model: "auto"` 的可用性**取决于账号权益与 runtime 的 Auto 路由支持 —— **Unknown**。
5. **`tsx`（esbuild）对 `await using` 的支持**：TypeScript 编译路径已验证；`tsx` 路径依赖其内置 esbuild 版本，**Inferred** 可用（官方 `nodejs/examples/basic-example.ts` 也在顶层使用 `await using`）。
6. **CLI 层面的 `COPILOT_PROVIDER_*`、`COPILOT_OFFLINE` 等环境变量对 SDK 会话是否生效** —— **Unknown**（只在 Copilot CLI 1.0.95 的帮助文本中出现）。
7. **musl 检测的回退不一致**：`runtimeArtifacts.isMusl()` 在拿不到 `process.report` 时判定为 musl，而 `client.ts` 中进程内路径的 `isMusl()` 判定为 glibc（[runtimeArtifacts.ts L212-L220](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/runtimeArtifacts.ts#L212-L220) vs [client.ts L826-L839](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L826-L839)，**Verified** 代码差异）；在 `process.report` 被禁用的环境中的实际影响 —— **Unknown**。
8. **runtime 1.0.116-5 下 `getAuthStatus()` 的具体字段/取值**（Probe 1.0.95 只观察到未登录形态）—— **Unknown**。
9. **跨平台拷贝 `node_modules` 导致缺平台包**的结论来自 npm 可选依赖的平台过滤机制 —— **Inferred**。
