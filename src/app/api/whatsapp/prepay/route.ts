import { NextResponse } from "next/server";
import { memberOf } from "@/lib/whatsapp/server";
import { prepayToReview, reviewPrepay } from "@/lib/whatsapp/prepay";

/**
 * «تحويلات للمراجعة» (المحادثات): the screenshots of transfers for 5% off and
 * of deposits, waiting for a moderator (lib/whatsapp/prepay.ts). Any member of the business.
 *   GET  ?business_id=                                 the list
 *   POST { business_id, id, action, treasury, amount } «الفلوس وصلت» (verify, with the treasury; what arrived, for a deposit) or «ماوصلتش» (reject)
 */
// «الفلوس وصلت» on a deposit may confirm the order and send its offer.
export const maxDuration = 60;

export async function GET(request: Request) {
    const businessId = new URL(request.url).searchParams.get("business_id");
    if (!businessId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    return NextResponse.json({ rows: await prepayToReview(businessId) });
}

export async function POST(request: Request) {
    const body = await request.json().catch(() => ({})) as { business_id?: string; id?: string; action?: string; treasury?: string; amount?: number };
    if (!body.business_id || !body.id || !["verify", "reject"].includes(String(body.action))) {
        return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    }
    if (body.action === "verify" && body.amount != null && !(Number(body.amount) > 0)) return NextResponse.json({ error: "اكتب المبلغ اللي وصل." }, { status: 400 });
    const who = await memberOf(body.business_id);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const r = await reviewPrepay(body.business_id, body.id, body.action as "verify" | "reject", who.email, body.treasury, Number(body.amount) || undefined);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 409 });
}
