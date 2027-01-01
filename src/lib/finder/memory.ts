import { admin } from "@/lib/whatsapp/server";
import { EYES, JUDGE, type Spend } from "./ask";
import { openPicture, sheetOf } from "./photos";
import { alike, plain, rarity, wordsOf } from "./words";

/**
 * What the suppliers posted as it was SEEN: every post's pictures were looked at once, and what they show is kept. A supplier
 * writes «زازة العجين», another «موزع بان كيك», a third only a price: by their words the same bottle is three things, by their
 * pictures it is one. So a thing is looked for here first, by what it is, and only then by words in the channels; what is found
 * is put beside the owner's picture before anybody says that it is the same.
 */

export interface Kept { key: string; vendor: string; url: string; at: string; ar: string; en: string; cost: number | null; out: string | null; productId: string | null; ownRef: string | null }
/** The thing looked for. */
export interface Thing { ar: string; en: string | null; /** What it looks like, in a line. */ looks?: string | null }

let kept: { b: string; at: number; all: Kept[] } | null = null;
/** Everything that was seen, the newest first; read again every five minutes at most. */
export async function seenPosts(b: string): Promise<Kept[]> {
    if (kept?.b === b && Date.now() - kept.at < 5 * 60_000) return kept.all;
    const all: Kept[] = [];
    for (let from = 0; from < 6000; from += 1000) {
        const { data, error } = await admin.from("finder_posts").select("key, vendor, url, posted_at, ar:seen->>ar, en:seen->>en, cost:seen->cost, product:seen->product, out, product_id, own_ref").eq("business_id", b).not("seen", "is", null).order("posted_at", { ascending: false }).range(from, from + 999);
        if (error) throw new Error(error.message);
        for (const r of (data || []) as unknown as Record<string, unknown>[]) if (r.product !== false && (r.ar || r.en)) all.push({ key: String(r.key), vendor: String(r.vendor || ""), url: String(r.url || ""), at: String(r.posted_at || ""), ar: String(r.ar || ""), en: String(r.en || ""), cost: Number(r.cost) || null, out: (r.out as string) || null, productId: (r.product_id as string) || null, ownRef: (r.own_ref as string) || null });
        if ((data || []).length < 1000) break;
    }
    kept = { b, at: Date.now(), all };
    return all;
}

interface Group { ar: string; en: string; posts: Kept[]; bag: Set<string> }
/** Posts that were seen as the same words are one line for whoever reads them. */
function grouped(all: Kept[]): Group[] {
    const by = new Map<string, Group>();
    for (const p of all) { const k = `${plain(p.en)}|${plain(p.ar)}`, g = by.get(k); if (g) g.posts.push(p); else by.set(k, { ar: p.ar, en: p.en, posts: [p], bag: wordsOf(p.ar, p.en) }); }
    return [...by.values()];
}
const PICK_SCHEMA = { type: "object", additionalProperties: false, required: ["same", "names"], properties: { same: { type: "array", maxItems: 14, items: { type: "integer" } }, names: { type: "array", maxItems: 5, items: { type: "string" } } } };
const PICK = `The owner of an Egyptian shop looks for ONE thing. Below is a numbered list of things that suppliers posted, each as it was seen in its pictures. Suppliers name one thing in many ways, so go by what it IS and does, never by the words.
- same: the numbers of those that may well be that very kind of thing (the same job, done the same way), the nearest first, at most 14. A thing that is only used in the same place, or only shares a word with it, is not. Empty when there is none.
- names: 3 to 5 short names (1 or 2 words each) that Egyptian wholesalers write for this very thing in their Telegram posts, in everyday Egyptian Arabic, each with other words or another spelling than the others (a bottle: زجاجة، ازازة، زازة).`;
/** How many lines one question may hold. */
const LINES = 1400;
/** The posts that show such a thing, the nearest first, and what else suppliers may call it. Nobody free to read them: by the words alone. */
export async function recall(spend: Spend, all: Kept[], thing: Thing, most = 24): Promise<{ posts: Kept[]; names: string[]; /** Nobody read the list: only names were compared. */ blind: boolean }> {
    const groups = grouped(all), bag = wordsOf(thing.ar, thing.en), rare = rarity(groups.map(g => g.bag)), near = groups.map(g => ({ g, s: alike(bag, g.bag, rare) })).sort((a, b) => b.s - a.s);
    const list = groups.length > LINES ? near.slice(0, LINES).map(n => n.g) : groups;
    const r = list.length ? await spend.ask<{ same: number[]; names: string[] }>(JUDGE, PICK, `THE THING: ${thing.ar}${thing.en ? ` (${thing.en})` : ""}${thing.looks ? `\nWHAT IT LOOKS LIKE: ${thing.looks}` : ""}\n\nTHE LIST:\n${list.map((g, i) => `${i + 1}. ${g.en} | ${g.ar}`).join("\n")}`, [], PICK_SCHEMA, { maxTokens: 500 }) : null;
    const sure = near.filter(n => n.s >= 0.5).map(n => n.g), chosen = [...new Set([...(r?.same || []).map(i => list[i - 1]).filter(Boolean), ...sure])];
    const names = (Array.isArray(r?.names) ? r.names : []).map(n => plain(n)).filter(n => /[ء-ي]{3}/.test(n) && n.length <= 30);
    return { posts: chosen.flatMap(g => g.posts).slice(0, most), names: [...new Set(names)].slice(0, 5), blind: !r };
}

// --------------------------------------------------------------------------- beside the owner's picture

const FACE_SCHEMA = { type: "object", additionalProperties: false, required: ["others"], properties: { others: { type: "array", items: { type: "object", additionalProperties: false, required: ["picture", "sees", "match"], properties: { picture: { type: "integer" }, sees: { type: "string" }, match: { type: "integer", enum: [0, 1, 2, 3] } } } } } };
const FACE = `Picture 1 is a thing the owner of a shop photographed and wants to find at a supplier. Each other picture is from a supplier's post; its name tells what is sold when it shows several things. It may be photographed in use, from another side, or drawn. For EVERY other picture, in order:
- sees: at most 8 words, in English: what differs from picture 1 in shape or parts ("none" when nothing does).
- match: 3 = the same product: the same shape and parts, as far as both pictures show (another colour, brand, angle or box is still the same). 2 = the same kind of thing doing the same job, of another design. 1 = another thing for the same place. 0 = unrelated.`;
/** How each picture stands to the owner's: 3 the same, 2 the same kind, less is another thing; null where nobody looked. */
export async function beside(spend: Spend, mine: { name: string; picture: Buffer }, others: { name: string; picture: string | null }[]): Promise<(number | null)[]> {
    const one = await sheetOf([mine.picture], 300), out: (number | null)[] = others.map(() => null);
    if (!one) return out;
    const seen = (await Promise.all(others.map(async (o, i) => { const p = o.picture ? await openPicture(o.picture) : null, image = p ? await sheetOf([p], 220) : null; return image ? { i, name: o.name, image } : null; }))).filter((x): x is { i: number; name: string; image: string } => !!x);
    const parts = Array.from({ length: Math.ceil(seen.length / 6) }, (_, k) => seen.slice(k * 6, k * 6 + 6));
    await Promise.all(parts.map(async part => {
        const r = await spend.ask<{ others: { picture: number; match: number }[] }>(EYES, FACE, `Picture 1: ${mine.name}\n${part.map((t, i) => `Picture ${i + 2}: ${t.name}`).join("\n")}`, [one, ...part.map(t => t.image)], FACE_SCHEMA, { maxTokens: 700, eyes: true });
        part.forEach((t, i) => { const m = r?.others?.find(o => o.picture === i + 2) ?? (r?.others?.length === part.length ? r.others[i] : undefined); if (m) out[t.i] = m.match; });
    }));
    return out;
}
