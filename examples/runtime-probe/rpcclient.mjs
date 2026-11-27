// Minimal LSP-style framed JSON-RPC 2.0 client for talking to a Copilot runtime over stdio.
// Used in this handbook's research to probe runtime behaviour without the SDK.
// Zero dependencies; Node.js >= 20.
import { spawn } from "node:child_process";

/**
 * Spawn a runtime binary and return a tiny JSON-RPC client bound to its stdin/stdout.
 * @param {string} command  Path to the `copilot-runtime` wrapper.
 * @param {string[]} args   Runtime arguments, e.g. ["--headless", "--no-auto-update", "--stdio", "--no-auto-login"].
 * @param {Record<string,string>} env Extra environment variables (e.g. an isolated COPILOT_HOME).
 */
export function startRuntime(command, args, env = {}) {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let buffer = Buffer.alloc(0);
    let nextId = 1;
    const pending = new Map();
    const notifications = [];
    const handlers = new Map();
    let stderr = "";

    child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
    });

    child.stdout.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        for (;;) {
            const headerEnd = buffer.indexOf("\r\n\r\n");
            if (headerEnd < 0) break;
            const header = buffer.subarray(0, headerEnd).toString();
            const match = /Content-Length: (\d+)/i.exec(header);
            if (!match) {
                buffer = buffer.subarray(headerEnd + 4);
                continue;
            }
            const length = Number(match[1]);
            if (buffer.length < headerEnd + 4 + length) break;
            const message = JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString());
            buffer = buffer.subarray(headerEnd + 4 + length);

            const isResponse = message.id !== undefined && (message.result !== undefined || message.error !== undefined);
            if (isResponse && pending.has(message.id)) {
                const { resolve, reject } = pending.get(message.id);
                pending.delete(message.id);
                if (message.error) reject(Object.assign(new Error(message.error.message), { data: message.error }));
                else resolve(message.result);
            } else if (message.method && message.id !== undefined) {
                // Runtime -> client request: answer with a registered handler (or null).
                const handler = handlers.get(message.method);
                Promise.resolve(handler ? handler(message.params) : null)
                    .then((result) => send({ jsonrpc: "2.0", id: message.id, result }))
                    .catch((error) => send({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: String(error) } }));
            } else if (message.method) {
                notifications.push({ method: message.method, params: message.params });
                handlers.get(message.method)?.(message.params);
            }
        }
    });

    function send(message) {
        const body = JSON.stringify(message);
        child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    }

    function request(method, params, timeoutMs = 30_000) {
        const id = nextId++;
        send({ jsonrpc: "2.0", id, method, params });
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            setTimeout(() => {
                if (pending.has(id)) {
                    pending.delete(id);
                    reject(new Error(`timeout waiting for ${method}`));
                }
            }, timeoutMs).unref();
        });
    }

    return {
        child,
        request,
        notifications,
        handlers,
        get stderr() {
            return stderr;
        },
        close: () => child.kill(),
    };
}
