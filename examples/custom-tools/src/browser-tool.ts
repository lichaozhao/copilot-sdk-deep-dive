/**
 * Playwright-backed browser tools for the Copilot SDK (Node.js / TypeScript, SDK 2.0.3-preview.5).
 *
 * Design:
 *   - one shared Chromium process per app (launched lazily),
 *   - one BrowserContext + Page per Copilot session (keyed by invocation.sessionId),
 *   - calls for the same session are serialized, because the runtime may run
 *     handlers concurrently when the model requests several tools at once,
 *   - top-level navigation goes through the same URL policy as the HTTP tool, and every
 *     request the page makes is restricted to allowlisted https hosts,
 *   - screenshots are returned through ToolResultObject.binaryResultsForLlm.
 *
 * Tool names deliberately avoid "browser_*" so they cannot collide with built-in or
 * plugin-provided browser tools in newer runtimes.
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { z } from "zod";
import { defineTool, type ToolResultObject } from "@microsoft/copilot-sdk";
import { assertUrlAllowed, hostMatches, UrlPolicyError, type UrlPolicy } from "./http-api.js";

export interface BrowserToolOptions extends UrlPolicy {
    /** Timeout for navigation and element actions. Default 20 000 ms. */
    readonly actionTimeoutMs?: number;
    /** Maximum characters returned by page_extract_text. Default 20 000. */
    readonly maxTextChars?: number;
    readonly viewport?: { readonly width: number; readonly height: number };
    readonly headless?: boolean;
}

interface SessionPage {
    readonly context: BrowserContext;
    readonly page: Page;
    queue: Promise<unknown>;
}

export class BrowserPool {
    private browser: Promise<Browser> | undefined;
    private readonly sessions = new Map<string, Promise<SessionPage>>();

    constructor(private readonly options: BrowserToolOptions) {}

    private getBrowser(): Promise<Browser> {
        this.browser ??= chromium.launch({ headless: this.options.headless ?? true });
        return this.browser;
    }

    private async createSessionPage(): Promise<SessionPage> {
        const browser = await this.getBrowser();
        const context = await browser.newContext({
            viewport: this.options.viewport ?? { width: 1280, height: 800 },
            acceptDownloads: false,
            serviceWorkers: "block",
        });
        // Only https requests to allowlisted hosts leave the browser (sub-resources, XHR, redirects).
        await context.route("**/*", async (route) => {
            const target = new URL(route.request().url());
            const allowed =
                (target.protocol === "https:" || (this.options.allowHttp === true && target.protocol === "http:")) &&
                hostMatches(target.hostname, this.options.allowedHosts);
            await (allowed ? route.continue() : route.abort("blockedbyclient"));
        });
        const page = await context.newPage();
        page.setDefaultTimeout(this.options.actionTimeoutMs ?? 20_000);
        return { context, page, queue: Promise.resolve() };
    }

    /** Runs `action` on the session's page; actions of one session run one at a time. */
    async withPage<T>(sessionId: string, action: (page: Page) => Promise<T>): Promise<T> {
        let entry = this.sessions.get(sessionId);
        if (!entry) {
            entry = this.createSessionPage();
            this.sessions.set(sessionId, entry);
            void entry.catch(() => this.sessions.delete(sessionId));
        }
        const sessionPage = await entry;
        const run = sessionPage.queue.then(() => action(sessionPage.page));
        sessionPage.queue = run.catch(() => undefined);
        return run;
    }

    async closeSession(sessionId: string): Promise<void> {
        const entry = this.sessions.get(sessionId);
        this.sessions.delete(sessionId);
        if (entry) {
            await entry.then((sessionPage) => sessionPage.context.close()).catch(() => undefined);
        }
    }

    async shutdown(): Promise<void> {
        await Promise.all([...this.sessions.keys()].map((id) => this.closeSession(id)));
        const browser = this.browser;
        this.browser = undefined;
        if (browser) {
            await browser.then((b) => b.close()).catch(() => undefined);
        }
    }
}

/** Rejects when the SDK aborts the invocation; the Playwright action itself keeps its own timeout. */
function abortable<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    if (!signal) {
        return work;
    }
    if (signal.aborted) {
        return Promise.reject(new Error("The tool call was cancelled"));
    }
    return new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(new Error("The tool call was cancelled"));
        signal.addEventListener("abort", onAbort, { once: true });
        work.then(
            (value) => {
                signal.removeEventListener("abort", onAbort);
                resolve(value);
            },
            (error: unknown) => {
                signal.removeEventListener("abort", onAbort);
                reject(error);
            }
        );
    });
}

function toFailure(error: unknown): ToolResultObject {
    const message =
        error instanceof UrlPolicyError
            ? `Blocked by URL policy: ${error.message}`
            : `Browser action failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 300)}`;
    return { textResultForLlm: message, resultType: "failure", error: message };
}

const NavigateArgs = z.object({
    url: z.string().max(2048).describe("Absolute https:// URL on an allowlisted host"),
});
const ExtractTextArgs = z.object({
    selector: z.string().max(200).optional().describe("Optional CSS selector; defaults to the whole <body>"),
    maxChars: z.number().int().min(100).max(50_000).optional().describe("Optional character limit for the returned text"),
});
const ScreenshotArgs = z.object({
    fullPage: z.boolean().optional().describe("Capture the full scrollable page instead of the viewport"),
});

export function createBrowserTools(pool: BrowserPool, options: BrowserToolOptions) {
    const maxTextChars = options.maxTextChars ?? 20_000;

    const navigate = defineTool("page_navigate", {
        title: "Open a web page",
        description:
            "Open a URL in this session's headless browser page. Only https URLs on allowlisted hosts " +
            `(${options.allowedHosts.join(", ")}) are allowed. Returns status, final URL and title.`,
        parameters: NavigateArgs,
        handler: async (args, invocation): Promise<ToolResultObject> => {
            const parsed = NavigateArgs.safeParse(args);
            if (!parsed.success) {
                return toFailure(new Error(parsed.error.issues.map((i) => i.message).join("; ")));
            }
            try {
                const url = await assertUrlAllowed(parsed.data.url, options);
                await invocation.reportProgress?.(`Opening ${url.origin}${url.pathname}`);
                const result = await abortable(
                    pool.withPage(invocation.sessionId, async (page) => {
                        const response = await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
                        return { status: response?.status() ?? null, finalUrl: page.url(), title: await page.title() };
                    }),
                    invocation.signal
                );
                return { textResultForLlm: JSON.stringify(result), resultType: "success" };
            } catch (error) {
                return toFailure(error);
            }
        },
    });

    const extractText = defineTool("page_extract_text", {
        title: "Extract visible text",
        description:
            "Return the visible text of the current page (or of the first element matching a CSS selector), " +
            "truncated to a character limit. Call page_navigate first.",
        parameters: ExtractTextArgs,
        idempotent: true,
        handler: async (args, invocation): Promise<ToolResultObject> => {
            const parsed = ExtractTextArgs.safeParse(args);
            if (!parsed.success) {
                return toFailure(new Error(parsed.error.issues.map((i) => i.message).join("; ")));
            }
            const limit = Math.min(parsed.data.maxChars ?? maxTextChars, maxTextChars);
            try {
                const { url, text } = await abortable(
                    pool.withPage(invocation.sessionId, async (page) => ({
                        url: page.url(),
                        text: await page.locator(parsed.data.selector ?? "body").first().innerText(),
                    })),
                    invocation.signal
                );
                const truncated = text.length > limit;
                return {
                    textResultForLlm: JSON.stringify({ url, truncated, text: truncated ? text.slice(0, limit) : text }),
                    resultType: "success",
                };
            } catch (error) {
                return toFailure(error);
            }
        },
    });

    const screenshot = defineTool("page_screenshot", {
        title: "Screenshot the page",
        description:
            "Take a PNG screenshot of the current page and attach it as an image. The image reaches the " +
            "model only when the selected model supports vision.",
        parameters: ScreenshotArgs,
        idempotent: true,
        handler: async (args, invocation): Promise<ToolResultObject> => {
            const parsed = ScreenshotArgs.safeParse(args);
            if (!parsed.success) {
                return toFailure(new Error(parsed.error.issues.map((i) => i.message).join("; ")));
            }
            try {
                const { url, png } = await abortable(
                    pool.withPage(invocation.sessionId, async (page) => ({
                        url: page.url(),
                        png: await page.screenshot({ type: "png", fullPage: parsed.data.fullPage ?? false }),
                    })),
                    invocation.signal
                );
                return {
                    textResultForLlm: `Screenshot of ${url} (${png.byteLength} bytes, PNG) is attached as an image.`,
                    resultType: "success",
                    binaryResultsForLlm: [
                        { type: "image", mimeType: "image/png", data: png.toString("base64"), description: `Screenshot of ${url}` },
                    ],
                };
            } catch (error) {
                return toFailure(error);
            }
        },
    });

    return [navigate, extractText, screenshot] as const;
}
