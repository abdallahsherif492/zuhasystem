import { admin } from "@/lib/whatsapp/server";
import { flat } from "@/lib/launch/rules";
import { governOf } from "@/lib/launch/governs";
import { startOurs } from "@/lib/launch/run";
import { buyersOf, placesFor } from "@/lib/launch/aim";
import { aside, ASIDE_DAYS, reportOf, stateOf, undo } from "./autopilot";
import { cairoDayOf, type Brain, type CampaignRow } from "./brain";
import { addDays } from "./credit";
import { readAd, tiring, usualOf, type AdSums, type Reading } from "./creative";
import { MOST, runAd, runCampaign, setDaily, type Hand } from "./hands";
import { graphGet, metaAccountOf, type MetaAccount } from "./meta-api";
import { autopilotOf, isKept, type Move } from "./moves";
import { counted, longDay, orders, productCodeOf, productTitle, profitOf, sayOf, STEP } from "./say";
import { spokenOf, type Act, type AdLine, type AdsCard, type Amount, type Camp, type CampLine, type Did, type Op, type Target } from "./spoken";

/**
 * The ads in the assistant's chat: what they are doing, what to do about it, and doing it when told. Everything here is counted by
 * rules from the day's report (autopilot.ts), each ad's own numbers (ads_by_ad) and what Meta says now; no model sees a number.
 */

const egp = (v: number) => Math.round(v).toLocaleString("en-US"), money = (v: number) => `${v < 0 ? "خسارة " : ""}${egp(Math.abs(v))} ج`;
const CODE = /(?<![A-Za-z0-9])([A-Za-z]{1,4}\d{1,4})(?![A-Za-z0-9])/;
export interface AdsAnswer { text: string; ads?: AdsCard; /** A launch it opened. */ launch?: string }
/** What the turn before left: which campaigns it was about, and its card. */
export interface AdsBefore { card: AdsCard | null }

interface Desk { b: string; acc: MetaAccount; list: Camp[]; brain: Brain | null; day: string | null; moves: Move[]; keep: Record<string, string | null> }
/** Every campaign that is not deleted, with the code it goes by; and the day's report. */
async function deskOf(b: string): Promise<Desk | { error: string }> {
    const [acc, { data: c, error }, report, state] = await Promise.all([
        metaAccountOf(b), admin.from("meta_ad_objects").select("id, name, objective, effective_status, daily_budget, created_time").eq("business_id", b).eq("level", "campaign").not("effective_status", "in", '("DELETED","ARCHIVED")').order("created_time", { ascending: false }).limit(1000), reportOf(b), stateOf(b).catch(() => null),
    ]);
    if (!acc) return { error: "الحساب الإعلاني مش متربط. اربطه من صفحة الإعلانات الأول." };
    if (error) return { error: error.message };
    const brain = report?.brain || null, rows = new Map(brain?.campaigns.map(x => [x.id, x]) || []), auto = autopilotOf(state?.settings), now = Date.now();
    const list = (c || []).map((o): Camp => {
        const r = rows.get(o.id), code = (r && brain ? productCodeOf(brain, r.product)?.split("-")[0] : null) || o.name?.match(CODE)?.[1] || null;
        return { id: o.id, name: o.name || o.id, code: code?.toUpperCase() || null, words: flat(r && brain ? productTitle(brain, r.product) || "" : ""), chat: /ENGAGEMENT|MESSAGES/.test(o.objective || ""), active: o.effective_status === "ACTIVE", budget: r?.budget ?? (o.daily_budget === null ? null : Number(o.daily_budget)), created: o.created_time };
    });
    // What was changed since the report was made is not asked for again.
    const { data: since } = brain ? await admin.from("ads_actions").select("campaign_id").eq("business_id", b).gte("at", brain.at).limit(200) : { data: [] }, touched = new Set((since || []).map(x => x.campaign_id));
    return { b, acc, list, brain, day: report?.day || null, keep: auto.keep, moves: (brain?.moves || []).filter(m => !touched.has(m.campaign) && !isKept(auto, m.campaign, now) && list.some(x => x.id === m.campaign && x.active)).sort((x, y) => y.gain - x.gain) };
}
/** The codes of ours that a running campaign is for: by the campaigns' names, or by what the day's report says they sell. */
export async function codesOnAds(b: string): Promise<Set<string> | null> {
    const d = await deskOf(b);
    return "error" in d ? null : new Set(d.list.filter(c => c.active).flatMap(c => [c.code, ...[...c.name.matchAll(/\b([A-Z]{1,4}\d{1,4})\b/g)].map(m => m[1])]).filter((c): c is string => !!c));
}
/** «PW2 موقع»: short, and never the same for two that run. */
function ofSay(c: Camp, list: Camp[]): string {
    const kind = c.chat ? "رسايل" : "موقع", short = c.code ? `${c.code} ${kind}` : /catalog|كتالوج/i.test(c.name) ? "الكتالوج" : c.name.slice(0, 40), same = list.filter(x => x.id !== c.id && x.code === c.code && x.chat === c.chat && (x.active || !c.active));
    return c.code && same.length ? `${short} (${c.created ? new Date(c.created).toLocaleDateString("en-GB", { day: "numeric", month: "numeric", timeZone: "Africa/Cairo" }) : c.name.slice(0, 24)})` : short;
}
const fresh = (d: Desk): AdsCard => ({ day: d.brain?.to || null, old: d.day !== cairoDayOf(Date.now()), ops: [], did: {} });

// ------------------------------------------------------------------ each ad's own numbers

interface Ads { ads: AdSums[]; last: Map<string, AdSums>; before: Map<string, AdSums>; usual: { site: ReturnType<typeof usualOf>; chat: ReturnType<typeof usualOf> }; chats: Set<string> }
/** Two weeks of every ad, and its last four days against the seven before them. */
async function adsOf(d: Desk): Promise<Ads | null> {
    const to = d.brain?.to || addDays(cairoDayOf(Date.now()), -1), ask = async (from: number, until: number) => { const { data, error } = await admin.rpc("ads_by_ad", { p_business: d.b, p_since: addDays(to, -from), p_until: addDays(to, -until) }); if (error) { console.error("ads by ad", error.message); return null; } return (data || []).map((r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, ["id", "name", "campaign", "status", "created"].includes(k) ? v : Number(v) || 0])) as unknown as AdSums) as AdSums[]; };
    const [all, last, before] = await Promise.all([ask(13, 0), ask(3, 0), ask(10, 4)]);
    if (!all) return null;
    const chats = new Set(d.list.filter(c => c.chat).map(c => c.id)), by = (l: AdSums[] | null) => new Map((l || []).map(a => [a.id, a]));
    return { ads: all, last: by(last), before: by(before), chats, usual: { site: usualOf(all.filter(a => !chats.has(a.campaign)), false), chat: usualOf(all.filter(a => chats.has(a.campaign)), true) } };
}
const running = (a: AdSums) => a.status === "ACTIVE";
interface Read { a: AdSums; r: Reading; tired: string | null }
const readings = (x: Ads, campaign: string): Read[] => x.ads.filter(a => a.campaign === campaign && running(a)).map(a => ({ a, r: readAd(a, x.chats.has(campaign) ? x.usual.chat : x.usual.site, Date.now()), tired: tiring(x.before.get(a.id), x.last.get(a.id), x.chats.has(campaign)) })).sort((p, q) => q.a.spend - p.a.spend);
const WORD: Record<Reading["state"], [string, AdLine["tone"]]> = { weak: ["ضعيف", "bad"], strong: ["قوي", "good"], even: ["عادي", "quiet"], young: ["لسه بدري", "quiet"] };
const lineOf = ({ a, r, tired }: Read, ops: string[], name = a.name): AdLine => ({ id: a.id, name, picture: null, tone: tired ? "warn" : WORD[r.state][1], word: tired ? "بيتعب" : WORD[r.state][0], say: tired || r.say, spend: Math.round(a.spend), got: Math.round(r.got), ops });
/** Their little pictures, from Meta; they are only to know one from the other. */
async function pictured(d: Desk, lines: AdLine[]) {
    if (!lines.length) return;
    const r = await graphGet("", d.acc.token, { ids: lines.slice(0, 25).map(l => l.id).join(","), fields: "creative.thumbnail_width(200).thumbnail_height(200){thumbnail_url}" }).catch(() => null), all = (r?.ok ? r.data[0] : {}) as Record<string, { creative?: { thumbnail_url?: string } }>;
    for (const l of lines) l.picture = all[l.id]?.creative?.thumbnail_url || null;
}

// ------------------------------------------------------------------ what can be pressed

const moveOp = (m: Move, of: string, row?: CampaignRow): Op => {
    const why = row ? sayOf(row, m, undefined).line : undefined, base = { key: `m${m.campaign}`, campaign: m.campaign, of, from: m.from, ...(why ? { why } : {}) };
    return m.kind === "pause" ? { ...base, what: "off", say: "وقّفه" } : { ...base, what: "daily", to: m.to, say: `${m.kind === "grow" ? "زوّده" : "قلّله"} لـ ${egp(m.to)} ج` };
};
const adOp = (x: Read, of: string): Op => ({ key: `a${x.a.id}`, what: "ad_off", campaign: x.a.campaign, of, ad: x.a.id, adName: x.a.name, say: "وقّف الإعلان", why: x.r.say });
const newOp = (c: Camp, of: string, x?: Read, why?: string): Op => ({ key: `n${x?.a.id || c.id}`, what: "new", campaign: c.id, of, code: c.code || "", ...(x ? { ad: x.a.id, adName: x.a.name } : {}), say: "كرييتف جديد", ...(why ? { why } : {}) });
/** The day's things worth doing, the dearest first: the report's own changes, then single ads that waste, then tired or lonely ones. */
function todoOf(d: Desk, x: Ads | null): Op[] {
    const out: { op: Op; worth: number }[] = d.moves.map(m => ({ op: moveOp(m, ofSay(d.list.find(c => c.id === m.campaign)!, d.list), d.brain?.campaigns.find(c => c.id === m.campaign)), worth: m.gain })), stopping = new Set(d.moves.filter(m => m.kind === "pause").map(m => m.campaign));
    if (x) for (const c of d.list) {
        if (!c.active || stopping.has(c.id)) continue;
        const reads = readings(x, c.id), of = ofSay(c, d.list), u = c.chat ? x.usual.chat : x.usual.site, days = 14, weak = reads.filter(r => r.r.state === "weak"), waste = (r: Read) => Math.max(0, r.a.spend - r.r.got * (u.each || 0)) / days;
        // One that loses beside others that carry the campaign is stopped by itself; one the campaign lives on needs another in its place first.
        const all = reads.reduce((t, r) => t + r.a.spend, 0), good = reads.filter(r => r.r.state === "strong" || r.r.state === "even"), stands = good.reduce((t, r) => t + r.a.spend, 0) >= all * 0.3;
        if (weak.length && stands) for (const w of weak) out.push({ op: adOp(w, of), worth: waste(w) });
        else if (weak.length && c.code) out.push({ op: newOp(c, of, weak[0], weak[0].r.say), worth: weak.reduce((s, w) => s + waste(w), 0) });
        else for (const t of reads.filter(r => r.tired).slice(0, 1)) if (c.code) out.push({ op: newOp(c, of, t, t.tired!), worth: t.a.spend / days * 0.25 });
    }
    return out.sort((a, b) => b.worth - a.worth).map(o => o.op);
}

function campLine(d: Desk, c: Camp, x: Ads | null, card: AdsCard): CampLine {
    const row = d.brain?.campaigns.find(r => r.id === c.id), of = ofSay(c, d.list), move = d.moves.find(m => m.campaign === c.id), kept = c.id in d.keep && (d.keep[c.id] === null || Date.parse(d.keep[c.id]!) > Date.now()) ? d.keep[c.id] : undefined, ops: string[] = [];
    const add = (o: Op) => { if (!card.ops.some(p => p.key === o.key)) card.ops.push(o); return o.key; };
    // Meta's word on whether it runs is newer than the report's.
    const say = !c.active ? { word: "واقف", tone: "quiet" as const, line: "مش شغال على ميتا دلوقتي" } : row ? sayOf({ ...row, active: true }, move, kept) : { word: "جديد", tone: "quiet" as const, line: "لسه مادخلش تقرير" };
    if (move) ops.push(add(moveOp(move, of, row)));
    if (c.active) { if (move?.kind !== "pause") ops.push(add({ key: `o${c.id}`, what: "off", campaign: c.id, of, say: "وقّفه" })); } else ops.push(add({ key: `s${c.id}`, what: "on", campaign: c.id, of, say: `شغّله${c.budget ? ` بـ ${egp(c.budget)} ج` : ""}` }));
    const reads = x ? readings(x, c.id) : [], lines = reads.map((r, i) => lineOf(r, [...(reads.length > 1 && r.r.state !== "strong" ? [add(adOp(r, of))] : []), ...(c.code && (r.r.fix === "film" || r.tired) ? [add(newOp(c, of, r, r.tired || r.r.say))] : [])], reads.filter(o => o.a.name === r.a.name).length > 1 ? `${r.a.name} (${i + 1})` : r.a.name));
    if (c.code && c.active && !lines.some(l => l.ops.some(k => k.startsWith("n")))) ops.push(add(newOp(c, of)));
    const s = row && (row.d7.orders >= 4 || row.d30.orders < 1.5) ? row.d7 : row?.d30, weakest = row && row.lose >= 50 ? [...row.steps].filter(t => t.effect < -5).sort((a, b) => a.effect - b.effect)[0] : null;
    return {
        id: c.id, of, name: c.name, chat: c.chat, active: c.active, budget: c.budget, tone: say.tone, word: say.word, say: say.line, week: row ? { profit: Math.round(profitOf(row.d7)), orders: Math.round(row.d7.orders), cost: s?.orders ? Math.round(s.spend / s.orders) : null, worth: s?.orders ? Math.round(s.value / s.orders) : null } : null,
        days: (row?.series || []).slice(-14).map(([spend, value]) => Math.round(value - spend)), weak: weakest ? `${STEP[weakest.key].name}: ${STEP[weakest.key].weak}` : null, ads: lines, ops,
    };
}

// ------------------------------------------------------------------ the answers

const stale = (card: AdsCard) => card.old ? `\n\nالأرقام لحد ${card.day ? longDay(card.day) : "آخر مرة اتسحبت"}، ومااتحدثتش النهارده. حدّثها من صفحة الإعلانات عشان الاقتراحات تبقى على آخر وضع.` : "";
async function dayOf(d: Desk): Promise<AdsAnswer> {
    const card = fresh(d), b = d.brain;
    if (!b) return { text: "لسه مفيش تقرير للإعلانات. افتح صفحة الإعلانات ودوس «حدّث الأرقام» الأول." };
    const x = await adsOf(d), todo = todoOf(d, x), shown = todo.slice(0, 7), profit = profitOf(b.week), sure = shown.filter(o => o.what !== "new").map(o => o.key);
    card.week = { spend: Math.round(b.week.spend), profit: Math.round(profit), before: Math.round(profitOf(b.before)), orders: Math.round(b.week.orders), low: Math.round(b.week.low), high: Math.round(b.week.high) };
    card.ops = shown;
    if (shown.length) card.todo = { title: "أهم حاجة تتعمل دلوقتي", keys: shown.map(o => o.key), ...(sure.length > 1 ? { all: sure } : {}) };
    const best = b.campaigns.filter(c => c.active && c.d7.orders >= 3).sort((p, q) => profitOf(q.d7) - profitOf(p.d7)), name = (c: CampaignRow) => { const l = d.list.find(y => y.id === c.id); return l ? ofSay(l, d.list) : c.name; }, top = best[0], low = best.at(-1);
    const text = [`الإعلانات ${profit >= 0 ? "كسّبتك" : "خسّرتك"} حوالي **${egp(Math.abs(profit))} ج** في 7 أيام، بعد البضاعة والشحن والمرتجع. اتصرف **${egp(b.week.spend)} ج** وجم **${orders(b.week.orders)}**.`];
    if (top && low && top !== low) text.push(`أحسن واحد **${name(top)}** (${money(profitOf(top.d7))})، وأضعف واحد **${name(low)}** (${money(profitOf(low.d7))}).`);
    text.push(shown.length ? "دوس على اللي تختاره، أو قولي «نفّذ الكل»." : "مفيش حاجة محتاجة تتغير النهارده. سيب كل حاجة زي ما هي.");
    return { text: text.join("\n\n") + stale(card), ads: card };
}
async function oneOf(d: Desk, camps: Camp[]): Promise<AdsAnswer> {
    const card = fresh(d), x = await adsOf(d), some = camps.slice(0, 5);
    card.camps = some.map(c => campLine(d, c, x, card));
    await pictured(d, card.camps.flatMap(c => c.ads));
    const text = card.camps.length === 1 ? (() => { const c = card.camps![0], w = c.week; return `**${c.of}**: ${c.say}.${w && w.orders ? ` آخر أسبوع ${w.profit >= 0 ? "ساب" : "خسّر"} ${egp(Math.abs(w.profit))} ج من ${orders(w.orders)}.` : ""}${c.weak ? `\n\nأكتر حاجة واقفة ضده، ${c.weak}` : ""}`; })() : `${counted(card.camps.length, "كامبين", "كامبينين", "كامبينات")}: ${card.camps.map(c => `**${c.of}** ${c.word}`).join("، ")}.`;
    return { text: text + stale(card), ads: card };
}
/** The creatives of all that runs: which to stop, which to make more of. */
async function creativesOf(d: Desk): Promise<AdsAnswer> {
    const card = fresh(d), x = await adsOf(d);
    if (!x) return { text: "أرقام كل إعلان لوحده لسه مش متاحة. جرّب بعد شوية." };
    const all = d.list.filter(c => c.active).flatMap(c => { const reads = readings(x, c.id); return reads.map(r => ({ c, r, alone: reads.length === 1 })); }), add = (o: Op) => { if (!card.ops.some(p => p.key === o.key)) card.ops.push(o); return o.key; };
    const line = ({ c, r, alone }: (typeof all)[number]) => { const of = ofSay(c, d.list); return { ...lineOf(r, [...(r.r.state === "weak" && !alone ? [add(adOp(r, of))] : []), ...(c.code && (r.r.state !== "even") ? [add(newOp(c, of, r.r.state === "strong" ? undefined : r, r.tired || r.r.say))] : [])]), name: `${of}: ${r.a.name}` }; };
    const weak = all.filter(a => a.r.r.state === "weak").sort((p, q) => q.r.a.spend - p.r.a.spend).slice(0, 6), tired = all.filter(a => a.r.tired && a.r.r.state !== "weak").slice(0, 4), strong = all.filter(a => a.r.r.state === "strong" && !a.r.tired).sort((p, q) => q.r.r.got - p.r.r.got).slice(0, 5);
    card.groups = [{ title: "ضعيفة", ads: weak.map(line) }, { title: "بدأت تتعب", ads: tired.map(line) }, { title: "قوية: اعمل زيها", ads: strong.map(line) }].filter(g => g.ads.length);
    await pictured(d, card.groups.flatMap(g => g.ads));
    return { text: (card.groups.length ? `بصّيت على **${counted(all.length, "إعلان شغال", "إعلانين شغالين", "إعلانات شغالة")}** في آخر أسبوعين، كل واحد قصاد المعتاد عندك.` : "كل الإعلانات الشغالة حوالين المعتاد عندك: مفيش واحد ضعيف أكيد ولا قوي أكيد.") + stale(card), ads: card };
}
async function whoOf(d: Desk): Promise<AdsAnswer> {
    const b = await buyersOf(d.acc);
    if (!b) return { text: "ميتا مردتش دلوقتي. جرّب بعد شوية." };
    const card = fresh(d), buys = b.groups.reduce((s, g) => s + g.buys, 0), she = b.groups.filter(g => g.who === "she").reduce((s, g) => s + g.buys, 0), ages = [...new Set(b.groups.map(g => g.ages))].sort().map(a => { const l = b.groups.filter(g => g.ages === a), n = l.reduce((s, g) => s + g.buys, 0), spend = l.reduce((s, g) => s + g.spend, 0); return { a, n, each: n >= 10 ? spend / n : null }; }).filter(x => x.n >= 5), priced = ages.filter(x => x.each).sort((p, q) => p.each! - q.each!), cheap = priced[0], same = priced.length > 1 && priced.at(-1)!.each! < cheap.each! * 1.15;
    card.table = { title: "آخر 3 شهور", head: ["السن", "أوردرات", "تكلفة الأوردر"], rows: ages.map(x => [x.a, x.n, x.each ? `${egp(x.each)} ج` : "–"]) };
    return buys ? { text: `**${Math.round(100 * she / buys)}% من اللي بيشتروا ستات.**${same ? " السن مش فارق: تكلفة الأوردر قريبة في كل الأعمار، فسيبه مفتوح." : cheap ? ` أرخص سن **${cheap.a}**: الأوردر بـ ${egp(cheap.each!)} ج.` : ""}${b.spots.length ? ` وأكتر مكان بيجيب أوردرات: ${b.spots[0].name}.` : ""}`, ads: card } : { text: "مفيش أوردرات كفاية من الإعلانات في 3 شهور عشان أحكم." };
}
async function whereOf(d: Desk): Promise<AdsAnswer> {
    const places = (await placesFor(d.b)).filter(p => p.orders >= 15).map(p => ({ ...p, name: governOf(p.key)?.name || "" })).sort((a, b) => b.good - a.good), weak = places.filter(p => p.weak), card = fresh(d);
    if (!places.length) return { text: "مفيش أوردرات كفاية بالمحافظات عشان أحكم." };
    card.table = { title: "من كل 100 أوردر، كام اتسلّم (آخر 4 شهور)", head: ["المحافظة", "أوردرات", "اتسلّم من 100"], rows: places.map(p => [p.name, p.orders, p.good]) };
    return { text: `أحسن محافظة **${places[0].name}** وأضعفهم **${places.at(-1)!.name}**.${weak.length ? ` اللي أضعف من الباقي بوضوح: ${weak.map(p => p.name).join("، ")}. في أي إعلان جديد قولي «من غير ${weak.slice(0, 2).map(p => p.name).join(" و")}» وهيتشالوا.` : ""}`, ads: card };
}
const KIND: Record<string, string> = { grow: "زاد", cut: "قل", pause: "وقف", start: "اشتغل", ad_off: "إعلان وقف", ad_on: "إعلان اشتغل", undo: "رجع زي ما كان", outside: "اتغيّر من ميتا" };
async function logOf(d: Desk): Promise<AdsAnswer> {
    const { data } = await admin.from("ads_actions").select("at, campaign_id, campaign_name, kind, mode, from_budget, to_budget, undone_at").eq("business_id", d.b).order("at", { ascending: false }).limit(12), card = fresh(d), when = (t: string) => new Date(t).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
    if (!data?.length) return { text: "لسه مفيش تعديلات متسجلة على الإعلانات." };
    card.table = { title: "آخر التعديلات", head: ["إمتى", "الكامبين", "إيه اللي حصل"], rows: data.map(a => { const c = d.list.find(x => x.id === a.campaign_id); return [when(a.at), c ? ofSay(c, d.list) : a.campaign_name || "", `${KIND[a.kind] || a.kind}${a.from_budget && a.to_budget ? ` من ${egp(a.from_budget)} لـ ${egp(a.to_budget)} ج` : ""}${a.mode === "outside" ? " (من ميتا)" : a.mode === "auto" ? " (لوحده)" : ""}${a.undone_at ? "، واترجع" : ""}`]; }) };
    return { text: "دي آخر التعديلات، من هنا ومن ميتا.", ads: card };
}

// ------------------------------------------------------------------ doing

const did = (r: Hand): Did => r.ok ? { ok: true, say: r.say, id: r.id } : { ok: false, say: r.error, id: null };
async function doOne(acc: MetaAccount, o: Op, by: string): Promise<Did> {
    if (o.what === "off") return did(await runCampaign(acc, o.campaign, false, by));
    if (o.what === "daily") return did(await setDaily(acc, o.campaign, o.to!, by));
    if (o.what === "ad_off" || o.what === "ad_on") return did(await runAd(acc, o.campaign, o.ad!, o.what === "ad_on", by));
    if (o.what === "on") {
        if (o.to) { const m = await setDaily(acc, o.campaign, o.to, by); if (!m.ok && !/بالفعل/.test(m.error)) return did(m); }
        return did(await runCampaign(acc, o.campaign, true, by));
    }
    return { ok: false, say: "ده بيتعمل في لوحة الإعلان الجديد.", id: null };
}
/** Three campaigns at a time, one campaign's own changes one after the other. */
async function doAll(acc: MetaAccount, ops: Op[], by: string): Promise<Record<string, Did>> {
    const out: Record<string, Did> = {}, by1 = [...new Set(ops.map(o => o.campaign))];
    await Promise.all(Array.from({ length: Math.min(3, by1.length) }, async () => { for (let c = by1.shift(); c; c = by1.shift()) for (const o of ops.filter(x => x.campaign === c)) out[o.key] = await doOne(acc, o, by).catch(e => { console.error("ads by chat", e); return { ok: false, say: "ميتا مردتش. اتأكد من ميتا قبل ما تجرّب تاني.", id: null }; }); }));
    return out;
}
const doneSay = (ops: Op[], done: Record<string, Did>) => { const ok = ops.filter(o => done[o.key]?.ok), bad = ops.filter(o => done[o.key] && !done[o.key].ok), line = (o: Op) => `**${o.of}${o.adName ? `، ${o.adName}` : ""}**: ${done[o.key].say.replace(/\.$/, "")}.`; return [...ok.map(line), ...(bad.length ? [`${ok.length ? "وده مااتنفّذش" : "مااتنفّذش"}:\n${bad.map(o => `- ${line(o)}`).join("\n")}`] : [])].join("\n\n"); };

const tidy = (v: number) => Math.round(v / 5) * 5;
/** The budget meant by «زود 20%», «خليها 300», or by nothing said at all; two when it can be read both ways. */
export function meant(what: "grow" | "cut" | "set", a: Amount | undefined, now: number, move?: Move): number[] {
    if (!a) return [move && (move.kind === "grow") === (what === "grow") && move.to ? move.to : tidy(now * (what === "grow" ? 1.2 : 0.8))];
    if (a.to !== undefined) return [a.to];
    if (a.pct !== undefined) return [tidy(what === "cut" ? now * (1 - a.pct / 100) : now * (1 + a.pct / 100))];
    if (a.times !== undefined) return [tidy(what === "grow" && a.times < 1 ? now * (1 + a.times) : now * a.times)];
    const by = a.by!;
    if (what === "set") return [by];
    // «زود PW2 300» on 210 a day: by 300, or to 300?
    return what === "grow" ? by > now ? [by, now + by] : [now + by] : by >= now * 0.5 ? [by, ...(now - by >= 60 ? [now - by] : [])] : [now - by];
}
/** A raise that is not a small step waits for a press. */
const large = (from: number, to: number) => to > 2 * from || to - from > 500;

function pick(d: Desk, t: Target, focus: string[]): Camp[] {
    const pool = t.codes.length ? d.list.filter(c => c.code && t.codes.includes(c.code)) : t.ids.length ? d.list.filter(c => t.ids.includes(c.id)) : d.list.filter(c => focus.includes(c.id));
    const kind = t.chat === undefined ? pool : pool.filter(c => c.chat === t.chat);
    return kind;
}
const named = (t: Target) => t.codes.join(" و") || "ده";
async function carry(d: Desk, acts: Act[], focus: string[], by: string, chatId: string | null): Promise<AdsAnswer> {
    const card = fresh(d), now: Op[] = [], wait: Op[] = [], say: string[] = [], put = (o: Op, sure: boolean) => { if (card.ops.some(x => x.key === o.key)) return; card.ops.push(o); (sure ? now : wait).push(o); };
    let reads: Ads | null | undefined;
    for (const [i, a] of acts.entries()) {
        if (a.what === "new" || a.what === "fresh") return creative(d, a, focus, chatId, by);
        const camps = pick(d, a, focus);
        if (!camps.length) { say.push(a.it && !focus.length ? "تقصد أنهي كامبين؟ اكتب كوده، زي «وقّف PW2»." : a.chat === undefined ? `مالقيتش كامبين لـ ${named(a)}.` : `${named(a)} مالوش كامبين ${a.chat ? "رسايل" : "موقع"}.`); continue; }
        if (a.what === "aside" || a.what === "back") { for (const c of camps.filter(x => x.active)) await aside(d.b, c.id, new Date(Date.now() + ASIDE_DAYS * 86_400_000).toISOString(), by); say.push(`تمام، **${camps.filter(x => x.active).map(c => ofSay(c, d.list)).join("، ")}** متساب أسبوع: مفيش اقتراح ولا تعديل تلقائي عليه.`); continue; }
        // One ad of a campaign, not all of it.
        if (a.ad && (a.what === "off" || a.what === "on")) {
            const on = camps.filter(c => c.active), c = on.length === 1 ? on[0] : null;
            if (!c) { say.push(on.length ? `${named(a)} له ${counted(on.length, "كامبين شغال", "كامبينين شغالين", "كامبينات شغالة")}. قول «الموقع» أو «الرسايل».` : `${named(a)} مالوش كامبين شغال.`); continue; }
            reads ??= await adsOf(d);
            const list = reads ? readings(reads, c.id) : [], chosen = a.ad.weak ? list.filter(r => r.r.state === "weak") : list[a.ad.n! - 1] ? [list[a.ad.n! - 1]] : [];
            if (!chosen.length) { const one = await oneOf(d, [c]); return { ...one, text: `${a.ad.weak ? `مفيش إعلان ضعيف أكيد في **${ofSay(c, d.list)}**.` : `**${ofSay(c, d.list)}** فيه ${counted(list.length, "إعلان شغال", "إعلانين شغالين", "إعلانات شغالة")} بس.`} دي إعلاناته، اختار منهم:` }; }
            if (chosen.length === list.length && a.what === "off") say.push(`لو وقفت ${list.length === 1 ? "الإعلان ده" : "دول"}، **${ofSay(c, d.list)}** مش هيبقى فيه إعلان شغال.`);
            for (const r of chosen) put({ ...adOp(r, ofSay(c, d.list)), what: "ad_off" }, chosen.length < list.length);
            continue;
        }
        const live = camps.filter(c => c.active), able = a.what === "on" ? camps.filter(c => !c.active).slice(0, 4) : live, codes = [...new Set(able.map(c => c.code || c.id))];
        if (!able.length) {
            if (a.what === "on") say.push(`**${camps.map(c => ofSay(c, d.list)).join("، ")}** شغال بالفعل.`);
            else { say.push(`**${named(a)}** مالوش كامبين شغال دلوقتي.`); for (const c of camps.slice(0, 2)) put({ key: `s${c.id}`, what: "on", campaign: c.id, of: ofSay(c, d.list), say: `شغّله${c.budget ? ` بـ ${egp(c.budget)} ج` : ""}` }, false); }
            continue;
        }
        // One code with a campaign for the site and one for chats: which of them is asked, not guessed.
        const clear = able.length === codes.length;
        for (const c of able) {
            const of = ofSay(c, d.list), row = d.brain?.campaigns.find(r => r.id === c.id), why = row ? sayOf({ ...row, active: c.active }, undefined, undefined).line : c.active ? undefined : c.name;
            if (a.what === "off") put({ key: `o${c.id}`, what: "off", campaign: c.id, of, say: "وقّفه", ...(clear ? {} : { why }) }, clear);
            else if (a.what === "on") { const to = a.amount ? a.amount.to ?? a.amount.by : undefined; put({ key: `s${c.id}`, what: "on", campaign: c.id, of, ...(to ? { to } : {}), say: `شغّله${to || c.budget ? ` بـ ${egp(to || c.budget!)} ج` : ""}`, ...(clear && able.length === 1 ? {} : { why: c.name }) }, clear && able.length === 1 && (to || c.budget || 0) <= 1000); }
            else {
                const was = c.budget;
                if (!was) { say.push(`**${of}**: مالقيتش ميزانيته اليومية. عدّلها من ميتا.`); continue; }
                const tos = [...new Set(meant(a.what as "grow" | "cut" | "set", a.amount, was, d.moves.find(m => m.campaign === c.id)))], wrong = a.what === "grow" ? tos[0] <= was : a.what === "cut" ? tos[0] >= was : false;
                if (wrong) say.push(`ميزانية **${of}** دلوقتي ${egp(was)} ج، و${egp(tos[0])} ${a.what === "grow" ? "أقل" : "أكتر"} منها.`);
                for (const to of tos) put({ key: `b${c.id}-${i}-${to}`, what: "daily", campaign: c.id, of, from: was, to, say: `خليها ${egp(to)} ج`, why: `دلوقتي ${egp(was)} ج في اليوم` }, clear && tos.length === 1 && !wrong && !large(was, to) && to <= MOST);
            }
        }
    }
    if (now.length) { card.did = await doAll(d.acc, now, by); say.unshift(doneSay(now, card.did)); }
    if (wait.length) {
        const sums = wait.filter(o => o.what === "daily"), same = new Set(wait.map(o => o.campaign)).size === wait.length;
        card.todo = { title: wait.length === 1 ? "محتاج تأكيدك" : "تقصد أنهي واحد؟", keys: wait.map(o => o.key), ...(same ? { all: wait.map(o => o.key) } : {}) };
        if (!now.length && !say.length) say.push(wait.length === 1 ? sums.length ? `**${wait[0].of}** من ${egp(wait[0].from!)} لـ ${egp(wait[0].to!)} ج في اليوم زيادة كبيرة مرة واحدة، وميتا ممكن ترجع تتعلم من الأول. لو متأكد دوس عليها.` : `**${wait[0].of}**: دوس عشان يتنفّذ.` : "فيه أكتر من اختيار. دوس على اللي تقصده.");
    }
    return { text: say.join("\n\n") || "تمام.", ads: card };
}
/** A new ad for what we sell: inside the campaign, in place of an old one, or a campaign of its own. */
async function creative(d: Desk, a: Act, focus: string[], chatId: string | null, by: string): Promise<AdsAnswer> {
    const camps = pick(d, a.what === "new" ? { ...a, chat: undefined } : a, focus), codes = a.codes.length ? a.codes : [...new Set(camps.flatMap(c => c.code ? [c.code] : []))];
    if (!codes.length) return { text: camps.length ? "ده كامبين كتالوج: صوره بتيجي من المنتجات نفسها. قولي كود المنتج اللي عايزله إعلان." : "لأنهي منتج؟ اكتب كوده، زي «كرييتف جديد لـ PW2»." };
    const open = async (q: Parameters<typeof startOurs>[2], say: string): Promise<AdsAnswer> => { const l = await startOurs(d.b, by, q, chatId); return "error" in l ? { text: l.error } : { text: say, launch: l.id }; };
    if (a.what === "new") return codes.length > 1 ? { text: "منتج واحد في المرة. ابدأ بأنهي واحد؟" } : open({ code: codes[0], ...(a.chat ? { goal: "chat" as const } : a.chat === false ? { goal: "site" as const } : {}) }, `فتحتلك إعلان جديد لـ **${codes[0]}**${a.chat ? "، رسايل" : ""}. بيدوّر على فيديوهات، اختار منها في اللوحة وهو يكتب الكلام ويجهّز الكامبين.`);
    const live = camps.filter(c => c.active && c.code);
    if (!live.length) return open({ code: codes[0] }, `**${codes[0]}** مالوش كامبين شغال، ففتحتله إعلان جديد بكامبين لوحده. اختار الفيديوهات في اللوحة.`);
    const x = await adsOf(d), read = (c: Camp) => x ? readings(x, c.id) : [], old = (c: Camp) => { const l = read(c); return (a.ad?.n ? l[a.ad.n - 1] : undefined) || l.find(r => r.r.state === "weak") || l.find(r => r.tired) || (l.length === 1 ? l[0] : undefined); };
    if (live.length > 1) {
        const card = fresh(d);
        card.ops = live.map(c => { const o = old(c); return newOp(c, ofSay(c, d.list), o, o ? `بدل «${o.a.name}»: ${o.r.say}` : "جنب الإعلانات الشغالة"); });
        card.todo = { title: "الكرييتف الجديد لأنهي كامبين؟", keys: card.ops.map(o => o.key) };
        return { text: `**${codes[0]}** شغال في ${counted(live.length, "كامبين", "كامبينين", "كامبينات")}.`, ads: card };
    }
    const c = live[0], o = old(c);
    return open({ code: c.code!, into: c.id, ...(o ? { old: o.a.id } : {}) }, `فتحتلك كرييتف جديد جوه **${ofSay(c, d.list)}**${o ? `، بدل «${o.a.name}». القديم هيفضل شغال لحد ما تشغّل الجديد` : ""}. اختار الفيديوهات في اللوحة.`);
}

const RULE = "«لو حصل كذا اعمل كذا» شغلة الطيار الآلي في صفحة الإعلانات: بيراجع كل يوم الساعة 6 الصبح، وبيوقف أو يقلل أو يزود لوحده في الحدود اللي تحددها. مقفول لحد ما تفتحه بنفسك.\n\nودلوقتي أقدر أوقف أو أزود أي كامبين لو قلتلي.";
/** An answer about the ads, or null when the message is not about them. */
export async function adsSaid(b: string, by: string, said: string, before: AdsBefore, chatId: string | null): Promise<AdsAnswer | null> {
    const d = await deskOf(b), had = !!before.card;
    if ("error" in d) return /كامبين|اعلان|إعلان/.test(said) && /مربط|متربط/.test(d.error) && spokenOf(said, [], { had }) ? { text: d.error } : null;
    const card = before.card, open = card ? (card.todo?.all || []).filter(k => !card.did[k]?.ok) : [], q = spokenOf(said, d.list, { had, offered: open.length > 0, codes: (d.brain?.products || []).flatMap(p => p.sku ? [p.sku.split("-")[0].toUpperCase()] : []) });
    if (!q) return null;
    const focus = !card ? [] : card.camps?.length === 1 ? [card.camps[0].id] : [...new Set(card.ops.filter(o => card.did[o.key]?.ok).map(o => o.campaign))];
    const doThese = async (ops: Op[]): Promise<AdsAnswer> => { const c = fresh(d); c.ops = ops; c.did = await doAll(d.acc, ops, by); return { text: doneSay(ops, c.did), ads: c }; };
    switch (q.do) {
        case "day": return dayOf(d);
        case "ads": return creativesOf(d);
        case "who": return whoOf(d);
        case "where": return whereOf(d);
        case "log": return logOf(d);
        case "rule": return { text: RULE };
        case "yes": return doThese(card!.ops.filter(o => open.includes(o.key)));
        case "undo": {
            const last = card ? Object.entries(card.did).filter(([, v]) => v.ok && v.id && !v.undone) : [];
            if (!last.length) return { text: "مالقيتش تعديل في الرد اللي فات أرجّعه. التعديلات كلها في صفحة الإعلانات، وتقدر ترجّع منها." };
            const out = []; for (const [k, v] of last) { const o = card!.ops.find(x => x.key === k)!, error = await undo(d.acc, v.id!, by); if (!error) v.undone = true; out.push(`**${o.of}**: ${error || "رجع زي ما كان"}`); }
            return { text: out.join("\n\n") };
        }
        case "all": {
            // What was shown is done at once; what was not is shown first, to be pressed.
            const of = (o: Op) => o.what === "off" ? "pause" : o.what === "daily" ? (o.to! > (o.from || 0) ? "grow" : "cut") : o.what === "ad_off" ? "cut" : null, fits = (o: Op) => { const k = of(o); return !!k && (!q.kinds || q.kinds.includes(k)); }, shown = card ? card.ops.filter(o => open.includes(o.key) && fits(o)) : [];
            if (shown.length) return doThese(shown);
            const ops = todoOf(d, await adsOf(d)).filter(fits).slice(0, 12), c = fresh(d);
            if (!ops.length) return { text: (q.kinds?.[0] === "grow" ? "مفيش كامبين يستاهل زيادة دلوقتي." : q.kinds ? "مفيش كامبين بيخسر أكيد دلوقتي." : "مفيش تعديل مطلوب دلوقتي.") + stale(c) };
            c.ops = ops; c.todo = { title: "راجعهم قبل ما يتنفّذوا", keys: ops.map(o => o.key), all: ops.map(o => o.key) };
            return { text: `${counted(ops.length, "تعديل", "تعديلين", "تعديلات")}. دوس «نفّذ الكل»، أو اختار منهم.${stale(c)}`, ads: c };
        }
        case "one": { const camps = pick(d, q.at, focus), on = camps.filter(c => c.active), some = on.length ? on : camps; return some.length ? oneOf(d, some) : q.at.codes.length ? { text: `**${named(q.at)}** مالوش كامبين على ميتا${q.at.chat === undefined ? "" : " من النوع ده"}. قول «اعمل إعلان لـ ${q.at.codes[0]}» وأجهّزه.` } : null; }
        case "act": return carry(d, q.acts, focus, by, chatId);
    }
}

/** A press on a card: one change, all of them, or one put back. Gives the card as it is after. */
export async function adsPressed(b: string, by: string, card: AdsCard, key: string): Promise<AdsCard | { error: string }> {
    const acc = await metaAccountOf(b);
    if (!acc) return { error: "الحساب الإعلاني مش متربط." };
    if (key.startsWith("undo:")) {
        const k = key.slice(5), d = card.did[k];
        if (!d?.ok || !d.id || d.undone) return { error: "مفيش حاجة ترجع هنا." };
        const error = await undo(acc, d.id, by);
        return error ? { error } : { ...card, did: { ...card.did, [k]: { ...d, undone: true } } };
    }
    const ops = card.ops.filter(o => o.what !== "new" && !card.did[o.key]?.ok && (key === "all" ? card.todo?.all?.includes(o.key) : o.key === key));
    if (!ops.length) return { error: "ده اتنفّذ خلاص." };
    return { ...card, did: { ...card.did, ...await doAll(acc, ops, by) } };
}

/** For the strip above an empty chat: today's first things, in a line each. Only the small part of the report is read. */
export async function adsToday(b: string): Promise<{ day: string; old: boolean; lines: { of: string; say: string; tone: "good" | "warn" | "bad" }[]; more: number } | null> {
    const { data } = await admin.from("ads_reports").select("day, at:report->>at, moves:report->moves").eq("business_id", b).order("day", { ascending: false }).limit(1).maybeSingle();
    const moves = ((data as { moves?: Move[] } | null)?.moves || []);
    if (!data || !moves.length) return null;
    const [{ data: c }, { data: done }] = await Promise.all([admin.from("meta_ad_objects").select("id, name, objective, effective_status").eq("business_id", b).eq("level", "campaign").in("id", moves.map(m => m.campaign)), admin.from("ads_actions").select("campaign_id").eq("business_id", b).gte("at", data.at as string).limit(200)]), touched = new Set((done || []).map(x => x.campaign_id));
    const left = moves.filter(m => !touched.has(m.campaign) && c?.some(x => x.id === m.campaign && x.effective_status === "ACTIVE")).sort((x, y) => y.gain - x.gain);
    return { day: data.day as string, old: data.day !== cairoDayOf(Date.now()), more: Math.max(0, left.length - 3), lines: left.slice(0, 3).map(m => { const o = c!.find(x => x.id === m.campaign)!, code = o.name?.match(CODE)?.[1]?.toUpperCase(); return { of: code ? `${code} ${/ENGAGEMENT|MESSAGES/.test(o.objective || "") ? "رسايل" : "موقع"}` : /catalog/i.test(o.name || "") ? "الكتالوج" : (o.name || "").slice(0, 30), say: m.kind === "pause" ? "بيخسر، وقّفه" : `${m.kind === "grow" ? "زوّده" : "قلّله"} من ${egp(m.from)} لـ ${egp(m.to)} ج`, tone: m.kind === "pause" ? "bad" as const : m.kind === "grow" ? "good" as const : "warn" as const }; }) };
}
