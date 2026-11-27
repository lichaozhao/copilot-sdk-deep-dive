// 04-api-reference §4.1.1 resumeSession / listSessions / getSessionMetadata / deleteSession
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

const client = new CopilotClient({ mode: "coding-agent" });

const sessions = await client.listSessions({ repository: "octo-org/octo-repo" });
const lastId = (await client.getLastSessionId()) ?? sessions[0]?.sessionId;
if (lastId) {
    const meta = await client.getSessionMetadata(lastId);
    console.log(meta?.summary, meta?.modifiedTime.toISOString(), meta?.context?.workingDirectory);

    // 回调（工具 handler、权限 handler、hooks、BYOK 凭据回调）不会被持久化，resume 时必须重新提供
    const resumed = await client.resumeSession(lastId, {
        permissions: { onRequest: approveAll },
        continuePendingWork: false,
        allowTranscriptRecovery: true,
        suppressResumeEvent: false,
    });
    if (resumed.transcriptRecovery) {
        console.warn("transcript repaired:", resumed.transcriptRecovery.invalidLineNumbers);
    }
    await resumed.disconnect(); // 只释放内存资源，磁盘上的会话数据保留
}

// 永久删除（不可恢复）
const victim = sessions.find((s) => s.summary === "scratch");
if (victim) {
    await client.deleteSession(victim.sessionId);
}
await client.stop();
