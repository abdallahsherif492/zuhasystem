import { accountOf, admin, graph, sendError, waNumber } from "@/lib/whatsapp/server";

/**
 * One message from the system to people of the team (moderators, owners): free text to whoever wrote to the company's
 * number in the last 24 hours, else a template (Meta charges a few piasters), the first of the given ones it accepts.
 */
export interface Reader { name: string; phone: string }
export const localPhone = (p: string) => waNumber(p).replace(/^20(?=1\d{9}$)/, "0");
/** Outside the 24 hours, no such template yet, or its words changed: the next template may still go. */
const NEXT = new Set([131047, 132000, 132001, 132012]);

export async function tellTeam(businessId: string, readers: Reader[], m: { text: string; templates: string[]; params: (r: Reader) => string[]; kind: string; payload?: Record<string, unknown> }): Promise<string[]> {
    const account = await accountOf(businessId);
    if (!account || !readers.length) return [];
    const { data: wrote } = await admin.from("whatsapp_messages").select("customer_phone").eq("business_id", businessId).eq("direction", "in")
        .in("customer_phone", readers.map(r => localPhone(r.phone))).gte("sent_at", new Date(Date.now() - 23.5 * 3_600_000).toISOString()).limit(500);
    const open = new Set((wrote || []).map(w => w.customer_phone as string)), sent: string[] = [];
    await Promise.all(readers.map(async r => {
        const to = waNumber(r.phone), phone = localPhone(r.phone), params = m.params(r).map(p => p.replace(/\s+/g, " ").trim() || "—");
        const tries: (string | null)[] = open.has(phone) ? [null, ...m.templates] : m.templates;
        for (const [i, template] of tries.entries()) {
            const res = await graph(`${account.phone_number_id}/messages`, account.token, { method: "POST", body: JSON.stringify(template
                ? { messaging_product: "whatsapp", to, type: "template", template: { name: template, language: { code: "ar" }, components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }] } }
                : { messaging_product: "whatsapp", to, type: "text", text: { body: m.text.slice(0, 4000), preview_url: false } }) });
            if (!res.ok && i < tries.length - 1 && NEXT.has(Number(res.body?.error?.code))) continue;
            await admin.from("whatsapp_messages").insert({
                business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.ok ? res.body?.messages?.[0]?.id || null : null,
                direction: "out", customer_phone: phone, customer_wa_id: res.body?.contacts?.[0]?.wa_id || to, type: template ? "template" : "text", template_name: template, body: m.text.slice(0, 4000),
                status: res.ok ? "pending" : "failed", error: res.ok ? null : { message: sendError(res.body) }, sent_by: "system",
                payload: { kind: m.kind, ...(m.payload || {}), ...(template ? { params } : {}) }, sent_at: new Date().toISOString(),
            });
            if (res.ok) sent.push(phone);
            return;
        }
    }));
    return sent;
}
