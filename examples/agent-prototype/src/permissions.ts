/**
 * Interactive permission handler (permissions.onRequest).
 *
 * Decision pipeline for every permission.requested the runtime routes to this client:
 *   1. deny rules (shell / write / read / url / mcp patterns)            → reject + feedback
 *   2. managed policy (managedApprovalRequired)                          → must ask a human
 *   3. "always for this session" answers remembered locally             → approve-once
 *   4. auto-approve policy (reads in the workspace, read-only MCP, ...)  → approve-once
 *   5. ask the user: [y]es / [n]o / [a]lways for this session            → approve-once / reject / approve-for-session
 *   6. nobody to ask (non-interactive)                                   → user-not-available
 *
 * Human answers are labelled with createAttributedPermissionResult(... source "human_response")
 * so the runtime records them as the person's decision (and can restore session approvals on resume).
 */
import { isAbsolute, relative, resolve } from "node:path";
import {
    createAttributedPermissionResult,
    type PermissionDecisionContext,
    type PermissionHandler,
    type PermissionRequest,
    type PermissionRequestResult,
    type UserToolSessionApproval,
} from "@microsoft/copilot-sdk";
import type { AgentConfig } from "./config.js";

/** PermissionHandlerInvocation is not re-exported from the package root; derive it from PermissionHandler. */
type PermissionHandlerInvocation = Parameters<PermissionHandler>[1];

/** Documented result shapes (README "Permission Result Kinds"); converted to PermissionRequestResult at the boundary. */
type Decision =
    | { kind: "approve-once" }
    | { kind: "approve-for-session"; approval?: UserToolSessionApproval; domain?: string }
    | { kind: "reject"; feedback?: string }
    | { kind: "user-not-available" };

export interface PermissionPrompter {
    readonly interactive: boolean;
    ask(question: string): Promise<string>;
    note(text: string): void;
}

export interface PermissionAudit {
    (record: Record<string, unknown>): void;
}

interface Described {
    title: string;
    details: string[];
    /** Key used for local "always" memory; undefined when "always" must not be offered. */
    rememberKey?: string;
    approval?: UserToolSessionApproval;
    domain?: string;
    warning?: string;
}

const HUMAN_DECISION: PermissionDecisionContext = {
    source: "human_response",
    responseCapability: "interactive",
    surface: "sdk",
    outcome: "prompted_user",
};

/** Prompt kinds whose derived managedApprovalRequired is authoritative (README "Permission Handling"). */
const DERIVED_PROMPT_KINDS: ReadonlySet<string> = new Set(["commands", "read", "write", "url", "workflow"]);

const compile = (patterns: readonly string[]): RegExp[] => patterns.map((p) => new RegExp(p, "i"));
const normalizePath = (p: string): string => p.replace(/\\/g, "/");
const firstMatch = (patterns: readonly RegExp[], text: string): RegExp | undefined => patterns.find((re) => re.test(text));

function isInside(child: string, parent: string): boolean {
    const rel = relative(parent, child);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function hostMatches(pattern: string, host: string): boolean {
    const p = pattern.toLowerCase();
    if (p === "*") return true;
    if (p.startsWith("*.")) return host.endsWith(p.slice(1)) && host.length > p.length - 1;
    return host === p;
}

function preview(value: unknown, max = 300): string {
    let text: string;
    try {
        // JSON.stringify(undefined) returns undefined (e.g. an MCP request without args).
        text = (typeof value === "string" ? value : JSON.stringify(value)) ?? String(value);
    } catch {
        text = String(value);
    }
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Whether policy forbids automatic approval of this request (README: prefer the derived prompt marker). */
export function requiresHuman(request: PermissionRequest, invocation: PermissionHandlerInvocation): boolean {
    const prompt = invocation.promptRequest;
    if (prompt && DERIVED_PROMPT_KINDS.has(prompt.kind) && "managedApprovalRequired" in prompt) {
        return prompt.managedApprovalRequired === true;
    }
    return request.managedApprovalRequired === true;
}

export class PermissionController {
    private readonly denyShell: RegExp[];
    private readonly denyWrite: RegExp[];
    private readonly denyRead: RegExp[];
    private readonly denyUrl: RegExp[];
    private readonly denyMcp: RegExp[];
    private readonly remembered = new Set<string>();

    constructor(
        private readonly config: AgentConfig,
        private readonly prompter: PermissionPrompter,
        private readonly audit: PermissionAudit
    ) {
        const p = config.permissions;
        this.denyShell = compile(p.denyShellPatterns);
        this.denyWrite = compile(p.denyWritePatterns);
        this.denyRead = compile(p.denyReadPatterns);
        this.denyUrl = compile(p.denyUrlPatterns);
        this.denyMcp = compile(p.denyMcpPatterns);
    }

    /** Local "always for this session" rules (cleared on /permissions reset and on session switch). */
    rememberedRules(): string[] {
        return [...this.remembered].sort();
    }

    resetRemembered(): void {
        this.remembered.clear();
    }

    /** Shell deny rules are shared with the preToolUse hook (defence in depth). */
    matchShellDenyRule(command: string): RegExp | undefined {
        return firstMatch(this.denyShell, command);
    }

    matchWriteDenyRule(path: string): RegExp | undefined {
        return firstMatch(this.denyWrite, normalizePath(path));
    }

    readonly handler: PermissionHandler = async (request, invocation) => {
        try {
            return await this.decide(request, invocation);
        } catch (error) {
            // The SDK would answer "user-not-available" for a throwing handler; fail closed explicitly instead.
            this.audit({ kind: request.kind, decision: "reject", by: "internal-error", error: String(error) });
            return this.toResult({ kind: "reject", feedback: "The permission check failed internally; the action was not approved." });
        }
    };

    private async decide(
        request: PermissionRequest,
        invocation: PermissionHandlerInvocation
    ): Promise<PermissionRequestResult | ReturnType<typeof createAttributedPermissionResult>> {
        const described = this.describe(request);
        const record = (decision: string, by: string, extra: Record<string, unknown> = {}) =>
            this.audit({ kind: request.kind, title: described.title, decision, by, requestId: invocation.requestId, ...extra });

        const denial = this.denyReason(request);
        if (denial) {
            record("reject", "deny-rule", { rule: denial });
            this.prompter.note(`⊘ blocked ${described.title} — ${denial}`);
            return this.toResult({ kind: "reject", feedback: `Blocked by local policy: ${denial}. Choose a safer alternative.` });
        }

        const human = requiresHuman(request, invocation);
        if (!human) {
            if (described.rememberKey && this.remembered.has(described.rememberKey)) {
                record("approve-once", "remembered");
                return this.toResult({ kind: "approve-once" });
            }
            const auto = this.autoApproveReason(request);
            if (auto) {
                record("approve-once", "auto", { reason: auto });
                return this.toResult({ kind: "approve-once" });
            }
        }

        if (!this.prompter.interactive) {
            record("user-not-available", "non-interactive");
            return this.toResult({ kind: "user-not-available" });
        }

        const decision = await this.askUser(described, { allowAlways: !human && described.rememberKey !== undefined, managed: human });
        record(decision.kind, "human");
        return createAttributedPermissionResult(this.toResult(decision), HUMAN_DECISION);
    }

    private toResult(decision: Decision): PermissionRequestResult {
        // PermissionRequestResult is generated from the runtime schema (generated/rpc.ts, not in the
        // public mirror); Decision mirrors the documented shapes so mistakes surface as type errors
        // against the published declarations.
        return decision;
    }

    private async askUser(described: Described, opts: { allowAlways: boolean; managed: boolean }): Promise<Decision> {
        const lines = [`┌ permission: ${described.title}`, ...described.details.map((d) => `│ ${d}`)];
        if (described.warning) lines.push(`│ ⚠ ${described.warning}`);
        if (opts.managed) lines.push("│ ⚠ managed policy requires a human decision");
        const choices = opts.allowAlways ? "[y]es / [n]o / [a]lways this session" : "[y]es / [n]o";
        let question = `${lines.join("\n")}\n└ allow? ${choices} (n <reason> to explain) › `;
        for (let attempt = 0; attempt < 3; attempt++) {
            const answer = (await this.prompter.ask(question)).trim();
            const [word = "", ...rest] = answer.split(/\s+/);
            const choice = word.toLowerCase();
            if (choice === "y" || choice === "yes") return { kind: "approve-once" };
            if (opts.allowAlways && (choice === "a" || choice === "always")) {
                if (described.rememberKey) this.remembered.add(described.rememberKey);
                return {
                    kind: "approve-for-session",
                    ...(described.approval ? { approval: described.approval } : {}),
                    ...(described.domain ? { domain: described.domain } : {}),
                };
            }
            // Empty answer (Enter, or a cancelled prompt) means "no".
            if (choice === "" || choice === "n" || choice === "no") {
                const feedback = rest.join(" ");
                return feedback ? { kind: "reject", feedback: `The user declined: ${feedback}` } : { kind: "reject" };
            }
            question = `please answer ${choices} › `;
        }
        return { kind: "reject", feedback: "The user did not give a valid answer." };
    }

    private denyReason(request: PermissionRequest): string | undefined {
        switch (request.kind) {
            case "shell": {
                const hit = firstMatch(this.denyShell, request.fullCommandText);
                return hit ? `command matches deny rule /${hit.source}/` : undefined;
            }
            case "write": {
                const hit = firstMatch(this.denyWrite, normalizePath(request.resolvedPath ?? request.fileName));
                return hit ? `path matches write deny rule /${hit.source}/` : undefined;
            }
            case "read": {
                const hit = firstMatch(this.denyRead, normalizePath(request.resolvedPath ?? request.path));
                return hit ? `path matches read deny rule /${hit.source}/` : undefined;
            }
            case "url": {
                const hit = firstMatch(this.denyUrl, request.url);
                return hit ? `URL matches deny rule /${hit.source}/` : undefined;
            }
            case "mcp": {
                const hit = firstMatch(this.denyMcp, `${request.serverName}/${request.toolName}`);
                return hit ? `MCP tool matches deny rule /${hit.source}/` : undefined;
            }
            default:
                return undefined;
        }
    }

    private autoApproveReason(request: PermissionRequest): string | undefined {
        const auto = this.config.permissions.autoApprove;
        const workspace = this.config.workingDirectory ?? process.cwd();
        switch (request.kind) {
            case "read": {
                if (auto.read === "always") return "reads are auto-approved";
                const target = resolve(workspace, request.resolvedPath ?? request.path);
                return auto.read === "inside-workspace" && isInside(target, workspace) ? "read inside the workspace" : undefined;
            }
            case "shell": {
                const readOnly =
                    request.commands.length > 0 &&
                    request.commands.every((c) => c.readOnly) &&
                    !request.hasWriteFileRedirection &&
                    request.possibleUrls.length === 0 &&
                    !request.requestSandboxBypass;
                return auto.readOnlyShell && readOnly ? "read-only shell command" : undefined;
            }
            case "mcp":
                return auto.readOnlyMcp && request.readOnly ? "read-only MCP tool" : undefined;
            case "custom-tool":
                return auto.customTools.includes(request.toolName) ? "custom tool on the auto-approve list" : undefined;
            case "url": {
                let host = "";
                try {
                    host = new URL(request.url).hostname.toLowerCase();
                } catch {
                    return undefined;
                }
                return !request.requestSandboxBypass && auto.urlHosts.some((p) => hostMatches(p, host)) ? "URL host on the auto-approve list" : undefined;
            }
            default:
                return undefined;
        }
    }

    private describe(request: PermissionRequest): Described {
        switch (request.kind) {
            case "shell": {
                const identifiers = [...new Set(request.commands.map((c) => c.identifier))].sort();
                return {
                    title: "shell command",
                    details: [`intention: ${request.intention}`, `command:   ${request.fullCommandText}`],
                    warning: request.requestSandboxBypass
                        ? `asks to run OUTSIDE the sandbox: ${request.requestSandboxBypassReason ?? "no reason given"}`
                        : request.warning,
                    ...(request.canOfferSessionApproval && identifiers.length > 0
                        ? {
                              rememberKey: `shell:${identifiers.join(",")}`,
                              approval: { kind: "commands", commandIdentifiers: identifiers },
                          }
                        : {}),
                };
            }
            case "write":
                return {
                    title: "file write",
                    details: [`intention: ${request.intention}`, `file:      ${request.fileName}`, ...(request.diff ? [`diff:      ${preview(request.diff, 400)}`] : [])],
                    warning: request.requestSandboxBypass ? "asks to write OUTSIDE the sandbox" : undefined,
                    ...(request.canOfferSessionApproval ? { rememberKey: "write", approval: { kind: "write" } } : {}),
                };
            case "read":
                return {
                    title: "file read",
                    details: [`intention: ${request.intention}`, `path:      ${request.path}`],
                    rememberKey: "read",
                    approval: { kind: "read" },
                };
            case "mcp":
                return {
                    title: `MCP tool ${request.serverName}/${request.toolName}`,
                    details: [`title:     ${request.toolTitle}`, `read-only: ${request.readOnly}`, `args:      ${preview(request.args)}`],
                    rememberKey: `mcp:${request.serverName}/${request.toolName}`,
                    approval: { kind: "mcp", serverName: request.serverName, toolName: request.toolName },
                };
            case "url": {
                let origin: string | undefined;
                try {
                    origin = new URL(request.url).origin;
                } catch {
                    origin = undefined;
                }
                return {
                    title: "URL access",
                    details: [`intention: ${request.intention}`, `url:       ${request.url}`],
                    warning: request.requestSandboxBypass ? "asks to fetch OUTSIDE the sandbox network policy" : undefined,
                    ...(origin && !request.requestSandboxBypass ? { rememberKey: `url:${origin}`, domain: origin } : {}),
                };
            }
            case "custom-tool":
                return {
                    title: `custom tool ${request.toolName}`,
                    details: [`args:      ${preview(request.args)}`],
                    rememberKey: `custom-tool:${request.toolName}`,
                    approval: { kind: "custom-tool", toolName: request.toolName },
                };
            case "memory":
                return {
                    title: "memory",
                    details: [`action:    ${request.action ?? "store"}`, `fact:      ${preview(request.fact)}`],
                    rememberKey: "memory",
                    approval: { kind: "memory" },
                };
            case "hook":
                return {
                    title: `hook confirmation for ${request.toolName}`,
                    details: [`message:   ${request.hookMessage ?? "(none)"}`, `args:      ${preview(request.toolArgs)}`],
                };
            default:
                // extension-management / workflow / extension-* kinds: always ask, never remember.
                return { title: request.kind, details: [preview(request, 400)] };
        }
    }
}
