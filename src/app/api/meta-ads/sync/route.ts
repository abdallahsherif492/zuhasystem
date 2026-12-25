import { NextResponse } from "next/server";
import { memberOf } from "@/lib/whatsapp/server";
import { metaAccountOf } from "@/lib/ads/meta-api";
import { pullMeta } from "@/lib/ads/autopilot";

/**
 * «هات فترة قديمة»: Meta's numbers for a period (up to 92 days), saved to
 * meta_ad_insights / meta_ad_objects. The daily report pulls its own days;
 * this is for older ones.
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
    const r = await pullMeta(acc, body!.since!, body!.until!);
    return r.ok ? NextResponse.json({ ok: true, rows: r.rows }) : NextResponse.json({ error: r.error }, { status: 502 });
}
