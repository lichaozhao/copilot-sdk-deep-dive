/**
 * 离线 mock：一个最小的 OpenAI 兼容 Chat Completions 服务（仅用 Node 内置模块）。
 *
 * 改编自本手册研究阶段实际使用过的 probe/mockllm.mjs：
 *   - POST <任意前缀>/chat/completions：支持 stream=true（SSE）与非流式两种响应
 *   - GET  <任意前缀>/models：返回 { data: [{ id: "mock-model" }] }
 *   - 脚本化决策（只看最后一条消息）：
 *       最后一条是 role=tool        → 文本 "Tool said: <工具结果前 80 字符>"
 *       用户消息含 "ADD" 且有 add 工具 → 调用 add {a:2,b:3}
 *       用户消息含 "BASH" 且有 bash 工具 → 调用 bash {command:"echo hello-from-bash"}
 *       其他                         → 文本 "pong"
 *
 * 运行：npm run mock      （MOCK_PORT 默认 18080，只监听 127.0.0.1）
 * 可选：MOCK_LOG_DIR=./mock-requests 把每个请求体写成 JSON（包含 runtime 发出的完整 system prompt）
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface ChatMessage {
    role?: string;
    content?: unknown;
}

interface ChatTool {
    function?: { name?: string };
}

interface ChatRequest {
    model?: string;
    messages?: ChatMessage[];
    tools?: ChatTool[];
    stream?: boolean;
    stream_options?: { include_usage?: boolean };
}

type Decision =
    | { kind: "text"; text: string }
    | { kind: "call"; name: string; args: Record<string, unknown> };

const port = Number(process.env.MOCK_PORT ?? 18080);
const logDir = process.env.MOCK_LOG_DIR;
if (logDir) {
    mkdirSync(logDir, { recursive: true });
}
const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
let requestCount = 0;

/** content 可能是字符串，也可能是 [{type:"text",text}, {type:"image_url",...}] 这样的分片数组 */
function textOf(content: unknown): string {
    if (typeof content === "string") {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            .map((part: unknown) =>
                part && typeof part === "object" && "text" in part ? String(part.text) : ""
            )
            .join("");
    }
    return content == null ? "" : JSON.stringify(content);
}

function decide(body: ChatRequest): Decision {
    const messages = body.messages ?? [];
    const last = messages.at(-1);
    const toolNames = (body.tools ?? []).map((tool) => tool.function?.name);
    if (last?.role === "tool") {
        return { kind: "text", text: `Tool said: ${textOf(last.content).slice(0, 80)}` };
    }
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    const userText = textOf(lastUser?.content);
    if (userText.includes("ADD") && toolNames.includes("add")) {
        return { kind: "call", name: "add", args: { a: 2, b: 3 } };
    }
    if (userText.includes("BASH") && toolNames.includes("bash")) {
        return {
            kind: "call",
            name: "bash",
            args: { command: "echo hello-from-bash", description: "Say hello" },
        };
    }
    return { kind: "text", text: "pong" };
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
}

function streamCompletion(res: ServerResponse, body: ChatRequest, id: string, decision: Decision): void {
    const created = Math.floor(Date.now() / 1000);
    const chunk = (delta: Record<string, unknown>, finishReason: string | null = null) =>
        res.write(
            `data: ${JSON.stringify({
                id,
                object: "chat.completion.chunk",
                created,
                model: body.model,
                choices: [{ index: 0, delta, finish_reason: finishReason }],
            })}\n\n`
        );

    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (decision.kind === "call") {
        // 与真实 OpenAI 流一致：先给出 id/name，再分片给 arguments，最后 finish_reason=tool_calls
        chunk({
            role: "assistant",
            tool_calls: [
                {
                    index: 0,
                    id: `call_${id}`,
                    type: "function",
                    function: { name: decision.name, arguments: "" },
                },
            ],
        });
        chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(decision.args) } }] });
        chunk({}, "tool_calls");
    } else {
        chunk({ role: "assistant", content: "" });
        for (const piece of decision.text.match(/.{1,6}/gs) ?? []) {
            chunk({ content: piece });
        }
        chunk({}, "stop");
    }
    if (body.stream_options?.include_usage) {
        res.write(
            `data: ${JSON.stringify({
                id,
                object: "chat.completion.chunk",
                created,
                model: body.model,
                choices: [],
                usage,
            })}\n\n`
        );
    }
    res.end("data: [DONE]\n\n");
}

function completion(res: ServerResponse, body: ChatRequest, id: string, decision: Decision): void {
    const message =
        decision.kind === "call"
            ? {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                      {
                          id: `call_${id}`,
                          type: "function",
                          function: { name: decision.name, arguments: JSON.stringify(decision.args) },
                      },
                  ],
              }
            : { role: "assistant", content: decision.text };
    sendJson(res, 200, {
        id,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: body.model,
        choices: [
            { index: 0, message, finish_reason: decision.kind === "call" ? "tool_calls" : "stop" },
        ],
        usage,
    });
}

function handle(req: IncomingMessage, res: ServerResponse, raw: string): void {
    const url = req.url ?? "/";
    if (req.method === "GET" && url.endsWith("/models")) {
        sendJson(res, 200, { object: "list", data: [{ id: "mock-model", object: "model" }] });
        return;
    }
    if (req.method !== "POST" || !url.includes("/chat/completions")) {
        sendJson(res, 404, {
            error: { message: `mock-llm only implements POST */chat/completions (got ${req.method} ${url})` },
        });
        return;
    }
    let body: ChatRequest;
    try {
        body = raw ? (JSON.parse(raw) as ChatRequest) : {};
    } catch {
        sendJson(res, 400, { error: { message: "request body is not valid JSON" } });
        return;
    }
    const id = `mock${++requestCount}`;
    const decision = decide(body);
    if (logDir) {
        const file = join(logDir, `${String(requestCount).padStart(3, "0")}-chat-completions.json`);
        writeFileSync(file, JSON.stringify({ url, headers: req.headers, body }, null, 1));
    }
    console.log(
        `#${requestCount} POST ${url} stream=${body.stream === true} messages=${body.messages?.length ?? 0} ` +
            `tools=${body.tools?.length ?? 0} -> ` +
            (decision.kind === "call" ? `tool_call ${decision.name}` : `text ${JSON.stringify(decision.text)}`)
    );
    if (body.stream) {
        streamCompletion(res, body, id, decision);
    } else {
        completion(res, body, id, decision);
    }
}

const server = createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
        raw += chunk;
    });
    req.on("end", () => handle(req, res, raw));
});

server.listen(port, "127.0.0.1", () => {
    console.log(`mock-llm listening on http://127.0.0.1:${port}/v1 (Ctrl+C to stop)`);
});

process.on("SIGINT", () => {
    server.close(() => process.exit(0));
});
