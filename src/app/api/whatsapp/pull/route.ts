import { NextResponse } from "next/server";
import { businessOf, memberOf } from "@/lib/whatsapp/server";
import { pulled } from "@/lib/whatsapp/cancel-flow";

/**
 * A cancelled order whose paper is in the warehouse, answered from the logistics page (components/logistics/
 * pull-requests.tsx) as from the WhatsApp message to the warehouse. Any member of the business.
 *   POST { business_id, order_id, what: "done" }  its paper is out: the order is cancelled and the customer told
 *   POST { business_id, order_id, what: "left" }  it had gone with the courier: the customer is asked for the shipping
 */
export const maxDuration = 30;

export async function POST(request: Request) {
    const body = await request.json().catch(() => ({})) as { business_id?: string; order_id?: string; what?: string };
    if (!body.business_id || !body.order_id || (body.what !== "done" && body.what !== "left")) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(body.business_id);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const names = ((await businessOf(body.business_id))?.theme_config as { team_names?: Record<string, string> } | null)?.team_names || {};
    const r = await pulled(body.business_id, body.order_id, body.what, names[who.email.toLowerCase()] || who.email.split("@")[0]);
    return r.ok ? NextResponse.json({ ok: true, text: r.text }) : NextResponse.json({ error: r.text }, { status: 409 });
}
