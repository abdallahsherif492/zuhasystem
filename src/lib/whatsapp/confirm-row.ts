import { admin } from "@/lib/whatsapp/server";
import { reply, say } from "@/lib/whatsapp/system-text";
import { itemsLine, type OrderRow } from "@/lib/whatsapp/order-messages";
import { note, plain, type Incoming } from "@/lib/whatsapp/confirm-core";
import { BUTTONS, LISTS, SAY, type Option } from "@/lib/whatsapp/confirm-texts";
import type { Step } from "@/lib/whatsapp/confirm-map";
import type { WhatsAppSettings } from "@/lib/whatsapp/settings";
import { arabicProductLabel } from "@/lib/orders/product-label";
import { readAddress, type AddressReading } from "@/lib/orders/address";
import { phonesIn } from "@/lib/orders/address-message";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";

/**
 * Where an order stands in the confirmation: one row of whatsapp_confirm_flow (20261229, 20270102), and the few things
 * the engine's files do with it — the way (confirm-flow.ts), cancelling (cancel-flow.ts), the hourly run
 * (confirm-timers.ts).
 *
 * Two messages of a customer are handled side by side, so a row is only ever changed from the state it was read in
 * (move): the second to come finds it changed and stops. The engine moves its row before the order: when the order's
 * status changes, the database closes a row that was left open (whatsapp_flow_follows_order).
 */

export interface StepRow {
    order_id: string; business_id: string; customer_phone: string; step: Step; first_message: string | null; asked_at: string; asks: number; nudged_at: string | null;
    order_ok_at: string | null; contact_ok_at: string | null; address_at: string | null; delivery_time: string | null;
    twin_of: string | null; twin_answer: "merge" | "cancel_one" | "cancel_both" | "keep" | "person" | null;
    deposit_reason: string | null; deposit_amount: number | null; deposit_state: "asked" | "proof" | "paid" | "waived" | null; waived_by: string | null;
    /** What they wrote last that only a person can answer. */
    said: string | null; said_at: string | null;
    /** «وصلنا كلامك» went out; the deposit was explained. */
    acked_at: string | null; explained_at: string | null;
    /** later: when we come back. cancel, pull: the step they were at; «edit»: asked what to change, and nothing said yet. */
    resume_at: string | null; back_to: string | null;
    fee_amount: number | null; fee_way: "transfer" | "courier" | "takes" | "covered" | null; reminders: number;
    done_at: string | null; result: string | null; created_at: string; updated_at: string;
}
export type Info = { name?: string; phone?: string; phone2?: string; address?: string; governorate?: string; address_original?: string } & Record<string, unknown>;
export interface StepOrder {
    id: string; ref_code: string | null; status: string; tags: string[] | null; notes: string | null; order_type: string | null; courier_code: string | null; created_at: string;
    shipping_cost: number | null; actual_shipping_cost: number | null; paid_amount: number | null; total_amount: number; customer_info: Info | null;
    confirmed_at: string | null; cancelled_at: string | null; cancelled_by: string | null; cancelled_from: string | null; cancel_reason: string | null; cancel_note: string | null;
    order_items: { variant_id: string | null; quantity: number; unmapped_name: string | null; variants?: { title: string | null; products: { name: string | null; description: string | null; image_url: string | null } | null } | null }[];
}
/** One order in the steps: what a message is handled with. */
export interface X { businessId: string; s: WhatsAppSettings; phone: string; row: StepRow; o: StepOrder }

export const TABLE = "whatsapp_confirm_flow";
const ORDER = "id, ref_code, status, tags, notes, order_type, courier_code, created_at, shipping_cost, actual_shipping_cost, paid_amount, total_amount, customer_info, confirmed_at, cancelled_at, cancelled_by, cancelled_from, cancel_reason, cancel_note, order_items(variant_id, quantity, unmapped_name, variants(title, products(name, description, image_url)))";
export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const now = () => new Date().toISOString();
export const lower = (s: unknown) => String(s ?? "").toLowerCase().trim();
export const since = (iso: string | null | undefined) => (iso ? Date.now() - Date.parse(iso) : Infinity);

export const waiting = (o: Pick<StepOrder, "status">) => lower(o.status) === "waiting";
export const cancelled = (o: Pick<StepOrder, "status">) => /^cancell?ed$/.test(lower(o.status));
/** Still in our hands: what they say can still reach the courier. */
export const editable = (o: Pick<StepOrder, "status" | "courier_code">) => ["waiting", "pending", "processing", "prepared"].includes(lower(o.status)) && !o.courier_code;
/** Neither over nor cancelled: there is still something to say about it. */
export const alive = (o: Pick<StepOrder, "status">) => !["cancelled", "canceled", "delivered", "collected", "returned"].includes(lower(o.status));

/** A row back at its beginning, whatever was answered before. */
export const FRESH = {
    order_ok_at: null, contact_ok_at: null, address_at: null, delivery_time: null, asks: 0, nudged_at: null, done_at: null, result: null,
    said: null, said_at: null, explained_at: null, resume_at: null, back_to: null, fee_amount: null, fee_way: null, reminders: 0,
} satisfies Partial<StepRow>;

// ---------------------------------------------------------------------------
// The words on the order
// ---------------------------------------------------------------------------

export { PHONE_LINE, TIME_LINE, timeSaid, withLine } from "@/lib/orders/order-notes";

export const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trim()}…` : s);
export function addressLine(o: StepOrder): string {
    const info = o.customer_info || {}, gov = governorateArabic(info.governorate) || (info.governorate === "New Cairo" ? "القاهرة الجديدة" : "");
    const address = cut(String(info.address || "").replace(/\s+/g, " ").trim() || "-", 320);
    return gov && !plain(address).includes(plain(gov)) ? `${address}، ${gov}` : address;
}
export const phonesOf = (o: StepOrder) => [...new Set([o.customer_info?.phone, o.customer_info?.phone2].flatMap(p => phonesIn(String(p || ""))))];
/** There is money on the order: that is its deposit, whatever was asked for. */
export const hasMoney = (o: Pick<StepOrder, "paid_amount">) => (Number(o.paid_amount) || 0) > 0;
export const due = (o: Pick<StepOrder, "total_amount" | "paid_amount">) => Math.round(Math.max(0, (Number(o.total_amount) || 0) - (Number(o.paid_amount) || 0)));
export const ref = (o: { id: string; ref_code?: string | null }) => String(o.ref_code || o.id.slice(0, 8)).toUpperCase();
/** The products as the customer reads them, and their names to know «الفوط» by. */
export const itemsOf = (x: Pick<X, "o">, max = 300) => itemsLine({ order_items: x.o.order_items as unknown as OrderRow["order_items"] }, max);
export const namesOf = (o: StepOrder) => (o.order_items || []).map(i => arabicProductLabel(i.variants?.products?.description) || i.unmapped_name || i.variants?.products?.name || "").filter(Boolean);
/** How long the delivery takes, as the customer is told. */
export const daysOf = (x: X) => (["Cairo", "Giza", "New Cairo"].includes(normalizeGovernorate(x.o.customer_info?.governorate) || "") ? x.s.confirm_steps.days.near : x.s.confirm_steps.days.far);

export const rule = (x: X) => ({ rule: x.s.address_check, governorate: x.o.customer_info?.governorate });
/** The address as it stands; good enough whatever it says when the check is off. */
export const reading = (x: X): AddressReading => {
    const r = readAddress(x.o.customer_info?.address, rule(x));
    return x.s.address_check.enabled ? r : { ...r, complete: true, missing: [] };
};

// ---------------------------------------------------------------------------
// Days, in Cairo
// ---------------------------------------------------------------------------

export const cairoToday = (t = Date.now()) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
export const cairoHour = (t = Date.now()) => Number(new Date(t).toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "Africa/Cairo" })) % 24;
export const plusDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
/** «الخميس 31 ديسمبر». */
export const dayName = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace("،", "");
/** That hour of that day in Cairo, summer or winter. */
export function cairoAt(ymd: string, hour: number): string {
    const utc = Date.parse(`${ymd}T${String(hour).padStart(2, "0")}:00:00Z`);
    return new Date(utc - ((cairoHour(utc) - hour + 24) % 24) * HOUR).toISOString();
}

// ---------------------------------------------------------------------------
// The row
// ---------------------------------------------------------------------------

export async function load(businessId: string, orderId: string): Promise<{ row: StepRow | null; o: StepOrder } | null> {
    const [row, o] = await Promise.all([
        admin.from(TABLE).select("*").eq("order_id", orderId).maybeSingle(),
        admin.from("orders").select(ORDER).eq("business_id", businessId).eq("id", orderId).maybeSingle(),
    ]);
    if (row.error || !o.data) return null;
    return { row: row.data as StepRow | null, o: o.data as unknown as StepOrder };
}

/** Changes the row only if nobody changed it since it was read; false: another message of theirs is being handled. */
export async function move(x: X, patch: Partial<StepRow>): Promise<boolean> {
    const { data, error } = await admin.from(TABLE).update({ ...patch, updated_at: now() }).eq("order_id", x.o.id).eq("updated_at", x.row.updated_at).select("*");
    if (error) console.error("confirm flow", error.message);
    if (!data?.length) return false;
    x.row = data[0] as StepRow;
    return true;
}

export async function open(businessId: string, s: WhatsAppSettings, phone: string, o: StepOrder, patch: Partial<StepRow> = {}): Promise<X | null> {
    const { data, error } = await admin.from(TABLE).upsert({ order_id: o.id, business_id: businessId, customer_phone: phone, ...patch, updated_at: now() }, { onConflict: "order_id" }).select("*").single();
    if (error || !data) { console.error("confirm flow", error?.message); return null; }
    return { businessId, s, phone, o, row: data as StepRow };
}

/** The order as it is now, after a function in the database changed it. */
export async function reload(x: X): Promise<boolean> {
    const at = await load(x.businessId, x.o.id);
    if (!at?.row) return false;
    x.o = at.o; x.row = at.row;
    return true;
}

// ---------------------------------------------------------------------------
// Saying
// ---------------------------------------------------------------------------

/** A question with its answers: up to 3 as buttons, more as a list (`list`: what opens it, and the line above its rows). */
export async function send(x: X, step: Step, body: string, options: Option[], list: [string, string] = LISTS.time, ack = false): Promise<boolean> {
    const text = cut(body, 1020), id = (o: Option) => (o.id.includes(":") ? o.id : `cf:${step}:${o.id}:${x.o.id}`);
    const interactive = options.length <= 3
        ? { type: "button", body: { text }, action: { buttons: options.map(o => ({ type: "reply", reply: { id: id(o), title: o.title } })) } }
        : { type: "list", body: { text }, action: { button: list[0], sections: [{ title: list[1], rows: options.map(o => ({ id: id(o), title: cut(o.title, 24), ...(o.description ? { description: cut(o.description, 72) } : {}) })) }] } };
    return await reply(x.businessId, x.phone, { type: "interactive", interactive }, text, x.o.id, { buttons: options.map(o => o.title), confirm_step: step }, "system", ack)
        || await say(x.businessId, x.phone, `${text}\n\n${options.map(o => `• ${o.title}`).join("\n")}`, x.o.id, ack);
}
/** Plain words. The same words again within `quiet` minutes are not said twice (two «تمام» in a row). */
export async function tell(x: X, text: string, quiet = 0): Promise<boolean> {
    if (quiet) {
        const { data } = await admin.from("whatsapp_messages").select("body").eq("business_id", x.businessId).eq("order_id", x.o.id).eq("direction", "out").not("type", "in", "(note,ack)")
            .gte("sent_at", new Date(Date.now() - quiet * MIN).toISOString()).order("sent_at", { ascending: false }).limit(1);
        if (data?.[0]?.body === text) return false;
    }
    return say(x.businessId, x.phone, text, x.o.id);
}

/** Only a moderator can do what they want: the order waits for one, who reads why on the card. */
export async function toPerson(x: X, why: string, text: string | null, patch: Partial<StepRow> = {}): Promise<boolean> {
    if (!(await move(x, { ...patch, step: "person" }))) return false;
    await note(x.o.id, why);
    if (text) await tell(x, text);
    return true;
}

const MEDIA: Record<string, string> = { audio: "[فويس]", image: "[صورة]", video: "[فيديو]", document: "[ملف]", sticker: "[ملصق]", contacts: "[رقم متبعت]", location: "[موقع]" };
export const wordsOf = (m: Incoming) => cut([MEDIA[String(m.type)] || "", String(m.body || "").replace(/\s+/g, " ").trim()].filter(Boolean).join(" ") || "[رسالة]", 400);
/** What they wrote, kept on the row for whoever takes the order: the card shows it. Several in a row are kept together. */
export async function flag(x: X, m: Incoming): Promise<void> {
    const words = wordsOf(m), before = x.row.said && since(x.row.said_at) < 2 * HOUR ? `${x.row.said} — ` : "";
    x.row.said = cut(`${before}${words}`, 500); x.row.said_at = now();
    await admin.from(TABLE).update({ said: x.row.said, said_at: x.row.said_at }).eq("order_id", x.o.id);
}

/** «وصلنا كلامك وحد من الفريق هيرد»: once in 6 hours, and the chat still waits for that reply (type «ack»). At a yes-or-edit question, with its buttons, so nobody waits for us to go on. */
export async function ack(x: X): Promise<void> {
    const { data } = await admin.from(TABLE).update({ acked_at: now() }).eq("order_id", x.o.id).or(`acked_at.is.null,acked_at.lt.${new Date(Date.now() - 6 * HOUR).toISOString()}`).select("order_id");
    if (!data?.length) return;
    const step = x.row.step, go = waiting(x.o) && (step === "order" || step === "contact") ? BUTTONS[step] : null;
    if (go) await send(x, step, SAY.teamGo(), go, undefined, true);
    else await say(x.businessId, x.phone, SAY.team(), x.o.id, true);
}

/** What one of the team wrote to them by hand, and how long ago, when it is the last thing they were told (a template does not count). Null: nobody is talking to them. */
export async function teamWrote(businessId: string, phone: string): Promise<{ ago: number; body: string } | null> {
    const { data } = await admin.from("whatsapp_messages").select("sent_by, template_name, sent_at, body").eq("business_id", businessId).eq("customer_phone", phone).eq("direction", "out").not("type", "in", "(note,ack)")
        .order("sent_at", { ascending: false }).limit(1);
    const last = data?.[0];
    return last?.sent_by?.includes("@") && !last.template_name ? { ago: since(last.sent_at), body: last.body || "" } : null;
}
export const teamTalking = async (businessId: string, phone: string) => (await teamWrote(businessId, phone))?.ago ?? null;

/** They wrote in the last 24 hours: free words may be sent. */
export async function windowOpen(businessId: string, phone: string): Promise<boolean> {
    const { count } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("customer_phone", phone).eq("direction", "in")
        .gte("sent_at", new Date(Date.now() - 23.8 * HOUR).toISOString());
    return !!count;
}
