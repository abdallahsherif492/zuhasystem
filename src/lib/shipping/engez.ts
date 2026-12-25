/**
 * Engez («انجز», engiz-shipping.com) courier API: orders sent as shipments,
 * cancelling them, and what each of its statuses means for an order.
 *
 * What its documentation does not say, found by trying it (22 Dec 2026):
 *  - The waybill number is always Engez's own (NZ78332); a `waybill` sent with
 *    the shipment is ignored. Our order number goes as `order_id`.
 *  - A shipment with the same phone, product, price and address as an open one
 *    is not created: Engez answers with the older one, whatever the order_id.
 *    So the order number is written into the product's name and description:
 *    two orders of one customer never share a waybill, and sending the same
 *    order again returns the waybill it already has instead of a second parcel.
 *  - An order_id is used once, for good: sent again it answers «Order Id Exists»
 *    with the shipment it has, even a cancelled one. A cancelled
 *    order therefore goes again under a new number (engezOrderId).
 *  - One bad shipment answers {"Shipment No.": n, "Error": …} for the whole
 *    request, but the ones before it were created. Sending the rest again is
 *    safe for the same reason.
 *  - There is no call to ask for a shipment's status: they come to the webhook
 *    (api/webhooks/engez), and its public tracking page shows them
 *    (courier-pull.ts).
 */
import type { CourierSent, CourierShipment } from "./courier-senders";
import type { AreaBook, ShipmentKind } from "./telegraph-sheet";

export const ENGEZ_API = "https://engiz-shipping.com/api/shipment.php";
/** The header Engez sends our key in (set in its webhook settings). */
export const ENGEZ_WEBHOOK_HEADER = "x-engez-key";

export interface EngezConfig {
    enabled?: boolean;
    username?: string;
    password?: string;
    shippingCompanyId?: string;
    /** The key Engez must send with every status. */
    webhookKey?: string;
}

export function engezOf(themeConfig: unknown): EngezConfig | null {
    return (themeConfig as { integrations?: { shipping?: { engez?: EngezConfig } } } | null)?.integrations?.shipping?.engez ?? null;
}

type Login = { username: string; password: string };

const TIMEOUT_MS = 12_000;

/** One call. Asked again once when Engez does not answer: every call here is safe to repeat. */
async function call(action: string, login: Login, body: Record<string, unknown> = {}): Promise<unknown> {
    for (let attempt = 1; ; attempt++) {
        let res: Response, text: string;
        try {
            res = await fetch(`${ENGEZ_API}?action=${action}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ user: login.username, password: login.password, ...body }),
                cache: "no-store",
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            text = await res.text();
        } catch {
            if (attempt < 2) continue;
            throw new Error("انجز ماردتش. ابعت تاني من غير ما تغيّر حاجة، الشحنة مش هتتكرر.");
        }
        if (res.status === 401 || /user not found/i.test(text)) throw new Error("انجز رفضت بيانات الدخول. راجعها في الإعدادات.");
        if (res.status === 429) throw new Error("طلبات كتير على انجز في نفس الدقيقة. استنى دقيقة وجرّب تاني.");
        try { return JSON.parse(text); } catch {
            throw new Error(`انجز ردت برد مش مفهوم (${res.status}).`);
        }
    }
}

// ---------------------------------------------------------------------------
// Areas and what each costs
// ---------------------------------------------------------------------------

interface Sector { id: number | string; name: string; gov_name: string }
interface Cost { sector_id: number | string; costing_delivery: number | string; costing_replace: number | string }
export interface EngezPlaces {
    /** City → its areas, spelled as Engez spells them (trailing spaces included). */
    book: AreaBook;
    sectorOf: (gov: string, area: string) => { id: string; delivery: number | null; replace: number | null } | null;
}

const placesCache = new Map<string, { at: number; places: EngezPlaces }>();
const PLACES_MS = 6 * 60 * 60 * 1000;

export async function engezPlaces(login: Login): Promise<EngezPlaces> {
    const hit = placesCache.get(login.username);
    if (hit && Date.now() - hit.at < PLACES_MS) return hit.places;
    const [sectors, costs] = await Promise.all([
        call("getAllSectors", login) as Promise<Sector[]>,
        // Without the prices an order still goes, at the rate on the company's card.
        (call("getAllDeliveryCost", login) as Promise<Cost[]>).catch(() => [] as Cost[]),
    ]);
    if (!Array.isArray(sectors) || !sectors.length) throw new Error("انجز مارجعتش قايمة المناطق.");
    const costOf = new Map((Array.isArray(costs) ? costs : []).map(c => [String(c.sector_id), c]));
    const num = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
    const book: AreaBook = {};
    const ids = new Map<string, { id: string; delivery: number | null; replace: number | null }>();
    for (const s of sectors) {
        const gov = String(s.gov_name ?? ""), area = String(s.name ?? "");
        if (!gov.trim() || !area.trim()) continue;
        const key = `${gov}|${area}`;
        // A few areas are listed twice under one city, at the same price: the first is used.
        if (ids.has(key)) continue;
        (book[gov] ||= []).push(area);
        const c = costOf.get(String(s.id));
        ids.set(key, { id: String(s.id), delivery: num(c?.costing_delivery), replace: num(c?.costing_replace) });
    }
    const places: EngezPlaces = { book, sectorOf: (gov, area) => ids.get(`${gov}|${area}`) ?? null };
    placesCache.set(login.username, { at: Date.now(), places });
    return places;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** The number an order goes to Engez under: its own, and -2, -3 … after each cancelled shipment. */
export const engezOrderId = (ref: string, cancelled: number) => (cancelled > 0 ? `${ref}-${cancelled + 1}` : ref);
/** Back from it: 89ac3679-2 → 89ac3679, re-89ac3679-2 → re-89ac3679. */
export const engezOrderRef = (orderId: string) => orderId.replace(/^#/, "").toLowerCase().replace(/^((?:re-)?[0-9a-z]{8})-\d{1,2}$/, "$1");

const SERVICE: Record<ShipmentKind, number> = { normal: 1, exchange: 2, return: 3 };

export function engezPayload(s: CourierShipment): Record<string, unknown> {
    return {
        sector_id: s.areaId,
        // The order number first: see the note on repeated shipments above.
        product_name: `#${s.ref} - ${s.items || s.contents}`.slice(0, 250),
        product_desc: `أوردر #${s.ref}: ${s.contents || s.items}`,
        phone_1: s.phone,
        ...(s.phone2 ? { phone_2: s.phone2 } : {}),
        service_type: SERVICE[s.kind],
        price: Math.round(s.amount),
        weight: "1",
        address: s.address,
        notes: s.notes,
        client_name: s.name.slice(0, 250),
        order_id: s.ref,
        quantity: String(s.pieces || 1),
        sender_name: s.sender,
        // The owner's rule for every courier: no opening before it is received.
        allow_open: "0",
        allow_partial: "0",
    };
}

const ERROR_AR: [RegExp, string][] = [
    [/mobile|phone/i, "رقم الموبايل مش مقبول عند انجز"],
    [/sector/i, "المنطقة مش مقبولة عند انجز"],
    [/address/i, "العنوان ناقص"],
    [/price|cod/i, "مبلغ التحصيل مش مقبول عند انجز"],
    [/name/i, "اسم العميل ناقص"],
];
const errorAr = (e: unknown) => {
    const t = String(e ?? "").trim();
    const ar = ERROR_AR.find(([re]) => re.test(t))?.[1];
    return ar ? `${ar} (${t})` : t || "انجز رفضت الشحنة من غير سبب";
};

interface Answer { waybill?: string; order_id?: string; Error?: string; error?: string; message?: string }

/**
 * Sends the shipments in one request, as Engez asks. When it stops at a bad
 * one, that one is set aside with its reason and the rest are sent again.
 */
export async function sendToEngez(login: Login, shipments: CourierShipment[]): Promise<CourierSent[]> {
    const done = new Map<string, CourierSent>();
    let left = shipments;
    for (let round = 0; left.length && round < 6; round++) {
        const out = await call("addBulkShipments", login, { shipments: left.map(engezPayload) });
        if (Array.isArray(out)) {
            const byRef = new Map((out as Answer[]).filter(a => a?.order_id).map(a => [String(a.order_id).toLowerCase(), a]));
            for (const s of left) {
                const a = byRef.get(s.ref.toLowerCase());
                done.set(s.ref, a?.waybill
                    ? { ref: s.ref, ok: true, waybill: String(a.waybill), existed: !!a.error }
                    : { ref: s.ref, ok: false, message: a ? errorAr(a.Error || a.error || a.message) : "انجز مارجعتش رقم بوليصة للأوردر ده. دوّر عليه عندهم قبل ما تبعته تاني." });
            }
            left = [];
            break;
        }
        const o = (out || {}) as Record<string, unknown>;
        const at = Number(o["Shipment No."]);
        const why = errorAr(o.Error || o.error || o.message);
        if (!Number.isInteger(at) || at < 1 || at > left.length) throw new Error(why);
        const bad = left[at - 1];
        done.set(bad.ref, { ref: bad.ref, ok: false, message: why });
        left = left.filter(s => s !== bad);
    }
    for (const s of left) done.set(s.ref, { ref: s.ref, ok: false, message: "ماتبعتش بسبب أخطاء في أوردرات تانية. صلّحها وابعته تاني." });
    return shipments.map(s => done.get(s.ref)!);
}

export async function cancelAtEngez(login: Login, waybill: string): Promise<{ ok: boolean; message?: string }> {
    const out = await call("cancelShipments", login, { waybills: [waybill] });
    const a = (Array.isArray(out) ? out[0] : out) as { status?: boolean; error?: string; Error?: string; message?: string } | undefined;
    return a?.status === true ? { ok: true } : { ok: false, message: String(a?.error || a?.Error || a?.message || "انجز ماقبلتش الإلغاء") };
}

// ---------------------------------------------------------------------------
// Statuses
// ---------------------------------------------------------------------------

/**
 * What an Engez status does. `state` uses the codes the shipping follow-up
 * page already works with (Telegraf's): DEX «لم يتم التسليم», HTR «مؤجل»,
 * RTS going back, OTD out for delivery, DTR delivered.
 *
 * `moving`: only a step on the way (a warehouse, a branch). It makes an order
 * Shipped, but does not take a failed or returning one off the follow-up list:
 * the parcel goes back to the branch every evening.
 */
export interface EngezMeaning { status: string | null; state: "DEX" | "HTR" | "RTS" | "OTD" | "DTR" | null; moving?: true; needsPerson?: true }

const MEANING: Record<number, EngezMeaning> = {};
const set = (ids: number[], m: EngezMeaning) => ids.forEach(id => { MEANING[id] = m; });
// Picked up, warehouse, branch transfers, sorting, ready to deliver.
set([2, 3, 16, 26, 115, 125, 400, 450, 700, 750], { status: "Shipped", state: null, moving: true });
set([4], { status: "Shipped", state: "OTD" });
// 17 is an exchange handed over (the return piece taken).
set([5, 17], { status: "Delivered", state: "DTR" });
set([6, 800], { status: "Hold To redeliver", state: "HTR" });
// Failed, refused before arrival, refused without paying, waiting for the
// sender: nothing has gone back yet, and a call can still save it.
set([13, 19, 25, 100], { status: "Hold To redeliver", state: "DEX" });
// Refused and paid the shipping; returns at every step, up to «تم الارتجاع
// للراسل». Never Returned from here: the warehouse says that, with what came
// back sound (it puts the stock back).
set([20, 7, 8, 14, 24, 27, 28, 31, 105, 135], { status: "Returning", state: "RTS" });
// Part delivered: the money and the pieces need someone to look.
set([18, 21, 22], { status: null, state: null, needsPerson: true });
// 1, 32, 330 (pickup asked for or assigned), 155, 110, 120, 350 (cancelled): nothing moves.
set([1, 32, 330, 155, 110, 120, 350], { status: null, state: null });

/** The shipment was cancelled, here or on Engez's own site. */
export const ENGEZ_CANCELLED = 350;

/** null: a status Engez did not document. */
export const engezMeaning = (statusId: unknown): EngezMeaning | null => MEANING[Number(statusId)] ?? null;

/** Its status names, as its API document lists them (page 6). */
const STATUS_NAME: Record<string, number> = {
    "طلب بيك أب": 1, "تم استلام البيك أب": 2, "تم الاستلام في المخزن": 3, "قيد التوصيل": 4, "تسليم ناجح": 5, "شحنة مؤجلة": 6,
    "تم الارتجاع للمخزن": 7, "تقفيل المرتجع": 8, "فشل التسليم": 13, "تم الارتجاع للراسل": 14, "تحويل لفرع اخر": 16, "استبدال او استلام طرد": 17,
    "تسليم جزئي": 18, "رفض قبل الوصول": 19, "رفض الاستلام و تم دفع الشحن": 20, "مرتجع جزئي": 21, "مرتجع استبدال": 22, "طرد مرتجع": 24,
    "رفض الاستلام و رفض والدفع": 25, "في الطريق إلي الفرع": 26, "في الطريق للتاجر": 27, "مرتجعات الى": 28, "مرتجعات بالفرع": 31, "تخصيص البيك أب": 32,
    "معلقة (متابعة مع الراسل)": 100, "مرتجعات انتجريشن": 105, "خروج للمخزن وعدم وصول": 110, "استلام انتجريشن": 115, "وصول لمخزن خطأ": 120,
    "استلام في الفرع": 125, "مرتجعات فى الطريق": 135, "جاهز للاستلام (بواسطة الراسل)": 155, "توجيه إلى منطقة التوزيع": 400, "توجيه من منطقة التوزيع": 450,
    "جاهز للتسليم": 700, "جاهز للاستلام (واتساب)": 750, "تأجيل (عبر الواتساب)": 800,
};
/** The same letters however they are typed (أ/ا، ى/ي). */
const plain = (s: string) => s.replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();
const ID_OF = new Map(Object.entries(STATUS_NAME).map(([name, id]) => [plain(name), id]));
/** From the tracking page's words: «تم الاستلام في المخزن - فرع فيصل» is 3. null: not in the list. */
export const engezStatusId = (name: string): number | null => ID_OF.get(plain(name)) ?? ID_OF.get(plain(name.split(" - ")[0])) ?? null;

const FINAL = new Set(["delivered", "collected", "returned", "cancelled", "unavailable", "lost", "damaged"]);
const STUCK = new Set(["hold to redeliver", "returning"]);

/**
 * The status an order moves to, or null to leave it. A return's own order (the
 * courier fetches the piece from the customer) only ever becomes Shipped:
 * Engez's delivery words mean something else there, and the request's page
 * closes it.
 */
export function nextStatus(current: string | null, orderType: string | null, m: EngezMeaning): string | null {
    const now = String(current || "").toLowerCase().trim();
    if (!m.status || FINAL.has(now) || m.status.toLowerCase() === now) return null;
    if (m.moving && STUCK.has(now)) return null;
    if (String(orderType || "").toLowerCase() === "return" && m.status !== "Shipped") return null;
    return m.status;
}
