/**
 * Kangaroo courier, on VSoft's API (vsoftapi.com-eg.net, V6): orders sent as
 * shipments, and cancelling them.
 *
 * What its documentation does not say, found by trying it (22 Dec 2026):
 *  - A request without a User-Agent answers 500 «حدث خطأ غير محدد»; more than
 *    two a second answer 429.
 *  - The waybill number can be ours: it is the order's own number (89ac3679),
 *    up to 20 characters. Sent twice it is refused («رقم الشحنة موجود بالفعل»),
 *    so an order never becomes two parcels. Once cancelled, the same number
 *    can be sent again.
 *  - One bad shipment and nothing of the request is created, `allMustValid` or
 *    not: the bad ones are set aside and the rest sent again.
 *  - It has no service for fetching a return from a customer.
 *  - Statuses can be asked for, though our document leaves it out: see
 *    kangarooStatuses, and /swagger on the same address for every call.
 */
import type { CourierSent, CourierShipment } from "./courier-senders";
import { KANGAROO_CITIES } from "./kangaroo-cities";
import { cellText, type AreaBook, type SheetRow } from "./telegraph-sheet";

const API = "https://vsoftapi.com-eg.net/api/ClientUsers/V6";
const TIMEOUT_MS = 15_000;

export interface KangarooConfig {
    enabled?: boolean;
    companyId?: string;
    accessToken?: string;
    shippingCompanyId?: string;
    /** Printed as the sender on Kangaroo's side. */
    senderPhone?: string;
    senderAddress?: string;
}

export function kangarooOf(themeConfig: unknown): KangarooConfig | null {
    return (themeConfig as { integrations?: { shipping?: { kangaroo?: KangarooConfig } } } | null)?.integrations?.shipping?.kangaroo ?? null;
}

type Login = { companyId: string; accessToken: string };

/** One call. Asked again once when Kangaroo is busy or does not answer: every call here is safe to repeat. */
async function call(path: string, login: Login, body?: unknown): Promise<unknown> {
    for (let attempt = 1; ; attempt++) {
        let res: Response, text: string;
        try {
            res = await fetch(`${API}/${path}`, {
                method: body === undefined ? "GET" : "POST",
                headers: { AccessToken: login.accessToken, CompanyID: login.companyId, "Content-Type": "application/json", "User-Agent": "eCommerx/1.0" },
                body: body === undefined ? undefined : JSON.stringify(body),
                cache: "no-store",
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            text = await res.text();
        } catch {
            if (attempt < 2) continue;
            throw new Error("كانجارو ماردتش. ابعت تاني من غير ما تغيّر حاجة، الشحنة مش هتتكرر.");
        }
        if (res.status === 429 && attempt < 4) { await new Promise(r => setTimeout(r, 1100 * attempt)); continue; }
        if (res.status === 401 || res.status === 403) throw new Error("كانجارو رفضت كود الشركة أو الـ Token. راجعهم في الإعدادات.");
        if (res.status === 429) throw new Error("طلبات كتير على كانجارو في نفس الوقت. استنى شوية وجرّب تاني.");
        try { return JSON.parse(text); } catch { throw new Error(`كانجارو ردت برد مش مفهوم (${res.status}).`); }
    }
}

// ---------------------------------------------------------------------------
// Cities
// ---------------------------------------------------------------------------

export const KANGAROO_BOOK: AreaBook = Object.fromEntries(Object.entries(KANGAROO_CITIES).map(([g, list]) => [g, list.map(([, name]) => name)]));
export const kangarooCityId = (gov: string, city: string): number | null => KANGAROO_CITIES[gov]?.find(([, name]) => name === city)?.[0] ?? null;

/** Asks for the cities with this login: how many Kangaroo has, or why not. */
export async function kangarooTest(login: Login): Promise<number> {
    const out = await call("GetCities", login);
    if (!Array.isArray(out) || !out.length) throw new Error("كانجارو مارجعتش قايمة المدن.");
    return out.length;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** GetProducts: 1 «E-Commerce», 9 «استبدال او فلايرات». */
const PRODUCT = { normal: 1, exchange: 9 } as const;

function payload(s: CourierShipment, config: KangarooConfig) {
    return {
        awb: s.ref, toRef: s.ref,
        fromCityID: 0, fromCity: "", fromAddress: config.senderAddress || s.sender, fromPhone: config.senderPhone || "", fromContactPerson: s.sender,
        toCityID: Number(s.areaId), toConsigneeName: s.name.slice(0, 100), toContactPerson: s.name.slice(0, 100),
        toAddress: s.address.slice(0, 250), toAddress2: "", toPhone: s.phone, toMobile: s.phone2 || s.phone,
        productID: s.kind === "exchange" ? PRODUCT.exchange : PRODUCT.normal,
        cod: s.amount, weight: 1, pieces: s.pieces || 1,
        contents: (s.items || s.contents).slice(0, 250), specialInstuctions: s.notes.slice(0, 250),
        // «طرد مقابل طرد»: the courier takes the old piece as it hands over the new one.
        awBxAWB: s.kind === "exchange",
        // The owner's rule for every courier: no opening before it is received.
        allowToOpenShipment: false,
        fromLat: 0, fromLng: 0, toLat: 0, toLng: 0,
    };
}

interface Answer {
    generalResponse?: { success?: boolean; message?: string };
    successResponses?: { awb?: string }[];
    badResponses?: { awb?: string; errors?: { message?: string }[] | null }[];
    message?: string;
}

const EXISTS = /موجود بالفعل/;

export async function sendToKangaroo(login: Login, config: KangarooConfig, shipments: CourierShipment[]): Promise<CourierSent[]> {
    const done = new Map<string, CourierSent>();
    let left = shipments;
    for (let round = 0; left.length && round < 4; round++) {
        const out = await call("SaveShipmentEx", login, { allMustValid: true, hasAWBs: true, shipments: left.map(s => payload(s, config)) }) as Answer;
        if (out?.generalResponse?.success) {
            const made = new Set((out.successResponses || []).map(r => String(r.awb || "").toLowerCase()));
            for (const s of left) {
                done.set(s.ref, made.has(s.ref.toLowerCase()) ? { ref: s.ref, ok: true, waybill: s.ref, existed: false }
                    : { ref: s.ref, ok: false, message: "كانجارو ماأكدتش الأوردر ده. دوّر عليه عندهم قبل ما تبعته تاني." });
            }
            left = [];
            break;
        }
        const bad = new Map((out?.badResponses || []).map(b => [String(b.awb || "").toLowerCase(), (b.errors || []).map(e => String(e.message || "")).join(" ")]));
        const next = left.filter(s => !bad.has(s.ref.toLowerCase()));
        // Refused, and not because of any one order.
        if (next.length === left.length) throw new Error(`كانجارو رفضت الشحنات: ${out?.generalResponse?.message || out?.message || "من غير سبب"}`);
        for (const s of left) {
            const said = bad.get(s.ref.toLowerCase());
            if (said === undefined) continue;
            const why = said.replace(new RegExp(`^${s.ref}\\s*-\\s*`, "i"), "").replace(/[\s-]+$/, "");
            // Already there under this number: an earlier send whose answer was lost.
            done.set(s.ref, EXISTS.test(said) ? { ref: s.ref, ok: true, waybill: s.ref, existed: true } : { ref: s.ref, ok: false, message: why || "كانجارو رفضت الشحنة من غير سبب" });
        }
        left = next;
    }
    for (const s of left) done.set(s.ref, { ref: s.ref, ok: false, message: "ماتبعتش بسبب أخطاء في أوردرات تانية. صلّحها وابعته تاني." });
    return shipments.map(s => done.get(s.ref)!);
}

export async function cancelAtKangaroo(login: Login, waybill: string): Promise<{ ok: boolean; message?: string }> {
    const out = await call("CancelShipment", login, { awb: waybill, notes: "إلغاء من السيستم" }) as { IsCanceled?: boolean; ErrorMessage?: string; message?: string };
    return out?.IsCanceled === true ? { ok: true } : { ok: false, message: out?.ErrorMessage || out?.message || "كانجارو ماقبلتش الإلغاء" };
}

// ---------------------------------------------------------------------------
// Statuses
// ---------------------------------------------------------------------------

export interface KangarooShipment {
    AWB: string; StatusID: number; StatusNameE: string | null; ReasonNameE: string | null; ReasonNameA: string | null;
    TotalAttempts: number | null; RunnerName: string | null; COD: number; CollectedValue: number | null;
    /** Days, «2026-12-29» with or without a time; "" when there is none. */
    AuditDate?: string | null; PickupDate?: string | null; ReceivingDate?: string | null; DeliveryDate?: string | null;
    Attempt1?: string | null; Attempt2?: string | null; Attempt3?: string | null; Attempt4?: string | null; Attempt5?: string | null;
}

/** Where these waybills are now (courier-pull.ts makes sense of it). Ones Kangaroo does not know are left out. */
export async function kangarooStatuses(login: Login, waybills: string[]): Promise<KangarooShipment[]> {
    const out: KangarooShipment[] = [];
    const day = (offset: number) => `${new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)}T00:00:00`;
    for (let i = 0; i < waybills.length; i += 100) {
        const part = waybills.slice(i, i + 100);
        const r = await call("GetShipmentsPage2", login, {
            fromDate: day(-120), toDate: day(2), pageParam: { pageSize: 100, pageNumber: 1 }, serial: 0, awBs: part.join(","), reFs: "",
            consigneeName: "", phone: "", pickupNo: 0, language: "", accountID: 0, userID: 0, mainStatusID: 0, subAccountID: 0,
        }) as { shipments?: KangarooShipment[] };
        if (!Array.isArray(r?.shipments)) throw new Error("كانجارو مارجعتش حالات الشحنات.");
        out.push(...r.shipments);
    }
    return out;
}

// ---------------------------------------------------------------------------
// The upload sheet (ManualAWB.xlsx), for when the API is down
// ---------------------------------------------------------------------------

export const KANGAROO_TEMPLATE_URL = "/templates/kangaroo-shipments.xlsx";
export const KANGAROO_MAX_PER_FILE = 100;

export function kangarooValues(r: SheetRow): Record<string, string | number> {
    return {
        A: r.ref, B: cellText(r.name), C: cellText(r.address), E: r.phone, F: r.phone2 || r.phone, G: r.area,
        H: cellText(r.items || r.contents), I: 1, J: r.pieces || 1, K: cellText(r.notes), L: r.ref, M: cellText(r.name), N: r.amount,
        O: r.kind === "exchange" ? 1 : 0, AA: cellText(r.sender),
    };
}
