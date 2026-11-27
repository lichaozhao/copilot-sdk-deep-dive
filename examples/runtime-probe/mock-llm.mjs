// Mock OpenAI-compatible Chat Completions server used to probe the runtime offline.
// Scripted behaviour: "ADD" -> calls custom tool `add`; "BASH" -> calls built-in `bash`;
// "FETCH" -> calls built-in `web_fetch`; "MCP" -> calls the first tool whose name contains "echo";
// a tool result -> final text "Tool said: ..."; anything else -> "pong".
// Every request body is written to $MOCK_REQ_DIR (default ./captured-requests) so you can inspect
// exactly what the runtime sends to a model (system prompt sections, tool schemas, attachments).
import http from "node:http";
import { writeFileSync, mkdirSync } from "node:fs";
const REQ_DIR = process.env.MOCK_REQ_DIR ?? "./captured-requests";
mkdirSync(REQ_DIR, { recursive: true });
let n = 0;
function decide(body) {
  const msgs = body.messages || [];
  const last = msgs[msgs.length - 1] || {};
  const toolNames = (body.tools || []).map((t) => t.function?.name);
  if (last.role === "tool") {
    return { text: `Tool said: ${String(last.content).slice(0, 80)}` };
  }
  const lastUser = [...msgs].reverse().find((m) => m.role === "user");
  const u = typeof lastUser?.content === "string" ? lastUser.content : JSON.stringify(lastUser?.content ?? "");
  if (u.includes("ADD") && toolNames.includes("add")) return { call: { name: "add", args: { a: 2, b: 3 } } };
  if (u.includes("BASH") && toolNames.includes("bash")) return { call: { name: "bash", args: { command: "echo hello-from-bash", description: "Say hello" } } };
  if (u.includes("FETCH") && toolNames.includes("web_fetch")) return { call: { name: "web_fetch", args: { url: "http://127.0.0.1:18080/page" } } };
  if (u.includes("MCP")) { const t = toolNames.find((x) => x && x.includes("echo")); if (t) return { call: { name: t, args: { text: "hi" } } }; }
  return { text: "pong" };
}
http.createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => {
    if (req.method === "GET" && req.url.startsWith("/page")) { res.writeHead(200, { "content-type": "text/html" }); res.end("<html><body><h1>Probe page</h1><p>hello web</p></body></html>"); return; }
    if (req.method === "GET" && req.url.includes("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ object: "list", data: [{ id: "mock-model", object: "model" }] })); return; }
    const body = data ? JSON.parse(data) : {};
    const id = ++n;
    writeFileSync(`${REQ_DIR}/${String(id).padStart(3, "0")}-${req.url.replace(/\W+/g, "_")}.json`, JSON.stringify({ url: req.url, headers: req.headers, body }, null, 1));
    const d = decide(body);
    const created = Math.floor(Date.now() / 1000);
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta, finish) => res.write(`data: ${JSON.stringify({ id: "c" + id, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`);
      if (d.call) {
        chunk({ role: "assistant", tool_calls: [{ index: 0, id: "call_" + id, type: "function", function: { name: d.call.name, arguments: "" } }] });
        chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(d.call.args) } }] });
        chunk({}, "tool_calls");
      } else {
        chunk({ role: "assistant", content: "" });
        for (const piece of d.text.match(/.{1,6}/g)) chunk({ content: piece });
        chunk({}, "stop");
      }
      res.write(`data: ${JSON.stringify({ id: "c" + id, object: "chat.completion.chunk", created, model: body.model, choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    } else {
      const message = d.call
        ? { role: "assistant", content: null, tool_calls: [{ id: "call_" + id, type: "function", function: { name: d.call.name, arguments: JSON.stringify(d.call.args) } }] }
        : { role: "assistant", content: d.text };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "c" + id, object: "chat.completion", created, model: body.model, choices: [{ index: 0, message, finish_reason: d.call ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }));
    }
  });
}).listen(Number(process.env.MOCK_PORT ?? 18080), "127.0.0.1", () => console.log(`mock llm on ${process.env.MOCK_PORT ?? 18080}`));
