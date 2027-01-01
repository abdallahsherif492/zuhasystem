import { cairoDayOf } from "@/lib/ads/brain";
import { admin, businessOf } from "@/lib/whatsapp/server";
import type { Board, BoardProduct, Channel, Cheaper, RunNote, Status, Trial } from "./board";
import type { Facts } from "./rate";
import { finderSettingsOf } from "./settings";

/** Reads what «منتجات جديدة» shows. Server only; the route checks who is asking. */

export const COLS = "id, name, name_en, niche, seen, photos, offers, cost, price, rating, section, parts:detail->parts, adds:detail->adds, chance:detail->chance, base:detail->base, reasons:detail->reasons, doubts:detail->doubts, like:detail->like, times, first_at, last_at, status, status_at, status_note, later_until, steps, kit, made_product_id";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const shown = (r: any, trial: Trial | null = null): BoardProduct => ({
    id: r.id, name: r.name, en: r.name_en || r.seen?.en || "", niche: r.niche, seen: r.seen, photos: r.photos || [], offers: r.offers || [], cost: r.cost === null ? null : Number(r.cost), price: r.price === null ? null : Number(r.price),
    rating: r.rating, section: r.section, parts: r.parts || { fit: 0, money: 0, demand: 0, taste: 0 }, adds: r.adds ?? null, chance: r.chance || 0, base: r.base || 0.17,
    reasons: r.reasons || [], doubts: r.doubts || [], like: r.like || null, times: r.times, firstAt: r.first_at, lastAt: r.last_at,
    status: r.status, statusAt: r.status_at, note: r.status_note, laterUntil: r.later_until, steps: r.steps || [], kit: r.kit || null, madeProductId: r.made_product_id, trial,
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const runOf = (r: any): RunNote | null => r ? { id: r.id, step: r.step, counts: r.counts || {}, errors: r.errors || [], startedAt: r.started_at, doneAt: r.done_at } : null;
export const lastRun = (b: string) => admin.from("finder_runs").select("id, step, counts, errors, started_at, done_at").eq("business_id", b).order("started_at", { ascending: false }).limit(1).maybeSingle();
export async function factsOf(b: string): Promise<Facts> {
    const { data } = await admin.rpc("finder_facts", { p_business: b });
    const f = (data || { bands: [] }) as { bands: Facts["bands"]; spend: number | null; incoming: number | null };
    return { bands: f.bands || [], ad: f.spend && f.incoming && f.incoming >= 100 ? Math.round(f.spend * 1.14 / f.incoming) : 65 };
}

/** The whole page in one read. */
export async function boardOf(b: string): Promise<Board | { error: string }> {
    const now = new Date().toISOString(), days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const base = () => admin.from("finder_products").select("id", { count: "exact", head: true }).eq("business_id", b);
    const [run, fresh, trying, trials, cheaper, facts, channels, biz, later, refused, rest, said] = await Promise.all([
        lastRun(b),
        admin.from("finder_products").select(COLS).eq("business_id", b).neq("section", "rest").or(`status.eq.new,and(status.eq.later,later_until.lt.${now})`).gte("last_at", days(10)).order("rating", { ascending: false }).order("id").limit(240),
        admin.from("finder_products").select(COLS).eq("business_id", b).in("status", ["try", "made"]).order("status_at", { ascending: false }).limit(60),
        admin.rpc("finder_trials", { p_business: b }),
        admin.rpc("finder_cheaper", { p_business: b }),
        factsOf(b),
        admin.rpc("finder_channel_use", { p_business: b }),
        businessOf(b),
        base().eq("status", "later"), base().eq("status", "no"), base().eq("status", "new").eq("section", "rest").neq("photos", "{}").gte("last_at", days(10)),
        admin.from("finder_products").select("id, status, status_at").eq("business_id", b).in("status", ["try", "later", "no"]).gte("status_at", days(1)).limit(100),
    ]);
    // Before 20261231 there is nothing to show yet.
    if (fresh.error) return { error: /finder_|schema cache/i.test(fresh.error.message) ? "شغّل supabase/migrations/20261231_new_products.sql الأول." : fresh.error.message };
    const today = cairoDayOf(Date.now()), results = new Map(((trials.data || []) as (Trial & { id: string })[]).map(t => [t.id, t]));
    return {
        run: runOf(run.data), products: (fresh.data || []).map(r => shown(r)), trying: (trying.data || []).map(r => shown(r, results.get(r.id) || null)),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        cheaper: ((cheaper.data || []) as any[]).map((c): Cheaper => ({ ref: c.ref, name: String(c.name).split("|")[0].trim(), sku: c.skus?.[0] || null, image: c.image, cost: Number(c.cost), offer: Number(c.offer), vendor: c.vendor, url: c.url, pack: c.pack || "", at: c.at, last30: c.last30, also: c.also })),
        counts: { later: later.count || 0, no: refused.count || 0, rest: rest.count || 0 }, today: (said.data || []).filter(r => cairoDayOf(Date.parse(r.status_at)) === today).map(r => ({ id: r.id as string, status: r.status as Status })), facts, settings: finderSettingsOf(biz?.theme_config),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        channels: ((channels.data || []) as any[]).map((c): Channel => ({ username: c.username, vendor: c.vendor, enabled: c.enabled, readAt: c.read_at, posts: c.posts, kept: c.kept, taken: c.taken })),
    };
}
