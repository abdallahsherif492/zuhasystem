import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";

/**
 * Keeps the AI salesperson out of one chat, or lets it back in.
 * POST { business_id, phone, action: "pause" | "resume", hours? }.
 */
export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; phone?: string; action?: string; hours?: number } | null;
    if (!body?.business_id || !body.phone || !["pause", "resume"].includes(String(body.action))) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(body.business_id);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const hours = Math.min(24 * 30, Math.max(1, Number(body.hours) || 24 * 7));
    const { error } = await admin.from("ai_chats").upsert({
        business_id: body.business_id, customer_phone: body.phone, updated_at: new Date().toISOString(),
        ...(body.action === "pause"
            ? { paused_until: new Date(Date.now() + hours * 3_600_000).toISOString(), pause_reason: `اتوقف بالإيد (${who.email})` }
            : { paused_until: null, pause_reason: null }),
    }, { onConflict: "business_id,customer_phone" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
}
