/**
 * Allowlisted HTTP GET tool for the Copilot SDK (Node.js / TypeScript, SDK 2.0.3-preview.5).
 *
 * Defences demonstrated here:
 *   - host allowlist + https-only + no credentials in URLs
 *   - DNS resolution check that rejects private, loopback, link-local and reserved addresses (SSRF)
 *   - manual redirects, re-validating every hop
 *   - per-call timeout combined with the SDK's invocation.signal
 *   - response size cap and content-type check
 *   - secrets added by the app per host, never supplied or seen by the model
 *   - all expected errors returned as failure results the model can read
 *
 * Limitation: the DNS check and the connection made by fetch() resolve the name separately,
 * so DNS rebinding is not fully prevented. Pair this with egress controls (proxy or network
 * sandbox) in production.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import { defineTool, type ToolInvocation, type ToolResultObject } from "@microsoft/copilot-sdk";

export interface UrlPolicy {
    /** Exact host names, or "*.example.com" to allow subdomains (not the apex). */
    readonly allowedHosts: readonly string[];
    /** Allow plain http:// as well as https://. Default false. */
    readonly allowHttp?: boolean;
}

export interface HttpToolOptions extends UrlPolicy {
    /** Per-request timeout in milliseconds. Default 10 000. */
    readonly timeoutMs?: number;
    /** Hard cap on response bytes read into memory. Default 256 KiB. */
    readonly maxResponseBytes?: number;
    /** Maximum redirects followed. Default 3. */
    readonly maxRedirects?: number;
    /** App-owned secret lookup (for example an API token per host). Never exposed to the model. */
    readonly authorizationForHost?: (host: string) => string | undefined;
}

/** A URL rejected by policy; reported to the model as a failure result. */
export class UrlPolicyError extends Error {}

export function hostMatches(host: string, patterns: readonly string[]): boolean {
    const normalized = host.toLowerCase().replace(/\.$/, "");
    return patterns.some((raw) => {
        const pattern = raw.trim().toLowerCase();
        if (pattern.startsWith("*.")) {
            const suffix = pattern.slice(1); // ".example.com"
            return normalized.endsWith(suffix) && normalized.length > suffix.length;
        }
        return normalized === pattern;
    });
}

/** True for addresses an agent must never reach through this tool. */
export function isPrivateAddress(address: string): boolean {
    const family = isIP(address);
    if (family === 4) {
        const [a = 0, b = 0] = address.split(".").map(Number);
        return (
            a === 0 ||
            a === 10 ||
            a === 127 ||
            (a === 100 && b >= 64 && b <= 127) ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 198 && (b === 18 || b === 19)) ||
            a >= 224
        );
    }
    if (family === 6) {
        const v6 = address.toLowerCase();
        if (v6 === "::" || v6 === "::1") {
            return true;
        }
        if (v6.startsWith("::ffff:")) {
            // IPv4-mapped: dotted form is checked as IPv4, hex form fails isIP and is rejected.
            return isPrivateAddress(v6.slice("::ffff:".length));
        }
        return /^(fc|fd|fe[89ab]|ff)/.test(v6);
    }
    return true;
}

export async function assertUrlAllowed(rawUrl: string, policy: UrlPolicy): Promise<URL> {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new UrlPolicyError("Not a valid absolute URL");
    }
    const schemeOk = url.protocol === "https:" || (policy.allowHttp === true && url.protocol === "http:");
    if (!schemeOk) {
        throw new UrlPolicyError(`Scheme ${url.protocol} is not allowed`);
    }
    if (url.username || url.password) {
        throw new UrlPolicyError("Credentials embedded in URLs are not allowed");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!hostMatches(host, policy.allowedHosts)) {
        throw new UrlPolicyError(`Host ${host} is not on the allowlist (${policy.allowedHosts.join(", ")})`);
    }
    const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
    if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
        throw new UrlPolicyError(`Host ${host} resolves to a private or reserved address`);
    }
    return url;
}

interface ResolvedHttpSettings extends UrlPolicy {
    readonly timeoutMs: number;
    readonly maxResponseBytes: number;
    readonly maxRedirects: number;
    readonly authorizationForHost?: (host: string) => string | undefined;
}

async function fetchWithPolicy(
    initialUrl: string,
    settings: ResolvedHttpSettings,
    signal: AbortSignal,
    invocation: ToolInvocation
): Promise<{ response: Response; finalUrl: URL }> {
    let url = await assertUrlAllowed(initialUrl, settings);
    for (let hop = 0; ; hop++) {
        const headers: Record<string, string> = {
            accept: "application/json, text/plain;q=0.9, text/*;q=0.8",
            "user-agent": "copilot-sdk-handbook-http-tool/1.0",
        };
        // Secrets are chosen per host by the app, so a redirect to another host never receives them.
        const authorization = settings.authorizationForHost?.(url.hostname);
        if (authorization) {
            headers.authorization = authorization;
        }
        const response = await fetch(url, { method: "GET", headers, redirect: "manual", signal });
        const location = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && location) {
            await response.body?.cancel();
            if (hop >= settings.maxRedirects) {
                throw new UrlPolicyError(`Too many redirects (more than ${settings.maxRedirects})`);
            }
            url = await assertUrlAllowed(new URL(location, url).toString(), settings);
            await invocation.reportProgress?.(`Following redirect to ${url.origin}${url.pathname}`);
            continue;
        }
        return { response, finalUrl: url };
    }
}

async function readCapped(
    response: Response,
    maxBytes: number
): Promise<{ text: string; bytes: number; truncated: boolean }> {
    if (!response.body) {
        return { text: "", bytes: 0, truncated: false };
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    let truncated = false;
    let finished = false;
    try {
        while (!finished) {
            const { done, value } = await reader.read();
            if (done) {
                finished = true;
                break;
            }
            const remaining = maxBytes - bytes;
            if (value.byteLength > remaining) {
                chunks.push(value.subarray(0, remaining));
                bytes += remaining;
                truncated = true;
                break;
            }
            chunks.push(value);
            bytes += value.byteLength;
        }
    } finally {
        if (!finished) {
            // Stop downloading the rest of an oversized (or failed) body.
            await reader.cancel().catch(() => undefined);
        }
    }
    return { text: new TextDecoder("utf-8").decode(Buffer.concat(chunks)), bytes, truncated };
}

function failure(message: string, resultType: ToolResultObject["resultType"] = "failure"): ToolResultObject {
    return { textResultForLlm: message, resultType, error: message };
}

export const HttpGetArgs = z.object({
    url: z.string().max(2048).describe("Absolute https:// URL on one of the allowlisted hosts"),
    maxBytes: z
        .number()
        .int()
        .min(1)
        .max(1_048_576)
        .optional()
        .describe("Optional smaller response size cap in bytes"),
});

export function createHttpGetTool(options: HttpToolOptions) {
    const settings: ResolvedHttpSettings = {
        allowedHosts: options.allowedHosts,
        allowHttp: options.allowHttp ?? false,
        timeoutMs: options.timeoutMs ?? 10_000,
        maxResponseBytes: options.maxResponseBytes ?? 256 * 1024,
        maxRedirects: options.maxRedirects ?? 3,
        authorizationForHost: options.authorizationForHost,
    };

    return defineTool("http_get", {
        title: "HTTP GET (allowlisted hosts)",
        description:
            `Fetch a JSON or text resource with HTTP GET from an allowlisted host ` +
            `(${settings.allowedHosts.join(", ")}). Returns JSON with url, status, contentType, ` +
            `bytes, truncated and body. Only use it for public read-only data.`,
        parameters: HttpGetArgs,
        idempotent: true,
        handler: async (args, invocation): Promise<ToolResultObject> => {
            const parsed = HttpGetArgs.safeParse(args);
            if (!parsed.success) {
                return failure(`Invalid arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
            }
            const timeout = AbortSignal.timeout(settings.timeoutMs);
            // invocation.signal aborts when the runtime completes this request or the session disconnects.
            const signal = invocation.signal ? AbortSignal.any([invocation.signal, timeout]) : timeout;
            try {
                const { response, finalUrl } = await fetchWithPolicy(parsed.data.url, settings, signal, invocation);
                const contentType = response.headers.get("content-type") ?? "";
                if (!/^(application\/([\w.+-]+\+)?json|text\/)/i.test(contentType)) {
                    await response.body?.cancel();
                    return failure(`Unsupported content type '${contentType || "unknown"}'; only JSON and text are returned.`);
                }
                const cap = Math.min(parsed.data.maxBytes ?? settings.maxResponseBytes, settings.maxResponseBytes);
                const body = await readCapped(response, cap);
                const payload = {
                    url: finalUrl.toString(),
                    status: response.status,
                    contentType,
                    bytes: body.bytes,
                    truncated: body.truncated,
                    body: body.text,
                };
                const telemetry = { http_get: { status: response.status, bytes: body.bytes, truncated: body.truncated } };
                if (!response.ok) {
                    return { ...failure(`HTTP ${response.status} from ${finalUrl.host}`), textResultForLlm: JSON.stringify(payload), toolTelemetry: telemetry };
                }
                return { textResultForLlm: JSON.stringify(payload), resultType: "success", toolTelemetry: telemetry };
            } catch (error) {
                if (error instanceof UrlPolicyError) {
                    return failure(`Blocked by URL policy: ${error.message}`);
                }
                if (timeout.aborted) {
                    return failure(`Request timed out after ${settings.timeoutMs} ms`, "timeout");
                }
                if (invocation.signal?.aborted) {
                    // The runtime no longer waits for this call; the value is ignored.
                    return failure("The tool call was cancelled");
                }
                const message = error instanceof Error ? error.message : String(error);
                return failure(`Network error: ${message.slice(0, 200)}`);
            }
        },
    });
}
