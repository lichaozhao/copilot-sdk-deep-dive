/**
 * Remote ("cloud") browsers for the Copilot SDK browser tools.
 *
 * Most browser-as-a-service providers hand out a WebSocket endpoint that speaks
 * the Chrome DevTools Protocol; Playwright attaches with
 * `chromium.connectOverCDP(endpoint)`. Some also offer Playwright's native
 * protocol (`browserType.connect(wsEndpoint)`), which has higher fidelity but
 * requires matching Playwright versions.
 *
 * Endpoint examples (from the providers' docs; tokens go in env vars, never in code):
 *   Browserless (CDP):  wss://production-sfo.browserless.io?token=<TOKEN>
 *   Steel (CDP):        wss://connect.steel.dev?apiKey=<KEY>&sessionId=<SESSION_ID>
 *   Browserbase (CDP):  `session.connectUrl` returned by `bb.sessions.create()` in @browserbasehq/sdk
 *   Playwright server:  ws://host:port/<wsPath> from `browserType.launchServer()` (BROWSER_PROTOCOL=playwright)
 */
import { chromium, type Browser } from "playwright";
import { BrowserManager, type BrowserManagerOptions } from "./browser-manager.js";

export interface CloudBrowserConfig {
    /** "cdp" -> connectOverCDP (Chromium only); "playwright" -> connect (Playwright server protocol). */
    protocol: "cdp" | "playwright";
    /** Full endpoint, possibly containing a token. Treat it as a credential. */
    endpoint: string;
    /** Extra headers for the WebSocket upgrade (e.g. Authorization). */
    headers?: Record<string, string>;
    timeoutMs?: number;
    /** Allow ws:// (unencrypted). Only for a private network you control. */
    allowInsecure?: boolean;
}

export function cloudBrowserConfigFromEnv(env: NodeJS.ProcessEnv = process.env): CloudBrowserConfig {
    const endpoint = env.BROWSER_WS_ENDPOINT;
    if (!endpoint) {
        throw new Error("Set BROWSER_WS_ENDPOINT to the provider's WebSocket endpoint (wss://...)");
    }
    return {
        protocol: env.BROWSER_PROTOCOL === "playwright" ? "playwright" : "cdp",
        endpoint,
        headers: env.BROWSER_WS_HEADERS ? (JSON.parse(env.BROWSER_WS_HEADERS) as Record<string, string>) : undefined,
        timeoutMs: Number(env.BROWSER_CONNECT_TIMEOUT_MS ?? 30_000),
        allowInsecure: env.BROWSER_ALLOW_INSECURE_WS === "1",
    };
}

/** Removes credentials from an endpoint so it can be logged. */
export function redactEndpoint(endpoint: string): string {
    try {
        const url = new URL(endpoint);
        url.username = "";
        url.password = "";
        for (const key of [...url.searchParams.keys()]) {
            if (/token|key|secret|auth|signature|session/i.test(key)) url.searchParams.set(key, "***");
        }
        return url.toString();
    } catch {
        return "<invalid endpoint>";
    }
}

export async function connectCloudBrowser(config: CloudBrowserConfig): Promise<Browser> {
    const scheme = new URL(config.endpoint).protocol;
    if (scheme !== "wss:" && !(config.allowInsecure && (scheme === "ws:" || scheme === "http:"))) {
        throw new Error(`Refusing ${scheme} endpoint ${redactEndpoint(config.endpoint)}; use wss://`);
    }
    try {
        return config.protocol === "playwright"
            ? await chromium.connect(config.endpoint, { headers: config.headers, timeout: config.timeoutMs })
            : await chromium.connectOverCDP(config.endpoint, { headers: config.headers, timeout: config.timeoutMs });
    } catch (error) {
        // Playwright error messages can echo the endpoint; strip it before logging.
        const message = (error instanceof Error ? error.message : String(error)).split(config.endpoint).join(redactEndpoint(config.endpoint));
        throw new Error(`Cloud browser connection failed: ${message.split("\n")[0]}`);
    }
}

/** Counting semaphore: caps concurrent paid remote sessions. */
export class Semaphore {
    private active = 0;
    private readonly waiters: (() => void)[] = [];

    constructor(private readonly limit: number) {}

    async acquire(): Promise<() => void> {
        if (this.active >= this.limit) {
            await new Promise<void>((resolve) => this.waiters.push(resolve));
        }
        this.active++;
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this.active--;
            this.waiters.shift()?.();
        };
    }
}

/**
 * BrowserManager wired to a cloud provider: one remote browser per key ("per-key"),
 * the provider's default context reused when present, concurrency capped.
 */
export function createCloudBrowserManager(
    config: CloudBrowserConfig = cloudBrowserConfigFromEnv(),
    options: Omit<BrowserManagerOptions, "createBrowser" | "isolation"> & { maxConcurrent?: number } = {}
): BrowserManager {
    const semaphore = new Semaphore(options.maxConcurrent ?? 2);
    const releases = new Map<string, () => void>();
    return new BrowserManager({
        ...options,
        isolation: "per-key",
        // Remote sessions cost money while idle; close them sooner than local ones.
        idleTimeoutMs: options.idleTimeoutMs ?? 2 * 60_000,
        createBrowser: async (key) => {
            const release = await semaphore.acquire();
            try {
                const browser = await connectCloudBrowser(config);
                releases.set(key, release);
                return browser;
            } catch (error) {
                release();
                throw error;
            }
        },
        onRelease: async (key) => {
            releases.get(key)?.();
            releases.delete(key);
            await options.onRelease?.(key);
        },
    });
}
