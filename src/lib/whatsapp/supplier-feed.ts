import { accountOf, admin, graph, sendError, waNumber, type WaAccount, businessOf } from "@/lib/whatsapp/server";
import { whatsappSettingsOf } from "@/lib/whatsapp/settings";
import { SITE_URL } from "@/lib/whatsapp/templates";

/**
 * «منتجات الموردين»: the products from the suppliers' Telegram channels that
 * passed Zuha's rules (scripts/supplier-feed, rules.md), and the competitors'
 * ads worth a look (scripts/competitor-ads), to the numbers in Settings →
 * WhatsApp → «الموردين»: ONE message a run per number, the products in a short
 * list and a link to «منتجات الموردين» in the system (their pictures, the
 * message ready to copy, and why each was picked).
 *
 * It used to send each product's picture with its message: ~570 messages a week
 * to the owners' own numbers, and Meta charges every message (Oct 2026). The
 * page shows the same, for nothing.
 *
 * WhatsApp lets us send pictures and free text only within 24 hours of the
 * person's last message to the company number. When that window is closed,
 * the supplier_feed_ready template (about 0.2 EGP) asks them to tap
 * «ابعتهم»; the tap opens the window and the products follow.
 *
 * Called by the database once per run of a task (supplier_feed insert,
 * 20261207), by the database again for products held back (20261208), and by
 * the hourly WhatsApp run for anything left.
 */

const KIND = "supplier_feed";
const TEMPLATE = "supplier_feed_ready";
const HOUR = 3_600_000;
// A pause between numbers; a number Meta slowed down (131056) is tried again in WAIT_MIN minutes.
const GAP_MS = 2_500;
const WAIT_MIN = 5;
const RATE_LIMITED = new Set([131056, 130429, 131048]);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const plain = (s: string) => s.replace(/[ّ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
const localOf = (phone: string) => { const to = waNumber(phone); return /^20(1\d{9})$/.test(to) ? `0${to.slice(2)}` : phone; };

type Row = { id: string; business_id: string; key: string; photos: string[]; message: string | null; evaluation: string | null; sent_to: Record<string, string>; name: string | null; sku: string | null; price?: number | null; verdict?: string | null; vendor?: string | null };

/** Where the products are shown in full. */
export const SUPPLIER_PAGE = `${SITE_URL}/whatsapp/supplier-products`;
const MARK: Record<string, string> = { winner: "⭐", maybe: "🟡", addon: "🧩" };

/** The run as one message: a line a product (the best first), then the link. */
function summary(rows: Row[]): string {
    const best = [...rows].sort((a, b) => (Number((b as { score?: number }).score) || 0) - (Number((a as { score?: number }).score) || 0));
    const lines = best.slice(0, 15).map(r => {
        const ad = r.key.startsWith("ads/");
        const title = r.name || (ad ? `إعلان ${r.vendor || "منافس"}` : "منتج");
        return `${MARK[String(r.verdict)] || "•"} ${title}${r.sku ? ` ${r.sku}` : ""}${r.price ? ` · ${Math.round(Number(r.price)).toLocaleString("en-US")} ج` : ""}`;
    });
    const more = rows.length > lines.length ? `\n…و${rows.length - lines.length} كمان` : "";
    return [
        `🆕 ${rows.length} ${rows.length === 1 ? "منتج جديد" : "منتجات جديدة"} من قنوات الموردين عدّت على قواعد زُهى:`,
        "",
        lines.join("\n") + more,
        "",
        "📸 شوفهم بالصور والرسالة الجاهزة للنسخ:",
        SUPPLIER_PAGE,
    ].join("\n");
}
type Member = { name: string; phone: string };

/** Wrote to the company number in the last 23.5 hours: pictures and text can go free. */
async function windowOpen(businessId: string, phone: string): Promise<boolean> {
    const { count } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).eq("customer_phone", localOf(phone)).eq("direction", "in")
        .gte("sent_at", new Date(Date.now() - 23.5 * HOUR).toISOString());
    return !!count;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function record(account: WaAccount, businessId: string, phone: string, res: { ok: boolean; body: any }, fields: Record<string, unknown>) {
    await admin.from("whatsapp_messages").insert({
        business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.ok ? res.body?.messages?.[0]?.id || null : null,
        direction: "out", customer_phone: localOf(phone), customer_wa_id: res.body?.contacts?.[0]?.wa_id || waNumber(phone),
        status: res.ok ? "pending" : "failed", error: res.ok ? null : { message: sendError(res.body) }, sent_by: "system",
        sent_at: new Date().toISOString(), ...fields,
    });
}

/** A product sent to a number (sent_to), so it is not listed to it again. */
async function mark(row: Row, key: string) {
    row.sent_to = { ...(row.sent_to || {}), [key]: new Date().toISOString() };
    await admin.from("supplier_feed").update({ sent_to: row.sent_to, updated_at: new Date().toISOString() }).eq("id", row.id);
}

/**
 * The open numbers: one message each with every product still new to it. Meta
 * refused (a bad number, a closed window): that number's products stay for the
 * next call.
 */
async function deliver(account: WaAccount, businessId: string, members: Member[], rows: Row[]): Promise<{ sent: number; left: boolean }> {
    let sent = 0, left = false;
    for (const m of members) {
        const local = localOf(m.phone);
        const mine = rows.filter(r => !r.sent_to?.[local]);
        if (!mine.length) continue;
        const text = summary(mine);
        const res = await graph(`${account.phone_number_id}/messages`, account.token, {
            method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", to: waNumber(m.phone), type: "text", text: { body: text.slice(0, 4000), preview_url: false } }),
        });
        await record(account, businessId, m.phone, res, { type: "text", body: text, payload: { kind: KIND, feed_ids: mine.map(r => r.id) } });
        if (!res.ok) { left = left || RATE_LIMITED.has(Number(res.body?.error?.code)); continue; }
        for (const r of mine) await mark(r, local);
        sent += mine.length;
        await sleep(GAP_MS);
    }
    return { sent, left };
}

/** The «ابعتهم» message, once per 12 hours to a number whose window is closed. */
async function askToOpen(account: WaAccount, businessId: string, member: Member, count: number) {
    const local = localOf(member.phone);
    const { count: recent } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).eq("customer_phone", local).eq("direction", "out").eq("template_name", TEMPLATE)
        .neq("status", "failed") // a refused one (template not approved yet) does not hold the next try
        .gte("sent_at", new Date(Date.now() - 12 * HOUR).toISOString());
    if (recent) return false;
    const params = [member.name || "فندم", String(count)];
    const res = await graph(`${account.phone_number_id}/messages`, account.token, {
        method: "POST",
        body: JSON.stringify({ messaging_product: "whatsapp", to: waNumber(member.phone), type: "template",
            template: { name: TEMPLATE, language: { code: "ar" }, components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }] } }),
    });
    await record(account, businessId, member.phone, res, { type: "template", template_name: TEMPLATE, body: `فيه ${count} منتج جديد من قنوات الموردين… «ابعتهم»`, payload: { kind: "supplier_feed_ready", buttons: ["ابعتهم"], params } });
    return res.ok;
}

/**
 * Done for every number: sent. The rest go back to ready; when an open number
 * still has some, the database calls again in WAIT_MIN minutes (retry_at).
 * Ones waiting only for a closed window wait for «ابعتهم» or the hourly run.
 */
async function settle(rows: Row[], members: Member[], again: boolean) {
    const retryAt = again ? new Date(Date.now() + WAIT_MIN * 60_000).toISOString() : null;
    for (const row of rows) {
        const all = members.every(m => row.sent_to?.[localOf(m.phone)]);
        await admin.from("supplier_feed").update({ status: all ? "sent" : "ready", retry_at: all ? null : retryAt, updated_at: new Date().toISOString() }).eq("id", row.id);
    }
}

export type FeedResult = { business: string; sent: number; asked: string[]; skipped?: string };

/** One business: the ready products to each number, or the «ابعتهم» message when its window is closed. */
export async function sendSupplierFeed(businessId: string, themeConfig: unknown, opts: { only?: string } = {}): Promise<FeedResult> {
    const feed = whatsappSettingsOf(themeConfig as Parameters<typeof whatsappSettingsOf>[0]).supplier_feed;
    const members = feed.members.filter(m => m.phone.replace(/\D/g, "").length >= 10);
    if (!feed.enabled || !members.length) return { business: businessId, sent: 0, asked: [], skipped: "off" };
    // A run that died mid-way leaves rows "sending": back to ready after 15 minutes.
    await admin.from("supplier_feed").update({ status: "ready" }).eq("business_id", businessId).eq("status", "sending")
        .lt("updated_at", new Date(Date.now() - 15 * 60_000).toISOString());
    // Taken by this call only: a second call at the same moment finds nothing. Ones held back (retry_at) wait their turn,
    // except for a number that just tapped «ابعتهم».
    let claim = admin.from("supplier_feed").update({ status: "sending", updated_at: new Date().toISOString() })
        .eq("business_id", businessId).eq("status", "ready");
    if (!opts.only) claim = claim.or(`retry_at.is.null,retry_at.lte.${new Date().toISOString()}`);
    const { data: claimed } = await claim.select("id, business_id, key, photos, message, evaluation, sent_to, name, sku, score, price, verdict, vendor, created_at");
    // Older runs first, the best first within a run.
    const rows = ((claimed || []) as (Row & { created_at: string; score: number | null })[])
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || (b.score ?? 0) - (a.score ?? 0));
    if (!rows.length) return { business: businessId, sent: 0, asked: [] };
    const account = await accountOf(businessId);
    if (!account) { await settle(rows, members, false); return { business: businessId, sent: 0, asked: [], skipped: "no WhatsApp account" }; }
    let sent = 0, again = false; const asked: string[] = [];
    try {
        const open: Member[] = [];
        for (const m of members) {
            if (opts.only && localOf(m.phone) !== opts.only) continue;
            const waiting = rows.filter(r => !r.sent_to?.[localOf(m.phone)]).length;
            if (!waiting) continue;
            if (await windowOpen(businessId, m.phone)) open.push(m);
            else if (await askToOpen(account, businessId, m, waiting)) asked.push(m.phone);
        }
        if (open.length) {
            const r = await deliver(account, businessId, open, rows);
            sent = r.sent; again = r.left;
        }
    } finally {
        await settle(rows, members, again);
    }
    return { business: businessId, sent, asked };
}

/** Every business that turned it on (the database's call after a run, and the hourly run). */
export async function sendSupplierFeeds(): Promise<FeedResult[]> {
    const { data: businesses } = await admin.from("businesses").select("id, theme_config").eq("theme_config->whatsapp->supplier_feed->>enabled", "true");
    const out: FeedResult[] = [];
    for (const b of businesses || []) {
        try { out.push(await sendSupplierFeed(b.id, b.theme_config)); } catch (e) { out.push({ business: b.id, sent: 0, asked: [], skipped: String(e).slice(0, 200) }); }
    }
    return out;
}

/** «ابعتهم» on the template: the window is open now, so the products go to this number. */
export async function supplierFeedReply(businessId: string, m: { customer_phone: string; body: string | null }): Promise<boolean> {
    if (plain(m.body || "") !== "ابعتهم") return false;
    const { data: last } = await admin.from("whatsapp_messages").select("template_name")
        .eq("business_id", businessId).eq("customer_phone", m.customer_phone).eq("direction", "out").eq("template_name", TEMPLATE)
        .gte("sent_at", new Date(Date.now() - 7 * 24 * HOUR).toISOString()).limit(1).maybeSingle();
    if (!last) return false;
    const biz = await businessOf(businessId);
    await sendSupplierFeed(businessId, biz?.theme_config, { only: m.customer_phone });
    return true;
}
