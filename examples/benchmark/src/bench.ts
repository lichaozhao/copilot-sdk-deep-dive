/**
 * Concurrency benchmark for the Microsoft Copilot SDK v2 (Node.js / TypeScript).
 *
 * Launches N sessions (C at a time) against one CopilotClient and measures, per run:
 *   - client start latency (runtime launch + protocol handshake)
 *   - session create latency
 *   - time to first model output delta (assistant.message_delta / assistant.tool_call_delta)
 *   - turn latency (sendAndWait round trip)
 *   - optional custom-tool round trip (tool.execution_start -> tool.execution_complete)
 *   - errors (exceptions + session.error events)
 *   - RSS of the runtime process tree (spawned stdio: child PID found via /proc or `ps`;
 *     in-process: this process), RSS of this SDK process, Node event-loop delay
 *
 * Default provider: the offline mock in ./mock-llm.mjs (OpenAI-compatible Chat Completions
 * with configurable artificial latency). Point it at a real OpenAI-compatible endpoint with
 * --provider openai and BENCH_BASE_URL / BENCH_API_KEY / BENCH_MODEL.
 *
 * The numbers this prints describe THIS machine, runtime build, provider and settings only.
 * They are not official SDK performance figures.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { arch, cpus, platform, release, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import {
    CopilotClient,
    RuntimeConnection,
    defineTool,
    type CopilotSession,
    type NamedProviderConfig,
    type PermissionHandler,
    type ProviderModelConfig,
} from "@microsoft/copilot-sdk";

const execFileAsync = promisify(execFile);
const now = (): number => performance.now();

type Transport = "stdio" | "inprocess" | "tcp";

interface BenchConfig {
    sessions: number;
    concurrency: number;
    turns: number;
    prompt: string;
    tool: boolean;
    toolCpuMs: number;
    transport: Transport;
    tcpHost?: string;
    tcpPort?: number;
    runtimePid?: number;
    runtimePath?: string;
    provider: "mock" | "openai";
    baseUrl?: string;
    model: string;
    wireApi: "completions" | "responses";
    mock: { ttfbMs: number; chunkDelayMs: number; chunks: number; jitterMs: number; failRate: number };
    turnTimeoutMs: number;
    sampleMs: number;
    json: boolean;
    out?: string;
    keepHome: boolean;
}

interface TurnResult {
    session: number;
    turn: number;
    ok: boolean;
    turnMs?: number;
    ttfdMs?: number;
    toolRoundTripMs?: number;
    error?: string;
}

interface SessionResult {
    session: number;
    createMs?: number;
    disconnectMs?: number;
    error?: string;
    runtimeErrors: string[];
}

interface ProcInfo {
    pid: number;
    ppid: number;
    rssKiB: number;
    name: string;
}

function parseConfig(): BenchConfig {
    const { values } = parseArgs({
        options: {
            sessions: { type: "string", default: "4" },
            concurrency: { type: "string" },
            turns: { type: "string", default: "2" },
            prompt: { type: "string", default: "Reply with one short sentence about benchmarks." },
            tool: { type: "boolean", default: false },
            "tool-cpu-ms": { type: "string", default: "0" },
            transport: { type: "string", default: "stdio" },
            tcp: { type: "string" },
            "runtime-pid": { type: "string" },
            "runtime-path": { type: "string" },
            provider: { type: "string", default: "mock" },
            model: { type: "string" },
            "wire-api": { type: "string", default: "completions" },
            "mock-ttfb-ms": { type: "string", default: "300" },
            "mock-chunk-delay-ms": { type: "string", default: "20" },
            "mock-chunks": { type: "string", default: "20" },
            "mock-jitter-ms": { type: "string", default: "0" },
            "mock-fail-rate": { type: "string", default: "0" },
            "turn-timeout-ms": { type: "string", default: "120000" },
            "sample-ms": { type: "string", default: "500" },
            json: { type: "boolean", default: false },
            out: { type: "string" },
            "keep-home": { type: "boolean", default: false },
        },
        strict: true,
    });

    const int = (raw: string | undefined, fallback: number, min = 0): number => {
        const n = Number.parseInt(raw ?? "", 10);
        return Number.isFinite(n) && n >= min ? n : fallback;
    };
    const transport = values.transport as Transport;
    if (!["stdio", "inprocess", "tcp"].includes(transport)) {
        throw new Error(`--transport must be stdio, inprocess or tcp (got ${values.transport})`);
    }
    const provider = values.provider === "openai" ? "openai" : "mock";
    const wireApi = values["wire-api"] === "responses" ? "responses" : "completions";
    if (provider === "mock" && wireApi === "responses") {
        throw new Error("The mock provider implements Chat Completions only; use --wire-api completions");
    }
    let tcpHost: string | undefined;
    let tcpPort: number | undefined;
    if (transport === "tcp") {
        const match = /^([^:]+):(\d+)$/.exec(values.tcp ?? "");
        if (!match) throw new Error("--transport tcp requires --tcp <host>:<port> of a running `copilot-runtime --server`");
        tcpHost = match[1];
        tcpPort = Number(match[2]);
    }
    const sessions = int(values.sessions, 4, 1);
    return {
        sessions,
        concurrency: Math.min(sessions, int(values.concurrency, sessions, 1)),
        turns: int(values.turns, 2, 1),
        prompt: values.prompt ?? "",
        tool: values.tool ?? false,
        toolCpuMs: int(values["tool-cpu-ms"], 0),
        transport,
        tcpHost,
        tcpPort,
        runtimePid: values["runtime-pid"] ? int(values["runtime-pid"], 0, 1) : undefined,
        runtimePath: values["runtime-path"],
        provider,
        baseUrl: provider === "openai" ? requiredEnv("BENCH_BASE_URL") : undefined,
        model: values.model ?? process.env.BENCH_MODEL ?? "mock-model",
        wireApi,
        mock: {
            ttfbMs: int(values["mock-ttfb-ms"], 300),
            chunkDelayMs: int(values["mock-chunk-delay-ms"], 20),
            chunks: int(values["mock-chunks"], 20, 1),
            jitterMs: int(values["mock-jitter-ms"], 0),
            failRate: Math.min(1, Math.max(0, Number(values["mock-fail-rate"]) || 0)),
        },
        turnTimeoutMs: int(values["turn-timeout-ms"], 120_000, 1),
        sampleMs: int(values["sample-ms"], 500, 50),
        json: values.json ?? false,
        out: values.out,
        keepHome: values["keep-home"] ?? false,
    };
}

function requiredEnv(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`${name} must be set for --provider openai`);
    return value;
}

// ---------------------------------------------------------------------------
// Offline mock provider (child process)
// ---------------------------------------------------------------------------

async function startMock(cfg: BenchConfig): Promise<{ child: ChildProcess; url: string }> {
    const script = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "mock-llm.mjs");
    const mockPath = existsSync(script) ? script : join(dirname(fileURLToPath(import.meta.url)), "mock-llm.mjs");
    const child = spawn(
        process.execPath,
        [
            mockPath,
            "--port", "0",
            "--model", cfg.model,
            "--ttfb-ms", String(cfg.mock.ttfbMs),
            "--chunk-delay-ms", String(cfg.mock.chunkDelayMs),
            "--chunks", String(cfg.mock.chunks),
            "--jitter-ms", String(cfg.mock.jitterMs),
            "--fail-rate", String(cfg.mock.failRate),
        ],
        { stdio: ["ignore", "pipe", "inherit"] }
    );
    const url = await new Promise<string>((resolveUrl, reject) => {
        const timer = setTimeout(() => reject(new Error("mock LLM did not start within 10s")), 10_000);
        child.once("exit", (code) => reject(new Error(`mock LLM exited early with code ${code}`)));
        child.stdout?.on("data", (chunk: Buffer) => {
            const match = /MOCK_LLM_LISTENING (\S+)/.exec(chunk.toString());
            if (match) {
                clearTimeout(timer);
                resolveUrl(match[1]);
            }
        });
    });
    return { child, url };
}

async function stopChild(child: ChildProcess | undefined): Promise<void> {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    child.kill("SIGTERM");
    await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 3_000))]);
}

// ---------------------------------------------------------------------------
// Process memory sampling (Linux: /proc, macOS/BSD: ps, Windows: SDK process only)
// ---------------------------------------------------------------------------

async function listProcesses(): Promise<ProcInfo[]> {
    if (process.platform === "linux" && existsSync("/proc/self/status")) {
        const result: ProcInfo[] = [];
        for (const entry of await readdir("/proc")) {
            if (!/^\d+$/.test(entry)) continue;
            const info = await readProcStatus(Number(entry));
            if (info) result.push(info);
        }
        return result;
    }
    if (process.platform === "win32") return [];
    try {
        const { stdout } = await execFileAsync("ps", ["-A", "-o", "pid=,ppid=,rss=,comm="]);
        return stdout
            .split("\n")
            .map((line) => line.trim().split(/\s+/))
            .filter((cols) => cols.length >= 4)
            .map(([pid, ppid, rss, ...name]) => ({
                pid: Number(pid),
                ppid: Number(ppid),
                rssKiB: Number(rss),
                name: name.join(" "),
            }));
    } catch {
        return [];
    }
}

async function readProcStatus(pid: number): Promise<(ProcInfo & { hwmKiB?: number }) | undefined> {
    try {
        const text = await readFile(`/proc/${pid}/status`, "utf8");
        const field = (key: string) => new RegExp(`^${key}:\\s+(.+)$`, "m").exec(text)?.[1]?.trim();
        return {
            pid,
            ppid: Number(field("PPid") ?? 0),
            rssKiB: Number.parseInt(field("VmRSS") ?? "0", 10) || 0,
            hwmKiB: Number.parseInt(field("VmHWM") ?? "0", 10) || undefined,
            name: field("Name") ?? "",
        };
    } catch {
        return undefined;
    }
}

function subtree(procs: ProcInfo[], rootPid: number, excluded: Set<number>): ProcInfo[] {
    const children = new Map<number, ProcInfo[]>();
    for (const p of procs) {
        const list = children.get(p.ppid) ?? [];
        list.push(p);
        children.set(p.ppid, list);
    }
    const out: ProcInfo[] = [];
    const stack = [...(children.get(rootPid) ?? [])];
    while (stack.length > 0) {
        const p = stack.pop()!;
        if (excluded.has(p.pid)) continue;
        out.push(p);
        stack.push(...(children.get(p.pid) ?? []));
    }
    return out;
}

class MemorySampler {
    private timer?: ReturnType<typeof setInterval>;
    private busy = false;
    readonly runtimeKiB: number[] = [];
    readonly sdkKiB: number[] = [];
    runtimePids = new Set<number>();

    constructor(
        private readonly transport: Transport,
        private readonly excluded: Set<number>,
        private readonly explicitRuntimePid: number | undefined
    ) {}

    async sampleOnce(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            this.sdkKiB.push(Math.round(process.memoryUsage().rss / 1024));
            const procs = await listProcesses();
            if (this.transport === "stdio") {
                // The SDK spawned the runtime as our child; include its descendants
                // (shell tools, stdio MCP servers) but not the mock provider.
                const tree = subtree(procs, process.pid, this.excluded);
                tree.forEach((p) => this.runtimePids.add(p.pid));
                if (tree.length > 0) this.runtimeKiB.push(tree.reduce((sum, p) => sum + p.rssKiB, 0));
            } else if (this.transport === "inprocess") {
                // The native runtime lives inside this process.
                const tree = subtree(procs, process.pid, this.excluded);
                const own = Math.round(process.memoryUsage().rss / 1024);
                this.runtimeKiB.push(own + tree.reduce((sum, p) => sum + p.rssKiB, 0));
            } else if (this.explicitRuntimePid) {
                const root = procs.find((p) => p.pid === this.explicitRuntimePid);
                if (root) {
                    const tree = [root, ...subtree(procs, root.pid, this.excluded)];
                    this.runtimeKiB.push(tree.reduce((sum, p) => sum + p.rssKiB, 0));
                }
            }
        } finally {
            this.busy = false;
        }
    }

    start(intervalMs: number): void {
        this.timer = setInterval(() => void this.sampleOnce(), intervalMs);
        this.timer.unref();
    }

    stop(): void {
        if (this.timer) clearInterval(this.timer);
    }
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

interface Summary {
    n: number;
    mean: number;
    min: number;
    p50: number;
    p90: number;
    p99: number;
    max: number;
}

function summarize(values: readonly number[]): Summary | undefined {
    if (values.length === 0) return undefined;
    const sorted = [...values].sort((a, b) => a - b);
    const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
    return {
        n: sorted.length,
        mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
        min: sorted[0],
        p50: pct(50),
        p90: pct(90),
        p99: pct(99),
        max: sorted[sorted.length - 1],
    };
}

// ---------------------------------------------------------------------------
// Benchmark
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
    const cfg = parseConfig();
    const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
    const home = resolve(".bench-home", runId);
    await mkdir(join(home, "work"), { recursive: true });

    const loopDelay = monitorEventLoopDelay({ resolution: 10 });
    loopDelay.enable();

    let mock: { child: ChildProcess; url: string } | undefined;
    let client: CopilotClient | undefined;
    const sessionResults: SessionResult[] = [];
    const turnResults: TurnResult[] = [];
    const excluded = new Set<number>();
    let sampler: MemorySampler | undefined;
    let startMs: number | undefined;
    let stopMs: number | undefined;
    let stopErrors: string[] = [];
    let runtimeVersion: string | undefined;
    let runtimeHwmKiB: number | undefined;
    let mockStats: unknown;
    let wallMs = 0;

    try {
        if (cfg.provider === "mock") {
            mock = await startMock(cfg);
            if (mock.child.pid) excluded.add(mock.child.pid);
        }
        const baseUrl = cfg.provider === "mock" ? `${mock!.url}/v1` : cfg.baseUrl!;
        const providerName = "bench";
        const modelId = cfg.model.replace(/[^A-Za-z0-9._-]/g, "_");
        const providers: NamedProviderConfig[] = [
            {
                name: providerName,
                type: "openai",
                baseUrl,
                wireApi: cfg.wireApi,
                // The mock accepts any key; real providers read the key from the environment.
                apiKey: cfg.provider === "mock" ? "mock-key-not-a-secret" : process.env.BENCH_API_KEY,
            },
        ];
        const models: ProviderModelConfig[] = [{ provider: providerName, id: modelId, wireModel: cfg.model }];

        const runtime: RuntimeConnection =
            cfg.transport === "stdio"
                ? RuntimeConnection.forSpawnedStdio({ baseDirectory: home, path: cfg.runtimePath })
                : cfg.transport === "inprocess"
                  ? RuntimeConnection.forInProcess({ baseDirectory: home })
                  : RuntimeConnection.forTcp(cfg.tcpHost!, cfg.tcpPort!, {
                        connectionToken: process.env.COPILOT_CONNECTION_TOKEN,
                    });

        client = new CopilotClient({
            mode: "empty",
            runtime,
            // Startup options are rejected for an attached (tcp) runtime.
            ...(cfg.transport === "tcp" ? {} : { github: { useLoggedInUser: false } }),
        });

        const startStartedAt = now();
        await client.start();
        startMs = now() - startStartedAt;
        runtimeVersion = (await client.getStatus()).version;

        sampler = new MemorySampler(cfg.transport, excluded, cfg.runtimePid);
        await sampler.sampleOnce();
        sampler.start(cfg.sampleMs);

        const busyWait = (ms: number) => {
            const end = now() + ms;
            while (now() < end) {
                // Deliberately CPU-bound: demonstrates how a synchronous handler blocks the event loop.
            }
        };
        const echoTool = defineTool("bench_echo", {
            description: "Echo the given text back. Used by the benchmark to measure tool round trips.",
            parameters: {
                type: "object",
                properties: { text: { type: "string", description: "Text to echo" } },
                required: ["text"],
            },
            handler: async (args: unknown) => {
                if (cfg.toolCpuMs > 0) busyWait(cfg.toolCpuMs);
                const text = (args as { text?: unknown })?.text;
                return `echo: ${typeof text === "string" ? text : JSON.stringify(text)}`;
            },
        });
        const onRequest: PermissionHandler = (request) =>
            request.kind === "custom-tool" && request.toolName === "bench_echo"
                ? { kind: "approve-once" }
                : { kind: "reject", feedback: "benchmark: only bench_echo is allowed" };

        const runSession = async (index: number): Promise<void> => {
            const result: SessionResult = { session: index, runtimeErrors: [] };
            sessionResults.push(result);
            let session: CopilotSession | undefined;
            try {
                const createStartedAt = now();
                const created = await client!.createSession({
                    sessionId: `bench-${runId}-${index}`,
                    model: `${providerName}/${modelId}`,
                    github: { capi: { enabled: false } },
                    inference: { providers, models },
                    tools: {
                        availableTools: cfg.tool ? ["custom:bench_echo"] : [],
                        definitions: cfg.tool ? [echoTool] : [],
                    },
                    permissions: { onRequest },
                    events: { streaming: true },
                    workingDirectory: join(home, "work"),
                });
                session = created;
                result.createMs = now() - createStartedAt;
                created.on("session.error", (event) => {
                    result.runtimeErrors.push(`${event.data.errorType}: ${event.data.message}`);
                });

                for (let turn = 0; turn < cfg.turns; turn++) {
                    const prompt = cfg.tool && turn === 0 ? `${cfg.prompt} [[tool:bench_echo]]` : cfg.prompt;
                    let firstDeltaAt: number | undefined;
                    let toolStartAt: number | undefined;
                    let toolRoundTripMs: number | undefined;
                    const unsubscribers = [
                        created.on("assistant.message_delta", () => {
                            firstDeltaAt ??= now();
                        }),
                        created.on("assistant.tool_call_delta", () => {
                            firstDeltaAt ??= now();
                        }),
                        created.on("tool.execution_start", (event) => {
                            if (event.data.toolName === "bench_echo") toolStartAt ??= now();
                        }),
                        created.on("tool.execution_complete", () => {
                            if (toolStartAt !== undefined && toolRoundTripMs === undefined) {
                                toolRoundTripMs = now() - toolStartAt;
                            }
                        }),
                    ];
                    const sentAt = now();
                    try {
                        await created.sendAndWait({ prompt }, cfg.turnTimeoutMs);
                        turnResults.push({
                            session: index,
                            turn,
                            ok: true,
                            turnMs: now() - sentAt,
                            ttfdMs: firstDeltaAt === undefined ? undefined : firstDeltaAt - sentAt,
                            toolRoundTripMs,
                        });
                    } catch (error) {
                        turnResults.push({ session: index, turn, ok: false, error: errorText(error) });
                    } finally {
                        unsubscribers.forEach((off) => off());
                    }
                }
            } catch (error) {
                result.error = errorText(error);
            } finally {
                if (session) {
                    const disconnectStartedAt = now();
                    try {
                        await session.disconnect();
                        result.disconnectMs = now() - disconnectStartedAt;
                    } catch (error) {
                        result.error ??= `disconnect: ${errorText(error)}`;
                    }
                }
            }
        };

        const wallStart = now();
        let next = 0;
        await Promise.all(
            Array.from({ length: cfg.concurrency }, async () => {
                while (next < cfg.sessions) {
                    await runSession(next++);
                }
            })
        );
        wallMs = now() - wallStart;

        await sampler.sampleOnce();
        sampler.stop();
        if (process.platform === "linux" && cfg.transport === "stdio") {
            for (const pid of sampler.runtimePids) {
                const info = await readProcStatus(pid);
                if (info?.hwmKiB && /copilot/i.test(info.name)) {
                    runtimeHwmKiB = Math.max(runtimeHwmKiB ?? 0, info.hwmKiB);
                }
            }
        }
        if (mock) {
            mockStats = await fetch(`${mock.url}/stats`).then((r) => r.json()).catch(() => undefined);
        }

        if (!cfg.keepHome) {
            for (const r of sessionResults) {
                await client.deleteSession(`bench-${runId}-${r.session}`).catch(() => undefined);
            }
        }
    } finally {
        sampler?.stop();
        if (client) {
            const t = now();
            stopErrors = (await client.stop()).map((e) => e.message);
            stopMs = now() - t;
        }
        await stopChild(mock?.child);
        loopDelay.disable();
        if (!cfg.keepHome) await rm(home, { recursive: true, force: true }).catch(() => undefined);
    }

    const okTurns = turnResults.filter((r) => r.ok);
    const report = {
        disclaimer:
            "Environment-specific measurement of this machine, runtime build, provider and settings; not an official SDK figure.",
        environment: {
            node: process.version,
            platform: `${platform()} ${release()} ${arch()}`,
            cpus: cpus().length,
            totalMemMiB: Math.round(totalmem() / 1024 / 1024),
            runtimeVersion,
        },
        config: { ...cfg, prompt: cfg.prompt.slice(0, 80) },
        timingsMs: {
            clientStart: startMs,
            sessionCreate: summarize(sessionResults.flatMap((r) => (r.createMs === undefined ? [] : [r.createMs]))),
            timeToFirstDelta: summarize(okTurns.flatMap((r) => (r.ttfdMs === undefined ? [] : [r.ttfdMs]))),
            turn: summarize(okTurns.flatMap((r) => (r.turnMs === undefined ? [] : [r.turnMs]))),
            toolRoundTrip: summarize(okTurns.flatMap((r) => (r.toolRoundTripMs === undefined ? [] : [r.toolRoundTripMs]))),
            sessionDisconnect: summarize(sessionResults.flatMap((r) => (r.disconnectMs === undefined ? [] : [r.disconnectMs]))),
            clientStop: stopMs,
            wall: wallMs,
        },
        throughput: {
            turnsOk: okTurns.length,
            turnsFailed: turnResults.length - okTurns.length,
            turnsPerSecond: wallMs > 0 ? okTurns.length / (wallMs / 1000) : undefined,
        },
        errors: {
            sessionErrors: sessionResults.filter((r) => r.error).map((r) => `#${r.session}: ${r.error}`),
            turnErrors: turnResults.filter((r) => !r.ok).map((r) => `#${r.session}/${r.turn}: ${r.error}`),
            runtimeErrorEvents: sessionResults.flatMap((r) => r.runtimeErrors.map((e) => `#${r.session}: ${e}`)),
            stopErrors,
        },
        memoryMiB: {
            runtimeTreeBaseline: kibToMiB(sampler?.runtimeKiB[0]),
            runtimeTreePeak: kibToMiB(sampler && sampler.runtimeKiB.length ? Math.max(...sampler.runtimeKiB) : undefined),
            runtimeProcessHighWaterMark: kibToMiB(runtimeHwmKiB),
            sdkProcessPeak: kibToMiB(sampler && sampler.sdkKiB.length ? Math.max(...sampler.sdkKiB) : undefined),
            samples: sampler?.runtimeKiB.length ?? 0,
        },
        eventLoopDelayMs: {
            p50: loopDelay.percentile(50) / 1e6,
            p99: loopDelay.percentile(99) / 1e6,
            max: loopDelay.max / 1e6,
        },
        mockStats,
    };

    if (cfg.out) await writeFile(resolve(cfg.out), JSON.stringify(report, null, 2));
    if (cfg.json) {
        console.log(JSON.stringify(report, null, 2));
    } else {
        printReport(report);
    }
    if (report.errors.sessionErrors.length + report.errors.turnErrors.length > 0) process.exitCode = 1;
}

function kibToMiB(kib: number | undefined): number | undefined {
    return kib === undefined ? undefined : Math.round((kib / 1024) * 10) / 10;
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message.split("\n")[0] : String(error);
}

function printReport(report: {
    disclaimer: string;
    environment: Record<string, unknown>;
    timingsMs: Record<string, Summary | number | undefined>;
    throughput: Record<string, number | undefined>;
    errors: Record<string, string[]>;
    memoryMiB: Record<string, number | undefined>;
    eventLoopDelayMs: Record<string, number>;
}): void {
    const fmt = (v: number | undefined) => (v === undefined || Number.isNaN(v) ? "-" : v.toFixed(1));
    console.log(`\n${report.disclaimer}\n`);
    console.log("environment:", JSON.stringify(report.environment));
    const rows: string[][] = [["metric (ms)", "n", "mean", "p50", "p90", "p99", "max"]];
    for (const [name, value] of Object.entries(report.timingsMs)) {
        if (value === undefined) rows.push([name, "0", "-", "-", "-", "-", "-"]);
        else if (typeof value === "number") rows.push([name, "1", fmt(value), "-", "-", "-", "-"]);
        else rows.push([name, String(value.n), fmt(value.mean), fmt(value.p50), fmt(value.p90), fmt(value.p99), fmt(value.max)]);
    }
    const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
    for (const row of rows) console.log(row.map((cell, i) => cell.padEnd(widths[i])).join("  "));
    console.log("\nthroughput:", JSON.stringify(report.throughput));
    console.log("memory (MiB):", JSON.stringify(report.memoryMiB));
    console.log("event-loop delay (ms):", JSON.stringify(report.eventLoopDelayMs));
    for (const [kind, list] of Object.entries(report.errors)) {
        if (list.length > 0) console.log(`${kind} (${list.length}):`, list.slice(0, 5).join(" | "));
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
