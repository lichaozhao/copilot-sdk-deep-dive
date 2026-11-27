// 03-core-concepts §Plugins
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({
    mode: "coding-agent",
    plugins: { builtinDirectories: ["/opt/my-app/plugins/approved-pack"] }, // 必须是绝对路径
});
const session = await client.createSession({
    permissions: { onRequest: approveAll },
    plugins: { directories: ["./plugins/team-pack"] }, // Open Plugins 格式目录，显式 opt-in
});
await client.rpc.plugins.enable({ names: ["browser-use"] }); // 捆绑的可选插件（需 client 已连接）
console.log(await session.rpc.plugins.list());
