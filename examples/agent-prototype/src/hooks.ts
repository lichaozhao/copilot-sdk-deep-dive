/**
 * Session hooks (hooks.handlers).
 *
 * Why hooks in addition to the permission handler?
 *   - onPreToolUse runs before every tool call, including calls the runtime would approve without
 *     asking (a command approved "for this session", read-only rules, skipPermission tools).
 *     It is therefore the place for non-negotiable guardrails and auditing.
 *   - Returning nothing keeps the normal permission flow. Returning permissionDecision "allow"
 *     would skip the permission handler, so this file never returns "allow".
 *   - The SDK swallows hook exceptions and answers "no output" (fail-open), so every hook here
 *     catches its own errors and the pre-tool hook fails CLOSED.
 */
import { homedir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import type { SessionHooks } from "@microsoft/copilot-sdk";
import type { AgentConfig } from "./config.js";
import type { PermissionController } from "./permissions.js";

// The per-hook input/output interfaces are not re-exported from the package root (only
// SessionHooks is), so they are derived from SessionHooks here.
type HookOutput<K extends keyof SessionHooks> = Exclude<Awaited<ReturnType<NonNullable<SessionHooks[K]>>>, void>;
type PreToolUseHookInput = Parameters<NonNullable<SessionHooks["onPreToolUse"]>>[0];
type PreToolUseHookOutput = HookOutput<"onPreToolUse">;
type PostToolUseFailureHookOutput = HookOutput<"onPostToolUseFailure">;
type ErrorOccurredHookOutput = HookOutput<"onErrorOccurred">;

export interface HookAudit {
    (category: string, data: Record<string, unknown>): void;
}

export interface HookNotifier {
    note(text: string): void;
    warn(text: string): void;
}

/** Built-in tools that create or modify files and take a `path` argument. */
const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(["create", "edit"]);
const SHELL_TOOLS: ReadonlySet<string> = new Set(["bash", "powershell"]);

function expandHome(p: string): string {
    return p === "~" || p.startsWith("~/") ? resolve(homedir(), p.slice(2)) : p;
}

function isInside(child: string, parent: string): boolean {
    const rel = relative(parent, child);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function globToRegExp(glob: string): RegExp {
    const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${escaped}$`, "i");
}

function summarize(value: unknown, max: number): string {
    let text: string;
    try {
        text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
    } catch {
        text = String(value);
    }
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

const FAILURE_GUIDANCE: Readonly<Record<string, string>> = {
    http_get: "If the URL policy refused the host, tell the user which host is needed instead of trying other hosts.",
    search_web: "If search is unavailable, stop calling search_web and say that live search was not available.",
    bash: "Read the error output carefully. Do not repeat an identical failing command more than twice; change approach instead.",
};

export function createHooks(deps: {
    config: AgentConfig;
    permissions: PermissionController;
    audit: HookAudit;
    notify: HookNotifier;
}): SessionHooks {
    const { config, permissions, audit, notify } = deps;
    const deniedTools = config.hooks.denyTools.map(globToRegExp);
    const protectedRoots = config.hooks.protectedPaths.map((p) => resolve(expandHome(p)));
    const maxChars = config.hooks.auditArgsMaxChars;

    /** Returns a denial reason, or undefined to keep the normal permission flow. */
    function evaluate(input: PreToolUseHookInput): string | undefined {
        if (deniedTools.some((re) => re.test(input.toolName))) return `tool "${input.toolName}" is disabled by operator policy`;
        const args = asRecord(input.toolArgs);
        if (SHELL_TOOLS.has(input.toolName) && typeof args?.command === "string") {
            const rule = permissions.matchShellDenyRule(args.command);
            if (rule) return `command matches deny rule /${rule.source}/`;
        }
        const paths: string[] = [];
        if (FILE_WRITE_TOOLS.has(input.toolName) && typeof args?.path === "string") paths.push(args.path);
        if (input.toolName === "apply_patch") {
            // apply_patch (used by some models instead of create/edit) carries paths inside the patch text.
            const patch = typeof input.toolArgs === "string" ? input.toolArgs : typeof args?.input === "string" ? args.input : "";
            for (const match of patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) if (match[1]) paths.push(match[1].trim());
        }
        const base = input.workingDirectory || config.workingDirectory || process.cwd();
        for (const path of paths) {
            const target = resolve(base, expandHome(path));
            const root = protectedRoots.find((r) => isInside(target, r));
            if (root) return `writing under protected path ${root} is not allowed`;
            const rule = permissions.matchWriteDenyRule(target);
            if (rule) return `path matches write deny rule /${rule.source}/`;
        }
        return undefined;
    }

    return {
        onPreToolUse: (input): PreToolUseHookOutput | undefined => {
            try {
                const reason = evaluate(input);
                audit("hook.preToolUse", {
                    toolName: input.toolName,
                    toolCallId: input.toolCallId,
                    agentId: input.agentId,
                    args: summarize(input.toolArgs, maxChars),
                    decision: reason ? "deny" : "default",
                    reason,
                });
                if (!reason) return undefined;
                notify.warn(`⊘ ${input.toolName} denied by preToolUse hook — ${reason}`);
                return { permissionDecision: "deny", permissionDecisionReason: reason };
            } catch (error) {
                // Fail closed: an exception here would otherwise be swallowed and the call allowed.
                audit("hook.preToolUse.error", { toolName: input.toolName, error: String(error) });
                return { permissionDecision: "deny", permissionDecisionReason: "pre-tool policy check failed" };
            }
        },

        onPostToolUse: (input) => {
            audit("hook.postToolUse", {
                toolName: input.toolName,
                toolCallId: input.toolCallId,
                resultType: input.toolResult.resultType,
                resultChars: input.toolResult.textResultForLlm.length,
            });
            return undefined;
        },

        onPostToolUseFailure: (input): PostToolUseFailureHookOutput | undefined => {
            audit("hook.postToolUseFailure", { toolName: input.toolName, toolCallId: input.toolCallId, error: summarize(input.error, maxChars) });
            const specific = FAILURE_GUIDANCE[input.toolName] ?? (input.toolName.startsWith("browser_") ? "If the browser is unavailable, tell the user how to install it and continue without it." : undefined);
            return {
                additionalContext:
                    specific ?? "Explain the failure briefly to the user and pick a different approach if repeating the same call would not help.",
            };
        },

        onErrorOccurred: (input): ErrorOccurredHookOutput | undefined => {
            audit("hook.errorOccurred", { errorContext: input.errorContext, recoverable: input.recoverable, error: summarize(input.error, maxChars) });
            if (input.errorContext === "model_call" && input.recoverable) {
                return { errorHandling: "retry", retryCount: 2, userNotification: "Model call failed; retrying." };
            }
            return undefined;
        },

        onSessionStart: (input) => {
            audit("hook.sessionStart", { source: input.source, workingDirectory: input.workingDirectory });
            return undefined;
        },

        onSessionEnd: (input) => {
            audit("hook.sessionEnd", { reason: input.reason, error: input.error });
            notify.note(`session ended (${input.reason})`);
            return undefined;
        },
    };
}
