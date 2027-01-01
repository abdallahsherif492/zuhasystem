import { admin } from "@/lib/whatsapp/server";
import { codesOf } from "@/lib/launch/store";
import { channelOf, lettersOf, sizesIn, titled, vendorName, type GroupDraft } from "./group";
import { codeOf } from "./kit";
import type { Kit } from "./look";
import { ownList } from "./own";
import { asJpeg, openPicture } from "./photos";
import { factsOf } from "./page-data";
import { priceOf, type Offer } from "./rate";
import { postNow } from "./telegram";

/** A new product ready for the team's group: its message, and its pictures as the supplier posted them. Server only. */

interface Row { name: string; name_en: string | null; cost: number | null; price: number | null; offers: Offer[]; photos: string[]; kit: Kit | null; code: string | null; text: string | null; links: string[] | null }
const read = async (b: string, id: string) => (await admin.from("finder_products").select("name, name_en, cost, price, offers, photos, kit, code:detail->>code, text:detail->>text, links:detail->photos").eq("business_id", b).eq("id", id).maybeSingle()).data as unknown as Row | null;
const postOf = async (o: Offer | undefined) => { const m = o && channelOf(o.url); return m ? await postNow(m[1], o.vendor, Number(m[2])).catch(() => null) : null; };

/** `at`: which of its suppliers, the cheapest first. */
export async function groupOf(b: string, id: string, at: number): Promise<GroupDraft | { error: string }> {
    const p = await read(b, id);
    if (!p) return { error: "المنتج ده مش موجود." };
    const o = p.offers[at] ?? p.offers[0], [post, own, facts] = await Promise.all([postOf(o), ownList(b), factsOf(b)]);
    const en = p.kit?.en || titled(p.name_en || "New Product"), text = post?.text || (at ? "" : p.text || ""), k = p.cost && p.price && p.cost !== o?.cost ? null : p.price, sizes = sizesIn(text);
    let code = p.kit?.code || p.code || "";
    if (!code) {
        code = codeOf(lettersOf(en), await codesOf(b));
        // Kept, so that it is the same the next time and nobody else gets it.
        const { data: now } = await admin.from("finder_products").select("detail").eq("business_id", b).eq("id", id).maybeSingle();
        if (now) await admin.from("finder_products").update({ detail: { ...(now.detail as object), code } }).eq("business_id", b).eq("id", id);
    }
    // The size that the product's own price was worked out for keeps it.
    return { title: `${en} ${code}`, code, vendor: vendorName(o), sizes: sizes.map(s => ({ name: s.name, price: s.cost === p.cost && k ? k : priceOf(s.cost, own, facts).price })), text, fresh: !!post };
}

/** The pictures as they were posted, as JPG files. A post that is gone: the copies that were kept. */
export async function picturesOf(b: string, id: string, at: number): Promise<{ pictures: { name: string; data: string }[] } | { error: string }> {
    const p = await read(b, id);
    if (!p) return { error: "المنتج ده مش موجود." };
    const post = await postOf(p.offers[at] ?? p.offers[0]), from = [post?.photos, at ? undefined : p.links ?? undefined, p.photos].filter((x): x is string[] => !!x?.length);
    for (const list of from) {
        const files = (await Promise.all(list.slice(0, 12).map(async u => { const x = await openPicture(u); return x ? await asJpeg(x) : null; }))).filter((x): x is Buffer => !!x);
        if (files.length) { const code = p.kit?.code || p.code || "product"; return { pictures: files.map((f, i) => ({ name: `${code}-${i + 1}.jpg`, data: f.toString("base64") })) }; }
    }
    return { error: "الصور مافتحتش دلوقتي. افتح بوست المورد من لينك تيليجرام." };
}
