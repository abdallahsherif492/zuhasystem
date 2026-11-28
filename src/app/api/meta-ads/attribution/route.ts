import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { isAdsManager } from "@/lib/ads/meta-api";
import { attributionOf } from "@/lib/ads/attribution";

/**
 * «هات مصدر الأوردرات القديمة»: orders saved before the webhook kept where they
 * came from get it from EasyOrders, a batch per call (the page calls again
 * until none are left). An order EasyOrders has nothing on is marked
 * checked so it is not asked again. Owners and admins; only when pressed.
 * Body: { business_id, since } → { done, left }.
 */

export const maxDuration = 60;
const BATCH = 24;

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; since?: string } | null;
    const businessId = body?.business_id || "";
    if (!businessId || !/^\d{4}-\d{2}-\d{2}$/.test(body?.since || "")) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    if (!(await isAdsManager(businessId, who.email))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });

    const { data: biz } = await admin.from("businesses").select("theme_config").eq("id", businessId).single();
    const tc = (biz?.theme_config || {}) as { integrations?: { platforms?: { easyorders?: { apiKey?: string } } }; easyorders_api_key?: string };
    const key = tc.integrations?.platforms?.easyorders?.apiKey || tc.easyorders_api_key;
    if (!key) return NextResponse.json({ error: "مفتاح ايزي اوردرز مش متسجل." }, { status: 400 });

    const pending = () => admin.from("orders").select("id, easyorders_id", { count: "exact" }).eq("business_id", businessId)
        .not("easyorders_id", "is", null).is("attribution", null).gte("created_at", `${body!.since}T00:00:00+02:00`);
    const { data: batch, count, error } = await pending().order("created_at", { ascending: false }).limit(BATCH);
    if (error) return NextResponse.json({ error: /attribution/.test(error.message) ? "شغّل supabase/migrations/20261204_meta_ads_engine.sql الأول." : error.message }, { status: 500 });

    let done = 0;
    const one = async (o: { id: string; easyorders_id: string }) => {
        for (let attempt = 0; attempt < 3; attempt++) {
            const res = await fetch(`https://api.easy-orders.net/api/v1/external-apps/orders/${o.easyorders_id}`, { headers: { "Api-Key": key }, signal: AbortSignal.timeout(15000) }).catch(() => null);
            if (res?.status === 429) { await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); continue; }
            const d = res?.ok ? await res.json().catch(() => null) : null;
            const payload = (d && typeof d === "object" && "data" in d ? (d as { data: Record<string, unknown> }).data : d) as Record<string, unknown> | null;
            await admin.from("orders").update({ attribution: attributionOf(payload) || { checked: true } }).eq("id", o.id);
            done++;
            return;
        }
    };
    const queue = [...(batch || [])];
    await Promise.all(Array.from({ length: 4 }, async () => { for (let o = queue.shift(); o; o = queue.shift()) await one(o); }));
    return NextResponse.json({ done, left: Math.max(0, (count || 0) - done) });
}
