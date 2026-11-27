/**
 * SKELETON / DESIGN SKETCH — screenshot + action loop for desktop ("computer use")
 * control through Copilot SDK custom tools. Not production code.
 *
 * The runtime ships an opt-in `computer-use` plugin (docs/features/plugin-directories.md),
 * but its platforms, tools and enablement are not part of the public SDK surface. This
 * sketch shows the application-owned alternative:
 *
 *   model ── computer_screenshot ──► image (binaryResultsForLlm, needs a vision model)
 *   model ── computer_click/type/key/scroll ──► action ──► fresh screenshot returned
 *
 * Run it only against a disposable VM/container. Every action tool keeps the default
 * permission prompt, a per-session action budget stops runaway loops, and
 * `computerUseHooks` asks a human before typing or pressing keys.
 */
import { defineTool, type PermissionHandler, type SessionHooks, type Tool, type ToolResultObject } from "@microsoft/copilot-sdk";
import type { Page } from "playwright";
import { z } from "zod";

export interface ScreenSize {
    width: number;
    height: number;
}

export interface Frame {
    data: Buffer;
    mimeType: "image/png" | "image/jpeg";
    /** Size of the image the model sees. */
    image: ScreenSize;
    /** Size of the coordinate space the driver acts in. */
    screen: ScreenSize;
}

/** Abstraction over whatever actually moves the mouse: a VM agent, VNC/RDP bridge, xdotool, ... */
export interface DesktopDriver {
    screenshot(): Promise<Frame>;
    click(x: number, y: number, button: "left" | "right" | "middle", double: boolean): Promise<void>;
    typeText(text: string): Promise<void>;
    pressKeys(keys: readonly string[]): Promise<void>;
    scroll(x: number, y: number, deltaX: number, deltaY: number): Promise<void>;
}

/** Placeholder: wire this to your sandboxed VM. */
export class UnimplementedDesktopDriver implements DesktopDriver {
    private fail(): never {
        throw new Error("DesktopDriver not implemented: connect it to an isolated VM (e.g. a VNC/RDP or in-guest agent).");
    }
    async screenshot(): Promise<Frame> {
        return this.fail();
    }
    async click(): Promise<void> {
        this.fail();
    }
    async typeText(): Promise<void> {
        this.fail();
    }
    async pressKeys(): Promise<void> {
        this.fail();
    }
    async scroll(): Promise<void> {
        this.fail();
    }
}

/**
 * Stand-in "desktop" backed by a Playwright page, useful to exercise the loop safely
 * inside a browser before pointing it at a real VM.
 */
export class PlaywrightPageDriver implements DesktopDriver {
    constructor(private readonly page: Page) {}

    async screenshot(): Promise<Frame> {
        const viewport = this.page.viewportSize() ?? { width: 1280, height: 720 };
        const data = await this.page.screenshot({ type: "jpeg", quality: 60 });
        return { data, mimeType: "image/jpeg", image: viewport, screen: viewport };
    }
    async click(x: number, y: number, button: "left" | "right" | "middle", double: boolean): Promise<void> {
        await this.page.mouse.click(x, y, { button, clickCount: double ? 2 : 1 });
    }
    async typeText(text: string): Promise<void> {
        await this.page.keyboard.type(text, { delay: 20 });
    }
    async pressKeys(keys: readonly string[]): Promise<void> {
        await this.page.keyboard.press(keys.join("+"));
    }
    async scroll(x: number, y: number, deltaX: number, deltaY: number): Promise<void> {
        await this.page.mouse.move(x, y);
        await this.page.mouse.wheel(deltaX, deltaY);
    }
}

export interface ComputerUseOptions {
    driver: DesktopDriver;
    /** Maximum actions per session before the tools refuse (default 50). */
    maxActionsPerSession?: number;
    /** Keys that are never sent, e.g. OS-level shortcuts. */
    blockedKeyCombos?: readonly string[];
}

function toResult(text: string, frame: Frame): ToolResultObject {
    return {
        textResultForLlm: `${text} Screenshot ${frame.image.width}x${frame.image.height}; coordinates refer to this image.`,
        binaryResultsForLlm: [{ type: "image", mimeType: frame.mimeType, data: frame.data.toString("base64") }],
        resultType: "success",
    };
}

/** Maps a point in screenshot space to driver (screen) space. */
function scalePoint(frame: Frame, x: number, y: number): { x: number; y: number } {
    return {
        x: Math.round((x * frame.screen.width) / frame.image.width),
        y: Math.round((y * frame.screen.height) / frame.image.height),
    };
}

export function createComputerUseTools(options: ComputerUseOptions): Tool<any>[] {
    const { driver } = options;
    const budget = new Map<string, number>();
    const max = options.maxActionsPerSession ?? 50;
    const blocked = new Set((options.blockedKeyCombos ?? ["Meta+L", "Control+Alt+Delete", "Alt+F4"]).map((k) => k.toLowerCase()));
    let lastFrame: Frame | undefined;

    const spend = (sessionId: string): string | undefined => {
        const used = (budget.get(sessionId) ?? 0) + 1;
        budget.set(sessionId, used);
        return used > max ? `Action budget of ${max} exhausted; ask the user how to continue.` : undefined;
    };
    const fresh = async () => (lastFrame = await driver.screenshot());
    const frameForScaling = async () => lastFrame ?? (await fresh());

    const screenshot = defineTool("computer_screenshot", {
        description: "Capture the screen. Always look at a fresh screenshot before acting.",
        parameters: z.object({}),
        skipPermission: true,
        handler: async () => toResult("Current screen.", await fresh()),
    });

    const click = defineTool("computer_click", {
        description: "Click at (x, y) in the coordinates of the latest screenshot.",
        parameters: z.object({
            x: z.number().int().min(0),
            y: z.number().int().min(0),
            button: z.enum(["left", "right", "middle"]).optional(),
            double: z.boolean().optional(),
        }),
        handler: async ({ x, y, button, double }, invocation) => {
            const over = spend(invocation.sessionId);
            if (over) return { textResultForLlm: over, resultType: "denied" } satisfies ToolResultObject;
            const point = scalePoint(await frameForScaling(), x, y);
            await driver.click(point.x, point.y, button ?? "left", double ?? false);
            return toResult(`Clicked (${x}, ${y}).`, await fresh());
        },
    });

    const type = defineTool("computer_type", {
        description: "Type text at the current focus. Never type passwords or secrets.",
        parameters: z.object({ text: z.string().min(1).max(500) }),
        handler: async ({ text }, invocation) => {
            const over = spend(invocation.sessionId);
            if (over) return { textResultForLlm: over, resultType: "denied" } satisfies ToolResultObject;
            await driver.typeText(text);
            return toResult(`Typed ${text.length} characters.`, await fresh());
        },
    });

    const key = defineTool("computer_key", {
        description: 'Press a key combination, e.g. ["Control", "S"].',
        parameters: z.object({ keys: z.array(z.string().min(1).max(20)).min(1).max(4) }),
        handler: async ({ keys }, invocation) => {
            if (blocked.has(keys.join("+").toLowerCase())) {
                return { textResultForLlm: `Key combination ${keys.join("+")} is blocked.`, resultType: "denied" } satisfies ToolResultObject;
            }
            const over = spend(invocation.sessionId);
            if (over) return { textResultForLlm: over, resultType: "denied" } satisfies ToolResultObject;
            await driver.pressKeys(keys);
            return toResult(`Pressed ${keys.join("+")}.`, await fresh());
        },
    });

    const scroll = defineTool("computer_scroll", {
        description: "Scroll at (x, y) by (dx, dy) pixels.",
        parameters: z.object({ x: z.number().int(), y: z.number().int(), dx: z.number().int(), dy: z.number().int() }),
        handler: async ({ x, y, dx, dy }, invocation) => {
            const over = spend(invocation.sessionId);
            if (over) return { textResultForLlm: over, resultType: "denied" } satisfies ToolResultObject;
            const point = scalePoint(await frameForScaling(), x, y);
            await driver.scroll(point.x, point.y, dx, dy);
            return toResult(`Scrolled by (${dx}, ${dy}).`, await fresh());
        },
    });

    return [screenshot, click, type, key, scroll];
}

/**
 * Human-in-the-loop: `ask` on typing and key presses. The runtime turns an "ask"
 * decision into a permission request (kind "hook" in the generated types), which
 * `computerUsePermissionHandler` routes to `approve`.
 */
export function computerUseHooks(): SessionHooks {
    return {
        onPreToolUse: (input) =>
            input.toolName === "computer_type" || input.toolName === "computer_key"
                ? { permissionDecision: "ask", permissionDecisionReason: `Approve ${input.toolName} ${JSON.stringify(input.toolArgs)}` }
                : undefined,
    };
}

export function computerUsePermissionHandler(approve: (summary: string) => Promise<boolean>): PermissionHandler {
    return async (request) => {
        if (request.kind === "hook" || (request.kind === "custom-tool" && request.toolName.startsWith("computer_"))) {
            const summary =
                request.kind === "hook"
                    ? `${request.toolName}: ${request.hookMessage ?? JSON.stringify(request.toolArgs ?? {})}`
                    : `${request.toolName}: ${JSON.stringify(request.args ?? {})}`;
            return (await approve(summary)) ? { kind: "approve-once" } : { kind: "reject", feedback: "The user declined this action." };
        }
        return { kind: "reject", feedback: "Only computer_* tools are enabled in this session." };
    };
}
