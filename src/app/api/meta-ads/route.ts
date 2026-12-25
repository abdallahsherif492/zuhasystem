import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { graphGet, isAdsManager } from "@/lib/ads/meta-api";

/**
 * The business's Meta ad account (meta_ad_accounts, 20261204).
 * GET ?business_id: connected or not, its name and when it was last pulled (never the token).
 * POST { business_id, ad_account_id, token }: checks them with Meta, then saves (owners and admins).
 * DELETE ?business_id: disconnects (owners and admins).
 */

export async function GET(request: Request) {
    const businessId = new URL(request.url).searchParams.get("business_id") || "";
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const { data, error } = await admin.from("meta_ad_accounts").select("ad_account_id, account_name, currency, connected_at, last_synced_at").eq("business_id", businessId).maybeSingle();
    if (error) return NextResponse.json({ connected: false, missing: /meta_ad_accounts|schema cache/i.test(error.message) });
    return NextResponse.json({ connected: !!data, ...(data || {}), manager: await isAdsManager(businessId, who.email) });
}

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; ad_account_id?: string; token?: string } | null;
    const businessId = body?.business_id || "";
    const id = String(body?.ad_account_id || "").replace(/\D/g, "");
    const token = String(body?.token || "").trim();
    if (!businessId || !id || token.length < 20) return NextResponse.json({ error: "اكتب رقم الحساب الإعلاني والتوكن." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    if (!(await isAdsManager(businessId, who.email))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });
    const check = await graphGet(`act_${id}`, token, { fields: "name,currency,account_status" });
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
    const acc = check.data[0] as { name?: string; currency?: string };
    const { error } = await admin.from("meta_ad_accounts").upsert({
        business_id: businessId, ad_account_id: id, account_name: acc.name || null, currency: acc.currency || null,
        token, connected_by: who.email, connected_at: new Date().toISOString(),
    });
    if (error) return NextResponse.json({ error: /meta_ad_accounts|schema cache/i.test(error.message) ? "شغّل supabase/migrations/20261204_meta_ads_engine.sql الأول." : error.message }, { status: 500 });
    // What stopped the ads' daily run may have been the old token.
    await admin.from("ads_autopilot").update({ held: null }).eq("business_id", businessId);
    return NextResponse.json({ ok: true, account_name: acc.name, currency: acc.currency });
}

export async function DELETE(request: Request) {
    const businessId = new URL(request.url).searchParams.get("business_id") || "";
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    if (!(await isAdsManager(businessId, who.email))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });
    await admin.from("meta_ad_accounts").delete().eq("business_id", businessId);
    return NextResponse.json({ ok: true });
}
