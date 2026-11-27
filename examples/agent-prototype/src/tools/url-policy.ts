/**
 * Outbound URL policy shared by http_get and the browser tools.
 *
 * - only http/https, no credentials in the URL
 * - host allowlist: "example.com" (exact), "*.example.com" (subdomains), "*" (any host)
 * - SSRF guard: refuses loopback / private / link-local targets unless explicitly allowed
 *
 * Limitation: the check resolves DNS before fetch() resolves it again, so a hostile DNS
 * server could rebind between the two lookups. Run untrusted workloads in a network sandbox.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface UrlPolicyOptions {
    allowedHosts: readonly string[];
    allowPrivateNetwork: boolean;
}

export class UrlPolicy {
    constructor(private readonly options: UrlPolicyOptions) {}

    describe(): string {
        return this.options.allowedHosts.length ? this.options.allowedHosts.join(", ") : "(empty)";
    }

    hostAllowed(hostname: string): boolean {
        const host = hostname.toLowerCase().replace(/\.$/, "");
        return this.options.allowedHosts.some((pattern) => matchHost(pattern.toLowerCase(), host));
    }

    /** Returns a human-readable reason when the URL must not be fetched; undefined when allowed. */
    async check(target: URL): Promise<string | undefined> {
        if (target.protocol !== "http:" && target.protocol !== "https:") {
            return `scheme ${target.protocol} is not allowed (http/https only)`;
        }
        if (target.username || target.password) return "URLs with embedded credentials are not allowed";
        const host = target.hostname.replace(/^\[|\]$/g, "");
        if (!this.hostAllowed(host)) return `host ${host} is not on the allowlist (${this.describe()})`;
        if (this.options.allowPrivateNetwork) return undefined;
        const addresses = isIP(host) ? [host] : await resolveAll(host);
        if (addresses.length === 0) return `could not resolve ${host}`;
        const blocked = addresses.find(isPrivateAddress);
        return blocked ? `${host} resolves to a private, loopback or link-local address (${blocked})` : undefined;
    }
}

function matchHost(pattern: string, host: string): boolean {
    if (pattern === "*") return true;
    if (pattern.startsWith("*.")) {
        const suffix = pattern.slice(1);
        return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === pattern;
}

async function resolveAll(host: string): Promise<string[]> {
    try {
        const results = await lookup(host, { all: true });
        return results.map((entry) => entry.address);
    } catch {
        return [];
    }
}

function isPrivateV4(address: string): boolean {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 192 && b === 0) ||
        (a === 198 && (b === 18 || b === 19)) ||
        a >= 224
    );
}

/** Expands an IPv6 literal into eight 16-bit groups (embedded dotted IPv4 tails supported). */
function expandIPv6(address: string): number[] | undefined {
    let text = address.toLowerCase();
    const zone = text.indexOf("%");
    if (zone >= 0) text = text.slice(0, zone);
    const v4Tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
    if (v4Tail?.[1]) {
        const [a = 0, b = 0, c = 0, d = 0] = v4Tail[1].split(".").map(Number);
        text = `${text.slice(0, -v4Tail[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
    }
    const [head = "", tail] = text.split("::");
    const headGroups = head ? head.split(":") : [];
    const tailGroups = tail !== undefined && tail !== "" ? tail.split(":") : [];
    const missing = 8 - headGroups.length - tailGroups.length;
    if (missing < 0 || (tail === undefined && missing !== 0)) return undefined;
    const groups = [...headGroups, ...new Array<string>(missing).fill("0"), ...tailGroups].map((g) => parseInt(g, 16));
    return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : undefined;
}

export function isPrivateAddress(address: string): boolean {
    const version = isIP(address);
    if (version === 4) return isPrivateV4(address);
    if (version !== 6) return true;
    const groups = expandIPv6(address);
    if (!groups) return true;
    const [g0 = 0, , , , , g5 = 0, g6 = 0, g7 = 0] = groups;
    const allZeroPrefix = groups.slice(0, 5).every((g) => g === 0);
    if (allZeroPrefix && g5 === 0xffff) {
        return isPrivateV4(`${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`);
    }
    if (groups.every((g) => g === 0)) return true; // ::
    if (groups.slice(0, 7).every((g) => g === 0) && g7 === 1) return true; // ::1
    if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
    if ((g0 & 0xff00) === 0xff00) return true; // multicast
    return false;
}
