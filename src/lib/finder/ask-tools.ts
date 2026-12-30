import { LOOKS, THEMES, type Look, type Theme } from "@/lib/launch/types";
import { adsSaid } from "@/lib/ads/chat";
import type { AdsCard } from "@/lib/ads/spoken";
import dns from "dns/promises";
import { isIP } from "net";
import type { ToolDef } from "@/lib/ai/openrouter";
import { decided, launchIn, obey, startLaunch, sumsOf } from "@/lib/launch/orders";
import { admin } from "@/lib/whatsapp/server";
import { adLink, adsReady, adsToday, collectAds, groupAds, startAds, type ChatAd } from "./adlib";
import { lensTitles } from "./allowance";
import { EYES, JUDGE, sideBySide, type Spend } from "./ask";
import type { AskSettings } from "./ask-settings";
import { SEEN_PROMPT, SEEN_SCHEMA } from "./look";
import { onJumia, picturesOf, trendingVideos, videosOf } from "./media";
import { NICHES, type Niche, type Seen } from "./niches";
import { nearestOf, shortName, tagOf, withThumbs } from "./own";
import { apart, fingerprint, openPicture, sheetOf, smallCopy } from "./photos";
import { egp, rate, WON, type Like, type Offer, type Own, type Section } from "./rate";
import { Closed, hostOf, landingKey, pageOf, priceAt, readStore, searchWoo, type Item, type Shop } from "./stores";
import type { Found, Kind, Photo } from "./talk";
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
    /** The owner's own words now, and their chat: what the launch tools need. */ asked?: string; /** All they wrote in this chat. */ told?: string; chat?: string; /** The launch that was spoken of. */ launch?: string; /** The shop's own ads, when they were asked about: counted by rules, and never shown to a model. */ mine?: { text: string; card?: AdsCard } }

const s = (description: string) => ({ type: "string", description }), n = (description: string) => ({ type: "number", description });
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef => ({ type: "function", function: { name, description, parameters: { type: "object", additionalProperties: false, properties, required } } });
const words = { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4 };

export const toolsFor = ({ sources: on, pages }: AskSettings): ToolDef[] => [
    ...(on.suppliers ? [tool("new_from_suppliers", "What the suppliers posted lately, read from their Telegram channels this minute and rated, WITHOUT what is already on the owner's page. The first tool for «what is new», «what did X post today», «everything X has», «find me products» with no kind named. Called again it brings the next ones.", {
        supplier: s("One supplier's name, as in the list. Leave out for all of them."), hours: n("How far back, in hours: today 24 (default), this week 168, at most 336"), max_cost: n("Highest supplier price, EGP. ONLY when the owner gave a limit; never your own guess"), niche: { type: "string", enum: Object.keys(NICHES) },
        with_known: { type: "boolean", description: "Also what is already on the owner's page. Only when they ask for absolutely everything." },
    })] : []),
    tool("rated_products", "The products that are ALREADY on the owner's own page, collected and rated in the last weeks. They have seen these. Never for «what is new» or «find me»: only when they ask about their page, their lists, or a decision on one of them.", {
        words: { ...words, description: "Leave out to list all. Otherwise different names of ONE thing, Arabic, as a supplier writes it." }, niche: { type: "string", enum: Object.keys(NICHES), description: Object.entries(NICHES).map(([k, v]) => `${k}=${v}`).join(", ") },
        max_cost: n("Highest supplier price, EGP. ONLY when the owner gave a limit; never your own guess"), min_rating: n("Lowest rating"), carries_ad: { type: "boolean", description: "Only products whose profit pays for their own ad" }, status: { type: "string", enum: ["waiting", "trying", "later", "refused"], description: "Default waiting: not decided yet" }, ramadan: { type: "boolean" }, supplier: s("Only this supplier's"),
    }),
    ...(on.suppliers ? [tool("search_suppliers", "Searches the full history of all the suppliers' Telegram channels for words, looks at the pictures and rates what it finds. Use it for a specific kind of product.", {
        words: { ...words, description: "1 to 3 names of the SAME thing, one or two Arabic words each. The FIRST is what the owner themselves called it, in their own words; the others are what an Egyptian supplier may call that very thing, e.g. [\"جزامة\", \"منظم احذية\"]. Never a different product, never a word you made up" }, max_cost: n("Highest supplier price, EGP. ONLY when the owner gave a limit; never your own guess"), days: n("How far back, default 60"), supplier: s("Only in this supplier's channel"),
    }, ["words"])] : []),
    tool("our_products", "What our own shop sells: name, code, price, and whether it sells well.", { words: { ...words, description: "Leave out to list all" }, sort: { type: "string", enum: ["best", "price"] }, include_stopped: { type: "boolean" } }),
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
    tool("my_ads", "The shop's OWN ads on Facebook and Instagram: how they do and what to do about them, shown to the owner as cards with buttons. For any question about our own campaigns, ad spend, budgets, creatives, who buys from our ads, where. Not for competitors' ads (ad_library).", {
        about: { type: "string", enum: ["all", "product", "creatives", "who_buys", "where", "changes"], description: "all = the whole picture and what to do; product = the campaigns of the codes given; creatives = which ads are weak, tired or strong; who_buys = ages and gender; where = governorates; changes = what was changed lately" }, codes: { type: "array", items: { type: "string" }, maxItems: 4, description: "Our products' codes, for «product»" },
    }, ["about"]),
    tool("follow_store", "Adds a store to the user's named competitors, or takes it off. ONLY when the user's own last message asks for it.", { site: s("Its domain"), on: { type: "boolean" } }, ["site", "on"]),
];
/** The way it ends. */
export const ANSWER = tool("answer", "The final answer. Always end with this.", {
    text: s("The answer in simple Egyptian Arabic. After a search: 2 short sentences, 35 words at most: the result, then the one thing to watch out for. NEVER list the products in it: each has a card under it with its name, price and rating, and your «why». When they asked you to write, plan, explain or compare: the whole of it, well laid out, with «- » lists and **bold** titles, each on a line of its own. A store is called by its domain. No tables, no links, no short names like S3: the products are shown as cards under it."),
    items: { type: "array", maxItems: 24, description: "The products to show, the best first, by their short names: every one that fits what was asked, usually 6 to 15, and every one the text speaks of, competitors' and suppliers' alike. Not the ones that do not fit. Empty when no products were asked for.", items: { type: "object", additionalProperties: false, required: ["id", "why"], properties: { id: { type: "string" }, why: s("Why this one, for this question, in at most 12 Egyptian Arabic words. Not its price: the card has it.") } } },
    next: { type: "array", maxItems: 3, items: { type: "string" }, description: "Up to 3 useful next requests, in the user's voice, at most 9 words each" },
}, ["text", "items", "next"]);

// ---------------------------------------------------------------------------

type Args = Record<string, unknown>;
const SAME = "عندك هو نفسه";
/** For the model, in its own words. */
const SOLD = "WE ALREADY SELL THIS VERY ITEM";
const list = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).map(x => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, 4);
const numOf = (v: unknown) => { const x = Number(v); return v !== null && v !== undefined && Number.isFinite(x) && x > 0 ? x : null; };
const quoted = (w: string[]) => w.map(x => `«${x}»`).join(" أو ");

let kept: { b: string; at: number; know: Know } | null = null;
/** What the shop's own numbers say, kept five minutes: every step of a question asks for it. */
async function knowing(b: string): Promise<Know> {
    if (!kept || kept.b !== b || Date.now() - kept.at > 5 * 60_000) kept = { b, at: Date.now(), know: await knowledge(b) };
    return kept.know;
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
const since = (at: string) => { const h = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 3_600_000)); return h < 1 ? "just now" : h < 36 ? `${h}h ago` : `${Math.round(h / 24)} days ago`; };
/** One line for the model. */
const lineOf = (f: Found) => [f.id, f.name, f.from, f.cost ? `supplier price ${f.cost}` : f.kind === "rated" || f.kind === "post" ? "supplier price not written" : null, f.price ? `${f.kind === "rated" || f.kind === "post" ? "suggested price" : "price"} ${f.price}` : null,
    f.rating !== undefined ? `rating ${f.rating}` : null, f.keep !== undefined && f.keep !== null ? f.keep > 0 ? "its profit pays for an ad" : "its profit is too small to pay for an ad" : null, f.ours ? `we have: ${f.ours}` : null, f.rival ? `something like it at ${f.rival.site}${f.rival.price ? ` for ${f.rival.price}` : ""}` : null, f.at ? `posted ${since(f.at)}` : null, f.known ? "ALREADY ON THE OWNER'S PAGE" : null, ...told(f)].filter(Boolean).join(" | ");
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

/** Asked by the model, answered by rules: the numbers go to the owner's page and not to it. */
async function myAds(x: Bench, a: Args, by: string): Promise<string> {
    const codes = (Array.isArray(a.codes) ? a.codes : []).map(c => String(c).trim().toUpperCase()).filter(c => /^[A-Z]{1,4}\d{1,4}$/.test(c)).slice(0, 4), asked: Record<string, string> = { creatives: "أنهي كرييتف ضعيف", who_buys: "مين بيشتري من الإعلانات", where: "أنهي محافظة ضعيفة في الإعلانات", changes: "إيه اللي اتغير في الإعلانات" };
    const r = await adsSaid(x.business, by, codes.length ? `إعلانات ${codes.join(" و")} عاملة إيه` : asked[String(a.about)] || "حلل الإعلانات", { card: null }, null);
    if (!r) return "There is nothing to show of our ads for that.";
    x.mine = { text: r.text, ...(r.ads ? { card: r.ads } : {}) };
    return "The analysis is shown to the owner now, with its numbers and buttons. You do not have the numbers: do not guess any. Call answer at once with one short line.";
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

type Row = { id: string; name: string; name_en: string | null; niche: Niche; photo: string | null; offers: Offer[]; cost: number | null; price: number | null; rating: number; section: Section; reasons: string[] | null; doubts: string[] | null; money: { keep: number } | null; season: string | null; like: Like | null; last_at: string };
const fromRow = (r: Row): Omit<Found, "id"> => ({
    kind: "rated", name: r.name, picture: r.photo, link: r.offers?.[0]?.url || null, from: [...new Set((r.offers || []).map(o => o.vendor))].slice(0, 3).join("، "), cost: r.cost === null ? null : Number(r.cost), price: r.price === null ? null : Number(r.price), keep: r.money?.keep ?? null,
    en: r.name_en, at: r.offers?.[0]?.at || r.last_at, known: true, rating: r.rating, section: r.section, productId: r.id, facts: [...(r.reasons || []).slice(0, 2), ...(r.doubts || []).slice(0, 1)], ours: r.like ? r.like.sku || r.like.name.slice(0, 40) : null,
});
const ROW = "id, name, name_en, niche, photo:photos->0, offers, cost, price, rating, section, reasons:detail->reasons, doubts:detail->doubts, money:detail->money, like:detail->like, season:seen->>season, last_at";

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
    return said(rows.map(r => put(x, fromRow(r))), "The owner sees all of these on their page. For what they have not seen: new_from_suppliers, or search_suppliers.");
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
interface Judged { found: Found[]; priceless: number; out: number; /** Dearer than the limit, by name. */ dear: string[]; known: number; none: number }
/** Looks at posts and rates them; one product from two suppliers is one card with both. What a run of the finder saw already is not looked at again. */
async function judge(x: Bench, know: Know, line: Post[], o: { max: number | null; niche?: string; /** Those on the owner's page are only counted. */ fresh?: boolean; /** What the owner's rules leave out is shown as well, with the reason. */ all?: boolean }): Promise<Judged> {
    const [{ data: old }, { data: shown }, rivals] = await Promise.all([
        admin.from("finder_posts").select("key, seen, prints, product_id, own_ref").eq("business_id", x.business).in("key", line.map(p => p.key)),
        admin.from("finder_products").select(`${ROW}, prints`).eq("business_id", x.business).order("last_at", { ascending: false }).limit(500),
        rivalNear(x),
    ]);
    const before = new Map((old || []).map(p => [p.key as string, p as { seen: Seen | null; prints: string[] | null; product_id: string | null; own_ref: string | null }]));
    const page = (shown || []) as unknown as (Row & { prints: string[] | null })[], rated = new Map(page.map(r => [r.id, r])), ours = new Map(know.own.map(w => [w.ref, w]));
    const onPage = (prints: string[]) => page.find(r => (r.prints || []).some(q => prints.some(p => apart(p, q) <= 5))) ?? null;
    let priceless = 0, out = 0, known = 0, none = 0;
    const dear: string[] = [];
    const looked = (await many(line, 12, async (p): Promise<Looked | null> => {
        const was = before.get(p.key), mine = was?.own_ref ? ours.get(was.own_ref) ?? null : null;
        let row: Row | null = was?.product_id ? rated.get(was.product_id) ?? null : null;
        if (row) { if (o.fresh) { known++; return null; } return { p, seen: { ...(was!.seen as Seen) }, picture: null, prints: was!.prints || [], row, mine }; }
        if (was?.seen) return was.seen.product === false ? (none++, null) : { p, seen: was.seen, picture: null, prints: was.prints || [], row: null, mine };
        // Its pictures were posted on their own before it: the page that ends with it has them.
        if (!p.photos.length) p = toPosts(parsePage(await channelPage(`${p.channel}?before=${Number(p.key.split("/")[1]) + 1}`)), { username: p.channel, vendor: p.vendor }).posts.find(q => q.key === p.key) || p;
        const pictures = (await Promise.all(p.photos.slice(0, 2).map(openPicture))).filter((b): b is Buffer => !!b), print = pictures[0] ? await fingerprint(pictures[0]) : null, prints = print && !/^(0+|f+)$/.test(print) ? [print] : [];
        // The same picture as one on the page: that product, posted again or by somebody else.
        row = onPage(prints);
        if (row && o.fresh) { known++; return null; }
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
    const near = nearestOf(know.own.filter(w => w.active)), fresh = groups.filter(g => !g[0].row), beside = fresh.map(g => g[0].picture ? near({ seen: g[0].seen, prints: g[0].prints, text: g[0].p.text }, { most: 3 }) : []);
    await withThumbs(x.business, beside);
    const found: Found[] = groups.filter(g => g[0].row).map(g => put(x, fromRow(g[0].row!)));
    found.push(...(await many(fresh.map((g, i) => ({ g, others: beside[i] })), 12, async ({ g, others }) => {
        const { seen, p, picture, mine } = g[0], gone = outBy(seen, p.text), offers = g.map((l): Offer => ({ vendor: l.p.vendor, url: l.p.url, cost: (l.p as Post & { now?: number | null }).now ?? l.seen.cost, was: l.seen.was ?? null, pack: l.seen.pack, at: l.p.at }));
        if (gone?.sure && !o.all) { out++; return null; }
        const { same, kind } = mine ? { same: mine, kind: null } : picture && others.length && !gone && Date.now() < x.until ? await sideBySide(x.spend, { name: `${seen.ar} (${seen.en})`, picture }, others) : { same: null, kind: null };
        const like = (w: Own | null): Like | null => w ? { ref: w.ref, name: shortName(w), sku: w.skus[0] || null, image: w.image, price: w.price, best: w.sold?.best || 0, net: w.sold?.net ?? null } : null;
        const r = rate({ seen, offers, times: 1, coverOnly: p.coverOnly, like: like(same ?? kind) }, know), cost = r.money?.cost ?? null;
        if (!cost) priceless++;
        if (o.max && cost && cost > o.max) { dear.push(`${seen.ar} (${offers[0].vendor}, ${cost})`); return null; }
        return put(x, {
            kind: "post", name: seen.ar, en: seen.en, at: p.at, picture: p.photos[0] || null, link: p.url, from: [...new Set(offers.map(q => q.vendor))].join("، "), cost, price: r.money?.price ?? null, keep: r.money?.keep ?? null, rating: gone?.sure ? Math.min(r.rating, 20) : r.rating, section: gone?.sure ? "rest" : r.section,
            rival: rivals(seen.ar, cost, r.money?.price ?? null),
            facts: [...(same ? [SAME] : []), ...(gone ? [gone.sure ? `مستبعد: ${gone.why}` : `ممكن ما ينفعش: ${gone.why}`] : []), ...(gone?.sure ? [] : [...r.reasons.slice(0, 2), ...r.doubts.slice(0, 1)])], ours: same || kind ? tagOf((same || kind)!) : null,
            hold: { seen, offers, like: like(same ?? kind), text: p.text.slice(0, 700), photos: p.photos.slice(0, 4), prints: g.flatMap(l => l.prints).slice(0, 4), cover: p.coverOnly },
        });
    })).filter((f): f is Found => !!f));
    // A Shopify store's list has no prices: they are on the pages.
    await many(found.filter(f => f.rival && f.rival.price === null).slice(0, 10), 10, async f => {
        const price = Date.now() < x.until ? await priceAt(f.rival!.url).catch(() => null) : null;
        f.rival = price && f.cost && price < f.cost ? null : { ...f.rival!, price };
    });
    // What the owner's settings leave out.
    const never = x.set.avoid.map(plain).filter(Boolean), few = x.set.min_rating;
    for (let i = found.length - 1; i >= 0; i--) if ((few && !found[i].known && (found[i].rating ?? 100) < few) || never.some(w => ` ${plain(`${found[i].name} ${found[i].hold?.text || ""}`)} `.includes(` ${w}`))) { x.met = x.met.filter(m => m !== found[i].id); found.splice(i, 1); out++; }
    // What is news to the owner first, by rating; then what we sell, what their rules leave out, what is on their page.
    const place = (f: Found) => f.known ? 3 : f.facts.some(t => t.startsWith("مستبعد")) ? 2 : f.facts.includes(SAME) ? 1 : 0;
    found.sort((m, q) => place(m) - place(q) || (q.rating || 0) - (m.rating || 0));
    return { found, priceless, out, dear, known, none };
}
/** The same words from the same supplier are the same product posted again: the newest speaks for them. */
function newestOf(posts: Post[]): Post[] {
    const once = new Map<string, Post>();
    for (const p of [...posts].sort((m, q) => q.at.localeCompare(m.at))) { const k = `${p.channel}:${plain(p.text).replace(/\d+/g, "").slice(0, 60)}`; if (!once.has(k)) once.set(k, p); }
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
/** How many of the newest are looked at in one go; asked again, it brings the next. */
const AT_ONCE = 40;
async function newFromSuppliers(x: Bench, a: Args): Promise<string> {
    const from = await suppliers(x, a.supplier), hours = Math.min(336, Math.max(1, numOf(a.hours) ?? 24)), start = Date.now() - hours * 3_600_000, stop = Math.min(x.until - 18_000, Date.now() + 16_000);
    if (typeof from === "string") return from;
    const [know, read] = await Promise.all([knowing(x.business), Promise.all(from.map(async c => {
        const all = new Map<number, ReturnType<typeof parsePage>[number]>();
        let before = "", whole = false;
        for (let i = 0; i < 40 && Date.now() < stop; i++) {
            const page = parsePage(await channelPage(`${c.username}${before}`));
            if (!page.length) { whole = i > 0; break; }
            for (const m of page) all.set(m.id, m);
            if (Date.parse(page[0].date) < start) { whole = true; break; }
            before = `?before=${page[0].id}`;
        }
        return { c, whole, any: all.size > 0, posts: toPosts([...all.values()].sort((m, q) => m.id - q.id), c).posts.filter(p => Date.parse(p.at) >= start) };
    }))]);
    const posts = newestOf(read.flatMap(r => r.posts)), pictured = posts.filter(p => p.photos.length);
    // Shown in this chat before: not again.
    const had = new Set(Object.values(x.found).filter(f => f.kind === "post").flatMap(f => [f.link, ...(f.hold?.offers || []).map(o => o.url)])), wait = pictured.filter(p => !had.has(p.url));
    // Those on the owner's page are known by their post: they take no place among the ones looked at.
    const { data: old } = await admin.from("finder_posts").select("key, product_id").eq("business_id", x.business).in("key", wait.map(p => p.key).slice(0, 400)), onPage = new Set((old || []).filter(o => o.product_id).map(o => o.key as string));
    const left = a.with_known ? wait : wait.filter(p => !onPage.has(p.key)), line = inTurn(left, AT_ONCE);
    const r = await judge(x, know, line, { max: costOf(x, a), niche: a.niche && String(a.niche) in NICHES ? String(a.niche) : undefined, fresh: !a.with_known, all: true });
    const known = r.known + (a.with_known ? 0 : wait.length - left.length), dead = read.filter(q => !q.any).map(q => q.c.vendor), part = read.filter(q => q.any && !q.whole).map(q => q.c.vendor), days = hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} hours`;
    return said(r.found, [
        `Read just now from ${from.length === 1 ? from[0].vendor : `${from.length} channels`}: ${posts.length} posts in the last ${days} (${read.filter(q => q.posts.length).map(q => `${q.c.vendor} ${q.posts.length}`).join(", ") || "none"}).`,
        known ? `${known} of them are on the owner's page already and were left out.` : "", had.size && pictured.length > wait.length ? `${pictured.length - wait.length} were shown before in this chat.` : "", r.none ? `${r.none} are not one clear product.` : "", r.dear.length ? `${r.dear.length} cost more than the limit: ${r.dear.slice(0, 5).join("; ")}.` : "",
        r.priceless ? `${r.priceless} without a written price.` : "", left.length > line.length ? `${left.length - line.length} MORE were not looked at yet: call it again for the next ones, or tell the user there are more.` : "",
        dead.length ? `Could not be read now: ${dead.join(", ")}.` : "", part.length ? `Read only in part (too many posts): ${part.join(", ")}.` : "", r.found.length || hours > 72 ? "" : "Nothing new in that time: try further back (168 hours) before saying so.",
    ].filter(Boolean).join(" "));
}

// Words that say little by themselves: «حامل», «منظم»…
const WIDE = new Set("مسند منظم حامل ستاند استاند طقم جهاز ماكينه مكنه اداه ادوات شنطه علبه بوكس غطا غطاء مفرش قاعده وحده لعبه صغير كبير خشب خشبي بلاستيك استانلس معدن زجاج كهربائي كهربايي يدوي ذكي متعدد قابل".split(" ").map(w => plain(w)));
async function searchSuppliers(x: Bench, a: Args): Promise<string> {
    const w = list(a.words).slice(0, 3), from = await suppliers(x, a.supplier), start = Date.now() - Math.min(365, numOf(a.days) ?? 60) * 86_400_000;
    if (!w.length) return "Give words to search for.";
    if (typeof from === "string") return from;
    const look = async (words: string[]) => (await many(from.flatMap(c => words.map(q => ({ c, q }))), 14, async ({ c, q }) => toPosts(parsePage(await channelPage(`${c.username}?q=${encodeURIComponent(q)}`)), c).posts)).flat().filter(p => Date.parse(p.at) >= start);
    const [know, first] = await Promise.all([knowing(x.business), look(namesOf(w))]), fit = fits(w), all = new Map(first.map(p => [p.key, p]));
    // Nobody wrote it by that name: those that share its telling word, «كنبة» of «مسند كنبة».
    let near = "";
    if (!all.size) {
        const word = w.flatMap(q => q.trim().split(/\s+/)).map(t => t.replace(/^ال(?=.{3})/, "")).find(t => t.length > 2 && !WIDE.has(plain(t)));
        if (word) { for (const p of await look([word, `ال${word}`])) if (fit(p.text) > 0) all.set(p.key, p); if (all.size) near = ` No supplier wrote the whole name; these only share the word «${word}»: take one only if it really is the thing asked for.`; }
    }
    const head = (p: Post) => fit(p.text.split("\n").slice(0, 2).join(" ")), once = newestOf([...all.values()]), line = inTurn(once.sort((m, q) => head(q) - head(m) || q.at.localeCompare(m.at)), LOOK);
    const r = await judge(x, know, line, { max: costOf(x, a) });
    return said(r.found, `${once.length} posts matched in ${from.length} channels; the ${line.length} nearest were looked at.${near}${r.out ? ` ${r.out} were left out (breakable, a copied brand…).` : ""}${r.dear.length ? ` ${r.dear.length} cost more than the limit of ${costOf(x, a)}: ${r.dear.slice(0, 5).join("; ")}. If one of them is what was asked for, say so with its price.` : ""}${once.length > line.length ? " Another name for the thing, or a narrower one, would bring others." : ""}${r.priceless ? ` ${r.priceless} without a written price.` : ""}`);
}

// --------------------------------------------------------------------------- ours

const sells = (o: Own) => !o.sold ? "new or never sold" : WON(o.sold) ? "sells well" : o.sold.last30 >= 5 ? "sells a little" : "hardly sells";
async function ourProducts(x: Bench, a: Args): Promise<string> {
    const w = list(a.words), fit = fits(w), { own } = await knowing(x.business);
    const rows = own.filter(o => (a.include_stopped || o.active) && (!w.length || fit(o.name, o.seen?.ar, o.seen?.en) >= 0.6)).sort((m, n2) => a.sort === "price" ? (m.price || 0) - (n2.price || 0) : (n2.sold?.last30 || 0) - (m.sold?.last30 || 0)).slice(0, 30);
    const found = rows.map(o => ({ o, f: put(x, { kind: "ours", name: shortName(o), picture: o.image, link: o.productId ? `/products/${o.productId}` : null, from: "متجرك", price: o.price, facts: [o.skus[0] || "", WON(o.sold) ? "بيبيع كويس عندك" : (o.sold?.last30 || 0) >= 5 ? "بيبيع شوية" : "بيعه قليل"].filter(Boolean), ours: null }) }));
    return found.length ? found.map(({ o, f }) => `${f.id} | ${f.name} | ${o.skus.join("/")} | price ${f.price ?? "?"} | ${sells(o)}`).join("\n") : "We have nothing like that.";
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
    return said(found, `${read.items.length} products of ${host} were read (${read.shop}). «we have» is a guess from the names.`);
}

async function openPage(x: Bench, a: Args): Promise<string> {
    const url = String(a.url || ""), host = await publicHost(url);
    if (!/^https:\/\//i.test(url)) return "Only https links.";
    const p = await pageOf(url);
    return p ? said([put(x, { kind: "rival", name: p.name.slice(0, 90), picture: p.picture, link: url, from: host.replace(/^www\./, ""), price: p.price, was: p.was, facts: [], ours: null })]) : "The page has no product on it.";
}

/** Jumia and the named stores, the nearest names first. */
async function marketPrices(x: Bench, a: Args): Promise<string> {
    const w = [...list(a.words).slice(0, 2), String(a.en || "").trim().slice(0, 50)].filter(Boolean);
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
        want.videos && (!f.videos || want.deep && !f.reels) && x.set.sources.videos ? videosOf(f.name, f.en, want.deep ? { deep: x.business, most: 24 } : { most: 10 }) : f.videos,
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
    const said1 = [...(Array.isArray(a.ids) ? a.ids : []), ...list(a.codes), String(a.words || "")].map(v => String(v).trim()).filter(Boolean), is = (v: string) => x.found[v.toUpperCase()], named = [...new Set(said1.map(is).filter((f): f is Found => !!f))].slice(0, 4);
    const codes = list(a.codes).filter(c => !is(c)), w = is(String(a.words || "").trim()) ? "" : String(a.words || "").trim().slice(0, 60), en = String(a.en || "").trim().slice(0, 60) || null;
    const ours = (await Promise.all(codes.map(async c => ({ c, hit: await byCode(x, c) })))), missing = ours.filter(o => !o.hit).map(o => o.c);
    const all = [...named.map(f => ({ f, own: [] as Photo[] })), ...ours.flatMap(o => o.hit ? [o.hit] : [])];
    if (!all.length && w) all.push({ f: put(x, { kind: "idea", name: w, en, picture: null, link: null, from: "", price: null, facts: [], ours: null }), own: [] });
    if (!all.length) return missing.length ? `We have no product with the code ${missing.join(", ")}. Say so and ask them to check it.` : "Give the products' short names, a code, or words.";
    const want = { videos: a.want !== "pictures", pictures: a.want !== "videos", deep: true };
    const seen = await Promise.all(all.map(async ({ f, own }) => { if (en && !f.en && all.length === 1) f.en = en; return mediaOf(x, f, want, own); }));
    await sieve(x.spend, all.map(a => a.f));
    const got = await Promise.all(all.map(async ({ f }, i) => {
        const ok = seen[i];
        f.open = true; f.picture ??= f.photos?.[0]?.url || f.videos?.[0]?.thumb || null; x.met.push(f.id);
        return `${lineOf(f)}${f.en ? "" : " | its English name is not known: call again with en for more"} | ${want.videos ? `${f.videos?.length || 0} videos (${[...new Set((f.videos || []).map(v => v.site))].join(", ") || "none"}), the most watched ${views(Math.max(0, ...(f.videos || []).map(v => v.views || 0))) || "unknown"}` : ""}${want.pictures ? ` | ${f.photos?.length || 0} pictures (${[...new Set((f.photos || []).map(p => p.site))].join(", ") || "none"})` : ""}${ok ? "" : " | part of it did not answer"}`;
    }));
    return `${got.join("\n")}${missing.length ? `\nNo product of ours has the code ${missing.join(", ")}.` : ""}\nAll of them are shown open under your answer, with their links: put these products in items, and write no links.`;
}

/** What is in the picture the owner attached: ours when it is one of ours, else named by a model that sees, else by Google Lens. */
export async function recognise(x: Bench, url: string): Promise<Found | null> {
    const picture = await openPicture(url), print = picture && await fingerprint(picture), sheet = picture && await sheetOf([picture], 480), { own } = await knowing(x.business);
    if (!picture) return null;
    const twin = print && own.filter(o => o.active).find(o => apart(print, o.print) <= 5), seen = twin || !sheet ? null : await x.spend.ask<Seen>(EYES, `${SEEN_PROMPT}\n\nThis one is a picture the shop's owner sent, with no supplier's text: name the thing itself.`, "What is in the picture?", sheet ? [sheet] : [], NAMED_SCHEMA, { maxTokens: 300, eyes: true });
    let o: Own | null = twin || null, ar = seen?.ar || "", en = seen?.en || "";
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
    return ar ? put(x, { kind: o && (twin || o.name.startsWith(ar)) ? "ours" : "idea", name: ar, en: en || null, picture: url, link: o?.productId ? `/products/${o.productId}` : null, from: "الصورة اللي بعتها", price: null, facts: [], ours: o ? tagOf(o) : null }) : null;
}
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
    if (name === "new_from_suppliers") { const h = numOf(a.hours) ?? 24; return `بيقرا اللي نزل عند ${who || "الموردين"} ${h <= 24 ? "النهارده" : h <= 48 ? "آخر يومين" : h <= 240 ? `آخر ${Math.round(h / 24)} أيام` : `آخر ${Math.round(h / 24)} يوم`} وبيقيّمه`; }
    if (name === "find_media") { const c = list(a.codes), what = a.want === "videos" ? "فيديوهات" : a.want === "pictures" ? "صور" : "فيديوهات وصور"; return `بيجيب ${what}${c.length ? ` لـ ${c.join(" و")}` : a.words ? ` لـ «${String(a.words).slice(0, 40)}»` : ""}`; }
    if (name === "trending_videos") return `بيشوف أكتر حاجة الناس بتتفرج عليها: «${String(a.subject || "").slice(0, 50)}»`;
    if (name === "market_prices") return `بيشوف سعر ${quoted(w)} في السوق`;
    if (name === "rated_products") return w.length ? `بيدوّر على ${quoted(w)} في المنتجات المتقيّمة` : "بيبص على المنتجات المتقيّمة";
    if (name === "search_suppliers") return `بيدوّر على ${quoted(w)} ${who ? `عند ${who}` : "في قنوات الموردين"} وبيقيّم اللي لقاه`;
    if (name === "our_products") return w.length ? `بيشوف ${quoted(w)} عندك` : "بيراجع منتجاتك";
    if (name === "competitor_store") return `بيقرا متجر ${hostOf(String(a.site || "")) || "المنافس"}${w.length ? `، وبيدوّر على ${quoted(w)}` : ""}`;
    if (name === "ad_library") return `بيقرا مكتبة إعلانات فيسبوك${w.length ? ` عن ${quoted(w)}` : ""} (من دقيقة لأربعة)`;
    if (name === "open_page") return `بيفتح صفحة من ${hostOf(String(a.url || "")) || "النت"}`;
    if (name === "my_ads") return "بيراجع إعلاناتك";
    if (name.startsWith("launch_")) return name === "launch_start" ? "بيبدأ إطلاق المنتج" : "بينفّذ في لوحة الإطلاق";
    if (name === "decide") return `بينقل «${found[String(a.id || "").toUpperCase()]?.name || "المنتج"}»`;
    if (name === "follow_store") return `${a.on === false ? "بيشيل" : "بيضيف"} ${hostOf(String(a.site || ""))} ${a.on === false ? "من" : "لـ"} المنافسين`;
    return "بيشتغل";
}
const SEARCHES = new Set(["new_from_suppliers", "find_media", "trending_videos", "market_prices", "rated_products", "search_suppliers", "our_products", "competitor_store", "open_page"]);

/** Does one thing the model asked for. A failure is told to it, and shown: it never stops the answer. */
export async function doTool(x: Bench, name: string, a: Args, call: string, by: string): Promise<{ text: string; n: number | null; error?: string; wait?: AdsWait }> {
    try {
        if (name === "ad_library") { const r = await adLibrary(x, a, call); return typeof r === "string" ? { text: r, n: 0 } : { text: "", n: null, wait: r }; }
        const text = name === "new_from_suppliers" ? await newFromSuppliers(x, a) : name === "find_media" ? await findMedia(x, a) : name === "trending_videos" ? await trending(x, a) : name === "market_prices" ? await marketPrices(x, a) : name === "rated_products" ? await ratedProducts(x, a) : name === "search_suppliers" ? await searchSuppliers(x, a) : name === "our_products" ? await ourProducts(x, a) : name === "competitor_store" ? await competitorStore(x, a)
            : name === "open_page" ? await openPage(x, a) : name === "decide" ? await decide(x, a, by) : name === "follow_store" ? await followStore(x, a) : name === "my_ads" ? await myAds(x, a, by) : name.startsWith("launch_") ? await launching(x, name, a, by) : "There is no such tool.";
        const got = text.split("\n").filter(l => /^[SCAOV]\d+ \|/.test(l)).length;
        return { text, n: SEARCHES.has(name) ? got : null };
    } catch (e) {
        const why = e instanceof Closed ? e.message : e instanceof Error ? e.message : String(e);
        return { text: `It failed: ${why.slice(0, 160)}. Try another way, or say so.`, n: null, error: e instanceof Closed ? "المتجر ده قافل القراية على السيستم" : /aborted|timeout/i.test(why) ? "اتأخر في الرد" : /[ء-ي]/.test(why) ? why.slice(0, 120) : "ماردّش" };
    }
}
