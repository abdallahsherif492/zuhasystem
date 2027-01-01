import { blindFor, chatFree, DAY_DONE, parseJson } from "@/lib/ai/openrouter";
import { FREE_MODELS, lineOf } from "@/lib/ai/models";
import { COMPARE_PROMPT, COMPARE_SCHEMA, ROWS_PROMPT, ROWS_SCHEMA, SEEN_PROMPT, SEEN_SCHEMA, type Compared, type ComparedRows } from "./look";
import type { Seen } from "./niches";
import { openPicture, rowOf, sheetOf } from "./photos";

/** The models (free ones only: lib/ai/models.ts), and the questions asked of them in more than one place. */

/** Names of the first in line, for whoever asks and for the log. */
export const JUDGE = FREE_MODELS[0].id, /** Not the one that writes and answers: each has its own turns to give. */ EYES = "nvidia/nemotron-3.5-super-vl:free";
export const NO_CREDIT = "الموديلات المجانية وصلت لحد النهارده (1,000 طلب)، وبترجع لوحدها بكرة";
export const BUSY = "الموديلات المجانية كلها زحمة دلوقتي";

/** Posts are looked at several at a time: one question for seven of them instead of seven questions. */
const TOGETHER = 7, WAIT = 350, CALM_WAIT = 1800, LOOK_MS = 30_000, /** One after the other, where nobody waits. */ CALM_LOOK_MS = 46_000;
/** One model that hangs does not use up the time of the next. */
const EACH_MS = { words: 15_000, pictures: 22_000 };
const MANY_SCHEMA = { type: "object", additionalProperties: false, required: ["posts"], properties: { posts: { type: "array", items: { ...SEEN_SCHEMA, required: ["n", ...SEEN_SCHEMA.required], properties: { n: { type: "integer" }, ...SEEN_SCHEMA.properties } } } } };
const manyPrompt = (pictures: boolean) => `${SEEN_PROMPT.replace("You look at ONE post", "You look at several separate posts, one after the other. Each is ONE post")}

Answer with {"posts": [...]}: one entry for every post, n is its number. ${pictures ? "The pictures come in the order of the posts that have one; each post says which is its own." : "There are no pictures: judge from the words what the thing is, how it is used and what it is made of. When the first line is only a symbol or a greeting, the thing is named further down. product is false only when the words name no thing at all, or offer several unrelated ones: a set, or one thing in several sizes or colours, is one product. Wet wipes and sponges are not a liquid."}`;
interface Waiting { text: string; image: string | null; done: (s: Seen | null) => void; /** What its words alone said. */ told?: Seen | null; enough?: (s: Seen) => boolean }
/** Something is said besides the supplier's name and signs. */
const speaks = (text: string) => (text.replace(/^Supplier:.*$/m, "").replace("Text:", "").match(/\p{L}/gu) || []).length >= 12;
/** How long until pictures can be looked at again. */
export const blindNow = () => blindFor(lineOf(null, true));

export class Spend {
    /** Nothing costs money any more; `left` is kept for the callers that count. */
    cost = 0; calls = 0; tokensIn = 0; tokensOut = 0; bad = 0; last = ""; model = "";
    private line: Waiting[] = []; private doubts: Waiting[] = []; private timer: ReturnType<typeof setTimeout> | null = null; private later: ReturnType<typeof setTimeout> | null = null;
    private readonly end: number;
    /** `calm`: a search that nobody waits for. Pictures get the time they need, and a question that nobody could answer is asked again in the next step. */
    constructor(readonly left: number = 1, private readonly calm = false) { this.end = Date.now() + (calm ? 44_000 : 50_000); }
    /** What is left of the step on the server, at most this much. */
    private within(ms: number) { return Math.min(ms, this.end - Date.now()); }
    get over() { return this.last === NO_CREDIT; }

    async ask<T>(model: string, system: string, text: string, images: string[], schema: Record<string, unknown>, o: { maxTokens?: number; temperature?: number; /** What its words said in an earlier step: only its pictures are still to be seen. */ told?: Seen | null; /** When what the words say settles it, its pictures are not looked at. */ enough?: (s: Seen) => boolean; /** Only the pictures can answer it: with none that sees free, no answer, never a guess from the words. */ eyes?: boolean } = {}): Promise<T | null> {
        if (this.over) return null;
        if (schema === SEEN_SCHEMA && system === SEEN_PROMPT) return await new Promise<Seen | null>(done => { this.line.push({ text, image: images[0] || null, done, told: o.told, enough: o.enough }); if (this.line.length >= TOGETHER) this.look(); else this.timer ??= setTimeout(() => this.look(), this.calm ? CALM_WAIT : WAIT); }) as T | null;
        // What is seen only side by side cannot be told from the words.
        const r = await this.one<T>(system, text, images, schema, o.maxTokens ?? 700, o.temperature ?? 0, this.calm && schema === ROWS_SCHEMA ? CALM_LOOK_MS : 22_000, model);
        return r || o.eyes || schema === COMPARE_SCHEMA || schema === ROWS_SCHEMA || !images.length || this.calm ? r : this.one<T>(system, text, [], schema, o.maxTokens ?? 700, o.temperature ?? 0, 16_000, model);
    }
    /** One question to the first model that answers it in the right shape. */
    private async one<T>(system: string, text: string, images: string[], schema: Record<string, unknown>, maxTokens: number, temperature: number, most: number, first?: string): Promise<T | null> {
        const within = this.within(most);
        if (within < 6000) { this.last = BUSY; return null; }
        const r = await chatFree(lineOf(first, images.length > 0), { schema, images, maxTokens, temperature, reasoning: "none", timeoutMs: images.length ? EACH_MS.pictures : EACH_MS.words, messages: [{ role: "system", content: system }, { role: "user", content: text }] }, { within, calm: this.calm, good: a => !!parseJson(a.message.content) });
        this.calls++;
        if ("error" in r) { this.bad++; this.last = DAY_DONE.test(r.error) ? NO_CREDIT : BUSY; return null; }
        this.tokensIn += r.inputTokens; this.tokensOut += r.outputTokens; this.model = r.model;
        const j = parseJson<T>(r.message.content);
        if (!j) { this.bad++; return null; }
        if (!this.over) this.last = "";
        return j;
    }
    private look() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        const now = this.line.splice(0);
        for (let i = 0; i < now.length; i += TOGETHER) void this.lookAt(now.slice(i, i + TOGETHER));
    }
    /** Several posts in one question, with their pictures or by their words. */
    private async read(posts: Waiting[], pictures: boolean): Promise<Map<Waiting, Seen>> {
        const got = new Map<Waiting, Seen>(), images = pictures ? posts.flatMap(p => p.image ? [p.image] : []) : [];
        if (!posts.length || (pictures && !images.length)) return got;
        let k = 0;
        const text = posts.map((p, n) => `--- Post ${n + 1}${pictures ? p.image ? ` (picture ${++k})` : " (no picture)" : ""}\n${p.text}`).join("\n\n");
        const r = await this.one<{ posts?: (Seen & { n: number })[] }>(manyPrompt(pictures), text, images, MANY_SCHEMA, 350 * posts.length + 300, 0, this.calm ? CALM_LOOK_MS : LOOK_MS, pictures ? undefined : EYES);
        posts.forEach((p, n) => { const s = r?.posts?.find(q => q.n === n + 1); if (s && typeof s.ar === "string") { const { n: _n, ...seen } = s; void _n; got.set(p, seen as Seen); } });
        return got;
    }
    /** For somebody who waits: with their pictures when a model that sees is free, else by their words. */
    private async lookAt(posts: Waiting[]) {
        if (this.calm) return this.listen(posts);
        let got = new Map<Waiting, Seen>();
        try { got = await this.read(posts, true); for (const [p, s] of await this.read(posts.filter(p => !got.has(p)), false)) got.set(p, s); } finally { posts.forEach(p => p.done(got.get(p) ?? null)); }
    }
    /**
     * For the searches of the day: its words first (in seconds: they give the name and the price), then its pictures. Every
     * product is SEEN: judged by words alone, a knife set that stands in a toaster was «a knife set» like any other, and a
     * picture with its price on it and no words beside was nothing at all (the owner's own finds, 1 Jan 2027). Only what its
     * words already rule out is not looked at.
     */
    private async listen(posts: Waiting[]) {
        let got = new Map<Waiting, Seen>();
        try { got = await this.read(posts.filter(p => !p.told && speaks(p.text)), false); } finally {
            for (const p of posts) { const s = p.told ?? got.get(p); if (!p.image || (s?.product && p.enough?.(s))) p.done(s ?? null); else { p.told = s?.product ? s : null; this.doubts.push(p); } }
            if (this.doubts.length >= TOGETHER) this.see(); else if (this.doubts.length) this.later ??= setTimeout(() => this.see(), 2500);
        }
    }
    private see() {
        if (this.later) clearTimeout(this.later);
        this.later = null;
        const now = this.doubts.splice(0);
        for (let i = 0; i < now.length; i += TOGETHER) void this.sight(now.slice(i, i + TOGETHER));
    }
    /** Not seen now: what its words said comes back marked `blind`, and it is asked about again in the next step. Words that name no product say nothing. */
    private async sight(posts: Waiting[]) {
        let got = new Map<Waiting, Seen>();
        try { got = await this.read(posts, true); } finally { posts.forEach(p => p.done(got.get(p) ?? (p.told ? { ...p.told, blind: true } : null))); }
    }
}

export interface Facing<T> { it: T; name: string; picture: string; /** How near the names are (0–1). */ near: number; /** When two are the same item: this one is meant. */ first?: boolean }
/** Side by side: which of these is the same item as this picture (3), and which is of its kind (2). */
export async function sideBySide<T>(spend: Spend, one: { name: string; picture: Buffer | string | null | undefined }, others: Facing<T>[]): Promise<{ same: T | null; kind: T | null; /** Nobody could look at them now. */ unseen?: boolean }> {
    const none = { same: null, kind: null }, first = typeof one.picture === "string" ? await openPicture(one.picture) : one.picture;
    if (!first || !others.length) return none;
    const theirs = (await Promise.all(others.map(async o => { const p = await openPicture(o.picture), image = p ? await sheetOf([p], 200) : null; return image ? { ...o, image } : null; }))).filter((x): x is Facing<T> & { image: string } => !!x);
    const mine = await sheetOf([first], 240);
    if (!mine || !theirs.length) return none;
    let unseen = false;
    const ask = async (list: typeof theirs) => {
        const c = await spend.ask<Compared>(EYES, COMPARE_PROMPT, `Picture 1: ${one.name}\n${list.map((t, i) => `Picture ${i + 2}: ${t.name}`).join("\n")}`, [mine, ...list.map(t => t.image)], COMPARE_SCHEMA, { maxTokens: 500 });
        if (!c) unseen = true;
        const match = (i: number) => (c?.ours?.find(o => o.picture === i + 2) ?? c?.ours?.[i])?.match ?? 0;
        return (m: number) => { const hits = list.filter((_, i) => match(i) === m); return hits.find(h => h.first) ?? hits[0] ?? null; };
    };
    const first1 = await ask(theirs), same = first1(3), kind = first1(2);
    // Then its name says what it may be, and whoever shows it says that nobody compared them.
    if (unseen) return { same: null, kind: theirs[0].near >= 0.45 ? theirs[0].it : null, unseen };
    if (same || theirs.length === 1 && !kind) return { same: same?.it ?? null, kind: kind?.it ?? null };
    // Of its kind, or named the same: asked once more about that one alone, where a small difference is not lost among four pictures.
    const doubt = kind ?? (theirs[0].near >= 0.4 ? theirs[0] : null);
    if (!doubt) return none;
    const second = await ask([doubt]);
    return second(3) ? { same: doubt.it, kind: null } : { same: null, kind: kind?.it ?? second(2)?.it ?? null };
}

export interface Beside<T> { name: string; picture: Buffer | string | null | undefined; others: Facing<T>[] }
/** `maybe`: the same in the row, and not when the two were alone; or nobody could look at them alone. */
export interface Met<T> { same: T | null; kind: T | null; maybe?: T }
const ROWS = 4, PAIRS = 5;
/**
 * The same question about many things at once, a row of pictures each (run.ts). One that is not in the answer was not looked at.
 * «The same» takes a product off the page, so a row alone does not say it: either a picture of the two is one picture (`twin`),
 * or the two are looked at once more, large and alone.
 */
export async function rowsBeside<T, B extends Beside<T>>(spend: Spend, things: B[], until: number, twin?: (thing: B, it: T) => boolean): Promise<Map<B, Met<T>>> {
    const out = new Map<B, Met<T>>(), claims: { t: B; o: Facing<T>; kind: T | null; image: string | null }[] = [];
    const question = async (rows: { t: B; them: Facing<T>[]; image: string }[], most: number) => {
        const c = await spend.ask<ComparedRows>(EYES, ROWS_PROMPT, rows.map((r, i) => `Row ${i + 1} (picture ${i + 1}), red frame: ${r.t.name}\n${r.them.map((o, k) => `  tile ${k + 1}: ${o.name}`).join("\n")}`).join("\n"), rows.map(r => r.image), ROWS_SCHEMA, { maxTokens: most * rows.reduce((n, r) => n + r.them.length, 0) + 250 });
        return rows.map((r, i) => { const tiles = c?.rows?.find(x => x.row === i + 1)?.tiles; return tiles?.length ? r.them.map((_, k) => tiles.find(x => x.tile === k + 1)?.match ?? 0) : null; });
    };
    const ask = async (list: B[]) => {
        const rows = (await Promise.all(list.map(async t => {
            const first = typeof t.picture === "string" ? await openPicture(t.picture) : t.picture, them = (await Promise.all(t.others.slice(0, 6).map(async o => { const p = await openPicture(o.picture); return p ? { o, p } : null; }))).filter((x): x is { o: Facing<T>; p: Buffer } => !!x);
            if (!first || !them.length) { out.set(t, { same: null, kind: null }); return null; }
            const image = await rowOf(first, them.map(x => x.p)); return image ? { t, them: them.map(x => x.o), image, first, big: them } : null;
        }))).filter(x => !!x);
        if (!rows.length) return;
        const said = await question(rows, 75);
        await Promise.all(rows.map(async (r, i) => {
            const match = said[i]; if (!match) return;
            const of = (m: number) => { const hits = r.them.filter((_, k) => match[k] === m); return hits.find(h => h.first) ?? hits[0] ?? null; }, same = of(3), kind = of(2)?.it ?? null;
            if (!same || twin?.(r.t, same.it)) { out.set(r.t, { same: same?.it ?? null, kind }); return; }
            claims.push({ t: r.t, o: same, kind, image: await rowOf(r.first, [r.big.find(x => x.o === same)!.p], 440) });
            out.set(r.t, { same: null, kind: same.it, maybe: same.it });
        }));
    };
    const confirm = async () => {
        const list = claims.splice(0, PAIRS).filter((c): c is typeof c & { image: string } => !!c.image); if (!list.length) return;
        const said = await question(list.map(c => ({ t: c.t, them: [c.o], image: c.image })), 110);
        list.forEach((c, i) => { const m = said[i]?.[0]; if (m !== undefined) out.set(c.t, m === 3 ? { same: c.o.it, kind: c.kind } : m === 2 ? { same: null, kind: c.o.it, maybe: c.o.it } : { same: null, kind: c.kind }); });
    };
    for (let i = 0; i < things.length && Date.now() < until && !spend.over; i += ROWS) { await ask(things.slice(i, i + ROWS)); if (claims.length >= PAIRS) await confirm(); }
    while (claims.length && Date.now() < until && !spend.over) await confirm();
    return out;
}
