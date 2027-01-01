import type { Offer } from "./rate";
import { plain } from "./words";

/**
 * The message a new product is sent to the team's group with, as they write it: the name and its code, the price (one line for
 * each size), the supplier, then the supplier's own words as they are. What it costs us is never a line of it.
 */

export interface SizePrice { name: string; cost: number }
export interface GroupDraft { /** «Rice Container GRC3» */ title: string; code: string; vendor: string; /** Several sizes, each at the price to sell it for. */ sizes: { name: string; price: number }[]; text: string; /** The supplier's post was opened again: its words are whole. */ fresh: boolean }

/** As the team writes the suppliers. The rest stand as they are named in the settings. */
const TEAM: Record<string, string> = { httpsmazayacenter: "Mazaya", sbortms: "Homec", Elkhedewy22: "Khedewy", Surpr12iseHome: "Tohamy", i44knn: "IRAK", Tigar55766: "الجوهرة", ElBasha2024: "الباشا", sdwno: "الفهد", Elmaxicicanter: "المكسيكي", dala3elbeiit: "دلع البيت" };
export const channelOf = (url: string) => url.match(/t\.me\/([A-Za-z]\w+)\/(\d+)/);
export const vendorName = (o: Pick<Offer, "url" | "vendor"> | undefined) => o ? TEAM[channelOf(o.url)?.[1] || ""] || o.vendor : "";

// ------------------------------------------------------------------ sizes and their prices

const UNITS: [RegExp, string, string][] = [
    [/^(?:كيلو|كيلوجرام|كجم|كيلوهات|kg|kilos?)$/, "Kilo", "Kilos"], [/^(?:لتر|ليتر|لترات|liters?|l)$/, "Liter", "Liters"], [/^(?:مل|ملي|مللي|ml)$/, "ml", "ml"], [/^(?:جرام|جم|جرامات)$/, "g", "g"],
    [/^(?:سم|سنتي|cm)$/, "cm", "cm"], [/^(?:قطعه|قطع|ق|pcs)$/, "Piece", "Pieces"], [/^(?:دور|ادوار|طابق|طوابق)$/, "Tier", "Tiers"], [/^(?:درفه|ضلفه|درف)$/, "Door", "Doors"], [/^(?:درج|ادراج|دُرج)$/, "Drawer", "Drawers"],
    [/^(?:رف|ارفف|رفوف)$/, "Shelf", "Shelves"], [/^(?:خانه|خانات)$/, "Section", "Sections"], [/^(?:برطمان|برطمانات)$/, "Jar", "Jars"], [/^(?:متر|امتار|م)$/, "m", "m"],
];
const WORDS: [RegExp, string][] = [[/^(?:ال)?(?:صغير|صغيره|سمول)$/, "Small"], [/^(?:ال)?(?:وسط|متوسط|متوسطه|ميديم)$/, "Medium"], [/^(?:ال)?(?:كبير|كبيره|لارج)$/, "Large"]];
/** «دورين» is two of them. */
const PAIRS: Record<string, string> = { دورين: "2 Tiers", درفتين: "2 Doors", درجين: "2 Drawers", رفين: "2 Shelves", خانتين: "2 Sections", قطعتين: "2 Pieces" };
function sizeIn(words: string[]): string | null {
    for (let i = 0; i < words.length; i++) {
        if (PAIRS[words[i]]) return PAIRS[words[i]];
        const unit = UNITS.find(u => u[0].test(words[i + 1] || "")), glued = words[i].match(/^(\d+)([a-z]+)$/), u = unit ?? (glued ? UNITS.find(x => x[0].test(glued[2])) : undefined), n = (unit ? words[i].match(/^\d+(?:d\d+)?$/)?.[0] : glued?.[1])?.replace("d", ".");
        if (u && n) return `${n} ${Number(n) === 1 ? u[1] : u[2]}`;
    }
    for (const w of words) { const hit = WORDS.find(x => x[0].test(w)); if (hit) return hit[1]; }
    return null;
}
const PRICE = /(?:بسعر|السعر|سعر|ب)\s*(\d{2,5})(?!\s*(?:سم|مل|لتر|كيلو|قطع|×|x|\*))|(\d{2,5})\s*(?:جنيه|جنية|جنيها|ج\b|ج(?=\s|$|[^\u0621-\u064A])|جم|ل\.?م|egp|le\b)/gi;
/** Sizes that each have a price of their own in the supplier's words: «سعه 5 كيلو فقط بسعر375جنيه». Fewer than two: none, the product has one price. */
export function sizesIn(text: string): SizePrice[] {
    const out: SizePrice[] = [];
    let waiting: string | null = null;
    for (const raw of text.normalize("NFKC").replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).split("\n")) {
        const line = raw.replace(/\s+/g, " ").trim(); if (!line) continue;
        const prices = [...line.matchAll(PRICE)].map(m => Number(m[1] || m[2])).filter(n => n >= 10), /* «1.5 لتر» stays one number */ rest = plain(line.replace(PRICE, " ").replace(/(\d)[.,](\d)/g, "$1d$2")), size = sizeIn(rest.split(" "));
        // «السعر 300 بدل 350» is one price.
        const cost = prices.length ? /بدل|كان/.test(line) ? Math.min(...prices) : prices[0] : null;
        if (size && cost) { out.push({ name: size, cost }); waiting = null; } else if (size && !cost) waiting = size; else if (cost && waiting) { out.push({ name: waiting, cost }); waiting = null; }
    }
    const once = out.filter((s, i) => out.findIndex(x => x.name === s.name) === i);
    return once.length >= 2 && once.length <= 8 && new Set(once.map(s => s.cost)).size >= 2 ? once : [];
}

// ------------------------------------------------------------------ the name and its code

const SMALL = /^(?:for|with|the|of|and|a|an|to|in|on|by|or)$/i;
/** «rice storage container» as the team writes a name: «Rice Storage Container». */
export const titled = (en: string) => en.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 6).map((w, i) => i && SMALL.test(w) ? w.toLowerCase() : /^[A-Z]{2,}/.test(w) ? w : w.replace(/(^|[-/])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())).join(" ");
/** The first letters of its words, three at the most: «Generic Rice Container» is GRC. */
export const lettersOf = (en: string) => { const w = en.replace(/[^A-Za-z -]/g, " ").split(/[\s-]+/).filter(x => x.length > 1 && !SMALL.test(x) && !/^(?:piece|pcs|pc|set|tier|layer|cm|ml|liter|kg)$/i.test(x)); return (w.length > 1 ? w.slice(0, 3).map(x => x[0]).join("") : (w[0] || "Z").slice(0, 2)).toUpperCase(); };

// ------------------------------------------------------------------ the message

export function groupText(d: Pick<GroupDraft, "title" | "vendor" | "sizes" | "text">, price: number | null): string {
    const head = [d.title, ...(d.sizes.length ? ["Price:", ...d.sizes.map(s => `${s.name} -> ${s.price} EGP`)] : price ? [`Price -> ${price} EGP`] : []), ...(d.vendor ? [`Vendor -> ${d.vendor}`] : [])];
    return [...head, d.text.trim()].filter(Boolean).join("\n");
}
