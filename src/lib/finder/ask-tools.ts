import { LOOKS, THEMES, type Look, type Theme } from "@/lib/launch/types";
import { adsSaid, codesOnAds } from "@/lib/ads/chat";
import type { AdsCard } from "@/lib/ads/spoken";
import dns from "dns/promises";
import { isIP } from "net";
import type { ToolDef } from "@/lib/ai/openrouter";
import { decided, launchIn, obey, orderIn, pageNow, startLaunch, sumsOf } from "@/lib/launch/orders";
import { startOurs } from "@/lib/launch/run";
import { admin } from "@/lib/whatsapp/server";
import { adLink, adsReady, adsToday, collectAds, groupAds, startAds, type ChatAd } from "./adlib";
import { lensTitles } from "./allowance";
import { callThem } from "./names";
import { calledOurs, freshAds, mentioned, neverWord, sayCode, stranger } from "./heard";
import { askSettingsOf } from "./ask-settings";
import { EYES, JUDGE, sideBySide, type Spend } from "./ask";
import type { AskSettings } from "./ask-settings";
import { SEEN_PROMPT, SEEN_SCHEMA } from "./look";
import { onJumia, picturesOf, trendingVideos, videosOf } from "./media";
import { beside, recall, seenPosts, type Kept } from "./memory";
import { NICHES, type Niche, type Seen } from "./niches";
import { nearestOf, shortName, tagOf, withThumbs } from "./own";
import { apart, fingerprint, openPicture, sheetOf, smallCopy } from "./photos";
import { egp, rate, WON, type Like, type Offer, type Own, type Section } from "./rate";
import { Closed, hostOf, landingKey, pageOf, priceAt, readStore, searchWoo, type Item, type Shop } from "./stores";
import { pullOf, type Found, type Kind, type Photo } from "./talk";
import { parsePage, toPosts, type Channel, type Post } from "./telegram";
import { alike, plain, rarity, wordsOf, namesOf } from "./words";
import { detailOf, knowledge, outBy, type Know } from "./work";

/**
 * What «مساعد البحث» can do: read what the suppliers just posted, search their channels, the products already rated, what we
 * sell, a competitor's store, the market's prices, the ad library, and videos and pictures of a thing. Nothing here costs
 * money; the ad library alone has a monthly allowance, and stops when it is used up. What the owner has on their
 * page already is marked, and comes last: they ask for what they have not seen. Each gives the model short lines to choose from; the cards are made here from what was read, so
 * a price or a link is never the model's own. Our costs, sales and profits are not told to the model: it hears «carries
 * its ad», the card shows the number.
 */

export interface AdsWait { run: string; call: string; words: string[]; page?: boolean; at: number; most: number }
export interface Bench { business: string; spend: Spend; found: Record<string, Found>; until: number; ads: AdsWait | null; /** As this business set it. */ set: AskSettings; /** A competitor's list, read whole: it is shown even where the model names two of it. */ list: string[]; /** All that was found for this question. */ met: string[];
    /** The owner's own words now, and their chat: what the launch tools need. */ asked?: string; /** All they wrote in this chat. */ told?: string; chat?: string; /** The thing in the picture they attached to this question. */ sight?: Found; /** The launch that was spoken of. */ launch?: string; /** The shop's own ads, when they were asked about: counted by rules, and never shown to a model. */ mine?: { text: string; card?: AdsCard } }

const s = (description: string) => ({ type: "string", description }), n = (description: string) => ({ type: "number", description });
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef => ({ type: "function", function: { name, description, parameters: { type: "object", additionalProperties: false, properties, required } } });
const words = { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4 };

export const toolsFor = ({ sources: on, pages }: AskSettings): ToolDef[] => [
    ...(on.suppliers ? [tool("new_from_suppliers", "The best of what the suppliers posted lately, read from their Telegram channels this minute and rated: the good ones first, whether they are waiting on the owner's page or not, without what breaks, what is copied, what the owner decided on already. The first tool for «what is new», «what should we try», «what did X post today», «find me products» with no kind named. Called again it brings the next ones.", {
        supplier: s("One supplier's name, as in the list. Leave out for all of them."), hours: n("How far back, in hours, only when the owner named a time: today 24, this week 168, at most 336. Leave out otherwise"), max_cost: n("Highest supplier price, EGP. ONLY when the owner gave a limit; never your own guess"), niche: { type: "string", enum: Object.keys(NICHES) },
        left_out: { type: "boolean", description: "Shows INSTEAD what the owner's rules leave out (glass, copies, too big), with the reason. Only when they ask to see what was left out." }, only_unseen: { type: "boolean", description: "Leaves out what waits on the owner's page. Only when they say they want nothing of their page." },
    })] : []),
    tool("rated_products", "The products that are ALREADY on the owner's own page, collected and rated in the last weeks. They have seen these. Never for «what is new» or «find me»: only when they ask about their page, their lists, or a decision on one of them.", {
        words: { ...words, description: "Leave out to list all. Otherwise different names of ONE thing, Arabic, as a supplier writes it." }, niche: { type: "string", enum: Object.keys(NICHES), description: Object.entries(NICHES).map(([k, v]) => `${k}=${v}`).join(", ") },
        max_cost: n("Highest supplier price, EGP. ONLY when the owner gave a limit; never your own guess"), min_rating: n("Lowest rating"), carries_ad: { type: "boolean", description: "Only products whose profit pays for their own ad" }, status: { type: "string", enum: ["waiting", "trying", "later", "refused"], description: "Default waiting: not decided yet" }, ramadan: { type: "boolean" }, supplier: s("Only this supplier's"),
    }),
    ...(on.suppliers ? [tool("search_suppliers", "Who of the suppliers has a thing. It compares by what is SEEN in the pictures of everything they posted lately, whatever they called it, and by words in the whole history of their channels. For «who has this», «find me X», a kind of product, and for the thing in a picture the owner attached: every supplier's picture is then put beside theirs, and each line says whether it is the same.", {
        words: { ...words, description: "1 to 3 everyday Arabic names of ONE thing, as the owner called it first. Never a different product, never a word you made up. For the attached picture: its name" }, en: s("The same thing in plain English, 2 to 4 words. Always give it"), id: s("Instead of words: the short name of a product already found or of the attached picture (V1), to find who else has it, or has it cheaper"), max_cost: n("Highest supplier price, EGP. ONLY when the owner gave a limit; never your own guess"), days: n("How far back, default 60"), supplier: s("Only in this supplier's channel, when they say to look in that one alone"),
    })] : []),
    tool("our_products", "What our own shop sells: name, code, price, whether it sells well, when it was added, whether an ad runs on it now. For «do we have X», «which of ours should we advertise», «our newest products».", { words: { ...words, description: "Names or codes. Leave out to list all" }, sort: { type: "string", enum: ["best", "newest", "price"] }, without_ads: { type: "boolean", description: "Only those with no ad running now" }, include_stopped: { type: "boolean" } }),
    ...(on.stores ? [tool("competitor_store", "Reads a competitor's online store: its best sellers in order, its newest, its prices. The user's named competitors are in the system message; any other Egyptian store works too.", {
        site: s("The store's domain, e.g. shop.com"), words: { ...words, description: "Leave out to list its best sellers. Otherwise names to look for in it." }, sort: { type: "string", enum: ["best", "newest"] }, not_ours: { type: "boolean", description: "Leave out what our shop already sells" },
    }, ["site"])] : []),
    ...(on.ads && adsReady() ? [tool("ad_library", "The ads running NOW in Egypt in Meta's ad library that say some words, or that one Facebook page runs: which products, how many ads, since when, the price on their page. An ad paid for over 20 days is a product that sells. Slow (1 to 4 minutes) and limited: at most once a question, and only when the user asks about ads, what competitors advertise, or who else sells something.", {
        words: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 2, description: "Two different everyday names of the thing, as an ad would say it, e.g. [\"جزامة\", \"منظم احذية\"]" }, page: s(`A Facebook page's link, instead of words.${pages.length ? " The owner's competitors' pages are in the system message." : ""}`),
    })] : []),
    ...(on.market ? [tool("market_prices", "Who sells a thing in Egypt online, and for how much: Jumia and the named competitors' stores together. For «is it sold here», «its price in the market», «who sells it».", { words: { ...words, description: "1 or 2 everyday Arabic names of ONE thing" }, en: s("The same in plain English, 2 or 3 words") }, ["words", "en"])] : []),
    ...(on.videos ? [tool("trending_videos", "What people watch most on TikTok and Instagram about a subject, with the number of views. For «what is trending», «a winner», «ideas», «for a season». Then search_suppliers for the best things it shows.", { subject: s("In English, e.g. «kitchen gadgets», «ramadan home decor», «small bathroom organisers»") }, ["subject"])] : []),
    ...(on.videos || on.pictures ? [tool("find_media", `Links of ${[on.videos && "videos (TikTok, Instagram)", on.pictures && "pictures (factories, AliExpress, Jumia, the suppliers)"].filter(Boolean).join(" and ")} of a product. ONLY when the user asks for videos or pictures of something: of products shown before, of one of our own products by its code, of the thing in a picture they attached, or of a thing they name.`, {
        ids: { type: "array", items: { type: "string" }, maxItems: 4, description: "Short names of products already found, e.g. [\"S3\"]" }, codes: { type: "array", items: { type: "string" }, maxItems: 4, description: "Our own products' codes as the user wrote them, e.g. [\"Z12\"]" }, words: s("Or the thing itself, when it is none of the found ones: its name in Arabic"),
        en: s("What it is in plain English, 2 to 4 words («greek yogurt strainer»). Always give it for words, and for a code when you know what the product is"), want: { type: "string", enum: ["both", "videos", "pictures"], description: "Default both" },
    })] : []),
    tool("open_page", "Opens one product page of any store: its name, price and picture.", { url: s("The full link") }, ["url"]),
    tool("decide", "Moves one of the rated products (kind rated) to the user's lists. ONLY when the user's own last message asks for it.", { id: s("The product's short name, e.g. S3"), to: { type: "string", enum: ["try", "later", "no"] } }, ["id", "to"]),
    tool("launch_start", "Begins the launch of ONE product the owner decided to work on: its price, pictures and videos, sales page, store and test campaign, step by step in a panel. ONLY when the user's own last message decides it.", {
        id: s("The product's short name, e.g. S3. Leave out for a thing they describe themselves."), name: s("Its plain Arabic name, when it has no short name. For a product we already sell: write its code here, e.g. PW2"), en: s("The same in English, 2 to 5 words. Always give it."), cost: n("The supplier's price, only if they said it"), price: n("The selling price, only if they said it"),
    }),
    tool("launch_change", "Changes something of the product being launched in this chat. ONLY what the user's own last message says.", {
        price: n("Selling price"), cost: n("Supplier's price"), name: s("Arabic name"), en: s("English name"), code: s("Its code, e.g. CS37"), more_facts: s("What they told you of the product (sizes, material, what comes with it), in their words"), daily: n("The test campaign's budget a day, EGP"), audience: { type: "string", enum: ["class", "broad"], description: "class = middle and upper class, broad = everybody" }, start: { type: "string", enum: ["now", "morning"] },
        design: { type: "string", enum: Object.keys(THEMES), description: `The sales page's design: ${Object.entries(THEMES).map(([k, v]) => `${k}=${v.name}`).join(", ")}` }, colours: { type: "string", enum: Object.keys(LOOKS), description: Object.entries(LOOKS).map(([k, v]) => `${k}=${v}`).join(", ") },
    }),
    tool("launch_step", "Does one step for the product being launched in this chat. ONLY when the user's own last message asks for it.", {
        step: { type: "string", enum: ["look", "page", "ads", "store", "camp"], description: "look = find its videos and pictures; page = write or rewrite the sales page; ads = write or rewrite the ad texts; store = put it in the system and the store; camp = prepare the test campaign (it stays stopped)" }, wish: s("For page and ads: what they want changed or how, in their own words"),
    }, ["step"]),
    tool("edit_page", "Opens the sales page (landing page) that one of OUR products already has in the store, to change its words or put a new page in its place, in a panel beside the chat. ONLY when the user's own last message asks to change, open or redo the page of something we sell.", { code: s("Our product's code, e.g. MA12; when they did not say one, find it with our_products first") , wish: s("What they want changed on it, in their own words, when they said it") }, ["code"]),
    tool("my_ads", "The shop's OWN ads on Facebook and Instagram: how they do and what to do about them, shown to the owner as cards with buttons. For any question about our own campaigns, ad spend, budgets, creatives, who buys from our ads, where. Not for competitors' ads (ad_library).", {
        about: { type: "string", enum: ["all", "product", "creatives", "who_buys", "where", "changes"], description: "all = the whole picture and what to do; product = the campaigns of the codes given; creatives = which ads are weak, tired or strong; who_buys = ages and gender; where = governorates; changes = what was changed lately" }, codes: { type: "array", items: { type: "string" }, maxItems: 4, description: "Our products' codes, for «product»" },
    }, ["about"]),
    tool("remember", "Keeps something for every chat from now on: a rule, a taste, a fact about the business that the owner told you and meant for good. ONLY when their own last message says it. `forget` takes one off.", { note: s("In their own words, one short line"), forget: { type: "boolean" } }, ["note"]),
    ...(on.suppliers ? [tool("follow_supplier", "Adds a supplier's PUBLIC Telegram channel to the ones that are read. ONLY when the user's own last message gives its link or its @name.", { channel: s("The link or the name, e.g. t.me/shopname"), name: s("What the owner calls the supplier") }, ["channel"])] : []),
    tool("follow_store", "Adds a store to the user's named competitors, or takes it off. ONLY when the user's own last message asks for it.", { site: s("Its domain"), on: { type: "boolean" } }, ["site", "on"]),
];
/** The way it ends. */
export const ANSWER = tool("answer", "The final answer. Always end with this.", {
    text: s("What you tell the owner, in simple Egyptian Arabic, as long as the question deserves. After a search: your opinion of what came out, 2 to 5 short lines: which one or two you would go with and why, what to be careful of. Name products by their names; do not list them all, each has a card under your words with its picture, price and rating. When they asked you to write, plan, explain or compare: the whole of it, well laid out, with «- » lists and **bold** titles, each on a line of its own. No tables, no links."),
    items: { type: "array", maxItems: 24, description: "The products to show, the best first, by their short names: every one that fits what was asked, usually 6 to 15, and every one the text speaks of, competitors' and suppliers' alike. Not the ones that do not fit. Empty when no products were asked for.", items: { type: "object", additionalProperties: false, required: ["id", "why"], properties: { id: { type: "string" }, why: s("Something of use about this one that its card does not say: the idea for its video, who buys it, what to ask the supplier. At most 14 Egyptian Arabic words. Empty when you have nothing real to add.") } } },
    next: { type: "array", maxItems: 3, items: { type: "string" }, description: "Up to 3 useful next requests, in the user's voice, at most 9 words each" },
}, ["text", "items", "next"]);

// ---------------------------------------------------------------------------

type Args = Record<string, unknown>;
const SAME = "عندك هو نفسه";
/** For the model, in its own words. */
const SOLD = "ده نفسه بنبيعه أصلًا";
const list = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).map(x => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, 4);
const numOf = (v: unknown) => { const x = Number(v); return v !== null && v !== undefined && Number.isFinite(x) && x > 0 ? x : null; };
const quoted = (w: string[]) => w.map(x => `«${x}»`).join(" أو ");

let kept: { b: string; at: number; know: Know } | null = null;
/** What the shop's own numbers say, kept five minutes: every step of a question asks for it. */
async function knowing(b: string): Promise<Know> {
    if (kept?.b === b && Date.now() - kept.at < 5 * 60_000) return kept.know;
    // The database is slow for moments: asked once more, and what was known a while ago is better than no answer.
    const know = await knowledge(b).catch(() => new Promise(ok => setTimeout(ok, 1200)).then(() => knowledge(b))).catch(e => { if (kept?.b === b) return kept.know; throw e; });
    kept = { b, at: Date.now(), know };
    return know;
}
const LETTER: Record<Kind, string> = { rated: "S", post: "S", rival: "C", ad: "A", ours: "O", idea: "V" };
/** Gives it a short name, or the one it already has in this chat. */
function put(x: Bench, f: Omit<Found, "id">): Found {
    const same = Object.values(x.found).find(o => f.productId ? o.productId === f.productId : !!f.link && o.link === f.link && o.kind === f.kind);
    const id = same?.id ?? `${LETTER[f.kind]}${Object.values(x.found).filter(o => LETTER[o.kind] === LETTER[f.kind]).length + 1}`;
    x.met.push(id);
    // Its videos, looked for once, stay with it.
    return x.found[id] = { ...f, ...(same?.videos && !f.videos ? { videos: same.videos } : {}), id };
}
/** How well a name answers the words: 1 when one of them is in it whole. */
function fits(w: string[]) {
    const asked = w.map(x => ({ p: plain(x), bag: wordsOf(x) }));
    return (...names: (string | null | undefined)[]) => {
        const p = ` ${plain(names.join(" "))} `, bag = wordsOf(...names);
        return Math.max(0, ...asked.map(a => a.p && p.includes(a.p) ? 1 : a.bag.size ? [...a.bag].filter(t => bag.has(t)).length / a.bag.size : 0));
    };
}
/** What the shop's own results say of it («17 orders in its best month», «86 stays») is for the card, not for the model. */
const OURS = /عندك|أوردر|يفضل|بيكسب|مكسب|بتوافق/;
const told = (f: Found) => f.kind === "rated" || f.kind === "post" ? f.facts.flatMap(t => t === SAME ? [SOLD] : OURS.test(t) ? [] : [t]) : f.facts;
/** «من 3 أيام». */
const ago = (at: string) => { const h = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 3_600_000)), d = Math.round(h / 24); return h < 1 ? "دلوقتي" : h < 36 ? `من ${h} ساعة` : `من ${d} ${d === 2 ? "يوم" : d <= 10 ? "أيام" : "يوم"}`.replace("من 2 يوم", "من يومين"); };
/** One line for the model, in the words it should answer with: what it copies is then right. */
const lineOf = (f: Found) => [f.id, f.name, f.from, f.cost ? `سعر المورد ${f.cost}` : f.kind === "rated" || f.kind === "post" ? "المورد مش كاتب السعر" : null, f.price ? `${f.kind === "rated" || f.kind === "post" ? "نبيعه بـ" : "سعره"} ${f.price}` : null,
    f.rating !== undefined ? `تقييمه ${f.rating}` : null, f.keep !== undefined && f.keep !== null ? f.keep > 0 ? "ربحه يشيل إعلانه" : "ربحه ما يشيلش إعلانه" : null, f.ours ? `عندنا شبهه: ${f.ours}` : null, f.rival ? `زيه عند ${f.rival.site}${f.rival.price ? ` بـ ${f.rival.price}` : ""}` : null, f.at ? `نزل ${ago(f.at)}` : null, f.striking ? "لافت: بيشدّ في الفيديو" : null, f.known ? "مستني قرار في صفحة المنتجات" : null, ...told(f)].filter(Boolean).join(" | ");
const said = (found: Found[], more = "") => found.length ? `${found.map(lineOf).join("\n")}${more ? `\n${more}` : ""}` : `Nothing found. ${more}`;

/** The launch tools: the same orders the owner gives in plain words, and only when they gave them. */
async function launching(x: Bench, name: string, a: Args, by: string): Promise<string> {
    if (!decided(x.asked || "")) return "The owner did not ask for that. Do not do it; tell them what you would do and let them say so.";
    const str = (v: unknown, most: number) => String(v || "").trim().slice(0, most) || undefined;
    if (name === "launch_start") {
        const f = x.found[String(a.id || "").trim().toUpperCase()], said = str(a.name, 90);
        if (!f && !said) return "Say which product: its short name, or its name.";
        const l = await startLaunch(x.business, by, { item: f || null, name: f ? undefined : said, en: str(a.en, 70), cost: numOf(a.cost), price: numOf(a.price), chatId: x.chat });
        if ("error" in l) return `It did not start: ${l.error}`;
        x.launch = l.id;
        return `Started: ${l.name}, code ${l.code || "not set"}, supplier price ${l.cost ?? "unknown: ask them for it"}, selling price ${l.price ?? "not set"}. ${await sumsOf(x.business, l.price, l.cost)} Its pictures and videos are being looked for now. Tell them what stays of an order when it is a loss, and that the panel is open: look at the price, then choose the pictures and videos.`;
    }
    const at = x.chat ? await launchIn(x.business, x.chat) : null;
    if (!at) return "Nothing is being launched in this chat. launch_start first.";
    x.launch = at.id;
    if (name === "launch_step") return obey(x.business, at.id, { what: (["look", "page", "ads", "store", "camp"] as const).find(s => s === a.step) || "look", wish: str(a.wish, 600) });
    const more = str(a.more_facts, 1500), daily = numOf(a.daily), plan = { ...(daily ? { daily } : {}), ...(a.audience === "class" || a.audience === "broad" ? { audience: a.audience as "class" | "broad" } : {}), ...(a.start === "now" || a.start === "morning" ? { start: a.start as "now" | "morning" } : {}) };
    return obey(x.business, at.id, { patch: { ...(numOf(a.price) ? { price: numOf(a.price) } : {}), ...(numOf(a.cost) ? { cost: numOf(a.cost) } : {}), name: str(a.name, 90), en: str(a.en, 70), code: str(a.code, 7), ...(String(a.design) in THEMES ? { theme: String(a.design) as Theme } : {}), ...(String(a.colours) in LOOKS ? { look: String(a.colours) as Look } : {}), ...(more ? { facts: [at.data.facts, more].filter(Boolean).join("\n") } : {}), ...(Object.keys(plan).length ? { plan } : {}) } });
}

/** «عايز أعدل لاندينج الترابيزة MA12»: which of ours is meant. */
export const oursIn = async (b: string, said: string) => mentioned((await knowing(b)).own, said, 5);
/** Its page in the store, opened beside the chat; when several fit, which one is asked. */
export async function pageFor(b: string, by: string, found: Own[], chat: string | null, /** The whole message: what it says to change is done at once. */ said = ""): Promise<{ text: string; next: string[]; launch?: string }> {
    const called = (o: Own) => sayCode(o) || `«${shortName(o)}»`;
    if (found.length > 1) return { text: `تقصد أنهي منتج؟\n${found.map(o => `- **${called(o)}**${sayCode(o) ? ` ${o.seen?.ar || shortName(o)}` : ""}`).join("\n")}`, next: found.slice(0, 4).map(o => `عدّل لاندينج ${called(o)}`) };
    const o = found[0], store = o.ref.startsWith("eo:") ? o.ref.slice(3) : undefined, l = await startOurs(b, by, { page: true, code: sayCode(o) || undefined, system: o.productId || undefined, store }, chat);
    if ("error" in l) return { text: l.error, next: [] };
    const name = wordsOf(o.seen?.ar, o.seen?.en, o.name), rest = said.split(/\s+/).filter(w => ![...wordsOf(w)].some(x => name.has(x))).join(" "), order = rest && !l.job ? orderIn(rest, l) : null;
    if (order?.what === "page") return { text: `${pageNow(l).split("\n\n")[0]}\n\n${await obey(b, l.id, { what: "page", wish: order.wish })}`, next: [], launch: l.id };
    return { text: pageNow(l), next: l.redo ? [...(l.redo.bad.length && !l.redo.up ? ["شيل وعد المعاينة من الصفحة"] : []), "اكتب صفحة جديدة"] : [], launch: l.id };
}
/** A wish about the lines, or a whole new page. */
const orderFor = (wish: string) => /(?:جديد|من الاول|بدال)/.test(plain(wish)) ? { what: "page" as const } : { what: "page" as const, wish };
async function editPage(x: Bench, a: Args, by: string): Promise<string> {
    if (!/(?:صفح|لاند|landing|page|بيدج)/i.test(plain(x.asked || ""))) return "The owner did not ask for a page to be changed. Do not open one.";
    const found = await oursIn(x.business, String(a.code || "")), wish = String(a.wish || "").trim().slice(0, 600);
    if (!found.length) return "No product of ours has that code. Find it with our_products, or ask which one.";
    const r = await pageFor(x.business, by, found, x.chat || null);
    if (!r.launch) return r.text;
    x.launch = r.launch;
    const at = wish && /[ء-يa-z]{3}/i.test(wish) ? orderFor(wish) : null, text = at ? `${r.text}\n\n${await obey(x.business, r.launch, at)}` : r.text;
    x.mine = { text };
    return "The page is open for the owner beside the chat, and they were told how it stands. Say nothing more of it.";
}

/** Asked by the model, answered by rules: the numbers go to the owner's page and not to it. */
async function myAds(x: Bench, a: Args, by: string): Promise<string> {
    const codes = (Array.isArray(a.codes) ? a.codes : []).map(c => String(c).trim().toUpperCase()).filter(c => /^[A-Z]{1,4}\d{1,4}$/.test(c)).slice(0, 4), asked: Record<string, string> = { creatives: "أنهي كرييتف ضعيف", who_buys: "مين بيشتري من الإعلانات", where: "أنهي محافظة ضعيفة في الإعلانات", changes: "إيه اللي اتغير في الإعلانات" };
    const r = await adsSaid(x.business, by, codes.length ? `إعلانات ${codes.join(" و")} عاملة إيه` : asked[String(a.about)] || "حلل الإعلانات", { card: null }, null);
    if (!r) return "There is nothing to show of our ads for that.";
    x.mine = { text: r.text, ...(r.ads ? { card: r.ads } : {}) };
    return "The analysis is shown to the owner now, with its numbers and buttons. You do not have the numbers: do not guess any. Call answer at once with one short line.";
}

/** What the rules understood of a message, for the model: which products of ours its words mean, and a supplier nobody reads. */
export async function aboutThem(x: Bench, said: string, vendors: string[]): Promise<string> {
    const { own } = await knowing(x.business), ours = mentioned(own, said, 3), who = stranger(said, vendors);
    return [
        ours.length ? `Of our own products their words may mean: ${ours.map(calledOurs).join("; ")}. Use the code in the tools when it is what they speak of.` : "",
        freshAds(said) ? "They want what to advertise now, and new. Call both at once: our_products (sort newest, without_ads true) and new_from_suppliers. Answer in two short parts: what is with us already and has no ad, then the best new things at the suppliers." : "",
        who ? `«${who}» is not one of the suppliers whose channels are read, so nobody can see what it posts. Say that in one line and ask for its Telegram link to add it; and still look for the thing at the others.` : "",
    ].filter(Boolean).join(" ");
}

/** A store's address that is really on the internet: never this server, or something beside it. */
export async function publicHost(site: string): Promise<string> {
    const host = hostOf(site.trim()).replace(/:\d+$/, "");
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || isIP(host) || /\.(?:local|internal|localhost|test)$/.test(host)) throw new Error("ده مش عنوان متجر");
    const at = await dns.lookup(host, { all: true }).catch(() => []);
    if (!at.length) throw new Error(`مفيش متجر على ${host}`);
    if (at.some(a => /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1?$|f[cde]|::ffff:)/i.test(a.address))) throw new Error("ده مش عنوان متجر");
    return host;
}

// --------------------------------------------------------------------------- the suppliers

type Row = { id: string; status: string; wow: number | null; demo: number | null; name: string; name_en: string | null; niche: Niche; photo: string | null; offers: Offer[]; cost: number | null; price: number | null; rating: number; section: Section; reasons: string[] | null; doubts: string[] | null; money: { keep: number } | null; season: string | null; like: Like | null; last_at: string };
/** What the owner took of what this rates in the forties: the gramophone radio, the yogurt strainer, the feather lamp. All seldom seen, and all show in a video. */
const strikes = (t: { wow?: number | null; demo?: number | null }) => (t.wow ?? 0) >= 3 || (t.wow ?? 0) >= 2 && (t.demo ?? 0) >= 2;
const DECIDED: Record<string, string> = { no: "رفضته قبل كده", try: "في قايمة «نجرّبه»", made: "بقى منتج عندك", later: "أجّلته قبل كده" };
const fromRow = (r: Row): Omit<Found, "id"> => ({
    kind: "rated", name: r.name, picture: r.photo, link: r.offers?.[0]?.url || null, from: [...new Set((r.offers || []).map(o => o.vendor))].slice(0, 3).join("، "), cost: r.cost === null ? null : Number(r.cost), price: r.price === null ? null : Number(r.price), keep: r.money?.keep ?? null,
    en: r.name_en, at: r.offers?.[0]?.at || r.last_at, known: true, ...(strikes(r) ? { striking: true } : {}), rating: r.rating, section: r.section, productId: r.id, facts: [...(DECIDED[r.status] ? [DECIDED[r.status]] : []), ...(r.reasons || []).slice(0, 2), ...(r.doubts || []).slice(0, 1)], ours: r.like ? r.like.sku || r.like.name.slice(0, 40) : null,
});
const ROW = "id, status, wow:seen->wow, demo:seen->demo, name, name_en, niche, photo:photos->0, offers, cost, price, rating, section, reasons:detail->reasons, doubts:detail->doubts, money:detail->money, like:detail->like, season:seen->>season, last_at";

async function ratedProducts(x: Bench, a: Args): Promise<string> {
    const w = list(a.words), status = { waiting: ["new", "later"], trying: ["try", "made"], later: ["later"], refused: ["no"] }[String(a.status || "waiting")] || ["new"];
    let q = admin.from("finder_products").select(ROW).eq("business_id", x.business).in("status", status).gte("last_at", new Date(Date.now() - 45 * 86_400_000).toISOString()).order("rating", { ascending: false }).limit(w.length || a.supplier ? 400 : 60);
    if (a.niche && String(a.niche) in NICHES) q = q.eq("niche", String(a.niche));
    const max = limitOf(x, a.max_cost), min = limitOf(x, a.min_rating);
    if (max) q = q.lte("cost", max);
    if (min) q = q.gte("rating", min);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const fit = fits(w), from = a.supplier ? await suppliers(x, a.supplier) : null;
    if (typeof from === "string") return from;
    const vendors = from && new Set(from.map(c => c.vendor)), rows = (data as unknown as Row[]).filter(r => (!vendors || (r.offers || []).some(o => vendors.has(o.vendor))) && (!a.carries_ad || (r.money?.keep ?? -1) > 0) && (!a.ramadan || r.niche === "ramadan" || r.season === "ramadan") && (!w.length || fit(r.name, r.name_en) >= 0.6)).slice(0, 24);
    // The ones below the bar have no kept picture: the supplier's own, while it lives.
    const blind = rows.filter(r => !r.photo).map(r => r.id);
    if (blind.length) {
        const { data: posts } = await admin.from("finder_posts").select("product_id, photos").eq("business_id", x.business).in("product_id", blind).order("posted_at", { ascending: false }).limit(60);
        for (const r of rows) r.photo ??= ((posts || []).find(p => p.product_id === r.id && (p.photos as string[]).length)?.photos as string[] | undefined)?.[0] ?? null;
    }
    return said(rows.map(r => put(x, fromRow(r))), "These wait on the owner's page.");
}

const LOOK = 20, UA = "Mozilla/5.0 (compatible; product-reader/1.0)";
const channelPage = (path: string) => fetch(`https://t.me/s/${path}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12_000) }).then(r => r.ok ? r.text() : "").catch(() => "");
/** Several at once, in order. */
async function many<A, B>(of: A[], at: number, work: (a: A) => Promise<B>): Promise<B[]> {
    const out: B[] = new Array(of.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(at, of.length) }, async () => { while (next < of.length) { const i = next++; out[i] = await work(of[i]); } }));
    return out;
}

/** The channels read for a question: all of them, or the one named. The names that do exist, when it is none of them. */
async function suppliers(x: Bench, named?: unknown): Promise<Channel[] | string> {
    const { data } = await admin.from("finder_channels").select("username, vendor").eq("business_id", x.business).eq("enabled", true), all = (data || []) as Channel[], q = plain(named);
    if (!all.length) return "No suppliers' channels are set.";
    if (!q) return all;
    // «مزايا» is «مزايا سنتر»; «سنتر» alone is nobody.
    const common = /^(?:ال)?(?:سنتر|للاستيراد|استيراد|بيت|مورد|محل|قناه|center|home)$/, bag = q.split(" ").filter(t => t.length > 1 && !common.test(t));
    const hits = all.filter(c => plain(c.vendor) === q || bag.some(t => plain(c.vendor).split(" ").some(v => v.replace(/^ال/, "") === t.replace(/^ال/, "")) || c.username.toLowerCase().includes(t)));
    return hits.length ? hits : `No supplier is called «${String(named).slice(0, 40)}». They are: ${all.map(c => c.vendor).join(", ")}.`;
}

type Looked = { p: Post; seen: Seen; picture: Buffer | null; prints: string[]; row: Row | null; /** Ours, as a run of the finder already settled. */ mine: Own | null };
type Card = Omit<Found, "id">;
interface Judged { cards: Card[]; priceless: number; out: number; /** Dearer than the limit, by name. */ dear: string[]; none: number }
type Rival = Awaited<ReturnType<typeof rivalNear>>;
const likeOf = (w: Own | null): Like | null => w ? { ref: w.ref, name: shortName(w), sku: w.skus[0] || null, image: w.image, price: w.price, best: w.sold?.best || 0, net: w.sold?.net ?? null } : null;
/** One product of the suppliers' as its card shows it. `guess`: only the names say that we have one like it. */
function cardOf(know: Know, rivals: Rival, g: { p: Post; seen: Seen; prints: string[] }[], us: { same: Own | null; kind: Own | null; guess?: Own | null }, why: string | null): Card {
    const { seen, p } = g[0], offers = g.map((l): Offer => ({ vendor: l.p.vendor, url: l.p.url, cost: (l.p as Post & { now?: number | null }).now ?? l.seen.cost, was: l.seen.was ?? null, pack: l.seen.pack, at: l.p.at })), near = us.same ?? us.kind, r = rate({ seen, offers, times: 1, coverOnly: p.coverOnly, like: likeOf(near) }, know), cost = r.money?.cost ?? null;
    return {
        kind: "post", name: seen.ar, en: seen.en, at: p.at, picture: p.photos[0] || null, link: p.url, from: [...new Set(offers.map(q => q.vendor))].join("، "), cost, price: r.money?.price ?? null, keep: r.money?.keep ?? null, rating: why ? Math.min(r.rating, 20) : r.rating, section: why ? "rest" : r.section, ...(strikes(seen) ? { striking: true } : {}),
        rival: rivals(seen.ar, cost, r.money?.price ?? null), facts: [...(us.same ? [SAME] : []), ...(us.guess ? [`غالبًا عندك شبهه: ${tagOf(us.guess)}`] : []), ...(why ? [`مستبعد: ${why}`] : [...r.reasons.slice(0, 2), ...r.doubts.slice(0, 1)])], ours: near ? tagOf(near) : us.guess ? tagOf(us.guess) : null,
        hold: { seen, offers, like: likeOf(near), text: p.text.slice(0, 700), photos: p.photos.slice(0, 4), prints: g.flatMap(l => l.prints).slice(0, 4), cover: p.coverOnly },
    };
}
/** The owner's own words leave it out. */
const never = (x: Bench) => { const l = x.set.avoid.map(plain).filter(Boolean); return (f: Card) => l.some(w => ` ${plain(`${f.name} ${f.hold?.text || ""}`)} `.includes(` ${w}`)); };
/** Looks at posts and rates them; one product from two suppliers is one card with both. What a run of the finder saw already is not looked at again. */
async function judge(x: Bench, know: Know, line: Post[], o: { max: number | null; niche?: string; /** What the owner's rules leave out is shown as well, with the reason. */ all?: boolean; rivals?: Rival }): Promise<Judged> {
    if (!line.length) return { cards: [], priceless: 0, out: 0, dear: [], none: 0 };
    const keys = line.map(p => p.key), parts = Array.from({ length: Math.ceil(keys.length / 150) }, (_, i) => keys.slice(i * 150, i * 150 + 150)), [old, { data: shown }, rivals] = await Promise.all([
        Promise.all(parts.map(k => admin.from("finder_posts").select("key, seen, prints, product_id, own_ref").eq("business_id", x.business).in("key", k))).then(l => l.flatMap(r => r.data || [])),
        admin.from("finder_products").select(`${ROW}, prints`).eq("business_id", x.business).order("last_at", { ascending: false }).limit(500),
        o.rivals ?? rivalNear(x),
    ]);
    const before = new Map(old.map(p => [p.key as string, p as { seen: Seen | null; prints: string[] | null; product_id: string | null; own_ref: string | null }]));
    const page = (shown || []) as unknown as (Row & { prints: string[] | null })[], rated = new Map(page.map(r => [r.id, r])), ours = new Map(know.own.map(w => [w.ref, w]));
    const onPage = (prints: string[]) => page.find(r => (r.prints || []).some(q => prints.some(p => apart(p, q) <= 5))) ?? null;
    let priceless = 0, out = 0, none = 0;
    const dear: string[] = [];
    const looked = (await many(line, 12, async (p): Promise<Looked | null> => {
        const was = before.get(p.key), mine = was?.own_ref ? ours.get(was.own_ref) ?? null : null;
        let row: Row | null = was?.product_id ? rated.get(was.product_id) ?? null : null;
        if (row) return { p, seen: { ...(was!.seen as Seen) }, picture: null, prints: was!.prints || [], row, mine };
        if (was?.seen) return was.seen.product === false ? (none++, null) : { p, seen: was.seen, picture: null, prints: was.prints || [], row: null, mine };
        // Its pictures were posted on their own before it: the page that ends with it has them.
        if (!p.photos.length) p = await again(p);
        const pictures = (await Promise.all(p.photos.slice(0, 2).map(openPicture))).filter((b): b is Buffer => !!b), print = pictures[0] ? await fingerprint(pictures[0]) : null, prints = print && !/^(0+|f+)$/.test(print) ? [print] : [];
        // The same picture as one on the page: that product, posted again or by somebody else.
        row = onPage(prints);
        const sheet = row ? null : await sheetOf(pictures), seen = row ? null : Date.now() < x.until ? await x.spend.ask<Seen>(EYES, SEEN_PROMPT, p.text.slice(0, 1200), sheet ? [sheet] : [], SEEN_SCHEMA, { maxTokens: 400 }) : null;
        if (row) return { p, seen: { product: true, ar: row.name, en: row.name_en || "" } as Seen, picture: pictures[0], prints, row, mine };
        if (!seen || seen.product === false) { none++; return null; }
        return { p, seen, picture: pictures[0] || null, prints, row, mine };
    })).filter((l): l is Looked => !!l && (!o.niche || (l.row?.niche ?? l.seen.niche) === o.niche));

    const groups: Looked[][] = [], rare = rarity(looked.map(l => wordsOf(l.seen.ar, l.seen.en)));
    for (const l of looked) {
        const g = groups.find(([m]) => (l.row && l.row.id === m.row?.id) || l.prints.some(p => m.prints.some(q => apart(p, q) <= 5)) || (alike(wordsOf(l.seen.ar, l.seen.en), wordsOf(m.seen.ar, m.seen.en), rare) >= 0.95 && !!l.seen.cost && Math.abs(l.seen.cost - (m.seen.cost || 0)) <= 5));
        if (g) g.push(l); else groups.push([l]);
    }
    const live = know.own.filter(w => w.active), near = nearestOf(live), fresh = groups.filter(g => !g[0].row), all3 = fresh.map(g => g[0].picture ? near({ seen: g[0].seen, prints: g[0].prints, text: g[0].p.text }, { most: 3, least: 0.3 }) : []);
    // Side by side only where the names come near each other, the nearest first: every look is one of the twenty questions a minute.
    const worth = new Set(all3.map((l, i) => ({ i, s: l[0]?.near || 0 })).filter(q => q.s > 0).sort((a, b) => b.s - a.s).slice(0, 5).map(q => q.i)), others = all3.map((l, i) => worth.has(i) ? l : []);
    await withThumbs(x.business, others);
    const no = never(x), cards: Card[] = groups.filter(g => g[0].row).map(g => fromRow(g[0].row!));
    cards.push(...(await many(fresh.map((g, i) => ({ g, them: others[i] })), 12, async ({ g, them }) => {
        const { seen, p, picture, mine, prints } = g[0], gone = outBy(seen, p.text), why = gone && (gone.sure || !seen.blind) ? gone.why : null;
        if (why && !o.all) { out++; return null; }
        const { same, kind } = mine ? { same: mine, kind: null } : picture && them.length && !why && Date.now() < x.until ? await sideBySide(x.spend, { name: `${seen.ar} (${seen.en})`, picture }, them) : { same: null, kind: null };
        const card = cardOf(know, rivals, g, { same, kind, guess: same || kind || picture ? null : near({ seen, prints, text: "" }, { most: 1, least: 0.55 })[0]?.it ?? null }, why);
        if (gone && !why) card.facts.unshift(`ممكن ما ينفعش: ${gone.why}`);
        if (!card.cost) priceless++;
        if (o.max && card.cost && card.cost > o.max) { dear.push(`${seen.ar} (${p.vendor}, ${card.cost})`); return null; }
        return card;
    })).filter((f): f is Card => !!f && (!no(f) || (out++, false))));
    await priced(x, cards);
    return { cards, priceless, out, dear, none };
}
/** A Shopify store's list has no prices: they are on the pages. */
async function priced(x: Bench, cards: Card[]) {
    await many(cards.filter(f => f.rival && f.rival.price === null).slice(0, 10), 10, async f => {
        const price = Date.now() < x.until ? await priceAt(f.rival!.url).catch(() => null) : null;
        f.rival = price && f.cost && price < f.cost ? null : { ...f.rival!, price };
    });
}
/** A post as its channel shows it now: with its pictures, whose links live only some days. */
async function again(p: Post): Promise<Post> {
    const [channel, id] = p.key.split("/"), now = toPosts(parsePage(await channelPage(`${channel}?before=${Number(id) + 1}`)), { username: channel, vendor: p.vendor }).posts.find(q => q.key === p.key);
    return now ? { ...p, ...now, text: now.text || p.text } : p;
}
/** Cards whose pictures were kept as the supplier's links: read again where they are old. */
async function revive(cards: Card[], most = 24) {
    await many(cards.filter(f => f.kind === "post" && f.link && f.at && Date.now() - Date.parse(f.at) > 20 * 3_600_000).slice(0, most), 12, async f => {
        const key = f.link!.replace(/^https:\/\/t\.me\//, ""), now = await again({ key, channel: key.split("/")[0], vendor: f.from, at: f.at!, url: f.link!, text: f.hold?.text || "", photos: [], video: false, coverOnly: false });
        if (now.photos.length) { f.picture = now.photos[0]; if (f.hold) f.hold.photos = now.photos.slice(0, 4); }
    });
}
/** The same words from the same supplier are the same product posted again: the newest speaks for them. */
function newestOf(posts: Post[]): Post[] {
    const once = new Map<string, Post>();
    for (const p of [...posts].sort((m, q) => q.at.localeCompare(m.at))) { const words = plain(p.text).replace(/\d+/g, "").trim(), /* a picture with no words is a product of its own */ k = words ? `${p.channel}:${words.slice(0, 60)}` : p.key; if (!once.has(k)) once.set(k, p); }
    return [...once.values()];
}
/** One from each supplier in turn, so that one busy channel does not take all the places. */
function inTurn(posts: Post[], most: number): Post[] {
    const by = new Map<string, Post[]>(), line: Post[] = [];
    for (const p of posts) by.set(p.channel, [...(by.get(p.channel) || []), p]);
    for (let i = 0; line.length < most && [...by.values()].some(l => l[i]); i++) for (const l of by.values()) if (l[i] && line.length < most) line.push(l[i]);
    return line;
}

const LIMIT = /اقل من|تحت|ميزيدش|مايزيدش|ميعديش|مايعديش|حد اقصي|بحد|لحد|لغايه|مش اكتر|بالكتير|اخره|اخري|في حدود|ميزاني|under|less than|below|max/;
/** The owner's own limit: a number a model made up («at most 300») once hid the very thing they asked for. */
const limitOf = (x: Bench, v: unknown): number | null => { const n = numOf(v), told = plain(x.told ?? x.asked ?? ""); return n && x.told !== undefined && !told.split(" ").includes(String(n)) && !LIMIT.test(told) ? null : n; };
/** The question's own limit, else the one in the settings. */
const costOf = (x: Bench, a: Args) => limitOf(x, a.max_cost) ?? x.set.max_cost;
const HOUR = 3_600_000, /** What is newer than this is read from the channels themselves; the rest of the week was read and seen by then. */ LIVE = 36, /** Unread posts looked at in one go: four questions of seven. */ UNREAD = 28, /** Lines for the model, the best first. */ SHOW = 40;
type Light = { key: string; vendor: string; url: string; posted_at: string; seen: Seen; prints: string[] | null; product_id: string | null; out: string | null; own_ref: string | null; cover_only: boolean | null };
const LOW = "تقييمه الأولي";
/** «بيتكسر» 40, «عندنا» 12…: how many the owner's rules left out, and why. */
const reasonsOf = (outs: (string | null)[]) => { const by = new Map<string, number>(); for (const o of outs) if (o && !o.startsWith(LOW)) { const k = o.split(":")[0].trim(); by.set(k, (by.get(k) || 0) + 1); } return [...by.entries()].sort((a, b) => b[1] - a[1]); };
async function newFromSuppliers(x: Bench, a: Args): Promise<string> {
    const from = await suppliers(x, a.supplier), hours = Math.min(336, Math.max(1, numOf(a.hours) ?? 168)), start = Date.now() - hours * HOUR, stop = Math.min(x.until - 20_000, Date.now() + 12_000);
    if (typeof from === "string") return from;
    const vendors = new Set(from.map(c => c.vendor)), iso = new Date(start).toISOString(), light = async (): Promise<Light[]> => {
        const all: Light[] = [];
        for (let at = 0; at < 4000; at += 1000) {
            const { data } = await admin.from("finder_posts").select("key, vendor, url, posted_at, seen, prints, product_id, out, own_ref, cover_only").eq("business_id", x.business).gte("posted_at", iso).not("seen", "is", null).order("posted_at", { ascending: false }).range(at, at + 999);
            all.push(...(data || []) as unknown as Light[]);
            if ((data || []).length < 1000) return all;
        }
        return all;
    };
    const [know, kept, { data: rows }, rivals] = await Promise.all([knowing(x.business), light(), admin.from("finder_products").select(ROW).eq("business_id", x.business).gte("last_at", iso).order("rating", { ascending: false }).limit(600), rivalNear(x)]);
    const mine = kept.filter(p => vendors.has(p.vendor)), had = new Set(Object.values(x.found).flatMap(f => [f.link, f.productId, ...(f.hold?.offers || []).map(q => q.url)]).filter(Boolean) as string[]), seen = new Set(kept.map(p => p.key)), known = new Set(mine.map(p => p.vendor));
    // The channels, back to where everything was seen already; a supplier who was added just now is read whole.
    const read = await Promise.all(from.map(async c => {
        const all = new Map<number, ReturnType<typeof parsePage>[number]>(), back = known.has(c.vendor) ? Math.max(start, Date.now() - LIVE * HOUR) : start;
        let before = "", whole = false;
        for (let i = 0; i < 30 && Date.now() < stop; i++) {
            const page = parsePage(await channelPage(`${c.username}${before}`));
            if (!page.length) { whole = i > 0; break; }
            for (const m of page) all.set(m.id, m);
            if (Date.parse(page[0].date) < back) { whole = true; break; }
            before = `?before=${page[0].id}`;
        }
        return { c, whole, any: all.size > 0, posts: toPosts([...all.values()].sort((m, q) => m.id - q.id), c).posts.filter(p => Date.parse(p.at) >= back) };
    }));
    const unread = newestOf(read.flatMap(r => r.posts)).filter(p => p.photos.length && !seen.has(p.key) && !had.has(p.url)), niche = a.niche && String(a.niche) in NICHES ? String(a.niche) : undefined, max = costOf(x, a), no = never(x), few = x.set.min_rating;
    const notes: string[] = [], cards: Card[] = [];
    let decided = 0, dear = 0;
    if (a.left_out) {
        // What the rules hide, for whoever asks to see it.
        cards.push(...mine.filter(p => p.out && !p.out.startsWith(LOW) && !had.has(p.url) && (!niche || p.seen.niche === niche)).slice(0, 36).map(p => cardOf(know, () => null, [{ p: postOf(p), seen: p.seen, prints: p.prints || [] }], { same: null, kind: null }, p.out)));
    } else {
        // On the owner's page and not decided yet.
        if (!a.only_unseen) for (const r of (rows || []) as unknown as Row[]) {
            if (!(r.offers || []).some(q => vendors.has(q.vendor))) continue;
            if (r.status !== "new") { decided++; continue; }
            if (had.has(r.id) || niche && r.niche !== niche) continue;
            if (max && r.cost && Number(r.cost) > max) { dear++; continue; }
            cards.push(fromRow(r));
        }
        // Seen, and never put on the page because its first rating was low: the best of them are worth a look by the owner.
        const near = nearestOf(know.own.filter(w => w.active)), low = new Map<string, Light[]>();
        for (const p of mine) {
            if (p.product_id || p.own_ref || p.out && !p.out.startsWith(LOW) || p.seen.product === false || p.seen.breaks === 2 || !["none", "brand", "character"].includes(p.seen.ban) || had.has(p.url) || niche && p.seen.niche !== niche) continue;
            const k = `${plain(p.seen.en)}|${p.seen.cost ?? ""}`;
            low.set(k, [...(low.get(k) || []), p]);
        }
        for (const g of low.values()) {
            const f = cardOf(know, rivals, g.slice(0, 4).map(p => ({ p: postOf(p), seen: p.seen, prints: p.prints || [] })), { same: null, kind: null, guess: near({ seen: g[0].seen, prints: g[0].prints || [], text: "" }, { most: 1, least: 0.55 })[0]?.it ?? null }, null);
            if (max && f.cost && f.cost > max) { dear++; continue; }
            if (pullOf(f) >= 40) cards.push(f);
        }
        const line = inTurn(unread, UNREAD), r = await judge(x, know, line, { max, niche, rivals });
        cards.push(...r.cards.filter(f => !(f.productId && cards.some(c => c.productId === f.productId)) && !f.facts.includes(SAME) && (!f.productId || !f.facts.some(t => Object.values(DECIDED).includes(t)))));
        dear += r.dear.length;
        if (unread.length > line.length) notes.push(`${unread.length - line.length} posts of the last hours were not looked at yet: called again it goes on with them.`);
    }
    const fit = cards.filter(f => !no(f) && !(few && (f.rating ?? 100) < few)).sort((m, q) => pullOf(q) - pullOf(m)), top = fit.slice(0, SHOW);
    // Their words and pictures, only of the ones that are shown.
    await withTheirs(x, top);
    await Promise.all([revive(top), priced(x, top)]);
    const why = reasonsOf(mine.map(p => p.out)), dead = read.filter(q => !q.any).map(q => q.c.vendor), part = read.filter(q => q.any && !q.whole).map(q => q.c.vendor), days = hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} hours`;
    return said(top.map(f => put(x, f)), [
        `${mine.length + unread.length} posts of ${from.length === 1 ? from[0].vendor : `${from.length} channels`} in the last ${days}, the channels read just now. In order: rating, and more for what is seldom seen and shows well in a video.`,
        !a.left_out && why.length ? `Left out by the owner's rules: ${why.slice(0, 6).map(([k, m]) => `${m} «${k}»`).join(", ")}.` : "", decided ? `${decided} left out: the owner decided on them before.` : "", dear ? `${dear} cost more than the limit.` : "", fit.length > top.length ? `${fit.length - top.length} MORE that rate lower: called again it brings them.` : "", ...notes,
        dead.length ? `Could not be read now: ${dead.join(", ")}.` : "", part.length ? `Read only in part (too many posts): ${part.join(", ")}.` : "", top.length || hours > 72 ? "" : "Nothing in that time: try further back (168 hours) before saying so.",
    ].filter(Boolean).join(" "));
}
const postOf = (p: Light): Post => ({ key: p.key, channel: p.key.split("/")[0], vendor: p.vendor, at: p.posted_at, url: p.url, text: "", photos: [], video: false, coverOnly: !!p.cover_only });

// Words that say little by themselves: «حامل», «منظم»…
const WIDE = new Set("مسند منظم حامل ستاند استاند طقم جهاز ماكينه مكنه اداه ادوات شنطه علبه بوكس غطا غطاء مفرش قاعده وحده لعبه صغير كبير خشب خشبي بلاستيك استانلس معدن زجاج كهربائي كهربايي يدوي ذكي متعدد قابل".split(" ").map(w => plain(w)));
const SAME_PICTURE = "نفس اللي في الصورة", KIN = "نفس النوع بشكل تاني";
async function searchSuppliers(x: Bench, a: Args): Promise<string> {
    const w = list(a.words).slice(0, 3), en = String(a.en || "").trim().slice(0, 60) || null, from = await suppliers(x, a.supplier), start = Date.now() - Math.min(365, numOf(a.days) ?? 60) * DAY;
    if (typeof from === "string") return from;
    // The picture they sent, or a product met before; words of something else are something else.
    const meant = x.found[String(a.id || "").trim().toUpperCase()], sight = x.sight && (meant === x.sight || !meant && (!w.length || fits([...w, en || ""].filter(Boolean))(x.sight.name, x.sight.en, ...(x.sight.names || [])) > 0)) ? x.sight : null, one = meant || sight;
    if (!w.length && !one) return "Give words, or the short name of a product.";
    const thing = one ? { ar: one.name, en: one.en ?? en, looks: one.looks } : { ar: w.join("، "), en }, asked = [...new Set([...w, ...(one ? [one.name] : [])])].slice(0, 3), vendors = new Set(from.map(c => c.vendor));
    const look = async (names: string[]) => (await many(from.flatMap(c => names.map(q => ({ c, q }))), 16, async ({ c, q }) => toPosts(parsePage(await channelPage(`${c.username}?q=${encodeURIComponent(q)}`)), c).posts)).flat().filter(p => Date.parse(p.at) >= start);
    const [know, first, back] = await Promise.all([knowing(x.business), look(namesOf(asked, 7)), seenPosts(x.business).then(all => recall(x.spend, all.filter(p => vendors.has(p.vendor) && Date.parse(p.at) >= start), thing))]);
    // What suppliers call it themselves, asked of their whole history too.
    const names = [...asked, ...back.names], more = back.names.filter(q => !asked.some(m => plain(m) === q)).slice(0, 4), second = more.length && Date.now() < x.until - 20_000 ? await look(more) : [], fit = fits(names), all = new Map([...first, ...second].map(p => [p.key, p]));
    if (one && !one.names?.length && back.names.length) one.names = back.names;
    const memory = new Set(back.posts.map(p => p.key)), kept = back.posts.map((k: Kept): Post => all.get(k.key) || { key: k.key, channel: k.key.split("/")[0], vendor: k.vendor, at: k.at, url: k.url, text: "", photos: [], video: false, coverOnly: false });
    let near = "", spoken = [...all.values()].filter(p => !memory.has(p.key));
    // Nobody wrote it by that name, and nobody was seen with it: those that share its telling word, «كنبة» of «مسند كنبة».
    if (!spoken.length && !kept.length) {
        const word = asked.flatMap(q => q.trim().split(/\s+/)).map(t => t.replace(/^ال(?=.{3})/, "")).find(t => t.length > 2 && !WIDE.has(plain(t)));
        if (word) { spoken = (await look([word, `ال${word}`])).filter(p => fit(p.text) > 0); if (spoken.length) near = ` Nobody has the thing itself; these only share the word «${word}»: take one only if it really is what was asked for.`; }
    }
    const head = (p: Post) => fit(p.text.split("\n").slice(0, 2).join(" ")), once = newestOf(spoken), line = [...kept, ...inTurn(once.sort((m, q) => head(q) - head(m) || q.at.localeCompare(m.at)), LOOK)];
    // A glass thing is looked at when it is what they ask for, or what they photographed.
    const r = await judge(x, know, line, { max: costOf(x, a), all: !!one || /زجاج(?!ه)|ازاز(?!ه)|سيراميك|بورسلين|كريستال|بايركس/.test(asked.map(plain).join(" ")) });
    let cards = r.cards.filter(f => f.link !== one?.link || one.kind === "idea");
    const writes = (f: Card) => asked.find(q => plain(q).length > 3 && ` ${plain(f.hold?.text || "")} `.includes(` ${plain(q)} `) && fit(f.name, f.en) < 0.5) || null;
    const pictured = one?.picture ? await openPicture(one.picture).catch(() => null) : null, is = new Map<Card, number>();
    // By word alone a supplier's «زجاجة خلط» is the bottle in the picture. Side by side it is not.
    if (cards.length) {
        const sure = (f: Card) => Number(memory.has(String(f.link).replace(/^https:\/\/t\.me\//, "")) || (f.hold?.offers || []).some(q => memory.has(q.url.replace(/^https:\/\/t\.me\//, ""))) || !!f.productId && back.posts.some(p => p.productId === f.productId));
        cards.sort((m, q) => sure(q) - sure(m) || (q.rating || 0) - (m.rating || 0));
        await withTheirs(x, cards); await revive(cards, 16);
        if (pictured && Date.now() < x.until - 2000) {
            const some = cards.slice(0, 12), m = await beside(x.spend, { name: `${one!.name}${one!.en ? ` (${one!.en})` : ""}`, picture: pictured }, some.map(f => ({ name: f.en || f.name, picture: f.picture })));
            some.forEach((f, i) => { if (m[i] !== null) is.set(f, m[i]!); });
            // Another thing altogether goes; what nobody could look at stays when it was seen as such a thing.
            cards = cards.filter(f => is.has(f) ? is.get(f)! >= 2 : !!sure(f));
            for (const f of cards) if (is.has(f)) f.facts = [is.get(f) === 3 ? SAME_PICTURE : KIN, ...f.facts];
        } else if (!back.blind) { const known = cards.filter(f => sure(f) || !!writes(f) || fit(f.name, f.en) >= 0.6); if (known.length) cards = known; }
        cards.sort((m, q) => (is.get(q) ?? 0) - (is.get(m) ?? 0) || (pictured ? (m.cost ?? 1e9) - (q.cost ?? 1e9) : pullOf(q) - pullOf(m)));
    }
    // A brand is in the words, not in the picture: «ecoco» of a tissue box.
    for (const f of cards) { const q = writes(f); if (q) f.facts = [`مكتوب في البوست «${q}»`, ...f.facts]; }
    const found = cards.slice(0, 24).map(f => put(x, f)), same = found.filter(f => f.facts.includes(SAME_PICTURE)), cheap = same.filter(f => f.cost).sort((m, q) => m.cost! - q.cost!)[0];
    // Little at the one they named: who else has it is the useful half of the answer.
    const others = from.length < 3 && found.length < 3 && a.supplier && Date.now() < x.until - 25_000 ? await searchSuppliers(x, { ...a, supplier: "" }) : "";
    return said(found, [
        pictured ? same.length ? `THE SAME AS THE PICTURE: ${same.map(f => f.id).join(", ")}${cheap ? `. The cheapest of them: ${cheap.id}, ${cheap.cost} at ${cheap.from}` : ""}. Say this first.` : found.length ? "None is surely the same as the picture: these are its kind. Say so." : "" : "",
        `Looked for in the pictures of what ${from.length === 1 ? from[0].vendor : `${from.length} suppliers`} posted, and by the names ${names.slice(0, 6).map(q => `«${q}»`).join(", ")} in their channels.${near}`,
        r.out ? `${r.out} left out by the owner's rules (breakable, a copied brand…).` : "", r.dear.length ? `${r.dear.length} cost more than the limit of ${costOf(x, a)}: ${r.dear.slice(0, 5).join("; ")}. If one of them is what was asked for, say so with its price.` : "", r.priceless ? `${r.priceless} without a written price.` : "", back.blind ? "The pictures' list could not be read now: only names were compared." : "",
    ].filter(Boolean).join(" ")) + (others ? `\n\nAT THE OTHER SUPPLIERS (say it too when it answers them):\n${others}` : "");
}
/** The words and pictures of posts that were known by their key only. */
async function withTheirs(x: Bench, cards: Card[]) {
    const bare = cards.filter(f => f.kind === "post" && f.hold && !f.hold.text && f.link);
    if (!bare.length) return;
    const { data } = await admin.from("finder_posts").select("url, text, photos").eq("business_id", x.business).in("url", bare.map(f => f.link!).slice(0, 60));
    for (const p of data || []) { const f = bare.find(q => q.link === p.url); if (f?.hold) { f.hold.text = String(p.text || "").slice(0, 700); f.hold.photos = ((p.photos as string[]) || []).slice(0, 4); f.picture = f.hold.photos[0] || null; } }
}

// --------------------------------------------------------------------------- ours

const NEWBORN = 21 * 24 * 3_600_000;
const sells = (o: Own, born?: string) => WON(o.sold) ? "بيبيع كويس" : born && Date.now() - Date.parse(born) < NEWBORN ? "لسه جديد عندنا" : !o.sold ? "ما اتباعش لسه" : o.sold.last30 >= 5 ? "بيبيع شوية" : "بيعه قليل";
/** The products of ours that these words mean: by code, by what the thing is, then by any name that holds them. */
function oursNamed(own: Own[], w: string[], all = false): Own[] {
    const live = own.filter(o => all || o.active), fit = fits(w), first = w.flatMap(q => mentioned(live, q, 8)), by = live.filter(o => fit(o.name, o.seen?.ar, o.seen?.en) >= 0.6);
    return [...new Set([...first, ...by])];
}
const ourCard = (o: Own, facts: string[] = [], born?: string): Card => ({ kind: "ours", name: shortName(o), en: o.seen?.en || null, picture: o.image, link: o.productId ? `/products/${o.productId}` : null, from: "متجرك", price: o.price, facts: [sayCode(o) || o.skus[0] || "", sells(o, born), ...facts].filter(Boolean), ours: null });
async function ourProducts(x: Bench, a: Args): Promise<string> {
    const w = list(a.words), { own } = await knowing(x.business), pool = w.length ? oursNamed(own, w, !!a.include_stopped) : own.filter(o => a.include_stopped || o.active), born = new Map<string, string>();
    if (a.sort === "newest") { const { data } = await admin.from("products").select("id, created_at").eq("business_id", x.business).order("created_at", { ascending: false }).limit(120); for (const p of data || []) born.set(p.id as string, p.created_at as string); }
    let rows = pool;
    if (a.sort === "newest") { const once = new Set<string>(); rows = pool.filter(o => o.productId && born.has(o.productId)).sort((m, q) => born.get(q.productId!)!.localeCompare(born.get(m.productId!)!)).filter(o => !once.has(o.productId!) && !!once.add(o.productId!)); }
    else if (a.sort === "price") rows = [...pool].sort((m, q) => (m.price || 0) - (q.price || 0));
    else if (a.sort === "best" || !w.length) rows = [...pool].sort((m, q) => (q.sold?.last30 || 0) - (m.sold?.last30 || 0));
    // Which have an ad on now: by the codes in the campaigns' names, as the ads page reads them.
    let on: Set<string> | null = null;
    if (a.without_ads) { on = await codesOnAds(x.business).catch(() => null); if (on) rows = rows.filter(o => !on!.has(sayCode(o) || "")); }
    // One product may stand here twice: from the system, and from the store's page.
    const twice = new Set<string>(), shown = rows.filter(o => { const k = sayCode(o); return !k || !twice.has(k) && !!twice.add(k); }).slice(0, 30), ids = shown.flatMap(o => o.productId && !born.has(o.productId) ? [o.productId] : []);
    if (ids.length) { const { data } = await admin.from("products").select("id, created_at").in("id", ids); for (const p of data || []) born.set(p.id as string, p.created_at as string); }
    const found = shown.map(o => ({ o, at: born.get(o.productId || ""), f: put(x, ourCard(o, a.sort === "newest" ? [`نزل ${new Date(born.get(o.productId!)!).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long" })}`] : [], born.get(o.productId || ""))) }));
    return found.length ? `${found.map(({ o, f, at }) => `${f.id} | ${o.seen?.ar || f.name} | ${sayCode(o) || o.skus.join("/")} | سعره ${f.price ?? "?"} | ${sells(o, at)}${at ? ` | اتضاف ${ago(at)}` : ""}`).join("\n")}${a.without_ads ? on ? "\nNone of these has an ad running now." : "\nWhich of them has an ad could not be read now: do not say." : ""}` : "We have nothing like that.";
}

// --------------------------------------------------------------------------- competitors

const HALF_DAY = 12 * 3_600_000;
/** A store as it was read in the last half day, or read now. */
async function shelf(x: Bench, host: string): Promise<{ shop: Shop; items: Item[] }> {
    const { data } = await admin.from("finder_shops").select("shop, items, read_at").eq("business_id", x.business).eq("site", host).maybeSingle();
    if (data?.items && data.read_at && Date.now() - Date.parse(data.read_at) < HALF_DAY) return { shop: data.shop as Shop, items: data.items as Item[] };
    const r = await readStore(host, (data?.shop as Shop) || null, new Set(((data?.items as Item[]) || []).map(i => i.key)), x.until);
    const was = new Map(((data?.items as Item[]) || []).map(i => [i.key, i]));
    for (const i of r.items) { i.picture ??= was.get(i.key)?.picture ?? null; i.price ??= was.get(i.key)?.price ?? null; }
    await admin.from("finder_shops").upsert({ business_id: x.business, site: host, shop: r.shop, items: r.items.slice(0, 600), read_at: new Date().toISOString() }, { onConflict: "business_id,site" });
    return { shop: r.shop, items: r.items };
}
/** Is something of ours called the same? By the names only. */
function oursLike(own: Own[]) {
    const bags = own.filter(o => o.active).map(o => ({ o, bag: wordsOf(o.name, o.seen?.ar, o.seen?.en) })), rare = rarity(bags.map(b => b.bag));
    // Names only: one that costs three times the other is another thing, and prices are compared only where the names really meet.
    return (name: string, price: number | null) => {
        const bag = wordsOf(name), top = bags.map(b => ({ o: b.o, s: alike(bag, b.bag, rare) })).sort((m, n2) => n2.s - m.s)[0];
        if (!top || top.s < 0.3) return null;
        const times = price && top.o.price ? Math.max(price / top.o.price, top.o.price / price) : 1;
        return times >= 3 ? null : { own: top.o, sure: top.s >= 0.5 && times <= 2.2 };
    };
}
/** What the named competitors ask for a thing called the same. Their stores as last read; one that was never read is read now, if it answers in time. */
async function rivalNear(x: Bench): Promise<(name: string, cost: number | null, price: number | null) => Found["rival"]> {
    const { data } = await admin.from("finder_shops").select("site, items, read_at").eq("business_id", x.business).eq("named", true).limit(6);
    const items = (await Promise.all((data || []).map(async s => {
        const kept = (s.items || []) as Item[], age = s.read_at ? Date.now() - Date.parse(s.read_at) : Infinity;
        let now: Item[] | null = kept;
        if (age > (kept.length ? 7 * DAY : HALF_DAY)) {
            now = await Promise.race([shelf(x, s.site).then(r => r.items).catch(() => null), new Promise<null>(ok => setTimeout(() => ok(null), 12_000))]);
            // One that is closed to reading, or slow, does not hold up every question: again in half a day.
            if (!now) { await admin.from("finder_shops").update({ read_at: new Date().toISOString() }).eq("business_id", x.business).eq("site", s.site).is("items", null); now = kept; }
        }
        return now.map(i => ({ site: s.site as string, i, bag: wordsOf(i.name) }));
    }))).flat(), rare = rarity(items.map(i => i.bag));
    return (name, cost, price) => {
        const bag = wordsOf(name), best = items.map(o => ({ o, s: alike(bag, o.bag, rare) })).filter(o => o.s >= 0.5).sort((m, q) => q.s - m.s)[0]?.o;
        // One sold for less than the supplier asks, or for four times our price, is another thing.
        return !best || (best.i.price && ((cost && best.i.price < cost) || (price && best.i.price > price * 4))) ? null : { site: best.site, price: best.i.price, url: best.i.url };
    };
}
async function competitorStore(x: Bench, a: Args): Promise<string> {
    const host = (await publicHost(String(a.site || ""))).replace(/^www\./, ""), w = list(a.words), fit = fits(w), read = await shelf(x, host), { own } = await knowing(x.business), like = oursLike(own);
    let items = [...read.items].sort((m, n2) => a.sort === "newest" ? (m.newest ?? 999) - (n2.newest ?? 999) : (m.rank ?? 999) - (n2.rank ?? 999));
    if (w.length) {
        items = items.filter(i => fit(i.name) >= 0.6);
        // Beyond its best hundred the store is asked itself.
        if (read.shop === "woocommerce" && items.length < 8) for (const i of (await Promise.all(w.slice(0, 2).map(q => searchWoo(host, q).catch(() => [] as Item[])))).flat()) if (!items.some(o => o.key === i.key)) items.push(i);
    }
    const chosen = items.filter(i => !a.not_ours || !like(i.name, i.price)).slice(0, 24).map(i => ({ i }));
    // Shopify's list has no prices: they are on the pages, read for the first of them.
    await many(chosen.filter(c => c.i.price === null), 6, async c => { if (Date.now() < x.until) c.i.price = await priceAt(c.i.url).catch(() => null); });
    const found = chosen.map(({ i }) => ({ i, near: like(i.name, i.price) })).map(({ i, near }) => ({ i, o: near?.own, sure: near?.sure })).map(({ i, o, sure }) => put(x, {
        kind: "rival", name: i.name.slice(0, 90), picture: i.picture, link: i.url, from: host, price: i.price, was: i.was, ours: o ? tagOf(o) : null,
        facts: [i.rank ? read.shop === "shopify" ? "في واجهة متجرهم" : `رقم ${i.rank} في الأكتر مبيعًا عندهم` : "", i.newest && i.newest <= 10 ? "من أحدث ما نزّلوه" : "", sure && o?.price && i.price ? i.price < o.price * 0.97 ? `أرخص من سعرك بـ ${egp(o.price - i.price)} ج` : i.price > o.price * 1.03 ? `أغلى من سعرك بـ ${egp(i.price - o.price)} ج` : "نفس سعرك تقريبًا" : ""].filter(Boolean),
    }));
    if (!w.length) x.list.push(...found.slice(0, 10).map(f => f.id));
    return said(found, `${read.items.length} products of ${host} were read (${read.shop}). «عندنا شبهه» is a guess from the names.`);
}

async function openPage(x: Bench, a: Args): Promise<string> {
    const url = String(a.url || ""), host = await publicHost(url);
    if (!/^https:\/\//i.test(url)) return "Only https links.";
    const p = await pageOf(url);
    return p ? said([put(x, { kind: "rival", name: p.name.slice(0, 90), picture: p.picture, link: url, from: host.replace(/^www\./, ""), price: p.price, was: p.was, facts: [], ours: null })]) : "The page has no product on it.";
}

/** Jumia and the named stores, the nearest names first. */
async function marketPrices(x: Bench, a: Args): Promise<string> {
    const said1 = [...list(a.words).slice(0, 2), String(a.en || "").trim().slice(0, 50)].filter(Boolean), one = x.sight && (!said1.length || fits(said1)(x.sight.name, x.sight.en, ...(x.sight.names || [])) > 0) ? x.sight : null;
    // A code is not a name anybody else sells it by; and a thing has more names than one.
    const code = mentioned((await knowing(x.business)).own, said1.join(" "), 1)[0], coded = !!code && said1.some(q => /^[A-Za-z]{1,4}\s?\d{1,4}$/.test(q.trim())), w = [...new Set([...(coded ? [code.seen?.ar || shortName(code), code.seen?.en || ""] : said1.filter(q => !/^[A-Za-z]{1,4}\s?\d{1,4}$/.test(q.trim()))), ...(one ? [one.name, one.en || "", ...(one.names || []).slice(0, 2)] : [])].filter(Boolean))].slice(0, 5);
    if (!w.length) return "Give words to search for.";
    const { data } = await admin.from("finder_shops").select("site").eq("business_id", x.business).eq("named", true).limit(12), fit = fits(w), { own } = await knowing(x.business), like = oursLike(own);
    const [jumia, ...stores] = await Promise.all([
        Promise.all(w.map(onJumia)).then(l => [...new Map(l.flat().map(p => [p.url, p])).values()].filter(p => fit(p.name) >= 0.7).sort((m, q) => q.rated - m.rated).slice(0, 10)),
        ...(x.set.sources.stores ? data || [] : []).map(async s => ({ site: s.site as string, items: await Promise.race([shelf(x, s.site).then(r => r.items).catch(() => [] as Item[]), new Promise<Item[]>(ok => setTimeout(() => ok([]), 14_000))]) })),
    ]);
    const near = stores.flatMap(s => s.items.filter(i => fit(i.name) >= 0.6).slice(0, 5).map(i => ({ site: s.site, i })));
    await many(near.filter(n2 => n2.i.price === null), 6, async n2 => { if (Date.now() < x.until) n2.i.price = await priceAt(n2.i.url).catch(() => null); });
    const tag = (name: string, price: number | null) => { const o = like(name, price)?.own; return o ? tagOf(o) : null; };
    const found = [
        ...near.map(({ site, i }) => put(x, { kind: "rival", name: i.name.slice(0, 90), picture: i.picture, link: i.url, from: site, price: i.price, was: i.was, ours: tag(i.name, i.price), facts: [i.rank ? `رقم ${i.rank} في الأكتر مبيعًا عندهم` : ""].filter(Boolean) })),
        ...jumia.map(p => put(x, { kind: "rival", name: p.name.slice(0, 90), picture: p.picture, link: p.url, from: "جوميا", price: p.price, was: p.was, ours: tag(p.name, p.price), facts: [p.rated ? `${p.rated} قيّموه` : ""].filter(Boolean) })),
    ];
    const prices = found.map(f => f.price).filter((p): p is number => !!p).sort((m, q) => m - q);
    return said(found, `${prices.length ? `Prices from ${prices[0]} to ${prices.at(-1)}, the middle one ${prices[Math.floor(prices.length / 2)]}.` : ""} Read: Jumia${stores.length ? `, ${stores.map(s => s.site).join(", ")}` : ""}.`);
}

const views = (n2: number | null | undefined) => n2 ? n2 >= 1e6 ? `${(n2 / 1e6).toFixed(1)}M views` : n2 >= 1000 ? `${Math.round(n2 / 1000)}K views` : `${n2} views` : "";
async function trending(x: Bench, a: Args): Promise<string> {
    const subject = String(a.subject || "").trim().slice(0, 80), all = subject ? await trendingVideos(subject) : [];
    if (!all) throw new Error("ماردّش");
    const found = all.map(v => put(x, { kind: "idea", name: v.title || subject, en: null, picture: v.thumb || null, link: v.url, from: SITE_NAME[v.site], price: null, videos: [v], facts: [v.views ? `${egp(v.views)} مشاهدة` : ""].filter(Boolean), ours: null }));
    return `${found.map((f, i) => `${f.id} | ${all[i].title} | ${all[i].site} | ${views(all[i].views)}`).join("\n") || "Nothing found."}\nThese are videos, not products to buy: say what thing each shows, and look for the best of them at the suppliers.`;
}
const SITE_NAME = { tiktok: "تيك توك", instagram: "إنستجرام" };

/** One of our own products by its code: from what the finder read of them, else from the products themselves. */
async function byCode(x: Bench, code: string): Promise<{ f: Found; own: Photo[] } | null> {
    const c = code.trim().replace(/^#/, "").slice(0, 40), same = (s: string) => s.trim().toLowerCase() === c.toLowerCase();
    if (!c) return null;
    const [{ own }, { data }] = await Promise.all([knowing(x.business), admin.from("variants").select("sku, sale_price, products!inner(id, name, image_url, archived)").eq("business_id", x.business).ilike("sku", c.replace(/[%_\\]/g, "\\$&")).limit(20)]);
    const o = own.find(w => w.skus.some(same)), rows = (data || []) as unknown as { sku: string; sale_price: number | null; products: { id: string; name: string; image_url: string | null; archived: boolean | null } }[], row = rows.find(r => !r.products.archived) || rows[0];
    if (!o && !row) return null;
    const pics = [...new Set([o?.image, row?.products.image_url])].filter((u): u is string => !!u && /^https:/.test(u)), id = o?.productId || row?.products.id;
    const f = put(x, { kind: "ours", name: o ? shortName(o) : row.products.name.split("|")[0].trim(), en: o?.seen?.en || null, picture: pics[0] || null, link: id ? `/products/${id}` : null, from: "متجرك", price: o?.price ?? (Number(row?.sale_price) || null), facts: [c.toUpperCase()], ours: null });
    return { f, own: pics.map(url => ({ url, page: f.link || url, site: "عندك", title: f.name })) };
}
const DROP_SCHEMA = { type: "object", additionalProperties: false, required: ["wrong"], properties: { wrong: { type: "array", items: { type: "integer" } } } };
/**
 * The same words can still name another thing («my first jar of pickles» is a joke, not a pickle jar with a strainer). One question
 * reads the titles of all these products together and drops what does not show the product. Nobody free to read: they stay.
 */
export async function sieve(spend: Spend, l: Found[]): Promise<void> {
    const rows = l.flatMap(f => (f.videos || []).map(v => ({ f, v }))).slice(0, 80);
    if (!rows.length) return;
    let n = 0;
    const text = l.filter(f => f.videos?.length).map(f => `PRODUCT: ${f.name}${f.en ? ` (${f.en})` : ""}\n${rows.filter(r => r.f === f).map(r => `${++n}. ${r.v.title.replace(/\s+/g, " ").slice(0, 100)}`).join("\n")}`).join("\n\n");
    const order = l.filter(f => f.videos?.length).flatMap(f => rows.filter(r => r.f === f));
    const ask = () => spend.ask<{ wrong: number[] }>(JUDGE, `Titles of short videos found for products of a home goods shop, in any language. For each product, which titles are NOT about that kind of product: another thing, food or a recipe with nothing about the tool, a joke, a song, a shop's general talk? A review, an advert, an unboxing or a use of this product or one very like it is right. When a title says too little to know, leave it. wrong: the numbers of the titles that are not about it, and only those.`, text, [], DROP_SCHEMA, { maxTokens: 500 }).catch(() => null);
    const j = await ask() ?? (spend.over ? null : await new Promise(ok => setTimeout(ok, 2500)).then(ask));
    if (!j || !Array.isArray(j.wrong)) return;
    const out = new Set(j.wrong.map(i => order[i - 1]?.v));
    for (const f of l) if (f.videos) f.videos = f.videos.filter(v => !out.has(v));
}
/** Its videos and pictures, each looked for once and kept with it. */
export async function mediaOf(x: Pick<Bench, "business" | "set">, f: Found, want: { videos: boolean; pictures: boolean; /** Somebody asked for them: Instagram itself is asked too. */ deep?: boolean }, own: Photo[] = []): Promise<boolean> {
    const [v, p] = await Promise.all([
        want.videos && (!f.videos || want.deep && !f.reels) && x.set.sources.videos ? videosOf(f.name, f.en, want.deep ? { deep: x.business, most: 24, also: f.also } : { most: 10, also: f.also }) : f.videos,
        want.pictures && !f.photos && x.set.sources.pictures ? Promise.all([picturesOf(f.name, f.en), x.set.sources.suppliers ? supplierPictures(x.business, f.name) : []]).then(([web, near]) => [...own, ...near, ...web].filter((q, i, all) => all.findIndex(o => o.url === q.url) === i).slice(0, 24)) : f.photos,
    ]);
    if (v) { f.videos = v; if (want.deep) f.reels = true; }
    if (p) f.photos = p;
    return (!want.videos || !!f.videos) && (!want.pictures || !!f.photos);
}
/** The same thing in the suppliers' channels: whose picture it is says who has it. */
async function supplierPictures(business: string, name: string): Promise<Photo[]> {
    const { data } = await admin.from("finder_channels").select("username, vendor").eq("business_id", business).eq("enabled", true).limit(40), q = [...wordsOf(name)].slice(0, 2).join(" "), fit = fits([name]);
    if (!q || !data?.length) return [];
    const pages = await many(data as Channel[], 12, async c => toPosts(parsePage(await channelPage(`${c.username}?q=${encodeURIComponent(name.split(" ").slice(0, 2).join(" "))}`)), c).posts);
    return newestOf(pages.flat()).filter(p => p.photos.length && fit(p.text.split("\n").slice(0, 3).join(" ")) >= 0.75).slice(0, 8).map(p => ({ url: p.photos[0], page: p.url, site: p.vendor, title: p.text.split("\n")[0].slice(0, 80) }));
}
async function findMedia(x: Bench, a: Args): Promise<string> {
    // The short names come in any of the three places.
    const said0 = [...(Array.isArray(a.ids) ? a.ids : []), ...list(a.codes), String(a.words || "")].map(v => String(v).trim()).filter(Boolean), is = (v: string) => x.found[v.toUpperCase()], named = [...new Set(said0.map(is).filter((f): f is Found => !!f))].slice(0, 4);
    const codes = list(a.codes).filter(c => !is(c)), w = is(String(a.words || "").trim()) ? "" : String(a.words || "").trim().slice(0, 60), en = String(a.en || "").trim().slice(0, 60) || null;
    // «الغسالة» is a product of ours when the owner says it: its code finds its real name and pictures.
    const { own: shop } = await knowing(x.business), told = !named.length && !codes.length && w ? mentioned(shop, w, 1).filter(o => fits([w])(o.name, o.seen?.ar, o.seen?.en) >= 0.99).flatMap(o => sayCode(o) || []) : [];
    const ours = (await Promise.all([...codes, ...told].map(async c => ({ c, hit: await byCode(x, c) })))), missing = ours.filter(o => !o.hit).map(o => o.c);
    const all = [...named.map(f => ({ f, own: [] as Photo[] })), ...ours.flatMap(o => o.hit ? [o.hit] : [])];
    if (!all.length && x.sight && w && fits([w, en || ""].filter(Boolean))(x.sight.name, x.sight.en) > 0) all.push({ f: x.sight, own: [] });
    if (!all.length && w) all.push({ f: put(x, { kind: "idea", name: w, en, picture: null, link: null, from: "", price: null, facts: [], ours: null }), own: [] });
    if (!all.length) return missing.length ? `We have no product with the code ${missing.join(", ")}. Say so and ask them to check it.` : "Give the products' short names, a code, or words.";
    const want = { videos: a.want !== "pictures", pictures: a.want !== "videos", deep: true };
    if (en && all.length === 1 && !all[0].f.en) all[0].f.en = en;
    await callThem(x.spend, all.map(q => q.f));
    const seen = await Promise.all(all.map(({ f, own }) => mediaOf(x, f, want, own)));
    await sieve(x.spend, all.map(a => a.f));
    const got = await Promise.all(all.map(async ({ f }, i) => {
        const ok = seen[i];
        f.open = true; f.picture ??= f.photos?.[0]?.url || f.videos?.[0]?.thumb || null; x.met.push(f.id);
        return `${lineOf(f)}${f.en ? "" : " | its English name is not known: call again with en for more"} | ${want.videos ? !f.videos ? "its videos could not be searched now: say so, do not say there are none" : `${f.videos.length} videos (${[...new Set((f.videos || []).map(v => v.site))].join(", ") || "none"}), the most watched ${views(Math.max(0, ...(f.videos || []).map(v => v.views || 0))) || "unknown"}` : ""}${want.pictures ? ` | ${f.photos?.length || 0} pictures (${[...new Set((f.photos || []).map(p => p.site))].join(", ") || "none"})` : ""}${ok ? "" : " | part of it did not answer"}`;
    }));
    return `${got.join("\n")}${missing.length ? `\nNo product of ours has the code ${missing.join(", ")}.` : ""}\nAll of them are shown open under your answer, with their links: put these products in items, and write no links.`;
}

/** What is in the picture the owner attached: ours when it is one of ours, else named by a model that sees, else by Google Lens. */
export async function recognise(x: Bench, url: string): Promise<Found | null> {
    const picture = await openPicture(url), print = picture && await fingerprint(picture), sheet = picture && await sheetOf([picture], 480), { own } = await knowing(x.business);
    if (!picture) return null;
    const twin = print && own.filter(o => o.active).find(o => apart(print, o.print) <= 5), seen = twin || !sheet ? null : await x.spend.ask<Seen & Sight>(EYES, `${SEEN_PROMPT}\n\nThis one is a picture the shop's owner sent, with no supplier's text: name the thing itself. ar and en: its plain name, 2 to 4 words, nothing else. looks: what it looks like in at most 20 English words (shape, parts, colour, what is written on it). names: 3 other short names Egyptian suppliers write for such a thing, in Arabic. also: 3 names it goes by in English videos.`, "What is in the picture?", sheet ? [sheet] : [], SIGHT_SCHEMA, { maxTokens: 450, eyes: true }) as (Seen & Sight) | null;
    let o: Own | null = twin || null, ar = seen?.ar || "", en = short(seen?.en || "");
    if (!twin && ar) {
        const others = nearestOf(own.filter(w => w.active))({ seen: { ...seen, niche: "" } as unknown as Seen, prints: print ? [print] : [], text: "" }, { most: 3 });
        await withThumbs(x.business, [others]);
        const { same, kind } = others.length ? await sideBySide(x.spend, { name: `${ar} (${en})`, picture }, others) : { same: null, kind: null };
        o = same ?? kind;
        if (same) ar = shortName(same);
    }
    if (twin) { ar = shortName(twin); en = twin.seen?.en || ""; }
    if (!ar) {
        // No model that sees is free now: Google Lens says what pages call it, and a model that reads makes a name of it.
        const titles = await lensTitles(url).catch(() => [] as string[]), named = titles.length ? await x.spend.ask<{ ar: string; en: string }>(EYES, "These are the titles of web pages that show the same picture. What is the product? ar: its everyday name in Egyptian Arabic, 2 to 4 words, no brand. en: the same in English.", titles.join("\n"), [], NAMED_SCHEMA, { maxTokens: 200 }) : null;
        ar = named?.ar || ""; en = named?.en || "";
    }
    const lines = (v: unknown, re: RegExp) => (Array.isArray(v) ? v : []).map(t => String(t).trim().slice(0, 40)).filter(t => re.test(t)), names = lines(seen?.names, /[ء-ي]{3}/).slice(0, 4), also = lines(seen?.also, /^[A-Za-z0-9 -]{4,}$/).slice(0, 3);
    return ar ? put(x, { kind: o && (twin || o.name.startsWith(ar)) ? "ours" : "idea", name: ar, en: en || null, picture: url, link: o?.productId ? `/products/${o.productId}` : null, from: "الصورة اللي بعتها", price: null, facts: [], ours: o ? tagOf(o) : null, ...(seen?.looks ? { looks: String(seen.looks).slice(0, 200) } : {}), ...(names.length ? { names } : {}), ...(also.length ? { also } : {}) }) : null;
}
interface Sight { looks?: string; names?: string[]; also?: string[] }
/** A name, not the whole description the model may give in its place. */
const short = (en: string) => en.split(/\s+(?:with|sold|for|featuring|including|that|in a|on a)\s+|[,;(]/i)[0].split(/\s+/).slice(0, 5).join(" ").trim();
const SIGHT_SCHEMA = { type: "object", additionalProperties: false, required: ["ar", "en", "looks", "names", "also"], properties: { ar: { type: "string" }, en: { type: "string" }, looks: { type: "string" }, names: { type: "array", maxItems: 4, items: { type: "string" } }, also: { type: "array", maxItems: 3, items: { type: "string" } } } };
const NAMED_SCHEMA = { type: "object", additionalProperties: false, required: ["ar", "en"], properties: { ar: { type: "string" }, en: { type: "string" } } };

/** Starts a reading of the ad library; its answer is collected by a later step (adsBack). */
async function adLibrary(x: Bench, a: Args, call: string): Promise<string | AdsWait> {
    const w = list(a.words).slice(0, 2), page = String(a.page || "").trim();
    if (page && !/^https:\/\/(?:www\.|web\.|m\.)?facebook\.com\/[^\s]+$/i.test(page)) return "Give the page's Facebook link, or words.";
    if (!w.length && !page) return "Give words, or a page's link.";
    const most = Math.min(30, await adsToday());
    if (most < 5) return "The month's free allowance for reading ads is used up for today: tell the user, and answer without it.";
    return { run: await startAds(page ? { page } : { words: w }, most), call, words: w, page: !!page, at: Date.now(), most };
}
const DAY = 86_400_000;
/** The ads that came back, a product each; null while it is still reading. */
export async function adsBack(x: Bench, wait: AdsWait): Promise<{ text: string; n: number } | null> {
    const r = await collectAds(wait.run);
    if (r.state === "going") return Date.now() - wait.at > 5 * 60_000 ? { text: "The ad library did not answer in time. Answer without it.", n: 0 } : null;
    if (r.state === "failed" || !r.read) return { text: "No running ads found for that.", n: 0 };
    const daysOf = (since: string) => Math.max(1, Math.round((Date.now() - Date.parse(since)) / DAY)), strong = (days: number, ads: number) => Math.min(days, 60) + ads * 4;
    const groups = [...groupAds(r.ads, l => landingKey(l, null)).values()].map(g => ({ g, days: daysOf(g.since) })).sort((m, n2) => strong(n2.days, n2.g.ads) - strong(m.days, m.g.ads)).slice(0, 14);
    const { own } = await knowing(x.business), like = oursLike(own), found = await many(groups, 6, async ({ g, days }) => {
        const p = Date.now() < x.until ? await publicHost(g.link).then(() => pageOf(g.link)).catch(() => null) : null, name = (p?.name || g.title || g.page).slice(0, 90), o = like(name, p?.price ?? null)?.own;
        return put(x, { kind: "ad", name, picture: p?.picture || g.picture, link: g.link, from: g.page || hostOf(g.link), price: p?.price ?? null, was: p?.was ?? null, ours: o ? tagOf(o) : null, ad: adLink(g.id), facts: ran(days, g.ads) });
    });
    // Many sell in the chat: the ad leads to no page. Those that speak of the thing itself are shown by the page that runs them.
    const linked = new Set(r.ads.filter(a => landingKey(a.link, null)).map(a => a.id)), fit = fits(wait.words), pages = new Map<string, { a: ChatAd; ads: number }>();
    for (const a of r.chats) if (!linked.has(a.id) && (wait.page || fit(a.says) >= 1)) { const was = pages.get(a.page); pages.set(a.page, was ? { a: a.since < was.a.since ? a : was.a, ads: was.ads + a.copies } : { a, ads: a.copies }); }
    for (const { a, ads } of [...pages.values()].sort((m, n2) => strong(daysOf(n2.a.since), n2.ads) - strong(daysOf(m.a.since), m.ads)).slice(0, 8)) {
        found.push(put(x, { kind: "ad", name: lineAbout(a.says, fit) || a.page, picture: a.picture, link: null, from: a.page, price: saidPrice(a.says), ours: null, ad: adLink(a.id), facts: [...ran(daysOf(a.since), ads), "بيبيع في الرسايل، مش من موقع"] }));
    }
    return { text: said(found, `${r.read} running ads were read.`), n: found.length };
}
/** The price an ad names for the thing: not a discount, a deposit or the shipping. */
export function saidPrice(says: string): number | null {
    for (const m of plain(says).matchAll(/(?:^| )((?:\S+ ){0,3})(\d{2,5}) (?:جنيه|جنيها|ج|جم|egp|le)(?= |$)/g)) if (/(?:^| )(?:ب|سعر\S*|السعر|بس|فقط|بدل) $/.test(` ${m[1]}`) && !/خصم|وفر|توفير|شحن|مقدم|قسط|عربون|بدل/.test(m[1])) return numOf(m[2]);
    return null;
}
/** The line of an ad that names the thing, else its first. */
function lineAbout(says: string, fit: ReturnType<typeof fits>): string {
    const lines = says.split("\n").map(l => l.replace(/[_#]/g, " ").replace(/[^\p{L}\p{N}\s.,،!?؟-]/gu, "").replace(/\s+/g, " ").trim()).filter(l => l.length > 8);
    return (lines.find(l => fit(l) >= 1) || lines[0] || "").slice(0, 80);
}
const ran = (days: number, ads: number) => [`${ads > 1 ? `${ads} إعلانات، أقدمهم` : "إعلانه شغال"} من ${days === 1 ? "يوم" : days === 2 ? "يومين" : days <= 10 ? `${days} أيام` : `${days} يوم`}`, days >= 21 ? "بقاله كتير شغال: غالبًا بيكسب" : ""].filter(Boolean);

// --------------------------------------------------------------------------- what it changes

async function decide(x: Bench, a: Args, by: string): Promise<string> {
    const f = x.found[String(a.id || "").toUpperCase()], to = String(a.to || "");
    if (!f?.productId) return "Only products of kind rated can be moved.";
    if (!["try", "later", "no"].includes(to)) return "Unknown list.";
    const now = new Date();
    const { data, error } = await admin.from("finder_products").update({ status: to, status_by: by, status_at: now.toISOString(), later_until: to === "later" ? new Date(now.getTime() + 30 * DAY).toISOString() : null, updated_at: now.toISOString() }).eq("business_id", x.business).eq("id", f.productId).neq("status", "made").select("id");
    return error || !data?.length ? "It was not moved." : `Done: ${f.name} moved.`;
}
async function followStore(x: Bench, a: Args): Promise<string> {
    const host = (a.on === false ? hostOf(String(a.site || "")) : await publicHost(String(a.site || ""))).replace(/^www\./, "");
    const { error } = await admin.from("finder_shops").upsert({ business_id: x.business, site: host, named: a.on !== false }, { onConflict: "business_id,site" });
    return error ? "It was not saved." : `Done: ${host} ${a.on === false ? "removed from" : "added to"} the named competitors.`;
}

/** A supplier's public channel, read from now on. */
export async function followSupplier(b: string, link: unknown, name: unknown): Promise<{ vendor: string; posts: number } | { error: string }> {
    const raw = String(link || "").trim(), username = raw.replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?/i, "").replace(/^@/, "").split(/[/?#\s]/)[0];
    if (/^\+|joinchat/i.test(username)) return { error: "ده لينك دعوة لقناة خاصة، والسيستم بيقرا القنوات المفتوحة بس." };
    if (!/^[A-Za-z][A-Za-z0-9_]{3,40}$/.test(username)) return { error: "ابعت لينك القناة نفسه، زي t.me/dala3elbeiit" };
    const html = await channelPage(username), page = parsePage(html);
    if (!page.length) return { error: "القناة دي مش مفتوحة للعرض العام، أو الاسم غلط." };
    const title = (html.match(/<meta property="og:title" content="([^"]{1,80})"/)?.[1] || "").replace(/&[a-z#0-9]+;/gi, " ").trim(), vendor = String(name || "").trim().slice(0, 60) || title || username;
    const { error } = await admin.from("finder_channels").upsert({ business_id: b, username, vendor, enabled: true }, { onConflict: "business_id,username" });
    return error ? { error: "القناة ماتحفظتش. جرّب تاني." } : { vendor, posts: page.length };
}
/** Written into the settings, where the owner sees it and can take it off. */
export async function keepNote(b: string, note: string, by: string, forget = false): Promise<AskSettings | null> {
    const { data } = await admin.from("assistant_settings").select("settings").eq("business_id", b).maybeSingle(), set = askSettingsOf(data?.settings), line = note.replace(/\s+/g, " ").trim().slice(0, 200), word = neverWord(line);
    if (!line) return null;
    const fit = fits([line]), was = set.notes.filter(q => plain(q) === plain(line) || fit(q) >= 0.7);
    set.notes = forget ? set.notes.filter(q => !was.includes(q)) : was.length ? set.notes : [...set.notes, line].slice(-40);
    if (word) set.avoid = forget ? set.avoid.filter(q => plain(q) !== word) : [...new Set([...set.avoid, word])].slice(0, 60);
    const { error } = await admin.from("assistant_settings").upsert({ business_id: b, settings: { ...(data?.settings as object | null), ...set }, updated_by: by, updated_at: new Date().toISOString() });
    return error ? null : set;
}

/** «نجرّبه» on a supplier's post found here: it becomes a product of «منتجات جديدة», with its own copies of the pictures. */
export async function saveFound(b: string, f: Found, by: string): Promise<string | { error: string }> {
    const h = f.hold;
    if (!h) return { error: "ده مش منتج مورد." };
    const know = await knowing(b), r = rate({ seen: h.seen, offers: h.offers, times: 1, coverOnly: h.cover, like: h.like }, know), now = new Date().toISOString();
    const { data, error } = await admin.from("finder_products").insert({
        business_id: b, name: h.seen.ar, name_en: h.seen.en, niche: h.seen.niche, seen: h.seen, prints: h.prints, offers: h.offers, cost: r.money?.cost ?? null, price: r.money?.price ?? null, rating: r.rating, section: r.section,
        detail: { cover: h.cover, text: h.text, like: h.like, ...detailOf(r) }, status: "try", status_by: by, status_at: now, first_at: h.offers[0]?.at || now, last_at: h.offers[0]?.at || now,
    }).select("id").single();
    if (error) return { error: error.message };
    const photos: string[] = [], bucket = admin.storage.from("new-products");
    for (const [i, url] of h.photos.entries()) {
        const pic = await openPicture(url), small = pic && await smallCopy(pic), path = `${b}/${data.id}/${i + 1}.webp`;
        if (small && !(await bucket.upload(path, small, { contentType: "image/webp", cacheControl: "31536000", upsert: true })).error) photos.push(bucket.getPublicUrl(path).data.publicUrl);
    }
    if (photos.length) await admin.from("finder_products").update({ photos }).eq("id", data.id);
    return data.id as string;
}

// ---------------------------------------------------------------------------

/** What the page says while a tool works. */
export function sayOf(name: string, a: Args, found: Record<string, Found>): string {
    const w = list(a.words);
    const who = a.supplier ? String(a.supplier).slice(0, 30) : "";
    if (name === "new_from_suppliers") { const h = numOf(a.hours) ?? 168; if (a.left_out) return "بيجيب اللي قواعدك مستبعداه"; return `بيقرا اللي نزل عند ${who || "الموردين"} ${h <= 24 ? "النهارده" : h <= 48 ? "آخر يومين" : h <= 240 ? `آخر ${Math.round(h / 24)} أيام` : `آخر ${Math.round(h / 24)} يوم`} وبيقيّمه`; }
    if (name === "find_media") { const c = list(a.codes), what = a.want === "videos" ? "فيديوهات" : a.want === "pictures" ? "صور" : "فيديوهات وصور"; return `بيجيب ${what}${c.length ? ` لـ ${c.join(" و")}` : a.words ? ` لـ «${String(a.words).slice(0, 40)}»` : ""}`; }
    if (name === "trending_videos") return `بيشوف أكتر حاجة الناس بتتفرج عليها: «${String(a.subject || "").slice(0, 50)}»`;
    if (name === "market_prices") return `بيشوف سعر ${quoted(w)} في السوق`;
    if (name === "rated_products") return w.length ? `بيدوّر على ${quoted(w)} في المنتجات المتقيّمة` : "بيبص على المنتجات المتقيّمة";
    if (name === "search_suppliers") return `بيدوّر في صور الموردين على ${w.length ? quoted(w.slice(0, 2)) : `«${found[String(a.id || "").toUpperCase()]?.name || "المنتج"}»`} ${who ? `عند ${who}` : ""}`.trim();
    if (name === "our_products") return w.length ? `بيشوف ${quoted(w)} عندك` : "بيراجع منتجاتك";
    if (name === "competitor_store") return `بيقرا متجر ${hostOf(String(a.site || "")) || "المنافس"}${w.length ? `، وبيدوّر على ${quoted(w)}` : ""}`;
    if (name === "ad_library") return `بيقرا مكتبة إعلانات فيسبوك${w.length ? ` عن ${quoted(w)}` : ""} (من دقيقة لأربعة)`;
    if (name === "open_page") return `بيفتح صفحة من ${hostOf(String(a.url || "")) || "النت"}`;
    if (name === "my_ads") return "بيراجع إعلاناتك";
    if (name === "edit_page") return `بيفتح صفحة ${String(a.code || "المنتج").slice(0, 20)}`;
    if (name.startsWith("launch_")) return name === "launch_start" ? "بيبدأ إطلاق المنتج" : "بينفّذ في لوحة الإطلاق";
    if (name === "decide") return `بينقل «${found[String(a.id || "").toUpperCase()]?.name || "المنتج"}»`;
    if (name === "follow_supplier") return `بيضيف قناة ${String(a.name || a.channel || "").slice(0, 40)}`;
    if (name === "remember") return a.forget ? "بيشيل ملاحظة" : "بيحفظ ملاحظتك";
    if (name === "follow_store") return `${a.on === false ? "بيشيل" : "بيضيف"} ${hostOf(String(a.site || ""))} ${a.on === false ? "من" : "لـ"} المنافسين`;
    return "بيشتغل";
}
const SEARCHES = new Set(["new_from_suppliers", "find_media", "trending_videos", "market_prices", "rated_products", "search_suppliers", "our_products", "competitor_store", "open_page"]);

/** Does one thing the model asked for. A failure is told to it, and shown: it never stops the answer. */
export async function doTool(x: Bench, name: string, a: Args, call: string, by: string): Promise<{ text: string; n: number | null; error?: string; wait?: AdsWait }> {
    try {
        if (name === "ad_library") { const r = await adLibrary(x, a, call); return typeof r === "string" ? { text: r, n: 0 } : { text: "", n: null, wait: r }; }
        const text = name === "new_from_suppliers" ? await newFromSuppliers(x, a) : name === "find_media" ? await findMedia(x, a) : name === "trending_videos" ? await trending(x, a) : name === "market_prices" ? await marketPrices(x, a) : name === "rated_products" ? await ratedProducts(x, a) : name === "search_suppliers" ? await searchSuppliers(x, a) : name === "our_products" ? await ourProducts(x, a) : name === "competitor_store" ? await competitorStore(x, a)
            : name === "open_page" ? await openPage(x, a) : name === "decide" ? await decide(x, a, by) : name === "follow_store" ? await followStore(x, a) : name === "follow_supplier" ? await followSupplier(x.business, a.channel, a.name).then(r => "error" in r ? `It was not added: ${r.error}` : `Done: ${r.vendor} is read from now on (${r.posts} posts on its last page). new_from_suppliers with its name shows what it has.`)
            : name === "edit_page" ? await editPage(x, a, by)
            : name === "remember" ? await keepNote(x.business, String(a.note || ""), by, a.forget === true).then(r => { if (r) x.set = r; return r ? a.forget ? "Taken off." : "Kept for every chat from now on." : "It was not saved."; }) : name === "my_ads" ? await myAds(x, a, by) : name.startsWith("launch_") ? await launching(x, name, a, by) : "There is no such tool.";
        const got = text.split("\n").filter(l => /^[SCAOV]\d+ \|/.test(l)).length;
        return { text, n: SEARCHES.has(name) ? got : null };
    } catch (e) {
        const why = e instanceof Closed ? e.message : e instanceof Error ? e.message : String(e);
        return { text: `It failed: ${why.slice(0, 160)}. Try another way, or say so.`, n: null, error: e instanceof Closed ? "المتجر ده قافل القراية على السيستم" : /aborted|timeout/i.test(why) ? "اتأخر في الرد" : /[ء-ي]/.test(why) ? why.slice(0, 120) : "ماردّش" };
    }
}
