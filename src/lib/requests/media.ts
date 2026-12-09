import { supabase } from "@/lib/supabase";
import { VIDEO_MAX_MB, type RequestMedia } from "@/lib/requests/shared";

/**
 * The pictures and videos on a request: in the private «order-requests»
 * bucket under <business>/<request>/, read through links that last an hour.
 * Pictures are made smaller in the browser first (a phone photo of 3–5 MB
 * becomes ~200 KB): Supabase's free plan holds 1 GB in all.
 */

export const BUCKET = "order-requests";
const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm", "video/3gpp"];

/** A picture at most `max` px on its longer side, as JPEG. */
async function smaller(file: File, max = 1600, quality = 0.8): Promise<Blob> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error("صورة"))), "image/jpeg", quality));
}

/** Why a file cannot go, or null. */
export function fileProblem(file: File): string | null {
    if (file.type.startsWith("image/")) return null;
    if (file.type.startsWith("video/")) {
        if (!VIDEO_TYPES.includes(file.type)) return `الفيديو «${file.name}» نوعه مش مدعوم (MP4 أو MOV بس).`;
        if (file.size > VIDEO_MAX_MB * 1024 * 1024) return `الفيديو «${file.name}» أكبر من ${VIDEO_MAX_MB} ميجا: قصّه أو ابعته من شات العميلة.`;
        return null;
    }
    return `«${file.name}» مش صورة ولا فيديو.`;
}

export async function uploadMedia(businessId: string, requestId: string, file: File): Promise<RequestMedia> {
    const problem = fileProblem(file);
    if (problem) throw new Error(problem);
    const id = crypto.randomUUID();
    if (file.type.startsWith("video/")) {
        const ext = file.type === "video/quicktime" ? "mov" : file.type.split("/")[1] || "mp4";
        const path = `${businessId}/${requestId}/${id}.${ext}`;
        const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type });
        if (error) throw new Error(`الفيديو ماترفعش: ${error.message}`);
        return { type: "video", path, mime: file.type, size: file.size };
    }
    let blob: Blob = file, type = file.type;
    try { blob = await smaller(file); type = "image/jpeg"; } catch {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error(`الصورة «${file.name}» نوعها مش مدعوم: ابعتها JPG.`);
    }
    const path = `${businessId}/${requestId}/${id}.${type === "image/jpeg" ? "jpg" : type.split("/")[1]}`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: type });
    if (error) throw new Error(`الصورة ماترفعتش: ${error.message}`);
    return { type: "image", path, mime: type, size: blob.size };
}

/** Links to show stored files (an hour each), by path. */
export async function signedUrls(paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const list = [...new Set(paths.filter(Boolean))];
    if (!list.length) return out;
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(list, 3600);
    for (const d of data || []) if (d.path && d.signedUrl) out.set(d.path, d.signedUrl);
    return out;
}

/** A photo or video the customer sent on WhatsApp, through the conversations' own link. */
export const waMediaUrl = (businessId: string, mediaId: string) => `/api/whatsapp/media/${mediaId}?business_id=${businessId}`;

export const mediaUrl = (m: RequestMedia, businessId: string, signed: Map<string, string>) =>
    m.wa_media_id ? waMediaUrl(businessId, m.wa_media_id) : m.path ? signed.get(m.path) || null : null;
