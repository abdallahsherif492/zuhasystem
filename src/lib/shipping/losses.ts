/**
 * Parcels with a problem, read from what each courier says, the same way for all of them (no AI, no network: tested on
 * 13,000 Telegraf shipments). Three of them, by who hears of it and why:
 *
 *  - "tried": the customer dodged the courier, or refused to take it and to pay, and the courier still has the parcel:
 *    a call now may save it;
 *  - "back": it is on its way back and the shipping was not collected;
 *  - "call": anything else that kept a parcel from being delivered — no answer, phone off, another day, a wrong area,
 *    refused, no reason given — or is sending it back: somebody calls the customer now. Of Zuha's parcels that failed
 *    once, 61% of those followed up within 3 hours were delivered in the end, against 42% of those nobody followed.
 */
export type LossKind = "evaded" | "refused" | "cancelled" | "no_answer" | "postponed" | "address" | "sender" | "other";
export interface Loss { stage: "tried" | "back" | "call"; kind: LossKind }
/** Was the shipping collected at the door? null: the courier does not say. */
export type Fee = "unpaid" | "part" | "paid" | "none" | null;

export const LOSS_LABEL: Record<LossKind, string> = {
    evaded: "تهرّب", refused: "رفض يستلم", cancelled: "لغى والأوردر في الطريق", no_answer: "ما بيردش أو مش موجود", postponed: "طلب ميعاد تاني", address: "مشكلة في العنوان أو المنطقة", sender: "راجع بطلبنا", other: "سبب تاني",
};

const fold = (s: unknown) => String(s ?? "").toLowerCase().replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ؤ/g, "و").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
/** «رفض الاستلام ورفض دفع الشحن»: said in the reason, by a courier with no field for it. */
const WONT_PAY = /رفض (و ?)?(ال)?دفع/;
const EVADED = /تهرب|بيهرب|هرب من|evad|escap|avoid/;

export function lossKind(reason: string | null | undefined): LossKind {
    const r = fold(reason);
    if (EVADED.test(r)) return "evaded";
    if (/الراسل|شحنه مكرره|shipper|sender/.test(r)) return "sender";
    if (/رفض|رافض|غير مطابق|refus|reject/.test(r)) return "refused";
    if (/لاغي|لغي|الغاء|بيكنسل|كنسل|لم يطلب|مطلبش|cancel/.test(r)) return "cancelled";
    if (/تاجيل|موجل|ميعاد جديد|موعد جديد|schedul|postpon/.test(r)) return "postponed";
    if (/لا يرد|مش بيرد|مابيردش|مغلق|مقفول|لا يجمع|مشغول|غير متواجد|مش موجود|الهاتف خطا|no answer|closed|unreach/.test(r)) return "no_answer";
    if (/عنوان|زون|منطقه|غير مخدوم|خارج نطاق|address|zone|area/.test(r)) return "address";
    return "other";
}

/** What Telegraf says about the shipping of a parcel that is going back (returnType). */
export function telegrafFee(returnType: string | null | undefined): Fee {
    const t = fold(returnType);
    if (!t) return null;
    if (/لم يتم تحصيل/.test(t)) return "unpaid";
    if (/تحصيل جزء|تحمل جزء/.test(t)) return "part";
    if (/بدون تحمل/.test(t)) return "none";
    return null;
}

/** `state`: the courier's word as the order keeps it (DEX, HTR, RTS…). */
export function lossOf(w: { state: string | null; reason: string | null; fee: Fee }): Loss | null {
    const kind = lossKind(w.reason);
    // Going back with the shipping paid: settled at the door.
    if (w.state === "RTS") return w.fee === "unpaid" ? { stage: "back", kind } : w.fee === "paid" ? null : { stage: "call", kind };
    if (w.state !== "DEX" && w.state !== "HTR") return null;
    // Engez and Kangaroo say it before the parcel turns back: «رفض الاستلام و رفض والدفع».
    return { stage: kind === "evaded" || w.fee === "unpaid" || WONT_PAY.test(fold(w.reason)) ? "tried" : "call", kind };
}
