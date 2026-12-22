import type { CourierSent, CourierShipment } from "@/lib/shipping/courier-senders";
import { egyptMobile, placeOf, telegraphGovernorate, type AreaBook, type ShipmentKind } from "@/lib/shipping/telegraph-sheet";

/**
 * Telegraph's own API (the «Accurate» GraphQL at system.telegraphex.com), for
 * the shipments that skip the sheet: the orders sent from the logistics page
 * («ارسال لشركة الشحن»), and a return made from a customer's request
 * («طلبات الاسترجاع»), which goes to the courier the moment it is accepted.
 *
 * What a store's account may use (tried 2026-12-09): login, listZonesDropdown
 * (parentId null = the governorates, parentId N = its areas), saveShipment,
 * deleteShipment. listZones and zone(id) answer «unauthorized». The shipments
 * the store sends by sheet carry service 4 «استرجاع» / type RTS for a return,
 * price negative (what the courier hands the customer), INCLD / COLC / Y.
 */

const URL = "https://system.telegraphex.com:8443/graphql";

export interface TelegraphConfig { username?: string; password?: string; enabled?: boolean }

async function gql<T>(query: string, variables: Record<string, unknown>, token?: string): Promise<T> {
    const res = await fetch(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ query, variables }),
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => null) as { data?: T; errors?: { message?: string; extensions?: { validation?: Record<string, string[]> } }[] } | null;
    if (!json) throw new Error(`تليغراف مش بيرد (${res.status})`);
    if (json.errors?.length) {
        const e = json.errors[0];
        const details = e.extensions?.validation ? Object.values(e.extensions.validation).flat().join("، ") : "";
        throw new Error(details || e.message || "تليغراف رفض الطلب");
    }
    return json.data as T;
}

export async function telegraphToken(config: TelegraphConfig): Promise<string> {
    if (!config.username || !config.password) throw new Error("بيانات دخول تليغراف مش متسجلة في الإعدادات");
    const d = await gql<{ login: { token: string } }>(
        "mutation($u: String!, $p: String!) { login(input: { username: $u, password: $p }) { token } }",
        { u: config.username, p: config.password });
    return d.login.token;
}

type Zone = { id: number; name: string };
const zones = (token: string, parentId: number | null) =>
    gql<{ listZonesDropdown: Zone[] }>("query($p: Int) { listZonesDropdown(input: { parentId: $p }) { id name } }", { p: parentId }, token)
        .then(d => d.listZonesDropdown || []);

export interface TelegraphPlace { zoneId: number; subzoneId: number; gov: string; area: string; sure: boolean; why?: string }

/**
 * The governorate and area Telegraph files this address under, as its ids.
 * The customer's governorate first; when the address names a place in another
 * («اكتوبر …» with Cairo chosen), every governorate's areas, as the sheet does.
 */
export async function telegraphPlace(token: string, rawGov: unknown, address: unknown): Promise<TelegraphPlace> {
    const govs = await zones(token, null);
    const book: AreaBook = Object.fromEntries(govs.map(g => [g.name, [] as string[]]));
    const areasOf = new Map<string, Zone[]>();
    const load = async (name: string) => {
        const g = govs.find(x => x.name === name);
        if (!g || areasOf.has(name)) return;
        const list = await zones(token, g.id);
        areasOf.set(name, list);
        book[name] = list.map(a => a.name);
    };
    const pick = () => {
        const place = placeOf(rawGov, address, book);
        const area = place.gov ? areasOf.get(place.gov)?.find(a => a.name === place.area) : undefined;
        return area && place.gov ? { place, area, gov: place.gov } : null;
    };

    const own = telegraphGovernorate(rawGov, book);
    if (own) await load(own);
    let found = own ? pick() : null;
    // Nothing precise in her governorate (only its capital, or nothing): look everywhere.
    if (!found || found.place.certainty !== "sure") {
        for (let i = 0; i < govs.length; i += 8) await Promise.all(govs.slice(i, i + 8).map(g => load(g.name)));
        found = pick() || found;
    }
    if (!found) throw new Error(own ? "مش عارف المنطقة من العنوان: اكتب المنطقة في عنوان العميلة (زي «الدقي» أو «مدينة سوهاج») وابعت تاني" : "المحافظة مش معروفة عند تليغراف: عدّل محافظة العميلة وابعت تاني");
    const zone = govs.find(g => g.name === found!.gov)!;
    return { zoneId: zone.id, subzoneId: found.area.id, gov: found.gov, area: found.area.name, sure: found.place.certainty === "sure", why: found.place.why };
}

export interface ReturnShipment {
    ref: string;
    name: string;
    phone: string;
    phone2?: string | null;
    address: string;
    governorate: string;
    /** What the courier hands the customer, as a negative number; 0 when nothing. */
    price: number;
    /** What is picked up, for the courier («استرجاع: …»). */
    description: string;
    notes?: string;
}

/**
 * A return pickup at Telegraph: type RTS, service «استرجاع». Its code and
 * reference are the order's ref (re-xxxxxxxx), as the sheet sends them, so the
 * status sync finds it like any other shipment.
 */
export async function sendReturnShipment(config: TelegraphConfig, s: ReturnShipment): Promise<{ id: number; code: string; place: TelegraphPlace }> {
    const token = await telegraphToken(config);
    const phone = egyptMobile(s.phone);
    if (!phone) throw new Error("رقم موبايل العميلة غلط");
    const place = await telegraphPlace(token, s.governorate, s.address);
    const services = await gql<{ listShippingServicesDropdown: Zone[] }>("{ listShippingServicesDropdown(input: {}) { id name } }", {}, token)
        .then(d => d.listShippingServicesDropdown || []).catch(() => [] as Zone[]);
    const serviceId = services.find(x => /استرجاع/.test(x.name))?.id ?? 4;
    const input = {
        code: s.ref.toUpperCase(),
        refNumber: s.ref,
        serviceId,
        typeCode: "RTS",
        priceTypeCode: "INCLD",
        paymentTypeCode: "COLC",
        openableCode: "N",
        piecesCount: 1,
        weight: 1,
        price: Math.min(0, Math.round(s.price)),
        recipientName: s.name.slice(0, 120),
        recipientMobile: phone,
        ...(egyptMobile(s.phone2) && egyptMobile(s.phone2) !== phone ? { recipientPhone: egyptMobile(s.phone2) } : {}),
        recipientAddress: s.address.replace(/\s+/g, " ").trim().slice(0, 250),
        recipientZoneId: place.zoneId,
        recipientSubzoneId: place.subzoneId,
        description: s.description.slice(0, 250),
        ...(s.notes ? { notes: s.notes.slice(0, 250) } : {}),
    };
    const d = await gql<{ saveShipment: { id: number; code: string } }>(
        "mutation($input: ShipmentInput!) { saveShipment(input: $input) { id code } }", { input }, token);
    return { ...d.saveShipment, place };
}

// ---------------------------------------------------------------------------
// Orders from the logistics page
// ---------------------------------------------------------------------------

type Areas = { book: AreaBook; idOf: (gov: string, area: string) => string | null };
let areasKept: { at: number; areas: Areas } | null = null;

/** Every governorate and its areas (30 small requests, kept for six hours: the list is the same for every store). */
export async function telegraphAreas(config: TelegraphConfig): Promise<Areas> {
    if (areasKept && Date.now() - areasKept.at < 6 * 3600_000) return areasKept.areas;
    const token = await telegraphToken(config);
    const govs = (await zones(token, null)).filter(g => g.name.trim() !== "المكتب");
    const book: AreaBook = {};
    const ids = new Map<string, string>();
    for (let i = 0; i < govs.length; i += 10) {
        const part = govs.slice(i, i + 10);
        const lists = await Promise.all(part.map(g => zones(token, g.id)));
        part.forEach((g, n) => {
            const areas = lists[n].filter(a => a.name.trim() !== "المكتب");
            if (!areas.length) return;
            book[g.name] = [...new Set(areas.map(a => a.name))];
            for (const a of areas) if (!ids.has(`${g.name}|${a.name}`)) ids.set(`${g.name}|${a.name}`, `${g.id}:${a.id}`);
        });
    }
    if (!ids.size) throw new Error("تليغراف مارجّعش قايمة المناطق. جرّب تاني.");
    const areas: Areas = { book, idOf: (gov, area) => ids.get(`${gov}|${area}`) ?? null };
    areasKept = { at: Date.now(), areas };
    return areas;
}

/** As in the sheet: whole parcel, parcel for parcel, pick up from the customer. */
const SERVICE: Record<ShipmentKind, { id: number; type: string }> = { normal: { id: 1, type: "FDP" }, exchange: { id: 2, type: "PTP" }, return: { id: 4, type: "RTS" } };

const oneByCode = (token: string, code: string) =>
    gql<{ shipment: { id: number; code: string; refNumber: string | null; deletable: boolean | null; status: { code: string; name: string } | null } | null }>(
        "query($c: String!) { shipment(code: $c) { id code refNumber deletable status { code name } } }", { c: code }, token)
        // A code it does not have (or another store's) answers «unauthorized».
        .then(d => d.shipment, () => null);

/** The orders, five at a time. One that fails does not stop the others. The code is the order's own number. */
export async function sendToTelegraph(config: TelegraphConfig, shipments: CourierShipment[]): Promise<CourierSent[]> {
    const token = await telegraphToken(config);
    const one = async (s: CourierShipment): Promise<CourierSent> => {
        const code = s.ref.toUpperCase();
        // Already there (uploaded in a sheet, or sent when the answer was lost): never a second parcel.
        const there = await oneByCode(token, code);
        if (there) return { ref: s.ref, ok: true, waybill: there.code, existed: true };
        const [zoneId, subzoneId] = s.areaId.split(":").map(Number);
        const service = SERVICE[s.kind];
        try {
            const d = await gql<{ saveShipment: { id: number; code: string } }>(
                "mutation($input: ShipmentInput!) { saveShipment(input: $input) { id code } }",
                { input: {
                    code, refNumber: s.ref, serviceId: service.id, typeCode: service.type,
                    priceTypeCode: "INCLD", paymentTypeCode: "COLC", openableCode: "N", piecesCount: 1, weight: 1, price: s.amount,
                    // The parcel the courier brings back; asked for on an exchange.
                    ...(s.kind === "exchange" ? { returnPiecesCount: 1 } : {}),
                    senderName: s.sender, recipientName: s.name.slice(0, 120), recipientMobile: s.phone,
                    ...(s.phone2 && s.phone2 !== s.phone ? { recipientPhone: s.phone2 } : {}),
                    recipientAddress: s.address.slice(0, 250), recipientZoneId: zoneId, recipientSubzoneId: subzoneId,
                    description: (s.kind === "normal" ? s.items || s.contents : s.contents).slice(0, 250), notes: s.notes.slice(0, 250),
                } }, token);
            return { ref: s.ref, ok: true, waybill: d.saveShipment.code, existed: false };
        } catch (e) {
            // No answer is not a refusal: it may have been created.
            const now = await oneByCode(token, code);
            if (now) return { ref: s.ref, ok: true, waybill: now.code, existed: false };
            return { ref: s.ref, ok: false, message: e instanceof Error && e.name !== "TimeoutError" ? e.message : "تليغراف ماردش. ابعته تاني، مش هيتكرر." };
        }
    };
    const out: CourierSent[] = [];
    for (let i = 0; i < shipments.length; i += 5) out.push(...await Promise.all(shipments.slice(i, i + 5).map(one)));
    return out;
}

/** Takes a shipment back, while the courier has not picked it up. */
export async function cancelAtTelegraph(config: TelegraphConfig, waybill: string): Promise<{ ok: boolean; message?: string }> {
    const token = await telegraphToken(config);
    const s = await oneByCode(token, waybill);
    if (!s) return { ok: false, message: "البوليصة مش موجودة عندهم" };
    if (s.deletable === false) return { ok: false, message: `الشحنة بقت «${s.status?.name || "معاهم"}» ومش بتتلغي من هنا. كلّمهم.` };
    try {
        await gql("mutation($id: Int!) { deleteShipment(id: $id) }", { id: s.id }, token);
        return { ok: true };
    } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "تليغراف رفض الإلغاء" }; }
}

/** Removes a shipment the store created (used to take back a test). */
export async function deleteTelegraphShipment(config: TelegraphConfig, id: number): Promise<void> {
    const token = await telegraphToken(config);
    await gql("mutation($id: Int!) { deleteShipment(id: $id) }", { id }, token);
}

/** One shipment as Telegraph has it now (type, price, place, status). */
export async function telegraphShipment(config: TelegraphConfig, code: string) {
    const token = await telegraphToken(config);
    const d = await gql<{ shipment: Record<string, unknown> | null }>(
        `query($c: String!) { shipment(code: $c) { id code refNumber price description notes type { code } service { id name }
          recipientName recipientMobile recipientAddress recipientZone { name } recipientSubzone { name } status { code name } } }`,
        { c: code }, token);
    return d.shipment;
}
