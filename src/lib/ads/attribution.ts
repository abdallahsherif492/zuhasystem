/**
 * Where a store order came from, as EasyOrders reports it: the UTM tags of
 * the link (utm_source, utm_campaign — the Meta ad's id when the ad's URL
 * parameters carry `utm_campaign={{ad.id}}`) and the visit (referrer, pages,
 * sessions, time on the site). Kept on orders.attribution (20261204) so the
 * ads engine can tie each order to the exact ad.
 */
export interface Attribution {
    utm_source?: string | null; utm_medium?: string | null; utm_campaign?: string | null; utm_content?: string | null; utm_term?: string | null; utm_id?: string | null;
    referrer?: string | null; pages?: string[] | null; sessions?: number | null; visit_seconds?: number | null; previous_orders?: number | null;
}

export function attributionOf(payload: Record<string, unknown> | null | undefined): Attribution | null {
    if (!payload) return null;
    const meta = (payload.metadata && typeof payload.metadata === "object" ? payload.metadata : {}) as { tracking?: Record<string, unknown> };
    const tr = (meta.tracking || {}) as Record<string, unknown>;
    const s = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v).slice(0, 200));
    const n = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
    const a: Attribution = {
        utm_source: s(payload.utm_source), utm_medium: s(payload.utm_medium), utm_campaign: s(payload.utm_campaign),
        utm_content: s(payload.utm_content), utm_term: s(payload.utm_term), utm_id: s(payload.utm_id),
        referrer: s(tr.referrer), pages: Array.isArray(tr.pages_visited) ? (tr.pages_visited as unknown[]).slice(0, 10).map(String) : null,
        sessions: n(tr.sessions_count), visit_seconds: n(tr.visit_duration_seconds), previous_orders: n(tr.orders_count),
    };
    return Object.values(a).some(v => v !== null) ? a : null;
}

/** The Meta ids an order's tags may hold (an ad's, an ad set's or a campaign's: long numbers). */
export const metaIdsOf = (a: Attribution | null | undefined) =>
    [a?.utm_content, a?.utm_campaign, a?.utm_term, a?.utm_id].map(v => String(v || "").trim()).filter(v => /^\d{10,}$/.test(v));
