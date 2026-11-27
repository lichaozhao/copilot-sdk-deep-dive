# 13 · 安全模型、沙箱与隔离（Part 11）

> **版本基线**：`microsoft/copilot-sdk@bfdaceb1`（SDK `2.0.3-preview.5`，runtime `1.0.116-5`）。运行时行为证据来自本地 runtime **1.0.95** 离线探针，可能与 1.0.116-5 不同。
>
> **引用约定**同 `12-auth-models.md`：`rpc.js:N` = 已发布 `dist/generated/rpc.js` 第 N 行；`CLI help <topic>` = 本地 **Copilot CLI 1.0.95** 帮助输出（**CLI 行为说明，不等于 SDK 契约**）；
> `CLI SDK typings` = CLI 1.0.95 自带的 `copilot-sdk/generated/rpc.d.ts`（用于补全镜像中缺失的生成类型，如 `SandboxConfig`）。

本章区分四个经常被混为一谈的东西：

| 层次 | 它是什么 | 在 Copilot SDK 体系中的现状 |
|---|---|---|
| **应用级权限控制** | runtime 的权限引擎 + 你的 `permissions.onRequest` + hooks + 托管策略 + 工具过滤 | **已实现**（SDK + runtime） |
| **runtime 命令沙箱** | 对 shell 命令（可选：stdio MCP/LSP 服务器）施加 OS 级限制（macOS Seatbelt / Linux bubblewrap / Windows BaseContainer，经 MXC） | **已实现但为实验性、默认关闭**，通过 `permissions.sandbox` 开启 |
| **进程隔离** | runtime 跑在独立进程（spawned stdio/TCP 或独立 server） | **已实现**（传输方式）；只提供崩溃隔离与独立配置，**不是安全沙箱** |
| **容器 / 虚拟机隔离** | Docker/Kubernetes、gVisor、Kata、Firecracker | **不是 SDK 功能**；是你需要集成的架构模式 |

相关章节：工具调用链与 hooks 见 `06-tool-system.md`，MCP 见 `10-mcp-custom-tools.md`，Web 工具见 `07-web-search.md`，身份与密钥来源见 `12-auth-models.md`，部署拓扑见 `14-performance-deployment.md`。

---

## 11.1 SDK 本身提供沙箱吗？——不提供

**What**：

- 默认传输是 **in-process**：SDK 通过 C ABI 把原生 Rust runtime 加载进你的应用进程。根 README 明确写着“In-process hosting provides neither crash isolation nor a sandbox”（**Documented** [`README.md#L63`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L63)）。in-process 指南进一步警告：runtime 库中的 Rust panic 会终止你的应用，哪怕只发生在处理单个请求时；runtime 在你的进程内运行原生代码，**工具仍然可以派生子进程**（**Documented** [`docs/setup/in-process-runtime.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/in-process-runtime.md) 开头 WARNING 与 “How it works”）。v2 迁移指南重复了同样的警告（**Documented** [`docs/v2-breaking-changes.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/v2-breaking-changes.md) 第 35 行）。
- **spawned 子进程**（`forSpawnedStdio`/`forSpawnedTcp`）的定位是“需要崩溃隔离或按 client 配置进程时使用”（**Documented** [`README.md#L67`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L67)）。SDK 用 Node `spawn` 启动它，选项只有 `stdio`、`cwd`、`env`、`windowsHide`（**Verified** [`client.ts#L4727-L4743`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4727-L4743)）——没有切换 uid/gid、没有命名空间，所以子进程与你的应用是**同一个 OS 用户**（**Inferred**）。
- **独立 runtime server**（`copilot-runtime --server` + `forTcp`）可以部署到另一台机器或另一个容器；默认只接受回环连接且无需认证，绑定非回环地址时会把“整个 runtime（会话、shell 与文件工具、配置的 GitHub 令牌）”暴露给能访问该端口的任何人，因此强制要求 `COPILOT_CONNECTION_TOKEN`，否则拒绝启动（**Documented** [`docs/setup/backend-services.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/backend-services.md) “Step 1”）。TCP 是**明文**（无 TLS）（同文件开头）。

**Why it matters**：`mode: "coding-agent"` 默认暴露 CLI 的一方工具，“类似用 `--allow-all` 运行 CLI”，只是每次执行仍经权限处理器（**Documented** [`README.md#L131`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/README.md#L131)）；类型注释也警告这种 mode 的工具“能跨会话操作并访问宿主 OS 环境”，不要用于服务端多用户（**Verified** [`types.ts#L443-L455`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L443-L455)）。所以“SDK 没有沙箱”+“默认工具很强”= 必须由你来设计边界。

**How（按需要的隔离强度选择传输）**：

| 需求 | 选择 | 你得到的 | 你没得到的 |
|---|---|---|---|
| 最少运维 | in-process（默认） | 零子进程、零端口 | 崩溃隔离、任何安全边界 |
| runtime 崩溃不拖垮应用；独立 `env`/`cwd` | `forSpawnedStdio({ env, workingDirectory, baseDirectory })` | 进程边界、可最小化的环境变量 | OS 用户/文件系统隔离 |
| 把 runtime 放进别的机器/容器 | `copilot-runtime --server` + `forTcp(host, port, { connectionToken })` | 部署层面的任意隔离（容器、VM） | 传输加密（需自建 TLS 隧道/sidecar，**Inferred**） |

**Limitations**：即便用 spawned 传输，`env` 未指定时子进程**继承整个 `process.env`**（**Verified** [`client.ts#L1326-L1329`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1326-L1329)）；提供 `env` 时则**替换**继承（`{}` 清空），SDK 只追加它自己管理的变量（**Documented** [`nodejs/README.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md) 第 315 行；**Verified** [`types.ts#L287-L292`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L287-L292)）。in-process 不允许传 `env`/`workingDirectory`（[`client.ts#L1248-L1264`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1248-L1264)）。

**Best Practices**：服务端至少使用 spawned 传输并显式传入最小 `env`；多租户必须 `mode: "empty"`；需要真正的隔离时，把 runtime（或工具执行）放进容器/VM（11.8–11.10）。

**Source**：README.md、in-process-runtime.md、backend-services.md、[`client.ts#L1209-L1384`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1209-L1384)。

---

## 11.2 runtime 命令沙箱：`permissions.sandbox`

### What

`SessionPermissionOptions.sandbox?: SandboxConfig`：在 MCP 服务器或会话工具启动**之前**应用的沙箱配置；语义与 `session.rpc.options.update({ sandboxConfig })` 相同并经过托管策略校验；与策略冲突会让 create/resume 失败；相同的后续更新不会重启 MCP 服务器；**冷 resume 需重新提供**；需要 runtime 版本支持（**Verified** [`types.ts#L4461-L4468`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4461-L4468)）。v1 的 `sandboxConfig` 迁移为 `permissions.sandbox`（**Documented** v2-breaking-changes.md 第 198 行）。`SandboxConfig` 从生成的 rpc 重新导出（[`types.ts#L76`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L76)），标注 `@experimental`。

### Why

没有沙箱时，shell 命令“以你的用户账号直接在机器上运行：能读写删除你能访问的任何位置、访问机器能到达的任何网络、不受限制地使用你的凭据”（**Documented（CLI）** `CLI help sandbox` 第 22–29 行）。沙箱把单条命令的“爆炸半径”限制在策略之内。

### How：配置形状

pinned 镜像缺少生成的类型，下表来自 CLI 1.0.95 自带 SDK 的声明（**Verified (Artifact 1.0.95)**，`CLI SDK typings` 第 21652–21853 行；2.0.3 可能增减字段），语义说明同时参考 `CLI help sandbox`（**Documented（CLI）**）：

| 字段 | 含义 | 默认 |
|---|---|---|
| `enabled` | 是否为会话启用沙箱 | 必填 |
| `userPolicy.filesystem.readwritePaths` / `readonlyPaths` / `deniedPaths` / `clearPolicyOnExit` | 合并进自动发现的基础策略的读写/只读/拒绝路径 | — |
| `userPolicy.network.allowedHosts` | 经内置沙箱代理允许的主机；**非空即“默认拒绝”**；支持精确主机名、IP、`*.example.com` | 空=允许所有未被阻止的主机 |
| `userPolicy.network.blockedHosts` | 拒绝列表，优先于允许列表；域名同时拒绝其子域；`*` 拒绝一切 | — |
| `userPolicy.network.allowOutbound` / `allowLocalNetwork` | 是否允许出站 / 是否允许访问本地与回环地址 | — |
| `userPolicy.network.proxy` | 上游 HTTP(S) 代理（`url`/`username`/`password`；密码可为 `${secret:…}` 或 `${VAR}` 引用；URL 中嵌入凭据会被拒绝） | — |
| `userPolicy.seatbelt.keychainAccess` | macOS：沙箱内能否访问钥匙串（仅配置文件可设） | — |
| `addCurrentWorkingDirectory` | 自动把当前工作目录加入读写路径 | `true` |
| `allowDevToolAccess` | 自动授予 PATH/工具链目录与常见开发缓存的读（部分为读写）权限 | `true` |
| `sandboxMcpServers` / `sandboxLspServers` | 会话启动的 stdio MCP / LSP 服务器是否也进沙箱（只有显式 `false` 才退出） | `true` |
| `allowBypass` | 是否允许工具为单条命令申请“在沙箱外运行”（仍需权限审批）；**fail-closed：省略即不提供绕过** | `false` |
| `auth.git` / `auth.gh` | 经本地“掩码代理”为沙箱内的 git / `gh` 提供认证（子进程只拿到假值） | `false` |
| `credentials.envVars.<NAME>.injectHosts` | 额外的环境变量凭据掩码：子进程拿到随机哨兵值，代理只在发往批准主机的 HTTPS 请求头里替换为真值 | — |

> CLI 的交互式 `/sandbox enable` 会“播种”一个起始策略：文件系统限于工作目录、PATH 目录、临时目录与用户主目录；允许出站；git/`gh` 走掩码代理；提供单命令绕过（`CLI help sandbox` 第 228–231 行）。**SDK 不会替你播种**——你传什么就是什么（**Inferred**）。

### Internals：技术底座与覆盖范围（**Documented（CLI）** `CLI help sandbox`）

- 由 **Microsoft Execution Containers (MXC)** 提供跨平台抽象：CLI 描述策略，MXC 用各平台原生机制执行（第 12–20 行）。
- 平台后端与前置条件（第 45–64 行）：
  - macOS：Seatbelt（`sandbox-exec`）。
  - Linux：bubblewrap，需 PATH 上 `bwrap` ≥ 0.5.0；每个沙箱还运行在私有网络命名空间，需要 `slirp4netns`、util-linux ≥ 2.35（`unshare --map-current-user --keep-caps`、`nsenter`）、`iptables`/`ip6tables` 及其 `-restore`、`/dev/net/tun` 读写；非特权主机通常需要 `nf_tables` 后端。主机支持探测**只检查** `bwrap` 版本，不检查命名空间前置条件。
  - Windows：MXC ProcessContainer + BaseContainer。
- **覆盖范围**：沙箱限制的是 **shell 命令**；内置文件编辑**不是 OS 级沙箱**，只是“尽力而为”地遵循同一策略（第 3–6 行）；本地（stdio）MCP/LSP 服务器可选进入沙箱，**远程（HTTP/SSE）MCP 服务器永远不进沙箱**（第 106–108 行）。
- **环境变量**：沙箱进程仍继承你的 shell 环境（除固定黑名单外），所以未配置掩码的其他凭据（例如 `AWS_ACCESS_KEY_ID`）在沙箱内依然可见（第 39–43 行）。
- **不支持的主机**：若沙箱已开启（`--sandbox`、保存的设置或组织策略）而主机无法运行，**每条沙箱化 shell 命令与每个沙箱化 MCP/LSP 服务器都会失败**（第 66–72 行）。
- **组织强制**：组织策略可要求沙箱（形成“managed floor”）；策略留着 `allowBypass` 时可逐命令绕过或本会话关闭；策略设 `allowBypass: false` 时沙箱强制、无法关闭，无法运行沙箱的主机将完全不能执行 shell 命令（第 74–83 行）。

### Internals：SDK 可见的事件与 RPC（**Verified**）

| 面 | 内容 | 证据 |
|---|---|---|
| `client.rpc.sandbox.getHostSupport()` | 报告运行 runtime 的主机能否运行命令沙箱（每进程检查一次 `supported`，能力可能随安装软件包而变） | rpc.js:886-890 |
| `session.rpc.sandbox.getState()` / `getEnforcementStatus()` | 会话的权威有效策略、来源归因与临时选择 / 托管策略是否要求强制以及是否已永久阻塞 | rpc.js:4623-4633 |
| `session.rpc.sandbox.grantPathForRequest(...)` | 把挂起的升级请求所给的 `sandboxPathGrant` 加入会话策略并批准，被阻止的操作**在沙箱内**重跑（不持久化） | rpc.js:4657-4663 |
| `session.rpc.sandbox.disableForSession(...)` | 在策略允许绕过时，关闭本会话剩余时间的沙箱并批准该挂起的绕过请求 | rpc.js:4649-4655 |
| `session.rpc.sandbox.getCredentialSuggestions()` | 列出新沙箱 shell 可见、尚未被掩码覆盖的可能含密钥的环境变量名（从不返回值） | rpc.js:4643-4647 |
| `session.rpc.sandbox.getRemoteMcpEgress(...)` | 解析远程 MCP 端点在会话沙箱下的出口 | rpc.js:4669-4675；官方示例 [`session-policy.ts#L31-L39`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-policy.ts#L31-L39) |
| `client.rpc.sandbox.proxyCa.*` | 凭据代理 CA 的创建/信任/轮换/移除（对应 CLI `copilot sandbox ca ...`） | rpc.js:765-883；`CLI help cmd-sandbox` |
| 事件 `session.sandbox_state_changed`（ephemeral） | 实时策略迁移后的只读状态：`config`（含当前 managed floor）、`configSource`、`disabledForSession`、`sessionOverride`、`autoApproveBypass`、`revision`、`incarnation` | [`session-events.ts#L2075-L2147`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2075-L2147) |
| `tool.execution_complete.data.sandboxed` | 该次工具执行是否在沙箱容器内运行 | [`session-events.ts#L11074-L11077`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11074-L11077) |
| 权限请求上的绕过字段 | `shell`/`write`/`read`/`url` 请求可带 `requestSandboxBypass`、`requestSandboxBypassReason`；`shell` 还可带 `requestSandboxPermissive`（只记录不阻断文件/进程访问、网络策略仍生效的“宽松重试”）；`sandboxPathGrant` 给出让操作留在沙箱内的路径授权 | [`session-events.ts#L13251-L13282`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13251-L13282)、[`#L13327-L13352`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13327-L13352) |

要点：

- **绕过只能由工具发起，模型无法直接要求**；这只是“请求”，只有用户批准该权限请求后命令才会在沙箱外运行；宿主应在审批 UI 中突出风险（[`session-events.ts#L13251-L13254`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13251-L13254)）。
- **Assisted 模式永远不会自动批准沙箱绕过**：判官不被咨询，排除原因 `sandbox-bypass`（[`session-events.ts#L1575`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1575)、[`#L1467`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1467)、[`#L13705-L13706`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13705-L13706)）。
- 任务说明中提到的 `sandbox.decision` 事件：在固定提交的 `session-events.ts`（共 159 种事件类型，见[附录 B：会话事件类型索引](appendix-session-events.md)）中**未找到**该类型，只有 `session.sandbox_state_changed`——**Unknown**（可能是旧名或其他宿主的事件，不能据此断言“不支持”）。
- 上表的公开方法之外，还有大量 `sandbox.*` 方法属于 `createInternalServerRpc`（平台支持探测、设置持久化、代理密码存储等），不是公共 API（rpc.js:2577-2775；完整清单见[附录 A：JSON-RPC 方法索引](appendix-rpc-methods.md)）。

### Limitations

- 实验性；需要 runtime 版本支持；**只覆盖 shell 命令（及可选 MCP/LSP）**，不覆盖 runtime 进程本身、SDK 进程中运行的**自定义工具 handler**、远程 MCP、内置文件编辑（尽力而为）。
- Linux 前置条件（用户命名空间、网络命名空间、`/dev/net/tun`、iptables）在常见的加固容器里往往不可用——在容器中启用沙箱可能需要放宽容器的 seccomp/capabilities，这与容器加固存在张力（**Inferred**）。
- 凭据掩码只替换 **HTTPS 请求头**；明文 HTTP、URL、请求体、会对假值签名的客户端、证书锁定/客户端证书、HTTP/2-only 客户端可能不工作；被批准的绕过命令拿到真实凭据（**Documented（CLI）** 第 172–179 行）。
- 托管层可以用 `policy.excludedManagedSettings: ["sandbox"]` 让“自行在外部处理沙箱”的受信宿主排除该托管设置；**不持久化，resume 要重给**（**Verified** [`types.ts#L3934-L3947`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3934-L3947)）——只有你确实有外部隔离时才这么做。

### Best Practices

1. 先 `client.rpc.sandbox.getHostSupport()` 再开启；不支持就**拒绝**启动高风险会话，而不是静默关闭沙箱。
2. `allowBypass: false`、`allowDevToolAccess: false`（显式列出构建所需路径）、`deniedPaths` 覆盖密钥目录、`allowedHosts` 非空（默认拒绝）。
3. 在 `onRequest` 中对 `requestSandboxBypass === true` 一律拒绝或转人工；对 `sandboxPathGrant` 按你的路径白名单决定是否调用 `grantPathForRequest`。
4. 订阅 `session.sandbox_state_changed` 写审计日志；用 `tool.execution_complete.data.sandboxed` 做合规统计。

### Example（片段，完整版见 11.6 的加固会话，已类型检查；`SandboxConfig` 在类型检查环境中为 `any`，字段按上表书写）

```ts
import type { CopilotClient, PermissionHandler } from "@microsoft/copilot-sdk";

declare const client: CopilotClient;
declare const workspace: string;
declare const secretsDir: string;
declare const decide: PermissionHandler; // 见 11.6
declare function audit(...fields: unknown[]): void;

const support = await client.rpc.sandbox.getHostSupport();
console.log("sandbox host support:", JSON.stringify(support));
const session = await client.createSession({
    model: "auto",
    workingDirectory: workspace,
    tools: { availableTools: ["view", "grep", "glob", "edit", "bash"] },
    permissions: {
        onRequest: decide, // 见 11.6
        sandbox: {
            enabled: true,
            allowBypass: false,
            addCurrentWorkingDirectory: true,
            allowDevToolAccess: false,
            userPolicy: {
                filesystem: { deniedPaths: [secretsDir] },
                network: { allowOutbound: true, allowLocalNetwork: false, allowedHosts: ["registry.npmjs.org", "github.com"] },
            },
        },
    },
});
session.on("session.sandbox_state_changed", (e) => audit("sandbox", e.data.revision, e.data.configSource));
```

**Source**：[`types.ts#L4445-L4479`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4445-L4479)、`CLI help sandbox`、`CLI SDK typings`、rpc.js 的 `sandbox`/`session.sandbox` 命名空间。

---

## 11.3 Shell 命令在哪里运行？以谁的身份？

**What**：内置 shell 工具（`bash` 等）由 **runtime** 派生子进程执行，不在 SDK 进程里。1.0.95 探针中，BYOK 会话的 `bash` 工具执行了 `echo hello-from-bash` 并把输出回给模型（**Verified (Probe 1.0.95)**，`probe3.json`）。命令的工作目录是会话的 `workingDirectory`（“工具操作相对该目录”，**Verified** [`types.ts#L3028-L3032`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3028-L3032)）。

**执行位置一览**：

| 执行体 | 所在进程 | OS 身份 | 工作目录 | 环境变量 | 证据 |
|---|---|---|---|---|---|
| runtime 本身 | in-process：**你的应用进程**；spawned：子进程；`forTcp`：server 进程 | 对应进程的用户 | 进程 cwd（in-process 为应用 cwd） | in-process：宿主环境快照 + 类型化覆盖；spawned：`env` 或继承 | **Verified** [`ffiRuntimeHost.ts#L198-L211`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/ffiRuntimeHost.ts#L198-L211)、[`client.ts#L4727-L4743`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4727-L4743) |
| 内置 shell 工具 | runtime 的子进程（POSIX 进程组 / Windows 作业对象） | 与 runtime 相同（沙箱开启时受 MXC 约束） | 会话 `workingDirectory` | runtime 环境（沙箱时减去黑名单、可掩码） | **Verified (Probe 1.0.95)**；rpc.js:6285（`session.shell.exec` 注释） |
| 自定义工具 handler | **SDK 进程**（Node 事件循环） | SDK 进程用户 | SDK 进程 cwd | SDK 进程环境 | **Verified** [`session.ts#L1764-L1791`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1764-L1791) |
| stdio MCP 服务器 | runtime 派生 | runtime 用户（可选进沙箱） | 配置的 `workingDirectory` | 配置的 `env` | **Verified** [`types.ts#L2355-L2369`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2355-L2369)；**Verified (Probe 1.0.95)**：MCP 调用由 runtime 执行 |
| 远程 MCP 服务器 | 远端 | — | — | — | 永不进沙箱（`CLI help sandbox` 第 106–108 行） |
| SDK 回调 hooks / 权限处理器 | SDK 进程 | SDK 进程用户 | — | — | **Verified** [`types.ts#L2249-L2320`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2249-L2320) |
| 仓库文件 hooks（`.github/hooks/`） | runtime 执行 | runtime 用户 | — | — | `mode:"empty"` 默认 `hooks.enableRepositoryHooks: false`（**Verified** [`client.ts#L2262-L2264`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2262-L2264)） |

**Internals**：`session.shell.exec` 的生成注释说明：命令作为自己进程组的组长（POSIX）或在专用作业对象中（Windows）运行，强制终止（`shell.kill`、请求超时、会话销毁）会信号整个组/作业；但**自行退出的命令不会触发该清理**，POSIX 上用 `setsid` 等把自己移出进程组的后代**会存活**（**Verified** rpc.js:6285、6293）。这意味着即使会话结束，后台进程也可能残留（**Inferred**）。

**特别注意 in-process**：默认 in-process 宿主下，shell 工具是**你的应用进程的子进程**，以你的服务账号运行，可读取该账号能读的一切（**Inferred**，依据 in-process-runtime.md “tools can still launch subprocesses”）。

**需要密码的命令**：shell 没有终端，`sudo`/`ssh`/`git` 需要密码时会失败；提供 `interaction.onShellAuthenticationRequest` 后，提示被转给你的应用，答案只给发起程序、不进入模型或事件；没有处理器的会话与 autopilot 会话从不等待输入（**Verified** [`types.ts#L1725-L1766`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1725-L1766)、[`#L4124-L4130`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4124-L4130)；**Documented** [`docs/features/shell-password-prompts.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/features/shell-password-prompts.md)）。该文档写明处理器用于“在沙箱外运行的命令”需要密码时（第 8 行）。

**Best Practices**：服务端会话把 `onShellAuthenticationRequest` 设为立即 `cancel`（或干脆不设），绝不让模型驱动的命令获得 sudo；用专用低权限 OS 用户运行 runtime（spawned 或独立 server）。

---

## 11.4 文件系统访问控制

**What（多层叠加）**：

1. **工具暴露面**：`tools.availableTools`/`excludedTools` 决定模型能看到哪些工具；**过滤不是权限授予**（**Verified** [`types.ts#L4007`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4007)）。`mode:"empty"` 要求每个会话显式声明 `availableTools`（**Verified** [`client.ts#L2220-L2241`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2241)）。`BuiltInTools.Isolated`（`ask_user`、`task_complete`、`exit_plan_mode`、`task`、`read_agent`、`write_agent`、`list_agents`、`send_inbox`、`context_board`、`skill`）的契约是“不访问会话外的宿主文件系统、不跨会话、不访问宿主环境、不联网”（**Verified** [`toolSet.ts#L113-L140`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L113-L140)）。
2. **路径校验**（runtime 权限引擎）：CLI 文档说明默认只允许当前工作目录及其子目录和系统临时目录；`--allow-all-paths` 关闭该校验，`--disallow-temp-dir` 取消临时目录（**Documented（CLI）** `CLI help permissions` 第 63–74 行）。SDK 侧对应的会话 RPC：`session.rpc.permissions.paths.list/add/updatePrimary/isPathWithinAllowedDirectories/isPathWithinWorkspace`（rpc.js:6068-6104）、`session.rpc.permissions.configure`（可替换规则、路径、URL、排除项、allow-all 标志等，rpc.js:5949-5955，参数细节 **Unknown**）。
3. **会话选项**：`workingDirectory`；`filesystem.additionalDirectories`（工作目录之外允许访问的目录，相对路径基于工作目录，**resume 需重给**，[`types.ts#L4368-L4373`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4368-L4373)）；`filesystem.trustWorkingDirectory: "session" | "user"`（创建时授予工作目录信任，`user` 会持久化，[`types.ts#L4665-L4673`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4665-L4673)）（**Verified**）。官方示例 [`session-folder-trust.mjs#L53-L67`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-folder-trust.mjs#L53-L67) 演示：会话级信任不影响同级会话；工作目录改变后，用旧路径确认信任会被拒（防止陈旧确认）。
4. **权限请求内容**：`read` 请求带 `path`（及内部 `resolvedPath`），`write` 请求带 `fileName`、`diff`、`newFileContents` 等，`shell` 请求带 `possiblePaths`、`hasWriteFileRedirection`（**Verified** [`session-events.ts#L13210-L13490`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13210-L13490)）——你的 `onRequest` 可以据此做工作区根目录检查（见 11.6 示例）。注意 `possiblePaths` 是推测值，**不能**作为 shell 命令的硬边界（**Inferred**）。
5. **托管规则**：规则词汇如 `"Read(**)"`、`"Shell(git push *)"`，格式错误在创建会话时被拒（**Verified** [`types.ts#L2836-L2843`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2836-L2843)）。
6. **OS 级**：沙箱 `userPolicy.filesystem`（11.2）。

**`sessionFs` 能虚拟化什么？**：它把**会话作用域的文件 I/O**（事件、workspace、checkpoints 等 session-state）路由到你的回调，而不是 runtime 的本地磁盘（**Verified** [`types.ts#L3493-L3534`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3493-L3534)、[`types.ts#L574-L580`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L574-L580)）。多租户指南给出了关键安全细节（**Documented** [`docs/setup/multi-tenancy.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/multi-tenancy.md) “`sessionFs`”）：

- runtime 拥有的持久化权限选择也走 sessionFs：provider `sessionStatePath` 下的 `permissions.json`（`locations` → `tool_approvals`、`allowed_directories`）、`settings.json`（`allowedUrls`、`sandbox`）、`config.json`（`trustedFolders`）；runtime **不会**按会话 ID 分区这些文件——同一命名空间里的会话共享记住的授权，所以**租户之间必须用不同命名空间**。
- runtime 会阻止经 provider 直接写这些审批元数据路径，但这只是纵深防御，不是防篡改边界；**shell 工具不经过 SessionFS**，其命令也不会对照这些虚拟路径检查——若你把 provider 的后端存储暴露给 shell 执行，必须自己保护它。
- sessionFs 下的审批从不导入或回退到宿主的 `permissions-config.json`、`settings.json`、`config.json`；provider 报错不等于获准使用宿主授权。

> **结论**：sessionFs 是**状态存储虚拟化**，不是**项目文件系统沙箱**；工作区文件仍由工具直接读写 runtime 主机的真实文件系统（**Inferred**，依据上面的 “Shell tools do not run through SessionFS”）。

**Limitations**：`coding-agent` 模式下宿主文件系统通过环境工具共享（multi-tenancy.md “Session-level isolation guarantees”：Host filesystem “Shared by the runtime process if host tools are available”）。

**Best Practices**：每个会话一个独立工作区目录（容器卷或临时目录）；只授予该目录；不使用 `trustWorkingDirectory: "user"`（持久化）于不可信仓库；`mode:"empty"` 下优先 `BuiltInTools.Isolated` + 自定义工具。

---

## 11.5 网络访问控制

| 面 | 机制 | 证据 |
|---|---|---|
| `web_fetch` | 权限种类 `url`（字段 `url`、`intention`、`redirectedFrom`——重定向目标会再次请求权限）；1.0.95 探针中抓取 `http://127.0.0.1:...` 失败于 `WebFetchBlockedUrlError`（回环被阻止） | **Verified** [`session-events.ts#L13533-L13566`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13533-L13566)；**Verified (Probe 1.0.95)** |
| URL 批准结果 | `approve-for-session`（可带 `domain`）、`approve-permanently`（`domain`，当前用于 URL 域名） | **Documented** [`nodejs/README.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/README.md) “Permission Result Kinds” |
| 可注册域通配 | runtime 依据 Public Suffix List 计算 `https://*.example.com` 这类会话级通配建议；IP、私有网络名、公共后缀、沙箱绕过请求不提供；永久批准该通配只在本会话生效、不写设置 | **Verified** [`session-events.ts#L14198`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L14198) |
| CLI URL 规则 | `--allow-url`/`--deny-url`/`--allow-all-urls`；协议敏感（批准 https 不等于批准 http）；拒绝优先 | **Documented（CLI）** `CLI help permissions` 第 45–61 行 |
| 托管 `limitTo` | “闭世界”主机边界：`Domain(hostname)`/`Domain(IP)`/`Domain(*.example.com)`；拒绝 scheme/端口/路径；多层取交集；空列表拒绝一切 | **Verified** [`types.ts#L2867-L2873`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2867-L2873) |
| 客户端自有浏览器 | 用 `client.rpc.managedSettings.resolve(...)` 或 `session.rpc.managedSettings.get()` 拿 `permissionsContext`，再 `client.rpc.managedSettings.permissions.evaluate({ context, operations })` 纯函数式评估；`deny`/`ask`/`allow`/`unmanaged`；未知策略 fail-closed；**`limitTo` 不会开启沙箱，也不改变 `sandbox.userPolicy.network`** | **Documented** nodejs/README.md “Managed network policy for client-owned browsers”；rpc.js:965-975 |
| shell 命令的网络 | 沙箱关闭时不受限制；开启时按 `userPolicy.network` | **Documented（CLI）** `CLI help sandbox` 第 22–29、96–98 行 |
| 远程 MCP | 永不进沙箱；可用 `session.rpc.sandbox.getRemoteMcpEgress` 解析其出口 | `CLI help sandbox`；rpc.js:4669-4675 |
| 代理与 Kerberos | `CopilotClientOptions.network`（实验）：`resolveProxy` 决定所有本应走环境代理的请求的代理（PAC 风格字符串）；回调失败则请求失败而**不直连**；回环目标与显式配置代理的请求不咨询它；`authenticateNegotiate`/`authenticateBasic` 提供代理认证；`scope: "runtime"` 还覆盖 runtime 的共享后台流量（同一时间只能有一个连接持有） | **Verified** [`types.ts#L600-L672`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L600-L672)；**Documented** nodejs/README.md “Network callbacks” |

**Limitations**：网络回调是**路由与代理认证**机制，不是防火墙——它不能阻止 shell 命令直接连 IP（除非沙箱或基础设施阻止）（**Inferred**）。托管 `limitTo` 约束的是权限引擎对 URL 类操作的判定，同样不能替代 OS/网络层的出口控制（README 原文即如此强调）。

**Best Practices**：生产环境在**基础设施层**做出口白名单（Kubernetes NetworkPolicy、出口代理、VPC 防火墙），把 SDK/runtime 层的 URL 权限与沙箱网络策略视为纵深防御；对 `web_fetch` 的 `url` 请求按域名白名单审批，拒绝私网地址。

---

## 11.6 权限审批：实现、模式与策略

### 流程（**Verified** 源码 + **Verified (Probe 1.0.95)** 事件顺序）

```mermaid
sequenceDiagram
    participant M as 模型
    participant RT as runtime 权限引擎
    participant H as SDK hooks（onPreToolUse）
    participant SDK as CopilotSession
    participant App as permissions.onRequest
    M->>RT: 工具调用（如 bash / edit / web_fetch / 自定义工具）
    RT->>H: hooks.invoke preToolUse（若注册）
    H-->>RT: deny → 直接拒绝（模型看到 "Denied by preToolUse hook: …"）<br/>allow → 不再询问 onRequest（探针观察）
    RT->>RT: 托管策略 / 规则 / 模式（manual / assisted / allow-all）/ 沙箱
    RT-->>SDK: 事件 permission.requested { requestId, permissionRequest, promptRequest?, assistedApprovalAssessment?, resolvedByHook? }
    SDK->>App: onRequest(request, invocation)
    App-->>SDK: approve-once / approve-for-session / approve-for-location / approve-permanently / reject / user-not-available / no-result
    SDK->>RT: session.permissions.handlePendingPermissionRequest { requestId, result }
    RT-->>SDK: 事件 permission.completed（decisionSource 等）
    RT->>RT: 执行或拒绝工具
```

- SDK 在事件分发时识别 `permission.requested`；若 `resolvedByHook` 为真则什么也不做；有处理器则调用（[`session.ts#L1801-L1820`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1801-L1820)）。
- 处理器返回 `no-result` → 不回复，留给其他连接的客户端；会话已断开 → 不回复；**处理器抛异常 → 回复 `user-not-available`**（[`session.ts#L2100-L2156`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156)）。
- **不提供 `onRequest`** 时，请求以事件形式发出并**保持挂起**，由你通过挂起权限 RPC 解决——它既不批准也不拒绝（**Verified** [`types.ts#L4447-L4452`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4447-L4452)；线上只发送 `permissions.request: !!onRequest` 布尔能力，[`client.ts#L2805-L2808`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2805-L2808)）。
- 1.0.95 探针：`onPreToolUse` 返回 `{permissionDecision:"deny"}` 时工具以错误码 `denied` 结束，模型看到 “Denied by preToolUse hook: <reason>”；返回 `"allow"` 时**跳过了** SDK 权限处理器（没有 `permission.requested` 到达 `onRequest`）（**Verified (Probe 1.0.95)**）。

### 权限种类（**Verified** [`session-events.ts#L1515-L1527`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L1515-L1527)）

`shell`、`write`、`read`、`mcp`、`url`、`memory`、`custom-tool`、`hook`、`extension-management`、`workflow`、`extension-permission-access`、`extension-env-access`。README 的处理器示例只列出前 8 种并提醒“可能新增种类，处理器要有 default 分支”（**Documented** nodejs/README.md “Custom Permission Handler”）。

### 结果种类（**Documented** nodejs/README.md “Permission Result Kinds”）

| `kind` | 含义 | 额外字段 |
|---|---|---|
| `approve-once` | 只批准这一次 | — |
| `approve-for-session` | 批准并在本会话记住 | `approval?`、`domain?` |
| `approve-for-location` | 批准并为该项目位置（git 根或 cwd）持久化 | `approval`、`locationKey` |
| `approve-permanently` | 批准并跨会话持久化（当前用于 URL 域名） | `domain` |
| `reject` | 拒绝 | `feedback?`（提供给 agent） |
| `user-not-available` | 因无人可确认而拒绝 | — |
| `no-result` | 本客户端不作答，让其他连接的客户端回答 | — |

### 模式与人为权威

- `permissions.mode`：在会话第一轮之前（`createSession` 返回前、resume 继续挂起工作前）应用的权限模式，检查与 `session.rpc.permissions.setMode` 相同；被托管策略或会话能力拒绝则保持当前模式；云会话不支持（**Verified** [`types.ts#L4469-L4478`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4469-L4478)）。三种模式：`manual`（正常审批流）、`assisted`（附加 LLM 安全建议）、`allow-all`（自动批准）（**Verified** rpc.js:5979-5985）；可用模式由 `session.rpc.permissions.getCapabilities()` 给出（rpc.js:5993-5997）。CLI 文档明确：assisted 是**概率性**的 LLM 审查，“不是硬安全边界”，可强制的限制要靠托管规则、沙箱、最小权限凭据与出口控制；托管策略禁用绕过模式时 `allow-all` 会被忽略（**Documented（CLI）** `CLI help config` 第 123–127 行）。
- **人为权威标注**：`createAttributedPermissionResult(result, { source: "human_response", responseCapability: "interactive", ... })` 让 runtime 把决定记为“人的回答”（`permission.completed.decisionSource = "human_response"`），**只接受会话所属连接**的标注；它影响 Assisted 模式与会话级批准在 resume 时是否恢复（**Verified** [`types.ts#L1516-L1600`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1516-L1600)；**Documented** session-persistence.md “What gets persisted?”）。自动化回答**不要**标成人类。
- `approveAll`：托管设置启用时直接抛错；遇到 `managedApprovalRequired` 返回 `no-result`；否则 `approve-once`（**Verified** [`types.ts#L1649-L1663`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1649-L1663)）。`managedSettingsEnabled` 在 `github.fetchManagedSettings === true` 或提供了 `policy.managedSettings` 时为真（[`client.ts#L2601-L2603`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2601-L2603)）。`managedApprovalRequired` 表示托管策略要求人工回答、禁止宿主自动批准（[`types.ts#L1486-L1495`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1486-L1495)）。

### 托管策略（企业控制面）

- **宿主注入**：`policy.managedSettings: { permissions: { disableBypassPermissionsMode?, disableAssistedPermissionsMode?, deny?, ask?, allow?, limitTo? } }`；与自取（server）层、设备（MDM）层**限制性组合**：`deny`/`ask` 取并集，每个声明的 `allow` 列表都必须放行，绕过限制 fail-closed；**不持久化，resume 必须重给**（省略即清除该层）；需要 runtime 支持 `policy.managedSettings`，旧 runtime 可能忽略（**Verified** [`types.ts#L2836-L2885`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2836-L2885)、[`#L3954-L3977`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3954-L3977)）。
- `DisableBypassPermissionsModes`：`Disable`（完全关闭绕过模式）、`AllowAutoOnly`（允许自动绕过但阻止完全 allow-all）；未知值会被转发，以便新 runtime fail-closed（**Verified** [`types.ts#L2828-L2834`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2828-L2834)、[`#L2845-L2850`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2845-L2850)）。
- **自取**：`github.fetchManagedSettings: true` 让 runtime 在会话启动时用会话的 `github.token` 自取企业托管设置（[`types.ts#L4318-L4324`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4318-L4324)）。
- **观测与工具**：`session.rpc.managedSettings.get/refresh/recheckPolicyHelper/awaitApplied`（rpc.js:5554-5580）；`client.rpc.managedSettings.read/resolve/validate/compose/schema/permissions.evaluate`（rpc.js:953-998）；官方示例 [`session-policy.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/examples/session-policy.ts)。

### `hostPolicyPreCheck`（实验）

非提示式的宿主策略回调，在 Assisted 判官之前对符合条件的 path、read 与 custom-tool 请求调用；需提供 `policyRevision` 与无副作用的 `onRequest(request, { signal })`；resume 要重给；**不支持的 runtime 与远程 runtime 会忽略它**（**Verified** [`types.ts#L4453-L4460`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4453-L4460)、[`#L4481-L4490`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4481-L4490)；分发 [`session.ts#L2927-L2952`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2927-L2952)）。请求/结果的字段：**Unknown**（生成类型缺失）。因为会被忽略，**不能**把它当唯一防线。

### Hooks 作为策略点

`onPreToolUse` 可返回 `permissionDecision: "allow" | "deny" | "ask"`、`permissionDecisionReason`、`modifiedArgs`、`additionalContext`、`suppressOutput`（**Verified** [`types.ts#L1879-L1906`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1879-L1906)）。安全含义：**`deny` 是可靠的否决；`allow` 会绕过你的 `onRequest`**（探针观察），因此策略 hook 只返回 `deny`/`ask` 或不返回（**Inferred** 最佳实践）。`onPreMcpToolCall` 可改写 MCP 请求的 `_meta`（[`types.ts#L1908-L1940`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1908-L1940)）。自定义工具可设 `skipPermission: true` 免审批（[`types.ts#L915-L918`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L915-L918)）——只用于真正只读、无副作用的工具。

### Example：加固会话（已类型检查）

```ts
import { resolve } from "node:path";
import {
    CopilotClient,
    DisableBypassPermissionsModes,
    RuntimeConnection,
    type PermissionHandler,
    type PermissionRequest,
} from "@microsoft/copilot-sdk";

const workspace = resolve("./workspaces/tenant-a/job-42");

const client = new CopilotClient({
    mode: "empty",
    runtime: RuntimeConnection.forSpawnedStdio({
        baseDirectory: resolve("./.copilot-home/tenant-a"),
        // 提供 env 即替换继承的环境：只给 runtime 必需的变量
        env: { PATH: process.env.PATH, HOME: resolve("./.copilot-home/tenant-a") },
    }),
    github: { useLoggedInUser: false },
});

function isInside(root: string, candidate: string | undefined): boolean {
    if (!candidate) return false;
    const full = resolve(root, candidate);
    return full === root || full.startsWith(root + "/");
}

const decide: PermissionHandler = (request: PermissionRequest) => {
    if (request.managedApprovalRequired === true) return { kind: "no-result" }; // 必须由人回答
    switch (request.kind) {
        case "read":
            if (request.requestSandboxBypass) return { kind: "reject", feedback: "Sandbox bypass is not allowed" };
            return isInside(workspace, request.path) ? { kind: "approve-once" } : { kind: "reject", feedback: "Outside workspace" };
        case "write":
            if (request.requestSandboxBypass) return { kind: "reject", feedback: "Sandbox bypass is not allowed" };
            return isInside(workspace, request.fileName) ? { kind: "approve-once" } : { kind: "reject", feedback: "Outside workspace" };
        case "shell":
            if (request.requestSandboxBypass) return { kind: "reject", feedback: "Commands must run inside the sandbox" };
            return /^(git (status|diff|log)|npm (test|run lint))\b/.test(request.fullCommandText)
                ? { kind: "approve-once" }
                : { kind: "reject", feedback: "Command not on the allowlist" };
        case "custom-tool":
            return request.toolName === "lookup_ticket" ? { kind: "approve-once" } : { kind: "reject" };
        default:
            return { kind: "reject", feedback: `Permission kind ${request.kind} is not allowed here` };
    }
};

const session = await client.createSession({
    model: "auto",
    workingDirectory: workspace,
    tools: { availableTools: ["view", "grep", "glob", "edit", "bash", "custom:lookup_ticket"] },
    permissions: {
        onRequest: decide,
        mode: "manual",
        sandbox: {
            enabled: true,
            allowBypass: false,
            addCurrentWorkingDirectory: true,
            allowDevToolAccess: false,
            userPolicy: {
                filesystem: { deniedPaths: [resolve("./workspaces/tenant-a/secrets")] },
                network: { allowOutbound: true, allowLocalNetwork: false, allowedHosts: ["registry.npmjs.org", "github.com"] },
            },
        },
    },
    policy: {
        allowedModels: ["auto"],
        managedSettings: {
            permissions: {
                disableBypassPermissionsMode: DisableBypassPermissionsModes.Disable,
                deny: ["Shell(git push *)", "Shell(curl *)"],
                limitTo: ["Domain(github.com)", "Domain(*.npmjs.org)"],
            },
        },
    },
    hooks: {
        handlers: {
            onPreToolUse: (input) =>
                input.toolName === "bash" && /\brm\s+-rf\b/.test(JSON.stringify(input.toolArgs))
                    ? { permissionDecision: "deny", permissionDecisionReason: "Destructive command" }
                    : undefined, // 永远不要在这里返回 "allow"：那会跳过 permissions.onRequest
        },
    },
    interaction: {
        onShellAuthenticationRequest: () => ({ action: "cancel" }), // 服务端无人能输入 sudo/ssh 密码
    },
});

const support = await client.rpc.sandbox.getHostSupport();
const state = await session.rpc.sandbox.getState();
console.log(JSON.stringify({ support, state }));
await client.stop();
```

> 说明：`policy.managedSettings` 的规则字符串取自 `types.ts` 注释中的示例词汇（`Shell(git push *)`）；`Shell(curl *)`、`Domain(...)` 按同一语法书写，具体匹配语义以 runtime 校验为准（**Inferred**）。正则式命令白名单只是演示，真实系统应解析命令（或只用沙箱 + 自定义工具）。

---

## 11.7 Secrets 管理

### 秘密在哪里？

| 秘密 | 位置 / 传递方式 | 风险点 | 证据 |
|---|---|---|---|
| client 级 GitHub token | runtime 环境变量 `COPILOT_SDK_AUTH_TOKEN`（只把变量名放进 argv） | 子进程环境可被同用户读取；工具子进程可能继承 | **Verified** [`client.ts#L4573-L4575`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4573-L4575)、[`#L4640-L4643`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4640-L4643) |
| TCP 连接令牌 | `COPILOT_CONNECTION_TOKEN`（spawned TCP 时 SDK 自动生成 UUID） | 泄露即可完全控制 runtime | **Verified** [`client.ts#L1308-L1314`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L1308-L1314)、[`#L4576-L4578`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4576-L4578)；**Documented** backend-services.md |
| 会话级 GitHub token | `session.create` 负载 → runtime 内存（解析为身份） | 任何能对该会话发 RPC 的连接 | **Verified** [`client.ts#L2778-L2784`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2778-L2784) |
| BYOK `apiKey`/`bearerToken` | `session.create` 负载 → runtime 内存；**不持久化** | `session.rpc.provider.getEndpoint` 会返回端点与凭据 | **Documented** session-persistence.md；**Verified** rpc.js:5585-5591 |
| `bearerTokenProvider` / `tokenProvider` 的令牌 | 回调在 SDK 进程；令牌按需交给 runtime | 回调日志 | **Verified** [`session.ts#L2584-L2623`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2584-L2623) |
| 已登录用户凭据 | 系统 keychain；`mode:"empty"` 时 `COPILOT_DISABLE_KEYTAR=1`，改为 `COPILOT_HOME` 下的文件存储 | 文件权限、卷共享 | **Verified** [`client.ts#L4585-L4591`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4585-L4591) |
| MCP OAuth 令牌 | `mcp.oauthTokenStorage`；empty 模式默认 `in-memory` | 持久化存储的共享 | **Verified** [`client.ts#L2250-L2252`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2250-L2252) |
| 沙箱代理密码 / 掩码凭据 | 代理密码可为 `${secret:…}` 引用（OS keychain）；掩码映射只留在宿主进程 | 绕过的命令拿到真值 | **Verified (Artifact 1.0.95)** CLI SDK typings 第 21768–21771 行；**Documented（CLI）** help sandbox |

### 泄露面与缓解

1. **工具子进程的环境变量**：runtime 的环境会被 shell 工具继承（沙箱也继承，仅固定黑名单除外）。CLI 有 `--secret-env-vars` 从 shell 与 MCP 服务器环境中剥离指定变量并在输出中打码（**Documented（CLI）** `CLI help` 第 164–167 行）；**SDK 的类型中没有对应的会话选项**（在 `types.ts` 中检索 “secret” 未找到，属“未找到”而非“不支持”）。缓解：spawned 传输传入**最小 `env`**；in-process 宿主下 runtime 拿到整个应用环境快照，所以**不要**在 in-process 宿主的进程环境里放与 agent 无关的秘密（**Inferred**）；开启沙箱并配置 `credentials.envVars` 掩码；`session.rpc.sandbox.getCredentialSuggestions()` 找出漏网的变量。
2. **日志与遥测**：非 empty 模式下 SDK 打开 `COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1`（[`client.ts#L4592-L4594`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4592-L4594)），文档称其为“redacted process log”（backend-services.md “Step 1”）。OpenTelemetry 的 `captureContent: true` 会设置 `OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT=SPAN_ONLY`，把提示/响应内容放进 span（[`client.ts#L4603-L4607`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4603-L4607)）——生产默认关闭。会话事件（工具参数、命令行）本身就可能含秘密，写日志前要过滤（**Inferred**）。
3. **运行期脱敏**：`client.rpc.secrets.addFilterValues/removeFilterValues/filter`——为会话日志与导出做**尽力而为**的值脱敏；`filter` 需要 runtime 环境 `COPILOT_ENABLE_SECRET_FILTERING=true`；移除后历史输出可能不再被打码（**Verified** rpc.js:584-608）。
4. **shell 密码提示**：答案只给发起程序；若程序把它打印出来，会从该会话的命令输出、工具结果与 hook 输入中打码（短于 4 字符不打码）；提示 10 分钟超时；处理器失败或返回畸形答案则取消提示；SDK 只记录错误类型不记录消息（**Documented** shell-password-prompts.md 第 3–16、369 行）。
5. **记忆（memory）**：runtime 先校验并**过滤秘密**、请求批准，再调用你的 `storeMemory`（**Verified** [`types.ts#L2517-L2522`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2517-L2522)）。
6. **共享 runtime 上的凭据回读**：`session.provider.getEndpoint` 会返回会话的 provider 端点与凭据——在多租户 server 上，任何拿到连接令牌、能对某会话发 RPC 的客户端都可能读到该会话的 BYOK 密钥（**Inferred**）。缓解：连接令牌只给受信后端；每租户独立 runtime（或独立 BYOK 网关、短期 bearer token）。

> 澄清：仓库里的 [`docs/developer-docs/secrets.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/developer-docs/secrets.md) 讲的是 **SDK 仓库自身 CI/发布用的密钥**（测试 HMAC、agentic workflow 令牌、Maven/crates 发布凭据），不是运行期的密钥管理指南（第 1–3 行）。

---

## 11.8 Docker / 容器隔离（集成模式，不是 SDK 功能）

**What**：把 runtime（或工具执行器）放进容器，用 Linux 命名空间、cgroups、seccomp、只读根文件系统等提供进程级以上的隔离。官方**没有**预构建的 runtime 镜像，文档给出用 CLI 发布包里的 `copilot-runtime` 自建镜像的 Dockerfile（入口 `copilot-runtime --server`），并提醒要保持包目录结构完整、版本与 SDK 期望一致（**Documented** backend-services.md “Step 1”）。Kubernetes/ACI 示例都设置了 `COPILOT_CONNECTION_TOKEN`（非回环绑定的硬性要求）（**Documented** [`docs/setup/scaling.md`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/docs/setup/scaling.md) “Container deployments”）。

**容器加固清单**（**Inferred**：通用容器安全实践，非本仓库来源）：

- 非 root 用户运行 runtime；`readOnlyRootFilesystem` + 仅 `COPILOT_HOME` 与工作区为可写卷；`allowPrivilegeEscalation: false`、丢弃全部 capabilities、默认 seccomp/AppArmor。
- CPU/内存/PID 限额（防止 fork 炸弹或失控构建）；`ephemeral-storage` 限额。
- 出口网络白名单（NetworkPolicy / 出口代理）；入口只开 runtime 端口给后端服务。
- 不挂载 Docker socket、宿主目录、云元数据端点（IMDS）访问要阻断。
- 每租户独立卷（或独立 sessionFs 命名空间）；不要多个租户共享同一个 `COPILOT_HOME`。

**与 runtime 沙箱的取舍**（**Inferred**）：Linux 上的 MXC 沙箱需要用户/网络命名空间、`/dev/net/tun` 与 iptables，与“丢弃一切权限”的容器常常冲突。两种可行组合：(a) **容器是边界**：容器内关闭 runtime 沙箱，以“一个任务/租户一个短命容器”的方式隔离；(b) **容器 + 沙箱**：给容器足够的权限以运行 bwrap（降低容器本身的加固强度），换取命令级的细粒度策略。不要假设两者可以无代价叠加。

---

## 11.9 MicroVM：Firecracker / Kata / gVisor（架构模式）

这些都**不是** Copilot SDK 的功能；它们是你可以放在 runtime 或工具执行周围的更强边界（**Inferred**：通用架构知识）：

| 技术 | 隔离方式 | 适合放在哪里 |
|---|---|---|
| gVisor（`runsc`） | 用户态内核拦截系统调用，缩小宿主内核攻击面 | 作为 Kubernetes RuntimeClass 运行 runtime Pod 或执行器 Pod |
| Kata Containers | 每个 Pod/容器一台轻量 VM，保留容器接口 | 多租户 runtime Pod（每租户一个） |
| Firecracker | 极简 VMM 的 microVM，启动快、密度高 | 一次性的“工具执行器”VM（每个任务/会话一个） |

**放置位置的两种选择**：

1. **VM 包住 runtime**（每租户/每会话一个 runtime + 工作区）：内置 shell/文件工具可以放开使用，VM 就是边界；代价是每个 VM 都要一份 runtime 内存与冷启动（`14-performance-deployment.md` 的架构 3）。
2. **VM 只包工具执行**：runtime 留在受控的共享服务中，**不暴露**内置 shell/文件工具；所有副作用通过自定义工具转发到一次性 VM（11.10）。runtime 自身仍处理模型输出与 MCP，需要配合容器加固。

---

## 11.10 远程工具执行：自定义工具代理到隔离执行器

**What**：不给模型任何本机 shell/文件工具，只提供一个（或少数几个）自定义工具，其 handler 把请求转发给隔离的执行服务（容器/VM 池），再把结果作为工具结果返回。

**Why**：自定义工具在 **SDK 进程**中运行（11.3），权限种类是 `custom-tool`（不是 `shell`），runtime 的沙箱与 shell 规则都不作用于它——因此“隔离”完全由你的执行器负责，这正好可以把边界放在你最信任的地方（**Inferred**）。

**How / Internals**：

- `tools.definitions: [defineTool(...)]` + `tools.availableTools: ["custom:<name>"]`，不列任何 `builtin:*`（**Verified** 过滤语法见 `06-tool-system.md`；`ToolSet` 见 [`toolSet.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts)）。
- 想让模型沿用熟悉的工具名，可用 `overridesBuiltInTool: true` 注册与内置工具同名的工具，否则同名会报错（**Documented** nodejs/README.md “Overriding Built-in Tools”，示例为 `edit_file`/`apply_patch`；覆盖 `bash` 是否有额外约束：**Unknown**）。
- `ToolInvocation.signal` 在 runtime 完成该请求或会话断开时中止，用它取消远程执行（**Verified** [`types.ts#L839-L840`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L839-L840)）；`idempotent: true` 声明重复调用无额外副作用，runtime 可据此决定能否安全重试丢失结果的调用（[`types.ts#L945-L951`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L945-L951)）。
- 抛出异常时模型只看到通用的 “Tool execution failed”；要让模型知道原因，返回 `{ textResultForLlm, resultType: "failure" }`（**Documented** nodejs/README.md “Reporting tool failures”）。

**Example**（已类型检查；执行器协议是虚构的内部服务）：

```ts
import { CopilotClient, defineTool, RuntimeConnection, type ToolResultObject } from "@microsoft/copilot-sdk";

const EXECUTOR_URL = process.env.EXECUTOR_URL ?? "http://executor.internal:8080/run";

const runInSandbox = defineTool("run_in_sandbox", {
    description: "Run a shell command inside the tenant's disposable sandbox VM and return stdout/stderr.",
    parameters: {
        type: "object",
        properties: {
            command: { type: "string", description: "Command line to execute" },
            timeoutSec: { type: "number", description: "Wall-clock limit, max 120" },
        },
        required: ["command"],
    },
    handler: async (args: unknown, invocation): Promise<ToolResultObject> => {
        const { command, timeoutSec } = args as { command: string; timeoutSec?: number };
        const limit = Math.min(Math.max(timeoutSec ?? 60, 1), 120);
        const signals = [AbortSignal.timeout(limit * 1000 + 5_000)];
        if (invocation.signal) signals.push(invocation.signal);
        try {
            const response = await fetch(EXECUTOR_URL, {
                method: "POST",
                headers: { "content-type": "application/json", "x-session-id": invocation.sessionId },
                body: JSON.stringify({ command, timeoutSec: limit, toolCallId: invocation.toolCallId }),
                signal: AbortSignal.any(signals),
            });
            const result = (await response.json()) as { exitCode: number; stdout: string; stderr: string };
            return {
                textResultForLlm: `exit=${result.exitCode}\n${result.stdout}\n${result.stderr}`.slice(0, 20_000),
                resultType: result.exitCode === 0 ? "success" : "failure",
            };
        } catch (error) {
            return { textResultForLlm: `executor error: ${(error as Error).message}`, resultType: "failure" };
        }
    },
});

const client = new CopilotClient({ mode: "empty", runtime: RuntimeConnection.forDefault({ baseDirectory: "./.copilot-home" }) });
const session = await client.createSession({
    model: "auto",
    tools: { definitions: [runInSandbox], availableTools: ["custom:run_in_sandbox"] }, // 没有任何内置 bash/文件工具
    permissions: {
        onRequest: (r) => (r.kind === "custom-tool" && r.toolName === "run_in_sandbox" ? { kind: "approve-once" } : { kind: "reject" }),
    },
});
await session.sendAndWait({ prompt: "Run the unit tests and summarize failures." });
await client.stop();
```

**Limitations**：执行器要自己实现资源限额、网络策略、工作区同步（代码如何进出 VM）、并发与清理；工具结果会进入模型上下文与会话事件（持久化），要截断与脱敏。

---

## 11.11 四种隔离方式对比

| 维度 | 应用级权限控制 | runtime OS 沙箱（MXC） | 进程隔离（spawned / 独立 server） | 容器 | VM / microVM |
|---|---|---|---|---|---|
| 防御对象 | 未经批准的工具调用、越权路径/URL/命令 | 已批准命令的越界文件/网络访问、凭据外泄（部分） | runtime 崩溃、配置串扰 | 宿主文件系统/进程/网络命名空间 | 内核级逃逸 |
| 作用范围 | 所有工具（含 MCP、自定义） | shell（+可选 stdio MCP/LSP）；文件编辑尽力而为 | 整个 runtime | 容器内一切 | VM 内一切 |
| 对自定义工具 | 有（`custom-tool` 审批） | 无（handler 在 SDK 进程） | 无（handler 在 SDK 进程） | 取决于 SDK 进程是否也在容器内 | 同左 |
| 失效方式 | 策略写错、hook 返回 allow、approveAll | 主机不支持、用户/策略允许绕过 | 同一 OS 用户可互相访问 | 容器逃逸、过宽挂载 | 配置错误 |
| SDK/runtime 现状 | **已实现** | **已实现，实验性，默认关闭** | **已实现** | **集成模式** | **集成模式** |
| 证据 | 11.6 | 11.2 | 11.1 | 11.8 | 11.9 |

---

## 11.12 生产安全参考架构

```mermaid
flowchart TB
    U["终端用户 / 上游系统"] -->|"OIDC/OAuth"| GW["API 网关<br/>认证、限流、会话归属校验"]
    GW --> APP["Agent 服务（Node.js + SDK）<br/>mode:'empty'，每会话 availableTools 白名单<br/>permissions.onRequest 默认拒绝<br/>onPreToolUse 只 deny；policy.managedSettings"]
    APP -->|"会话级 github.tokenProvider"| TS["令牌服务<br/>(GitHub App 用户令牌 / OAuth 刷新)"]
    APP -->|"BYOK bearerTokenProvider"| IDP["Entra ID / 托管身份"]
    APP -->|"TCP + connectionToken<br/>(仅私网, 建议 mTLS sidecar)"| RT
    subgraph RTZ["Runtime 区（每租户 Pod 或 VM, 非 root, 只读根FS）"]
        RT["copilot-runtime --server<br/>COPILOT_HOME=每租户卷<br/>permissions.sandbox 开启（主机支持时）"]
        SH["shell / stdio MCP（MXC 沙箱）"]
        RT --> SH
    end
    APP -->|"自定义工具 run_in_sandbox"| EX["隔离执行器池<br/>Firecracker / Kata / gVisor<br/>一次性 VM，资源与网络限额"]
    RT -->|"出口代理 + 白名单"| EG["Egress Proxy"]
    SH --> EG
    EX --> EG
    EG --> M["模型端点<br/>CAPI 或 BYOK 网关"]
    EG --> W["允许的外部站点"]
    APP --> AUD["审计流水<br/>permission.requested/completed<br/>tool.execution_* / session.sandbox_state_changed"]
    APP --> OTEL["OpenTelemetry Collector<br/>(captureContent=false)"]
    RT --> OTEL
    KMS["Secret Manager / KMS"] -.-> APP
    KMS -.-> RT
```

**组件职责**：

1. **网关**：终端用户认证、会话 ID 归属校验（resume/delete 之前）、按租户限流——SDK 不做这些（多租户指南的 “Use these rules”）。
2. **Agent 服务**：唯一持有 SDK 的组件；`mode:"empty"`；工具白名单 + 默认拒绝的权限处理器 + 只做否决的 hooks + 宿主注入的托管策略；会话级身份通过 `tokenProvider`；不在进程环境中放无关秘密。
3. **Runtime 区**：每租户（或每批租户）一个 runtime server，跑在加固的容器/VM 里；独立 `COPILOT_HOME` 卷；连接令牌只给 Agent 服务；能用就开沙箱。
4. **隔离执行器**：所有有副作用的“动手”操作（构建、测试、脚本）通过自定义工具送进一次性 VM。
5. **出口代理**：所有出站流量（模型、MCP、Web、执行器）走白名单。
6. **审计与可观测**：权限与工具事件写审计；OTel 默认不采集内容（详见 `15-observability.md`）。

---

## 11.13 安全检查清单

**身份与凭据**

- [ ] 服务端 `github.useLoggedInUser: false`；用户身份只放会话级（优先 `tokenProvider`）。
- [ ] BYOK 优先 `bearerTokenProvider`/`apiKeyCommand` 等短期凭据；回调不打日志。
- [ ] `COPILOT_CONNECTION_TOKEN` 存在密钥管理器；runtime 端口只在私网；TCP 无 TLS → 加 sidecar/隧道。
- [ ] spawned runtime 传入最小 `env`；in-process 宿主进程环境中不放无关秘密。
- [ ] OTel `captureContent` 关闭；事件日志过滤命令行与工具参数。

**工具与权限**

- [ ] 多用户一律 `mode:"empty"`，每会话显式 `availableTools`；慎用 `builtin:*`。
- [ ] `permissions.onRequest` 默认拒绝、按种类白名单、有 default 分支；不要在托管会话中使用 `approveAll`。
- [ ] `managedApprovalRequired === true` → `no-result` 交给人工流程。
- [ ] hooks 只返回 `deny`/`ask`；不使用 `skipPermission` 于有副作用的工具。
- [ ] 需要时用 `policy.managedSettings`（`deny`/`limitTo`/`disableBypassPermissionsMode`），resume 时重新提供。
- [ ] 不提供 `onShellAuthenticationRequest`，或总是 `cancel`。

**隔离**

- [ ] 检查 `client.rpc.sandbox.getHostSupport()`；开启沙箱、`allowBypass:false`、`allowedHosts` 非空；拒绝 `requestSandboxBypass`。
- [ ] runtime 以非 root 低权限用户运行，置于容器/VM；每租户独立 `COPILOT_HOME` / sessionFs 命名空间。
- [ ] 有副作用的执行走隔离执行器（自定义工具）。
- [ ] 基础设施层出口白名单；阻断云元数据端点。

**运营**

- [ ] 审计 `permission.requested/completed`、`tool.execution_complete`（含 `sandboxed`）、`session.sandbox_state_changed`。
- [ ] 会话归属在你的数据库；resume/delete 前校验；设置空闲超时并清理。
- [ ] 跟踪 runtime 版本：沙箱、托管策略、`hostPolicyPreCheck` 都依赖 runtime 支持，旧 runtime 可能静默忽略。

---

## 本章源码索引

| 主题 | 位置 |
|---|---|
| mode 语义 | [`types.ts#L443-L455`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L443-L455) |
| 权限类型 / approveAll | [`types.ts#L1486-L1663`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1486-L1663) |
| shell 认证 | [`types.ts#L1725-L1766`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1725-L1766) |
| hooks | [`types.ts#L1879-L1940`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L1879-L1940)、[`#L2249-L2320`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2249-L2320) |
| 托管设置 | [`types.ts#L2828-L2885`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L2828-L2885)、[`#L3930-L3978`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3930-L3978) |
| 会话权限选项（含 sandbox、mode、hostPolicyPreCheck） | [`types.ts#L4445-L4490`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4445-L4490) |
| 文件系统选项 / sessionFs | [`types.ts#L4359-L4374`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4359-L4374)、[`#L4665-L4673`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L4665-L4673)、[`#L3493-L3534`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L3493-L3534) |
| 网络回调 | [`types.ts#L600-L672`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/types.ts#L600-L672) |
| Isolated 工具集 | [`toolSet.ts#L113-L140`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/toolSet.ts#L113-L140) |
| 权限分发 / 回退 | [`session.ts#L1801-L1820`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L1801-L1820)、[`#L2100-L2156`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/session.ts#L2100-L2156) |
| runtime 环境 / 子进程 | [`client.ts#L4545-L4611`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4545-L4611)、[`#L4727-L4743`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L4727-L4743) |
| empty 模式默认值 | [`client.ts#L2220-L2277`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/client.ts#L2220-L2277) |
| 沙箱事件 / 权限请求字段 | [`session-events.ts#L2075-L2147`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2075-L2147)、[`#L13210-L13566`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13210-L13566) |
| RPC | rpc.js：`sandbox.*` 765-890、`session.sandbox.*` 4623-4675、`session.permissions.*` 5948-6158、`secrets.*` 584-608、`session.shell.*` 6283-6316 |
| CLI 说明 | `CLI help sandbox` / `help cmd-sandbox` / `help permissions` / `help environment` / `help config`（CLI 1.0.95） |
| 文档 | `docs/setup/{in-process-runtime,backend-services,multi-tenancy,scaling}.md`、`docs/features/shell-password-prompts.md`、`nodejs/README.md`（Permission Handling、Network callbacks） |

## 待确认问题（汇入 `18-open-questions.md`）

1. **Unknown**：2.0.3-preview.5 中 `SandboxConfig` 的确切字段（镜像缺生成文件；本章用 CLI 1.0.95 自带 SDK 的声明）。
2. **Unknown**：任务说明中的 `sandbox.decision` 事件——固定提交的事件索引中不存在，是否为其他宿主/旧版本名称。
3. **Unknown**：`HostPolicyPreCheckRequest/Result` 字段；`session.rpc.permissions.configure` 的参数形状（能否等价于 CLI 的 `--allow-all-paths`/`--allow-url`）。
4. **Unknown**：SDK 是否有与 CLI `--secret-env-vars` 等价的会话级选项（类型中未找到）；runtime 是否会从工具子进程环境中剔除 `COPILOT_SDK_AUTH_TOKEN`。
5. **Inferred（待验证）**：preToolUse hook 返回 `allow` 会跳过 `onRequest`（1.0.95 探针现象）在 1.0.116-5 中是否仍成立，以及与托管 `ask` 规则的优先级。
6. **Unknown**：在容器内运行 MXC/bwrap 沙箱所需的最小权限集合（官方仅列出主机前置条件）。
7. **Unknown**：`overridesBuiltInTool` 覆盖 `bash` 等 shell 工具是否有额外限制。
8. **Inferred（待验证）**：共享 runtime 上，持有连接令牌的任意客户端能否对**其他客户端创建**的会话调用 `session.provider.getEndpoint` 读取 BYOK 凭据（会话所有权与连接的关系未在文档中说明）。
