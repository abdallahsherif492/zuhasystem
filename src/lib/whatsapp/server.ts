import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { GRAPH } from "@/lib/whatsapp/config";

/**
 * Server-side WhatsApp: who is asking, which number and token a business
 * sends with, and the calls to Meta. The token never leaves the server.
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://telkkknuygjejmqcvyev.supabase.co";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRlbGtra251eWdqZWptcWN2eWV2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY1MTU5NDAsImV4cCI6MjA4MjA5MTk0MH0.7q4Vyfz0CxAHCy49bKU6iy9xay0IxsqtMe4UATcg_cU";
export const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY || "", { auth: { persistSession: false } });

/** The signed-in member of the business, or why not. */
export async function memberOf(businessId: string): Promise<{ email: string } | { error: string; status: number }> {
    const store = await cookies();
    const sb = createServerClient(supabaseUrl, anonKey, { cookies: { getAll: () => store.getAll(), setAll() { /* read-only */ } } });
    const { data: { user } } = await sb.auth.getUser();
    if (!user?.email) return { error: "سجّل دخول الأول.", status: 401 };
    const { data } = await admin.from("business_users").select("id").eq("business_id", businessId).ilike("user_email", user.email).maybeSingle();
    if (!data) return { error: "مش عضو في البيزنس ده.", status: 403 };
    return { email: user.email.toLowerCase() };
}

async function readBusiness(businessId: string) {
    const { data } = await admin.from("businesses").select("name, theme_config").eq("id", businessId).maybeSingle();
    return data;
}
const businessCache = new Map<string, { at: number; row: Awaited<ReturnType<typeof readBusiness>> }>();
/**
 * A business's name and settings, kept 3 minutes on this server. The WhatsApp
 * paths read them several times for every message in and out, and every read
 * is a request Supabase logs (its free plan counts the log volume). A change
 * in Settings reaches them within 3 minutes.
 */
export async function businessOf(businessId: string) {
    const hit = businessCache.get(businessId);
    if (hit && Date.now() - hit.at < 180_000) return hit.row;
    const row = await readBusiness(businessId);
    businessCache.set(businessId, { at: Date.now(), row });
    return row;
}

export interface WaAccount { business_id: string; phone_number_id: string; waba_id: string; token: string; app_id: string | null }

const accountCache = new Map<string, { at: number; account: WaAccount | null }>();
/**
 * The business's connected number and the token to send with, kept 3 minutes
 * on this server: every message in and out asked for it twice (2,000 reads a
 * day). A reconnected number is used within 3 minutes.
 */
export async function accountOf(businessId: string): Promise<WaAccount | null> {
    const hit = accountCache.get(businessId);
    if (hit && Date.now() - hit.at < 180_000) return hit.account;
    const account = await readAccount(businessId);
    accountCache.set(businessId, { at: Date.now(), account });
    return account;
}

async function readAccount(businessId: string): Promise<WaAccount | null> {
    // app_id (20261206) only for a business on its own Meta app; read apart so an older table still works.
    const { data } = await admin.from("whatsapp_accounts").select("business_id, phone_number_id, waba_id, access_token")
        .eq("business_id", businessId).order("connected_at", { ascending: false }).limit(1).maybeSingle();
    if (!data) return null;
    const token = data.access_token === "env" ? process.env.WHATSAPP_TOKEN || "" : data.access_token;
    const own = data.access_token === "env" ? null : await admin.from("whatsapp_accounts").select("app_id").eq("phone_number_id", data.phone_number_id).maybeSingle().then(r => r.data?.app_id || null, () => null);
    return token ? { business_id: data.business_id, phone_number_id: data.phone_number_id, waba_id: data.waba_id, token, app_id: own } : null;
}

/** 01xxxxxxxxx -> 201xxxxxxxxx, the form WhatsApp addresses a number by. */
export function waNumber(phone: string): string {
    const d = phone.replace(/\D/g, "");
    if (/^01\d{9}$/.test(d)) return `2${d}`;
    if (/^1\d{9}$/.test(d)) return `20${d}`;
    return d;
}

export async function graph(path: string, token: string, init?: RequestInit) {
    const res = await fetch(`${GRAPH}/${path}`, {
        ...init,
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
