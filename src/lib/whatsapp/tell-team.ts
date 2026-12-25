import { accountOf, admin, graph, sendError, waNumber } from "@/lib/whatsapp/server";

/**
 * One message from the system to people of the team (moderators, owners): free text to whoever wrote to the company's
 * number in the last 24 hours, else a template (Meta charges a few piasters), the first of the given ones it accepts.
 */
export interface Reader { name: string; phone: string }
export const localPhone = (p: string) => waNumber(p).replace(/^20(?=1\d{9}$)/, "0");
/** WhatsApp takes 4,096 characters: a longer list goes as several messages, cut between its entries. */
export function pieces(text: string, most = 3900): string[] {
    const out: string[] = [];
    for (const part of text.split("\n\n")) {
        const last = out[out.length - 1];
        if (last !== undefined && last.length + part.length + 2 <= most) out[out.length - 1] = `${last}\n\n${part}`; else out.push(part.slice(0, most));
    }
    return out;
}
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
        next: for (const [i, template] of tries.entries()) {
            // A template says a line of it; the whole text is kept beside it, for whoever answers (callsTapped, loss-alerts.ts).
            for (const [n, body] of (template ? [m.text] : pieces(m.text)).entries()) {
                const res = await graph(`${account.phone_number_id}/messages`, account.token, { method: "POST", body: JSON.stringify(template
                    ? { messaging_product: "whatsapp", to, type: "template", template: { name: template, language: { code: "ar" }, components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }] } }
                    : { messaging_product: "whatsapp", to, type: "text", text: { body, preview_url: false } }) });
                if (!res.ok && n === 0 && i < tries.length - 1 && NEXT.has(Number(res.body?.error?.code))) continue next;
                await admin.from("whatsapp_messages").insert({
                    business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.ok ? res.body?.messages?.[0]?.id || null : null,
                    direction: "out", customer_phone: phone, customer_wa_id: res.body?.contacts?.[0]?.wa_id || to, type: template ? "template" : "text", template_name: template, body,
                    status: res.ok ? "pending" : "failed", error: res.ok ? null : { message: sendError(res.body) }, sent_by: "system",
                    payload: { kind: m.kind, ...(m.payload || {}), ...(template ? { params } : {}) }, sent_at: new Date().toISOString(),
                });
                if (res.ok && n === 0) sent.push(phone);
            }
            return;
        }
    }));
    return sent;
}

/**
 * A question to one of the team with buttons to answer it (the warehouse: «طلعته من الورق», cancel-flow.ts). The same
 * ids come back whichever way it went: free text with buttons inside their 24 hours, else the template with the ids as
 * its buttons' payloads. `payload.kind` finds the message again. False: it did not go.
 */
export async function askTeam(businessId: string, to: Reader, m: { text: string; template: string; params: string[]; buttons: { id: string; title: string }[]; kind: string; orderId?: string | null }): Promise<boolean> {
    const account = await accountOf(businessId);
    if (!account || !to.phone) return false;
    const phone = localPhone(to.phone), params = m.params.map(p => p.replace(/\s+/g, " ").trim() || "—");
    const { count: wrote } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("direction", "in").eq("customer_phone", phone)
        .gte("sent_at", new Date(Date.now() - 23.5 * 3_600_000).toISOString());
    const free = { type: "interactive", interactive: { type: "button", body: { text: m.text.slice(0, 1020) }, action: { buttons: m.buttons.map(b => ({ type: "reply", reply: { id: b.id, title: b.title } })) } } };
    const paid = { type: "template", template: { name: m.template, language: { code: "ar" }, components: [
        { type: "body", parameters: params.map(text => ({ type: "text", text })) },
        ...m.buttons.map((b, i) => ({ type: "button", sub_type: "quick_reply", index: String(i), parameters: [{ type: "payload", payload: b.id }] })),
    ] } };
    for (const [i, message] of (wrote ? [free, paid] : [paid]).entries()) {
        const res = await graph(`${account.phone_number_id}/messages`, account.token, { method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", to: waNumber(to.phone), ...message }) });
        if (!res.ok && wrote && i === 0 && NEXT.has(Number(res.body?.error?.code))) continue;
        await admin.from("whatsapp_messages").insert({
            business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.ok ? res.body?.messages?.[0]?.id || null : null,
            direction: "out", customer_phone: phone, customer_wa_id: res.body?.contacts?.[0]?.wa_id || waNumber(to.phone), type: message.type, template_name: message === paid ? m.template : null, body: m.text.slice(0, 4000),
            status: res.ok ? "pending" : "failed", error: res.ok ? null : { message: sendError(res.body) }, sent_by: "system",
            payload: { kind: m.kind, about: m.orderId ?? null, buttons: m.buttons.map(b => b.title), ...(message === paid ? { params } : {}) }, sent_at: new Date().toISOString(),
        });
        return res.ok;
    }
    return false;
}
