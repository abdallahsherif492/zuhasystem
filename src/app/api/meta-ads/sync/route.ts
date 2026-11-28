import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { INSIGHT_FIELDS, budget, graphGet, insightRow, metaAccountOf } from "@/lib/ads/meta-api";

/**
 * «اسحب من ميتا»: each ad's numbers per day for a period (up to 92 days) and
 * the account's campaigns, ad sets and ads with their status and budgets,
 * saved to meta_ad_insights / meta_ad_objects. Only when someone presses it.
 * Body: { business_id, since, until } (YYYY-MM-DD).
 */

export const maxDuration = 60;

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; since?: string; until?: string } | null;
    const businessId = body?.business_id || "";
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!businessId || !day.test(body?.since || "") || !day.test(body?.until || "")) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    if (Date.parse(body!.until!) - Date.parse(body!.since!) > 92 * 86_400_000) return NextResponse.json({ error: "أقصى فترة 92 يوم في المرة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const acc = await metaAccountOf(businessId);
    if (!acc) return NextResponse.json({ error: "الحساب الإعلاني مش متربط." }, { status: 400 });
    const act = `act_${acc.ad_account_id}`;

    const [ins, campaigns, adsets, ads] = await Promise.all([
        graphGet(`${act}/insights`, acc.token, {
            level: "ad", time_increment: "1", fields: INSIGHT_FIELDS, limit: "500",
            time_range: JSON.stringify({ since: body!.since, until: body!.until }),
            action_attribution_windows: JSON.stringify(["7d_click", "1d_view"]),
        }, true),
        graphGet(`${act}/campaigns`, acc.token, { fields: "id,name,status,effective_status,objective,daily_budget,lifetime_budget,created_time", limit: "500" }, true, 3000),
        graphGet(`${act}/adsets`, acc.token, { fields: "id,name,status,effective_status,campaign_id,daily_budget,lifetime_budget,created_time", limit: "500" }, true, 5000),
        graphGet(`${act}/ads`, acc.token, { fields: "id,name,status,effective_status,adset_id,created_time", limit: "500" }, true, 10000),
    ]);
    const failed = [ins, campaigns, adsets, ads].find(r => !r.ok);
    if (failed) return NextResponse.json({ error: failed.error }, { status: 502 });

    const rows = ins.data.map(r => insightRow(businessId, r));
    for (let i = 0; i < rows.length; i += 500) {
        const { error } = await admin.from("meta_ad_insights").upsert(rows.slice(i, i + 500), { onConflict: "business_id,ad_id,date" });
        if (error) return NextResponse.json({ error: /meta_ad_insights|schema cache/i.test(error.message) ? "شغّل supabase/migrations/20261204_meta_ads_engine.sql الأول." : error.message }, { status: 500 });
    }
    const now = new Date().toISOString();
    const objects = [
        ...campaigns.data.map(c => ({ business_id: businessId, id: String(c.id), level: "campaign", name: c.name ?? null, parent_id: null, status: c.status ?? null, effective_status: c.effective_status ?? null, objective: c.objective ?? null, daily_budget: budget(c.daily_budget), lifetime_budget: budget(c.lifetime_budget), created_time: c.created_time ?? null, synced_at: now })),
        ...adsets.data.map(s => ({ business_id: businessId, id: String(s.id), level: "adset", name: s.name ?? null, parent_id: s.campaign_id ?? null, status: s.status ?? null, effective_status: s.effective_status ?? null, objective: null, daily_budget: budget(s.daily_budget), lifetime_budget: budget(s.lifetime_budget), created_time: s.created_time ?? null, synced_at: now })),
        ...ads.data.map(a => ({ business_id: businessId, id: String(a.id), level: "ad", name: a.name ?? null, parent_id: a.adset_id ?? null, status: a.status ?? null, effective_status: a.effective_status ?? null, objective: null, daily_budget: null, lifetime_budget: null, created_time: a.created_time ?? null, synced_at: now })),
    ];
    for (let i = 0; i < objects.length; i += 500) {
        const { error } = await admin.from("meta_ad_objects").upsert(objects.slice(i, i + 500), { onConflict: "business_id,id" });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    await admin.from("meta_ad_accounts").update({ last_synced_at: now }).eq("business_id", businessId);
    return NextResponse.json({ ok: true, rows: rows.length, campaigns: campaigns.data.length, adsets: adsets.data.length, ads: ads.data.length });
}
