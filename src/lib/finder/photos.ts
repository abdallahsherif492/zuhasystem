import type Sharp from "sharp";
import { admin } from "@/lib/whatsapp/server";

/**
 * The pictures of «منتجات جديدة»: one sheet for the model to look at, a fingerprint to know the same picture from another
 * supplier, and small copies to keep (Telegram's own links die within days).
 */

const white = { r: 255, g: 255, b: 255, alpha: 1 };
let lib: typeof Sharp | null = null;
const sharp = async () => (lib ??= (await import("sharp")).default);

/** Tried twice: under a burst a picture that is there may not come the first time. */
export async function openPicture(url: string): Promise<Buffer | null> {
    if (url.startsWith("data:")) return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    for (const wait of [10_000, 12_000]) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(wait) });
            if (res.status === 404 || res.status === 403) return null;
            if (!res.ok) continue;
            const bytes = Buffer.from(await res.arrayBuffer());
            return bytes.length > 500 && bytes.length < 12_000_000 ? bytes : null;
        } catch { /* once more */ }
    }
    return null;
}

/** As it came when it is a JPG already, else made one. */
export async function asJpeg(picture: Buffer): Promise<Buffer | null> {
    if (picture[0] === 0xff && picture[1] === 0xd8) return picture;
    try { return await (await sharp())(picture).rotate().flatten({ background: white }).jpeg({ quality: 92 }).toBuffer(); } catch { return null; }
}

/** Up to four pictures as one (2 × 2), as a data URL: every angle for the price of one picture. */
export async function sheetOf(pictures: Buffer[], side = 336): Promise<string | null> {
    if (!pictures.length) return null;
    try {
        const s = await sharp(), list = pictures.slice(0, 4), one = list.length === 1, T = one ? Math.round(side * 1.6) : side;
        const tiles = (await Promise.all(list.map(b => s(b).rotate().flatten({ background: white }).resize(T, T, { fit: "contain", background: white }).jpeg({ quality: 82 }).toBuffer().catch(() => null)))).filter((b): b is Buffer => !!b);
        if (!tiles.length) return null;
        const cols = tiles.length === 1 ? 1 : 2, rows = Math.ceil(tiles.length / cols);
        const out = tiles.length === 1 ? tiles[0] : await s({ create: { width: cols * T + 4, height: rows * T + (rows - 1) * 4, channels: 3, background: "#999999" } })
            .composite(tiles.map((input, i) => ({ input, left: (i % cols) * (T + 4), top: Math.floor(i / cols) * (T + 4) }))).jpeg({ quality: 78 }).toBuffer();
        return `data:image/jpeg;base64,${out.toString("base64")}`;
    } catch { return null; }
}

/** One thing beside others, in a row: the first in a red frame. Many such rows fit in one question, where pictures on their own would take one each. */
export async function rowOf(first: Buffer, others: Buffer[], side = 280): Promise<string | null> {
    try {
        const s = await sharp(), gap = 8, edge = 6, tile = (b: Buffer, n: number) => s(b).rotate().flatten({ background: white }).resize(n, n, { fit: "contain", background: white }).jpeg({ quality: 84 }).toBuffer();
        const head = await s(await tile(first, side - edge * 2)).extend({ top: edge, bottom: edge, left: edge, right: edge, background: "#e00000" }).jpeg({ quality: 84 }).toBuffer(), rest = await Promise.all(others.map(b => tile(b, side)));
        const out = await s({ create: { width: (rest.length + 1) * side + rest.length * gap, height: side, channels: 3, background: "#444444" } }).composite([head, ...rest].map((input, i) => ({ input, left: i * (side + gap), top: 0 }))).jpeg({ quality: 80 }).toBuffer();
        return `data:image/jpeg;base64,${out.toString("base64")}`;
    } catch { return null; }
}

/** 64 bits of how light goes across the picture (dHash): the same picture stays the same after resizing and saving again. */
export async function fingerprint(picture: Buffer): Promise<string | null> {
    try {
        const s = await sharp(), px = await s(picture).rotate().flatten({ background: white }).greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
        let bits = "";
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? "1" : "0";
        return (bits.match(/.{4}/g) || []).map(b => parseInt(b, 2).toString(16)).join("");
    } catch { return null; }
}
/** How many of the 64 bits differ: up to 6 is the same picture. */
export function apart(a: string | null | undefined, b: string | null | undefined): number {
    if (!a || !b || a.length !== b.length) return 64;
    let n = 0;
    for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { n += x & 1; x >>= 1; } }
    return n;
}

/** Whether the thing stands on plain white: nearly all of the picture's edge is. */
export async function onWhite(picture: Buffer): Promise<boolean | null> {
    try {
        const N = 40, px = await (await sharp())(picture).rotate().flatten({ background: white }).removeAlpha().toColourspace("srgb").resize(N, N, { fit: "fill" }).raw().toBuffer();
        let edge = 0, bright = 0;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!x || !y || x === N - 1 || y === N - 1) { const i = (y * N + x) * 3; edge++; if (Math.min(px[i], px[i + 1], px[i + 2]) >= 240) bright++; }
        return bright / edge >= 0.9;
    } catch { return null; }
}

/** A small copy to keep: ~30 KB. */
export async function smallCopy(picture: Buffer, side = 560): Promise<Buffer | null> {
    try { return await (await sharp())(picture).rotate().flatten({ background: white }).resize(side, side, { fit: "inside", withoutEnlargement: true }).webp({ quality: 72 }).toBuffer(); } catch { return null; }
}
/** Our own small copy in the bucket; its public link. */
export async function keepPicture(picture: Buffer, path: string, side: number): Promise<string | null> {
    const small = await smallCopy(picture, side), bucket = admin.storage.from("new-products");
    return small && !(await bucket.upload(path, small, { contentType: "image/webp", cacheControl: "31536000", upsert: true })).error ? bucket.getPublicUrl(path).data.publicUrl : null;
}
