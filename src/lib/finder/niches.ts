/** The kinds of products, and what is seen of one (look.ts asks for it). On their own: the page uses them too. */

export const NICHES = {
    kitchen_org: "تنظيم المطبخ والتلاجة", cook: "أدوات الطبخ والتحضير", cookware: "حلل وطاسات", serve: "تقديم وسفرة ومشروبات", small_app: "أجهزة منزلية صغيرة",
    clean: "تنضيف وغسيل", bath: "الحمام", clothes: "تنظيم الهدوم والدولاب", beauty_org: "تنظيم ميكب وإكسسوارات", desk: "المكتب والدراسة", furniture: "ترابيزات ورفوف وأثاث خفيف",
    decor: "ديكور وإضاءة", bedding: "مفارش ونوم", kids: "أطفال وألعاب", care: "عناية شخصية", health: "صحة وراحة الجسم", car: "العربية", travel: "سفر وخروج وشنط",
    gadget: "إلكترونيات وإكسسوارات موبايل", tools: "عدة وتصليح", sport: "رياضة", pets: "حيوانات أليفة", ramadan: "زينة وفوانيس رمضان", other: "حاجات تانية",
} as const;
export type Niche = keyof typeof NICHES;

export interface Seen {
    product: boolean; ar: string; en: string; niche: Niche; cost: number | null; /** The crossed-out price beside it. */ was?: number | null; pack: string;
    breaks: 0 | 1 | 2; size: 1 | 2 | 3 | 4; problem: 0 | 1 | 2 | 3; demo: 0 | 1 | 2 | 3; wow: 0 | 1 | 2 | 3; /** How it looks (since Jan 2027). */ look?: 0 | 1 | 2 | 3;
    electric: boolean; choice: boolean; ban: "none" | "food" | "cosmetics" | "medical" | "liquid" | "weapon" | "brand" | "character"; season: "none" | "ramadan" | "summer" | "winter" | "school" | "bride" | "gift";
    /** Told from its words alone: nobody saw its picture yet. */ blind?: true;
}
