/**
 * Dependency-free helpers: a minimal RGB PNG encoder (for generated test images and
 * charts) and image format sniffing by magic bytes.
 */
import { deflateSync } from "node:zlib";

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buffer: Buffer): number {
    let crc = 0xffffffff;
    for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typeAndData));
    return Buffer.concat([length, typeAndData, crc]);
}

export type Rgb = readonly [number, number, number];

/** Encodes an 8-bit RGB image; `pixel(x, y)` returns the color of each pixel. */
export function encodePng(width: number, height: number, pixel: (x: number, y: number) => Rgb): Buffer {
    const stride = width * 3 + 1;
    const raw = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
        raw[y * stride] = 0; // filter type "None"
        for (let x = 0; x < width; x++) {
            const [r, g, b] = pixel(x, y);
            const offset = y * stride + 1 + x * 3;
            raw[offset] = r;
            raw[offset + 1] = g;
            raw[offset + 2] = b;
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8; // bit depth
    header[9] = 2; // color type RGB
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", header),
        chunk("IDAT", deflateSync(raw)),
        chunk("IEND", Buffer.alloc(0)),
    ]);
}

const PALETTE: readonly Rgb[] = [
    [66, 133, 244],
    [219, 68, 55],
    [244, 180, 0],
    [15, 157, 88],
    [171, 71, 188],
    [0, 172, 193],
];

/** Renders a simple bar chart (no text) for the given non-negative values. */
export function barChartPng(values: readonly number[], width = 480, height = 320): Buffer {
    const max = Math.max(1, ...values);
    const margin = 20;
    const slot = (width - 2 * margin) / Math.max(1, values.length);
    return encodePng(width, height, (x, y) => {
        if (y === height - margin && x >= margin && x <= width - margin) return [0, 0, 0];
        if (x === margin && y >= margin && y <= height - margin) return [0, 0, 0];
        const index = Math.floor((x - margin) / slot);
        if (index < 0 || index >= values.length) return [255, 255, 255];
        const inBar = x - margin - index * slot > slot * 0.15 && x - margin - index * slot < slot * 0.85;
        const barTop = height - margin - Math.round(((height - 2 * margin) * values[index]) / max);
        return inBar && y >= barTop && y < height - margin ? PALETTE[index % PALETTE.length] : [255, 255, 255];
    });
}

export type ImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/** Detects the formats the SDK documents as supported (PNG, JPEG, WebP, GIF). */
export function sniffImageMime(bytes: Buffer): ImageMime | undefined {
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("ascii"))) return "image/gif";
    if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
    return undefined;
}
