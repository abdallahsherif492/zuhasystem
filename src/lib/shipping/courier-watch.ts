/**
 * Telegraf's word on the shipments that still need a person, every few
 * minutes (cron `courier-watch`, 20261221_courier_watch.sql).
 *
 * The full sync (orders/sync-actions.ts) pages through thousands of shipments
 * and keeps only the status. This asks Telegraf for just its DEX «لم يتم
 * التسليم», HTR «انتظار لاعادة التوصيل» and RTS «ارتجاع للراسل» lists — under a
 * second each — and keeps on the order the reason, the attempts, the
 * redelivery day and when we first saw it, so the sales team can call while
 * the parcel is still out.
 *
 * Orders it saw as DEX/HTR last time and that left those lists are looked up
 * by their numbers, so the card moves on (out again, delivered, going back).
 *
 * The site pays for every second it runs: one question where there were three,
 * the sign-in kept, the stores side by side, and a store with no parcel out is
 * not asked about (Dec 2026: 14 seconds a run, 320 runs a day).
 */
import { noteLoss, sendLossAlerts } from "./loss-alerts";
import { telegrafFee } from "./losses";
import { admin } from "@/lib/whatsapp/server";
import { engezOf } from "./engez";
import { kangarooOf } from "./kangaroo";
import { pullOtherCouriers } from "./courier-pull";
import { loginAccurate, mapAccurateStatusToZuha } from "./accurate";
import { logBusinessAction } from "@/lib/logs/actions-logger";
import { logIntegrationActivity } from "@/lib/logs/integration-logger";
import { syncStatusToEasyOrders } from "@/lib/easyorders";

const API = "https://system.telegraphex.com:8443/graphql";
const FIELDS = "code refNumber status { code name } cancellationReason { name } attempts deliveryDate lastDeliveryAgent { name } returnType { name }";
/** The statuses asked for each run, in one question, and the pages of 100 it may take. */
const LISTS = "[DEX, HTR, RTS]", MAX_PAGES = 9;
/** Shipments that left the lists, asked for by their numbers, a run. */
const MAX_LOOKUPS = 100;
const ACTIVE = ["Prepared", "Shipped", "Hold To redeliver", "Returning"];

interface Shipment {
    code: string;
    refNumber: string | null;
    status: { code: string; name: string };
    cancellationReason: { name: string } | null;
    attempts: number | null;
    deliveryDate: string | null;
    returnType?: { name: string } | null; lastDeliveryAgent: { name: string } | null;
}

interface WatchedOrder {
    id: string;
    ref_code: string | null;
    status: string;
    customer_info: { name?: string } | null;
    courier_state: string | null;
    courier_reason: string | null;
    courier_attempts: number | null;
    courier_redeliver_on: string | null;
    courier_agent: string | null;
    shipping_company_id: string | null;
}

export interface WatchResult { business: string; seen: number; changed: number; moved: number; error?: string; planned?: { ref: string; from: string; to: string | null; state: string | null; reason: string | null }[] }

async function gql(token: string, query: string) {
    const res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ query }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0]?.message || "Telegraf error");
    return json.data;
}

type Page = { paginatorInfo: { total: number }; data: Shipment[] };
let usual = 2;
async function list(token: string): Promise<Shipment[]> {
    const page = async (n: number) => (await gql(token, `{ listShipments(first: 100, page: ${n}, input: { statusCode: ${LISTS} }) { paginatorInfo { total } data { ${FIELDS} } } }`)).listShipments as Page;
    const pages = (from: number, to: number) => Promise.all(Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => page(from + i)));
    // As many at once as it took last time, then what is left.
    const first = await pages(1, usual), all = Math.min(MAX_PAGES, Math.ceil(first[0].paginatorInfo.total / 100));
    const rest = await pages(usual + 1, all);
    usual = Math.max(1, all);
    return [...first, ...rest].flatMap(p => p.data);
}

/** Shipments by our references (a shipment's code is the reference in capitals), all in one question. */
async function lookup(token: string, refs: string[]): Promise<Shipment[]> {
    const codes = refs.map(r => r.replace(/[^A-Za-z0-9-]/g, "").toUpperCase()).filter(Boolean);
    if (!codes.length) return [];
    return ((await gql(token, `{ listShipments(first: 100, page: 1, input: { code: ${JSON.stringify(codes)} }) { paginatorInfo { total } data { ${FIELDS} } } }`)).listShipments as Page).data;
}

const tokens = new Map<string, { at: number; token: string }>();
/** The sign-in, kept half an hour on this server; `fresh`: the one we had was refused. */
async function signedIn(cfg: { username: string; password: string }, fresh = false): Promise<string> {
    const hit = tokens.get(cfg.username);
    if (hit && !fresh && Date.now() - hit.at < 30 * 60_000) return hit.token;
    const token = await loginAccurate(cfg.username, cfg.password);
    tokens.set(cfg.username, { at: Date.now(), token });
    return token;
}

const refOf = (o: Pick<WatchedOrder, "id" | "ref_code">) => (o.ref_code || o.id.slice(0, 8)).toLowerCase();
const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim() || null;

/** What Telegraf says of a shipment, as the order keeps it. */
const wordOf = (s: Shipment) => ({
    state: s.status?.code || null, reason: clean(s.cancellationReason?.name), attempts: s.attempts ?? null,
    redeliver: s.deliveryDate || null, agent: clean(s.lastDeliveryAgent?.name),
});

/**
 * The order status a courier state moves the order to — only the clear ones.
 * The rest (pickup, warehouse, branch transfers) stay with the full sync.
 */
function statusFor(s: Shipment): string | null {
    const code = s.status?.code;
    if (code === "DEX" || code === "HTR" || code === "RTS" || code === "OTR") return mapAccurateStatusToZuha(code, s.status.name);
    if (code === "OTD") return "Shipped";
    if (code === "DTR") return "Delivered";
    return null;
}

/** `dryRun`: works out the changes and writes nothing (used to test it on the live data). */
export async function watchBusiness(businessId: string, cfg: { username: string; password: string }, dryRun = false, notOurs: string[] = []): Promise<WatchResult> {
    let token = await signedIn(cfg);
    const listed = await list(token).catch(async () => list(token = await signedIn(cfg, true)));
    const byRef = new Map<string, Shipment>();
    for (const s of listed) {
        if (s.refNumber) byRef.set(s.refNumber.toLowerCase(), s);
        if (s.code) byRef.set(s.code.toLowerCase(), s);
    }

    // Only the orders to change, or that left the lists (courier_watch_diff,
    // 20261226): the lists go to the database, which compares them there.
    // Before it, every active order was read each time.
    const diff = await admin.rpc("courier_watch_diff", {
        p_business: businessId,
        p_shipments: [...byRef].map(([ref, s]) => ({ ref, ...wordOf(s), status: statusFor(s) })),
        p_not_ours: notOurs,
    });
    let orders: WatchedOrder[], seenAll: number | null = null;
    if (!diff.error && diff.data) {
        const d = diff.data as { seen: number; rows: WatchedOrder[] };
        orders = d.rows;
        seenAll = d.seen;
    } else {
        if (diff.error?.code !== "PGRST202") throw new Error(diff.error?.message || "courier_watch_diff");
        const { data, error } = await admin.from("orders")
            .select("id, ref_code, status, customer_info, courier_state, courier_reason, courier_attempts, courier_redeliver_on, courier_agent, shipping_company_id")
            .eq("business_id", businessId)
            .in("status", ACTIVE);
        if (error) throw new Error(error.message);
        orders = (data || []) as WatchedOrder[];
    }

    // Seen last time in a list we watch, and gone from it now: where did it go?
    const found = new Map<string, Shipment>();
    for (const o of orders) { const s = byRef.get(refOf(o)); if (s) found.set(o.id, s); }
    const seenHere = found.size;
    // Not another courier's order (`notOurs`: Engez, Kangaroo): Telegraf has never heard of it.
    const left = orders.filter(o => !found.has(o.id) && !notOurs.includes(o.shipping_company_id || "") && ["DEX", "HTR", "RTS"].includes(o.courier_state || "")).slice(0, MAX_LOOKUPS);
    const looked = new Map((await lookup(token, left.map(refOf)).catch(() => [])).map(s => [s.code.toLowerCase(), s]));
    for (const o of left) { const s = looked.get(refOf(o)); if (s) found.set(o.id, s); }

    let changed = 0;
    const planned: NonNullable<WatchResult["planned"]> = [];
    const now = new Date().toISOString();
    for (const o of orders) {
        const s = found.get(o.id);
        if (!s) continue;
        const w = wordOf(s);
        const next = {
            courier_state: w.state,
            courier_state_name: clean(s.status?.name),
            courier_reason: w.reason,
            courier_attempts: w.attempts,
            courier_redeliver_on: w.redeliver,
            courier_agent: w.agent,
        };
        // A new failure (another state, another reason, another attempt) is news: its clock restarts.
        const news = next.courier_state !== o.courier_state || next.courier_reason !== o.courier_reason || next.courier_attempts !== o.courier_attempts;
        const detailChanged = news || next.courier_redeliver_on !== o.courier_redeliver_on || next.courier_agent !== o.courier_agent;
        const status = statusFor(s);
        const statusChanged = !!status && status !== o.status;
        if (!detailChanged && !statusChanged) continue;

        const patch: Record<string, unknown> = { ...next };
        if (news) patch.courier_state_at = now;
        if (statusChanged) patch.status = status;
        if (dryRun) { planned.push({ ref: refOf(o), from: o.status, to: statusChanged ? status : null, state: next.courier_state, reason: next.courier_reason }); continue; }
        const { error: upErr } = await admin.from("orders").update(patch).eq("business_id", businessId).eq("id", o.id);
        if (upErr) { console.error("courier-watch update", o.id, upErr.message); continue; }
        changed++;
        if (news) await noteLoss(businessId, "Telegraph", o.id, { state: w.state, reason: w.reason, fee: telegrafFee(s.returnType?.name), attempts: w.attempts, agent: w.agent });
        if (statusChanged) {
            logBusinessAction({
                businessId,
                userEmail: "System / Courier Watch",
                actionType: "update_status",
                entityType: "order",
                entityId: o.id,
                entityName: `Order #${o.id.slice(0, 8)} (${o.customer_info?.name || "Customer"})`,
                changes: [{ field: "Status", old_value: o.status, new_value: status }],
                metadata: { courier_state: next.courier_state, courier_reason: next.courier_reason },
            });
            syncStatusToEasyOrders(o.id, status!, businessId).catch(e => console.error("courier-watch EasyOrders", e));
        }
    }
    return { business: businessId, seen: (seenAll ?? seenHere) + (found.size - seenHere), changed, moved: left.length, ...(dryRun ? { planned } : {}) };
}

type Watched = { id: string; theme_config: { integrations: { shipping: { telegraph?: { enabled?: boolean; username?: string; password?: string } } & Record<string, unknown> } } };
let watchedKept: { at: number; rows: Watched[] } | null = null;
/** The businesses with Telegraf switched on and parcels out, and their couriers' settings, kept 10 minutes on this server. */
async function watchedBusinesses(): Promise<Watched[]> {
    if (watchedKept && Date.now() - watchedKept.at < 600_000) return watchedKept.rows;
    const { data, error } = await admin.from("businesses").select("id, shipping:theme_config->integrations->shipping")
        .eq("theme_config->integrations->shipping->telegraph->>enabled", "true");
    if (error) { if (watchedKept) return watchedKept.rows; throw new Error(error.message); }
    const out = await Promise.all((data || []).map(b => admin.from("orders").select("id").eq("business_id", b.id).in("status", ACTIVE).limit(1).then(r => !!r.error || !!r.data?.length)));
    const rows = (data || []).filter((_, i) => out[i]).map(b => ({ id: b.id as string, theme_config: { integrations: { shipping: (b.shipping || {}) as Watched["theme_config"]["integrations"]["shipping"] } } }));
    watchedKept = { at: Date.now(), rows };
    return rows;
}

/** Every business with Telegraf switched on; records each run in courier_watch. */
export async function runCourierWatch(): Promise<WatchResult[]> {
    const out: WatchResult[] = [];
    const businesses = await watchedBusinesses();
    // Engez and Kangaroo beside Telegraf, so a slow one does not hold the other (courier-pull.ts).
    const others = Promise.all(businesses.map(async b => {
        const r = await pullOtherCouriers(b.id, engezOf(b.theme_config), kangarooOf(b.theme_config));
        if (r) out.push({ business: `${b.id} ${r.courier}`, seen: r.seen, changed: r.changed, moved: 0, ...(r.error ? { error: r.error } : {}) });
    })).catch(e => console.error("courier-pull", e));
    await Promise.all(businesses.map(async b => {
        const cfg = b.theme_config.integrations.shipping.telegraph;
        if (!cfg?.enabled || !cfg.username || !cfg.password) return;
        try {
            const r = await watchBusiness(b.id, { username: cfg.username, password: cfg.password }, false, [engezOf(b.theme_config)?.shippingCompanyId, kangarooOf(b.theme_config)?.shippingCompanyId].filter((x): x is string => !!x));
            out.push(r);
            await admin.from("courier_watch").upsert({ business_id: b.id, checked_at: new Date().toISOString(), ok: true, error: null, counts: r });
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            out.push({ business: b.id, seen: 0, changed: 0, moved: 0, error: msg });
            await admin.from("courier_watch").upsert({ business_id: b.id, checked_at: new Date().toISOString(), ok: false, error: msg.slice(0, 300) });
            logIntegrationActivity(b.id, "Telegraph", "error", `Courier watch failed: ${msg}`);
        }
    }));
    await others;
    // «تهرّب / الشحن ما اتحصّلش»: what the three of them have just told, to the team (loss-alerts.ts).
    await Promise.all(businesses.map(b => sendLossAlerts(b.id).catch(e => console.error("courier alerts", e))));
    return out;
}
