import { egyptMobile, placeOf, telegraphGovernorate, type AreaBook } from "@/lib/shipping/telegraph-sheet";

/**
 * Telegraph's own API (the «Accurate» GraphQL at system.telegraphex.com), for
 * the shipments that skip the sheet: a return made from a customer's request
 * («طلبات الاسترجاع») goes to the courier the moment it is accepted.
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
    if (!found) throw new Error(own ? "مش عارف المنطقة من العنوان: اكتب المنطقة في عنوان العميلة وابعت تاني" : "المحافظة مش معروفة عند تليغراف: عدّل محافظة العميلة وابعت تاني");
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
        openableCode: "Y",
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
