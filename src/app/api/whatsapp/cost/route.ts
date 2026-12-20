import { NextResponse } from "next/server";
import { accountOf, admin, graph, memberOf } from "@/lib/whatsapp/server";
import { cairoDate, cairoDayStart, nextDay } from "@/lib/cairo-day";
import { costReport, zero, type Category, type CostReport, type Counts } from "@/lib/whatsapp/cost";
import { TEMPLATES } from "@/lib/whatsapp/templates";

/**
 * Settings → WhatsApp → «التكلفة»: GET ?business_id=&from=YYYY-MM-DD&to=YYYY-MM-DD
 * (Cairo days, both included). What the number sent in the period, what it
 * cost, and, when the period runs past today, what it will cost by its end
 * (lib/whatsapp/cost.ts). Owners and admins.
 */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 120;

/** Meta's categories of the business's templates (ours are all utility; an offer template may be marketing). */
async function templateCategories(account: Awaited<ReturnType<typeof accountOf>>): Promise<Map<string, Category>> {
    const out = new Map<string, Category>(TEMPLATES.map(t => [t.name, "utility" as Category]));
    if (!account) return out;
    const res = await graph(`${account.waba_id}/message_templates?fields=name,category&limit=200`, account.token).catch(() => null);
    for (const t of (res?.ok ? res.body?.data : null) || []) {
        const c = String(t.category || "").toLowerCase();
        out.set(t.name, c === "marketing" ? "marketing" : "utility");
    }
    return out;
}

/** Meta's own figures for the period (per-message pricing analytics), when the token can read them. */
async function metaCost(account: Awaited<ReturnType<typeof accountOf>>, from: string, to: string): Promise<CostReport["meta"]> {
    if (!account) return { ok: false, error: "الواتساب مش متربط." };
    const start = Math.floor(Date.parse(cairoDayStart(from)) / 1000), end = Math.floor(Math.min(Date.now(), Date.parse(cairoDayStart(nextDay(to)))) / 1000);
    const fields = `pricing_analytics.start(${start}).end(${end}).granularity(DAILY).phone_numbers(["${account.phone_number_id}"]).dimensions(["PRICING_CATEGORY","PRICING_TYPE"])`;
    const res = await graph(`${account.waba_id}?fields=${encodeURIComponent(fields)}`, account.token).catch(e => ({ ok: false, body: { error: { message: String(e) } } }));
    if (!res.ok) return { ok: false, error: String(res.body?.error?.message || "ميتا ماردّتش").slice(0, 200) };
    const byCategory: Record<string, { volume: number; usd: number }> = {};
    let usd = 0;
    for (const block of res.body?.pricing_analytics?.data || []) {
        for (const p of block.data_points || []) {
            const c = String(p.pricing_category || "other").toLowerCase();
            const x = byCategory[c] || { volume: 0, usd: 0 };
            x.volume += Number(p.volume) || 0; x.usd += Number(p.cost) || 0;
            byCategory[c] = x; usd += Number(p.cost) || 0;
        }
    }
    return { ok: true, usd, byCategory };
}

export async function GET(request: Request) {
    const url = new URL(request.url);
    const businessId = url.searchParams.get("business_id");
    const from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "";
    if (!businessId || !DAY_RE.test(from) || !DAY_RE.test(to) || from > to) return NextResponse.json({ error: "اختار فترة صحيحة." }, { status: 400 });
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_DAYS) return NextResponse.json({ error: `الفترة أقصاها ${MAX_DAYS} يوم.` }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const { data: me } = await admin.from("business_users").select("role").eq("business_id", businessId).ilike("user_email", who.email).maybeSingle();
    if (!["owner", "admin", "super admin"].includes(String(me?.role || "").toLowerCase().replace(/_/g, " "))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });

    const today = cairoDate();
    const account = await accountOf(businessId);
    const [categories, meta] = await Promise.all([templateCategories(account), metaCost(account, from, to < today ? to : today)]);

    // From the first of the month (its free service messages), and the 7 days before today when the
    // period runs past it (their rate is the forecast's), to the end of the period or today.
    const weekAgo = new Date(Date.parse(cairoDayStart(today)) - 8 * 86_400_000).toISOString().slice(0, 10);
    const loadFrom = cairoDayStart([`${from.slice(0, 7)}-01`, ...(to > today ? [weekAgo] : [])].sort()[0]);
    const loadTo = cairoDayStart(nextDay(to < today ? to : today));
    const days = new Map<string, { sent: Counts; byHand: number }>();
    const templates = new Map<string, { category: Category; count: number }>();
    for (let page = 0; page < 60; page++) {
        const { data, error } = await admin.from("whatsapp_messages").select("id, type, template_name, sent_by, status, sent_at")
            .eq("business_id", businessId).eq("direction", "out").gte("sent_at", loadFrom).lt("sent_at", loadTo)
            .order("sent_at").order("id").range(page * 1000, page * 1000 + 999);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        for (const m of data || []) {
            // Notes stay in the system; a failed message is not charged.
            if (m.type === "note" || m.status === "failed" || m.status === "note") continue;
            const date = cairoDate(m.sent_at);
            const d = days.get(date) || { sent: zero(), byHand: 0 };
            if (m.type === "template") {
                const category = categories.get(m.template_name || "") || "utility";
                d.sent[category]++;
                if (date >= from) {
                    const t = templates.get(m.template_name || "؟") || { category, count: 0 };
                    t.count++; templates.set(m.template_name || "؟", t);
                }
            } else {
                d.sent.service++;
                if (m.sent_by && m.sent_by !== "system" && m.sent_by !== "ai") d.byHand++;
            }
            days.set(date, d);
        }
        if (!data || data.length < 1000) break;
    }
    return NextResponse.json(costReport({ from, to, today, days, templates, meta }));
}
