import { supabase, fetchAll } from "@/lib/supabase";
import { adKey, makeAdProductMatcher } from "@/lib/ads/ad-report";
import {
    runEngine, settingsOf, type AdObject, type BudgetChange, type EngineOrder, type EngineProduct, type EngineResult, type EngineSettings, type EntityStats, type InsightRow, type Todo,
} from "@/lib/ads/engine";

/**
 * Reading what the ads engine needs, in the browser of whoever runs it
 * (no server time), and saving what it decided: a run (ads_engine_runs) and
 * its to-dos (ads_todos), kept until someone marks them done or dismissed.
 *
 * Meta's numbers come from meta_ad_insights (pulled with «اسحب من ميتا»);
 * for a period with none, from the reports uploaded on the Ads page
 * (ad_spend), which carry no ad sets, budgets or video numbers, so the
 * engine says less.
 */

export type DataSource = "meta" | "uploads" | "none";

export interface EngineData {
    insights: InsightRow[];
    objects: AdObject[];
    orders: EngineOrder[];
    products: EngineProduct[];
    productOfAd: (r: InsightRow) => string | null;
    source: DataSource;
    missingMigration: boolean;
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDay = (d: string, n: number) => iso(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000);
const missing = (e: { code?: string; message?: string } | null | undefined) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || /schema cache|does not exist/i.test(e.message || ""));

type RawOrder = Omit<EngineOrder, "items"> & { items: { quantity: number; price_at_sale: number; variant: { product_id: string } | { product_id: string }[] | null }[] };

async function loadOrders(businessId: string, from: string, to: string): Promise<RawOrder[]> {
    const cols = "id, created_at, status, channel, total_amount, total_cost, actual_shipping_cost, items:order_items(quantity, price_at_sale, variant:variants(product_id))";
    const q = (select: string) => fetchAll<RawOrder>((f, t) => supabase.from("orders").select(select)
        .eq("business_id", businessId)
        // A day either side: the engine keeps Cairo days, created_at is UTC.
        .gte("created_at", `${addDay(from, -1)}T00:00:00Z`).lt("created_at", `${addDay(to, 2)}T00:00:00Z`)
        .range(f, t) as unknown as PromiseLike<{ data: RawOrder[] | null; error: unknown }>);
    try { return await q(`${cols}, attribution`); }
    catch (e) { if (missing(e as { code?: string })) return q(cols); throw e; }
}

/** meta_ad_insights has no id column (its key is business, ad, day), so it pages in its own order, not fetchAll's. */
async function loadInsights(businessId: string, from: string, to: string): Promise<InsightRow[]> {
    const out: InsightRow[] = [];
    for (let f = 0; ; f += 1000) {
        const { data, error } = await supabase.from("meta_ad_insights").select("*").eq("business_id", businessId).gte("date", from).lte("date", to)
            .order("date").order("ad_id").range(f, f + 999);
        if (error) throw error;
        out.push(...((data || []) as InsightRow[]));
        if (!data || data.length < 1000) break;
    }
    return out;
}

export async function loadEngineData(businessId: string, from: string, to: string): Promise<EngineData> {
    let missingMigration = false;
    const [prods, links, rawOrders] = await Promise.all([
        fetchAll<{ id: string; name: string; variants: { sku: string | null; sale_price: number | null; cost_price: number | null; stock_qty: number | null; track_inventory: boolean | null }[] }>((f, t) =>
            supabase.from("products").select("id, name, variants(sku, sale_price, cost_price, stock_qty, track_inventory)").eq("business_id", businessId).range(f, t)),
        supabase.from("ad_product_links").select("ad_key, product_id").eq("business_id", businessId),
        loadOrders(businessId, from, to),
    ]);

    const products: EngineProduct[] = prods.map(p => {
        const vs = p.variants || [];
        const tracked = vs.filter(v => v.track_inventory !== false && v.stock_qty !== null);
        const avg = (xs: (number | null)[]) => { const ok = xs.map(Number).filter(n => Number.isFinite(n) && n > 0); return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null; };
        return {
            id: p.id, name: p.name, skus: vs.map(v => v.sku || "").filter(Boolean),
            stock: tracked.length ? tracked.reduce((s, v) => s + Math.max(0, Number(v.stock_qty) || 0), 0) : null,
            price: avg(vs.map(v => v.sale_price)), cost: avg(vs.map(v => v.cost_price)),
        };
    });
    const orders: EngineOrder[] = rawOrders.map(o => ({
        ...o,
        items: (o.items || []).map(i => ({ quantity: i.quantity, price_at_sale: i.price_at_sale, product_id: (Array.isArray(i.variant) ? i.variant[0] : i.variant)?.product_id ?? null })),
    }));

    // Which product an ad sells: a link set by hand on its name (or its ad set's,
    // its campaign's), then the product name or code found in those names.
    const linkMap = new Map((links.data || []).map(l => [l.ad_key as string, l.product_id as string | null]));
    const match = makeAdProductMatcher(products);
    const cache = new Map<string, string | null>();
    const productOfAd = (r: InsightRow) => {
        const k = `${r.ad_id}|${r.ad_name}`;
        if (cache.has(k)) return cache.get(k)!;
        let pid: string | null = null;
        for (const n of [r.ad_name, r.adset_name, r.campaign_name]) {
            if (!n) continue;
            const key = adKey(n);
            if (linkMap.has(key)) { pid = linkMap.get(key) ?? null; break; }
        }
        if (!pid && ![r.ad_name, r.adset_name, r.campaign_name].some(n => n && linkMap.has(adKey(n)))) {
            for (const n of [r.ad_name, r.adset_name, r.campaign_name]) { const p = n ? match(n) : null; if (p) { pid = p.id; break; } }
        }
        cache.set(k, pid);
        return pid;
    };

    // Meta's numbers, else the uploaded reports.
    let insights: InsightRow[] = [];
    let objects: AdObject[] = [];
    let source: DataSource = "none";
    try {
        const [ins, objs] = await Promise.all([
            loadInsights(businessId, from, to),
            fetchAll<AdObject>((f, t) => supabase.from("meta_ad_objects").select("id, level, name, parent_id, status, effective_status, objective, daily_budget, lifetime_budget, created_time").eq("business_id", businessId).range(f, t)),
        ]);
        insights = ins.map(r => ({ ...r, spend: Number(r.spend), purchases: Number(r.purchases), purchase_value: Number(r.purchase_value), frequency: Number(r.frequency) }));
        objects = objs.map(o => ({ ...o, daily_budget: o.daily_budget === null ? null : Number(o.daily_budget), lifetime_budget: o.lifetime_budget === null ? null : Number(o.lifetime_budget) }));
        if (insights.length) source = "meta";
    } catch (e) {
        const err = e as { code?: string; message?: string };
        if (err.code === "42P01" || err.code === "PGRST205") missingMigration = true; else throw e;
    }
    if (!insights.length) {
        const rows = await fetchAll<{ id: string; channel: string; ad_name: string; date_from: string; date_to: string; spend: number; impressions: number; reach: number; clicks: number; results: number; upload: { vat_rate: number } | { vat_rate: number }[] | null }>((f, t) =>
            supabase.from("ad_spend").select("id, channel, ad_name, date_from, date_to, spend, impressions, reach, clicks, results, upload:ad_spend_uploads(vat_rate)")
                .eq("business_id", businessId).in("channel", ["messages", "website"]).lte("date_from", to).gte("date_to", from).range(f, t)).catch(() => []);
        for (const r of rows) {
            const days: string[] = [];
            for (let d = r.date_from; d <= r.date_to && days.length < 400; d = addDay(d, 1)) days.push(d);
            const inside = days.filter(d => d >= from && d <= to);
            const k = days.length || 1;
            const up = Array.isArray(r.upload) ? r.upload[0] : r.upload;
            const msg = r.channel === "messages";
            for (const d of inside) {
                insights.push({
                    date: d, ad_id: `upload:${adKey(r.ad_name)}`, ad_name: r.ad_name, adset_id: null, adset_name: null, campaign_id: null, campaign_name: null,
                    objective: msg ? "OUTCOME_ENGAGEMENT_MESSAGES" : "OUTCOME_SALES",
                    spend: Number(r.spend) / k, impressions: Number(r.impressions) / k, reach: Number(r.reach) / k, frequency: 0,
                    clicks: Number(r.clicks) / k, link_clicks: Number(r.clicks) / k, landing_views: 0, add_to_cart: 0, checkouts: 0,
                    purchases: msg ? 0 : Number(r.results) / k, purchase_value: 0, messages: msg ? Number(r.results) / k : 0, video_3s: 0, thruplays: 0,
                    vat_included: Number(up?.vat_rate) > 0,
                });
            }
        }
        if (insights.length) source = "uploads";
    }
    return { insights, objects, orders, products, productOfAd, source, missingMigration };
}

// ---------------------------------------------------------------------------
// Runs and to-dos
// ---------------------------------------------------------------------------

export interface TodoRow {
    id: string; key: string; run_id: string | null; product_id: string | null; level: string | null; target_id: string | null; target_name: string | null;
    action: string; title: string; detail: string | null; value: number | null; priority: number; confidence: number | null; impact: number | null;
    status: "open" | "done" | "dismissed"; still_recommended: boolean; created_at: string; updated_at: string; done_by: string | null; done_at: string | null; note: string | null;
    /** What «وافق ونفّذ» changed on Meta (20261205). */
    applied?: { from: number | null; to: number | null; at: string; by: string; on_meta: boolean; moved?: number; to_id?: string; to_from?: number | null; to_to?: number | null } | null;
}

const BUDGET_TODOS = ["scale", "reduce", "shift", "pause", "revert"];
/** Budget changes made from to-dos, for the engine to follow up. */
export function changesOf(todos: TodoRow[]): BudgetChange[] {
    const out: BudgetChange[] = [];
    for (const t of todos) {
        if (t.status !== "done" || !t.target_id || !BUDGET_TODOS.includes(t.action)) continue;
        const at = t.applied?.at || t.done_at;
        if (!at) continue;
        out.push({ targetId: t.target_id, action: t.action, at, from: t.applied?.from ?? null, to: t.applied?.to ?? t.value });
        // A shift also raised the other one.
        if (t.action === "shift" && t.applied?.to_id) out.push({ targetId: t.applied.to_id, action: "scale", at, from: t.applied.to_from ?? null, to: t.applied.to_to ?? null });
    }
    return out;
}

/** An entity as kept with the run (no day-by-day map). */
export type SavedEntity = Omit<EntityStats, "daily" | "total" | "recent" | "early"> & { spend: number; impressions: number; linkClicks: number; results: number; reach: number; days: number };

export interface RunSummary {
    source: DataSource;
    totals: EngineResult["totals"];
    tiedShare: number | null; unlinkedSpend: number; accountCpm: number | null;
    prior: EngineResult["prior"];
    products: EngineResult["products"];
    entities: SavedEntity[];
    todoCount: number;
    followUps?: EngineResult["followUps"];
}

export interface RunRow { id: string; ran_by: string | null; ran_at: string; period_from: string; period_to: string; settings: Partial<EngineSettings> | null; summary: RunSummary | null }

export const compactEntity = (e: EntityStats): SavedEntity => {
    const { daily: _d, total, recent: _r, early: _e, ...rest } = e;
    void _d; void _r; void _e;
    return { ...rest, spend: total.spend, impressions: total.impressions, linkClicks: total.linkClicks, results: total.results, reach: total.reach, days: total.days };
};

export async function loadRuns(businessId: string, limit = 15) {
    const { data, error } = await supabase.from("ads_engine_runs").select("*").eq("business_id", businessId).order("ran_at", { ascending: false }).limit(limit);
    return { runs: (data || []) as RunRow[], missing: missing(error) };
}

export async function loadTodos(businessId: string) {
    const { data, error } = await supabase.from("ads_todos").select("*").eq("business_id", businessId)
        .or(`status.eq.open,updated_at.gte.${new Date(Date.now() - 30 * 86_400_000).toISOString()}`)
        .order("priority").order("impact", { ascending: false, nullsFirst: false }).limit(500);
    // Stock is no longer the engine's business: to-dos about it from older runs are left out.
    return { todos: ((data || []) as TodoRow[]).filter(t => t.action !== "stock"), missing: missing(error) };
}

/** When each target's budget was last changed by a done to-do (target id → time): the engine leaves it alone for the cooldown. */
export function budgetChanges(todos: TodoRow[]) {
    const m = new Map<string, string>();
    for (const t of todos) {
        if (t.status !== "done" || !t.done_at || !t.target_id || !BUDGET_TODOS.includes(t.action)) continue;
        if (!m.has(t.target_id) || m.get(t.target_id)! < t.done_at) m.set(t.target_id, t.done_at);
    }
    return m;
}

/** Runs the engine on the period and saves the run and its to-dos. */
export async function runAndSave(businessId: string, from: string, to: string, settings: Partial<EngineSettings> | null) {
    const s = settingsOf(settings);
    const [data, { todos: existing }, { data: { user } }] = await Promise.all([
        loadEngineData(businessId, from, to), loadTodos(businessId), supabase.auth.getUser(),
    ]);
    const result = runEngine({
        from, to, insights: data.insights, objects: data.objects, orders: data.orders, products: data.products,
        productOfAd: data.productOfAd, settings: s, lastBudgetChange: budgetChanges(existing), changes: changesOf(existing),
    });
    const summary: RunSummary = {
        source: data.source, totals: result.totals, tiedShare: result.tiedShare, unlinkedSpend: result.unlinkedSpend, accountCpm: result.accountCpm,
        prior: result.prior, products: result.products, entities: result.entities.filter(e => e.total.spend > 0).slice(0, 600).map(compactEntity), todoCount: result.todos.length,
        followUps: result.followUps,
    };
    const by = user?.email?.toLowerCase() || null;
    const { data: run, error } = await supabase.from("ads_engine_runs")
        .insert({ business_id: businessId, ran_by: by, period_from: from, period_to: to, settings: s, summary }).select("*").single();
    if (error) throw error;
    await saveTodos(businessId, run.id, result.todos, existing);
    return { run: run as RunRow, result, data };
}

async function saveTodos(businessId: string, runId: string, todos: Todo[], existing: TodoRow[]) {
    const now = new Date().toISOString();
    const open = new Map(existing.filter(t => t.status === "open").map(t => [t.key, t]));
    // Done or dismissed in the last two days: not asked again so soon (the data may not show it yet).
    const recentClosed = new Set(existing.filter(t => t.status !== "open" && Date.now() - Date.parse(t.done_at || t.updated_at) < 48 * 3_600_000).map(t => t.key));
    const fields = (t: Todo) => ({
        run_id: runId, product_id: t.productId, level: t.level, target_id: t.targetId, target_name: t.targetName, action: t.action,
        title: t.title, detail: t.detail, value: t.value, priority: t.priority, confidence: Math.round(t.confidence * 1000) / 1000,
        impact: t.impact === null || !Number.isFinite(t.impact) ? null : Math.round(t.impact), still_recommended: true, updated_at: now,
    });
    const inserts = todos.filter(t => !open.has(t.key) && !recentClosed.has(t.key)).map(t => ({ business_id: businessId, key: t.key, status: "open", ...fields(t) }));
    const updates = todos.filter(t => open.has(t.key));
    const stale = [...open.values()].filter(t => !todos.some(x => x.key === t.key) && t.still_recommended).map(t => t.id);
    const jobs: PromiseLike<unknown>[] = [];
    for (let i = 0; i < inserts.length; i += 200) jobs.push(supabase.from("ads_todos").insert(inserts.slice(i, i + 200)).then(r => { if (r.error) throw r.error; }));
    for (const t of updates) jobs.push(supabase.from("ads_todos").update(fields(t)).eq("id", open.get(t.key)!.id));
    jobs.push(supabase.from("ads_todos").update({ status: "dismissed", note: "المخزون اتشال من التحليل", updated_at: now }).eq("business_id", businessId).eq("status", "open").eq("action", "stock"));
    if (stale.length) jobs.push(supabase.from("ads_todos").update({ still_recommended: false, updated_at: now }).in("id", stale));
    await Promise.all(jobs);
}

export async function closeTodo(id: string, status: "done" | "dismissed" | "open", note: string | null) {
    const { data: { user } } = await supabase.auth.getUser();
    const open = status === "open";
    return supabase.from("ads_todos").update({
        status, note: note || null, done_by: open ? null : user?.email?.toLowerCase() || null, done_at: open ? null : new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq("id", id);
}

/** «وافق ونفّذ»: the server changes it on Meta and marks the to-do done. */
export async function applyTodo(businessId: string, todoId: string): Promise<{ ok?: boolean; note?: string; error?: string }> {
    return fetch("/api/meta-ads/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, todo_id: todoId }) })
        .then(r => r.json()).catch(() => ({ error: "النت فصل، جرّب تاني." }));
}
