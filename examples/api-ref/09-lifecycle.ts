// 04-api-reference §4.1 生命周期：await using / disconnect vs deleteSession / onLifecycle / stop vs forceStop
import { CopilotClient, approveAll } from "@microsoft/copilot-sdk";

await using client = new CopilotClient({ mode: "coding-agent" }); // 作用域结束时自动 client.stop()

const offLifecycle = client.onLifecycle("session.deleted", (event) => {
    console.log("deleted", event.sessionId);
});
const offAll = client.onLifecycle((event) => console.log(event.type, event.sessionId));

{
    await using session = await client.createSession({ permissions: { onRequest: approveAll } });
    await session.sendAndWait("hello");
    // 离开块作用域时自动 session.disconnect()：内存资源释放，磁盘数据保留，可 resume
}

const keep = await client.createSession({ permissions: { onRequest: approveAll } });
const id = keep.sessionId;
await keep.disconnect(); // 可恢复
await client.deleteSession(id); // 不可恢复：删除磁盘上的全部会话数据

offLifecycle();
offAll();

// 显式关闭时的兜底模式
const stopWithTimeout = async (c: CopilotClient, ms: number) => {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
    try {
        const errors = await Promise.race([c.stop(), timeout]);
        return errors;
    } catch {
        await c.forceStop();
        return [];
    }
};
void stopWithTimeout;
