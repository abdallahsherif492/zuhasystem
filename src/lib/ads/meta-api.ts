import { admin } from "@/lib/whatsapp/server";

/**
 * Meta Marketing API, on the server only (the token never reaches a browser):
 * an ad account's ads, ad sets and campaigns with their budgets, and each
 * ad's numbers per day (meta_ad_insights, 20261204). Pulled when someone
 * presses «اسحب من ميتا» on the Ads page, never on a schedule.
 */

export const GRAPH = "https://graph.facebook.com/v25.0";

export interface MetaAccount { business_id: string; ad_account_id: string; token: string; currency: string | null }

export async function metaAccountOf(businessId: string): Promise<MetaAccount | null> {
    const { data } = await admin.from("meta_ad_accounts").select("business_id, ad_account_id, token, currency").eq("business_id", businessId).maybeSingle();
    return data || null;
}

export async function isAdsManager(businessId: string, email: string) {
    const { data } = await admin.from("business_users").select("role").eq("business_id", businessId).ilike("user_email", email).maybeSingle();
    return ["owner", "admin", "super admin"].includes(String(data?.role || "").toLowerCase().replace(/_/g, " "));
}

type Json = Record<string, unknown>;

/** A GET on the Graph API; follows `paging.next` when `all` (up to `max` rows). */
export async function graphGet(path: string, token: string, params: Record<string, string>, all = false, max = 20000): Promise<{ ok: boolean; data: Json[]; error?: string }> {
    const qs = new URLSearchParams({ ...params, access_token: token });
    let url: string | null = `${GRAPH}/${path}?${qs}`;
    const out: Json[] = [];
    while (url) {
        const res: Response | null = await fetch(url, { signal: AbortSignal.timeout(25000) }).catch(() => null);
        if (!res) return { ok: false, data: out, error: "ميتا مردتش." };
        const body = await res.json().catch(() => ({})) as { data?: Json[]; paging?: { next?: string }; error?: { message?: string; code?: number } } & Json;
        if (!res.ok || body.error) return { ok: false, data: out, error: explain(body.error) };
        if (Array.isArray(body.data)) out.push(...body.data); else out.push(body);
        url = all && body.paging?.next && out.length < max ? body.paging.next : null;
    }
    return { ok: true, data: out };
}

/** A POST on the Graph API (changing a budget or a status). */
export async function graphPost(path: string, token: string, params: Record<string, string>): Promise<{ ok: boolean; body: Json; error?: string; code?: number; sub?: number }> {
    const res = await fetch(`${GRAPH}/${path}`, { method: "POST", body: new URLSearchParams({ ...params, access_token: token }), signal: AbortSignal.timeout(25000) }).catch(() => null);
    if (!res) return { ok: false, body: {}, error: "ميتا مردتش." };
    const body = await res.json().catch(() => ({})) as Json & { error?: { message?: string; code?: number; error_subcode?: number } };
    if (!res.ok || body.error) return { ok: false, body, code: body.error?.code, sub: body.error?.error_subcode, error: writeError(body.error) };
    return { ok: true, body };
}

/** Changing things needs more than reading. */
function writeError(e: { message?: string; code?: number } | undefined) {
    if (e && (e.code === 200 || e.code === 10 || e.code === 3 || /permission/i.test(e.message || "")))
        return "التوكن بيقرا بس. عشان السيستم ينفّذ: اعمل توكن جديد فيه ads_management، وادي الـ System User صلاحية «Manage campaigns» على الحساب الإعلاني، واربط تاني.";
    return explain(e);
}

export function explain(e: { message?: string; code?: number } | undefined): string {
    if (!e) return "ميتا مارجعتش رد.";
    if (e.code === 190) return "التوكن انتهى أو اتلغى: اعمل توكن جديد واربط تاني.";
    if (e.code === 200 || e.code === 10) return "التوكن مالوش صلاحية ads_read على الحساب الإعلاني ده.";
    if (e.code === 17 || e.code === 4 || e.code === 80004) return "ميتا وقفت الطلبات مؤقتاً (كتير في وقت قصير). استنى دقايق وجرّب تاني.";
    if (e.code === 100) return `طلب غلط: ${e.message || ""}`.trim();
    return e.message || "ميتا رفضت الطلب.";
}

const num = (v: unknown) => Number(v) || 0;
type Action = { action_type: string; value: string };
/** The first of these action types Meta reported (it names the same event several ways). */
const pick = (actions: unknown, types: string[]) => {
    const list = Array.isArray(actions) ? (actions as Action[]) : [];
    for (const t of types) { const a = list.find(x => x.action_type === t); if (a) return num(a.value); }
    return 0;
};
const PURCHASE = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase", "onsite_web_purchase"];

/** One ad's day, as stored. */
export function insightRow(businessId: string, r: Json) {
    const videoThru = Array.isArray(r.video_thruplay_watched_actions) ? pick(r.video_thruplay_watched_actions, ["video_view"]) : 0;
    return {
        business_id: businessId,
        date: String(r.date_start),
        ad_id: String(r.ad_id), ad_name: (r.ad_name as string) || null,
        adset_id: (r.adset_id as string) || null, adset_name: (r.adset_name as string) || null,
        campaign_id: (r.campaign_id as string) || null, campaign_name: (r.campaign_name as string) || null,
        objective: (r.objective as string) || null,
        spend: num(r.spend), impressions: num(r.impressions), reach: num(r.reach), frequency: num(r.frequency),
        clicks: num(r.clicks), link_clicks: num(r.inline_link_clicks),
        landing_views: pick(r.actions, ["landing_page_view", "omni_landing_page_view"]),
        add_to_cart: pick(r.actions, ["omni_add_to_cart", "add_to_cart", "offsite_conversion.fb_pixel_add_to_cart"]),
        checkouts: pick(r.actions, ["omni_initiated_checkout", "initiate_checkout", "offsite_conversion.fb_pixel_initiate_checkout"]),
        purchases: pick(r.actions, PURCHASE),
        purchase_value: pick(r.action_values, PURCHASE),
        messages: pick(r.actions, ["onsite_conversion.messaging_conversation_started_7d", "onsite_conversion.total_messaging_connection"]),
        video_3s: pick(r.actions, ["video_view"]),
        thruplays: videoThru,
        synced_at: new Date().toISOString(),
    };
}

export const INSIGHT_FIELDS = [
    "date_start", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name", "objective",
    "spend", "impressions", "reach", "frequency", "clicks", "inline_link_clicks", "actions", "action_values", "video_thruplay_watched_actions",
].join(",");

/** Meta sends budgets in the currency's smallest unit (piasters). */
export const budget = (v: unknown) => (v === undefined || v === null || v === "" ? null : num(v) / 100);
