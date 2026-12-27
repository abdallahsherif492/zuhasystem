import { blindFor, chatFree, DAY_DONE, parseJson } from "@/lib/ai/openrouter";
import { FREE_MODELS, lineOf } from "@/lib/ai/models";
import { COMPARE_PROMPT, COMPARE_SCHEMA, SEEN_PROMPT, SEEN_SCHEMA, type Compared } from "./look";
import type { Seen } from "./niches";
import { openPicture, sheetOf } from "./photos";

/** The models (free ones only: lib/ai/models.ts), and the questions asked of them in more than one place. */

/** Names of the first in line, for whoever asks and for the log. */
export const JUDGE = FREE_MODELS[0].id, /** Not the one that writes and answers: each has its own turns to give. */ EYES = "nvidia/nemotron-3.5-super-vl:free";
export const NO_CREDIT = "الموديلات المجانية وصلت لحد النهارده (1,000 طلب)، وبترجع لوحدها بكرة";
export const BUSY = "الموديلات المجانية كلها زحمة دلوقتي";

/** Posts are looked at several at a time: one question for seven of them instead of seven questions. */
const TOGETHER = 7, WAIT = 350, CALM_WAIT = 1800, LOOK_MS = 30_000;
/** One model that hangs does not use up the time of the next. */
const EACH_MS = { words: 15_000, pictures: 22_000 };
const MANY_SCHEMA = { type: "object", additionalProperties: false, required: ["posts"], properties: { posts: { type: "array", items: { ...SEEN_SCHEMA, required: ["n", ...SEEN_SCHEMA.required], properties: { n: { type: "integer" }, ...SEEN_SCHEMA.properties } } } } };
const manyPrompt = (pictures: boolean) => `${SEEN_PROMPT.replace("You look at ONE post", "You look at several separate posts, one after the other. Each is ONE post")}

Answer with {"posts": [...]}: one entry for every post, n is its number. ${pictures ? "The pictures come in the order of the posts that have one; each post says which is its own." : "There are no pictures: judge from the words what the thing is, how it is used and what it is made of. When the first line is only a symbol or a greeting, the thing is named further down. product is false only when the words name no thing at all, or offer several unrelated ones: a set, or one thing in several sizes or colours, is one product. Wet wipes and sponges are not a liquid."}`;
interface Waiting { text: string; image: string | null; done: (s: Seen | null) => void; /** What its words alone said. */ told?: Seen | null }
/** Something is said besides the supplier's name and signs. */
const speaks = (text: string) => (text.replace(/^Supplier:.*$/m, "").replace("Text:", "").match(/\p{L}/gu) || []).length >= 12;
/** How long until pictures can be looked at again. */
export const blindNow = () => blindFor(lineOf(null, true));

export class Spend {
    /** Nothing costs money any more; `left` is kept for the callers that count. */
    /** A calm search whose pictures nobody can see any more: the words will do. */ words = false;
    cost = 0; calls = 0; tokensIn = 0; tokensOut = 0; bad = 0; last = ""; model = "";
    private line: Waiting[] = []; private doubts: Waiting[] = []; private timer: ReturnType<typeof setTimeout> | null = null; private later: ReturnType<typeof setTimeout> | null = null;
    private readonly end: number;
    /** `calm`: a search that nobody waits for. Pictures get the time they need, and a question that nobody could answer is asked again in the next step. */
    constructor(readonly left: number = 1, private readonly calm = false) { this.end = Date.now() + 50_000; }
    /** What is left of the step on the server, at most this much. */
    private within(ms: number) { return Math.min(ms, this.end - Date.now()); }
    get over() { return this.last === NO_CREDIT; }

    async ask<T>(model: string, system: string, text: string, images: string[], schema: Record<string, unknown>, o: { maxTokens?: number; temperature?: number; /** Only the pictures can answer it: with none that sees free, no answer, never a guess from the words. */ eyes?: boolean } = {}): Promise<T | null> {
        if (this.over) return null;
        if (schema === SEEN_SCHEMA && system === SEEN_PROMPT) return await new Promise<Seen | null>(done => { this.line.push({ text, image: images[0] || null, done }); if (this.line.length >= TOGETHER) this.look(); else this.timer ??= setTimeout(() => this.look(), this.calm ? CALM_WAIT : WAIT); }) as T | null;
        // What is seen only side by side cannot be told from the words.
        const r = await this.one<T>(system, text, images, schema, o.maxTokens ?? 700, o.temperature ?? 0, 22_000, model);
        return r || o.eyes || schema === COMPARE_SCHEMA || !images.length || this.calm ? r : this.one<T>(system, text, [], schema, o.maxTokens ?? 700, o.temperature ?? 0, 16_000, model);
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
        const r = await this.one<{ posts?: (Seen & { n: number })[] }>(manyPrompt(pictures), text, images, MANY_SCHEMA, 350 * posts.length + 300, 0, LOOK_MS, pictures ? undefined : EYES);
        posts.forEach((p, n) => { const s = r?.posts?.find(q => q.n === n + 1); if (s && typeof s.ar === "string") { const { n: _n, ...seen } = s; void _n; got.set(p, seen as Seen); } });
        return got;
    }
    /** For somebody who waits: with their pictures when a model that sees is free, else by their words. */
    private async lookAt(posts: Waiting[]) {
        if (this.calm) return this.listen(posts);
        let got = new Map<Waiting, Seen>();
        try { got = await this.read(posts, true); for (const [p, s] of await this.read(posts.filter(p => !got.has(p)), false)) got.set(p, s); } finally { posts.forEach(p => p.done(got.get(p) ?? null)); }
    }
    /** For the searches of the day the words come first. They tell nearly all of it in seconds (tried 27 Dec 2026 on 42 posts whose pictures had been seen: the price right in all of them), while the free models that see are few and mostly busy: those are asked only about what its words do not name. */
    private async listen(posts: Waiting[]) {
        let got = new Map<Waiting, Seen>();
        try { got = await this.read(posts.filter(p => speaks(p.text)), false); } finally {
            for (const p of posts) { const s = got.get(p); if (s?.product) p.done(s); else { p.told = s; this.doubts.push(p); } }
            if (this.doubts.length >= TOGETHER) this.see(); else if (this.doubts.length) this.later ??= setTimeout(() => this.see(), 2500);
        }
    }
    private see() {
        if (this.later) clearTimeout(this.later);
        this.later = null;
        const now = this.doubts.splice(0);
        for (let i = 0; i < now.length; i += TOGETHER) void this.sight(now.slice(i, i + TOGETHER));
    }
    /** Not seen now: asked again in the next step, and in the end what its words said stands. */
    private async sight(posts: Waiting[]) {
        let got = new Map<Waiting, Seen>();
        try { got = await this.read(posts, true); } finally { posts.forEach(p => p.done(got.get(p) ?? (this.words || !p.image ? p.told ?? null : null))); }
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
