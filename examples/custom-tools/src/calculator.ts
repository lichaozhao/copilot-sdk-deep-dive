/**
 * Safe calculator tool for the Copilot SDK (Node.js / TypeScript, SDK 2.0.3-preview.5).
 *
 * The expression is evaluated by a small tokenizer + recursive-descent parser.
 * It never uses eval(), new Function() or the vm module, so model-supplied text
 * cannot execute code. Supported syntax:
 *   numbers (1, 2.5, .5, 1e-3), + - * / % ^ (or **), parentheses, unary +/-,
 *   constants pi and e, and the functions listed in FUNCTIONS.
 */
import { z } from "zod";
import { defineTool, type ToolResultObject } from "@microsoft/copilot-sdk";

export const CalculatorArgs = z.object({
    expression: z
        .string()
        .min(1)
        .max(500)
        .describe(
            'Arithmetic expression, e.g. "2 * (3 + 4) ^ 2 / sqrt(16)". Supports + - * / % ^, ' +
                "parentheses, pi, e and the functions sqrt, abs, sin, cos, tan, ln, log10, exp, " +
                "round, floor, ceil, min, max, pow."
        ),
    precision: z
        .number()
        .int()
        .min(0)
        .max(15)
        .optional()
        .describe("Optional number of decimal places to round the result to"),
});
export type CalculatorArgs = z.infer<typeof CalculatorArgs>;

/** Errors the model can fix by changing its input; reported as failure results. */
export class CalculatorError extends Error {}

type Operator = "+" | "-" | "*" | "/" | "%" | "^";

type Token =
    | { kind: "number"; value: number; pos: number }
    | { kind: "ident"; name: string; pos: number }
    | { kind: "op"; op: Operator; pos: number }
    | { kind: "lparen"; pos: number }
    | { kind: "rparen"; pos: number }
    | { kind: "comma"; pos: number };

const MAX_TOKENS = 256;
const MAX_DEPTH = 32;

const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI, e: Math.E };

interface FunctionSpec {
    readonly minArgs: number;
    readonly maxArgs: number;
    readonly fn: (...args: number[]) => number;
}

const FUNCTIONS: Readonly<Record<string, FunctionSpec>> = {
    sqrt: { minArgs: 1, maxArgs: 1, fn: Math.sqrt },
    abs: { minArgs: 1, maxArgs: 1, fn: Math.abs },
    sin: { minArgs: 1, maxArgs: 1, fn: Math.sin },
    cos: { minArgs: 1, maxArgs: 1, fn: Math.cos },
    tan: { minArgs: 1, maxArgs: 1, fn: Math.tan },
    ln: { minArgs: 1, maxArgs: 1, fn: Math.log },
    log10: { minArgs: 1, maxArgs: 1, fn: Math.log10 },
    exp: { minArgs: 1, maxArgs: 1, fn: Math.exp },
    round: { minArgs: 1, maxArgs: 1, fn: Math.round },
    floor: { minArgs: 1, maxArgs: 1, fn: Math.floor },
    ceil: { minArgs: 1, maxArgs: 1, fn: Math.ceil },
    min: { minArgs: 1, maxArgs: 16, fn: Math.min },
    max: { minArgs: 1, maxArgs: 16, fn: Math.max },
    pow: { minArgs: 2, maxArgs: 2, fn: Math.pow },
};

export function tokenize(input: string): Token[] {
    const tokens: Token[] = [];
    let i = 0;
    while (i < input.length) {
        const ch = input.charAt(i);
        if (/\s/.test(ch)) {
            i++;
            continue;
        }
        if (/[0-9.]/.test(ch)) {
            const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(input.slice(i));
            if (!match) {
                throw new CalculatorError(`Invalid number at position ${i}`);
            }
            tokens.push({ kind: "number", value: Number(match[0]), pos: i });
            i += match[0].length;
        } else if (/[A-Za-z_]/.test(ch)) {
            const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(input.slice(i));
            const name = match ? match[0] : ch;
            tokens.push({ kind: "ident", name: name.toLowerCase(), pos: i });
            i += name.length;
        } else if (ch === "*" && input.charAt(i + 1) === "*") {
            tokens.push({ kind: "op", op: "^", pos: i });
            i += 2;
        } else if ("+-*/%^".includes(ch)) {
            tokens.push({ kind: "op", op: ch as Operator, pos: i });
            i++;
        } else if (ch === "(") {
            tokens.push({ kind: "lparen", pos: i++ });
        } else if (ch === ")") {
            tokens.push({ kind: "rparen", pos: i++ });
        } else if (ch === ",") {
            tokens.push({ kind: "comma", pos: i++ });
        } else {
            throw new CalculatorError(`Unexpected character '${ch}' at position ${i}`);
        }
        if (tokens.length > MAX_TOKENS) {
            throw new CalculatorError(`Expression is too long (more than ${MAX_TOKENS} tokens)`);
        }
    }
    return tokens;
}

/**
 * Grammar (lowest to highest precedence):
 *   expression := term (("+" | "-") term)*
 *   term       := unary (("*" | "/" | "%") unary)*
 *   unary      := ("+" | "-") unary | power
 *   power      := primary ("^" unary)?          // right-associative, -2^2 = -4
 *   primary    := number | constant | function "(" args ")" | "(" expression ")"
 */
class Parser {
    private index = 0;
    private depth = 0;

    constructor(private readonly tokens: readonly Token[]) {}

    parse(): number {
        if (this.tokens.length === 0) {
            throw new CalculatorError("Empty expression");
        }
        const value = this.expression();
        const rest = this.peek();
        if (rest) {
            throw new CalculatorError(`Unexpected token at position ${rest.pos}`);
        }
        return value;
    }

    private peek(): Token | undefined {
        return this.tokens[this.index];
    }

    private next(): Token {
        const token = this.tokens[this.index++];
        if (!token) {
            throw new CalculatorError("Unexpected end of expression");
        }
        return token;
    }

    private nested<T>(parse: () => T): T {
        if (++this.depth > MAX_DEPTH) {
            throw new CalculatorError(`Expression is nested deeper than ${MAX_DEPTH} levels`);
        }
        try {
            return parse();
        } finally {
            this.depth--;
        }
    }

    private expression(): number {
        return this.nested(() => {
            let value = this.term();
            for (let t = this.peek(); t?.kind === "op" && (t.op === "+" || t.op === "-"); t = this.peek()) {
                this.index++;
                const rhs = this.term();
                value = t.op === "+" ? value + rhs : value - rhs;
            }
            return value;
        });
    }

    private term(): number {
        let value = this.unary();
        for (
            let t = this.peek();
            t?.kind === "op" && (t.op === "*" || t.op === "/" || t.op === "%");
            t = this.peek()
        ) {
            this.index++;
            const rhs = this.unary();
            if (t.op !== "*" && rhs === 0) {
                throw new CalculatorError("Division by zero");
            }
            value = t.op === "*" ? value * rhs : t.op === "/" ? value / rhs : value % rhs;
        }
        return value;
    }

    private unary(): number {
        const t = this.peek();
        if (t?.kind === "op" && (t.op === "+" || t.op === "-")) {
            this.index++;
            const operand = this.nested(() => this.unary());
            return t.op === "-" ? -operand : operand;
        }
        return this.power();
    }

    private power(): number {
        const base = this.primary();
        const t = this.peek();
        if (t?.kind === "op" && t.op === "^") {
            this.index++;
            return Math.pow(base, this.nested(() => this.unary()));
        }
        return base;
    }

    private primary(): number {
        const token = this.next();
        switch (token.kind) {
            case "number":
                return token.value;
            case "lparen": {
                const value = this.expression();
                this.expectRparen();
                return value;
            }
            case "ident":
                return this.identifier(token.name, token.pos);
            default:
                throw new CalculatorError(`Unexpected token at position ${token.pos}`);
        }
    }

    private identifier(name: string, pos: number): number {
        if (this.peek()?.kind === "lparen") {
            // Object.hasOwn avoids resolving inherited names such as "constructor".
            const spec = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
            if (!spec) {
                throw new CalculatorError(`Unknown function '${name}' at position ${pos}`);
            }
            this.index++;
            const args: number[] = [];
            if (this.peek()?.kind !== "rparen") {
                args.push(this.expression());
                while (this.peek()?.kind === "comma") {
                    this.index++;
                    args.push(this.expression());
                }
            }
            this.expectRparen();
            if (args.length < spec.minArgs || args.length > spec.maxArgs) {
                throw new CalculatorError(
                    `Function '${name}' expects ${spec.minArgs}..${spec.maxArgs} arguments, got ${args.length}`
                );
            }
            return spec.fn(...args);
        }
        const constant = Object.hasOwn(CONSTANTS, name) ? CONSTANTS[name] : undefined;
        if (constant === undefined) {
            throw new CalculatorError(`Unknown identifier '${name}' at position ${pos}`);
        }
        return constant;
    }

    private expectRparen(): void {
        const token = this.next();
        if (token.kind !== "rparen") {
            throw new CalculatorError(`Expected ')' at position ${token.pos}`);
        }
    }
}

export function evaluate(expression: string): number {
    const value = new Parser(tokenize(expression)).parse();
    if (!Number.isFinite(value)) {
        throw new CalculatorError("The result is not a finite number");
    }
    return value;
}

export const calculatorTool = defineTool("calculator", {
    title: "Calculator",
    description:
        "Evaluate an arithmetic expression exactly and safely. Use it instead of mental arithmetic " +
        "for any non-trivial calculation.",
    parameters: CalculatorArgs,
    // Pure function: no I/O and no side effects, so it can skip the permission prompt
    // and is safe to repeat.
    skipPermission: true,
    idempotent: true,
    defer: "never",
    handler: async (args): Promise<ToolResultObject> => {
        // The SDK forwards the model's raw arguments; it does not run Zod parsing.
        const parsed = CalculatorArgs.safeParse(args);
        if (!parsed.success) {
            const issues = parsed.error.issues
                .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
                .join("; ");
            return { textResultForLlm: `Invalid arguments: ${issues}`, resultType: "failure", error: issues };
        }
        const { expression, precision } = parsed.data;
        try {
            const raw = evaluate(expression);
            const value = precision === undefined ? raw : Number(raw.toFixed(precision));
            return {
                textResultForLlm: `${expression} = ${value}`,
                resultType: "success",
                toolTelemetry: { calculator: { expressionLength: expression.length } },
            };
        } catch (error) {
            if (error instanceof CalculatorError) {
                return {
                    textResultForLlm: `Cannot evaluate "${expression}": ${error.message}`,
                    resultType: "failure",
                    error: error.message,
                };
            }
            // Unexpected bug: the model only sees the generic "Tool execution failed".
            throw error;
        }
    },
});
