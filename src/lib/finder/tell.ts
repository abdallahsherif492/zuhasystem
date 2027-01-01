import { admin } from "@/lib/whatsapp/server";
import { SITE_URL } from "@/lib/whatsapp/templates";
import { localPhone, tellTeam } from "@/lib/whatsapp/tell-team";
import { savingOf } from "./board";
import { finderSettingsOf } from "./settings";

/** After a run: the best new ones, eight at the most, and the best cheaper supplier it met, in one message with a link. Nothing good enough: no message. */
const MOST = 8;
export const FINDER_PAGE = `${SITE_URL}/new-products`;
interface Row { id: string; name: string; rating: number; section: string; look: number | null; cost: number | null; price: number | null; detail: { reasons?: string[]; money?: { left: number } | null } | null }
const egp = (n: number | null) => n ? `${Math.round(n).toLocaleString("en-US")} ج` : "";

export interface Saving { name: string; cost: number; offer: number; vendor: string; month: number }
const savingLine = (s: Saving) => `${s.name} لقيناه بـ ${Math.round(s.offer)} بدل ${Math.round(s.cost)} عند ${s.vendor}`;

export function finderText(rows: Row[], waiting: number, saving: Saving | null = null): string {
    return [
        rows.length ? `🆕 *${rows.length === 1 ? "منتج جديد يستاهل تبص عليه" : `أحسن ${rows.length} منتجات جديدة النهارده`}*` : "",
        ...rows.map((r, i) => [`*${i + 1}) ${r.name}* ⭐ ${r.rating}`, [r.cost ? `هتشتريه ${egp(r.cost)}` : "السعر: اسأل المورد", r.price ? `وتبيعه ${egp(r.price)}` : ""].filter(Boolean).join(" "), (r.detail?.reasons?.find(x => /\d/.test(x)) ?? r.detail?.reasons?.[0]) || ""].filter(Boolean).join("\n")),
        waiting > rows.length ? `و${waiting - rows.length} كمان مستنيين قرارك.` : "",
        saving ? `💰 ${savingLine(saving)}${saving.month >= 100 ? `، حوالي ${egp(saving.month)} توفير في الشهر` : ""}.` : "",
        rows.length ? FINDER_PAGE : `${FINDER_PAGE}?tab=savings`,
    ].filter(Boolean).join("\n\n");
}

/** When the owners were last told something, a day back at the most: a run started by hand, or one whose message could not go, is told by the next. */
async function lastTold(businessId: string): Promise<string> {
    const { data } = await admin.from("finder_runs").select("done_at").eq("business_id", businessId).gt("counts->>told", "0").order("done_at", { ascending: false, nullsFirst: false }).limit(1);
    return new Date(Math.max(Date.now() - 86_400_000, Date.parse(data?.[0]?.done_at || "") || 0)).toISOString();
}

/** Of the posts read since then: the one that saves most on something the shop already buys. Told once. */
async function bestSaving(businessId: string, runId: string, since: string): Promise<Saving | null> {
    const [{ data: read }, { data: cheaper }] = await Promise.all([
        admin.from("finder_posts").select("url").eq("business_id", businessId).or(`run_id.eq.${runId},created_at.gt.${since}`).not("own_ref", "is", null).limit(400),
        admin.rpc("finder_cheaper", { p_business: businessId }),
    ]);
    const urls = new Set((read || []).map(p => p.url as string)), c = ((cheaper || []) as { name: string; skus: string[] | null; cost: number; offer: number; vendor: string; url: string; last30: number }[]).find(x => urls.has(x.url));
    return c ? { name: c.skus?.[0] || String(c.name).split("|")[0].trim(), cost: Number(c.cost), offer: Number(c.offer), vendor: c.vendor, month: savingOf({ cost: Number(c.cost), offer: Number(c.offer), last30: c.last30 || 0 }) } : null;
}

export async function tellOwners(businessId: string, themeConfig: unknown, runId: string): Promise<number> {
    const f = finderSettingsOf(themeConfig);
    const readers = [...new Map(f.members.filter(m => m.phone.replace(/\D/g, "").length >= 10).map(m => [localPhone(m.phone), m])).values()];
    if (!f.tell || !readers.length) return 0;
    const since = await lastTold(businessId);
    const [{ data }, { count }, saving] = await Promise.all([
        admin.from("finder_products").select("id, name, rating, section, look:seen->look, cost, price, detail").eq("business_id", businessId).or(`run_id.eq.${runId},first_at.gt.${since}`).eq("status", "new").is("told_at", null).neq("section", "rest").order("rating", { ascending: false }).limit(60),
        admin.from("finder_products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "new").neq("section", "rest").gte("last_at", new Date(Date.now() - 10 * 86_400_000).toISOString()),
        bestSaving(businessId, runId, since),
    ]);
    // By the rating the owner asked for, and what looks good a little under it; what goes with an order comes after what carries its own ad.
    const rows = ((data || []) as unknown as Row[]).filter(r => r.rating >= f.tell_from - ((r.look ?? 0) >= 2 ? 6 : 0)).sort((a, c) => Number(a.section === "extra") - Number(c.section === "extra") || c.rating - a.rating).slice(0, MOST);
    if (!rows.length && (saving?.month || 0) < 300) return 0;
    const line = rows.map(r => `${r.name} (تقييم ${r.rating}${r.cost ? `، بـ ${Math.round(r.cost)} ج` : ""})`).concat(saving ? [`💰 ${savingLine(saving)}`] : []).join(" — ").slice(0, 600);
    const sent = await tellTeam(businessId, readers, { text: finderText(rows, count || rows.length, saving), templates: ["team_new_products"], params: r => [r.name || "فندم", line], kind: "new_products", payload: { ids: rows.map(r => r.id) } });
    if (sent.length && rows.length) await admin.from("finder_products").update({ told_at: new Date().toISOString() }).in("id", rows.map(r => r.id));
    return sent.length;
}
