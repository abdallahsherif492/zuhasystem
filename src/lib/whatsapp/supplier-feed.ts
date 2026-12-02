import { accountOf, admin, graph, sendError, uploadImage, waNumber, type WaAccount, businessOf } from "@/lib/whatsapp/server";
import { whatsappSettingsOf } from "@/lib/whatsapp/settings";

/**
 * «منتجات الموردين»: the products from the suppliers' Telegram channels that
 * passed Zuha's rules (scripts/supplier-feed, rules.md), to the numbers in
 * Settings → WhatsApp → «الموردين»: each product's pictures first, then its
 * message in Zuha's format, then why it was picked.
 *
 * WhatsApp lets us send pictures and free text only within 24 hours of the
 * person's last message to the company number. When that window is closed,
 * the supplier_feed_ready template (about 0.2 EGP) asks them to tap
 * «ابعتهم»; the tap opens the window and the products follow.
 *
 * Called by the database once per run of the task (supplier_feed insert,
 * 20261207), and by the hourly WhatsApp run for anything left.
 */

const KIND = "supplier_feed";
const TEMPLATE = "supplier_feed_ready";
const HOUR = 3_600_000;
const plain = (s: string) => s.replace(/[ّ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
const localOf = (phone: string) => { const to = waNumber(phone); return /^20(1\d{9})$/.test(to) ? `0${to.slice(2)}` : phone; };

type Row = { id: string; business_id: string; key: string; photos: string[]; message: string | null; evaluation: string | null; sent_to: Record<string, string>; name: string | null; sku: string | null };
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

/** One product to one number: its pictures, its message, why it was picked. False when Meta refused. */
async function sendProduct(account: WaAccount, businessId: string, member: Member, row: Row): Promise<boolean> {
    const to = waNumber(member.phone);
    // The pictures uploaded together (the slow part), then sent in order.
    const photos = row.photos.slice(0, 4);
    const ids = await Promise.all(photos.map(url => uploadImage(account, url)));
    for (const [i, url] of photos.entries()) {
        const id = ids[i];
        const res = await graph(`${account.phone_number_id}/messages`, account.token, {
            method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", to, type: "image", image: id ? { id } : { link: url } }),
        });
        await record(account, businessId, member.phone, res, { type: "image", body: row.sku || row.name || "منتج من مورد", payload: { kind: KIND, feed_id: row.id, image: url } });
        if (!res.ok) return false;
    }
    for (const text of [row.message, row.evaluation]) {
        if (!text) continue;
        const res = await graph(`${account.phone_number_id}/messages`, account.token, {
            method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text.slice(0, 4000), preview_url: false } }),
        });
        await record(account, businessId, member.phone, res, { type: "text", body: text, payload: { kind: KIND, feed_id: row.id } });
        if (!res.ok) return false;
    }
    return true;
}

/** Everything ready that this number has not had yet, in order, until the call's time runs out. */
async function deliver(account: WaAccount, businessId: string, member: Member, rows: Row[], deadline: number): Promise<{ sent: number; outOfTime: boolean }> {
    const key = localOf(member.phone);
    let sent = 0;
    for (const row of rows) {
        if (row.sent_to?.[key]) continue;
        // The rest: a new call goes on at once (only when time ran out, never after Meta refused).
        if (Date.now() > deadline) return { sent, outOfTime: true };
        if (!(await sendProduct(account, businessId, member, row))) break;
        row.sent_to = { ...(row.sent_to || {}), [key]: new Date().toISOString() };
        await admin.from("supplier_feed").update({ sent_to: row.sent_to, updated_at: new Date().toISOString() }).eq("id", row.id);
        sent++;
    }
    return { sent, outOfTime: false };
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

/** Done for every number: sent. */
async function settle(rows: Row[], members: Member[]) {
    for (const row of rows) {
        const all = members.every(m => row.sent_to?.[localOf(m.phone)]);
        await admin.from("supplier_feed").update({ status: all ? "sent" : "ready", updated_at: new Date().toISOString() }).eq("id", row.id);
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
    // Taken by this call only: a second call at the same moment finds nothing.
    const { data: claimed } = await admin.from("supplier_feed").update({ status: "sending", updated_at: new Date().toISOString() })
        .eq("business_id", businessId).eq("status", "ready").select("id, business_id, key, photos, message, evaluation, sent_to, name, sku, created_at");
    const rows = ((claimed || []) as (Row & { created_at: string })[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (!rows.length) return { business: businessId, sent: 0, asked: [] };
    const account = await accountOf(businessId);
    if (!account) { await settle(rows, members); return { business: businessId, sent: 0, asked: [], skipped: "no WhatsApp account" }; }
    let sent = 0, more = false; const asked: string[] = [];
    // A server call is cut after a while: products are started only in the first 40 seconds.
    const deadline = Date.now() + 40_000;
    try {
        for (const m of members) {
            if (opts.only && localOf(m.phone) !== opts.only) continue;
            const waiting = rows.filter(r => !r.sent_to?.[localOf(m.phone)]).length;
            if (!waiting) continue;
            if (await windowOpen(businessId, m.phone)) {
                const r = await deliver(account, businessId, m, rows, deadline);
                sent += r.sent;
                if (r.outOfTime && r.sent > 0) more = true;
            } else if (await askToOpen(account, businessId, m, waiting)) asked.push(m.phone);
        }
    } finally {
        await settle(rows, members);
    }
    if (more) await continueLater();
    return { business: businessId, sent, asked };
}

/** Products left for an open window when the time ran out: the same signed call the database makes, so a new server call goes on at once. */
async function continueLater() {
    const { data: h } = await admin.from("app_hooks").select("url, secret").eq("name", "whatsapp_outbox").maybeSingle();
    if (!h?.url) return;
    await fetch(h.url, {
        method: "POST", headers: { "Content-Type": "application/json", "x-hook-key": h.secret }, body: JSON.stringify({ supplier_feed: true }),
        signal: AbortSignal.timeout(2_000),
    }).catch(() => null); // not waited for: the new call runs on its own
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
