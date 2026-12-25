import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { WHATSAPP_VERIFY_TOKEN } from "@/lib/whatsapp/config";
import { handleReply } from "@/lib/whatsapp/auto-confirm";

/**
 * WhatsApp's webhook (app: Zuha System). GET answers Meta's check when the
 * callback URL is saved. POST receives customers' messages and the status of
 * ours, signed with the app secret, and keeps them in whatsapp_messages
 * (20261124_whatsapp_messages.sql) for the business the number belongs to.
 * Always answers 200 once the signature is good: Meta retries anything else.
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://telkkknuygjejmqcvyev.supabase.co";
const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY || "", { auth: { persistSession: false } });

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams;
    if (q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === WHATSAPP_VERIFY_TOKEN) {
        return new Response(q.get("hub.challenge") || "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
}

/** The secrets of every app that may call: Zuha's (Netlify) and any business on its own app (20261206). Kept a few minutes. */
let secretsCache: { at: number; list: string[] } | null = null;
async function appSecrets(): Promise<string[]> {
    if (secretsCache && Date.now() - secretsCache.at < 5 * 60_000) return secretsCache.list;
    const own = await admin.from("whatsapp_accounts").select("app_secret").not("app_secret", "is", null)
        .then(r => (r.data || []).map(x => x.app_secret as string), () => [] as string[]);
    const list = [...new Set([process.env.WHATSAPP_APP_SECRET || "", ...own].filter(Boolean))];
    secretsCache = { at: Date.now(), list };
    return list;
}

/**
 * Whose number each call is for, kept 10 minutes on this server (a number not
 * connected: a minute). Meta calls for every status of every message sent, and
 * each read is a request Supabase logs (its free plan counts the log volume).
 */
const numberCache = new Map<string, { at: number; business: string | null }>();

async function signedByMeta(raw: string, header: string | null): Promise<boolean> {
    if (!header?.startsWith("sha256=")) return false;
    const got = header.slice(7);
    for (const secret of await appSecrets()) {
        const expected = createHmac("sha256", secret).update(raw).digest("hex");
        if (got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected))) return true;
    }
    return false;
}

/** 201xxxxxxxxx -> 01xxxxxxxxx, the way the system stores Egyptian mobiles. */
const localPhone = (waId: string) => (/^20(1\d{9})$/.test(waId) ? `0${waId.slice(2)}` : waId);

interface WaMessage {
    id: string; from: string; timestamp: string; type: string;
    text?: { body: string };
    button?: { text: string; payload?: string };
    interactive?: { type: string; button_reply?: { title: string; id: string }; list_reply?: { title: string; id: string } };
    image?: { id: string; mime_type?: string; caption?: string };
    audio?: { id: string; mime_type?: string };
    video?: { id: string; mime_type?: string; caption?: string };
    document?: { id: string; mime_type?: string; caption?: string; filename?: string };
    sticker?: { id: string; mime_type?: string };
    location?: { latitude: number; longitude: number; name?: string; address?: string };
    reaction?: { emoji: string; message_id: string };
    context?: { id: string };
    unsupported?: { type?: string };
}

function bodyOf(m: WaMessage): { body: string | null; media?: { id: string; mime_type?: string } } {
    switch (m.type) {
        case "text": return { body: m.text?.body ?? null };
        case "button": return { body: m.button?.text ?? null };
        case "interactive": return { body: m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null };
        case "image": return { body: m.image?.caption ?? null, media: m.image };
        case "video": return { body: m.video?.caption ?? null, media: m.video };
        case "audio": return { body: null, media: m.audio };
        case "document": return { body: m.document?.caption ?? m.document?.filename ?? null, media: m.document };
        case "sticker": return { body: null, media: m.sticker };
        case "location": return { body: [m.location?.name, m.location?.address, `${m.location?.latitude},${m.location?.longitude}`].filter(Boolean).join(" - ") };
        case "reaction": return { body: m.reaction?.emoji ?? null };
        default: return { body: null };
    }
}

/** A line in Settings → integration logs, so a webhook that is not arriving can be seen. */
async function trace(status: "success" | "error" | "info", message: string, details: Record<string, unknown>, businessId: string | null = null) {
    await admin.from("integration_logs").insert({ business_id: businessId, integration_name: "WhatsApp", status, message, details }).then(() => undefined, () => undefined);
}

// A piece of an address waits a few seconds for the rest of it (lib/whatsapp/confirm-flow.ts), and an offer follows a confirmation.
export const maxDuration = 60;

export async function POST(request: Request) {
    const raw = await request.text();
    if (!(await signedByMeta(raw, request.headers.get("x-hub-signature-256")))) {
        secretsCache = null; // a business just connected: read the secrets again next time
        await trace("error", "Webhook signature did not match any app secret", {
            secret_set: !!process.env.WHATSAPP_APP_SECRET, signature_sent: !!request.headers.get("x-hub-signature-256"), bytes: raw.length,
        });
        return new Response("bad signature", { status: 401 });
    }
    let payload: { entry?: { changes?: { field: string; value: Record<string, unknown> }[] }[] };
    try { payload = JSON.parse(raw); } catch { return NextResponse.json({ ok: true }); }

    // Nothing may be lost when the database does not answer (it sleeps, it is
    // blocked): any status but 200 makes Meta send the same call again, for up
    // to 7 days. Saved messages are skipped then (wa_message_id is unique).
    try {
        await handle(payload);
    } catch (e) {
        if (!(e instanceof DbDown)) throw e;
        console.error("whatsapp webhook: database down, Meta will resend", e.message);
        return new Response("database unavailable", { status: 503 });
    }
    return NextResponse.json({ ok: true });
}

class DbDown extends Error {}

async function handle(payload: { entry?: { changes?: { field: string; value: Record<string, unknown> }[] }[] }) {
    const business = async (phoneNumberId: string) => {
        const hit = numberCache.get(phoneNumberId);
        if (hit && Date.now() - hit.at < (hit.business ? 10 * 60_000 : 60_000)) return hit.business;
        const { data, error } = await admin.from("whatsapp_accounts").select("business_id").eq("phone_number_id", phoneNumberId).maybeSingle();
        // The database did not answer: not «not connected». Meta must send it again.
        if (error) throw new DbDown(error.message);
        numberCache.set(phoneNumberId, { at: Date.now(), business: data?.business_id ?? null });
        return data?.business_id ?? null;
    };

    for (const entry of payload.entry || []) {
        for (const change of entry.changes || []) {
            if (change.field !== "messages") continue;
            const v = change.value as {
                metadata?: { phone_number_id?: string };
                contacts?: { wa_id: string; profile?: { name?: string } }[];
                messages?: WaMessage[];
                statuses?: { id: string; status: string; timestamp: string; recipient_id: string; errors?: unknown[] }[];
            };
            const phoneNumberId = v.metadata?.phone_number_id;
            if (!phoneNumberId) continue;
            const businessId = await business(phoneNumberId);
            if (!businessId) { await trace("info", "Webhook for a number not connected", { phone_number_id: phoneNumberId }); continue; }

            const names = new Map((v.contacts || []).map(c => [c.wa_id, c.profile?.name || null]));
            // An album's photos arrive one by one as images; the album itself comes
            // as an empty «unsupported» message, a blank bubble: not kept.
            const rows = (v.messages || []).filter(m => !(m.type === "unsupported" && m.unsupported?.type === "album")).map(m => {
                const { body, media } = bodyOf(m);
                return {
                    business_id: businessId,
                    phone_number_id: phoneNumberId,
                    wa_message_id: m.id,
                    direction: "in",
                    customer_phone: localPhone(m.from),
                    customer_wa_id: m.from,
                    contact_name: names.get(m.from) ?? null,
                    type: m.type,
                    body,
                    media_id: media?.id ?? null,
                    media_mime: media?.mime_type ?? null,
                    context_id: m.context?.id ?? m.reaction?.message_id ?? null,
                    status: "received",
                    payload: m,
                    sent_at: new Date(Number(m.timestamp) * 1000).toISOString(),
                };
            });
            let saved: { wa_message_id: string }[] | null = null;
            if (rows.length) {
                const { data, error } = await admin.from("whatsapp_messages").upsert(rows, { onConflict: "wa_message_id", ignoreDuplicates: true }).select("wa_message_id");
                if (error) {
                    console.error("whatsapp webhook: messages not saved", error.message);
                    await trace("error", `Messages not saved: ${error.message}`, { count: rows.length }, businessId);
                    throw new DbDown(error.message);
                }
                saved = data;
            }
            // Answers to the confirmation message: confirm, cancel, a cancel reason.
            // Only messages saved just now: one Meta sends again was answered already.
            const fresh = new Set((saved || []).map(x => x.wa_message_id));
            for (const r of rows.filter(x => fresh.has(x.wa_message_id))) {
                if (r.type === "reaction") continue;
                try { await handleReply(businessId, r); }
                catch (e) { console.error("whatsapp auto reply failed", e); }
            }

            // Our messages: sent -> delivered -> read, or failed. One update
            // each, only from an earlier status (it was a read and a write), all
            // at once: Meta calls this for every status of every message, and
            // the function is paid by the second it runs.
            const before: Record<string, string[]> = {
                sent: ["pending"], delivered: ["pending", "sent"], read: ["pending", "sent", "delivered"], failed: ["pending", "sent", "delivered", "read"],
            };
            const updates = await Promise.all((v.statuses || []).filter(s => before[s.status]).map(s => admin.from("whatsapp_messages").update({
                status: s.status,
                status_at: new Date(Number(s.timestamp) * 1000).toISOString(),
                error: s.errors?.length ? s.errors : null,
            }).eq("wa_message_id", s.id).in("status", before[s.status])));
            const failed = updates.find(u => u.error);
            if (failed?.error) throw new DbDown(failed.error.message);
        }
    }
}
