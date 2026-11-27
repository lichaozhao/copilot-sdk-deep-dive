/**
 * Per-session browser state for Copilot SDK custom browser tools.
 *
 * - "shared" isolation (local Chromium): one browser process, one BrowserContext
 *   per key. Contexts do not share cookies, storage or cache.
 * - "per-key" isolation (cloud/CDP providers that bind one remote browser to one
 *   provider session): one browser connection per key, reusing its default
 *   context when the provider already created one.
 *
 * Keys default to `sessionId` (plus `agentId` for sub-agents, see browser-tools.ts).
 * Entries are closed explicitly (session end / disconnect) or by the idle sweeper.
 */
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type LaunchOptions, type Page } from "playwright";

export interface BrowserManagerOptions {
    /** Creates (or connects to) a browser. Called once in "shared" mode, once per key in "per-key" mode. */
    createBrowser: (key: string) => Promise<Browser>;
    isolation?: "shared" | "per-key";
    /** Close an entry after this much inactivity (default 5 minutes). */
    idleTimeoutMs?: number;
    /** Upper bound of concurrently open entries (default 8). */
    maxEntries?: number;
    contextOptions?: BrowserContextOptions;
    /** Top-level navigation policy, enforced on every request of the context. */
    allowNavigation?: (url: URL) => boolean;
    navigationTimeoutMs?: number;
    actionTimeoutMs?: number;
    /** Vendor-specific release (e.g. Steel `sessions.release`) after the connection closes. */
    onRelease?: (key: string) => Promise<void>;
}

interface Entry {
    key: string;
    browser?: Browser;
    context: BrowserContext;
    page: Page;
    ownsContext: boolean;
    lastUsed: number;
}

const LOCAL_HOSTNAMES = new Set(["localhost", "localhost.localdomain", "ip6-localhost"]);

/** True for hostnames that are literal loopback, private, link-local or unspecified addresses. */
export function isPrivateHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (LOCAL_HOSTNAMES.has(host) || host.endsWith(".localhost")) return true;
    const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) {
        const [a, b] = [Number(v4[1]), Number(v4[2])];
        return (
            a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
        );
    }
    return host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:");
}

/** Allowlist for top-level navigations; exact hosts or "*.example.com" suffixes, https only. */
export function navigationAllowlist(allowedHosts: readonly string[]): (url: URL) => boolean {
    const patterns = allowedHosts.map((host) => host.toLowerCase());
    return (url) => {
        if (url.protocol !== "https:") return false;
        const host = url.hostname.toLowerCase();
        return patterns.some((p) => (p.startsWith("*.") ? host === p.slice(2) || host.endsWith(p.slice(1)) : host === p));
    };
}

export class BrowserManager {
    private sharedBrowser?: Promise<Browser>;
    private readonly entries = new Map<string, Entry>();
    private readonly opening = new Map<string, Promise<Entry>>();
    private readonly sweeper: NodeJS.Timeout;

    constructor(private readonly options: BrowserManagerOptions) {
        const idle = options.idleTimeoutMs ?? 5 * 60_000;
        this.sweeper = setInterval(() => void this.sweep(idle), Math.min(idle, 30_000));
        this.sweeper.unref();
    }

    get size(): number {
        return this.entries.size;
    }

    /** Returns the page bound to `key`, creating the context (or browser) on first use. */
    async pageFor(key: string): Promise<Page> {
        const existing = this.entries.get(key);
        if (existing && !existing.page.isClosed()) {
            existing.lastUsed = Date.now();
            return existing.page;
        }
        let pending = this.opening.get(key);
        if (!pending) {
            pending = this.open(key).finally(() => this.opening.delete(key));
            this.opening.set(key, pending);
        }
        const entry = await pending;
        entry.lastUsed = Date.now();
        return entry.page;
    }

    /** Closes every entry whose key equals `prefix` or starts with `${prefix}:`. */
    async closeSession(prefix: string): Promise<void> {
        const keys = [...this.entries.keys()].filter((key) => key === prefix || key.startsWith(`${prefix}:`));
        await Promise.all(keys.map((key) => this.closeEntry(key)));
    }

    async closeAll(): Promise<void> {
        clearInterval(this.sweeper);
        await Promise.all([...this.entries.keys()].map((key) => this.closeEntry(key)));
        if (this.sharedBrowser) {
            const browser = await this.sharedBrowser.catch(() => undefined);
            this.sharedBrowser = undefined;
            await browser?.close().catch(() => undefined);
        }
    }

    private async open(key: string): Promise<Entry> {
        if (this.entries.size >= (this.options.maxEntries ?? 8)) {
            throw new Error("Browser capacity reached; try again later");
        }
        const perKey = this.options.isolation === "per-key";
        const browser = perKey ? await this.options.createBrowser(key) : await this.getSharedBrowser();
        try {
            const reuseDefault = perKey && browser.contexts().length > 0;
            const context = reuseDefault
                ? browser.contexts()[0]
                : await browser.newContext({
                      acceptDownloads: false,
                      serviceWorkers: "block",
                      viewport: { width: 1280, height: 720 },
                      ...this.options.contextOptions,
                  });
            context.setDefaultNavigationTimeout(this.options.navigationTimeoutMs ?? 30_000);
            context.setDefaultTimeout(this.options.actionTimeoutMs ?? 10_000);
            await this.installNetworkPolicy(context);
            const page = context.pages()[0] ?? (await context.newPage());
            // Single-tab policy: popups opened by pages are closed immediately.
            context.on("page", (popup) => {
                if (popup !== page) void popup.close();
            });
            const entry: Entry = { key, browser: perKey ? browser : undefined, context, page, ownsContext: !reuseDefault, lastUsed: Date.now() };
            this.entries.set(key, entry);
            if (perKey) {
                // A provider-side timeout or crash ends the connection: drop the entry and release capacity.
                browser.on("disconnected", () => {
                    if (this.entries.get(key) === entry) void this.closeEntry(key);
                });
            }
            return entry;
        } catch (error) {
            if (perKey) {
                await browser.close().catch(() => undefined);
                await this.options.onRelease?.(key).catch(() => undefined);
            }
            throw error;
        }
    }

    private async installNetworkPolicy(context: BrowserContext): Promise<void> {
        const allowNavigation = this.options.allowNavigation;
        await context.route("**/*", async (route) => {
            const request = route.request();
            let url: URL;
            try {
                url = new URL(request.url());
            } catch {
                return route.abort("blockedbyclient");
            }
            if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
            if (url.protocol !== "http:" && url.protocol !== "https:") return route.abort("blockedbyclient");
            // Literal private addresses are always blocked. Names that *resolve* to private
            // addresses are not caught here; enforce that with network egress rules.
            if (isPrivateHost(url.hostname)) return route.abort("blockedbyclient");
            if (allowNavigation && request.isNavigationRequest() && !allowNavigation(url)) {
                return route.abort("blockedbyclient");
            }
            return route.continue();
        });
    }

    private getSharedBrowser(): Promise<Browser> {
        if (!this.sharedBrowser) {
            const opening = this.options.createBrowser("shared").then((browser) => {
                browser.on("disconnected", () => {
                    this.sharedBrowser = undefined;
                    this.entries.clear();
                });
                return browser;
            });
            opening.catch(() => {
                if (this.sharedBrowser === opening) this.sharedBrowser = undefined;
            });
            this.sharedBrowser = opening;
        }
        return this.sharedBrowser;
    }

    private async closeEntry(key: string): Promise<void> {
        const entry = this.entries.get(key);
        if (!entry) return;
        this.entries.delete(key);
        try {
            if (entry.ownsContext) await entry.context.close();
            if (entry.browser) await entry.browser.close();
        } catch {
            // Already closed or disconnected.
        }
        await this.options.onRelease?.(key).catch(() => undefined);
    }

    private async sweep(idleMs: number): Promise<void> {
        const now = Date.now();
        const stale = [...this.entries.values()].filter((entry) => now - entry.lastUsed > idleMs);
        await Promise.all(stale.map((entry) => this.closeEntry(entry.key)));
    }
}

/** Local headless Chromium (requires `npx playwright install chromium`). */
export function launchLocalChromium(options: LaunchOptions = {}): (key: string) => Promise<Browser> {
    return () => chromium.launch({ headless: true, ...options });
}
