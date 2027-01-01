import { FREE_MODELS, isFree, TALKERS } from "@/lib/ai/models";
import { audienceIn, chosen, type Choices } from "@/lib/launch/plan";
import { LOOKS, THEMES, type Audience, type Look, type Theme, type Voice } from "@/lib/launch/types";
import { sound } from "./talk";

/** «مساعد البحث» as each business set it: who they are, how it should work, where it may look (table assistant_settings, the server only). */

export type Source = "suppliers" | "stores" | "market" | "videos" | "pictures" | "ads";
export interface Page { name: string; url: string }
/** How a product is launched («إطلاق»): the voice, the colours, and what its test campaign starts with. */
export interface LaunchSettings {
    /** Notes on the voice, on top of the shop's own. */ tone: string; voice: Voice; /** Empty: by the kind of product. */ look: Look | ""; /** The same for the page's design. */ theme: Theme | "";
    daily: number; ages: [number, number]; audience: Audience; start: "now" | "morning"; /** Who else is left out or in, and where the ad sends people. */ aim: Choices;
    /** Empty: as in the shop's running ads. */ site: string; page: string; instagram: string; pixel: string;
}
export interface AskSettings {
    /** What the shop sells and to whom. */ about: string;
    /** The owner's own instructions, followed in every answer. */ instructions: string;
    /** The questions offered in an empty chat. */ prompts: string[];
    sources: Record<Source, boolean>;
    /** Competitors' Facebook pages, for the ad library. */ pages: Page[];
    /** Never offered: words in a product's name. */ avoid: string[]; /** What the owner said once in a chat and meant for good; each can be taken off here. */ notes: string[];
    /** The highest supplier price, and the lowest rating shown. */ max_cost: number | null; min_rating: number | null;
    /** The free model asked first, and how long it thinks. */ model: string; effort: "low" | "medium" | "high";
    launch: LaunchSettings;
}

export const SOURCES: { key: Source; name: string; note: string }[] = [
    { key: "suppliers", name: "قنوات الموردين على تيليجرام", note: "اللي نازل دلوقتي وكل اللي نزل قبل كده" },
    { key: "stores", name: "متاجر المنافسين", note: "الأكتر مبيعًا عندهم وأسعارهم" },
    { key: "market", name: "أسعار السوق في مصر", note: "جوميا، ومتاجر المنافسين اللي ضايفها" },
    { key: "videos", name: "فيديوهات", note: "تيك توك وإنستجرام" },
    { key: "pictures", name: "صور", note: "من المصانع وعلي إكسبريس وجوميا والموردين" },
    { key: "ads", name: "مكتبة إعلانات فيسبوك", note: "مين بيعلن عن إيه. ليها حد مجاني في الشهر، ولما يخلص بتقف لحد أول الشهر ومفيش دفع" },
];
export const PROMPTS = [
    "إيه اللي نزل عند الموردين النهارده ومش في صفحتي؟",
    "إيه اللي ماشي على تيك توك دلوقتي في حاجات البيت، ومين من الموردين عنده زيه؟",
    "إيه أكتر حاجة بتبيع عند المنافسين ومش عندي؟",
    "حلل إعلاناتي وقولي أعمل إيه",
    "هاتلي فيديوهات وصور للمنتج اللي كوده ",
];

const text = (v: unknown, most: number) => sound(String(v ?? "").replace(/\r/g, "").trim().slice(0, most));
const texts = (v: unknown, many: number, most: number) => [...new Set((Array.isArray(v) ? v : []).map(x => text(x, most)).filter(Boolean))].slice(0, many);
const within = (v: unknown, min: number, max: number) => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Math.max(min, Math.min(max, Math.round(Number(v))));
const digits = (v: unknown) => String(v ?? "").replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "").slice(0, 25);
function launchOf(v: unknown): LaunchSettings {
    const s = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof LaunchSettings, unknown>>, a = Array.isArray(s.ages) ? s.ages : [], from = within(a[0], 18, 60) ?? 22, to = within(a[1], 20, 65) ?? 55;
    let site = ""; try { const u = new URL(/^https?:/.test(String(s.site || "")) ? String(s.site) : `https://${String(s.site || "")}`); if (/^[\w-]+(?:\.[\w-]+)+$/.test(u.hostname)) site = `https://${u.hostname}`; } catch { /* none */ }
    return {
        tone: text(s.tone, 1200), voice: s.voice === "he" ? "he" : "she", look: (Object.keys(LOOKS) as Look[]).find(k => k === s.look) || "", theme: (Object.keys(THEMES) as Theme[]).find(k => k === s.theme) || "", daily: within(s.daily, 60, 5000) ?? 150, ages: [Math.min(from, to - 2), to], audience: audienceIn(s.audience, "class"), aim: chosen({}, (s.aim && typeof s.aim === "object" ? s.aim : {}) as Record<string, unknown>), start: s.start === "now" ? "now" : "morning",
        site, page: digits(s.page), instagram: digits(s.instagram), pixel: digits(s.pixel),
    };
}
/** Whatever was saved or sent, made whole. */
export function askSettingsOf(saved: unknown): AskSettings {
    const s = (saved && typeof saved === "object" ? saved : {}) as Partial<Record<keyof AskSettings, unknown>>, on = (s.sources || {}) as Partial<Record<Source, unknown>>;
    return {
        about: text(s.about, 1500), instructions: text(s.instructions, 6000), prompts: Array.isArray(s.prompts) ? texts(s.prompts, 8, 200) : PROMPTS,
        sources: Object.fromEntries(SOURCES.map(x => [x.key, on[x.key] !== false])) as Record<Source, boolean>,
        pages: (Array.isArray(s.pages) ? s.pages : []).flatMap((p): Page[] => { const url = facebookPage((p as Page)?.url); return url ? [{ url, name: text((p as Page).name, 60) || url.split("/").pop() || "صفحة" }] : []; }).filter((p, i, all) => all.findIndex(q => q.url === p.url) === i).slice(0, 20),
        avoid: texts(s.avoid, 40, 40), notes: texts(s.notes, 40, 200), max_cost: within(s.max_cost, 1, 100_000), min_rating: within(s.min_rating, 1, 95),
        model: TALKERS.some(m => m.id === s.model) && isFree(String(s.model)) ? String(s.model) : FREE_MODELS[0].id, effort: s.effort === "low" || s.effort === "medium" ? s.effort : "high",
        launch: launchOf(s.launch),
    };
}
/** A page's link in one shape, or null when it is not a page's. */
export function facebookPage(v: unknown): string | null {
    const s = text(v, 300), m = s.match(/^(?:https?:\/\/)?(?:www\.|web\.|m\.)?(?:facebook|fb)\.com\/([^\s#]+)/i);
    if (!m) return null;
    const id = m[1].match(/^profile\.php\?(?:.*&)?id=(\d+)/i)?.[1] || m[1].match(/^(?:p|people)\/[^/]*?(\d{8,})/i)?.[1] || m[1].split(/[/?]/)[0];
    return id && !/^(?:groups|share|watch|reel|ads|marketplace|events|login)$/i.test(id) ? `https://www.facebook.com/${id}` : null;
}

/** What the settings window shows beside them: the places themselves, kept in their own tables. */
export interface Places { channels: { username: string; vendor: string; enabled: boolean }[]; shops: { site: string; products: number | null; readAt: string | null }[]; ads: boolean }
