import { admin } from "@/lib/whatsapp/server";
import { graphGet, type MetaAccount } from "@/lib/ads/meta-api";
import { budgetOf, type Holder } from "@/lib/ads/moves";
import { NO_REPLY, onMeta, record, setBudgets, setRunning, type Change } from "./autopilot";

/**
 * What the owner orders on their ads by name, whatever today's report thinks: stop or turn on a campaign or one ad, or set its budget.
 * Meta is read first, every change is written down with who asked for it, and each can be put back (autopilot.ts, `undo`).
 */

export type Hand = { ok: true; say: string; /** The change in the log, to put it back. */ id: string | null } | { ok: false; error: string };
interface Obj { id: string; name: string | null; parent_id: string | null; status: string | null; effective_status: string | null; daily_budget: number | null; lifetime_budget: number | null }
const COLS = "id, name, parent_id, status, effective_status, daily_budget, lifetime_budget", no = (error: string): Hand => ({ ok: false, error }), egp = (v: number) => Math.round(v).toLocaleString("en-US");
const objects = () => admin.from("meta_ad_objects").select(COLS);
async function campaignOf(acc: MetaAccount, id: string): Promise<{ c: Obj; holders: Holder[]; total: boolean } | null> {
    const [{ data: c }, { data: s }] = await Promise.all([objects().eq("business_id", acc.business_id).eq("level", "campaign").eq("id", id).maybeSingle(), objects().eq("business_id", acc.business_id).eq("level", "adset").eq("parent_id", id).not("effective_status", "in", '("DELETED","ARCHIVED")')]);
    if (!c) return null;
    const own = c as Obj, sets = ((s || []) as Obj[]).filter(x => x.daily_budget && x.status !== "PAUSED");
    return { c: own, holders: own.daily_budget ? [{ id: own.id, level: "campaign", budget: Number(own.daily_budget) }] : sets.map(x => ({ id: x.id, level: "adset", budget: Number(x.daily_budget) })), total: !!own.lifetime_budget };
}

export async function runCampaign(acc: MetaAccount, id: string, on: boolean, by: string): Promise<Hand> {
    const x = await campaignOf(acc, id);
    if (!x) return no("الكامبين ده مش موجود.");
    const there = await onMeta(acc, id, []);
    if (!there) return no(NO_REPLY);
    if ((there.status === "ACTIVE") === on) return no(on ? "الكامبين شغال على ميتا بالفعل." : "الكامبين واقف على ميتا بالفعل.");
    const error = await setRunning(acc, id, on), was = budgetOf(x.holders);
    if (error) return no(error);
    const log = await record(acc, { campaign_id: id, campaign_name: x.c.name, kind: on ? "start" : "pause", mode: "approved", by_email: by, from_budget: on ? 0 : was, to_budget: on ? was : 0, holders: x.holders.map(h => ({ id: h.id, level: h.level, from: on ? 0 : h.budget, to: on ? h.budget : 0 })) }, x.holders.map(h => ({ id: h.id, level: h.level, from: 0, to: 0 })), on);
    return { ok: true, id: log, say: on ? `اشتغل${was ? ` بـ ${egp(was)} ج في اليوم` : ""}` : "وقف، ومبقاش بيصرف" };
}

/** Meta takes no less than this a day. */
const LEAST = 60;
export const MOST = 20_000;
export async function setDaily(acc: MetaAccount, id: string, to: number, by: string): Promise<Hand> {
    const x = await campaignOf(acc, id);
    if (!x) return no("الكامبين ده مش موجود.");
    if (!x.holders.length) return no(x.total ? "ميزانيته للمدة كلها مش يومية، فبتتعدل من ميتا." : "مالقيتش ميزانية يومية للكامبين ده.");
    const goal = Math.round(to), there = await onMeta(acc, id, x.holders);
    if (!(goal >= LEAST * x.holders.length)) return no(`أقل ميزانية تنفع ${LEAST * x.holders.length} ج في اليوم.`);
    if (goal > MOST) return no(`${egp(goal)} ج في اليوم رقم كبير. اعملها من ميتا بنفسك.`);
    if (!there) return no(NO_REPLY);
    // By what is on Meta now, not by what was read this morning.
    const now = x.holders.map(h => ({ ...h, budget: there.budgets.get(h.id) || h.budget })), was = budgetOf(now);
    if (Math.abs(was - goal) < 1) return no(`ميزانيته ${egp(was)} ج بالفعل.`);
    let left = goal;
    const sets: Change[] = now.map((h, i) => { const v = i === now.length - 1 ? left : Math.max(LEAST, Math.round(h.budget * goal / was)); left -= v; return { id: h.id, level: h.level, from: h.budget, to: v }; });
    if (sets.some(s => s.to < LEAST)) return no("الميزانية قليلة على عدد المجموعات اللي جوه الكامبين.");
    const error = await setBudgets(acc, sets);
    if (error) return no(error);
    const log = await record(acc, { campaign_id: id, campaign_name: x.c.name, kind: goal > was ? "grow" : "cut", mode: "approved", by_email: by, from_budget: was, to_budget: goal, holders: sets }, sets, null);
    return { ok: true, id: log, say: `الميزانية من ${egp(was)} لـ ${egp(goal)} ج في اليوم${there.status === "ACTIVE" ? "" : "، والكامبين لسه واقف"}` };
}

export async function runAd(acc: MetaAccount, campaign: string, ad: string, on: boolean, by: string): Promise<Hand> {
    const [{ data: a }, x] = await Promise.all([objects().eq("business_id", acc.business_id).eq("level", "ad").eq("id", ad).maybeSingle(), campaignOf(acc, campaign)]);
    if (!a || !x) return no("الإعلان ده مش موجود.");
    const r = await graphGet(ad, acc.token, { fields: "status,campaign_id,campaign{status},adset{status}" }), d = r.data[0] as { status?: string; campaign_id?: string; campaign?: { status?: string }; adset?: { status?: string } } | undefined;
    if (!r.ok || !d) return no(NO_REPLY);
    if (d.campaign_id !== campaign) return no("الإعلان ده مش جوه الكامبين ده.");
    if ((d.status === "ACTIVE") === on) return no(on ? "الإعلان شغال بالفعل." : "الإعلان واقف بالفعل.");
    const error = await setRunning(acc, ad, on);
    if (error) return no(error);
    const name = (a as Obj).name || ad, log = await record(acc, { campaign_id: campaign, campaign_name: x.c.name, kind: on ? "ad_on" : "ad_off", mode: "approved", by_email: by, holders: [{ id: ad, level: "ad", from: on ? 0 : 1, to: on ? 1 : 0 }], why: { ad: name } }, [], on, ad);
    return { ok: true, id: log, say: on ? d.campaign?.status === "ACTIVE" && d.adset?.status === "ACTIVE" ? "الإعلان اشتغل" : "الإعلان اتفتح، بس الكامبين نفسه واقف" : "الإعلان وقف، والباقي شغال" };
}
