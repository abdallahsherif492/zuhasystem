import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { aiConfigured } from "@/lib/ai/openrouter";

/**
 * Settings → «الذكاء الاصطناعي»: is the key on the server, what the AI cost
 * (today, 7 and 30 days, in dollars as OpenRouter bills), what it did this
 * week, its latest runs, and the chats it is kept out of. GET ?business_id=.
 */
export async function GET(request: Request) {
    const businessId = new URL(request.url).searchParams.get("business_id");
    if (!businessId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });

    const day = 86_400_000;
    const since30 = new Date(Date.now() - 30 * day).toISOString();
    const startToday = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) + "T00:00:00+02:00").getTime();
    const [{ data: runs30 }, { data: latest }, { data: paused }, { count: aiOrders }, { count: aiConfirmed }] = await Promise.all([
        admin.from("ai_runs").select("kind, cost, ok, created_at").eq("business_id", businessId).gte("created_at", since30).limit(20000),
        admin.from("ai_runs").select("id, kind, customer_phone, order_id, model, cost, ok, error, summary, created_at").eq("business_id", businessId).order("created_at", { ascending: false }).limit(40),
        admin.from("ai_chats").select("customer_phone, paused_until, pause_reason").eq("business_id", businessId).gt("paused_until", new Date().toISOString()).order("paused_until", { ascending: false }).limit(50),
        admin.from("orders").select("id", { count: "exact", head: true }).eq("business_id", businessId).contains("tags", ["ai-sales"]).gte("created_at", new Date(Date.now() - 7 * day).toISOString()),
        admin.from("orders").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("confirmed_by", "whatsapp-auto").contains("customer_info", { address_filled_by: "ai" }).gte("created_at", new Date(Date.now() - 7 * day).toISOString()),
    ]);
    const rows = runs30 || [];
    const sum = (from: number) => rows.filter(r => Date.parse(r.created_at) >= from).reduce((a, r) => a + Number(r.cost || 0), 0);
    const week = rows.filter(r => Date.parse(r.created_at) >= Date.now() - 7 * day);
    const byKind = (k: string) => week.filter(r => r.kind === k).length;
    return NextResponse.json({
        configured: aiConfigured(),
        spend: { today: sum(startToday), d7: sum(Date.now() - 7 * day), d30: sum(0) },
        week: {
            address_checks: byKind("address_check"), address_fills: byKind("address_fill"), sales_replies: byKind("sales"),
            failed: week.filter(r => !r.ok).length, orders_created: aiOrders || 0, confirmed_after_address: aiConfirmed || 0,
        },
        latest: latest || [],
        paused: paused || [],
    });
}
