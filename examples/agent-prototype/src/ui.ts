/**
 * Terminal UI without extra dependencies: ANSI colours, one readline interface shared by the
 * REPL, permission prompts and ask_user questions, and an event renderer for streaming output.
 *
 * Input routing (one readline, three consumers):
 *   1. pending questions (permission prompts, ask_user) are answered first, in FIFO order;
 *   2. otherwise a waiting REPL read (readLine) gets the line;
 *   3. otherwise (a turn is running) the line goes to the busy handler (steer / queue / /abort).
 */
import { createInterface, type Interface } from "node:readline";
import type { CopilotSession, SessionEvent } from "@microsoft/copilot-sdk";

export interface Palette {
    bold(text: string): string;
    dim(text: string): string;
    italic(text: string): string;
    red(text: string): string;
    green(text: string): string;
    yellow(text: string): string;
    blue(text: string): string;
    magenta(text: string): string;
    cyan(text: string): string;
}

export function createPalette(enabled: boolean): Palette {
    const wrap = (open: number, close: number) => (text: string) => (enabled ? `\u001b[${open}m${text}\u001b[${close}m` : text);
    return {
        bold: wrap(1, 22),
        dim: wrap(2, 22),
        italic: wrap(3, 23),
        red: wrap(31, 39),
        green: wrap(32, 39),
        yellow: wrap(33, 39),
        blue: wrap(34, 39),
        magenta: wrap(35, 39),
        cyan: wrap(36, 39),
    };
}

export interface UiOptions {
    color: "auto" | "always" | "never";
    showReasoning: boolean;
    showShellOutput: boolean;
    /** False when stdin/stdout are not a TTY or --non-interactive was given. */
    interactive: boolean;
}

interface PendingQuestion {
    text: string;
    resolve(answer: string): void;
}

export class TerminalUI {
    readonly c: Palette;
    readonly interactive: boolean;
    showReasoning: boolean;
    readonly showShellOutput: boolean;
    private readonly rl: Interface;
    private readonly questions: PendingQuestion[] = [];
    private readonly buffered: string[] = [];
    private lineWaiter: ((line: string | null) => void) | undefined;
    private busyHandler: ((line: string) => void) | undefined;
    private interruptHandler: (() => void) | undefined;
    private atLineStart = true;
    private closed = false;

    constructor(options: UiOptions) {
        const colorEnabled =
            options.color === "always" || (options.color === "auto" && Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);
        this.c = createPalette(colorEnabled);
        this.interactive = options.interactive;
        this.showReasoning = options.showReasoning;
        this.showShellOutput = options.showShellOutput;
        this.rl = createInterface({
            input: process.stdin,
            output: process.stdout,
            terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
            historySize: 500,
        });
        this.rl.on("line", (line) => this.dispatch(line));
        this.rl.on("close", () => {
            this.closed = true;
            this.cancelQuestions();
            this.lineWaiter?.(null);
            this.lineWaiter = undefined;
        });
        // With a TTY, Ctrl+C reaches readline (not process "SIGINT").
        this.rl.on("SIGINT", () => this.interruptHandler?.());
    }

    // ---------------------------------------------------------------- input

    private dispatch(line: string): void {
        this.atLineStart = true;
        const question = this.questions.shift();
        if (question) {
            question.resolve(line);
            this.showNextQuestion();
            return;
        }
        if (this.lineWaiter) {
            const waiter = this.lineWaiter;
            this.lineWaiter = undefined;
            waiter(line);
            return;
        }
        if (this.busyHandler && this.interactive) this.busyHandler(line);
        else this.buffered.push(line); // scripted input: keep for the next readLine()
    }

    /** Reads the next REPL line; resolves null on EOF (Ctrl+D / closed stdin). */
    readLine(prompt: string): Promise<string | null> {
        const next = this.buffered.shift();
        if (next !== undefined) return Promise.resolve(next);
        if (this.closed) return Promise.resolve(null);
        return new Promise((resolve) => {
            this.lineWaiter = resolve;
            this.rl.setPrompt(prompt);
            this.rl.prompt();
        });
    }

    /** Queues a question (permission prompt, ask_user). Answers are taken in FIFO order. */
    ask(text: string): Promise<string> {
        if (this.closed) return Promise.resolve("");
        return new Promise((resolve) => {
            this.questions.push({ text, resolve });
            if (this.questions.length === 1) this.showNextQuestion();
        });
    }

    private showNextQuestion(): void {
        const head = this.questions[0];
        if (!head) return;
        this.ensureLineStart();
        const lines = head.text.split("\n");
        const last = lines.pop() ?? "";
        for (const line of lines) process.stdout.write(`${this.c.yellow(line)}\n`);
        this.rl.setPrompt(this.c.yellow(last));
        this.rl.prompt();
        this.atLineStart = false;
    }

    /** Resolves every pending question with "" (treated as "no"), e.g. after an abort. */
    cancelQuestions(): void {
        while (this.questions.length > 0) this.questions.shift()?.resolve("");
    }

    onBusyLine(handler: ((line: string) => void) | undefined): void {
        this.busyHandler = handler;
    }

    onInterrupt(handler: () => void): void {
        this.interruptHandler = handler;
    }

    close(): void {
        if (!this.closed) this.rl.close();
    }

    // ---------------------------------------------------------------- output

    write(text: string): void {
        if (!text) return;
        process.stdout.write(text);
        this.atLineStart = text.endsWith("\n");
    }

    ensureLineStart(): void {
        if (!this.atLineStart) this.write("\n");
    }

    line(text: string): void {
        this.ensureLineStart();
        this.write(`${text}\n`);
    }

    info(text: string): void {
        this.line(this.c.cyan(text));
    }

    note(text: string): void {
        this.line(this.c.dim(text));
    }

    warn(text: string): void {
        this.line(this.c.yellow(text));
    }

    error(text: string): void {
        this.line(this.c.red(text));
    }

    success(text: string): void {
        this.line(this.c.green(text));
    }

    /** Subscribes the renderer to every event of a session. Returns the unsubscribe function. */
    attach(session: CopilotSession): () => void {
        const renderer = new EventRenderer(this);
        return session.on((event) => renderer.handle(event));
    }
}

/** One-line argument summary for tool-call lines. */
export function summarizeArgs(args: unknown, max = 100): string {
    if (args === undefined || args === null) return "";
    if (typeof args === "object" && !Array.isArray(args)) {
        const record = args as Record<string, unknown>;
        for (const key of ["command", "path", "url", "query", "pattern", "expression", "selector", "text", "prompt"]) {
            const value = record[key];
            if (typeof value === "string" && value) return value.length > max ? `${value.slice(0, max)}…` : value;
        }
    }
    let text: string;
    try {
        text = JSON.stringify(args) ?? "";
    } catch {
        text = String(args);
    }
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/**
 * Renders session events. Root-agent text is streamed; sub-agent events (envelope agentId set)
 * are shown as progress lines only, as recommended by docs/features/streaming-events.md.
 */
class EventRenderer {
    private readonly streamedMessages = new Set<string>();
    private readonly streamedReasoning = new Set<string>();
    private readonly toolStarts = new Map<string, { name: string; at: number; agentId?: string }>();
    private reasoningOpen = false;
    private reasoningHintShown = false;
    private lastServerToolStatus = "";

    constructor(private readonly ui: TerminalUI) {}

    handle(event: SessionEvent): void {
        const { c } = this.ui;
        switch (event.type) {
            case "assistant.turn_start":
                if (!event.agentId) this.reasoningHintShown = false;
                break;
            case "assistant.intent":
                if (!event.agentId) this.ui.note(`» ${event.data.intent}`);
                break;
            case "assistant.reasoning_delta":
                if (event.agentId || !this.ui.showReasoning) break;
                this.streamedReasoning.add(event.data.reasoningId);
                if (!this.reasoningOpen) {
                    this.ui.ensureLineStart();
                    this.ui.write(c.dim(c.italic("thinking: ")));
                    this.reasoningOpen = true;
                }
                this.ui.write(c.dim(c.italic(event.data.deltaContent)));
                break;
            case "assistant.reasoning":
                if (event.agentId) break;
                if (!this.ui.showReasoning) {
                    if (!this.reasoningHintShown) this.ui.note("(model reasoning hidden — /reasoning on to show)");
                    this.reasoningHintShown = true;
                } else if (!this.streamedReasoning.has(event.data.reasoningId) && event.data.content.trim()) {
                    this.ui.line(c.dim(c.italic(`thinking: ${event.data.content.trim()}`)));
                }
                this.closeReasoning();
                break;
            case "assistant.message_delta":
                if (event.agentId) break;
                this.closeReasoning();
                this.streamedMessages.add(event.data.messageId);
                this.ui.write(event.data.deltaContent);
                break;
            case "assistant.message":
                if (event.agentId) break;
                this.closeReasoning();
                if (!this.streamedMessages.has(event.data.messageId) && event.data.content.trim()) {
                    this.ui.line(event.data.content.trim());
                }
                this.ui.ensureLineStart();
                break;
            case "assistant.server_tool_progress": {
                const status = `${event.data.kind}:${event.data.status}`;
                if (status !== this.lastServerToolStatus) this.ui.note(`  ⌕ hosted ${event.data.kind} ${event.data.status}`);
                this.lastServerToolStatus = status;
                break;
            }
            case "tool.execution_start": {
                this.closeReasoning();
                this.toolStarts.set(event.data.toolCallId, { name: event.data.toolName, at: Date.now(), agentId: event.agentId });
                const indent = event.agentId ? "    ↳ " : "";
                const args = summarizeArgs(event.data.arguments);
                this.ui.line(`${indent}${c.blue("⚙")} ${c.bold(event.data.toolName)}${args ? ` ${c.dim(args)}` : ""}`);
                break;
            }
            case "tool.execution_progress":
                this.ui.note(`    … ${event.data.progressMessage}`);
                break;
            case "tool.shell_output":
                if (this.ui.showShellOutput) {
                    for (const line of event.data.text.split("\n").filter(Boolean)) this.ui.note(`    │ ${line}`);
                }
                break;
            case "tool.execution_complete": {
                const start = this.toolStarts.get(event.data.toolCallId);
                this.toolStarts.delete(event.data.toolCallId);
                const name = start?.name ?? "tool";
                const took = start ? ` ${c.dim(seconds(Date.now() - start.at))}` : "";
                const indent = start?.agentId ? "    ↳ " : "";
                if (event.data.success) {
                    this.ui.line(`${indent}${c.green("✓")} ${name}${took}`);
                } else {
                    const error = event.data.error;
                    const label = error?.code === "denied" ? c.yellow("⊘ denied") : c.red("✗ failed");
                    this.ui.line(`${indent}${label} ${name}${took}${error ? c.dim(` — ${error.message.slice(0, 200)}`) : ""}`);
                }
                break;
            }
            case "subagent.started":
                this.ui.line(c.magenta(`◆ sub-agent ${event.data.agentDisplayName} started`));
                break;
            case "subagent.completed":
                this.ui.line(
                    c.magenta(
                        `◆ sub-agent ${event.data.agentDisplayName} finished` +
                            (event.data.durationMs !== undefined ? ` in ${seconds(event.data.durationMs)}` : "") +
                            (event.data.totalToolCalls !== undefined ? `, ${event.data.totalToolCalls} tool call(s)` : "")
                    )
                );
                break;
            case "subagent.failed":
                this.ui.error(`◆ sub-agent ${event.data.agentDisplayName} failed: ${event.data.error}`);
                break;
            case "skill.invoked":
                this.ui.note(`✦ skill ${event.data.name}`);
                break;
            case "session.model_change":
                this.ui.info(`model → ${event.data.newModel}${event.data.reasoningEffort ? ` (reasoning ${event.data.reasoningEffort})` : ""}`);
                break;
            case "session.compaction_start":
                this.ui.note("compacting conversation context…");
                break;
            case "session.compaction_complete":
                this.ui.note(
                    event.data.success
                        ? `context compacted${event.data.preCompactionTokens !== undefined && event.data.postCompactionTokens !== undefined ? ` (${event.data.preCompactionTokens} → ${event.data.postCompactionTokens} tokens)` : ""}`
                        : `context compaction failed: ${event.data.error ?? "unknown error"}`
                );
                break;
            case "session.mcp_servers_loaded":
                for (const server of event.data.servers) {
                    const text = `MCP ${server.name}: ${server.status}${server.error ? ` — ${server.error}` : ""}`;
                    if (server.status === "connected") this.ui.note(text);
                    else this.ui.warn(text);
                }
                break;
            case "session.mcp_server_status_changed":
                if (event.data.status === "failed" || event.data.status === "needs-auth") {
                    this.ui.warn(`MCP ${event.data.serverName}: ${event.data.status}${event.data.error ? ` — ${event.data.error}` : ""}`);
                }
                break;
            case "session.warning":
                this.ui.warn(`warning (${event.data.warningType}): ${event.data.message}`);
                break;
            case "session.info":
                this.ui.note(`info (${event.data.infoType}): ${event.data.message}`);
                break;
            case "session.error":
                this.ui.error(`error (${event.data.errorType}${event.data.statusCode ? ` ${event.data.statusCode}` : ""}): ${event.data.message}`);
                if (event.data.url) this.ui.note(`  see ${event.data.url}`);
                break;
            case "abort":
                this.closeReasoning();
                this.ui.warn(`turn aborted (${event.data.reason})`);
                break;
            default:
                break;
        }
    }

    private closeReasoning(): void {
        if (this.reasoningOpen) {
            this.ui.write("\n");
            this.reasoningOpen = false;
        }
    }
}
