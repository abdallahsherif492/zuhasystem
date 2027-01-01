import { admin, businessOf } from "@/lib/whatsapp/server";
import { logRun } from "@/lib/ai/openrouter";
import { JUDGE, NO_CREDIT, Spend } from "./ask";
import { KIT_PROMPT, KIT_SCHEMA, type Kit } from "./look";
import type { Seen } from "./niches";
import { ownList, shortName } from "./own";
import { openPicture, sheetOf } from "./photos";
import { WON } from "./rate";

/** The words to sell a product with, written once the owner says «نجرّبه»: a free code, the description, three ad openings. */

/** The first free number after the letters: «RR3». */
export function codeOf(letters: string, taken: Set<string>): string {
    const l = (letters.toUpperCase().replace(/[^A-Z]/g, "") || "Z").slice(0, 3);
    for (let i = 2; i < 200; i++) if (!taken.has(`${l}${i}`.toLowerCase())) return `${l}${i}`;
    return `${l}${Date.now() % 1000}`;
}

export async function writeKit(businessId: string, id: string): Promise<Kit | { error: string }> {
    const { data: p } = await admin.from("finder_products").select("id, name, price, photos, seen, code:detail->>code, text:detail->>text, kit").eq("business_id", businessId).eq("id", id).maybeSingle();
    if (!p) return { error: "المنتج ده مش موجود." };
    if (p.kit) return p.kit as Kit;
    const [own, { data: kits }, { data: variants }, biz] = await Promise.all([
        ownList(businessId),
        admin.from("finder_products").select("kit->>code").eq("business_id", businessId).not("kit", "is", null).limit(1000),
        admin.from("variants").select("sku").eq("business_id", businessId).not("sku", "is", null).limit(3000),
        businessOf(businessId),
    ]);
    const taken = new Set([...own.flatMap(o => o.skus), ...(kits || []).map(k => (k as { code: string | null }).code || ""), ...(variants || []).map(v => String(v.sku))].map(s => s.trim().toLowerCase()).filter(Boolean));
    const top = own.filter(o => o.active && o.skus.length && (o.sold?.last30 || 0) > 0).sort((a, c) => (c.sold!.last30 - a.sold!.last30) || Number(WON(c.sold)) - Number(WON(a.sold))).slice(0, 24);
    const pic = (p.photos as string[])[0] ? await openPicture((p.photos as string[])[0]) : null, sheet = pic ? await sheetOf([pic]) : null, spend = new Spend(0.05), seen = p.seen as Seen;
    const k = await spend.ask<Omit<Kit, "code"> & { letters: string }>(JUDGE, KIT_PROMPT.replace("«زُهى»", `«${biz?.name || "المتجر"}»`),
        `Product: ${p.name} (${seen.en})\nSelling price: ${p.price ?? "unknown"} EGP\nSupplier's text:\n${p.text || ""}\n\nThe shop's list (code: name):\n${top.map(o => `${o.skus[0]}: ${shortName(o)}`).join("\n")}`,
        sheet ? [sheet] : [], KIT_SCHEMA, { maxTokens: 1200, temperature: 0.4 });
    await logRun({ businessId, kind: "product_finder", model: spend.model || JUDGE, inputTokens: spend.tokensIn, outputTokens: spend.tokensOut, cost: spend.cost, ok: !!k, error: spend.last || null, summary: `kit: ${p.name}`.slice(0, 80) });
    if (!k) return { error: spend.last === NO_CREDIT ? NO_CREDIT : "الوصف ماتكتبش دلوقتي، جرّب تاني كمان شوية." };
    const pair = top.find(o => o.skus.some(s => s.toLowerCase() === k.pair.trim().toLowerCase()))?.skus[0] || "";
    const kit: Kit = { en: k.en, /* The code it was sent to the group with, when it was. */ code: p.code || codeOf(k.letters.slice(0, 2), taken), line: k.line, about: k.about, points: k.points.slice(0, 5), uses: k.uses, hooks: k.hooks.slice(0, 3), pair, pair_why: pair ? k.pair_why : "" };
    await admin.from("finder_products").update({ kit }).eq("id", id);
    return kit;
}
