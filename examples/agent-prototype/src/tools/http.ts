/**
 * http_get — allowlisted HTTP GET for JSON/text APIs.
 *
 * Complements the runtime's built-in `web_fetch` (which converts pages to markdown and is
 * governed by "url" permission requests). This tool is for raw API responses and enforces
 * its own policy: host allowlist, SSRF guard, manual redirect following with a re-check
 * on every hop, timeout, response-size cap and text-only content types.
 */
import { defineTool, type ToolInvocation } from "@microsoft/copilot-sdk";
import { z } from "zod";
import type { AgentConfig } from "../config.js";
import { callSignal, errorMessage, fail, isTimeout, ok, truncate } from "./results.js";
import type { UrlPolicy } from "./url-policy.js";

const TEXTUAL = /^(?:text\/|application\/(?:json|[\w.+-]+\+json|xml|[\w.+-]+\+xml|javascript|x-ndjson|yaml|x-yaml))/i;

export const USER_AGENT = "copilot-agent-prototype/0.1 (+https://github.com/microsoft/copilot-sdk)";

/** Reads at most maxBytes from a fetch body, cancelling the stream once the cap is reached. */
export async function readCapped(response: Response, maxBytes: number): Promise<{ text: string; bytes: number; truncated: boolean }> {
    if (!response.body) return { text: "", bytes: 0, truncated: false };
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    let truncated = false;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const remaining = maxBytes - bytes;
            if (value.byteLength > remaining) {
                chunks.push(value.subarray(0, remaining));
                bytes += remaining;
                truncated = true;
                await reader.cancel();
                break;
            }
            chunks.push(value);
            bytes += value.byteLength;
        }
    } finally {
        reader.releaseLock();
    }
    const merged = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return { text: new TextDecoder("utf-8", { fatal: false }).decode(merged), bytes, truncated };
}

export function createHttpTool(policy: UrlPolicy, cfg: AgentConfig["http"]) {
    return defineTool("http_get", {
        title: "HTTP GET (allowlisted)",
        description:
            `HTTP GET a JSON or text resource on the operator allowlist (${policy.describe()}). ` +
            `Returns status, final URL, content type and at most ${cfg.maxBytes} bytes of body. ` +
            "Use for APIs and raw files; prefer web_fetch for reading human web pages. Hosts outside the allowlist are refused.",
        parameters: z.object({
            url: z.string().min(1).describe("Absolute http(s) URL"),
            accept: z.string().optional().describe("Optional Accept header, e.g. application/json"),
        }),
        idempotent: true,
        handler: async ({ url, accept }, invocation: ToolInvocation) => {
            let current: URL;
            try {
                current = new URL(url);
            } catch {
                return fail(`"${url}" is not a valid absolute URL.`);
            }
            const signal = callSignal(invocation.signal, cfg.timeoutMs);
            try {
                for (let hop = 0; hop <= cfg.maxRedirects; hop++) {
                    const refusal = await policy.check(current);
                    if (refusal) {
                        return fail(`Refused by URL policy: ${refusal}. Ask the user to extend http.allowedHosts if this host is required; do not try other hosts to work around it.`);
                    }
                    await invocation.reportProgress?.(`GET ${current.host}${current.pathname}`);
                    const response = await fetch(current, {
                        method: "GET",
                        redirect: "manual",
                        signal,
                        headers: { "user-agent": USER_AGENT, accept: accept ?? "application/json, text/plain;q=0.9, */*;q=0.1" },
                    });
                    if (response.status >= 300 && response.status < 400 && response.headers.has("location")) {
                        await response.body?.cancel();
                        current = new URL(response.headers.get("location") ?? "", current);
                        continue;
                    }
                    const contentType = response.headers.get("content-type") ?? "unknown";
                    if (!TEXTUAL.test(contentType)) {
                        await response.body?.cancel();
                        return fail(`HTTP ${response.status} from ${current.href} has non-text content type ${contentType}; http_get only returns text/JSON.`);
                    }
                    const body = await readCapped(response, cfg.maxBytes);
                    const shown = truncate(body.text, cfg.maxBytes);
                    const header = [
                        `HTTP ${response.status} ${response.statusText}`.trim(),
                        `URL: ${current.href}`,
                        `Content-Type: ${contentType}`,
                        `Bytes read: ${body.bytes}${body.truncated ? ` (capped at ${cfg.maxBytes}; body truncated)` : ""}`,
                    ].join("\n");
                    const result = `${header}\n\n${shown.text}`;
                    return response.ok ? ok(result) : fail(result);
                }
                return fail(`Too many redirects (more than ${cfg.maxRedirects}) starting from ${url}.`);
            } catch (error) {
                if (invocation.signal?.aborted) return fail("The request was cancelled.");
                if (isTimeout(error)) return fail(`The request timed out after ${cfg.timeoutMs} ms.`);
                return fail(`Request to ${current.href} failed: ${errorMessage(error)}`);
            }
        },
    });
}
