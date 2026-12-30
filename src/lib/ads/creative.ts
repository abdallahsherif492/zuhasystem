/**
 * What is wrong with an ad, or right: each step between being seen and an order, against the shop's own usual ad. An ad is called
 * weak only when its orders are too few for what it spent to be luck, and one step is named only when enough people went through it.
 * Pure: chat.ts gives it the sums, the assistant's page shows what it says.
 */

/** An ad over some days, as ads_by_ad gives it (20270116); the money as Meta reports it, before VAT. */
export interface AdSums { id: string; name: string; campaign: string; status: string | null; created: string | null; spend: number; impressions: number; reach: number; clicks: number; landing: number; carts: number; checkouts: number; purchases: number; messages: number; film3: number; thru: number }
export type StepKey = "hook" | "hold" | "ctr" | "land" | "start" | "finish" | "chat";
type Rate = (a: AdSums) => [did: number, of: number];
const isFilm = (a: AdSums) => a.film3 > 0.05 * a.impressions;
/** `least`: how many must have come this far before it is spoken of; `doubt`: how many of the usual kind are added to its own. */
const STEPS: { key: StepKey; rate: Rate; least: number; doubt: number; chat?: boolean; film?: boolean }[] = [
    { key: "hook", rate: a => [a.film3, a.impressions], least: 2500, doubt: 800, film: true }, { key: "hold", rate: a => [a.thru, a.film3], least: 700, doubt: 250, film: true }, { key: "ctr", rate: a => [a.clicks, a.impressions], least: 2500, doubt: 1200 },
    { key: "land", rate: a => [a.landing, a.clicks], least: 80, doubt: 40, chat: false }, { key: "start", rate: a => [a.checkouts, a.landing], least: 70, doubt: 50, chat: false }, { key: "finish", rate: a => [a.purchases, a.checkouts], least: 20, doubt: 15, chat: false }, { key: "chat", rate: a => [a.messages, a.clicks], least: 40, doubt: 25, chat: true },
];
const goesFor = (s: (typeof STEPS)[number], a: AdSums, chat: boolean) => (s.chat === undefined || s.chat === chat) && (!s.film || isFilm(a));
const mid = (v: number[]) => { const l = [...v].sort((x, y) => x - y), n = l.length; return n ? n % 2 ? l[(n - 1) / 2] : (l[n / 2 - 1] + l[n / 2]) / 2 : null; };
export interface Usual { chat: boolean; /** What a purchase, or a chat, costs. */ each: number | null; rates: Partial<Record<StepKey, number>> }
/** The shop's usual ad of a kind: the middle one of those that were really seen, and what its orders cost all together. */
export function usualOf(ads: AdSums[], chat: boolean): Usual {
    const spend = ads.reduce((s, a) => s + a.spend, 0), got = ads.reduce((s, a) => s + (chat ? a.messages : a.purchases), 0), rates: Usual["rates"] = {};
    for (const s of STEPS) { if (s.chat !== undefined && s.chat !== chat) continue; const m = mid(ads.filter(a => goesFor(s, a, chat)).flatMap(a => { const [d, n] = s.rate(a); return n >= s.least ? [d / n] : []; })); if (m !== null && m > 0) rates[s.key] = m; }
    return { chat, each: got >= 5 ? spend / got : null, rates };
}
/** The chance of seeing this few when so many are expected. */
export function fewer(got: number, want: number): number { let p = Math.exp(-want), sum = p; for (let k = 1; k <= Math.floor(got); k++) { p *= want / k; sum += p; } return Math.min(1, sum); }

export type Fix = "film" | "page" | "ship" | "hello";
export interface Reading { state: "weak" | "strong" | "even" | "young"; /** What it brought: purchases, or chats. */ got: number; each: number | null; step: StepKey | null; own?: number; usual?: number; fix: Fix | null; say: string }
const pc = (v: number) => `${(100 * v).toFixed(v < 0.1 ? 1 : 0)}%`;
const SAY: Record<StepKey, { fix: Fix; line: (own: string, usual: string) => string }> = {
    hook: { fix: "film", line: (o, u) => `أول 3 ثواني ضعيفة: ${o} بس بيكمّلوا، والمعتاد عندك ${u}. ابدأ بالمشكلة أو النتيجة على طول` },
    hold: { fix: "film", line: (o, u) => `بيبدأوا الفيديو ومابيكمّلوش: ${o} والمعتاد ${u}. قصّره ووري الاستخدام بدري` },
    ctr: { fix: "film", line: (o, u) => `بيتفرجوا ومابيضغطوش: ${o} والمعتاد ${u}. محتاج فكرة أو نص تاني` },
    land: { fix: "page", line: (o, u) => `بيضغطوا والصفحة مابتفتحش معاهم: ${o} بس بيوصلوا، والمعتاد ${u}. الصفحة تقيلة` },
    start: { fix: "page", line: (o, u) => `بيفتحوا الصفحة ومابيطلبوش: ${o} والمعتاد ${u}. راجع السعر وأول الصفحة` },
    finish: { fix: "ship", line: (o, u) => `بيبدأوا الطلب ومابيكمّلوش: ${o} والمعتاد ${u}. راجع الشحن والفورم` },
    chat: { fix: "hello", line: (o, u) => `بيضغطوا ومابيبعتوش: ${o} والمعتاد ${u}. راجع رسالة الترحيب` },
};
const egp = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)} ج`;
export function readAd(a: AdSums, u: Usual, now: number): Reading {
    const got = u.chat ? a.messages : a.purchases, each = got ? a.spend / got : null, want = u.each ? a.spend / u.each : 0, thing = u.chat ? "الشات" : "الأوردر", age = a.created ? (now - Date.parse(a.created)) / 86_400_000 : 99;
    // The step it loses most at, against the usual ad.
    let low: { key: StepKey; ratio: number; own: number; usual: number } | null = null;
    for (const s of STEPS) {
        const usual = u.rates[s.key], [d, n] = s.rate(a);
        if (!usual || !goesFor(s, a, u.chat) || n < s.least) continue;
        const ratio = (d + s.doubt * usual) / (n + s.doubt) / usual;
        if (ratio < 0.8 && (!low || ratio < low.ratio)) low = { key: s.key, ratio, own: d / n, usual };
    }
    // Presses by accident (a video that plays by itself) never reach a page: it is not the page's fault.
    const ctr = u.rates.ctr, stray = low?.key === "land" && ctr && a.clicks / Math.max(1, a.impressions) > 2 * ctr;
    if (want < 2.5 || age < 2) return { state: "young", got, each, step: null, fix: null, say: got ? `لسه بدري: ${u.chat ? `${Math.round(got)} شات` : `${Math.round(got)} أوردر`} لحد دلوقتي` : "لسه مصرفش كفاية نحكم عليه" };
    const bad = fewer(got, want) < 0.08 && got < 0.8 * want, good = 1 - fewer(got - 1, want) < 0.1 && got > 1.2 * want, state = bad ? "weak" : good ? "strong" : "even";
    const cost = each === null ? `صرف ${egp(a.spend)} ومجابش ${u.chat ? "شات" : "أوردر"}` : `${thing} بـ ${egp(each)}${u.each ? `، والمعتاد ${egp(u.each)}` : ""}`;
    const why = low && !stray ? SAY[low.key].line(pc(low.own), pc(low.usual)) : "";
    return { state, got, each, step: low && !stray ? low.key : null, ...(low ? { own: low.own, usual: low.usual } : {}), fix: state === "weak" ? why ? SAY[low!.key].fix : "film" : null, say: state === "weak" ? `${cost}. ${why || "مفيش خطوة واحدة واقعة: الفكرة نفسها مش شادّة"}` : state === "strong" ? cost : why && low!.ratio < 0.65 ? `${cost}. ${why}` : cost };
}
/** It worked and is tiring: fewer press it than the days before, and each order costs more. */
export function tiring(before: AdSums | undefined, last: AdSums | undefined, chat: boolean): string | null {
    if (!before || !last || before.impressions < 4000 || last.impressions < 2500) return null;
    const got = (a: AdSums) => chat ? a.messages : a.purchases, ctr = (a: AdSums) => a.clicks / a.impressions, each = (a: AdSums) => a.spend / Math.max(0.5, got(a));
    return got(before) >= 6 && ctr(last) < 0.72 * ctr(before) && each(last) > 1.25 * each(before) ? `بدأ يتعب: الضغط نزل من ${pc(ctr(before))} لـ ${pc(ctr(last))}، و${chat ? "الشات" : "الأوردر"} غلي من ${egp(each(before))} لـ ${egp(each(last))}` : null;
}
