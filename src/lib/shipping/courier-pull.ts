/**
 * What Engez and Kangaroo say of their open shipments, asked for by the same
 * cron as Telegraf's (courier-watch.ts): the order's status, and the failure
 * the follow-up page (logistics/issues) shows.
 *
 *  - Kangaroo: GetShipmentsPage2, in the API's own description (/swagger) but
 *    not in the document we were given. One call answers for 100 shipments,
 *    with the reason, the attempts and the courier's name.
 *  - Engez has no call for it. Its public tracking page takes one waybill and
 *    gives the history, without reasons. The webhook (engez-webhook.ts) is
 *    faster and brings the reason; this covers what it never told us (the
 *    first 80 shipments: it was not set up at Engez).
 *
 * An order's status moves only on news, a different state or one more attempt
 * than the order already has, so what the team set by hand stays.
 */
import { admin } from "@/lib/whatsapp/server";
import { cairoDayStart } from "@/lib/cairo-day";
import { syncStatusToEasyOrders } from "@/lib/easyorders";
import { logBusinessAction } from "@/lib/logs/actions-logger";
import { logIntegrationActivity } from "@/lib/logs/integration-logger";
import { engezMeaning, engezStatusId, nextStatus, type EngezConfig, type EngezMeaning } from "./engez";
import { noteLoss } from "./loss-alerts";
import type { Fee } from "./losses";
import { kangarooStatuses, type KangarooConfig, type KangarooShipment } from "./kangaroo";

export interface CourierWord {
    /** null: a status we do not know. */
    meaning: EngezMeaning | null;
    name: string;
    /** undefined: the courier did not say, and what we have is kept. */
    reason?: string | null;
    attempts: number;
    agent?: string | null;
    /** A parcel going back: did they pay the shipping at the door? */
    fee?: Fee;
    /** When the courier itself last moved it. Kangaroo gives the day only: its noon. */
    moved?: string | null;
}

export interface PulledOrder {
    id: string; ref_code: string | null; status: string | null; order_type: string | null; courier_code: string;
    courier_state: string | null; courier_state_name: string | null; courier_reason: string | null; courier_attempts: number | null; courier_agent: string | null; courier_moved_at: string | null;
}

/** A courier's own clock is Cairo's. */
const cairo = (ymd: string, minutes: number) => { const t = Date.parse(cairoDayStart(ymd)) + minutes * 60_000; return Number.isFinite(t) && t < Date.now() + 86_400_000 ? new Date(Math.min(t, Date.now())).toISOString() : null; };
const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim() || null;

// ---------------------------------------------------------------------------
// Kangaroo
// ---------------------------------------------------------------------------

const KANGAROO_REASON: Record<string, string> = {
    "phone no answer": "العميل مش بيرد", "phone closed": "موبايل العميل مقفول", "consignee canceled order": "العميل لغى الأوردر",
};
const SHIPPED: EngezMeaning = { status: "Shipped", state: null, moving: true };
const NOTHING: EngezMeaning = { status: null, state: null };
const FAILED: EngezMeaning = { status: "Hold To redeliver", state: "DEX" };
/** 13 is the request itself, 12 comes at the pickup, 15 «Under Process». 2 and 3 are branches; so is every «Hold @ … branch» (57, 59, 68). */
const KANGAROO: Record<number, [EngezMeaning, string]> = {
    13: [NOTHING, "في انتظار الاستلام"], 12: [SHIPPED, "استلمته الشركة"], 15: [NOTHING, "تحت الإجراء"],
    2: [SHIPPED, "في الطريق للفرع"], 3: [SHIPPED, "وصل الفرع"],
    4: [{ status: "Shipped", state: "OTD" }, "قيد التوصيل"],
    5: [{ status: "Delivered", state: "DTR" }, "تم التسليم"],
    6: [FAILED, "لم يتم التسليم"],
    14: [{ status: "Hold To redeliver", state: "HTR" }, "مؤجل للتسليم"],
    // Refused at the door: somebody calls before it turns back. As «a status we do not know» it stayed «قيد التوصيل».
    16: [FAILED, "رفض ودفع الشحن"], 17: [FAILED, "رفض ومدفعش الشحن"],
};
/** The last day anything was written on it. */
const kangarooMoved = (s: KangarooShipment): string | null => {
    const day = [s.AuditDate, s.PickupDate, s.ReceivingDate, s.DeliveryDate, s.Attempt1, s.Attempt2, s.Attempt3, s.Attempt4, s.Attempt5].flatMap(d => String(d || "").match(/^\d{4}-\d\d-\d\d/) || []).sort().at(-1);
    return day ? cairo(day, 12 * 60) : null;
};

export function kangarooWord(s: KangarooShipment): CourierWord {
    const raw = clean(s.StatusNameE) || `حالة ${s.StatusID}`;
    const said = clean(s.ReasonNameE) || clean(s.ReasonNameA);
    const reason = said ? KANGAROO_REASON[said.toLowerCase()] || said : null;
    let [meaning, name]: [EngezMeaning | null, string] = KANGAROO[s.StatusID] || [null, raw];
    if (!meaning && /^hold @/i.test(raw)) meaning = SHIPPED;
    else if (!meaning && /return|\brto\b|مرتجع|ارتجاع/i.test(raw)) meaning = { status: "Returning", state: "RTS" };
    // Back in a branch with the reason still on it: it failed, and nobody has settled it.
    if (reason && meaning && !meaning.state) [meaning, name] = [FAILED, "لم يتم التسليم"];
    // Handed over for another amount than asked: someone looks at the money first.
    if (meaning?.state === "DTR" && s.CollectedValue !== null && s.CollectedValue !== undefined && Math.abs(Number(s.CollectedValue) - Number(s.COD)) > 1) {
        return { meaning: { status: null, state: null, needsPerson: true }, name: `اتسلم بمبلغ ${s.CollectedValue} بدل ${s.COD}`, attempts: s.TotalAttempts || 0, moved: kangarooMoved(s) };
    }
    return { meaning, name, reason, attempts: s.TotalAttempts || 0, agent: clean(s.RunnerName), moved: kangarooMoved(s), ...(meaning?.state === "RTS" ? { fee: Number(s.CollectedValue) > 0 ? "paid" as const : "unpaid" as const } : {}) };
}

// ---------------------------------------------------------------------------
// Engez
// ---------------------------------------------------------------------------

const ENGEZ_SITE = "https://engiz-shipping.com/index.php";

/** The statuses on the tracking page, newest first. Empty when the page has none for that waybill. */
export function engezHistory(html: string, waybill: string): string[] {
    const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    return [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
        .map(m => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => text(c[1])))
        .flatMap(c => { const at = c.indexOf(waybill); return at >= 0 && c.length > at + 2 && c[at + 1] ? [c[at + 1]] : []; });
}

/** The date beside the newest of them: «27/12/2026 07:48 PM». */
export function engezMoved(html: string, waybill: string): string | null {
    const row = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => m[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ")).find(t => t.includes(waybill) && /\d{1,2}\/\d{1,2}\/\d{4}/.test(t));
    const m = row?.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!m) return null;
    const pad = (x: string) => x.padStart(2, "0"), h = m[6] ? Number(m[4]) % 12 + (/pm/i.test(m[6]) ? 12 : 0) : Number(m[4]);
    return cairo(`${m[3]}-${pad(m[2])}-${pad(m[1])}`, h * 60 + Number(m[5]));
}

/** The newest step that says something: a warehouse after a failure is only where the parcel sleeps. */
export function engezWord(history: string[]): CourierWord | null {
    if (!history.length) return null;
    const steps = history.map(name => { const id = engezStatusId(name); return { name, id, m: id === null ? null : engezMeaning(id) }; });
    const at = steps.findIndex(s => s.m === null || s.m.state || s.m.needsPerson);
    const s = steps[at] ?? steps.find(x => x.m?.moving) ?? steps[0];
    // On its way back: why, when the page says the customer refused it.
    const why = s.m?.state === "RTS" ? steps.slice(at).find(x => x.id !== null && [19, 20, 25].includes(x.id)) : undefined;
    // 20 «رفض الاستلام و تم دفع الشحن»; 25 and 19: refused, and nothing paid. Without one of them the page does not say.
    const fee: Fee = why?.id === 20 ? "paid" : why || s.id === 25 || s.id === 19 ? "unpaid" : null;
    return { meaning: s.m, name: s.name, ...(why ? { reason: why.name } : {}), ...(fee ? { fee } : {}), attempts: steps.filter(x => x.m?.state === "DEX").length };
}

export async function engezTrack(waybill: string): Promise<{ steps: string[]; moved: string | null }> {
    // A form sent by GET since 27 December 2026, when their site changed; before it, a POST to the first page.
    const res = await fetch(`${ENGEZ_SITE}?${new URLSearchParams({ landing_action: "track_local", lang: "ar", waybill })}`, {
        headers: { "User-Agent": "eCommerx/1.0" }, cache: "no-store", signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`Engez tracking answered ${res.status}`);
    const html = await res.text();
    return { steps: engezHistory(html, waybill), moved: engezMoved(html, waybill) };
}

// ---------------------------------------------------------------------------
// The orders
// ---------------------------------------------------------------------------

/** What to write on the order, or null when there is nothing new: what the courier said, and when it last moved the parcel. */
export function changesFor(o: PulledOrder, w: CourierWord): { patch: Record<string, unknown>; status: string | null } | null {
    const said = saidOf(o, w), moved = w.moved && (!o.courier_moved_at || Math.abs(Date.parse(w.moved) - Date.parse(o.courier_moved_at)) > 60_000) ? { courier_moved_at: w.moved } : null;
    return said || moved ? { patch: { ...said?.patch, ...moved }, status: said?.status ?? null } : null;
}
function saidOf(o: PulledOrder, w: CourierWord): { patch: Record<string, unknown>; status: string | null } | null {
    const m = w.meaning;
    // Unknown, or for a person: kept by name, so it is reported once.
    if (!m || m.needsPerson) return w.name === o.courier_state_name ? null : { patch: { courier_state_name: w.name }, status: null };
    const now = String(o.status || "").toLowerCase();
    // A stop on the way says nothing new about a parcel that failed or is going back.
    if (!m.state && ["DEX", "HTR", "RTS"].includes(o.courier_state || "")) return null;
    if (!m.state && !m.moving) return null;

    const news = m.state !== o.courier_state || (m.state === "DEX" && w.attempts > (o.courier_attempts || 0));
    const reason = w.reason === undefined ? (news ? null : o.courier_reason) : w.reason;
    const patch: Record<string, unknown> = {};
    if (m.state && (news || reason !== o.courier_reason)) {
        patch.courier_state = m.state;
        patch.courier_state_name = w.name;
        patch.courier_reason = reason;
        patch.courier_state_at = new Date().toISOString();
        if (news) patch.courier_redeliver_on = null;
    }
    if (w.attempts > (o.courier_attempts || 0)) patch.courier_attempts = w.attempts;
    if (w.agent && w.agent !== o.courier_agent) patch.courier_agent = w.agent;
    const status = news || (m.moving && now === "prepared") ? nextStatus(o.status, o.order_type, m) : null;
    if (status) patch.status = status;
    return Object.keys(patch).length ? { patch, status } : null;
}

type Courier = "Engez" | "Kangaroo";

async function apply(businessId: string, courier: Courier, o: PulledOrder, w: CourierWord): Promise<boolean> {
    const c = changesFor(o, w);
    if (!c) return false;
    // Only if it still is as it was read: someone may have changed it meanwhile.
    const { data, error } = await admin.from("orders").update(c.patch).eq("business_id", businessId).eq("id", o.id).eq("status", o.status || "").select("name:customer_info->>name");
    if (error) throw new Error(error.message);
    if (!data?.length) return false;
    const ref = o.ref_code || o.id.slice(0, 8);
    if (c.patch.courier_state) await noteLoss(businessId, courier, o.id, { state: String(c.patch.courier_state), reason: (c.patch.courier_reason as string | null) || w.name, fee: w.fee ?? null, attempts: w.attempts, agent: w.agent ?? o.courier_agent });
    if (c.status) {
        await logBusinessAction({
            businessId, userEmail: `System / ${courier}`, actionType: "update_status", entityType: "order", entityId: o.id,
            entityName: `Order #${ref} (${(data[0] as { name?: string }).name || "Customer"})`,
            changes: [{ field: "Status", old_value: o.status, new_value: c.status }],
            metadata: { courier_status: w.name, reason: w.reason ?? null, waybill: o.courier_code },
        });
        await syncStatusToEasyOrders(o.id, c.status, businessId).catch(e => console.error(`${courier} EasyOrders`, e));
    }
    if ((!w.meaning || w.meaning.needsPerson) && c.patch.courier_state_name) {
        await logIntegrationActivity(businessId, courier, w.meaning ? "error" : "info",
            `Order #${ref} (${o.courier_code}): ${w.name}. ${w.meaning ? "Check the money and the pieces" : "A status we do not know"}: the order was left as it is.`, { orderId: o.id });
    }
    return true;
}

const COLS = "id, ref_code, status, order_type, courier_code, courier_state, courier_state_name, courier_reason, courier_attempts, courier_agent, courier_moved_at";

export async function openOrders(businessId: string, companyId: string): Promise<PulledOrder[]> {
    const { data, error } = await admin.from("orders").select(COLS).eq("business_id", businessId).eq("shipping_company_id", companyId)
        .in("status", ["Prepared", "Shipped", "Hold To redeliver", "Returning"]).not("courier_code", "is", null).order("id").limit(1000);
    if (error) throw new Error(error.message);
    return (data || []) as PulledOrder[];
}

export async function pullKangaroo(businessId: string, config: KangarooConfig): Promise<{ seen: number; changed: number }> {
    if (!config.companyId || !config.accessToken || !config.shippingCompanyId) return { seen: 0, changed: 0 };
    const orders = await openOrders(businessId, config.shippingCompanyId);
    if (!orders.length) return { seen: 0, changed: 0 };
    const found = new Map((await kangarooStatuses({ companyId: config.companyId, accessToken: config.accessToken }, orders.map(o => o.courier_code)))
        .map(s => [String(s.AWB).toLowerCase(), s]));
    let seen = 0, changed = 0;
    for (const o of orders) {
        const s = found.get(o.courier_code.toLowerCase());
        if (!s) continue;
        seen++;
        if (await apply(businessId, "Kangaroo", o, kangarooWord(s))) changed++;
    }
    return { seen, changed };
}

/** One page per waybill, so a part of the open orders each run: `turn` moves through them. */
const ENGEZ_PER_RUN = 32;

export async function pullEngez(businessId: string, config: EngezConfig, turn: number): Promise<{ seen: number; changed: number }> {
    if (!config.shippingCompanyId) return { seen: 0, changed: 0 };
    const all = await openOrders(businessId, config.shippingCompanyId);
    if (!all.length) return { seen: 0, changed: 0 };
    const parts = Math.ceil(all.length / ENGEZ_PER_RUN);
    const orders = all.filter((_, i) => i % parts === turn % parts);
    let next = 0, seen = 0, changed = 0, failed: unknown = null;
    const worker = async () => {
        while (next < orders.length) {
            const o = orders[next++];
            try {
                const page = await engezTrack(o.courier_code), w = engezWord(page.steps);
                if (!w) continue;
                w.moved = page.moved;
                seen++;
                if (await apply(businessId, "Engez", o, w)) changed++;
            } catch (e) { failed = e; }
        }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    // Nothing read at all: the site is down, or its page changed.
    if (!seen) throw failed instanceof Error ? failed : new Error("Engez's tracking page showed no status for any waybill");
    return { seen, changed };
}

/** Every 3 minutes: Kangaroo on every third run, a part of Engez's orders on the others. */
export async function pullOtherCouriers(businessId: string, engez: EngezConfig | null, kangaroo: KangarooConfig | null, now = Date.now()): Promise<{ courier: Courier; seen: number; changed: number; error?: string } | null> {
    const run = Math.floor(now / 180_000);
    const courier: Courier = kangaroo?.enabled && (run % 3 === 0 || !engez?.enabled) ? "Kangaroo" : "Engez";
    if (courier === "Engez" && !engez?.enabled) return null;
    try {
        const r = courier === "Kangaroo" ? await pullKangaroo(businessId, kangaroo!) : await pullEngez(businessId, engez!, run - Math.floor(run / 3));
        return { courier, ...r };
    } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.error(`courier-pull ${courier}`, error);
        // Once an hour at most: a courier that is down stays down for a while.
        if (run % 20 < 3) await logIntegrationActivity(businessId, courier, "error", `Reading ${courier}'s statuses failed: ${error}`);
        return { courier, seen: 0, changed: 0, error };
    }
}
