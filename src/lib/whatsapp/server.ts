import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { GRAPH } from "@/lib/whatsapp/config";
import { noInspection } from "@/lib/whatsapp/settings";
import { dbFetch } from "@/lib/db-fetch";

/**
 * Server-side WhatsApp: who is asking, which number and token a business
 * sends with, and the calls to Meta. The token never leaves the server.
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://telkkknuygjejmqcvyev.supabase.co";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRlbGtra251eWdqZWptcWN2eWV2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY1MTU5NDAsImV4cCI6MjA4MjA5MTk0MH0.7q4Vyfz0CxAHCy49bKU6iy9xay0IxsqtMe4UATcg_cU";
export const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY || "", { auth: { persistSession: false }, global: { fetch: dbFetch() } });

/**
 * A read, tried once more when it fails. A warm server keeps its connection
 * to Supabase open between requests; after a quiet spell Supabase may have
 * closed it, and the first request on it fails without ever reaching Supabase
 * ("fetch failed": nothing in Supabase's logs). The second try opens a new one.
 */
async function retried<R extends { error: unknown }>(read: () => PromiseLike<R>): Promise<R> {
    const first = await read();
    if (!first.error) return first;
    await new Promise(r => setTimeout(r, 400));
    return read();
}

const UNREACHABLE = "السيستم مش قادر يوصل للداتابيز دلوقتي. جرّب تاني بعد ثواني.";

/** The signed-in member of the business, or why not. */
export async function memberOf(businessId: string): Promise<{ email: string } | { error: string; status: number }> {
    const store = await cookies();
    const sb = createServerClient(supabaseUrl, anonKey, { cookies: { getAll: () => store.getAll(), setAll() { /* read-only */ } } });
    // A dropped connection is not a signed-out user: asked once more, and said as it is.
    // The token is verified here with the project's public key (getClaims); a project that signs with the old shared secret is asked.
    const { data: session, error: authError } = await retried(() => sb.auth.getClaims().then(r => isAuthRetryableFetchError(r.error) ? { data: null, error: r.error } : { data: r.data, error: null }));
    const email = session?.claims?.email;
    if (!email) return isAuthRetryableFetchError(authError) ? { error: UNREACHABLE, status: 503 } : { error: "سجّل دخول الأول.", status: 401 };
    const { data, error } = await retried(() => admin.from("business_users").select("id").eq("business_id", businessId).ilike("user_email", email).maybeSingle());
    if (error) return { error: UNREACHABLE, status: 503 };
    if (!data) return { error: "مش عضو في البيزنس ده.", status: 403 };
    return { email: email.toLowerCase() };
}

/** The row; null when there is none; undefined when it could not be read. */
async function readBusiness(businessId: string) {
    const { data, error } = await retried(() => admin.from("businesses").select("name, theme_config").eq("id", businessId).maybeSingle());
    if (error) { console.error("whatsapp: business not read", error.message); return undefined; }
    return data;
}
const businessCache = new Map<string, { at: number; row: Exclude<Awaited<ReturnType<typeof readBusiness>>, undefined> }>();
/**
 * A business's name and settings, kept 3 minutes on this server. The WhatsApp
 * paths read them several times for every message in and out, and every read
 * is a request Supabase logs (its free plan counts the log volume). A change
 * in Settings reaches them within 3 minutes. A read that fails is not kept:
 * the last settings this server read are used, and the next call reads again.
 */
export async function businessOf(businessId: string) {
    const hit = businessCache.get(businessId);
    if (hit && Date.now() - hit.at < 180_000) return hit.row;
    const row = await readBusiness(businessId);
    if (row === undefined) return hit?.row ?? null;
    businessCache.set(businessId, { at: Date.now(), row });
    return row;
}

export interface WaAccount { business_id: string; phone_number_id: string; waba_id: string; token: string; app_id: string | null }

const accountCache = new Map<string, { at: number; account: WaAccount | null }>();
/**
 * The business's connected number and the token to send with, kept 3 minutes
 * on this server: every message in and out asked for it twice (2,000 reads a
 * day). A reconnected number is used within 3 minutes.
 *
 * Only a read that found no number means "no number". A read that failed
 * used to be kept as that for 3 minutes, and every message in those minutes
 * said «مفيش رقم واتساب متربط» (December 2026). Now it is not kept: the
 * number this server last read is used, and the next message reads again.
 */
export async function accountOf(businessId: string): Promise<WaAccount | null> {
    const hit = accountCache.get(businessId);
    if (hit && Date.now() - hit.at < 180_000) return hit.account;
    const account = await readAccount(businessId);
    if (account === undefined) return hit?.account ?? null;
    accountCache.set(businessId, { at: Date.now(), account });
    return account;
}

/** The number and token; null when none is connected; undefined when it could not be read. */
async function readAccount(businessId: string): Promise<WaAccount | null | undefined> {
    // app_id (20261206) only for a business on its own Meta app; read apart so an older table still works.
    const { data, error } = await retried(() => admin.from("whatsapp_accounts").select("business_id, phone_number_id, waba_id, access_token")
        .eq("business_id", businessId).order("connected_at", { ascending: false }).limit(1).maybeSingle());
    if (error) { console.error("whatsapp: account not read", error.message); return undefined; }
    if (!data) return null;
    const token = data.access_token === "env" ? process.env.WHATSAPP_TOKEN || "" : data.access_token;
    const own = data.access_token === "env" ? null : await admin.from("whatsapp_accounts").select("app_id").eq("phone_number_id", data.phone_number_id).maybeSingle().then(r => r.data?.app_id || null, () => null);
    return token ? { business_id: data.business_id, phone_number_id: data.phone_number_id, waba_id: data.waba_id, token, app_id: own } : null;
}

/**
 * Meta's id for a customer who took a WhatsApp username and whose number it
 * no longer tells us ("EG.13491208655302741918"). It stands where the number
 * would: their chat is kept under it and answered through it.
 */
export const isUserId = (p: string | null | undefined) => /^[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$/.test(p || "");

/** Meta takes a number in "to" and such an id in "recipient". */
export const addressed = <T extends { to?: unknown }>(message: T) => {
    if (typeof message?.to !== "string" || !isUserId(message.to)) return message;
    const { to, ...rest } = message;
    return { ...rest, recipient_type: "individual", recipient: to };
};

/** 01xxxxxxxxx -> 201xxxxxxxxx, the form WhatsApp addresses a number by. */
export function waNumber(phone: string): string {
    if (isUserId(phone)) return phone;
    const d = phone.replace(/\D/g, "");
    if (/^01\d{9}$/.test(d)) return `2${d}`;
    if (/^1\d{9}$/.test(d)) return `20${d}`;
    return d;
}

export async function graph(path: string, token: string, init?: RequestInit) {
    const json = typeof init?.body === "string" && init.body.includes('"to":') ? JSON.stringify(addressed(JSON.parse(init.body))) : init?.body;
    const res = await fetch(`${GRAPH}/${path}`, {
        ...init,
        body: json,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers || {}) },
        signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, body };
}

/** Meta's error, in a sentence a moderator can act on. */
export function sendError(body: { error?: { code?: number; message?: string; error_data?: { details?: string } } }): string {
    const e = body?.error;
    if (!e) return "الرسالة ما اتبعتتش.";
    if (e.code === 131047) return "عدّت 24 ساعة من آخر رسالة من العميل. ابعت قالب بدل الرسالة العادية.";
    if (e.code === 132001) return "القالب لسه مش متوافق عليه من Meta، أو اسمه غلط.";
    if (e.code === 131026) return "الرقم ده مش عليه واتساب.";
    if (e.code === 131056) return "بعتّ رسايل كتير للرقم ده في وقت قصير. استنى شوية.";
    if (e.code === 130429) return "وصلنا للحد المسموح من Meta دلوقتي. كمّل بعد شوية.";
    if (e.code === 131048) return "Meta وقفت الإرسال مؤقتاً عشان جودة الرقم. استنى شوية قبل ما تكمّل.";
    if (/api access blocked/i.test(e.message || "") || e.code === 200 || e.code === 10) return "Meta موقفة إرسال السيستم دلوقتي (API access blocked): صاحب حساب الفيسبوك بتاع الـ app محتاج يأكد هويته على فيسبوك. الرسايل الأوتوماتيك هتتبعت لوحدها بعد ما يتحل.";
    if (e.code === 190) return "توكن الواتساب مش شغال: اعمل توكن جديد للـ System User واربط الرقم تاني من إعدادات الواتساب.";
    return `الرسالة ما اتبعتتش: ${e.error_data?.details || e.message || "خطأ من Meta"}`;
}

/**
 * A photo uploaded to Meta, for a message's image: its media id. The store's
 * photos are served as "image/jpg", which Meta rejects when given the link
 * (131053), so the bytes are sent with their real type instead. Null when it
 * cannot be fetched or is not a JPEG, PNG or WebP. Cached per photo for a day
 * (Meta keeps an upload for 30).
 */
export async function uploadImage(account: WaAccount, url: string): Promise<string | null> {
    // Remembered for 20 days (lib/whatsapp/media-cache.ts); imported here, not at the top, to keep the two files from importing each other.
    const { cachedImageId } = await import("@/lib/whatsapp/media-cache");
    return cachedImageId(account, url);
}

/** Picture bytes (JPEG, PNG or WebP) uploaded to Meta for a message: the media id. */
export async function uploadImageBytes(account: WaAccount, bytes: Uint8Array): Promise<string | null> {
    const type = bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg"
        : bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png"
        : bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 ? "image/webp" : null;
    if (!type || bytes.length > 5_000_000) return null;
    try {
        const form = new FormData();
        form.append("messaging_product", "whatsapp");
        form.append("type", type);
        form.append("file", new Blob([bytes as BlobPart], { type }), `photo.${type.split("/")[1]}`);
        const up = await fetch(`${GRAPH}/${account.phone_number_id}/media`, {
            method: "POST", headers: { Authorization: `Bearer ${account.token}` }, body: form, signal: AbortSignal.timeout(20000),
        }).then(r => r.json()).catch(() => null) as { id?: string } | null;
        return up?.id || null;
    } catch {
        return null;
    }
}

/** A failure of the whole connection (blocked access, token, rate limit), not of one message: worth sending again later. */
export const isOutage = (error: string) => /API access blocked|توكن|الحد المسموح|وقفت الإرسال|موقفة إرسال/.test(error);

const phoneCache = new Map<string, string>();
/** The store's own WhatsApp number as customers dial it (01100354568 from «+20 11 00354568»). */
export async function storePhone(businessId: string): Promise<string | null> {
    const hit = phoneCache.get(businessId);
    if (hit) return hit;
    const { data } = await admin.from("whatsapp_accounts").select("display_phone").eq("business_id", businessId)
        .order("connected_at", { ascending: false }).limit(1).maybeSingle();
    const phone = String(data?.display_phone || "").replace(/\D/g, "").replace(/^20(?=1\d{9}$)/, "0");
    if (phone) phoneCache.set(businessId, phone);
    return phone || null;
}

/** The no-opening rule with the store's own number. */
export const noInspectionLine = async (businessId: string) => noInspection(await storePhone(businessId));
