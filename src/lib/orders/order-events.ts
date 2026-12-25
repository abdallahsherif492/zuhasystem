import { governorateArabic } from "@/lib/governorates";
import { teamName } from "@/lib/team-names";

/**
 * What happened to a customer's orders, as lines in their chat between the messages: it came in, one of the team
 * confirmed it, completed the address, or cancelled it. Without them the chat tells half the story: an order a
 * moderator had confirmed by phone looked as if a tap minutes later had done it. Pure.
 */
export interface OrderEvent { key: string; at: string; text: string; tone: "good" | "bad" | "plain" }
export interface EventOrder {
    id: string; ref_code?: string | null; created_at: string; confirmed_at?: string | null; confirmed_by?: string | null;
    cancelled_at?: string | null; cancelled_by?: string | null;
    customer_info: { governorate?: string; address_by?: string; address_at?: string } | null;
}

/** A name or an order's number keeps its own direction inside the Arabic line, whatever letters it is written in. */
const apart = (x: string) => `\u2068${x}\u2069`;
/** Who did it, as the team says their name; null for what went on its own. */
const who = (by: string | null | undefined) => (!by || by === "whatsapp-auto" || by === "system" ? null : apart(teamName(by)));
const did = (by: string | null | undefined, team: (name: string) => string, alone: string) => { const n = who(by); return n ? team(n) : alone; };

export function orderEvents(orders: EventOrder[]): OrderEvent[] {
    const out: OrderEvent[] = [];
    for (const o of orders) {
        const code = apart(`#${(o.ref_code || o.id.slice(0, 8)).toUpperCase()}`), info = o.customer_info || {};
        const add = (what: string, at: string | null | undefined, tone: OrderEvent["tone"], text: string) => { if (at) out.push({ key: `${o.id}:${what}`, at, tone, text }); };
        add("new", o.created_at, "plain", `أوردر ${code} وصل${info.governorate ? ` (${governorateArabic(info.governorate) || info.governorate})` : ""}`);
        add("address", info.address_by ? info.address_at : null, "plain", `عنوان ${code} اتعدّل على إيد ${who(info.address_by) || "الفريق"}`);
        add("confirmed", o.confirmed_at, "good", did(o.confirmed_by, n => `أوردر ${code} اتأكد على إيد ${n}`, o.confirmed_by ? `أوردر ${code} اتأكد لوحده` : `أوردر ${code} اتأكد`));
        add("cancelled", o.cancelled_at, "bad", did(o.cancelled_by, n => `أوردر ${code} اتلغى على إيد ${n}`, o.cancelled_by ? `أوردر ${code} اتلغى لوحده` : `أوردر ${code} اتلغى`));
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
