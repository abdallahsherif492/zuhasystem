export async function loginAccurate(username?: string, password?: string): Promise<string> {
    const ACCURATE_USER = username || process.env.ACCURATE_USER || "01035900379";
    const ACCURATE_PASS = password || process.env.ACCURATE_PASS || "123456";

    const query = `
        mutation {
            login(input: { username: "${ACCURATE_USER}", password: "${ACCURATE_PASS}" }) {
                token
            }
        }
    `;

    const res = await fetch("https://system.telegraphex.com:8443/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
        cache: "no-store"
    });

    const json = await res.json();
    if (json.errors) {
        throw new Error(json.errors[0].message || "Failed to login to Accurate API");
    }

    return json.data.login.token;
}

export interface AccurateShipment {
    id: number;
    code: string;
    refNumber: string;
    status: {
        id: number;
        code: string;
        name: string;
    };
    zuhaRef?: string;
}

const GRAPHQL = "https://system.telegraphex.com:8443/graphql";
/** Rows Telegraf gives a page at most, and references asked for at once. */
const PAGE = 100, REFS = 500;

async function ask(token: string, query: string) {
    const res = await fetch(GRAPHQL, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ query }), cache: "no-store", signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0]?.message || "Telegraf error");
    return json.data;
}

/** Every shipment whose `field` is one of these, however many pages. */
async function listBy(token: string, field: "code" | "refNumber", values: string[]): Promise<AccurateShipment[]> {
    const page = (list: string[], n: number) => ask(token, `{ listShipments(first: ${PAGE}, page: ${n}, input: { ${field}: ${JSON.stringify(list)} }) { paginatorInfo { total } data { id code refNumber status { id code name } } } }`)
        .then(d => d.listShipments as { paginatorInfo: { total: number }; data: AccurateShipment[] });
    const out: AccurateShipment[] = [];
    for (let i = 0; i < values.length; i += REFS) {
        const list = values.slice(i, i + REFS), first = await page(list, 1);
        const rest = await Promise.all(Array.from({ length: Math.max(0, Math.ceil(first.paginatorInfo.total / PAGE) - 1) }, (_, k) => page(list, k + 2)));
        out.push(...first.data, ...rest.flatMap(r => r.data));
    }
    return out;
}

/**
 * What Telegraf says of our orders, asked for by their numbers. It read the
 * account's last 5,000 shipments and then searched, one by one, for every
 * order it had not found among them: 139 seconds in December 2026, with 249
 * orders that were at other couriers. The server stops at 60, so the sync had
 * finished nothing for a day while each open dashboard started it again every
 * 5 minutes. The same 267 shipments come in 2 seconds this way.
 */
export async function fetchAccurateShipments(token: string, refNumbers: string[]): Promise<AccurateShipment[]> {
    if (!refNumbers.length) return [];
    const ours = new Map(refNumbers.map(r => [r.toLowerCase(), r]));
    // A shipment's code is our number in capitals. One added by hand at Telegraf may carry it as its reference only.
    const found = await listBy(token, "code", [...ours.keys()].map(r => r.toUpperCase()));
    const have = new Set(found.map(s => s.code?.toLowerCase()));
    const missing = [...ours.keys()].filter(r => !have.has(r));
    if (missing.length) found.push(...await listBy(token, "refNumber", missing));
    return found.flatMap(s => {
        const zuhaRef = ours.get(s.refNumber?.toLowerCase()) ?? ours.get(s.code?.toLowerCase());
        return zuhaRef ? [{ ...s, zuhaRef }] : [];
    });
}

export function mapAccurateStatusToZuha(accurateStatusCode: string, accurateStatusName: string): string | null {
    // Ignore PKR (طلب الشحن)
    if (accurateStatusCode === "PKR") return null;
    // RTRN «تم الارجاع للراسل»: handed back to us. The warehouse marks it Returned when it counts it in.
    if (accurateStatusCode === "RTRN") return null;
    
    // RTS, OTR are Returning
    if (["RTS", "OTR"].includes(accurateStatusCode)) return "Returning";

    // DEX «لم يتم التسليم» and HTR «انتظار لاعادة التوصيل»: the courier tried
    // and the parcel has not gone back — a call can still save it. DEX used to
    // count as Returning, which told the customer «طلبك راجع» too early.
    if (accurateStatusCode === "DEX" || accurateStatusCode === "HTR") return "Hold To redeliver";

    // If there's no code or we don't know it, fallback to name matching for final states
    if (accurateStatusName) {
        if (accurateStatusName.includes("تم التسليم")) return "Delivered";
        if (accurateStatusName.includes("إرجاع") && accurateStatusName.includes("تم")) return "Returned";
    }
    
    // Default to Shipped for any other states
    return "Shipped";
}
