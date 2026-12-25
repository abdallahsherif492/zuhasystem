import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { goOn } from "@/lib/whatsapp/confirm-flow";

/**
 * «كمّل التأكيد من هنا» on an order's card and in its chat: what had stopped the customer's steps is settled, and the
 * system asks them what is left. Any member of the business.
 *   POST { business_id, order_id }
 */
export const maxDuration = 30;

export async function POST(request: Request) {
    const body = await request.json().catch(() => ({})) as { business_id?: string; order_id?: string };
    if (!body.business_id || !body.order_id) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(body.business_id);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const no = await goOn(body.business_id, body.order_id);
    if (no) return NextResponse.json({ error: no }, { status: 409 });
    await admin.from("actions_log").insert({
        business_id: body.business_id, user_email: who.email, action_type: "edit", entity_type: "order", entity_id: body.order_id, entity_name: `Order #${body.order_id.slice(0, 8)}`,
        changes: [{ field: "Confirmation", old_value: null, new_value: "رجّعه لخطوات التأكيد على الواتساب" }], metadata: { source: "whatsapp" },
    });
    return NextResponse.json({ ok: true });
}
