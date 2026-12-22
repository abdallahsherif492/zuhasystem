import { NextResponse } from "next/server";
import { memberOf } from "@/lib/whatsapp/server";
import { ownerOf } from "@/lib/whatsapp/owner";
import { acceptRequest, changeKind, receiveRequest, refundRequest, rejectRequest, retryCourier, type AcceptInput } from "@/lib/requests/server";

/**
 * «طلبات الاسترجاع» (lib/requests/server.ts). The team makes requests and
 * writes on them straight to the database (row-level security); what changes
 * orders, stock or money goes through here.
 *   POST { business_id, id, action: "accept", ...AcceptInput }        owner / super admin
 *   POST { business_id, id, action: "reject", reason, message, send_message }
 *   POST { business_id, id, action: "kind", kind, replacement }        an open request becomes another kind
 *   POST { business_id, id, action: "courier" }                        send a return to Telegraph again
 *   POST { business_id, id, action: "refund", treasury, amount }       the transfer after the parcel is back
 *   POST { business_id, id, action: "receive", intact }                any member: the parcel arrived
 */
export async function POST(request: Request) {
    const body = await request.json().catch(() => ({})) as Record<string, unknown> & { business_id?: string; id?: string; action?: string };
    const businessId = String(body.business_id || ""), id = String(body.id || ""), action = String(body.action || "");
    if (!businessId || !id || !["accept", "reject", "kind", "courier", "refund", "receive"].includes(action)) {
        return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    }
    const who = action === "receive" ? await memberOf(businessId) : await ownerOf(businessId);
    if ("error" in who) {
        return NextResponse.json({ error: who.status === 403 && action !== "receive" ? "الأونر بس اللي يقدر يقبل أو يرفض أو يغيّر نوع الطلب أو يسجّل التحويل." : who.error }, { status: who.status });
    }

    const r = action === "accept" ? await acceptRequest(businessId, id, who.email, body as unknown as AcceptInput)
        : action === "reject" ? await rejectRequest(businessId, id, who.email, body as { kind?: string; reason?: string; message?: string; send_message?: boolean })
        : action === "kind" ? await changeKind(businessId, id, who.email, body as Parameters<typeof changeKind>[3])
        : action === "courier" ? await retryCourier(businessId, id, who.email)
        : action === "refund" ? await refundRequest(businessId, id, who.email, String(body.treasury || ""), Number(body.amount) || undefined, body.send_message !== false)
        : await receiveRequest(businessId, id, who.email, body.intact !== false);
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: 409 });
}
