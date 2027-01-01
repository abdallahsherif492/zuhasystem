import { gunzipSync, gzipSync } from "node:zlib";
import { flat } from "./rules";
import { pageHtml, scopeOf } from "./page";
import { mediaFor } from "./page";
import { opens, readPlaced, sendBack } from "./store";
import type { Check, Launch, PageText } from "./types";

/**
 * The sales page of a product that is in the store already: «عايز أعدل لاندينج الترابيزة MA12». Either its own words are changed where
 * they stand, line by line, or a page of ours takes its place. Its name, address, price, offers, colours and reviews are never
 * touched, and what was there before the first change is kept whole, so that one press puts it back.
 */

type Json = Record<string, unknown>;
/** What a change of the page may touch: all that is kept, and all that is put back. */
const PARTS = ["features", "description", "is_single_page", "is_one_page_checkout", "show_landing_in_same_page"] as const;
export const packed = (d: Json) => gzipSync(JSON.stringify(Object.fromEntries(PARTS.map(k => [k, d[k] ?? null])))).toString("base64");
const unpacked = (s: string) => JSON.parse(gunzipSync(Buffer.from(s, "base64")).toString("utf8")) as Json;
const featuresOf = (d: Json) => (Array.isArray(d.features) ? d.features : []).filter(Boolean) as Json[];

/** How the page was made, in the owner's words. */
export function kindOf(d: Json, code: string): string {
    const f = featuresOf(d), html = f.filter(x => x.type === "html").map(x => String(x.html || "")).join("\n");
    return html.includes(scopeOf(code)) ? "صفحة معمولة من هنا" : html ? "صفحة مكتوبة كود" : f.some(x => x.type !== "product_details_and_checkout_form") ? "أجزاء من محرر ايزي أوردرز" : String(d.description || "").trim() ? "وصف بس، من غير لاندينج" : "من غير لاندينج ولا وصف";
}

// --------------------------------------------------------------------------- its words, where they stand

/** `at`: where in the product it is, and which piece of that text. `bad`: it promises what the shop does not do. */
export interface PageLine { at: string; text: string; bad?: string }
const NOT_WORDS = /^(?:id|url|type|slug|css|custom_css|image|author_image|video|link|href)$|_(?:id|color|align|hover|css|url|image)$/;
/** The tags that sit inside a sentence: what is between two others is one line. */
const CUT = /(<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<!--[\s\S]*?-->|<(?!\/?(?:b|strong|em|i|u|small|mark|br|bdi|font|sup|sub)\b)[^>]*>)/i;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'", "#039": "'" };
const plainOf = (h: string) => h.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|nbsp|#0?39);/g, (_, n) => NAMED[n]).replace(/[ \t\r\f]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
const htmlOf = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n+/g, "<br>");
const PROMISES: [RegExp, string][] = [[/معاين|(?:^|[^ء-ي])(?:و)?(?:[تنا]?عاين|يعاين)|تفحص|فحص (?:ال)?(?:منتج|شحنه|طرد|طلب|اوردر)|(?:فتح|تفتح|افتح|شوف)\S* .{0,30}(?:قدام|امام|مع) (?:ال)?مندوب|(?:تفتح|افتح|فتح|تشوف|شوف).{0,25}قبل (?:ما )?(?:ال)?(?:دفع|تدفع|تستلم|استلام)|قبل (?:ال)?(?:دفع|سداد)/, "بتوعد بالمعاينة"], [/(?:شحن|توصيل) مجان|مجان\S* (?:ال)?(?:شحن|توصيل)/, "بتوعد بشحن مجاني"]];
export const badIn = (t: string) => PROMISES.find(([re]) => re.test(flat(t)))?.[1];
/** A wish that is only to take the promises off: «شيل وعد المعاينة من الصفحة». */
const TAKE = /(?:^|\s)(?:و)?(?:شيل|اشيل|نشيل|تشيل|احذف|امسح|الغي|لغي|بلاش)\S{0,3}(?=\s|$)/, KEEP = /(?:^|\s)(?:و)?(?:خلي|حط|اكتب|ضيف|زود|غير|بدل|عدل|اعمل)\S{0,3}(?=\s|$)/;
/**
 * What the owner asked for, and no more: a free model that takes the promise of opening the parcel off likes to take the
 * question about what is in the box with it. A line goes only when it is a promise, shares a word with the wish, or is the
 * other half of a question that goes; and a wish about the promises alone touches nothing else.
 */
export function fitting<E extends { n: number; text: string }>(wish: string, lines: PageLine[], edits: E[]): E[] {
    const w = flat(wish), take = TAKE.test(w), promises = take && !KEEP.test(w) && /معاين|فحص|شحن مجان|توصيل مجان|وعد|وعود/.test(w) && w.length < 90;
    const bag = new Set(w.split(/[^ء-يa-z0-9]+/).map(t => t.replace(/^(?:وال|بال|لل|ال|و|ب|ل)(?=.{3})/, "")).filter(t => t.length > 3 && !/^(?:صفحه|سطر|سوال|كلام|جمله|شيل|منها|عند|لاندينج|بيدج|المنتج|منتج)/.test(t))), shares = (t: string) => flat(t).split(/[^ء-يa-z0-9]+/).some(x => { const y = x.replace(/^(?:وال|بال|لل|ال|و|ب|ل)(?=.{3})/, ""); return y.length > 3 && [...bag].some(b => y === b || y.startsWith(b.slice(0, 5)) && b.length > 4); });
    const ok = (e: E) => promises ? !!lines[e.n]?.bad : !!e.text || !!lines[e.n]?.bad || take && shares(lines[e.n]?.text || "");
    const gone = new Set(edits.filter(e => !e.text && ok(e)).map(e => e.n)), box = (n: number) => lines[n]?.at.replace(/\.[qa]#\d+$|#\d+$/, "");
    // The answer under a question that goes, or the question over an answer that does.
    const half = (e: E) => !e.text && [[e.n - 1, e.n], [e.n + 1, e.n]].some(([o]) => gone.has(o) && box(o) === box(e.n) && /[؟?]\s*$/.test(lines[Math.min(o, e.n)].text) && !/[؟?]\s*$/.test(lines[Math.max(o, e.n)].text));
    return edits.filter(e => ok(e) || half(e));
}
/** Where a line was taken off: the box that held nothing else goes with it. */
const GONE = "\u0000";
function closed(html: string): string {
    for (let was = ""; was !== html;) { was = html; html = html.replace(/<([a-z][a-z0-9]*)\b[^<>]*>[\s\u0000]*\u0000[\s\u0000]*<\/\1>/gi, GONE); }
    return html.split(GONE).join("");
}
const empty = (v: unknown): boolean => typeof v === "string" ? !v.trim() : Array.isArray(v) ? v.every(empty) : !v || typeof v !== "object" || Object.entries(v).every(([k, x]) => NOT_WORDS.test(k) || !["string", "object"].includes(typeof x) || empty(x));
/** Every text of the page, in the order of the page: `fn` may give another in its place. */
function walk(v: unknown, path: string, key: string, fn: (text: string, at: string) => string | null): unknown {
    if (Array.isArray(v)) return v.flatMap((x, i) => { const to = walk(x, `${path}.${i}`, key, fn); /* a question whose words were all taken off */ return /^(?:faqs|social_reviews)$/.test(key) && !empty(x) && empty(to) ? [] : [to]; });
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, NOT_WORDS.test(k) ? x : walk(x, path ? `${path}.${k}` : k, k, fn)]));
    if (typeof v !== "string" || !/[ء-ي]/.test(v)) return v;
    const tagged = /<[a-z!/]/i.test(v);
    let n = 0;
    return closed(v.split(CUT).map((part, i) => {
        if (i % 2 || !/[ء-ي]/.test(plainOf(part))) return part;
        const to = fn(plainOf(part), `${path}#${n++}`);
        if (to === null) return part;
        if (!to.trim()) return GONE;
        const [, before, after] = part.match(/^(\s*)[\s\S]*?(\s*)$/)!;
        return `${before}${tagged || key === "description" || key === "html" ? htmlOf(to) : to}${after}`;
    }).join(""));
}
const words = (d: Json) => ({ features: d.features ?? [], description: d.description ?? "" });
export function linesOf(d: Json): PageLine[] {
    const out: PageLine[] = [];
    walk(words(d), "", "", (text, at) => { const bad = badIn(text); out.push({ at, text, ...(bad ? { bad } : {}) }); return null; });
    return out.slice(0, 300);
}
export interface Reword { at: string; was: string; text: string }
/** With other words in those places. Null: the page is not what the owner was looking at any more. */
export function reworded(d: Json, edits: Reword[]): Json | null {
    const by = new Map(edits.map(e => [e.at, e])), met = new Set<string>();
    const next = walk(words(d), "", "", (text, at) => { const e = by.get(at); if (!e || text !== e.was) return null; met.add(at); return e.text.replace(/\r/g, "").trim(); }) as Json;
    return met.size === by.size ? { ...d, ...next } : null;
}

// --------------------------------------------------------------------------- in the store

const CHANGED = "الصفحة اتغيرت في الستور من ساعة ما فتحتها هنا. افتحها تاني وعدّل.";
/** The owner's words in place of the ones that were there. Gives the page as it reads afterwards. */
export async function rewordIt(key: string, id: string, edits: Reword[]): Promise<{ lines: PageLine[]; before: string } | { error: string }> {
    const now = await readPlaced(key, id);
    if (!now.ok) return { error: now.error };
    const next = reworded(now.data, edits);
    if (!next) return { error: CHANGED };
    const sent = await sendBack(key, id, next);
    if (!sent.ok) return { error: sent.error };
    const back = await readPlaced(key, id);
    if (!back.ok) return { error: back.error };
    const lines = linesOf(back.data), all = new Set(lines.map(l => l.text));
    return edits.every(e => !e.text.trim() || all.has(plainOf(htmlOf(e.text.replace(/\r/g, "").trim())))) ? { lines, before: packed(now.data) } : { error: "الستور ماحفظش التعديل كله. افتح الصفحة تاني وشوف اللي ناقص." };
}
/** What a change of the page must leave as it is. */
const still = (d: Json) => JSON.stringify([d.name, d.slug, d.sku, Number(d.price), Number(d.sale_price) || 0, d.hidden === true, ...["variants", "variations", "offers", "quantity_offers"].map(k => Array.isArray(d[k]) ? (d[k] as unknown[]).length : 0), (d.categories as { id: string }[] | undefined)?.map(c => c.id).sort() ?? []]);
/** Our page in place of the one that is there; whatever does not come out right is put back at once. */
export async function redress(key: string, l: Launch, p: PageText, id: string): Promise<{ checks: Check[]; before: string } | { error: string }> {
    const now = await readPlaced(key, id);
    if (!now.ok) return { error: now.error };
    // A promise the shop does not keep any more leaves its description too.
    const said = linesOf({ description: now.data.description }).filter(x => x.bad), told = reworded({ description: now.data.description, features: [] }, said.map(x => ({ at: x.at, was: x.text, text: "" })));
    const sent = await sendBack(key, id, { ...now.data, ...(told ? { description: told.description } : {}), is_single_page: true, is_one_page_checkout: true, show_landing_in_same_page: false, features: [{ type: "html", position: 0, html: pageHtml(l, p, true), advanced_text: "" }, { type: "product_details_and_checkout_form", position: 1, advanced_text: "", faqs: [], social_reviews: [] }] });
    if (!sent.ok) return { error: sent.error };
    const back = await readPlaced(key, id);
    if (!back.ok) return { error: `${back.error} الصفحة اتبعتت، بس ماعرفناش نتأكد منها: افتحها وبص عليها.` };
    const d = back.data, html = featuresOf(d).filter(f => f.type === "html").map(f => String(f.html || "")).join("\n"), read = flat(plainOf(html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " "))).replace(/\s+/g, " "), m = mediaFor(l), files = [m.main, ...m.pics, m.film].flatMap(s => s?.hosted ? [s.hosted] : []), open = await Promise.all(files.map(opens));
    const checks: Check[] = [
        { say: "الصفحة الجديدة راكبة على المنتج", ok: html.includes(scopeOf(l.code)) && [p.hook, p.scene.title, p.order.title].every(t => read.includes(flat(t).replace(/\s+/g, " ").trim())) },
        { say: "السعر والاسم والعروض والألوان زي ما كانوا", ok: still(d) === still(now.data) },
        { say: "فورم الطلب في نفس الصفحة", ok: featuresOf(d).some(f => f.type === "product_details_and_checkout_form") && d.is_single_page === true },
        { say: "الصور والفيديو بيفتحوا", ok: open.length > 0 && open.every(Boolean) },
    ], wrong = checks.filter(c => !c.ok);
    if (!wrong.length) return { checks, before: packed(now.data) };
    const undone = await restore(key, id, packed(now.data));
    return { error: `فيه حاجة ماطلعتش مظبوطة: ${wrong.map(c => c.say).join("، ")}. ${"error" in undone ? "وحاولت أرجّع القديمة ومعرفتش: افتح الصفحة في الستور دلوقتي وبص عليها." : "فرجّعت الصفحة القديمة زي ما كانت."}` };
}
/** Without the store's own numbers: parts that were taken off are made anew. */
const bare = (v: unknown): unknown => Array.isArray(v) ? v.map(bare) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Json).filter(([k]) => !/^(?:id|product_id|product_feature_id|created_at|updated_at)$/.test(k)).map(([k, x]) => [k, bare(x)])) : v;
/** The page as it was before the first change. */
export async function restore(key: string, id: string, kept: string): Promise<{ ok: true } | { error: string }> {
    const was = unpacked(kept), now = await readPlaced(key, id);
    if (!now.ok) return { error: now.error };
    const there = new Set(featuresOf(now.data).map(f => String(f.id))), features = featuresOf(was).map(f => there.has(String(f.id)) ? f : bare(f) as Json);
    const sent = await sendBack(key, id, { ...now.data, ...Object.fromEntries(Object.entries(was).filter(([, v]) => v !== null)), features });
    if (!sent.ok) return { error: sent.error };
    const back = await readPlaced(key, id);
    if (!back.ok) return { error: back.error };
    const text = (d: Json) => JSON.stringify(linesOf(d).map(x => x.text));
    return text(back.data) === text(was) ? { ok: true } : { error: "الستور رجّع الصفحة ناقصة. افتحها وبص عليها." };
}
