// 03-core-concepts §Authentication / Cloud & Remote sessions
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

declare function acquireUserToken(host: string): Promise<string>;

const client = new CopilotClient({
    mode: "coding-agent",
    github: { useLoggedInUser: false }, // 不使用本机已登录身份与环境变量令牌
});

// 会话级身份（多租户）：每个会话各自的 GitHub 身份，二选一：token 或 tokenProvider
const perUser = await client.createSession({
    permissions: { onRequest: approveAll },
    github: {
        tokenProvider: async ({ host }) => ({
            kind: "token",
            accessToken: await acquireUserToken(host),
            expiresIn: 8 * 60 * 60,
        }),
    },
});
console.log(await client.getAuthStatus());

// 远程会话：把正在本地运行的会话历史导出到 Mission Control（实验性 raw RPC）
const remote = await perUser.rpc.remote.enable({ mode: "export" });
console.log("remote url:", remote.url);
await perUser.rpc.remote.disable();

// 云会话：在 GitHub 托管算力上运行；会话 ID 由服务端分配
const cloud = await client.createSession({
    permissions: { onRequest: approveAll },
    cloud: { repository: { owner: "octo-org", name: "octo-repo", branch: "main" } },
});
console.log(cloud.sessionId);
