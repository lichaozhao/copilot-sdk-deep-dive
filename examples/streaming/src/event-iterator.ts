/**
 * event-iterator.ts — 把 `session.on(...)` 的「推」模型适配成 `for await` 的「拉」模型。
 *
 * 背景（见 05-session-context.md §3.3）：
 * - SDK 没有任何背压：runtime 通过 `session.event` 通知推送事件，`CopilotSession._dispatchEvent`
 *   同步调用所有监听器，不会等待异步处理结束，也不会通知 runtime 放慢速度。
 * - 因此一个「拉」式迭代器必须自带有界缓冲区，并在缓冲区满时明确选择丢弃策略。
 * - `assistant.message_delta` 等 ephemeral 增量事件可以安全丢弃（最终的 `assistant.message`
 *   携带完整内容），所以默认优先丢弃最旧的 ephemeral 事件。
 *
 * 注意：迭代器在构造时立即调用 `session.on(...)` 订阅，因此必须在 `session.send(...)` 之前创建，
 * 否则会错过本轮最早的事件。会话创建期间的事件请用 `events.onEvent` 捕获。
 */
import type { CopilotSession, MessageOptions, SessionEvent } from "@microsoft/copilot-sdk";

/** 缓冲区满时的处理策略。 */
export type OverflowPolicy = "drop-oldest" | "drop-newest" | "error";

export interface SessionEventStreamOptions {
    /** 入队前过滤；被过滤掉的事件不占用缓冲区。 */
    filter?: (event: SessionEvent) => boolean;
    /** 缓冲区上限（事件条数），默认 1024。 */
    highWaterMark?: number;
    /** 缓冲区满时的策略，默认 "drop-oldest"。 */
    overflow?: OverflowPolicy;
    /** "drop-oldest" 时优先丢弃最旧的 ephemeral 事件（例如 delta），默认 true。 */
    preferDroppingEphemeral?: boolean;
    /** 该谓词命中的事件被 yield 之后，迭代结束（例如单轮对话的 session.idle）。 */
    until?: (event: SessionEvent) => boolean;
    /** 外部取消：触发后迭代正常结束（done），并退订。 */
    signal?: AbortSignal;
    /** 每丢弃一个事件回调一次，便于打点告警。 */
    onDrop?: (event: SessionEvent, reason: "overflow-oldest" | "overflow-newest") => void;
}

/** overflow: "error" 时，消费者读完已缓冲事件后会收到此错误。 */
export class EventStreamOverflowError extends Error {
    constructor(readonly highWaterMark: number) {
        super(`Session event buffer exceeded ${highWaterMark} events; the consumer is too slow`);
        this.name = "EventStreamOverflowError";
    }
}

export interface SessionEventStreamStats {
    buffered: number;
    delivered: number;
    dropped: number;
    highWaterMark: number;
}

type Waiter = {
    resolve: (result: IteratorResult<SessionEvent>) => void;
    reject: (error: unknown) => void;
};

export class SessionEventStream implements AsyncIterableIterator<SessionEvent> {
    private readonly buffer: SessionEvent[] = [];
    private readonly waiters: Waiter[] = [];
    private readonly highWaterMark: number;
    private readonly overflow: OverflowPolicy;
    private readonly preferDroppingEphemeral: boolean;
    private unsubscribe: (() => void) | undefined;
    private accepting = true;
    private closed = false;
    private failure: Error | undefined;
    private delivered = 0;
    private dropped = 0;
    private readonly onAbort = () => this.close();

    constructor(
        session: CopilotSession,
        private readonly options: SessionEventStreamOptions = {}
    ) {
        this.highWaterMark = Math.max(1, options.highWaterMark ?? 1024);
        this.overflow = options.overflow ?? "drop-oldest";
        this.preferDroppingEphemeral = options.preferDroppingEphemeral ?? true;
        // 监听器必须同步且永不抛出：SDK 只会吞掉同步异常（session.ts _dispatchEvent）。
        this.unsubscribe = session.on((event) => this.push(event));
        if (options.signal?.aborted) {
            this.close();
        } else {
            options.signal?.addEventListener("abort", this.onAbort, { once: true });
        }
    }

    get stats(): SessionEventStreamStats {
        return {
            buffered: this.buffer.length,
            delivered: this.delivered,
            dropped: this.dropped,
            highWaterMark: this.highWaterMark,
        };
    }

    [Symbol.asyncIterator](): AsyncIterableIterator<SessionEvent> {
        return this;
    }

    next(): Promise<IteratorResult<SessionEvent>> {
        const event = this.buffer.shift();
        if (event !== undefined) {
            this.delivered++;
            return Promise.resolve({ value: event, done: false });
        }
        if (this.failure) {
            const failure = this.failure;
            this.failure = undefined;
            this.close();
            return Promise.reject(failure);
        }
        if (this.closed || !this.accepting) {
            this.close();
            return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
    }

    /** `break` / `return` 出 for-await 时由运行时调用：退订并清空缓冲。 */
    return(): Promise<IteratorResult<SessionEvent>> {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
    }

    /** 立即结束：退订、丢弃未读事件、唤醒所有等待者（done）。可重复调用。 */
    close(): void {
        this.stopAccepting();
        if (this.closed) return;
        this.closed = true;
        this.buffer.length = 0;
        for (const waiter of this.waiters.splice(0)) {
            waiter.resolve({ value: undefined, done: true });
        }
    }

    private stopAccepting(): void {
        this.accepting = false;
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.options.signal?.removeEventListener("abort", this.onAbort);
    }

    private push(event: SessionEvent): void {
        if (!this.accepting) return;
        try {
            if (this.options.filter && !this.options.filter(event)) return;
            const isTerminal = this.options.until?.(event) === true;

            const waiter = this.waiters.shift();
            if (waiter) {
                this.delivered++;
                waiter.resolve({ value: event, done: false });
            } else {
                if (this.buffer.length >= this.highWaterMark && !this.makeRoom(event, isTerminal)) {
                    return;
                }
                this.buffer.push(event);
            }

            if (isTerminal) {
                // 已缓冲的事件仍可读完；之后 next() 返回 done。
                this.stopAccepting();
                for (const pending of this.waiters.splice(0)) {
                    pending.resolve({ value: undefined, done: true });
                }
            }
        } catch (error) {
            // filter/until 抛错时把错误交给消费者，而不是让它在 SDK 中被静默吞掉。
            this.fail(error instanceof Error ? error : new Error(String(error)));
        }
    }

    /**
     * 缓冲区已满时腾出空间。返回 true 表示应继续追加传入事件，false 表示传入事件被丢弃。
     * 终止事件（命中 until）永远不会被丢弃，否则消费者会永远等不到结束信号。
     */
    private makeRoom(incoming: SessionEvent, incomingIsTerminal: boolean): boolean {
        if (this.overflow === "error") {
            this.fail(new EventStreamOverflowError(this.highWaterMark));
            return false;
        }
        if (this.overflow === "drop-newest" && !incomingIsTerminal) {
            this.recordDrop(incoming, "overflow-newest");
            return false;
        }
        let index = 0;
        if (this.preferDroppingEphemeral) {
            const ephemeralIndex = this.buffer.findIndex((e) => e.ephemeral === true);
            if (ephemeralIndex >= 0) index = ephemeralIndex;
        }
        const [evicted] = this.buffer.splice(index, 1);
        if (evicted) this.recordDrop(evicted, "overflow-oldest");
        return true;
    }

    private recordDrop(event: SessionEvent, reason: "overflow-oldest" | "overflow-newest"): void {
        this.dropped++;
        try {
            this.options.onDrop?.(event, reason);
        } catch {
            // 打点回调失败不能影响事件流。
        }
    }

    private fail(error: Error): void {
        this.stopAccepting();
        const waiter = this.waiters.shift();
        if (waiter) {
            waiter.reject(error);
            this.close();
        } else {
            this.failure = error;
        }
    }
}

/** 一轮请求的结束方式。 */
export type TurnOutcome =
    | { kind: "idle"; messageId: string }
    | { kind: "aborted"; messageId: string }
    | { kind: "error"; messageId: string; message: string; errorType?: string }
    | { kind: "autopilot-stopped"; messageId: string; reason: string }
    | { kind: "closed"; messageId: string };

/**
 * 发送一条消息并以 AsyncGenerator 的形式产出「本轮」的所有事件，直到本轮结束。
 *
 * 结束判定复刻了 `sendAndWait` 的关联逻辑（session.ts sendAndWait 内的 observe）：
 * 以 `send()` 返回的 messageId 匹配 `user.message.data.messageId` /
 * `assistant.message.data.originatingMessageId`，之后第一个非 autopilot 的根 `session.idle`
 * 视为完成；`session.error` / `session.autopilot_stopped` 也会结束本轮。
 * 子代理事件（带 agentId）会被产出，但不参与结束判定。
 */
export async function* streamTurn(
    session: CopilotSession,
    message: MessageOptions | string,
    options: Omit<SessionEventStreamOptions, "until"> = {}
): AsyncGenerator<SessionEvent, TurnOutcome, undefined> {
    // 先订阅再发送：send() 返回之前到达的事件会进入缓冲区，不会丢失。
    const stream = new SessionEventStream(session, options);
    try {
        // send() 只有 string / MessageOptions 两个重载（没有联合类型重载），先归一化。
        const messageId = await session.send(typeof message === "string" ? { prompt: message } : message);
        let started = false;
        for await (const event of stream) {
            yield event;
            if (event.agentId) continue;
            switch (event.type) {
                case "user.message":
                    if (event.data.messageId === messageId) started = true;
                    break;
                case "assistant.message":
                    if (event.data.originatingMessageId === messageId) started = true;
                    break;
                case "session.warning":
                    if (event.data.originatingMessageId === messageId) started = true;
                    break;
                case "session.idle":
                    if (started && event.data.mode !== "autopilot") {
                        return event.data.aborted
                            ? { kind: "aborted", messageId }
                            : { kind: "idle", messageId };
                    }
                    break;
                case "session.autopilot_stopped":
                    if (event.data.requestId === messageId) {
                        return { kind: "autopilot-stopped", messageId, reason: event.data.reason };
                    }
                    break;
                case "session.error":
                    if (
                        event.data.originatingMessageId
                            ? event.data.originatingMessageId === messageId
                            : started
                    ) {
                        return {
                            kind: "error",
                            messageId,
                            message: event.data.message,
                            errorType: event.data.errorType,
                        };
                    }
                    break;
            }
        }
        return { kind: "closed", messageId };
    } finally {
        stream.close();
    }
}
