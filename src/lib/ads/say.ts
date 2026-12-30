import type { Brain, CampaignRow, ProductRow, Step, Sums } from "@/lib/ads/brain";
import type { Move, MoveKind } from "@/lib/ads/moves";

/** What is said of the ads, in words: the Ads page and the assistant say the same of the same campaign. Pure. */

const whole = (v: number) => Math.abs(Math.round(v)).toLocaleString("en");
/** «تعديل واحد», «تعديلين», «5 تعديلات», «15 تعديل»: a count the way it is said. */
export function counted(n: number, one: string, two: string, few: string) {
    const last = n % 100;
    return n === 1 ? `${one} واحد` : n === 2 ? two : `${whole(n)} ${last >= 3 && last <= 10 ? few : one}`;
}
export const orders = (n: number) => counted(Math.round(n), "أوردر", "أوردرين", "أوردرات");

const dayName = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" });
export const longDay = (d: string) => dayName.format(Date.parse(`${d}T12:00:00Z`));
export const smallDay = (d: string) => shortDay.format(Date.parse(`${d}T12:00:00Z`));

export const profitOf = (s: Sums) => s.value - s.spend;
export const toneOf = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");

export type Tone = "good" | "warn" | "bad" | "quiet";
export interface Say { word: string; tone: Tone; line: string }
export const MOVE_WORD: Record<MoveKind, string> = { grow: "زوّد", cut: "قلّل", pause: "وقّف" };
export const MOVE_TONE: Record<MoveKind, Tone> = { grow: "good", cut: "warn", pause: "bad" };

/** One word to do, and one line why. `kept`: until when it was put aside (null: for good). */
export function sayOf(c: CampaignRow, move: Move | undefined, kept: string | null | undefined): Say {
    if (!c.active) return { word: "واقف", tone: "quiet", line: "مش شغال على ميتا دلوقتي" };
    if (move) return {
        word: MOVE_WORD[move.kind], tone: MOVE_TONE[move.kind],
        line: move.kind === "grow" ? `احتمال الزيادة تكسب ${c.grow}%` : `${profitOf(c.d7) > 0 ? "كسب آخر أسبوع بأوردرات قليلة، بس " : ""}احتمال يخسر الأسبوع الجاي ${c.lose}%`,
    };
    if (kept !== undefined) return { word: "سيبه", tone: "quiet", line: kept === null ? "انت قلت محدش يلمسه" : `متساب لحد ${smallDay(kept.slice(0, 10))}` };
    switch (c.stay) {
        case "new": return { word: "استنى", tone: "quiet", line: c.age < 3 ? "لسه جديد، سيبه يكمّل 3 أيام" : "لسه مصرفش كفاية نحكم عليه" };
        case "rest": return { word: "استنى", tone: "quiet", line: "اتعدّل من قريب، مستنيين النتيجة" };
        case "off": return { word: "سيبه", tone: "quiet", line: "النوع ده من التعديلات مقفول" };
        case "idle": return { word: "بُص عليه", tone: "warn", line: c.idle ? "شغال بس مصرفش حاجة من 3 أيام" : "لسه راجع يشتغل" };
        case "unspent": return { word: "سيبه", tone: "good", line: "كسبان، بس مش بيخلّص ميزانيته أصلاً" };
        case "limit": return { word: "سيبه", tone: "good", line: "يستاهل زيادة، بس وصلنا لحد الميزانية" };
        case "budget": return { word: "بُص عليه", tone: "warn", line: "ميزانيته مش يومية، عدّلها من ميتا" };
        case "cost": return { word: "بُص عليه", tone: "warn", line: "تكلفة المنتج غلط، صلّحها الأول" };
        case "small": return { word: "سيبه", tone: "warn", line: `ممكن يخسر (${c.lose}%)، بس الفرق قليل مايستاهلش تعديل` };
        default: {
            const week = profitOf(c.d7);
            if (c.lose < 40) return { word: "سيبه", tone: "good", line: week < 0 ? "خسر آخر أسبوع، بس متوقع يرجع يكسب" : "ماشي كويس" };
            return { word: "سيبه", tone: "quiet", line: week > 0.05 * c.d7.spend ? "كسب آخر أسبوع، بس لسه مش ثابت" : "على الحد: لا كسبان ولا خسران" };
        }
    }
}

/** The same for a product, by its last 30 days. */
export function productSay(p: ProductRow): Say {
    if (p.wrong) return { word: "بُص عليه", tone: "warn", line: "تكلفته مكتوبة غلط، فأرقامه مش صح" };
    if (p.d30.orders < 8) return { word: "لسه بدري", tone: "quiet", line: "أوردراته قليلة، منقدرش نحكم" };
    if (p.lose >= 70) return { word: "بيخسر", tone: "bad", line: `متأكدين ${Math.min(99, p.lose)}%` };
    if (p.lose <= 30) return { word: "بيكسب", tone: "good", line: `متأكدين ${Math.min(99, 100 - p.lose)}%` };
    return { word: "على الحد", tone: "quiet", line: "لا كسبان ولا خسران بشكل واضح" };
}

/** A product as people name it: its code first, unless the name says it already. */
export function productTitle(b: Brain, id: string | null): string | null {
    const p = id ? b.products.find(x => x.id === id) : null;
    if (!p) return null;
    return p.sku && !p.name.toLowerCase().includes(p.sku.toLowerCase()) ? `${p.sku} ${p.name}` : p.name;
}
export const productCodeOf = (b: Brain, id: string | null) => (id ? b.products.find(x => x.id === id)?.sku : null) || null;
/** What a campaign sells, in words. */
export const sells = (b: Brain, c: CampaignRow) => productTitle(b, c.product) || (c.product ? c.name : "كذا منتج مع بعض (كتالوج)");

/** Each step's name, how it is written, and what to do when it is the weak one. */
export const STEP: Record<Step["key"], { name: string; unit: "egp" | "pct" | "share"; weak: string }> = {
    cpm: { name: "سعر كل 1000 مشاهدة", unit: "egp", weak: "المشاهدة غالية عليه. وسّع الجمهور أو جرّب إعلان بيشد أكتر، ميتا بترخّص للإعلان اللي الناس بتتفاعل معاه." },
    ctr: { name: "اللي بيدوسوا على الإعلان", unit: "pct", weak: "الناس بتشوف الإعلان ومش بتدوس. غيّر أول 3 ثواني في الفيديو أو الصورة الأولى." },
    buy: { name: "اللي بيطلبوا من اللي داسوا", unit: "pct", weak: "الناس بتدوس ومش بتطلب. راجع صفحة المنتج: السعر والصور وسعر الشحن." },
    confirm: { name: "الأوردرات اللي بتتأكد", unit: "share", weak: "أوردرات كتير بتتلغي قبل الشحن. راجع أسباب الإلغاء، وهل الإعلان بيوعد بحاجة مش في المنتج." },
    deliver: { name: "اللي بيتسلّم من اللي اتشحن", unit: "share", weak: "بيترجع منه كتير. راجع جودة المنتج ووصفه، والمحافظات اللي بيرجع منها." },
    margin: { name: "ربح الأوردر المتسلّم", unit: "egp", weak: "ربح الأوردر قليل. زوّد السعر، أو قلّل التكلفة، أو اعرض قطعتين بسعر." },
};
