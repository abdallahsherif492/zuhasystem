import { admin } from "@/lib/whatsapp/server";
import { adKey, makeAdProductMatcher } from "@/lib/ads/ad-report";
import { addDays } from "@/lib/ads/credit";
import { META_DAYS, ORDER_DAYS, cairoDayOf, think, type Brain, type BrainInput, type CampaignInput, type MetaDay, type ProductInput } from "@/lib/ads/brain";
import type { AdOrder, Stage } from "@/lib/ads/odds";
import { autopilotOf, costsOf, pickAutomatic, type Autopilot, type Holder, type Move } from "@/lib/ads/moves";
import { INSIGHT_FIELDS, budget, graphGet, graphPost, insightRow, type MetaAccount } from "@/lib/ads/meta-api";

/**
 * The ads report and its autopilot, on the server: pulls Meta's numbers,
 * makes the day's report (brain.ts), and changes budgets on Meta, by itself
 * from the daily run when it is switched on, or when an owner or admin
 * approves on the page. Settings, reports and every change are kept in
 * ads_autopilot, ads_reports and ads_actions (20261228).
 *
 * Only the daily run acts by itself. Refreshing the page's numbers makes a
 * new report and changes nothing.
 */

const DAY = 86_400_000;
/** Meta may still move a sale to a day this long past. */
const PULL_DAYS = 9;
const NO_ANSWER = "ميتا مردتش في الوقت المناسب.";
/** How long an undone change, or a suggestion put aside, keeps a campaign out of its hands. */
export const ASIDE_DAYS = 7;

// ------------------------------------------------------------------ settings

interface State {
    settings: Partial<Autopilot> | null; pulled_on: string | null; judged_on: string | null; acted_on: string | null;
    /** What stopped its last run: a Hold (moves.ts), "token" (it may only read), or "pull:" and what Meta said. */
    held: string | null;
}

export async function stateOf(businessId: string): Promise<State> {
    const { data, error } = await admin.from("ads_autopilot").select("settings, pulled_on, judged_on, acted_on, held").eq("business_id", businessId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as State | null) || { settings: null, pulled_on: null, judged_on: null, acted_on: null, held: null };
}
const mark = async (businessId: string, values: Partial<Omit<State, "settings">>) => {
    const { error } = await admin.from("ads_autopilot").upsert({ business_id: businessId, ...values }, { onConflict: "business_id" });
    if (error) throw new Error(error.message);
};
export async function saveSettings(businessId: string, settings: Autopilot, by: string) {
    const { error } = await admin.from("ads_autopilot").upsert({ business_id: businessId, settings, updated_by: by, updated_at: new Date().toISOString() }, { onConflict: "business_id" });
    return error?.message || null;
}

// ------------------------------------------------------------------ Meta's numbers

type Pulled = { ok: true; rows: number } | { ok: false; error: string };
/** Each ad's numbers per day for a period, and the account's campaigns, ad sets and ads, saved. */
export const pullMeta = (acc: MetaAccount, since: string, until: string): Promise<Pulled> =>
    pull(acc, since, until).catch(e => { console.error("meta not pulled", acc.business_id, e); return { ok: false, error: NO_ANSWER }; });
/** The days since the last pull, and the ones Meta may still correct; all a report needs when nothing was ever pulled. */
export async function pullLatest(acc: MetaAccount): Promise<Pulled> {
    const today = cairoDayOf(Date.now()), { data } = await admin.from("meta_ad_accounts").select("last_synced_at").eq("business_id", acc.business_id).maybeSingle();
    const usual = addDays(today, -PULL_DAYS), furthest = addDays(today, -META_DAYS), last = data?.last_synced_at ? addDays(cairoDayOf(Date.parse(data.last_synced_at)), -3) : furthest;
    return pullMeta(acc, last > usual ? usual : last < furthest ? furthest : last, today);
}

/** The period in pieces read together: ten days in one question took Meta 16 seconds and more, past what it is waited for (29 and 30 Dec 2026: no report). */
const PIECE = 3, TOGETHER = 4;
export function piecesOfDays(since: string, until: string): [string, string][] {
    const out: [string, string][] = [];
    for (let d = since; d <= until; d = addDays(d, PIECE)) { const end = addDays(d, PIECE - 1); out.push([d, end < until ? end : until]); }
    return out;
}
async function insightsOf(acc: MetaAccount, since: string, until: string): Promise<Awaited<ReturnType<typeof graphGet>>> {
    const read = ([a, z]: [string, string]) => graphGet(`act_${acc.ad_account_id}/insights`, acc.token, {
        level: "ad", time_increment: "1", fields: INSIGHT_FIELDS, limit: "500", time_range: JSON.stringify({ since: a, until: z }), action_attribution_windows: JSON.stringify(["7d_click", "1d_view"]),
    }, true), left = piecesOfDays(since, until), data: Record<string, unknown>[] = [];
    let bad: Awaited<ReturnType<typeof graphGet>> | null = null;
    await Promise.all(Array.from({ length: Math.min(TOGETHER, left.length) }, async () => { for (let p = left.shift(); p && !bad; p = left.shift()) { const r = await read(p); if (r.ok) data.push(...r.data); else bad = r; } }));
    return bad || { ok: true, data };
}

async function pull(acc: MetaAccount, since: string, until: string): Promise<Pulled> {
    const act = `act_${acc.ad_account_id}`, common = "id,name,status,effective_status";
    const [ins, campaigns, adsets, ads] = await Promise.all([
        insightsOf(acc, since, until),
        graphGet(`${act}/campaigns`, acc.token, { fields: `${common},objective,daily_budget,lifetime_budget,created_time`, limit: "500" }, true, 3000),
        graphGet(`${act}/adsets`, acc.token, { fields: `${common},campaign_id,daily_budget,lifetime_budget,created_time`, limit: "500" }, true, 5000),
        graphGet(`${act}/ads`, acc.token, { fields: `${common},adset_id,created_time`, limit: "500" }, true, 10000),
    ]);
    const failed = [ins, campaigns, adsets, ads].find(r => !r.ok);
    if (failed) return { ok: false, error: failed.error || NO_ANSWER };

    const object = (level: string, parent: string | null) => (o: Record<string, unknown>) => ({
        id: String(o.id), level, name: o.name ?? null, parent_id: parent ? o[parent] ?? null : null, status: o.status ?? null, effective_status: o.effective_status ?? null,
        objective: o.objective ?? null, daily_budget: budget(o.daily_budget), lifetime_budget: budget(o.lifetime_budget), created_time: o.created_time ?? null,
    });
    const objects = [...campaigns.data.map(object("campaign", null)), ...adsets.data.map(object("adset", "campaign_id")), ...ads.data.map(object("ad", "adset_id"))];
    const saved = await admin.rpc("ads_save_objects", { p_business: acc.business_id, p_rows: objects });
    if (saved.error) return { ok: false, error: saved.error.message };
    const rows = ins.data.map(r => insightRow(acc.business_id, r));
    for (let i = 0; i < rows.length; i += 500) {
        const { error } = await admin.rpc("ads_save_insights", { p_business: acc.business_id, p_rows: rows.slice(i, i + 500) });
        if (error) return { ok: false, error: error.message };
    }
    await admin.from("meta_ad_accounts").update({ last_synced_at: new Date().toISOString() }).eq("business_id", acc.business_id);
    return { ok: true, rows: rows.length };
}

// ------------------------------------------------------------------ the report

type RawOrder = [placed: number, confirmed: number | null, sent: number | null, ended: number | null, stage: Stage, amount: number, cost: number, ship: number, deposit: 0 | 1, chat: 0 | 1, courier: string | null, campaign: string | null, items: [string, number][] | null];
interface RawRest {
    days: [campaign: string, date: string, spend: number, impressions: number, reach: number, clicks: number, landing: number, carts: number, checkouts: number, purchases: number, messages: number][];
    ads: [id: string, name: string | null, adset: string | null, campaign: string, spend: number, s14: number | null, i14: number | null, c14: number | null, p14: number | null, m14: number | null, status: string | null][];
    campaigns: [id: string, name: string | null, objective: string | null, status: string | null, budget: number | null, created: string | null][];
    adsets: [id: string, campaign: string, budget: number][];
    products: [id: string, name: string, skus: string[] | null, price: number | null, cost: number | null, wrong: [price: number, cost: number][] | null][];
    links: [key: string, product: string | null][];
    changed: Record<string, string>;
    packing: number | null;
}

const orderOf = (r: RawOrder, i: number): AdOrder => {
    const [placed, confirmed, sent, ended, stage, amount, cost, ship, deposit, chat, courier, campaign, items] = r;
    const at = (m: number | null) => (m === null ? null : m * 60_000), total = (items || []).reduce((a, x) => a + x[1], 0);
    return {
        id: String(i), created: placed * 60_000, day: cairoDayOf(placed * 60_000), stage,
        // An open order with no time on record for the step it is on: when its status last changed.
        confirmed: at(confirmed ?? (stage === "P" ? ended ?? placed : null)), shipped: at(sent ?? (stage === "S" ? ended ?? placed : null)),
        ended: stage === "D" || stage === "R" || stage === "X" ? at(ended ?? placed) : null,
        amount, cost, ship, deposit: !!deposit, chat: !!chat, courier, campaign,
        items: (items || []).map(([id, worth]) => [id, total > 0 ? worth / total : 1 / items!.length]),
    };
};

/** The code a product goes by: what its variants' codes start with (PW2-Pink, PW2-Blue: PW2), when that reads like one. */
const codeOf = (skus: string[] | null) => { const base = skus?.[0]?.split("-")[0].trim() || ""; return /[a-z].*\d/i.test(base) ? base.toUpperCase() : skus?.[0] || null; };

/** What brain.ts takes, from what the database gives (exported for tests). */
export function inputOf(orders: RawOrder[], rest: RawRest, autopilot: Autopilot, now: number): BrainInput {
    const products: ProductInput[] = rest.products.map(([id, name, skus, price, cost, wrong]) => ({
        id, name, sku: codeOf(skus), price, cost, wrong: wrong?.length ? { price: Number(wrong[0][0]), cost: Number(wrong[0][1]) } : null,
    }));
    // The product an ad sells: a link set by hand on its name (or its ad set's, its campaign's), then a product's name or code in those names.
    const match = makeAdProductMatcher(rest.products.map(([id, name, skus]) => ({ id, name, skus: skus || [] })));
    const links = new Map(rest.links), nameOf = new Map(rest.campaigns.map(c => [c[0], c[1]]));
    const soldBy = (names: (string | null | undefined)[]) => {
        for (const n of names) if (n && links.has(adKey(n))) return links.get(adKey(n)) ?? null;
        for (const n of names) { const p = n ? match(n) : null; if (p) return p.id; }
        return null;
    };
    const share = new Map<string, Map<string, number>>();
    for (const [, name, adset, campaign, spend] of rest.ads) {
        const p = soldBy([name, adset, nameOf.get(campaign)]);
        if (!p) continue;
        const m = share.get(campaign) || new Map<string, number>();
        m.set(p, (m.get(p) || 0) + Math.max(1, spend)); share.set(campaign, m);
    }
    /** The product nearly all of a campaign's money goes to; none for a catalog. */
    const productOf = (id: string) => {
        const m = [...(share.get(id) || [])].sort((a, b) => b[1] - a[1]), all = m.reduce((a, x) => a + x[1], 0);
        return m.length && m[0][1] >= 0.9 * all ? m[0][0] : m.length ? null : soldBy([nameOf.get(id)]);
    };
    const campaigns = new Map<string, CampaignInput>();
    for (const [id, name, objective, status, daily, created] of rest.campaigns) {
        const sets: Holder[] = rest.adsets.filter(s => s[1] === id).map(s => ({ id: s[0], level: "adset", budget: Number(s[2]) }));
        campaigns.set(id, {
            id, name: name || id, product: productOf(id), chat: /MESSAGES|ENGAGEMENT/.test(objective || "") || /\bmsg\b|message/i.test(name || ""),
            active: status === "ACTIVE", created, holders: daily ? [{ id, level: "campaign", budget: Number(daily) }] : sets, days: new Map<string, MetaDay>(), ads: [],
            changedAt: rest.changed[id] ? Date.parse(rest.changed[id]) : null,
        });
    }
    for (const [campaign, date, spend, impressions, reach, clicks, landing, carts, checkouts, purchases, messages] of rest.days)
        campaigns.get(campaign)?.days.set(date, { spend: Number(spend), impressions, reach, clicks, landing, carts, checkouts, purchases: Number(purchases), conversations: messages });
    for (const [id, name, , campaign, , s14, i14, c14, p14, m14, status] of rest.ads)
        if (s14) campaigns.get(campaign)?.ads.push({ id, name: name || id, active: status === "ACTIVE", spend: Number(s14), impressions: i14 || 0, clicks: c14 || 0, purchases: Number(p14 || 0), conversations: m14 || 0 });
    return { now, orders: orders.map(orderOf), campaigns: [...campaigns.values()], products, costs: costsOf(autopilot, Number(rest.packing) || 0), autopilot };
}

/** Makes today's report from what is saved, and keeps it (one a day, for two months). */
export async function makeReport(businessId: string, by: string | null): Promise<{ brain: Brain; autopilot: Autopilot }> {
    const now = Date.now(), today = cairoDayOf(now);
    const autopilot = autopilotOf((await stateOf(businessId)).settings);
    const [orders, rest] = await Promise.all([
        admin.rpc("ads_brain_orders", { p_business: businessId, p_since: addDays(today, -ORDER_DAYS) }),
        admin.rpc("ads_brain_rest", { p_business: businessId, p_since: addDays(today, -META_DAYS) }),
    ]);
    const error = orders.error || rest.error;
    if (error) throw new Error(error.message);
    const brain = think(inputOf(orders.data as RawOrder[], rest.data as RawRest, autopilot, now));
    const saved = await admin.from("ads_reports").upsert({ business_id: businessId, day: today, made_at: brain.at, made_by: by, report: brain }, { onConflict: "business_id,day" });
    if (saved.error) throw new Error(saved.error.message);
    await admin.from("ads_reports").delete().eq("business_id", businessId).lt("day", addDays(today, -60));
    return { brain, autopilot };
}

/** Today's report; yesterday's numbers are too old to change a budget on. */
export async function reportOf(businessId: string): Promise<{ day: string; brain: Brain } | null> {
    const { data } = await admin.from("ads_reports").select("day, report").eq("business_id", businessId).order("day", { ascending: false }).limit(1).maybeSingle();
    return data ? { day: data.day as string, brain: data.report as Brain } : null;
}

// ------------------------------------------------------------------ changing budgets on Meta

export type Change = { id: string; level: "campaign" | "adset"; from: number; to: number };
export interface Done { campaign: string; ok: boolean; /** Why not, for people. */ error?: string }

const setBudget = (acc: MetaAccount, id: string, v: number) => graphPost(id, acc.token, { daily_budget: String(Math.round(v * 100)) });
const remember = (businessId: string, id: string, values: Record<string, unknown>) => admin.from("meta_ad_objects").update(values).eq("business_id", businessId).eq("id", id);

/** New daily budgets, all or none: when one is refused, the ones before it go back. */
export async function setBudgets(acc: MetaAccount, sets: Change[]): Promise<string | null> {
    for (let i = 0; i < sets.length; i++) {
        const r = await setBudget(acc, sets[i].id, sets[i].to);
        if (r.ok) continue;
        for (const s of sets.slice(0, i)) await setBudget(acc, s.id, s.from);
        return r.error || "ميتا رفضت التعديل.";
    }
    return null;
}
/** A campaign, or one ad: on or stopped. */
export async function setRunning(acc: MetaAccount, campaign: string, on: boolean): Promise<string | null> {
    const r = await graphPost(campaign, acc.token, { status: on ? "ACTIVE" : "PAUSED" });
    return r.ok ? null : r.error || "ميتا رفضت التعديل.";
}
/**
 * Logs a change made on Meta, then notes what is there now. One that could not
 * be logged is not noted either, so the next pull logs it as made on Meta.
 */
export async function record(acc: MetaAccount, action: Record<string, unknown>, sets: Change[], running: boolean | null, /** One ad of it, not all of it. */ ad?: string): Promise<string | null> {
    const row = { id: crypto.randomUUID() as string, business_id: acc.business_id, ...action };
    let { error } = await admin.from("ads_actions").insert(row);
    if (error) ({ error } = await admin.from("ads_actions").insert(row));
    if (error) { console.error("ads change not logged", action.campaign_id, error.message); return null; }
    if (ad) { const status = running ? "ACTIVE" : "PAUSED"; await remember(acc.business_id, ad, { status, effective_status: status }); return row.id; }
    if (running === null) { for (const s of sets) await remember(acc.business_id, s.id, { daily_budget: s.to }); return row.id; }
    const status = running ? "ACTIVE" : "PAUSED";
    await remember(acc.business_id, String(action.campaign_id), { status, effective_status: status });
    for (const s of sets) if (s.level === "adset") await remember(acc.business_id, s.id, { effective_status: running ? "ACTIVE" : "CAMPAIGN_PAUSED" });
    return row.id;
}
export const NO_REPLY = "ميتا مردتش على الكامبين ده.";
/** A campaign's status and the budgets of what holds its money, as they are on Meta now; null: Meta did not answer. */
export async function onMeta(acc: MetaAccount, campaign: string, holders: { id: string }[]): Promise<{ status: string | undefined; budgets: Map<string, number> } | null> {
    const ids = [campaign, ...holders.map(h => h.id).filter(id => id !== campaign)];
    const all = await Promise.all(ids.map(id => graphGet(id, acc.token, { fields: "id,status,daily_budget" }).catch(() => null)));
    if (all.some(r => !r?.ok)) return null;
    const got = all.map(r => r!.data[0] as { status?: string; daily_budget?: string });
    return { status: got[0].status, budgets: new Map(ids.map((id, i) => [id, budget(got[i].daily_budget) ?? 0])) };
}
export const isAt = (budgets: Map<string, number>, id: string, v: number) => Math.abs((budgets.get(id) ?? 0) - v) <= 1;

/** One change. Meta is read first: a campaign someone has changed since the report is left alone. */
async function carryOut(acc: MetaAccount, m: Move, brain: Brain, mode: "auto" | "approved", by: string | null): Promise<Done> {
    const no = (error: string): Done => ({ campaign: m.campaign, ok: false, error });
    const there = await onMeta(acc, m.campaign, m.holders);
    if (!there) return no(NO_REPLY);
    if (there.status !== "ACTIVE") return no("الكامبين واقف على ميتا بالفعل.");
    if (m.holders.some(h => !isAt(there.budgets, h.id, h.from))) return no("ميزانيته اتغيرت على ميتا بعد التقرير. حدّث الأرقام الأول.");

    const error = m.kind === "pause" ? await setRunning(acc, m.campaign, false) : await setBudgets(acc, m.holders);
    if (error) return no(error);
    const row = brain.campaigns.find(c => c.id === m.campaign);
    await record(acc, {
        campaign_id: m.campaign, campaign_name: row?.name || null, kind: m.kind, mode, by_email: by, from_budget: m.from, to_budget: m.to, holders: m.holders,
        why: row ? { lose: row.lose, grow: row.grow, cost: row.cost, worth: row.worth, perDay: row.perDay, gain: Math.round(m.gain), style: brain.style } : null,
    }, m.holders, m.kind === "pause" ? false : null);
    return { campaign: m.campaign, ok: true };
}

/** Several changes, three at a time. A refused token stops the rest. */
export async function carryOutAll(acc: MetaAccount, moves: Move[], brain: Brain, mode: "auto" | "approved", by: string | null): Promise<Done[]> {
    const out: Done[] = [];
    for (let i = 0; i < moves.length; i += 3) {
        const some = await Promise.all(moves.slice(i, i + 3).map(m => carryOut(acc, m, brain, mode, by)));
        out.push(...some);
        const refused = some.find(d => d.error && /التوكن/.test(d.error));
        if (refused) { out.push(...moves.slice(i + 3).map(m => ({ campaign: m.campaign, ok: false, error: refused.error }))); break; }
    }
    return out;
}

/** Puts back what a change changed, and leaves the campaign alone for a week. */
export async function undo(acc: MetaAccount, actionId: string, by: string): Promise<string | null> {
    const { data: a } = await admin.from("ads_actions").select("*").eq("id", actionId).eq("business_id", acc.business_id).maybeSingle();
    if (!a || !["grow", "cut", "pause", "start", "ad_off", "ad_on"].includes(a.kind)) return "التعديل ده مش موجود.";
    if (a.undone_at) return "التعديل ده اترجع قبل كده.";
    const { data: later } = await admin.from("ads_actions").select("id").eq("business_id", acc.business_id).eq("campaign_id", a.campaign_id).gt("at", a.at).limit(1);
    if (later?.length) return "الكامبين ده اتعدّل تاني بعدها، فمينفعش نرجّع القديم.";
    // Turned on or stopped: the campaign itself, or one ad of it. Else its budgets.
    const made = a.holders as Change[], ad = a.kind === "ad_off" || a.kind === "ad_on" ? made[0]?.id : null, turned = a.kind === "pause" || a.kind === "ad_off" ? false : a.kind === "start" || a.kind === "ad_on" ? true : null, back = ad ? [] : made.map(h => ({ ...h, from: h.to, to: h.from }));
    const there = await onMeta(acc, ad || a.campaign_id, turned === null ? made : []);
    if (!there) return NO_REPLY;
    if (turned === null ? made.some(h => !isAt(there.budgets, h.id, h.to)) : (there.status === "ACTIVE") !== turned) return "حد غيّره على ميتا بعدها، فمينفعش نرجّع القديم.";
    const error = turned === null ? await setBudgets(acc, back) : await setRunning(acc, ad || a.campaign_id, !turned);
    if (error) return error;
    const now = new Date();
    await admin.from("ads_actions").update({ undone_at: now.toISOString(), undone_by: by }).eq("id", actionId);
    await record(acc, { campaign_id: a.campaign_id, campaign_name: a.campaign_name, kind: "undo", mode: "approved", by_email: by, from_budget: a.to_budget, to_budget: a.from_budget, holders: ad ? made : back }, back, turned === null ? null : !turned, ad || undefined);
    // One ad put back says nothing of the campaign's budget.
    if (!ad) await aside(acc.business_id, a.campaign_id, new Date(now.getTime() + ASIDE_DAYS * DAY).toISOString(), by);
    return null;
}

/** Keeps a campaign out of its hands until a time (null: for good), or gives it back (undefined). */
export async function aside(businessId: string, campaign: string, until: string | null | undefined, by: string) {
    const a = autopilotOf((await stateOf(businessId)).settings), keep = { ...a.keep };
    // Times gone by are dropped on the way.
    for (const [id, t] of Object.entries(keep)) if (t && Date.parse(t) < Date.now()) delete keep[id];
    if (until === undefined) delete keep[campaign]; else keep[campaign] = until;
    return saveSettings(businessId, { ...a, keep }, by);
}

// ------------------------------------------------------------------ the daily run

/**
 * One business's day, a step at a time: pull, judge, act. Each step is marked
 * when done, so a run cut short is carried on by the next (every ten minutes,
 * 20261228), and nothing is done twice.
 */
async function dailyFor(acc: MetaAccount, started: number): Promise<string> {
    const id = acc.business_id, today = cairoDayOf(Date.now()), late = () => Date.now() - started > 25_000;
    const state = await stateOf(id);
    if (state.acted_on === today) return "done";
    if (state.pulled_on !== today) {
        const r = await pullLatest(acc);
        if (!r.ok) { await mark(id, { held: `pull:${r.error}` }); return `not pulled: ${r.error}`; }
        await mark(id, { pulled_on: today });
        if (late()) return "pulled";
    }
    if (state.judged_on !== today) {
        await makeReport(id, null);
        await mark(id, { judged_on: today });
        if (late()) return "judged";
    }
    const report = await reportOf(id), a = autopilotOf((await stateOf(id)).settings);
    if (!report || report.day !== today) return "no report";
    // Whoever marks the day first acts on it.
    const { data: mine, error } = await admin.from("ads_autopilot").update({ acted_on: today, held: null }).eq("business_id", id).or(`acted_on.is.null,acted_on.neq.${today}`).select("business_id");
    if (error || !mine?.length) return "already acted";
    if (!a.on) return "off";
    if (report.brain.hold) { await mark(id, { held: report.brain.hold }); return `held: ${report.brain.hold}`; }
    const moves = pickAutomatic(report.brain.moves, a, report.brain.running);
    const done = await carryOutAll(acc, moves, report.brain, "auto", null);
    if (done.some(d => d.error && /التوكن/.test(d.error))) await mark(id, { held: "token" });
    return `changed ${done.filter(d => d.ok).length} of ${moves.length}`;
}

export async function runAdsDaily() {
    const started = Date.now();
    const { data: accounts, error } = await admin.from("meta_ad_accounts").select("business_id, ad_account_id, token, currency");
    if (error) return { error: error.message };
    const out: Record<string, string> = {};
    for (const acc of (accounts || []) as MetaAccount[]) {
        if (Date.now() - started > 35_000) break;
        try { out[acc.business_id] = await dailyFor(acc, started); }
        catch (e) { console.error("ads daily", acc.business_id, e); out[acc.business_id] = `failed: ${e instanceof Error ? e.message : e}`; }
    }
    return out;
}
