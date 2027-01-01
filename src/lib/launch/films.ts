import { admin } from "@/lib/whatsapp/server";
import { filmOf } from "@/lib/finder/allowance";
import { picturesOf, videosOf } from "@/lib/finder/media";
import { openPicture } from "@/lib/finder/photos";
import { Spend } from "@/lib/finder/ask";
import { callThem } from "@/lib/finder/names";
import type { Launch, Shot } from "./types";

/**
 * The pictures and videos of a product being launched: the supplier's own from its post, the web's, and what the owner puts in.
 * A video on TikTok or Instagram is shown to choose from. The one the owner chooses is brought by itself (allowance.ts, filmOf), or its
 * file is put in by hand when that cannot be. It belongs to who made it, and the page says so where it is chosen.
 */

const BUCKET = "launch", UA = "Mozilla/5.0 (compatible; product-reader/1.0)", HOURS = 3600;
const bucket = () => admin.storage.from(BUCKET);
const plainUrl = (s: string) => s.replace(/&amp;/g, "&");
let n = 0;
/** Short and never the same twice in one launch. */
export const shotId = () => `${Date.now().toString(36).slice(-5)}${(n = (n + 1) % 1296).toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 5)}`;
const shot = (x: Pick<Shot, "kind" | "src" | "from"> & Partial<Shot>): Shot => ({ id: shotId(), thumb: null, on: false, ...x });
const secs = (s: string | undefined) => { const p = s?.split(":").map(Number); return p && p.every(Number.isFinite) ? p.reduce((a, b) => a * 60 + b, 0) : null; };

interface Part { id: number; at: number; text: boolean; photos: string[]; videos: { src: string; thumb: string | null; secs: number | null }[]; heavy: number }
/** A channel's page, message by message, with the videos themselves (Telegram's page gives those up to about 20 MB). */
export function partsOf(html: string): Part[] {
    return html.split('<div class="tgme_widget_message_wrap').slice(1).filter(b => !/service_message|message_deleted/.test(b)).map(b => {
        const films = b.split(/(?=<a class="tgme_widget_message_video_player)/).slice(1).map(v => ({ src: v.match(/<video[^>]+src="([^"]+)"/)?.[1], thumb: v.match(/video_thumb"[^>]*url\('([^']+)'\)/)?.[1] || null, secs: secs(v.match(/video_duration[^>]*>([\d:]+)</)?.[1]) }));
        return {
            id: Number(b.match(/data-post="[^/"]+\/(\d+)"/)?.[1]), at: Date.parse(b.match(/<time datetime="([^"]+)"/)?.[1] || ""), text: /class="tgme_widget_message_text/.test(b), photos: [...b.matchAll(/message_photo_wrap[^>]*background-image:url\('([^']+)'\)/g)].map(m => plainUrl(m[1])),
            videos: films.flatMap(f => f.src ? [{ src: plainUrl(f.src), thumb: f.thumb && plainUrl(f.thumb), secs: f.secs }] : []), heavy: films.filter(f => !f.src).length,
        };
    }).filter(p => p.id && p.at);
}
/** What belongs to the post: its own, and what was posted on its own just before it (as telegram.ts pairs them), or after it by the same rule of time when nothing else follows. */
export function ofPost(parts: Part[], id: number): Part[] {
    const i = parts.findIndex(p => p.id === id);
    if (i < 0) return [];
    const me = parts[i], out = [me], window = (me.photos.length ? 30 : 360) * 60_000;
    for (let j = i - 1; j >= 0 && !parts[j].text && me.at - parts[j].at <= window; j--) out.push(parts[j]);
    return out;
}
export async function supplierShots(link: string | null, vendor: string): Promise<{ shots: Shot[]; heavy: number }> {
    const m = link?.match(/^https:\/\/t\.me\/(?:s\/)?([A-Za-z]\w+)\/(\d+)/);
    if (!m) return { shots: [], heavy: 0 };
    const html = await fetch(`https://t.me/s/${m[1]}?before=${Number(m[2]) + 1}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12_000) }).then(r => r.ok ? r.text() : "").catch(() => ""), mine = ofPost(partsOf(html), Number(m[2])), from = vendor || m[1];
    return {
        shots: [...mine.flatMap(p => p.videos.map(v => shot({ kind: "video", src: v.src, thumb: v.thumb, secs: v.secs, from, page: `https://t.me/${m[1]}/${p.id}` }))), ...mine.flatMap(p => p.photos.map(src => shot({ kind: "photo", src, from, page: `https://t.me/${m[1]}/${p.id}` })))].slice(0, 16),
        heavy: mine.reduce((s, p) => s + p.heavy, 0),
    };
}
/** Videos to learn from and pictures from the factories' and shops' pages. */
export async function webShots(l: Pick<Launch, "name" | "en"> & { shots?: Shot[] }, business: string): Promise<Shot[]> {
    // The shop's own name for it finds nothing: what the ones who film it call it is asked once.
    const f: { name: string; en: string | null; looks?: string; also?: string[] } = { name: l.name, en: l.en || null, looks: l.shots?.find(s => s.on && s.says)?.says || l.shots?.find(s => s.says)?.says };
    await Promise.race([callThem(new Spend(0.05), [f]).catch(() => undefined), new Promise(ok => setTimeout(ok, 14_000))]);
    const en = l.en || f.also?.[0] || "", [v, p] = await Promise.all([videosOf(l.name, en, { most: 18, deep: business, also: f.also }).catch(() => null), picturesOf(l.name, en, 18).catch(() => [])]);
    return [...(v || []).map(x => shot({ kind: "link", src: x.url, thumb: x.thumb || null, from: x.site === "tiktok" ? "تيك توك" : "إنستجرام", page: x.url, title: x.title.slice(0, 120), secs: x.secs ?? null })), ...p.map(x => shot({ kind: "photo", src: x.url, from: x.site, page: x.page, title: x.title.slice(0, 120) }))];
}
/** New ones after the ones that are there; the same picture once. */
export function joined(have: Shot[], more: Shot[]): Shot[] { const seen = new Set(have.map(s => s.page && s.kind === "link" ? s.page : s.src)); return [...have, ...more.filter(s => { const k = s.kind === "link" ? s.page! : s.src; return !seen.has(k) && seen.add(k); })].slice(0, 90); }

// ---------------------------------------------------------------------------
// Our own copy, for a few days: until the store and Meta have theirs.

const MOST = 48_000_000;
export const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
/** A link the browser puts a file through, straight into the bucket. */
export async function doorFor(id: string, type: string, size: number): Promise<{ path: string; url: string } | { error: string }> {
    if (!EXT[type]) return { error: "الملف لازم يكون فيديو MP4 أو MOV، أو صورة JPG أو PNG." };
    if (size > MOST) return { error: `الملف كبير (${Math.round(size / 1e6)} ميجا). الحد 48 ميجا.` };
    const path = `${id}/${crypto.randomUUID()}.${EXT[type]}`, { data, error } = await bucket().createSignedUploadUrl(path);
    return error || !data ? { error: "المكان مش جاهز يستقبل الملف. جرّب تاني." } : { path, url: data.signedUrl };
}
/** It really arrived, and is what it says. */
export async function arrived(id: string, path: string): Promise<boolean> {
    if (!path.startsWith(`${id}/`) || path.includes("..")) return false;
    const { data } = await bucket().list(id, { search: path.split("/")[1], limit: 2 });
    return !!data?.some(f => `${id}/${f.name}` === path && Number(f.metadata?.size) > 1000);
}
export async function linkTo(path: string, hours = 6): Promise<string | null> { return (await bucket().createSignedUrl(path, hours * HOURS)).data?.signedUrl || null; }
export async function linksTo(paths: string[], hours = 6): Promise<Record<string, string>> {
    if (!paths.length) return {};
    const { data } = await bucket().createSignedUrls(paths, hours * HOURS);
    return Object.fromEntries((data || []).flatMap(d => d.path && d.signedUrl ? [[d.path, d.signedUrl]] : []));
}
/** The file itself. */
export async function fileOf(path: string): Promise<Blob | null> { return (await bucket().download(path)).data || null; }
export async function forget(paths: string[]) { if (paths.length) await bucket().remove(paths); }

/** A picture as a shop shows it: square enough, up to 1200, JPEG, upright, without what the camera wrote in it. */
export async function shopPicture(bytes: Buffer): Promise<Buffer | null> {
    try {
        const sharp = (await import("sharp")).default, img = sharp(bytes).rotate().flatten({ background: "#ffffff" }), { width = 0, height = 0 } = await sharp(bytes).metadata();
        if (Math.min(width, height) < 250) return null;
        return await img.resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
    } catch { return null; }
}
/** Our copy of what was chosen. Gives the path, or says why not. */
export async function keep(id: string, s: Shot): Promise<{ path: string } | { error: string }> {
    if (s.kind === "photo") {
        const from = s.path ? await linkTo(s.path, 1) : s.src, raw = from ? await openPicture(from) : null, jpg = raw && await shopPicture(raw);
        if (!raw) return { error: "صورة من اللي اخترتها مابقتش بتفتح عند صاحبها. شيلها أو اختار غيرها." };
        if (!jpg) return { error: "صورة من اللي اخترتها صغيرة أو مش مقروءة. اختار غيرها." };
        const path = `${id}/${s.id}.jpg`, { error } = await bucket().upload(path, jpg, { contentType: "image/jpeg", upsert: true });
        return error ? { error: "الصورة ماتحفظتش. جرّب تاني." } : { path };
    }
    if (s.path) return { path: s.path };
    if (s.kind === "link") {
        const film = await filmOf(s.page || s.src, MOST);
        if ("error" in film) return film;
        const path = `${id}/${s.id}.mp4`, { error } = await bucket().upload(path, film.bytes, { contentType: "video/mp4", upsert: true });
        return error ? { error: "الفيديو ماتحفظش. جرّب تاني." } : { path };
    }
    if (s.kind !== "video" || !/^https:\/\/[\w.-]*(?:telesco\.pe|telegram-cdn\.org|t\.me)\//.test(s.src)) return { error: "الفيديو ده محتاج يترفع ملف الأول." };
    const res = await fetch(s.src, { signal: AbortSignal.timeout(40_000) }).catch(() => null), type = (res?.headers.get("content-type") || "").split(";")[0], bytes = res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
    if (!bytes || !/^video\//.test(type) || bytes.length < 10_000) return { error: "فيديو المورد مابقاش بيفتح. دوس «دوّر تاني» أو ارفعه ملف." };
    if (bytes.length > MOST) return { error: "فيديو المورد أكبر من 48 ميجا." };
    const path = `${id}/${s.id}.mp4`, { error } = await bucket().upload(path, bytes, { contentType: "video/mp4", upsert: true });
    return error ? { error: "الفيديو ماتحفظش. جرّب تاني." } : { path };
}
