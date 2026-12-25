import { NextResponse } from "next/server";
import { memberOf } from "@/lib/whatsapp/server";
import { depositDesk, recordDeposit } from "@/lib/whatsapp/prepay";
import { askDeposit } from "@/lib/whatsapp/confirm-flow";

/**
 * The deposit an order needs before it is confirmed, from its card (components/orders/deposit-gate.tsx). Any member
 * of the business.
 *   GET  ?business_id=&order_id=                                         how far it went
 *   POST { business_id, order_id, action: "ask" }                        asks the customer for it on WhatsApp
 *   POST { business_id, order_id, action: "record", amount, treasury, seen }  it arrived: booked in the treasury and put on the order
 */
export const maxDuration = 30;

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams, businessId = q.get("business_id"), orderId = q.get("order_id");
    if (!businessId || !orderId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const desk = await depositDesk(businessId, orderId);
    return desk ? NextResponse.json(desk) : NextResponse.json({ error: "الأوردر مش موجود." }, { status: 404 });
}

export async function POST(request: Request) {
    const body = await request.json().catch(() => ({})) as { business_id?: string; order_id?: string; action?: string; amount?: number; treasury?: string; seen?: number };
    if (!body.business_id || !body.order_id) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(body.business_id);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });

    if (body.action === "ask") {
        const desk = await depositDesk(body.business_id, body.order_id);
        if (!desk) return NextResponse.json({ error: "الأوردر مش موجود." }, { status: 404 });
        if (!desk.need) return NextResponse.json({ error: "الأوردر ده مش محتاج ديبوزت، أو الديبوزت متسجل خلاص." }, { status: 409 });
        if (desk.state === "proof") return NextResponse.json({ error: "العميل بعت صورة التحويل خلاص: راجعها وسجّلها." }, { status: 409 });
        if (!desk.can_write) return NextResponse.json({ error: "العميل ماكتبلناش في آخر 24 ساعة، فواتساب مش هيوصّلها من رقم الشركة. ابعتها من موبايلك." }, { status: 409 });
        return await askDeposit(body.business_id, body.order_id, desk.need) ? NextResponse.json({ ok: true })
            : NextResponse.json({ error: "الرسالة ما اتبعتتش. ابعتها من موبايلك." }, { status: 502 });
    }
    if (body.action === "record") {
        const amount = Math.round(Number(body.amount));
        if (!body.treasury || !(amount > 0)) return NextResponse.json({ error: "اكتب المبلغ واختار الخزنة." }, { status: 400 });
        const r = await recordDeposit(body.business_id, body.order_id, who.email, body.treasury, amount, Number(body.seen) || 0);
        return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 409 });
    }
    return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
}
