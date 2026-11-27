#!/usr/bin/env node
/**
 * Offline mock of an OpenAI-compatible Chat Completions endpoint, for load tests.
 *
 * Adapted from the research probe's mock server (see ../../runtime-probe/mock-llm.mjs, used with
 * Copilot runtime 1.0.95). Differences from the probe version:
 *   - configurable artificial latency: time-to-first-chunk (--ttfb-ms), per-chunk delay
 *     (--chunk-delay-ms), random jitter (--jitter-ms)
 *   - configurable response size (--chunks)
 *   - optional injected failures: HTTP 429 with probability --fail-rate
 *   - an optional tool-call round trip: when the last user message contains
 *     [[tool:<name>]] and the request offers a tool with that name, the mock calls it once
 *   - nothing is written to disk; GET /stats returns counters (incl. max in-flight requests)
 *
 * Endpoints (any path prefix is accepted, e.g. /v1/chat/completions):
 *   POST .../chat/completions   stream=true (SSE) and non-streaming
 *   POST .../responses          404 (use wireApi "completions" with this mock)
 *   GET  .../models             { object: "list", data: [{ id: <model> }] }
 *   GET  /healthz               "ok"
 *   GET  /stats                 JSON counters
 *
 * Usage:
 *   node src/mock-llm.mjs --port 0 --ttfb-ms 300 --chunk-delay-ms 20 --chunks 20
 * Prints one line "MOCK_LLM_LISTENING http://<host>:<port>" when ready (port 0 = ephemeral).
 */
import http from "node:http";
import { parseArgs } from "node:util";

const { values } = parseArgs({
    options: {
        host: { type: "string", default: process.env.MOCK_LLM_HOST ?? "127.0.0.1" },
        port: { type: "string", default: process.env.MOCK_LLM_PORT ?? "0" },
        model: { type: "string", default: process.env.MOCK_LLM_MODEL ?? "mock-model" },
        "ttfb-ms": { type: "string", default: process.env.MOCK_LLM_TTFB_MS ?? "300" },
        "chunk-delay-ms": { type: "string", default: process.env.MOCK_LLM_CHUNK_DELAY_MS ?? "20" },
        chunks: { type: "string", default: process.env.MOCK_LLM_CHUNKS ?? "20" },
        "jitter-ms": { type: "string", default: process.env.MOCK_LLM_JITTER_MS ?? "0" },
        "fail-rate": { type: "string", default: process.env.MOCK_LLM_FAIL_RATE ?? "0" },
    },
    strict: true,
});

const cfg = {
    host: values.host,
    port: toInt(values.port, 0),
    model: values.model,
    ttfbMs: toInt(values["ttfb-ms"], 300),
    chunkDelayMs: toInt(values["chunk-delay-ms"], 20),
    chunks: Math.max(1, toInt(values.chunks, 20)),
    jitterMs: toInt(values["jitter-ms"], 0),
    failRate: Math.min(1, Math.max(0, Number(values["fail-rate"]) || 0)),
};

const stats = {
    requests: 0,
    streamed: 0,
    toolCalls: 0,
    injectedFailures: 0,
    clientAborts: 0,
    inFlight: 0,
    maxInFlight: 0,
    startedAt: new Date().toISOString(),
};

function toInt(value, fallback) {
    const n = Number.parseInt(String(value), 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function sleep(ms) {
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function jitter() {
    return cfg.jitterMs > 0 ? Math.floor(Math.random() * cfg.jitterMs) : 0;
}

function textOf(content) {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => (part && typeof part.text === "string" ? part.text : ""))
            .join(" ");
    }
    return content == null ? "" : JSON.stringify(content);
}

function decide(body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last = messages[messages.length - 1] ?? {};
    const toolNames = (Array.isArray(body.tools) ? body.tools : [])
        .map((t) => t?.function?.name)
        .filter(Boolean);
    if (last.role === "tool") {
        return { text: `tool result received: ${textOf(last.content).slice(0, 60)}` };
    }
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const marker = /\[\[tool:([A-Za-z0-9_-]+)\]\]/.exec(textOf(lastUser?.content));
    if (marker && toolNames.includes(marker[1])) {
        return { call: { name: marker[1], args: { text: "ping" } } };
    }
    return { text: filler(cfg.chunks) };
}

function filler(chunks) {
    const words = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta"];
    return Array.from({ length: chunks }, (_, i) => `${words[i % words.length]} `).join("");
}

function sendJson(res, status, payload, headers = {}) {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(payload));
}

async function handleChat(req, res, body) {
    const id = ++stats.requests;
    const created = Math.floor(Date.now() / 1000);
    let aborted = false;
    res.on("close", () => {
        if (!res.writableFinished) {
            aborted = true;
            stats.clientAborts++;
        }
    });

    if (cfg.failRate > 0 && Math.random() < cfg.failRate) {
        stats.injectedFailures++;
        await sleep(cfg.ttfbMs + jitter());
        sendJson(
            res,
            429,
            { error: { message: "mock rate limit (injected)", type: "rate_limit_error", code: "rate_limited" } },
            { "retry-after": "1" }
        );
        return;
    }

    const decision = decide(body);
    if (decision.call) stats.toolCalls++;
    const promptTokens = Math.ceil(JSON.stringify(body.messages ?? []).length / 4);
    const completionTokens = decision.call ? 8 : cfg.chunks;
    const usage = { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens };

    await sleep(cfg.ttfbMs + jitter());
    if (aborted) return;

    if (!body.stream) {
        await sleep(cfg.chunkDelayMs * cfg.chunks);
        const message = decision.call
            ? {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                      { id: `call_${id}`, type: "function", function: { name: decision.call.name, arguments: JSON.stringify(decision.call.args) } },
                  ],
              }
            : { role: "assistant", content: decision.text };
        sendJson(res, 200, {
            id: `chatcmpl-${id}`,
            object: "chat.completion",
            created,
            model: body.model,
            choices: [{ index: 0, message, finish_reason: decision.call ? "tool_calls" : "stop" }],
            usage,
        });
        return;
    }

    stats.streamed++;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const chunk = (delta, finish = null) =>
        res.write(
            `data: ${JSON.stringify({ id: `chatcmpl-${id}`, object: "chat.completion.chunk", created, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
        );
    if (decision.call) {
        chunk({
            role: "assistant",
            tool_calls: [{ index: 0, id: `call_${id}`, type: "function", function: { name: decision.call.name, arguments: "" } }],
        });
        chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(decision.call.args) } }] });
        chunk({}, "tool_calls");
    } else {
        chunk({ role: "assistant", content: "" });
        const pieces = decision.text.match(/\S+\s*/g) ?? [decision.text];
        for (const piece of pieces) {
            if (aborted) return;
            chunk({ content: piece });
            await sleep(cfg.chunkDelayMs);
        }
        chunk({}, "stop");
    }
    if (aborted) return;
    if (body.stream_options?.include_usage) {
        res.write(
            `data: ${JSON.stringify({ id: `chatcmpl-${id}`, object: "chat.completion.chunk", created, model: body.model, choices: [], usage })}\n\n`
        );
    }
    res.end("data: [DONE]\n\n");
}

const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (req.method === "GET" && url === "/healthz") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
        return;
    }
    if (req.method === "GET" && url === "/stats") {
        sendJson(res, 200, { ...stats, config: cfg });
        return;
    }
    if (req.method === "GET" && url.endsWith("/models")) {
        sendJson(res, 200, { object: "list", data: [{ id: cfg.model, object: "model", owned_by: "mock" }] });
        return;
    }
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
        if (req.method === "POST" && url.endsWith("/responses")) {
            sendJson(res, 404, { error: { message: "mock supports Chat Completions only; use wireApi: \"completions\"" } });
            return;
        }
        if (req.method !== "POST" || !url.endsWith("/chat/completions")) {
            sendJson(res, 404, { error: { message: `unsupported route ${req.method} ${url}` } });
            return;
        }
        let body;
        try {
            body = raw ? JSON.parse(raw) : {};
        } catch {
            sendJson(res, 400, { error: { message: "invalid JSON body", type: "invalid_request_error" } });
            return;
        }
        stats.inFlight++;
        stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
        handleChat(req, res, body)
            .catch((error) => {
                if (!res.headersSent) sendJson(res, 500, { error: { message: String(error) } });
                else res.end();
            })
            .finally(() => {
                stats.inFlight--;
            });
    });
});

server.listen(cfg.port, cfg.host, () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : cfg.port;
    console.log(`MOCK_LLM_LISTENING http://${cfg.host}:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 2000).unref();
    });
}
