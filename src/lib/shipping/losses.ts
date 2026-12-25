/**
 * Parcels that cost Zuha money at the door: the customer dodged the courier, or sent the parcel back and nobody paid
 * the shipping. Read from what each courier says, the same way for all of them (no AI, no network: tested on 13,000
 * Telegraf shipments).
 *
 *  - "tried": the customer dodged the courier, or refused to take it and to pay, and the courier still has the parcel:
 *    a call now may save it;
 *  - "back": it is on its way back and the shipping was not collected.
 */
export type LossKind = "evaded" | "refused" | "cancelled" | "no_answer" | "sender" | "other";
export interface Loss { stage: "tried" | "back"; kind: LossKind }
/** Was the shipping collected at the door? null: the courier does not say. */
export type Fee = "unpaid" | "part" | "paid" | "none" | null;

export const LOSS_LABEL: Record<LossKind, string> = {
    evaded: "تهرّب", refused: "رفض يستلم", cancelled: "لغى والأوردر في الطريق", no_answer: "ما بيردش أو مش موجود", sender: "راجع بطلبنا", other: "سبب تاني",
};

const fold = (s: unknown) => String(s ?? "").toLowerCase().replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
const EVADED = /تهرب|بيهرب|هرب من|evad|escap|avoid/;

export function lossKind(reason: string | null | undefined): LossKind {
    const r = fold(reason);
    if (EVADED.test(r)) return "evaded";
    if (/الراسل|شحنه مكرره|shipper|sender/.test(r)) return "sender";
    if (/رفض|رافض|غير مطابق|refus|reject/.test(r)) return "refused";
    if (/لاغي|لغي|الغاء|بيكنسل|كنسل|لم يطلب|مطلبش|cancel/.test(r)) return "cancelled";
    if (/لا يرد|مش بيرد|مابيردش|مغلق|مقفول|لا يجمع|مشغول|غير متواجد|مش موجود|الهاتف خطا|no answer|closed|unreach/.test(r)) return "no_answer";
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
    if (w.state === "RTS") return w.fee === "unpaid" ? { stage: "back", kind: lossKind(w.reason) } : null;
    if (w.state !== "DEX" && w.state !== "HTR") return null;
    if (EVADED.test(fold(w.reason))) return { stage: "tried", kind: "evaded" };
    // Engez says it before the parcel turns back: «رفض الاستلام و رفض والدفع».
    return w.fee === "unpaid" ? { stage: "tried", kind: lossKind(w.reason) } : null;
}
