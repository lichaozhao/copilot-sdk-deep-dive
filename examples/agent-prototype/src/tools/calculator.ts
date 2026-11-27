/**
 * calculator — a pure, sandbox-free arithmetic evaluator (no eval / Function).
 *
 * Grammar (precedence low → high):
 *   expr    := term (('+' | '-') term)*
 *   term    := unary (('*' | '/' | '%') unary)*
 *   unary   := ('+' | '-') unary | power
 *   power   := postfix ('^' unary)?          (right-associative, so -2^2 = -4, 2^-1 = 0.5)
 *   postfix := primary '!'*
 *   primary := NUMBER | CONSTANT | FUNC '(' expr (',' expr)* ')' | '(' expr ')'
 */
import { defineTool } from "@microsoft/copilot-sdk";
import { z } from "zod";
import { errorMessage, fail, ok } from "./results.js";

type Token = { kind: "num"; value: number } | { kind: "id"; value: string } | { kind: "op"; value: string };

const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

const FUNCTIONS: Readonly<Record<string, { arity: number | "variadic"; fn: (...args: number[]) => number }>> = {
    sqrt: { arity: 1, fn: Math.sqrt },
    cbrt: { arity: 1, fn: Math.cbrt },
    abs: { arity: 1, fn: Math.abs },
    sin: { arity: 1, fn: Math.sin },
    cos: { arity: 1, fn: Math.cos },
    tan: { arity: 1, fn: Math.tan },
    asin: { arity: 1, fn: Math.asin },
    acos: { arity: 1, fn: Math.acos },
    atan: { arity: 1, fn: Math.atan },
    ln: { arity: 1, fn: Math.log },
    log: { arity: 1, fn: Math.log10 },
    log2: { arity: 1, fn: Math.log2 },
    exp: { arity: 1, fn: Math.exp },
    floor: { arity: 1, fn: Math.floor },
    ceil: { arity: 1, fn: Math.ceil },
    round: { arity: 1, fn: Math.round },
    pow: { arity: 2, fn: Math.pow },
    min: { arity: "variadic", fn: Math.min },
    max: { arity: "variadic", fn: Math.max },
    hypot: { arity: "variadic", fn: Math.hypot },
};

const MAX_LENGTH = 500;
const MAX_DEPTH = 64;

function tokenize(source: string): Token[] {
    const tokens: Token[] = [];
    const pattern = /\s*(?:(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([a-z_][a-z0-9_]*)|(\*\*|[-+*/%^!(),]))/iy;
    let index = 0;
    while (index < source.length) {
        if (/^\s*$/.test(source.slice(index))) break;
        pattern.lastIndex = index;
        const match = pattern.exec(source);
        if (!match) throw new Error(`unexpected character "${source.slice(index).trim()[0]}" at position ${index + 1}`);
        index = pattern.lastIndex;
        if (match[1] !== undefined) tokens.push({ kind: "num", value: Number(match[1]) });
        else if (match[2] !== undefined) tokens.push({ kind: "id", value: match[2].toLowerCase() });
        else if (match[3] !== undefined) tokens.push({ kind: "op", value: match[3] === "**" ? "^" : match[3] });
    }
    return tokens;
}

function factorial(n: number): number {
    if (!Number.isInteger(n) || n < 0) throw new Error("factorial is defined for non-negative integers only");
    if (n > 170) throw new Error("factorial argument too large");
    let result = 1;
    for (let i = 2; i <= n; i++) result *= i;
    return result;
}

export function evaluateExpression(source: string): number {
    if (source.length > MAX_LENGTH) throw new Error(`expression longer than ${MAX_LENGTH} characters`);
    const tokens = tokenize(source);
    if (tokens.length === 0) throw new Error("empty expression");
    let pos = 0;
    let depth = 0;

    const peek = (): Token | undefined => tokens[pos];
    const isOp = (value: string): boolean => {
        const token = peek();
        return token?.kind === "op" && token.value === value;
    };
    const expectOp = (value: string): void => {
        if (!isOp(value)) throw new Error(`expected "${value}"`);
        pos++;
    };
    const enter = (): void => {
        if (++depth > MAX_DEPTH) throw new Error("expression nested too deeply");
    };

    const expr = (): number => {
        enter();
        let value = term();
        while (isOp("+") || isOp("-")) {
            const op = (tokens[pos++] as Token).value;
            const rhs = term();
            value = op === "+" ? value + rhs : value - rhs;
        }
        depth--;
        return value;
    };
    const term = (): number => {
        let value = unary();
        while (isOp("*") || isOp("/") || isOp("%")) {
            const op = (tokens[pos++] as Token).value;
            const rhs = unary();
            if ((op === "/" || op === "%") && rhs === 0) throw new Error("division by zero");
            value = op === "*" ? value * rhs : op === "/" ? value / rhs : value % rhs;
        }
        return value;
    };
    const unary = (): number => {
        if (isOp("-") || isOp("+")) {
            const op = (tokens[pos++] as Token).value;
            enter();
            const value = unary();
            depth--;
            return op === "-" ? -value : value;
        }
        return power();
    };
    const power = (): number => {
        const base = postfix();
        if (isOp("^")) {
            pos++;
            enter();
            const exponent = unary();
            depth--;
            return Math.pow(base, exponent);
        }
        return base;
    };
    const postfix = (): number => {
        let value = primary();
        while (isOp("!")) {
            pos++;
            value = factorial(value);
        }
        return value;
    };
    const primary = (): number => {
        const token = tokens[pos++];
        if (!token) throw new Error("unexpected end of expression");
        if (token.kind === "num") {
            if (!Number.isFinite(token.value)) throw new Error("number out of range");
            return token.value;
        }
        if (token.kind === "op" && token.value === "(") {
            const value = expr();
            expectOp(")");
            return value;
        }
        if (token.kind === "id") {
            const name = token.value;
            if (isOp("(")) {
                const fn = FUNCTIONS[name];
                if (!fn) throw new Error(`unknown function "${name}"`);
                pos++;
                const args: number[] = [];
                if (!isOp(")")) {
                    args.push(expr());
                    while (isOp(",")) {
                        pos++;
                        args.push(expr());
                    }
                }
                expectOp(")");
                if (fn.arity !== "variadic" && args.length !== fn.arity) {
                    throw new Error(`${name}() takes ${fn.arity} argument(s), got ${args.length}`);
                }
                if (fn.arity === "variadic" && args.length === 0) throw new Error(`${name}() needs at least one argument`);
                return fn.fn(...args);
            }
            const constant = CONSTANTS[name];
            if (constant === undefined) throw new Error(`unknown identifier "${name}"`);
            return constant;
        }
        throw new Error(`unexpected "${token.value}"`);
    };

    const result = expr();
    if (pos < tokens.length) throw new Error(`unexpected "${String(tokens[pos]?.value)}" (implicit multiplication is not supported)`);
    if (!Number.isFinite(result)) throw new Error("result is not a finite number");
    return result;
}

export function formatNumber(value: number): string {
    if (Number.isInteger(value) && Math.abs(value) < Number.MAX_SAFE_INTEGER) return String(value);
    return Number(value.toPrecision(15)).toString();
}

export function createCalculatorTool() {
    return defineTool("calculator", {
        title: "Calculator",
        description:
            "Evaluate an arithmetic expression exactly (no code execution). Supports + - * / % ^ (or **) and ! (factorial), " +
            "parentheses, constants pi, e, tau and functions sqrt, cbrt, abs, sin, cos, tan, asin, acos, atan, ln, log (base 10), " +
            "log2, exp, floor, ceil, round, pow, min, max, hypot. Angles are radians. Use it instead of mental arithmetic.",
        parameters: z.object({
            expression: z.string().min(1).max(MAX_LENGTH).describe("Expression to evaluate, e.g. (2^10 - 24) / 10"),
        }),
        // Pure function with no side effects: no permission prompt, safe to repeat.
        skipPermission: true,
        idempotent: true,
        handler: ({ expression }) => {
            try {
                return ok(`${expression} = ${formatNumber(evaluateExpression(expression))}`);
            } catch (error) {
                return fail(`Could not evaluate "${expression}": ${errorMessage(error)}. Fix the expression and retry.`);
            }
        },
    });
}
