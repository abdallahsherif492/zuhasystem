import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { metaAccountOf } from "@/lib/ads/meta-api";
import { makeReport, pullLatest } from "@/lib/ads/autopilot";

/**
 * «حدّث الأرقام» on the Ads page: pulls Meta's latest numbers and makes
 * today's report again (ads_reports). Changes no budget: only the daily run
 * and an approval do.
 * Body: { business_id }.
 */

export const maxDuration = 60;

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string } | null;
    const businessId = body?.business_id || "";
    if (!businessId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const acc = await metaAccountOf(businessId);
    if (!acc) return NextResponse.json({ error: "الحساب الإعلاني مش متربط." }, { status: 400 });
    const r = await pullLatest(acc);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 });
    try {
        await makeReport(businessId, who.email);
    } catch (e) {
        console.error("ads report", businessId, e);
        const missing = /ads_reports|ads_autopilot|ads_brain|schema cache/i.test(e instanceof Error ? e.message : "");
        return NextResponse.json({ error: missing ? "شغّل supabase/migrations/20261228_ads_autopilot.sql الأول." : "الأرقام اتسحبت، بس التقرير ما اتعملش. جرّب تاني." }, { status: 500 });
    }
    // What stopped the last run was Meta not answering: it has now.
    await admin.from("ads_autopilot").update({ held: null }).eq("business_id", businessId).like("held", "pull:%");
    return NextResponse.json({ ok: true });
}
