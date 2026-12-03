import { accountOf, admin, graph, sendError, uploadImage, waNumber, type WaAccount, businessOf } from "@/lib/whatsapp/server";
import { whatsappSettingsOf } from "@/lib/whatsapp/settings";

/**
 * «منتجات الموردين»: the products from the suppliers' Telegram channels that
 * passed Zuha's rules (scripts/supplier-feed, rules.md), and the competitors'
 * ads worth a look (scripts/competitor-ads), to the numbers in Settings →
 * WhatsApp → «الموردين»: one picture per product with its message and why it
 * was picked as the caption (a picture, then one text, when that is too long
 * for a caption).
 *
 * Meta refuses a number that gets many messages in a short time (131056), so
 * a call sends a few products to each number, one message every few seconds,
 * and the rest wait «retry_at» minutes for the database's next call
 * (supplier_feed_retry, every 5 minutes, 20261208): a big run goes out spread
 * over a quarter of an hour instead of stopping half-way.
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
// Meta's limit per number is about one message every 6 seconds on average, with
// short bursts allowed: a few products a call, a pause between messages, then wait.
const PER_CALL = 5;
const GAP_MS = 2_500;
const WAIT_MIN = 5;
const CAPTION_MAX = 1024;
const RATE_LIMITED = new Set([131056, 130429, 131048]);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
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

/** The product's message and why it was picked, as one text. */
const fullText = (row: Row) => [row.message, row.evaluation].filter(Boolean).join("\n\n").trim();

/** The progress of one product to one number, kept in sent_to so a retry does not send its picture twice. */
async function mark(row: Row, key: string) {
    row.sent_to = { ...(row.sent_to || {}), [key]: new Date().toISOString() };
    await admin.from("supplier_feed").update({ sent_to: row.sent_to, updated_at: new Date().toISOString() }).eq("id", row.id);
}

type Sent = "ok" | "wait" | "refused";

/**
 * One product to one number: its first picture with the text as caption (or
 * the picture, then the text, when it is too long). "wait" when Meta asked us
 * to slow down: the product goes again in a few minutes, from where it stopped.
 */
async function sendProduct(account: WaAccount, businessId: string, member: Member, row: Row): Promise<Sent> {
    const to = waNumber(member.phone);
    const local = localOf(member.phone);
    const text = fullText(row);
    const photo = row.photos[0];
    const caption = text.length <= CAPTION_MAX;
    const outcome = (res: { ok: boolean; body: { error?: { code?: number } } }): Sent | null =>
        res.ok ? null : RATE_LIMITED.has(Number(res.body?.error?.code)) ? "wait" : "refused";

    if (photo && !row.sent_to?.[`${local}:photo`]) {
        const id = await uploadImage(account, photo);
        const res = await graph(`${account.phone_number_id}/messages`, account.token, {
            method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", to, type: "image",
                image: { ...(id ? { id } : { link: photo }), ...(caption && text ? { caption: text } : {}) } }),
        });
        await record(account, businessId, member.phone, res, { type: "image", body: caption && text ? text : row.sku || row.name || "منتج من مورد", payload: { kind: KIND, feed_id: row.id, image: photo } });
        const bad = outcome(res);
        // A picture Meta will not take (a dead link): the text still goes, alone.
        if (bad === "wait") return bad;
        if (!bad) {
            if (caption) return "ok";
            await mark(row, `${local}:photo`);
            await sleep(GAP_MS);
        }
    }
    if (!text) return "ok";
    const res = await graph(`${account.phone_number_id}/messages`, account.token, {
        method: "POST", body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text.slice(0, 4000), preview_url: false } }),
    });
    await record(account, businessId, member.phone, res, { type: "text", body: text, payload: { kind: KIND, feed_id: row.id } });
    return outcome(res) || "ok";
}

/**
 * The open numbers, a product at a time to each in turn (so each number gets a
 * message every few seconds, not a burst), PER_CALL products a number at most.
 * Returns how many went and whether any are left for the next call.
 */
async function deliver(account: WaAccount, businessId: string, members: Member[], rows: Row[], deadline: number): Promise<{ sent: number; left: boolean }> {
    const queues = new Map(members.map(m => [m, rows.filter(r => !r.sent_to?.[localOf(m.phone)])]));
    const stopped = new Set<Member>();
    let sent = 0;
    for (let round = 0; round < PER_CALL; round++) {
        for (const m of members) {
            if (stopped.has(m)) continue;
            const row = queues.get(m)!.shift();
            if (!row) continue;
            if (Date.now() > deadline) return { sent, left: true };
            const r = await sendProduct(account, businessId, m, row);
            if (r === "wait") { stopped.add(m); continue; }
            // Refused for another reason (a bad number, a closed window): not this number's again this call.
            if (r === "refused") { stopped.add(m); continue; }
            await mark(row, localOf(m.phone));
            sent++;
            await sleep(GAP_MS);
        }
    }
    return { sent, left: members.some(m => queues.get(m)!.length > 0) };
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
    const { data: claimed } = await claim.select("id, business_id, key, photos, message, evaluation, sent_to, name, sku, score, created_at");
    // Older runs first, the best first within a run.
    const rows = ((claimed || []) as (Row & { created_at: string; score: number | null })[])
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || (b.score ?? 0) - (a.score ?? 0));
    if (!rows.length) return { business: businessId, sent: 0, asked: [] };
    const account = await accountOf(businessId);
    if (!account) { await settle(rows, members, false); return { business: businessId, sent: 0, asked: [], skipped: "no WhatsApp account" }; }
    let sent = 0, again = false; const asked: string[] = [];
    // A server call is cut after a while: products are started only in the first 40 seconds.
    const deadline = Date.now() + 40_000;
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
            const r = await deliver(account, businessId, open, rows, deadline);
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
