import { JUDGE, Spend } from "./ask";
import type { Found } from "./talk";

const CALL_SCHEMA = { type: "object", additionalProperties: false, required: ["things"], properties: { things: { type: "array", items: { type: "object", additionalProperties: false, required: ["n", "en"], properties: { n: { type: "integer" }, en: { type: "array", maxItems: 3, items: { type: "string" } } } } } } };
/** «Portable washer» brings hoses for cars: what each thing is called in the videos that sell it, asked once and kept with it. */
export async function callThem(spend: Spend, l: Pick<Found, "name" | "en" | "looks" | "also">[]): Promise<void> {
    const want = l.filter(f => !f.also?.length).slice(0, 8);
    if (!want.length) return;
    const r = await spend.ask<{ things: { n: number; en: string[] }[] }>(JUDGE, `Products of an Egyptian shop for home goods. For each: 2 or 3 names it goes by in English in TikTok and Instagram videos that show it, 2 to 4 words each, the most searched first. Exact enough that only this kind of thing comes up: "mini folding washing machine", not "portable washer". No brand, no colour.`, want.map((f, i) => `${i + 1}. ${f.name}${f.en ? ` (${f.en})` : ""}${f.looks ? ` | ${f.looks}` : ""}`).join("\n"), [], CALL_SCHEMA, { maxTokens: 60 * want.length + 200 }).catch(() => null);
    want.forEach((f, i) => { const en = (r?.things?.find(t => t.n === i + 1)?.en || []).map(t => String(t).replace(/[^A-Za-z0-9 -]/g, " ").replace(/\s+/g, " ").trim()).filter(t => t.length > 3 && t.split(" ").length <= 6).slice(0, 3); if (en.length) f.also = en; });
}
