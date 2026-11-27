/**
 * Session lifecycle: create / resume / switch / list, plus a small local state file.
 *
 * - Session ids are generated here (randomUUID) so the JSONL recorder exists before the
 *   session.create RPC; `events.onEvent` is registered by the SDK before that RPC.
 * - The runtime persists a session once it has handled its first message, so the state file only
 *   offers sessions marked `used` for automatic resume.
 * - Everything that is not persisted by the runtime (tools + handlers, permission handler, hooks,
 *   BYOK provider keys, MCP servers, streaming flag) is re-supplied on every resume via the same
 *   options builder.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
    CopilotClient,
    CopilotSession,
    CreateSessionOptions,
    SessionMetadata,
    SessionOptionsBase,
} from "@microsoft/copilot-sdk";
import type { AgentConfig } from "./config.js";
import { SessionRecorder } from "./logger.js";

export interface StateEntry {
    sessionId: string;
    createdAt: string;
    lastUsedAt: string;
    model?: string;
    workingDirectory: string;
    /** True after the first completed turn (the runtime has persisted the session). */
    used: boolean;
}

export interface AgentState {
    version: 1;
    lastSessionId?: string;
    sessions: StateEntry[];
}

const MAX_HISTORY = 50;

export class StateStore {
    constructor(private readonly file: string) {}

    async load(): Promise<AgentState> {
        try {
            const parsed: unknown = JSON.parse(await readFile(this.file, "utf8"));
            if (typeof parsed === "object" && parsed !== null && (parsed as { version?: unknown }).version === 1) {
                const state = parsed as AgentState;
                return { version: 1, lastSessionId: state.lastSessionId, sessions: Array.isArray(state.sessions) ? state.sessions : [] };
            }
        } catch {
            // Missing or corrupt state file: start fresh.
        }
        return { version: 1, sessions: [] };
    }

    /** Atomic write: temp file in the same directory, then rename. */
    async save(state: AgentState): Promise<void> {
        await mkdir(dirname(this.file), { recursive: true });
        const temp = `${this.file}.${process.pid}.tmp`;
        await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
        await rename(temp, this.file);
    }
}

export interface SessionWiring {
    /** Options shared by create and resume (tools, handlers, hooks, MCP, provider, streaming...). */
    buildOptions(recorder: SessionRecorder): SessionOptionsBase;
    /** Called after create/resume; returns a detach function (UI subscription etc.). */
    attach(session: CopilotSession, recorder: SessionRecorder): () => void;
    /** Called before a session is disconnected (e.g. close its browser context). */
    beforeDetach(sessionId: string): Promise<void>;
}

export interface ListedSession extends SessionMetadata {
    known: boolean;
    current: boolean;
}

export class SessionManager {
    private session: CopilotSession | undefined;
    private recorder: SessionRecorder | undefined;
    private detachUi: (() => void) | undefined;
    private state: AgentState = { version: 1, sessions: [] };
    private lastListing: ListedSession[] = [];
    private currentModelId: string | undefined;

    constructor(
        private readonly client: CopilotClient,
        private readonly config: AgentConfig,
        private readonly store: StateStore,
        private readonly wiring: SessionWiring,
        private readonly clientName: string
    ) {}

    get current(): CopilotSession | undefined {
        return this.session;
    }

    get currentRecorder(): SessionRecorder | undefined {
        return this.recorder;
    }

    get currentModel(): string | undefined {
        return this.currentModelId ?? this.config.model;
    }

    private newRecorder(sessionId: string): SessionRecorder {
        return new SessionRecorder(sessionId, {
            dir: this.config.logging.dir,
            includeDeltas: this.config.logging.includeDeltas,
            maxStringChars: this.config.logging.maxStringChars,
        });
    }

    private adopt(session: CopilotSession, recorder: SessionRecorder): void {
        this.session = session;
        this.recorder = recorder;
        this.currentModelId = undefined;
        const detachRenderer = this.wiring.attach(session, recorder);
        const detachModel = session.on("session.model_change", (event) => {
            this.currentModelId = event.data.newModel;
        });
        this.detachUi = () => {
            detachRenderer();
            detachModel();
        };
    }

    /** Opens the initial session: --resume id > --new > last used session from the state file > new. */
    async open(options: { resumeId?: string; forceNew?: boolean }): Promise<{ session: CopilotSession; resumed: boolean; note?: string }> {
        this.state = await this.store.load();
        const candidate = options.resumeId ?? (options.forceNew ? undefined : this.lastUsedSessionId());
        if (candidate) {
            try {
                return { session: await this.resume(candidate), resumed: true };
            } catch (error) {
                if (options.resumeId) throw error;
                const session = await this.createNew();
                return { session, resumed: false, note: `could not resume ${candidate} (${(error as Error).message}); started a new session` };
            }
        }
        return { session: await this.createNew(), resumed: false };
    }

    private lastUsedSessionId(): string | undefined {
        const last = this.state.sessions.find((entry) => entry.sessionId === this.state.lastSessionId);
        return last?.used ? last.sessionId : undefined;
    }

    async createNew(): Promise<CopilotSession> {
        await this.closeCurrent();
        const sessionId = randomUUID();
        const recorder = this.newRecorder(sessionId);
        const options: CreateSessionOptions = {
            ...this.wiring.buildOptions(recorder),
            sessionId,
            ...(this.config.trustWorkingDirectory ? { filesystem: { trustWorkingDirectory: this.config.trustWorkingDirectory } } : {}),
        };
        try {
            const session = await this.client.createSession(options);
            this.adopt(session, recorder);
            await this.remember(sessionId, { created: true });
            recorder.app("session.created", { sessionId, model: this.config.model });
            return session;
        } catch (error) {
            await recorder.close();
            throw error;
        }
    }

    async resume(sessionId: string): Promise<CopilotSession> {
        await this.closeCurrent();
        const recorder = this.newRecorder(sessionId);
        try {
            const session = await this.client.resumeSession(sessionId, this.wiring.buildOptions(recorder));
            this.adopt(session, recorder);
            await this.remember(sessionId, { created: false });
            recorder.app("session.resumed", { sessionId });
            return session;
        } catch (error) {
            await recorder.close();
            throw error;
        }
    }

    /** Re-attaches after the runtime connection was lost (client.start() replaces a closed connection). */
    async reconnect(): Promise<CopilotSession | undefined> {
        const id = this.session?.sessionId;
        if (!id) return undefined;
        this.detachUi?.();
        this.detachUi = undefined;
        this.session = undefined;
        await this.recorder?.close();
        this.recorder = undefined;
        await this.client.start();
        return this.resume(id);
    }

    /** Marks the current session as persisted after a completed turn. */
    async markUsed(): Promise<void> {
        const id = this.session?.sessionId;
        const entry = this.state.sessions.find((e) => e.sessionId === id);
        if (!entry || entry.used) return;
        entry.used = true;
        entry.lastUsedAt = new Date().toISOString();
        await this.store.save(this.state).catch(() => undefined);
    }

    private async remember(sessionId: string, opts: { created: boolean }): Promise<void> {
        const now = new Date().toISOString();
        const existing = this.state.sessions.find((entry) => entry.sessionId === sessionId);
        if (existing) {
            existing.lastUsedAt = now;
            if (!opts.created) existing.used = true;
        } else {
            this.state.sessions.unshift({
                sessionId,
                createdAt: now,
                lastUsedAt: now,
                model: this.config.model,
                workingDirectory: this.config.workingDirectory ?? process.cwd(),
                used: !opts.created,
            });
        }
        this.state.sessions = this.state.sessions.slice(0, MAX_HISTORY);
        this.state.lastSessionId = sessionId;
        await this.store.save(this.state).catch(() => undefined);
    }

    /** Disconnects (detaches) the current session; its data stays on disk for resumeSession. */
    async closeCurrent(timeoutMs = 5_000): Promise<void> {
        const session = this.session;
        const recorder = this.recorder;
        this.session = undefined;
        this.recorder = undefined;
        this.detachUi?.();
        this.detachUi = undefined;
        if (!session) return;
        await this.wiring.beforeDetach(session.sessionId).catch(() => undefined);
        let timer: NodeJS.Timeout | undefined;
        try {
            await Promise.race([
                session.disconnect(),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error(`disconnect timed out after ${timeoutMs} ms`)), timeoutMs);
                }),
            ]);
            recorder?.app("session.disconnected", { sessionId: session.sessionId });
        } catch (error) {
            recorder?.app("session.disconnect_failed", { sessionId: session.sessionId, error: (error as Error).message });
        } finally {
            if (timer) clearTimeout(timer);
            await recorder?.close();
        }
    }

    /**
     * Lists sessions known to the runtime (in coding-agent mode with the default base directory this
     * includes Copilot CLI sessions). By default only sessions created by this app are shown.
     */
    async list(all = false): Promise<ListedSession[]> {
        const known = new Set(this.state.sessions.map((entry) => entry.sessionId));
        const sessions = await this.client.listSessions();
        this.lastListing = sessions
            .map((meta) => ({ ...meta, known: known.has(meta.sessionId), current: meta.sessionId === this.session?.sessionId }))
            .filter((meta) => all || meta.known || meta.clientName === this.clientName || meta.current)
            .sort((a, b) => b.modifiedTime.getTime() - a.modifiedTime.getTime());
        return this.lastListing;
    }

    /** Resolves "#3" (index from the last /sessions listing), a full id or a unique id prefix. */
    resolveId(ref: string): string | undefined {
        const index = /^#(\d+)$/.exec(ref);
        if (index?.[1]) return this.lastListing[Number(index[1]) - 1]?.sessionId;
        const candidates = new Set([...this.lastListing.map((s) => s.sessionId), ...this.state.sessions.map((s) => s.sessionId)]);
        if (candidates.has(ref)) return ref;
        const matches = [...candidates].filter((id) => id.startsWith(ref));
        return matches.length === 1 ? matches[0] : ref.length >= 8 ? ref : undefined;
    }
}
