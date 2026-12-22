/**
 * The couriers the logistics page sends orders to by API, behind one shape:
 * courier-actions.ts and the send dialog do not know which one they talk to.
 */
import { cancelAtEngez, engezOf, engezOrderId, engezPlaces, sendToEngez } from "./engez";
import { cancelAtKangaroo, kangarooCityId, kangarooOf, KANGAROO_BOOK, sendToKangaroo } from "./kangaroo";
import { cancelAtTelegraph, sendToTelegraph, telegraphAreas, type TelegraphConfig } from "./telegraph-api";
import type { AreaBook, ShipmentKind } from "./telegraph-sheet";

export type SendCourier = "telegraph" | "engez" | "kangaroo";

export interface CourierShipment {
    /** The number the courier knows the order by. */
    ref: string;
    kind: ShipmentKind;
    areaId: string;
    name: string;
    phone: string;
    phone2: string | null;
    address: string;
    /** What is in the parcel: the products line, and in Arabic. */
    items: string;
    contents: string;
    pieces: number;
    /** What the courier collects; negative when it hands the customer money. */
    amount: number;
    notes: string;
    sender: string;
}

export type CourierSent = { ref: string } & ({ ok: true; waybill: string; /** It was there before this send. */ existed: boolean } | { ok: false; message: string });

export interface CourierPlaces {
    book: AreaBook;
    /** `cost` null: the rate on the company's card. */
    areaOf: (gov: string, area: string, kind: ShipmentKind) => { id: string; cost: number | null } | null;
}

export interface CourierSender {
    /** «انجز» in messages, and its name in the logs. */
    ar: string;
    log: "Telegraph" | "Engez" | "Kangaroo";
    shippingCompanyId: string | null;
    /** Kinds it does not take, and what to tell the user. */
    refuses?: Partial<Record<ShipmentKind, string>>;
    /** The number an order goes under, after this many cancelled shipments. */
    orderId: (ref: string, cancelled: number) => string;
    /** A cancelled waybill number stays dead (Engez); otherwise it is used again. */
    burnsNumbers: boolean;
    places: () => Promise<CourierPlaces>;
    send: (shipments: CourierShipment[]) => Promise<CourierSent[]>;
    cancel: (waybill: string) => Promise<{ ok: boolean; message?: string }>;
}

export const COURIER_AR: Record<SendCourier, string> = { telegraph: "تليغراف", engez: "انجز", kangaroo: "كانجارو" };

/** The courier as this business set it up, or null when it is off or its login is missing. */
export function courierSender(courier: SendCourier, themeConfig: unknown): CourierSender | null {
    if (courier === "telegraph") {
        const c = (themeConfig as { integrations?: { shipping?: { telegraph?: TelegraphConfig & { shippingCompanyId?: string } } } } | null)?.integrations?.shipping?.telegraph;
        if (!c?.enabled || !c.username || !c.password) return null;
        return {
            ar: COURIER_AR.telegraph, log: "Telegraph", shippingCompanyId: c.shippingCompanyId || null, orderId: ref => ref, burnsNumbers: false,
            places: async () => {
                const p = await telegraphAreas(c);
                return { book: p.book, areaOf: (gov, area) => { const id = p.idOf(gov, area); return id ? { id, cost: null } : null; } };
            },
            send: s => sendToTelegraph(c, s),
            cancel: w => cancelAtTelegraph(c, w),
        };
    }
    if (courier === "engez") {
        const c = engezOf(themeConfig);
        if (!c?.enabled || !c.username || !c.password) return null;
        const login = { username: c.username, password: c.password };
        return {
            ar: COURIER_AR.engez, log: "Engez", shippingCompanyId: c.shippingCompanyId || null, orderId: engezOrderId, burnsNumbers: true,
            places: async () => {
                const p = await engezPlaces(login);
                return {
                    book: p.book,
                    areaOf: (gov, area, kind) => {
                        const s = p.sectorOf(gov, area);
                        return s && { id: s.id, cost: kind === "exchange" ? s.replace ?? s.delivery : s.delivery };
                    },
                };
            },
            send: s => sendToEngez(login, s),
            cancel: w => cancelAtEngez(login, w),
        };
    }
    const c = kangarooOf(themeConfig);
    if (!c?.enabled || !c.companyId || !c.accessToken) return null;
    const login = { companyId: c.companyId, accessToken: c.accessToken };
    return {
        ar: COURIER_AR.kangaroo, log: "Kangaroo", shippingCompanyId: c.shippingCompanyId || null, orderId: ref => ref, burnsNumbers: false,
        refuses: { return: "كانجارو مالهاش خدمة استرجاع من العميل. ابعته مع شركة تانية." },
        places: async () => ({
            book: KANGAROO_BOOK,
            areaOf: (gov, area) => { const id = kangarooCityId(gov, area); return id === null ? null : { id: String(id), cost: null }; },
        }),
        send: s => sendToKangaroo(login, c, s),
        cancel: w => cancelAtKangaroo(login, w),
    };
}
