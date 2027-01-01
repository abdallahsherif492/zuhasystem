import { themeFor } from "./designs";
import { mediaFor } from "./page";
import { admin, businessOf } from "@/lib/whatsapp/server";
import { factsOf } from "@/lib/finder/page-data";
import { settingsOf } from "@/lib/finder/ask-saved";
import { priceOf } from "@/lib/finder/rate";
import { knowledge } from "@/lib/finder/work";
import { sound, type Found } from "@/lib/finder/talk";
import { Spend } from "@/lib/finder/ask";
import { onWhite, openPicture, sheetOf } from "@/lib/finder/photos";
import { crowdsFor } from "./aim";
import { checkCampaign, dropUnused, makeAd, makeCampaign, makeSet, madeOf, metaAccountOf, numbersNow, sendVideo, senderOf, setNow, turn, turnAds, videoNow, type Sender } from "./campaign";
import { destinationOf } from "./chats";
import { arrived, doorFor, forget, joined, keep, linksTo, linkTo, shotId, supplierShots, webShots } from "./films";
import { homeFor, keptAt, sendHome, shopOf } from "./home";
import { adLink, factsOfOurs, oursOf, shelfAt, shelfOf, type Ours } from "./ours";
import { badIn, fitting, linesOf, redress, restore, rewordIt, type PageLine, type Reword } from "./redo";
import { adFaults, factsFrom, markOf, pageFaults, type Fault } from "./rules";
import { checkPlaced, codesOf, dressIt, freeCode, linkFinder, placeIt, readPlaced, storeKey, systemProduct, type Placed } from "./store";
import { planned, type Choices } from "./plan";
import { LOOKS, THEMES, adShots, before, filmsOf, isChat, picked, stageOf, type AdPlan, type AdText, type Audience, type Job, type Launch, type LaunchLine, type LaunchView, type Look, type PageText, type Shot, type Theme } from "./types";
import { lined, knownOf, oddIn, onlyThat, onlyThere, placesIn, plainPage, put, readOver, rewriteLines, toLookAt, wordsOf, writeAds, writePage, type Hand } from "./words";

/**
 * «إطلاق منتج», step by step. A job is a line of short steps: the page asks for the next one until it is done, and a job left half
 * way goes on where it stopped. What was made outside (a product in the store, a campaign) is written down the moment it exists,
 * so that no step makes it twice. Every change is made on what is saved now, never on what was read a while ago.
 */

interface Row { id: string; business_id: string; chat_id: string | null; by_email: string; name: string; data: Launch; rev: number; closed: boolean; updated_at: string }
const COLS = "id, business_id, chat_id, by_email, name, data, rev, closed, updated_at", table = () => admin.from("launches");
type Bad = { error: string };
const GONE = "الإطلاق ده مش موجود.", MISSING = "شغّل supabase/migrations/20270113_launches.sql الأول.";
const read = async (b: string, id: string) => (await table().select(COLS).eq("business_id", b).eq("id", id).maybeSingle()).data as Row | null;

/** The change on the newest copy; another one in between is read again, not written over. */
async function change(b: string, id: string, fn: (l: Launch) => void | string): Promise<Row | Bad> {
    for (let i = 0; i < 6; i++) {
        const r = await read(b, id);
        if (!r) return { error: GONE };
        const l = structuredClone(r.data), no = fn(l);
        if (typeof no === "string") return { error: no };
        const { data } = await table().update(sound({ data: l, name: l.name.slice(0, 120), rev: r.rev + 1, updated_at: new Date().toISOString() })).eq("id", id).eq("rev", r.rev).select(COLS).maybeSingle();
        if (data) return data as Row;
        await new Promise(ok => setTimeout(ok, 60 + Math.random() * 150));
    }
    return { error: "فيه تعديل تاني بيتحفظ في نفس اللحظة. جرّب تاني." };
}
/** As the page shows it: what is ours is given a link that dies within hours. */
async function view(r: Row, sums = true): Promise<LaunchView> {
    const l = r.data, links = await linksTo(l.shots.flatMap(s => s.path && !s.hosted ? [s.path] : [])), facts = sums ? await factsOf(r.business_id).catch(() => null) : null;
    return { ...l, ...(l.redo ? { redo: { ...l.redo, kept: l.redo.kept && "1" } } : {}), shots: l.shots.map(s => s.hosted ? { ...s, src: s.hosted } : s.path && links[s.path] ? { ...s, src: links[s.path] } : s), id: r.id, rev: r.rev, chatId: r.chat_id, at: r.updated_at, closed: r.closed, sums: facts, working: !!l.job, odd: [...(l.page ? oddIn(wordsOf(l.page), l) : []), ...(l.ad?.texts.length ? oddIn(wordsOf(l.ad.texts), l) : [])].slice(0, 30), stale: { store: (!l.ours || !!l.redo?.up) && !!l.made?.store && l.made.store.of !== signOf(l), camp: !!l.camp && !l.camp.onAt && l.camp.of !== madeOf(l) } };
}
const shown = async (r: Row | Bad, sums = true) => "error" in r ? r : view(r, sums);
/** What the store's page was made of. */
export const signOf = (l: Launch) => JSON.stringify([l.price, l.cost, l.look, l.voice, l.page, picked(l, "photo").map(s => s.id), filmsOf(l)[0]?.id, ...(l.theme && l.theme !== "calm" ? [l.theme] : [])]);

export async function launchesOf(b: string): Promise<LaunchLine[]> {
    const { data } = await table().select(COLS).eq("business_id", b).eq("closed", false).order("updated_at", { ascending: false }).limit(40);
    return ((data || []) as Row[]).map(r => ({ id: r.id, name: r.data.name, code: r.data.code, stage: stageOf(r.data), at: r.updated_at, picture: r.data.shots.find(s => s.on && s.kind === "photo")?.hosted || r.data.picture }));
}
export const launchOf = async (b: string, id: string) => { const r = await read(b, id); return r ? view(r) : { error: GONE }; };
/** The one a chat speaks of: the last one touched in it, else the last one touched at all today. */
export async function launchIn(b: string, chat: string | null): Promise<Row | null> {
    if (!chat) return null;
    return (await table().select(COLS).eq("business_id", b).eq("chat_id", chat).eq("closed", false).order("updated_at", { ascending: false }).limit(1).maybeSingle()).data as Row | null;
}

// ---------------------------------------------------------------------------
// The start

const LOOK: Record<string, Look> = { beauty_org: "blush", clean: "sage", bath: "sage", kids: "blush" };

/** One of ours: by its code or its number; `into`: its new ads go in this campaign, `old`: in place of this ad. */
export interface OursAt { code?: string; system?: string; into?: string; old?: string; goal?: "site" | "chat"; /** Its page in the store is what is wanted, not its ads. */ page?: boolean; /** Its number in the store, for one that is not in our system. */ store?: string }
/** The campaign that new ads go into: ours, there, and with a set that can take them. */
async function intoOf(b: string, campaign: string, old?: string): Promise<NonNullable<Launch["into"]> | Bad> {
    const cols = "id, name, level, parent_id, objective, effective_status", at = () => admin.from("meta_ad_objects").select(cols).eq("business_id", b), [{ data: c }, { data: sets }, { data: ad }] = await Promise.all([at().eq("level", "campaign").eq("id", campaign).maybeSingle(), at().eq("level", "adset").eq("parent_id", campaign).not("effective_status", "in", '("DELETED","ARCHIVED")').limit(20), old ? at().eq("level", "ad").eq("id", old).maybeSingle() : { data: null }]);
    if (!c) return { error: "الكامبين ده مش موجود." };
    const own = ad && sets?.find(s => s.id === ad.parent_id), set = own || sets?.find(s => s.effective_status === "ACTIVE") || sets?.[0];
    if (!set) return { error: "الكامبين ده مافيهوش مجموعة إعلانات شغالة." };
    if (c.objective && !["OUTCOME_SALES", "OUTCOME_ENGAGEMENT", "CONVERSIONS", "MESSAGES"].includes(c.objective)) return { error: "النوع ده من الكامبينات مابيتضافش عليه من هنا." };
    return { campaign, set: set.id, name: c.name || campaign, chat: /ENGAGEMENT|MESSAGES/.test(c.objective || ""), ...(own ? { old: ad!.id, oldName: ad!.name || "الإعلان القديم" } : {}) };
}
/** New ads for what we sell already: its page and its place in the store stay as they are. */
export async function startOurs(b: string, email: string, q: OursAt, chatId: string | null = null): Promise<LaunchView | Bad> {
    if (q.page) return startPage(b, email, q, chatId);
    const [p, into, set] = await Promise.all([oursOf(b, q), q.into ? intoOf(b, q.into, q.old) : null, settingsOf(b)]);
    if ("error" in p) return p;
    if (into && "error" in into) return into;
    // One that was begun and never turned on is gone on with.
    const { data: had } = await table().select(COLS).eq("business_id", b).eq("closed", false).eq("data->made->>system", p.system).order("updated_at", { ascending: false }).limit(10), same = ((had || []) as Row[]).find(r => r.data.ours && !r.data.redo && !r.data.camp?.onAt && r.data.into?.set === into?.set && r.data.into?.old === into?.old);
    if (same) return view(chatId && same.chat_id !== chatId ? ((await table().update({ chat_id: chatId, updated_at: new Date().toISOString() }).eq("id", same.id).select(COLS).single()).data as Row) : same);
    const meta = await metaAccountOf(b), at = p.code ? await shelfOf(b, p.code, meta ? () => adLink(b, meta, p.code, into?.campaign) : undefined) : null, placed = at && !("error" in at) ? at : null, s = set.launch, name = (placed && placed.name.replace(new RegExp(`[\\s|–-]*${p.code}[\\s|–-]*`, "i"), " ").replace(/\s+/g, " ").trim()) || p.name, goal = into ? into.chat ? "chat" : "site" : q.goal || (placed && !placed.hidden ? s.aim.goal || "site" : "chat");
    const told = factsOfOurs(placed?.text || ""), from = placed && !placed.url && !s.site && meta ? await senderOf(meta, {}) : null, site = s.site || (from && "site" in from ? from.site : "");
    const l: Launch = {
        productId: null, ours: true, ...(into ? { into } : {}), link: p.link, vendor: p.vendor, picture: p.picture || placed?.pictures[0] || null, name: name.slice(0, 90), en: p.en, code: p.code, cost: p.cost, price: placed?.price || p.price, niche: p.niche, /** The store's own words; ours in the system are notes to ourselves, and used only when the store says nothing. */ facts: told.length >= 25 ? told : factsOfOurs(p.text), look: s.look || "cream", voice: s.voice,
        shots: (placed?.pictures || []).map((src, i) => ({ id: `${shotId()}${i}`, kind: "photo" as const, src, thumb: null, from: "صفحة المنتج", on: false, hosted: src })), looked: false, page: null, ad: null,
        made: { system: p.system, ...(placed ? { store: { id: placed.id, slug: placed.slug, url: placed.url || (site ? `${site}/products/${placed.slug}` : ""), hidden: placed.hidden, of: "" } } : {}) }, camp: null, job: job("look", "بيدوّر على فيديوهات للمنتج"), fault: at && "error" in at ? `الستور مردش، فمفيش غير إعلان الرسايل دلوقتي. ${at.error}` : null,
    };
    l.ad = { ...planOf(l, s), goal };
    const { data, error } = await table().insert(sound({ business_id: b, chat_id: chatId, by_email: email, name: l.name, data: l })).select(COLS).single();
    return error ? { error: /launches|schema cache/i.test(error.message) ? MISSING : error.message } : view(data as Row);
}

/** «عايز أعدل لاندينج MA12»: the page it has in the store. One that was launched from here goes on in its own launch. */
async function startPage(b: string, email: string, q: OursAt, chatId: string | null): Promise<LaunchView | Bad> {
    const key = await storeKey(b), known = q.code || q.system ? await oursOf(b, q) : null;
    if (!key) return { error: "ايزي أوردرز مش مربوط بالسيستم، فمش هعرف أفتح الصفحة. اربطه من صفحة الربط." };
    if (known && "error" in known && !q.store) return known;
    const p: Ours | null = known && !("error" in known) ? known : null, code = p?.code || q.code?.toUpperCase() || "";
    const { data: had } = code ? await table().select(COLS).eq("business_id", b).eq("data->>code", code).order("updated_at", { ascending: false }).limit(12) : { data: [] }, mine = ((had || []) as Row[]).filter(r => r.data.made?.store && (r.data.ours ? !!r.data.redo : !!r.data.page)), same = mine.find(r => !r.data.ours) || mine.find(r => !r.closed);
    if (same) return view((await table().update({ closed: false, ...(chatId ? { chat_id: chatId } : {}), updated_at: new Date().toISOString() }).eq("id", same.id).select(COLS).single()).data as Row);
    const meta = await metaAccountOf(b), [set, at] = await Promise.all([settingsOf(b), q.store ? shelfAt(key, q.store, code) : shelfOf(b, code, meta ? () => adLink(b, meta, code) : undefined)]);
    if (at && "error" in at) return at;
    if (!at) return { error: `${p?.name || code} مالوش صفحة في الستور بالكود ده.` };
    const s = set.launch, from = at.url || s.site || !meta ? null : await senderOf(meta, {}), site = s.site || (from && "site" in from ? from.site : ""), whole = (code ? at.name.replace(new RegExp(`[\\s|–-]*${code}[\\s|–-]*`, "i"), " ") : at.name).replace(/\s+/g, " ").trim() || p?.name || at.name;
    // «Multi-Angle Table ترابيزة خشب»: people say the Arabic of it.
    const arabic = whole.replace(/[A-Za-z][A-Za-z0-9&'’.-]*/g, " ").replace(/\s*[|()-]\s*(?=[|()-]|$)|^\s*[|()-]+/g, " ").replace(/\s+/g, " ").trim(), name = arabic.split(" ").filter(w => /[ء-ي]{2}/.test(w)).length >= 2 ? arabic : whole;
    const latin = whole.replace(/[^A-Za-z0-9 ()&'-]/g, " ").replace(/\s+/g, " ").trim(), told = factsOfOurs(at.lines.filter(x => !x.bad).map(x => x.text).join("\n"));
    const l: Launch = {
        productId: null, ours: true, redo: { kind: at.kind, bad: [...new Set(at.lines.flatMap(x => x.bad || []))] }, link: p?.link || null, vendor: p?.vendor || "", picture: at.pictures[0] || p?.picture || null, name: name.slice(0, 90), en: p?.en || (latin.length > 5 ? latin.slice(0, 70) : ""), code, cost: p?.cost ?? null, price: at.price || p?.price || null, niche: p?.niche || "other",
        facts: told.length >= 25 ? told : factsOfOurs(p?.text || ""), look: s.look || LOOK[p?.niche || ""] || "cream", voice: s.voice, ...(s.theme ? { theme: s.theme } : {}),
        shots: at.pictures.map((src, i) => ({ id: `${shotId()}${i}`, kind: "photo" as const, src, thumb: null, from: "صفحة المنتج", on: i < 5, hosted: src })), looked: true, page: null, ad: null,
        made: { ...(p ? { system: p.system } : {}), store: { id: at.id, slug: at.slug, url: at.url || (site ? `${site}/products/${at.slug}` : ""), hidden: at.hidden, of: "" } }, camp: null, job: null, fault: null,
    };
    l.ad = { ...planOf(l, s), goal: at.hidden ? "chat" : "site" };
    const { data, error } = await table().insert(sound({ business_id: b, chat_id: chatId, by_email: email, name: l.name, data: l })).select(COLS).single();
    return error ? { error: /launches|schema cache/i.test(error.message) ? MISSING : error.message } : view(data as Row);
}
type OnPage = { launch: LaunchView; lines: PageLine[] };
const pageOf = async (b: string, id: string) => { const r = await read(b, id), key = await storeKey(b), at = r?.data.made?.store?.id; return !r ? { error: GONE } : !r.data.redo || !at ? { error: "الصفحة دي بتتعدل من جزء «صفحة البيع»." } : !key ? { error: "ايزي أوردرز مش مربوط بالسيستم." } : { r, key, at }; };
/** Every line of the page as the store has it now. */
export async function pageLines(b: string, id: string): Promise<OnPage | Bad> {
    const p = await pageOf(b, id);
    if ("error" in p) return p as Bad;
    const now = await readPlaced(p.key, p.at);
    return now.ok ? { launch: await view(p.r, false), lines: linesOf(now.data) } : { error: now.error };
}
/** The owner's own words on it, at once. */
export async function rewordPage(b: string, id: string, edits: Reword[]): Promise<OnPage | Bad> {
    const p = await pageOf(b, id), list = edits.filter(e => e && typeof e.at === "string" && typeof e.was === "string" && typeof e.text === "string" && e.text.trim() !== e.was.trim()).slice(0, 120).map(e => ({ at: e.at, was: e.was, text: e.text.slice(0, 2000) }));
    if ("error" in p) return p as Bad;
    if (!list.length) return { error: "ماغيّرتش حاجة لسه." };
    if (p.r.data.job) return { error: "استنى يخلص اللي بيعمله دلوقتي، أو وقّفه." };
    const done1 = await rewordIt(p.key, p.at, list);
    if ("error" in done1) return done1;
    const r = await change(b, id, l => { if (l.redo) l.redo = { ...l.redo, kept: l.redo.kept || done1.before, said: true, draft: undefined, bad: [...new Set(done1.lines.flatMap(x => x.bad || []))] }; l.fault = null; });
    return "error" in r ? r : { launch: await view(r, false), lines: done1.lines };
}
/** The page as it was before anything was changed from here. */
export async function oldPage(b: string, id: string): Promise<LaunchView | Bad> {
    const p = await pageOf(b, id);
    if ("error" in p) return p as Bad;
    if (!p.r.data.redo!.kept) return { error: "الصفحة لسه زي ما هي، ماتغيرش فيها حاجة من هنا." };
    if (p.r.data.job) return { error: "استنى يخلص اللي بيعمله دلوقتي، أو وقّفه." };
    const back = await restore(p.key, p.at, p.r.data.redo!.kept);
    if ("error" in back) return back;
    return shown(await change(b, id, l => { if (l.redo) l.redo = { ...l.redo, up: false, said: false, kept: undefined, draft: undefined }; if (l.made?.store) l.made.store = { ...l.made.store, of: "", checks: undefined }; l.fault = null; }));
}

export interface Begin { productId?: string; item?: Found | null; name?: string; en?: string; cost?: number | null; price?: number | null; chatId?: string | null }
export async function startLaunch(b: string, email: string, x: Begin): Promise<LaunchView | Bad> {
    // We sell it: it is not put in the store twice, only new ads are made for it.
    if (x.item?.kind === "ours") return startOurs(b, email, { system: x.item.link?.match(/\/products\/([0-9a-f-]{36})/)?.[1], code: x.item.facts[0] }, x.chatId || null);
    const productId = x.productId || x.item?.productId || null, set = (await settingsOf(b)).launch;
    if (productId) {
        const { data } = await table().select(COLS).eq("business_id", b).eq("closed", false).eq("data->>productId", productId).limit(1).maybeSingle();
        if (data) return view(x.chatId && (data as Row).chat_id !== x.chatId ? ((await table().update({ chat_id: x.chatId, updated_at: new Date().toISOString() }).eq("id", data.id).select(COLS).single()).data as Row) : data as Row);
    }
    const { data: p } = productId ? await admin.from("finder_products").select("id, name, name_en, niche, photos, offers, cost, price, detail, kit, made_product_id").eq("business_id", b).eq("id", productId).maybeSingle() : { data: null }, f = x.item;
    const offer = (p?.offers as { vendor: string; url: string; cost: number | null }[] | undefined)?.[0], name = sound(String(x.name || p?.name || f?.name || "").trim().slice(0, 90)), en = sound(String(x.en || p?.name_en || f?.en || "").replace(/[^A-Za-z0-9 ()&'-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 70)).replace(/\b[a-z]/, c => c.toUpperCase());
    if (!name) return { error: "قول اسم المنتج اللي هنطلقه." };
    const cost = x.cost ?? (p?.cost ? Number(p.cost) : f?.cost ?? null), [know, codes] = await Promise.all([knowledge(b).catch(() => null), codesOf(b)]), price = x.price ?? (p?.price ? Number(p.price) : cost && know ? priceOf(cost, know.own, know.facts).price : null);
    const text = String((p?.detail as { text?: string } | null)?.text || f?.hold?.text || ""), kit = (p?.kit as { code?: string } | null)?.code || (p?.detail as { code?: string } | null)?.code, niche = String(p?.niche || f?.hold?.seen.niche || "other");
    const l: Launch = {
        productId, link: offer?.url || (f?.kind === "post" ? f.link : null), vendor: offer?.vendor || (f?.kind === "post" || f?.kind === "rated" ? f.from : ""), picture: (p?.photos as string[] | undefined)?.[0] || f?.picture || null,
        name, en, code: kit && !codes.has(kit.toLowerCase()) ? kit : en ? freeCode(en, codes) : "", cost, price, niche, facts: factsFrom(text), look: set.look || LOOK[niche] || "cream", voice: set.voice, ...(set.theme ? { theme: set.theme } : {}), shots: [], looked: false, page: null, ad: null, /** It was added to the system by hand already: that one is used. */ made: p?.made_product_id ? { system: String(p.made_product_id) } : null, camp: null, job: job("look", "بيجيب فيديوهات وصور المورد"), fault: null,
    };
    // A code the finder already gave this very product is its own; one it was added to the system with comes before it: the orders are read by it.
    if (kit) l.code = kit;
    if (l.made?.system) { const { data: v } = await admin.from("variants").select("sku").eq("business_id", b).eq("product_id", l.made.system).not("archived", "is", true).limit(1).maybeSingle(); if (v?.sku) l.code = String(v.sku).trim().toUpperCase(); else l.made = null; }
    const { data, error } = await table().insert(sound({ business_id: b, chat_id: x.chatId || null, by_email: email, name, data: l })).select(COLS).single();
    return error ? { error: /launches|schema cache/i.test(error.message) ? MISSING : error.message } : view(data as Row);
}
const job = (kind: Job["kind"], say: string, more: Partial<Job> = {}): Job => ({ kind, step: 0, say, at: new Date().toISOString(), tries: 0, ...more });

// ---------------------------------------------------------------------------
// What the owner changes

export interface Patch {
    name?: string; en?: string; code?: string; vendor?: string; cost?: number | null; price?: number | null; facts?: string; look?: Look; theme?: Theme; voice?: "she" | "he";
    /** Which are chosen, in their order. */ on?: string[]; drop?: string; /** A piece of the page or an ad, by its name. */ piece?: { of: "page" | "ad"; at: string; text: string };
    plan?: Partial<Omit<AdPlan, "texts" | "wrote">>;
}
const amount = (v: unknown, most = 100_000) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 && n <= most ? n : null; };
const planOf = (l: Launch, set: { daily: number; start: "now" | "morning"; audience: Audience; ages: [number, number]; aim: Choices }): AdPlan => l.ad || { ...set.aim, daily: set.daily, start: set.start, audience: set.audience, ages: set.ages, texts: [] };
export async function patch(b: string, id: string, p: Patch): Promise<LaunchView | Bad> {
    const code = p.code?.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7), taken = code ? await codesOf(b) : null, set = p.plan ? (await settingsOf(b)).launch : null;
    const was = p.theme === "window" ? await read(b, id) : null, ground = was ? await groundsOf(was.data) : {};
    return shown(await change(b, id, l => {
        const s = (v: string | undefined, most: number) => v === undefined ? undefined : v.replace(/\r/g, "").trim().slice(0, most);
        if (p.name !== undefined) l.name = s(p.name, 90) || l.name;
        if (l.ours && (code !== undefined || p.price !== undefined && l.price || p.cost !== undefined && l.cost)) return "المنتج ده بيتباع فعلاً: سعره وتكلفته وكوده بيتغيروا من صفحة المنتجات والستور.";
        if (!l.ours && (p.en !== undefined || code !== undefined)) { if (l.made?.store) return "المنتج نزل الستور خلاص: اسمه الإنجليزي وكوده في اللينك، ومابيتغيروش."; }
        if (p.en !== undefined) l.en = (s(p.en, 70) || "").replace(/[^A-Za-z0-9 ()&'-]/g, " ").replace(/\s+/g, " ").trim();
        if (code !== undefined && code !== l.code) { if (taken!.has(code.toLowerCase())) return `الكود ${code} مستخدم لمنتج تاني.`; if (!/^[A-Z]{1,4}\d{1,4}$/.test(code)) return "الكود حروف إنجليزي وبعدها رقم، زي CS37."; l.code = code; }
        if (p.vendor !== undefined) l.vendor = s(p.vendor, 60) || "";
        if (p.cost !== undefined) l.cost = amount(p.cost); if (p.price !== undefined) l.price = amount(p.price);
        if (p.facts !== undefined) l.facts = s(p.facts, 2500) || "";
        if (p.look && p.look in LOOKS) l.look = p.look;
        if (p.theme && p.theme in THEMES) { l.theme = p.theme; l.shots = grounded(l.shots, ground); }
        if (p.voice === "she" || p.voice === "he") l.voice = p.voice;
        if (p.on) { const at = new Map(p.on.map((x, i) => [x, i])), last = l.shots.length; l.shots = l.shots.map(x => ({ ...x, on: at.has(x.id) })).sort((x, y) => (at.get(x.id) ?? last) - (at.get(y.id) ?? last)); }
        if (p.drop) l.shots = l.shots.filter(x => x.id !== p.drop);
        if (p.piece) { const text = String(p.piece.text).replace(/\r/g, "").trim().slice(0, 700); if (p.piece.of === "page" && l.page) l.page = put(l.page, p.piece.at, text); else if (p.piece.of === "ad" && l.ad) l.ad = { ...l.ad, texts: put(l.ad.texts, p.piece.at, text) }; }
        if (p.plan) l.ad = planned(planOf(l, set!), p.plan);
        l.fault = null;
    }));
}
export const close = async (b: string, id: string, closed: boolean): Promise<LaunchView | Bad> => { const { data } = await table().update({ closed }).eq("business_id", b).eq("id", id).select(COLS).maybeSingle(); return data ? view(data as Row, false) : { error: GONE }; };

/** A file from the owner's device: a door into the bucket, then the shot itself; in place of a TikTok or Instagram video when it is that one's file. */
export async function door(b: string, id: string, type: string, size: number) { return await read(b, id) ? doorFor(id, type, size) : { error: GONE }; }
export async function put1(b: string, id: string, path: string, name: string, instead?: string): Promise<LaunchView | Bad> {
    if (!await arrived(id, path)) return { error: "الملف ماوصلش كامل. ارفعه تاني." };
    const film = /\.(?:mp4|mov|webm)$/.test(path);
    return shown(await change(b, id, l => {
        const was = instead ? l.shots.findIndex(s => s.id === instead && s.kind === "link") : -1, s: Shot = { id: shotId(), kind: film ? "video" : "photo", src: "", thumb: was >= 0 ? l.shots[was].thumb : null, from: "مرفوع", title: name.slice(0, 80), on: true, path, ...(was >= 0 ? { page: l.shots[was].page } : {}) };
        if (l.shots.some(x => x.path === path)) return;
        if (was >= 0) l.shots[was] = s; else l.shots = [...l.shots.filter(x => x.on), s, ...l.shots.filter(x => !x.on)];
        l.fault = null;
    }));
}

/** Another is at it: a fetch takes half a minute, and one that died is begun again. */
const coming = (s: Shot) => !!s.pull && !s.pull.no && Date.now() - Date.parse(s.pull.at) < 75_000;
/** The file of a TikTok or Instagram video that was chosen: brought by itself, beside whatever else is being done. */
export async function bring(b: string, id: string, shot: string): Promise<LaunchView | Bad> {
    const at = new Date().toISOString(), r = await change(b, id, l => {
        const s = l.shots.find(x => x.id === shot);
        if (!s || s.kind !== "link" || !s.on) return "الفيديو ده مش من المختارين.";
        if (coming(s)) return "بيتسحب دلوقتي.";
        s.pull = { at };
    });
    if ("error" in r) { const now = await read(b, id); return now ? view(now, false) : r; }
    const got = await keep(id, r.data.shots.find(s => s.id === shot)!).catch((e): Bad => { console.error("launch film", e); return { error: "الفيديو ماتسحبش. جرّب تاني." }; });
    return shown(await change(b, id, l => { l.shots = l.shots.map(s => s.id !== shot || s.kind !== "link" ? s : arrivedAs(s, got)); }), false);
}
const arrivedAs = (s: Shot, got: { path: string } | Bad): Shot => { const { pull, ...rest } = s; return "error" in got ? { ...rest, pull: { at: pull?.at || new Date().toISOString(), no: got.error } } : { ...rest, kind: "video", path: got.path }; };
/** Its beginning, middle and end on one sheet, made in the owner's browser: another shop's name often comes only at the end. */
export async function frames(b: string, id: string, shot: string, image: string): Promise<LaunchView | Bad> {
    const sheet = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image) && image.length < 1_400_000 ? image : null, r = await read(b, id), s = r?.data.shots.find(x => x.id === shot);
    if (!r || !s || s.kind !== "video" || !sheet) return { error: "بيانات ناقصة." };
    if (s.whole) return view(r, false);
    const seen = await readSheets(r.data, [{ s, b: sheet }], "moments of one video, side by side").catch((): Seen => ({}));
    return shown(seen[s.id] ? await change(b, id, l => { l.shots = l.shots.map(x => x.id === shot ? { ...x, ...seen[s.id], whole: true } : x); }) : r, false);
}

// ---------------------------------------------------------------------------
// The jobs

export type Do = "look" | "page" | "ads" | "store" | "camp";
const SAY: Record<Do, string> = { look: "بيدوّر على فيديوهات وصور", page: "بيقرا مواصفات المنتج", ads: "بيكتب نصوص الإعلان", store: "بيضيف المنتج للسيستم", camp: "بيجهّز الفيديوهات لميتا" };
export async function begin(b: string, id: string, what: Do, wish?: string): Promise<LaunchView | Bad> {
    const set = (await settingsOf(b)).launch, r = await change(b, id, l => {
        if (l.job) return "استنى يخلص اللي بيعمله دلوقتي، أو وقّفه.";
        if (l.ours && !l.redo && (what === "page" || what === "store")) return "المنتج ده في الستور بصفحته فعلاً. من هنا بيتعمله إعلانات بس.";
        /** The page it has, changed where it stands; no page of ours is being written. */
        const lines = !!l.redo && what === "page" && !!wish?.trim() && !l.page;
        const lack = lines ? [] : what === "look" || what === "ads" ? what === "ads" && !l.page && l.facts.trim().length < 25 ? ["اكتب مواصفات المنتج"] : [] : before(l, what).filter(x => what !== "camp" || !/نصوص الإعلان/.test(x));
        if (lack.length) return lack.join("\n");
        if (what === "camp" && l.camp?.onAt) return "الكامبين اشتغل خلاص. عدّل عليه من صفحة الإعلانات.";
        if (what === "ads" || what === "camp") l.ad = planOf(l, set);
        const texts = l.ad?.texts.length === adShots(l).length && (l.ad.wrote || "site") === (isChat(l) ? "chat" : "site");
        l.job = lines ? job(what, "بيعدّل كلام الصفحة", { wish: sound(wish!.trim().slice(0, 600)) }) : what === "store" && l.redo ? job(what, "بيجهّز الصور والفيديو", { step: 1 }) : what === "camp" && !texts ? job("ads", SAY.ads, { then: "camp" }) : job(what, SAY[what], wish?.trim() ? { wish: sound(wish.trim().slice(0, 600)) } : {});
        l.fault = null;
    });
    return shown(r);
}
export const halt = async (b: string, id: string) => shown(await change(b, id, l => { l.job = null; }));

/** One step. Two tabs asking at once: one works, the other is told how it stands. */
export async function go(b: string, id: string): Promise<LaunchView | Bad> {
    const { data } = await table().update({ busy_until: new Date(Date.now() + 65_000).toISOString() }).eq("business_id", b).eq("id", id).or(`busy_until.is.null,busy_until.lt.${new Date().toISOString()}`).select(COLS).maybeSingle();
    if (!data) { const r = await read(b, id); return r ? view(r, false) : { error: GONE }; }
    const r = data as Row, j = r.data.job;
    try {
        if (!j) return await view(r, false);
        const next = await STEPS[j.kind](r, j).catch((e): Step => { console.error("launch step", j.kind, j.step, e); return fail("حصلت مشكلة في الخطوة دي. جرّب تاني."); });
        // Stopped by the owner meanwhile, or another job begun: what was made is kept, the line is not picked up again.
        return await shown(await change(b, id, l => { const same = l.job?.kind === j.kind && l.job.at === j.at; next(l, same); }), false);
    } finally { await table().update({ busy_until: null }).eq("id", id); }
}
/** What a step gives back: the change on the newest copy. `same`: its job is still the one. */
type Step = (l: Launch, same: boolean) => void;
const fail = (say: string): Step => (l, same) => { if (same) { l.job = null; l.fault = say; } };
const on = (say: string, step: number, fn?: (l: Launch) => void, more: Partial<Job> = {}): Step => (l, same) => { fn?.(l); if (same && l.job) l.job = { ...l.job, step, say, ...more }; };
const done = (fn?: (l: Launch) => void): Step => (l, same) => { fn?.(l); if (same) { l.job = null; l.fault = null; } };
/** Done, with something the owner should look at. */
const finish = (fn: (l: Launch) => void, look: string): Step => (l, same) => { fn(l); if (same) { l.job = null; l.fault = look || null; } };
/** Straight to the next job of the line. */
const then = (what: Do, fn?: (l: Launch) => void): Step => (l, same) => { fn?.(l); if (same) { l.job = job(what, SAY[what]); l.fault = null; } };

const PATIENCE = 7, TRIES = 4;
async function handOf(r: Row, j: Job): Promise<Hand> {
    const [biz, set] = await Promise.all([businessOf(r.business_id), settingsOf(r.business_id)]);
    return { business: r.business_id, shop: biz?.name || "المتجر", tone: [set.launch.tone, set.about && `About the shop: ${set.about}`].filter(Boolean).join("\n").slice(0, 1800), within: 46_000, any: (j.waits || 0) >= PATIENCE };
}
const SEE = { type: "object", additionalProperties: false, required: ["pictures", "thing"], properties: { pictures: { type: "array", items: { type: "object", additionalProperties: false, required: ["n", "words", "shows"], properties: { n: { type: "integer" }, words: { type: "string" }, shows: { type: "string" } } } }, thing: { type: "string" } } };
type Seen = Record<string, { says: string; mark?: Shot["mark"] }>;
/** What shops and people abroad call it: for the search, and for the page's address, which never changes afterwards. */
const nameIn = (v: unknown) => { const t = String(v || "").replace(/[^A-Za-z0-9 '-]/g, " ").replace(/\s+/g, " ").trim(); return t.split(" ").length >= 2 && t.split(" ").length <= 6 && t.length <= 48 ? t : null; };
/** Of the free models that see, the one that copied every word right (28 Dec 2026: TEMU, AMAZON, a TikTok name, English captions). */
const READER = "particle-ai/particle-1:free";
/** What is in the pictures and the videos' first frames, when a free model that sees is there: for the lines under them, and for another shop's name nobody noticed. */
async function lookAt(l: Launch, shots: Shot[], named?: (en: string) => void): Promise<Seen> {
    const list = shots.filter(s => !s.says && (s.kind === "photo" || s.thumb)), four = async (part: Shot[]): Promise<Seen> => {
        const sheets = await Promise.all(part.map(async s => { const u = s.kind === "photo" ? s.hosted || (s.path ? await linkTo(s.path, 1) : s.src) : s.thumb, b = u ? await openPicture(u) : null; return b ? sheetOf([b], 420) : null; })), ok = part.flatMap((s, i) => sheets[i] ? [{ s, b: sheets[i]! }] : []);
        return readSheets(l, ok, "of one product, or first frames of videos of it", named);
    };
    const parts = await Promise.all([list.slice(0, 4), list.slice(4, 8)].filter(p => p.length).map(p => four(p).catch((): Seen => ({}))));
    return Object.assign({}, ...parts);
}
async function readSheets(l: Launch, ok: { s: Shot; b: string }[], what: string, named?: (en: string) => void): Promise<Seen> {
        if (!ok.length) return {};
        const spend = new Spend(0.05);
        const j = await Promise.race([spend.ask<{ thing?: string; pictures: { n: number; words: string; shows: string }[] }>(READER, `These ${ok.length} pictures are ${what}. For each, in order: words = first read the picture: copy, letter by letter, every word, name, logo, @handle and number written over it or printed on it, large or small, in any language; "" only when there is not one letter in it. shows = what is in it, in at most 14 plain English words (which part, used how, with what in it).\nthing = what the product really is, seen in the pictures, in the 2 to 5 English words shops and TikTok use for it, like "sofa armrest tray" or "expandable drawer organizer"; no brand, no colour, no praise. It is called «${l.name}» in Egypt; somebody translated that as «${l.en}», which may be wrong.`, "The pictures, in order.", ok.map(x => x.b), SEE, { maxTokens: 900, temperature: 0, eyes: true }), new Promise<null>(no => setTimeout(() => no(null), 32_000))]);
        const all = (j?.pictures || []).filter(p => ok[p.n - 1] && p.shows);
        // The same words for every picture: it saw none of them.
        if (all.length > 1 && new Set(all.map(p => p.shows.trim().toLowerCase())).size === 1) return {};
        const thing = nameIn(j?.thing);
        if (thing && named) named(thing);
        return Object.fromEntries(all.map(p => { const mark = markOf(String(p.words || "")); return [ok[p.n - 1].s.id, { says: String(p.shows).slice(0, 160), ...(mark ? { mark } : {}) }]; }));
}
/** Which of the chosen pictures are a thing on white; each is opened for it once. */
async function groundsOf(l: Launch): Promise<Record<string, boolean>> {
    const list = picked(l, "photo").filter(s => s.plain === undefined).slice(0, 8);
    return Object.fromEntries((await Promise.all(list.map(async s => { const u = s.hosted || (s.path ? await linkTo(s.path, 1) : s.src), b = u ? await openPicture(u).catch(() => null) : null, on = b ? await onWhite(b) : null; return on === null ? [] : [[s.id, on] as const]; }))).flat());
}
const grounded = (shots: Shot[], g: Record<string, boolean>) => shots.map(s => s.id in g ? { ...s, plain: g[s.id] } : s);
const withSeen = (shots: Shot[], seen: Seen) => shots.map(s => seen[s.id] ? { ...s, ...seen[s.id] } : s);
const waitMore = (j: Job, error: string): Step => /بترجع لوحدها بكرة/.test(error) ? fail(error) : (j.waits || 0) >= PATIENCE * 2 ? fail("الموديلات المجانية زحمة من فترة. استنى شوية ودوس تاني، واللي اتكتب محفوظ.") : (l, same) => { if (same && l.job) l.job = { ...l.job, waits: (l.job.waits || 0) + 1 }; };

/** The supplier's first videos and pictures. */
const ownOf = (l: Launch) => { const own = l.shots.filter(s => s.kind !== "link" && !s.path && (s.from === l.vendor || s.page === l.link || !l.vendor)), of = (k: Shot["kind"]) => own.filter(s => s.kind === k).slice(0, 4); return [...of("video"), ...of("photo")]; };
const readOwn = async (l: Launch) => { const names: string[] = [], seen = await lookAt(l, ownOf(l), en => names.push(en)); return { seen, en: names[0] }; };
/** The first time the supplier's own are chosen already, and only those that were read and are clean: one that nobody could read waits for the owner's own eyes. `was`: as it stood before the reading. */
function choose(x: Launch, seen: Seen, en: string | undefined, was: Launch) {
    x.shots = withSeen(x.shots, seen);
    // Its address in the store is made of it: once it is there the name stays, and so does one the owner wrote.
    if (en && !x.made?.store && x.en === was.en && !was.looked) x.en = en.replace(/^./, c => c.toUpperCase());
    if (was.looked) return;
    // Videos and pictures apart: they are read in two questions, and one may be answered before the other.
    for (const [kind, n] of [["video", 2], ["photo", 4]] as const) {
        if (x.shots.some(s => s.on && s.kind === kind)) continue;
        const first = new Set(ownOf(x).filter(s => s.kind === kind && s.says && !s.mark).slice(0, n).map(s => s.id));
        x.shots = x.shots.map(s => first.has(s.id) ? { ...s, on: true } : s);
    }
}

/** The lines of the page it has, written again as the owner asked. They wait in the panel: the store changes by their press only. */
async function linesStep(r: Row, j: Job, h: Hand): Promise<Step> {
    const l = r.data, key = await storeKey(r.business_id), at = l.made?.store?.id;
    if (!key || !at) return fail("ايزي أوردرز مش مربوط بالسيستم.");
    const now = await readPlaced(key, at);
    if (!now.ok) return fail(now.error);
    const real = linesOf(now.data), was = new Map((l.redo!.draft || []).map(d => [d.at, d])), lines = real.map(x => { const d = was.get(x.at); return d && d.was === x.text ? { ...x, now: d.text } : { ...x, now: x.text }; }), live = lines.filter(x => x.now);
    if (!live.length) return fail("الصفحة مافيهاش كلام يتعدل. اعمل صفحة جديدة بدالها.");
    const w = await rewriteLines(l, h, live.map(x => x.now), { wish: j.wish!, wrong: (j.wrong || []) as Fault[], tries: j.tries });
    if (!w.value) return waitMore(j, w.error!);
    w.value = fitting(j.wish!, live.map(x => ({ at: x.at, text: x.now, ...(badIn(x.now) ? { bad: badIn(x.now) } : {}) })), w.value);
    const wrong = [...w.faults.filter(f => w.value!.some(e => f.at === `line ${e.n + 1}`)), ...w.value.flatMap(e => badIn(e.text) ? [{ at: `line ${e.n + 1}`, say: `${badIn(e.text)}، والمحل مابيعملش كده` }] : [])];
    if (wrong.length && j.tries + 1 < 3) return on("بيراجع اللي كتبه", 0, undefined, { wrong, tries: j.tries + 1, waits: 0 });
    const good = w.value.filter(e => !wrong.some(f => f.at === `line ${e.n + 1}`)).map(e => ({ at: live[e.n].at, was: real.find(x => x.at === live[e.n].at)!.text, text: e.text }));
    if (!good.length) return fail(w.value.length ? "معرفتش أكتبها من غير ما أقول حاجة مش مكتوبة عن المنتج. قولها بكلام تاني، أو عدّل السطر بنفسك من تحت." : "مالقيتش في الصفحة سطر ينفع يتعدل كده. قولي أنهي سطر، أو عدّله بنفسك من تحت.");
    return done(x => { const all = new Map((x.redo!.draft || []).map(d => [d.at, d])); for (const g of good) all.set(g.at, g); x.redo = { ...x.redo!, draft: [...all.values()].filter(d => d.text !== d.was) }; });
}
const STEPS: Record<Do, (r: Row, j: Job) => Promise<Step>> = {
    async look(r, j) {
        const l = r.data;
        if (j.step === 0) {
            const own = await supplierShots(l.link, l.vendor), kept = l.picture && !own.shots.some(s => s.kind === "photo") ? [{ id: shotId(), kind: "photo" as const, src: l.picture, thumb: null, from: l.vendor || "المورد", on: false }] : [];
            return on("بيبص على اللي فيها", 1, x => { x.shots = joined(x.shots, [...own.shots, ...kept]); });
        }
        if (j.step === 1) {
            const { seen, en } = await readOwn(l);
            return on("بيدوّر على تيك توك وإنستجرام ومواقع المصانع", 2, x => choose(x, seen, en, l));
        }
        if (j.step === 2) {
            const web = await webShots(l, r.business_id), add = (x: Launch) => { x.shots = joined(x.shots, web); };
            // Every model that sees was busy: they are asked again while the owner looks at what was found.
            return !l.looked && ownOf(l).some(s => !s.says) ? on("بيقرا الكلام اللي على الفيديوهات", 3, add) : done(x => { add(x); x.looked = true; });
        }
        const { seen, en } = await readOwn(l);
        if (ownOf(l).some(s => !s.says && !seen[s.id]) && (j.waits || 0) < 5) return (x, same) => { choose(x, seen, en, l); waitMore(j, "")(x, same); };
        return done(x => { choose(x, seen, en, l); x.looked = true; });
    },
    async page(r, j) {
        const l = r.data, h = await handOf(r, j);
        if (l.redo && j.wish && !l.page) return linesStep(r, j, h);
        if (j.step === 0) { const [seen, ground] = await Promise.all([lookAt(l, picked(l, "photo").slice(0, 4)).catch((): Seen => ({})), groundsOf(l)]); return on(j.wish ? "بيعدّل الصفحة" : "بيكتب الصفحة", 1, x => { x.shots = grounded(withSeen(x.shots, seen), ground); }); }
        const draft = j.draft as PageText | undefined, wrong = (j.wrong || []) as Fault[], scene = picked(l, "photo").slice(1, 3);
        if (j.step === 1) {
            const w = await writePage(l, h, { wish: j.wish, draft, wrong, scene, tries: j.tries });
            if (!w.value) return waitMore(j, w.error!);
            if (w.faults.length && j.tries + 1 < TRIES) return on("بيصلّح اللي مش مظبوط فيها", 1, undefined, { draft: w.value, wrong: w.faults, tries: j.tries + 1, waits: 0 });
            return on("بيراجعها كلمة كلمة", 2, undefined, { draft: w.value, wrong: w.faults, waits: 0 });
        }
        // Read by another one; what it doubts is written once more, then said plainly or left out.
        const places = j.wish && l.page ? placesIn(j.wish) : null, there = (f: Fault) => !places || places.some(k => f.at.split(".")[0] === k);
        const o = await readOver(l, h, draft!, v => pageFaults(v, knownOf(l)), j.wish, places);
        if (j.wish && l.page) { o.value = onlyThere(l.page, o.value, places); o.doubts = o.doubts.filter(there); }
        if (!o.read && (j.waits || 0) < (j.again ? 2 : 4)) return waitMore(j, o.error || "");
        const left = [...pageFaults(o.value, knownOf(l)).filter(there), ...o.doubts];
        // The big lines get a third writing; the small ones are said plainly or left out.
        const big = o.doubts.some(d => /^(?:hook|lead|scene)/.test(d.at)), round = j.again || 0;
        if ((left.length || o.missed) && !round || big && round < 2) return on(left.length ? "بيشيل اللي مش مكتوب في المواصفات" : "بيظبطها على اللي طلبته", 1, undefined, { draft: o.value, wrong: [...left, ...(o.missed ? [o.missed] : [])], tries: 0, again: round + 1, waits: 0 });
        const page = left.length ? plainPage(l, o.value, o.doubts) : o.value, still = pageFaults(page, knownOf(l));
        if (j.wish && JSON.stringify(page) === JSON.stringify(l.page)) return fail("معرفتش أعمل التعديل ده من غير ما أغلط، فسبت الصفحة زي ما هي. قوله بكلام تاني، أو عدّل الكلام بنفسك من تحت.");
        return finish(x => { /* Its first page: in a design that suits it, when the owner chose none. */ if (!x.page && !x.theme && !x.made?.store) x.theme = themeFor(x.niche, { film: !!mediaFor(x).film, photos: picked(x, "photo").length, white: !!picked(x, "photo")[0]?.plain }); x.page = page; }, still.length ? `راجع بنفسك: ${still.slice(0, 3).map(f => f.say).join("، ")}` : toLookAt(o.doubts));
    },
    async ads(r, j) {
        const l = r.data, h = await handOf(r, j), count = Math.max(1, adShots(l).length), draft = j.draft as AdText[] | undefined;
        if (j.step === 0) {
            const w = await writeAds(l, h, { count, wish: j.wish, draft, wrong: (j.wrong || []) as Fault[], tries: j.tries });
            if (!w.value) return waitMore(j, w.error!);
            if (w.faults.length && j.tries + 1 < TRIES + 1) return on("بيصلّح النصوص", 0, undefined, { draft: w.value, wrong: w.faults, tries: j.tries + 1, waits: 0 });
            // An ad that is not right is not kept: money goes behind it.
            const good = w.value.filter((_, i) => !w.faults.some(f => f.at.startsWith(`${i}.`)));
            if (!good.length || w.faults.some(f => f.at === "words")) return fail("النصوص طلعت مش مظبوطة المرة دي. دوس «اكتبها تاني».");
            return on("بيراجع النصوص", 1, undefined, { draft: good, waits: 0 });
        }
        const o = await readOver(l, h, draft!, v => adFaults(v, knownOf(l), v.length, isChat(l)), j.wish);
        if (j.wish && l.ad?.texts.length) o.value = onlyThat(l.ad.texts, o.value, j.wish);
        if (!o.read && (j.waits || 0) < (j.again ? 2 : 4)) return waitMore(j, o.error || "");
        const round = j.again || 0;
        if ((o.doubts.length || o.missed) && !round || o.doubts.length > 0 && round < 2) return on("بيصلّح النصوص", 0, undefined, { draft: o.value, wrong: [...o.doubts, ...(o.missed ? [o.missed] : [])], tries: 0, again: round + 1, waits: 0 });
        const clean = o.value.filter((_, i) => !o.doubts.some(f => f.at.startsWith(`${i}.`))), texts = (clean.length ? clean : o.value).map(t => ({ ...t, text: lined(t.text) })), wrote = isChat(l) ? "chat" as const : "site" as const, save = (x: Launch) => { if (x.ad) x.ad = { ...x.ad, texts, wrote }; };
        const look = clean.length ? "" : toLookAt(o.doubts);
        return j.then && !look ? then(j.then, save) : finish(save, look);
    },
    async store(r, j) {
        const l = r.data, b = r.business_id, p = l.page!, key = await storeKey(b), at = l.made?.store;
        if (!key) return fail("ايزي أوردرز مش مربوط بالسيستم. اربطه من صفحة الربط الأول.");
        const files = [...picked(l, "photo").slice(0, 8), ...filmsOf(l).slice(0, 3)];
        if (j.step === 0) { const s = await systemProduct(b, l, p); return "error" in s ? fail(s.error) : on("بيجهّز الصور والفيديو", 1, x => { x.made = { ...x.made, system: s.id }; }); }
        if (j.step === 1) {
            const one = files.find(s => !s.path && !s.hosted || s.kind === "photo" && !s.hosted && !s.path?.endsWith(`${s.id}.jpg`));
            if (!one) return on("بيحفظ الصور في مكان دايم", 2, undefined, { tries: 0 });
            if (coming(one)) { await new Promise(ok => setTimeout(ok, 4000)); return on("بيسحب الفيديو من مكانه", 1); }
            // Pictures by fours; a video alone.
            const lot = one.kind === "photo" ? files.filter(s => s.kind === "photo" && !s.hosted && !s.path?.endsWith(`${s.id}.jpg`)).slice(0, 4) : [one], got = await Promise.all(lot.map(s => keep(r.id, s))), bad = got.find((g): g is Bad => "error" in g);
            // A video that cannot be brought does not stop the page: it is told on it, and the rest goes on.
            if (bad && one.kind === "link") return on("بيجهّز الصور والفيديو", 1, x => { x.shots = x.shots.map(s => s.id === one.id && s.kind === "link" ? arrivedAs(s, bad) : s); });
            return bad ? fail(bad.error) : on("بيجهّز الصور والفيديو", 1, x => { x.shots = x.shots.map(s => { const i = lot.findIndex(o => o.id === s.id); return i < 0 ? s : s.kind === "link" ? arrivedAs(s, got[i] as { path: string }) : { ...s, path: (got[i] as { path: string }).path }; }); });
        }
        // The store copies nothing: each picture and video gets a lasting link first, and the page is made of those.
        if (j.step === 2 || j.step === 3) {
            const fresh = files.filter(s => !s.hosted), say = "بيحفظ الصور في مكان دايم";
            if (!fresh.length) {
                if (at) return on("بيركّب الصفحة", 4);
                const placed = await placeIt(key, l, p, files.map(s => s.hosted!));
                return "error" in placed ? fail(placed.error) : on("بيركّب الصفحة", 4, x => { x.made = { ...x.made, store: { slug: placed.slug, url: "", of: "", hidden: true, id: placed.id, shelf: placed.shelf ?? null } }; });
            }
            const shop = await shopOf(b), home = l.made?.home;
            if ("error" in shop) return fail(shop.error);
            if (!home) { const h = await homeFor(shop, r.id, `${l.name} ${l.code}`); return "error" in h ? fail(h.error) : on(say, 2, x => { x.made = { ...x.made, home: h.id }; }); }
            const have = await keptAt(shop, home);
            // Somebody deleted it: another is made, and all of them are sent again.
            if ("error" in have) return have.gone ? on(say, 2, x => { x.made = { ...x.made, home: undefined }; }) : fail(have.error);
            const next = fresh.find(s => !have.has(s.id) || have.get(s.id)!.failed);
            if (next) {
                const bad = have.get(next.id)?.failed;
                if (bad && (j.step === 3 || j.tries > 1)) return fail(`${next.kind === "video" ? "فيديو" : "صورة"} من اللي اخترتهم مارضيش يتحفظ (${bad.slice(0, 120)}). شيله أو ارفعه من جديد.`);
                // Pictures by fours; a video alone.
                const lot = next.kind === "photo" ? fresh.filter(s => s.kind === "photo" && (!have.has(s.id) || have.get(s.id)!.failed)).slice(0, 4) : [next];
                if (lot.some(s => !s.path)) return on("بيجهّز الصور والفيديو", 1);
                const sent = await sendHome(shop, home, lot);
                return "error" in sent ? fail(sent.error) : on(say, 2, undefined, { tries: bad ? j.tries + 1 : j.tries });
            }
            const ready = new Map(fresh.flatMap(s => { const k = have.get(s.id)!; return k.ready ? [[s.id, k] as const] : []; })), left = fresh.length - ready.size, film = fresh.some(s => s.kind === "video" && !ready.has(s.id));
            if (left && j.tries >= 60) return fail(`${film ? "الفيديو" : "الصور"} لسه بيتجهّز. دوس تاني كمان شوية، وهيكمّل من مكانه.`);
            if (left) await new Promise(ok => setTimeout(ok, film ? 5000 : 2000));
            return on(left && film ? "الفيديو بيتجهّز" : say, 3, x => { x.shots = x.shots.map(s => { const k = ready.get(s.id); return k ? { ...s, hosted: k.url!, ...(k.full ? { full: k.full } : {}) } : s; }); }, { tries: j.tries + 1 });
        }
        if (l.redo) {
            const put = await redress(key, l, p, at!.id);
            if ("error" in put) return fail(put.error);
            const old = l.shots.flatMap(s => s.hosted && s.path ? [s.path] : []), sign = signOf(l);
            await forget(old);
            return done(x => { x.redo = { ...x.redo!, up: true, kept: x.redo!.kept || put.before, bad: [] }; x.made = { ...x.made, store: { ...x.made!.store!, of: sign, checks: put.checks } }; x.shots = x.shots.map(s => s.path && old.includes(s.path) ? { ...s, path: undefined } : s); });
        }
        const m = files.map(s => s.hosted!), placed: Placed = { id: at!.id, slug: at!.slug, url: at!.url, shelf: at!.shelf ?? null, pictures: m }, hide = j.step === 4 && at!.hidden;
        const put1 = await dressIt(key, l, p, placed, hide);
        if ("error" in put1) return fail(put1.error);
        const checks = await checkPlaced(key, l, p, placed, !hide), wrong = checks.filter(c => !c.ok);
        if (wrong.length) return fail(`المنتج نزل الستور${hide ? " وفضل مخفي" : ""}، بس فيه حاجة مش مظبوطة: ${wrong.map(c => c.say + (c.note ? ` (${c.note})` : "")).join("، ")}. دوس تاني.`);
        if (hide) return on("كله مظبوط، بيظهره للعملاء", 5);
        const set = (await settingsOf(b)).launch, acc = await metaAccountOf(b), from = set.site ? { site: set.site } : acc ? await senderOf(acc, {}) : null, site = from && "site" in from ? from.site : "";
        if (l.made?.system) await linkFinder(b, l, l.made.system, r.by_email);
        const old = l.shots.flatMap(s => s.hosted && s.path ? [s.path] : []), sign = signOf(l);
        await forget(old);
        return done(x => { x.made = { ...x.made, store: { ...x.made!.store!, url: site ? `${site}/products/${at!.slug}` : "", hidden: false, of: sign, checks } }; x.shots = x.shots.map(s => s.path && old.includes(s.path) ? { ...s, path: undefined } : s); });
    },
    async camp(r, j) {
        const l = r.data, b = r.business_id, acc = await metaAccountOf(b), plan = l.ad!;
        if (!acc) return fail("الحساب الإعلاني مش مربوط. اربطه من صفحة الإعلانات.");
        const from = await fromOf(r, acc);
        if ("error" in from) return fail(from.error);
        if (!isChat(l) && !l.made?.store?.url) { const url = `${from.site}/products/${l.made!.store!.slug}`; return on(j.say, j.step, x => { x.made!.store!.url = url; }); }
        const shots = adShots(l), films = shots.filter(s => s.kind !== "photo"), srcOf = async (s: Shot) => s.full || s.hosted || (s.path ? await linkTo(s.path, 24) : null);
        if (j.step === 0) {
            // Made of other words since, or one whose check did not pass: made again whole. (One that ever ran is never here.)
            if (l.camp && !l.camp.onAt && (l.camp.of !== madeOf(l) || l.camp.checks.length > 0 && !l.camp.ready)) { const gone = await dropUnused(acc, l.camp); return on("بيجهّز الفيديوهات لميتا", 0, x => { x.camp = null; if (!gone) x.fault = "الكامبين القديم فضل واقف في مدير الإعلانات."; }); }
            const s = films.find(x => !x.meta);
            if (!s) return on("ميتا بتجهّز الفيديوهات", 1, undefined, { tries: 0 });
            if (coming(s)) { await new Promise(ok => setTimeout(ok, 4000)); return on("بيسحب الفيديو من مكانه", 0); }
            const src = await srcOf(s);
            if (!src) { const k = await keep(r.id, s), bad = "error" in k ? k : null; return (x, same) => { x.shots = x.shots.map(y => y.id !== s.id ? y : y.kind === "link" ? arrivedAs(y, k) : bad ? y : { ...y, path: (k as { path: string }).path }); (bad ? fail(bad.error) : on(j.say, 0))(x, same); }; }
            const v = await sendVideo(acc, l, { id: s.id, src, kind: "video" }, films.indexOf(s));
            return "error" in v ? fail(v.error) : on(`بيبعت الفيديوهات لميتا (${films.indexOf(s) + 1} من ${films.length})`, 0, x => { x.shots = x.shots.map(y => y.id === s.id ? { ...y, meta: v.id } : y); });
        }
        if (j.step === 1) {
            const now = await Promise.all(films.map(s => videoNow(acc, s.meta!))), bad = now.find(v => v.error);
            if (bad) return (l2, same) => { l2.shots = l2.shots.map(s => films.some((f, i) => f.id === s.id && now[i].error) ? { ...s, meta: undefined } : s); fail(bad.error!)(l2, same); };
            if (now.some(v => !v.ready)) return j.tries > 40 ? fail("ميتا لسه بتجهّز الفيديوهات. دوس تاني كمان شوية، وهيكمّل من مكانه.") : (await new Promise(ok => setTimeout(ok, 5000)), on("ميتا بتجهّز الفيديوهات", 1, undefined, { tries: j.tries + 1 }));
            return on("بيعمل الكامبين، واقف", 2, x => { x.shots = x.shots.map(s => { const i = films.findIndex(f => f.id === s.id); return i >= 0 ? { ...s, cover: now[i].cover || undefined } : s; }); });
        }
        const chat = isChat(l);
        if (j.step === 2) {
            // New ads beside the ones that run: nothing of that campaign is touched.
            if (l.into) { const s = await setNow(acc, l.into.set), to = l.into; return "error" in s ? fail(s.error) : on("بيركّب الإعلانات", 3, x => { x.camp ||= { id: to.campaign, set: to.set, ads: [], of: madeOf(l), startAt: null, checks: [], ready: false, on: false, into: { name: to.name, ...(to.old ? { old: to.old } : {}) } }; }); }
            if (!l.camp) { const c = await makeCampaign(acc, l, plan); return "error" in c ? fail(c.error) : on("بيحدد الناس والمدن", 2, x => { x.camp = c; }); }
            if (!l.camp.set) { const crowds = await crowdsFor(acc, plan, from.pixel); if ("error" in crowds) return fail(crowds.error); const s = await makeSet(acc, l, plan, l.camp, from, crowds); return "error" in s ? fail(s.error) : on("بيركّب الإعلانات", 3, x => { x.camp = { ...x.camp!, set: s.id, startAt: s.startAt }; }); }
            return on("بيركّب الإعلانات", 3);
        }
        if (j.step === 3) {
            const c = l.camp!, i = c.ads.length, s = shots[i];
            if (!s) return on("بيراجع كل حاجة على ميتا", 4, undefined, { tries: 0 });
            const where = !chat ? "" : l.into ? await setNow(acc, l.into.set) : destinationOf(plan.via || "all", !!from.instagram);
            if (typeof where === "object" && "error" in where) return fail(where.error);
            const src = await srcOf(s), a = await makeAd(acc, l, plan, c, from, i, { id: s.id, src: src || s.src, kind: s.kind }, s.meta ? { id: s.meta, cover: s.cover || null } : null, typeof where === "object" ? where.destination || "MESSENGER" : where);
            return "error" in a ? fail(a.error) : on(`بيركّب الإعلانات (${i + 1} من ${shots.length})`, 3, x => { x.camp = { ...x.camp!, ads: [...x.camp!.ads, a.id] }; });
        }
        const crowds = l.into ? {} : await crowdsFor(acc, plan, from.pixel);
        if ("error" in crowds) return fail(crowds.error);
        const checks = await checkCampaign(acc, l, plan, l.camp!, from, crowds);
        if ("error" in checks) return j.tries >= 3 ? fail(checks.error) : (await new Promise(ok => setTimeout(ok, 4000)), on(j.say, 4, undefined, { tries: j.tries + 1 }));
        const ready = checks.every(c => c.ok);
        return done(x => { x.camp = { ...x.camp!, checks, ready }; });
    },
};

/** Whose page and shop the ads go out as, with the name a customer knows. */
async function fromOf(r: Row, acc: NonNullable<Awaited<ReturnType<typeof metaAccountOf>>>): Promise<Sender | Bad> {
    const [set, biz] = await Promise.all([settingsOf(r.business_id), businessOf(r.business_id)]), s = set.launch, from = await senderOf(acc, { page: s.page, instagram: s.instagram, pixel: s.pixel, site: s.site });
    return "error" in from ? from : { ...from, name: biz?.name || "المتجر" };
}
/** «شغّل» and «وقّف»: the only place where money begins to go out, by the owner's own press. */
export async function power(b: string, id: string, up: boolean): Promise<LaunchView | Bad> {
    const r = await read(b, id), l = r?.data, c = l?.camp, acc = await metaAccountOf(b);
    if (!r || !l) return { error: GONE };
    if (!c || !acc) return { error: "جهّز الكامبين الأول." };
    if (l.job) return { error: "استنى يخلص اللي بيعمله دلوقتي." };
    if (up && !c.onAt) {
        if (c.of !== madeOf(l)) return { error: "غيّرت حاجة بعد ما الكامبين اتجهّز. دوس «جهّز الكامبين» تاني عشان التعديل يوصل لميتا." };
        const from = await fromOf(r, acc);
        if ("error" in from) return from;
        const crowds = c.into ? {} : await crowdsFor(acc, l.ad!, from.pixel);
        if ("error" in crowds) return crowds;
        // Once more at the last moment: the page may have been hidden or its price changed since.
        const checks = await checkCampaign(acc, l, l.ad!, c, from, crowds);
        if ("error" in checks) return { error: `ماشتغلش، ومفيش حاجة اتصرفت. ${checks.error}` };
        const wrong = checks.filter(x => !x.ok);
        if (wrong.length) { await change(b, id, x => { if (x.camp) x.camp = { ...x.camp, checks, ready: false }; }); return { error: `ماشتغلش، ومفيش حاجة اتصرفت. ${wrong.map(x => x.say + (x.note ? `: ${x.note}` : "")).join("، ")}.` }; }
    }
    const t = c.into ? await turnAds(acc, c, up) : await turn(acc, c, up, l.ad!.start);
    if ("error" in t) return t;
    return shown(await change(b, id, x => { if (x.camp) x.camp = { ...x.camp, on: up, startAt: t.startAt, ...(up && !x.camp.onAt ? { onAt: new Date().toISOString() } : {}) }; x.fault = null; }));
}
export async function numbers(b: string, id: string): Promise<LaunchView | Bad> {
    const r = await read(b, id), c = r?.data.camp, acc = await metaAccountOf(b);
    if (!r || !c || !acc) return { error: "مفيش كامبين شغال." };
    const now = await numbersNow(acc, c);
    return now ? shown(await change(b, id, x => { if (x.camp) x.camp = { ...x.camp, now, on: /^(?:ACTIVE|IN_PROCESS|WITH_ISSUES|PENDING)/.test(now.status) }; })) : { error: "ميتا مردتش دلوقتي." };
}
