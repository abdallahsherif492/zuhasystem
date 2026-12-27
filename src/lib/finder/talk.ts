import type { Seen } from "./niches";
import type { Like, Offer, Section } from "./rate";

/** «اسأل»: what the page shows of a chat about products and competitors (ask-run.ts answers it). */

export type Kind = "rated" | "post" | "rival" | "ad" | "ours";
/** A product met while answering. Everything on its card is what was read from its source, never what the model says. */
export interface Found {
    /** The short name the model calls it by: «S12». */ id: string; kind: Kind; name: string; picture: string | null; link: string | null; /** The supplier, the store, or the page. */ from: string;
    /** What the customer pays: suggested for a supplier's product, theirs for a competitor's. */ price: number | null; was?: number | null; /** The supplier's price. */ cost?: number | null; /** What stays of a delivered order after shipping and ads. */ keep?: number | null;
    rating?: number; section?: Section; /** The product of «منتجات جديدة» it is. */ productId?: string; /** Worked out here: how long its ad has run, its place in their store, what it is like here. */ facts: string[]; /** A product of ours that is the same, or of its kind. */ ours?: string | null; /** The ad itself, in the ad library. */ ad?: string;
    /** Kept on the server: what «نجرّبه» needs to save a supplier's post as a product. */ hold?: { seen: Seen; offers: Offer[]; like: Like | null; text: string; photos: string[]; prints: string[]; cover: boolean };
}
export interface Step { say: string; done: boolean; /** How many it brought; null when it is not a search. */ n: number | null; error?: string }
export interface Turn { ask: string; at: string; steps: Step[]; text: string | null; items: (Found & { why: string })[]; next: string[]; /** Kept on the server's side of the answer: see Bench.list. */ list?: string[]; met?: string[]; /** What was found and not named in the answer, the best rated first. */ more?: (Found & { why: string })[]; state: "working" | "done" | "stopped" | "failed" }
export interface Chat { id: string; title: string; at: string; working: boolean; turns: Turn[] }
export interface ChatLine { id: string; title: string; at: string }

export const EXAMPLES = [
    "هاتلي منظمات مطبخ من الموردين سعرها جملة تحت 150 وتشيل إعلان",
    "إيه أكتر حاجة بتبيع عند homaz.shop ومش عندي؟ وشوف لو مورد عنده زيها",
    "مين في مصر بيعمل إعلانات على منظم أحذية دلوقتي، وبكام؟",
    "طلعلي 5 منتجات لرمضان من الموردين، الأعلى تقييم الأول",
];
