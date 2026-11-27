/**
 * Helpers for tool results.
 *
 * A thrown error reaches the model only as the generic text "Tool execution failed",
 * so every tool here returns `{ resultType: "failure", textResultForLlm }` with an
 * explanation the model can act on instead of throwing.
 */
import type { ToolResultObject } from "@microsoft/copilot-sdk";

export function ok(text: string, extra: Partial<ToolResultObject> = {}): ToolResultObject {
    return { ...extra, textResultForLlm: text, resultType: "success" };
}

export function fail(text: string, extra: Partial<ToolResultObject> = {}): ToolResultObject {
    return { ...extra, textResultForLlm: text, resultType: "failure", error: extra.error ?? text };
}

export function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message || error.name;
    return String(error);
}

/** Combines the runtime's per-call AbortSignal (aborted when the call completes/cancels) with a timeout. */
export function callSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function isTimeout(error: unknown): boolean {
    return error instanceof Error && (error.name === "TimeoutError" || /timed? ?out/i.test(error.message));
}

export function truncate(text: string, max: number): { text: string; truncated: boolean } {
    if (text.length <= max) return { text, truncated: false };
    return { text: `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]`, truncated: true };
}

/** Narrowing helpers for untrusted JSON (third-party API responses). */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
}

export function asString(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined;
}

export function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}
