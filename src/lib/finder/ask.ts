import { chat, parseJson } from "@/lib/ai/openrouter";
import { COMPARE_PROMPT, COMPARE_SCHEMA, type Compared } from "./look";
import { openPicture, sheetOf } from "./photos";

/** The models, what they cost this time, and the two questions asked of them in more than one place. */

export const EYES = "deepseek/deepseek-v4.1-flash-1214", JUDGE = "anthropic/claude-haiku-5.5";
const POOR = /credit|402|afford|insufficient/i;
export const NO_CREDIT = "رصيد OpenRouter خلص: اشحنه عشان البحث يكمّل";

export class Spend {
    cost = 0; calls = 0; tokensIn = 0; tokensOut = 0; bad = 0; last = "";
    constructor(readonly left: number) {}
    get over() { return this.cost >= this.left || this.last === NO_CREDIT; }
    async ask<T>(model: string, system: string, text: string, images: string[], schema: Record<string, unknown>, o: { maxTokens?: number; temperature?: number } = {}): Promise<T | null> {
        if (this.over) { if (!this.last) this.last = "وصلنا لحد الصرف اليومي على الذكاء الاصطناعي"; return null; }
        // One that did not answer is asked once more, the cheap one of the better model.
        for (const m of [model, JUDGE]) {
            const r = await chat({ model: m, schema, images, maxTokens: o.maxTokens ?? 700, temperature: o.temperature ?? 0, timeoutMs: 25_000, reasoning: "none", messages: [{ role: "system", content: system }, { role: "user", content: text }] });
            this.calls++;
            if ("error" in r) { this.bad++; this.last = POOR.test(r.error) ? NO_CREDIT : r.error.slice(0, 120); if (this.last === NO_CREDIT) return null; continue; }
            this.cost += r.cost; this.tokensIn += r.inputTokens; this.tokensOut += r.outputTokens;
            const j = parseJson<T>(r.message.content);
            if (j) { if (this.last !== NO_CREDIT) this.last = ""; return j; }
            this.bad++;
        }
        return null;
    }
}

export interface Facing<T> { it: T; name: string; picture: string; /** How near the names are (0–1). */ near: number; /** When two are the same item: this one is meant. */ first?: boolean }
/** Side by side: which of these is the same item as this picture (3), and which is of its kind (2). */
export async function sideBySide<T>(spend: Spend, one: { name: string; picture: Buffer | string | null | undefined }, others: Facing<T>[]): Promise<{ same: T | null; kind: T | null }> {
    const none = { same: null, kind: null }, first = typeof one.picture === "string" ? await openPicture(one.picture) : one.picture;
    if (!first || !others.length) return none;
    const theirs = (await Promise.all(others.map(async o => { const p = await openPicture(o.picture), image = p ? await sheetOf([p], 200) : null; return image ? { ...o, image } : null; }))).filter((x): x is Facing<T> & { image: string } => !!x);
    const mine = await sheetOf([first], 240);
    if (!mine || !theirs.length) return none;
    const ask = async (list: typeof theirs) => {
        const c = await spend.ask<Compared>(EYES, COMPARE_PROMPT, `Picture 1: ${one.name}\n${list.map((t, i) => `Picture ${i + 2}: ${t.name}`).join("\n")}`, [mine, ...list.map(t => t.image)], COMPARE_SCHEMA, { maxTokens: 500 });
        const match = (i: number) => (c?.ours?.find(o => o.picture === i + 2) ?? c?.ours?.[i])?.match ?? 0;
        return (m: number) => { const hits = list.filter((_, i) => match(i) === m); return hits.find(h => h.first) ?? hits[0] ?? null; };
    };
    const first1 = await ask(theirs), same = first1(3), kind = first1(2);
    if (same || theirs.length === 1 && !kind) return { same: same?.it ?? null, kind: kind?.it ?? null };
    // Of its kind, or named the same: asked once more about that one alone, where a small difference is not lost among four pictures.
    const doubt = kind ?? (theirs[0].near >= 0.4 ? theirs[0] : null);
    if (!doubt) return none;
    const second = await ask([doubt]);
    return second(3) ? { same: doubt.it, kind: null } : { same: null, kind: kind?.it ?? second(2)?.it ?? null };
}
