import dns from "dns/promises";
import { isIP } from "net";
import type { ToolDef } from "@/lib/ai/openrouter";
import { chat } from "@/lib/ai/openrouter";
import { admin } from "@/lib/whatsapp/server";
import { adLink, adsReady, adsToday, collectAds, groupAds, startAds, type ChatAd } from "./adlib";
import { EYES, sideBySide, type Spend } from "./ask";
import { SEEN_PROMPT, SEEN_SCHEMA } from "./look";
import { NICHES, type Niche, type Seen } from "./niches";
import { nearestOf, shortName, tagOf, withThumbs } from "./own";
import { apart, fingerprint, openPicture, sheetOf, smallCopy } from "./photos";
import { egp, rate, WON, type Like, type Offer, type Own, type Section } from "./rate";
import { Closed, hostOf, landingKey, pageOf, priceAt, readStore, searchWoo, type Item, type Shop } from "./stores";
import type { Found, Kind } from "./talk";
import { parsePage, toPosts, type Post } from "./telegram";
import { alike, plain, rarity, wordsOf } from "./words";
import { detailOf, knowledge, outBy, type Know } from "./work";

/**
 * What «اسأل» can do: search the suppliers' channels, the products already rated, what we sell, a competitor's store, the
 * ad library and the web. Each gives the model short lines to choose from; the cards are made here from what was read, so
 * a price or a link is never the model's own. Our costs, sales and profits are not told to the model: it hears «carries
 * its ad», the card shows the number.
 */

export interface AdsWait { run: string; call: string; words: string[]; page?: boolean; at: number; most: number }
export interface Bench { business: string; spend: Spend; found: Record<string, Found>; until: number; ads: AdsWait | null; /** Web searches of this question. */ web: number; /** A competitor's list, read whole: it is shown even where the model names two of it. */ list: string[]; /** All that was found for this question. */ met: string[] }

const s = (description: string) => ({ type: "string", description }), n = (description: string) => ({ type: "number", description });
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef => ({ type: "function", function: { name, description, parameters: { type: "object", additionalProperties: false, properties, required } } });
const words = { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4 };

export const toolsFor = (web: boolean): ToolDef[] => [
    tool("rated_products", "The suppliers' products the shop's finder already collected and rated out of 100 (last weeks). Fast: look here first when the user wants suppliers' products.", {
        words: { ...words, description: "Leave out to list all. Otherwise different names of ONE thing, Arabic, as a supplier writes it." }, niche: { type: "string", enum: Object.keys(NICHES), description: Object.entries(NICHES).map(([k, v]) => `${k}=${v}`).join(", ") },
        max_cost: n("Highest supplier price, EGP"), min_rating: n("Lowest rating"), carries_ad: { type: "boolean", description: "Only products whose profit pays for their own ad" }, status: { type: "string", enum: ["waiting", "trying", "later", "refused"], description: "Default waiting: not decided yet" }, ramadan: { type: "boolean" },
    }),
    tool("search_suppliers", "Searches the full history of all the suppliers' Telegram channels for words, looks at the pictures and rates what it finds. Use it for a specific kind of product.", {
        words: { ...words, description: "1 to 3 different names of the SAME thing, one or two Arabic words each, as an Egyptian supplier would write it, e.g. [\"جزامة\", \"منظم احذية\"]" }, max_cost: n("Highest supplier price, EGP"), days: n("How far back, default 60"),
    }, ["words"]),
    tool("our_products", "What our own shop sells: name, code, price, and whether it sells well.", { words: { ...words, description: "Leave out to list all" }, sort: { type: "string", enum: ["best", "price"] }, include_stopped: { type: "boolean" } }),
    tool("competitor_store", "Reads a competitor's online store: its best sellers in order, its newest, its prices. The user's named competitors are in the system message; any other Egyptian store works too.", {
        site: s("The store's domain, e.g. homaz.shop"), words: { ...words, description: "Leave out to list its best sellers. Otherwise names to look for in it." }, sort: { type: "string", enum: ["best", "newest"] }, not_ours: { type: "boolean", description: "Leave out what our shop already sells" },
    }, ["site"]),
    ...(adsReady() ? [tool("ad_library", "The ads running NOW in Egypt in Meta's ad library that say some words, or that one Facebook page runs: which products, how many ads, since when, the price on their page. An ad paid for over 20 days is a product that sells. Slow (1 to 4 minutes) and limited: at most once a question, and only when the user asks about ads, what competitors advertise, or who else sells something.", {
        words: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 2, description: "Two different everyday names of the thing, as an ad would say it, e.g. [\"جزامة\", \"منظم احذية\"]" }, page: s("A Facebook page's link, instead of words"),
    })] : []),
    ...(web ? [tool("search_web", "Searches Google-like results for shops and prices in Egypt, or facts about a product or the market. At most twice a question.", { query: s("In Arabic for Egyptian shops; add مصر") }, ["query"])] : []),
    tool("open_page", "Opens one product page of any store: its name, price and picture.", { url: s("The full link") }, ["url"]),
    tool("decide", "Moves one of the rated products (kind rated) to the user's lists. ONLY when the user's own last message asks for it.", { id: s("The product's short name, e.g. S3"), to: { type: "string", enum: ["try", "later", "no"] } }, ["id", "to"]),
    tool("follow_store", "Adds a store to the user's named competitors, or takes it off. ONLY when the user's own last message asks for it.", { site: s("Its domain"), on: { type: "boolean" } }, ["site", "on"]),
];
/** The way it ends. */
export const ANSWER = tool("answer", "The final answer. Always end with this.", {
    text: s("The answer in simple Egyptian Arabic, at most 3 short sentences: the result, then the one thing to watch out for. Do not go through the products one by one, their cards say it. A store is called by its domain (homaz.shop). No tables, no markdown, no links, no short names like S3: the products are shown as cards under it."),
    items: { type: "array", maxItems: 24, description: "The products to show, the best first, by their short names: every one that fits what was asked, usually 6 to 15, and every one the text speaks of, competitors' and suppliers' alike. Not the ones that do not fit.", items: { type: "object", additionalProperties: false, required: ["id", "why"], properties: { id: { type: "string" }, why: s("Why this one, for this question, in at most 12 Egyptian Arabic words. Not its price: the card has it.") } } },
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
const LETTER: Record<Kind, string> = { rated: "S", post: "S", rival: "C", ad: "A", ours: "O" };
/** Gives it a short name, or the one it already has in this chat. */
function put(x: Bench, f: Omit<Found, "id">): Found {
    const same = Object.values(x.found).find(o => f.productId ? o.productId === f.productId : !!f.link && o.link === f.link && o.kind === f.kind);
    const id = same?.id ?? `${LETTER[f.kind]}${Object.values(x.found).filter(o => LETTER[o.kind] === LETTER[f.kind]).length + 1}`;
    x.met.push(id);
    return x.found[id] = { ...f, id };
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
/** One line for the model. */
const lineOf = (f: Found) => [f.id, f.name, f.from, f.cost ? `supplier price ${f.cost}` : f.kind === "rated" || f.kind === "post" ? "supplier price not written" : null, f.price ? `${f.kind === "rated" || f.kind === "post" ? "suggested price" : "price"} ${f.price}` : null,
    f.rating !== undefined ? `rating ${f.rating}` : null, f.keep !== undefined && f.keep !== null ? f.keep > 0 ? "carries its ad" : "does not carry its ad" : null, f.ours ? `we have: ${f.ours}` : null, ...told(f)].filter(Boolean).join(" | ");
const said = (found: Found[], more = "") => found.length ? `${found.map(lineOf).join("\n")}${more ? `\n${more}` : ""}` : `Nothing found. ${more}`;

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
    rating: r.rating, section: r.section, productId: r.id, facts: [...(r.reasons || []).slice(0, 2), ...(r.doubts || []).slice(0, 1)], ours: r.like ? r.like.sku || r.like.name.slice(0, 40) : null,
});
const ROW = "id, name, name_en, niche, photo:photos->0, offers, cost, price, rating, section, reasons:detail->reasons, doubts:detail->doubts, money:detail->money, like:detail->like, season:seen->>season, last_at";

async function ratedProducts(x: Bench, a: Args): Promise<string> {
    const w = list(a.words), status = { waiting: ["new", "later"], trying: ["try", "made"], later: ["later"], refused: ["no"] }[String(a.status || "waiting")] || ["new"];
    let q = admin.from("finder_products").select(ROW).eq("business_id", x.business).in("status", status).gte("last_at", new Date(Date.now() - 45 * 86_400_000).toISOString()).order("rating", { ascending: false }).limit(w.length ? 400 : 60);
    if (a.niche && String(a.niche) in NICHES) q = q.eq("niche", String(a.niche));
    const max = numOf(a.max_cost), min = numOf(a.min_rating);
    if (max) q = q.lte("cost", max);
    if (min) q = q.gte("rating", min);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const fit = fits(w);
    const rows = (data as unknown as Row[]).filter(r => (!a.carries_ad || (r.money?.keep ?? -1) > 0) && (!a.ramadan || r.niche === "ramadan" || r.season === "ramadan") && (!w.length || fit(r.name, r.name_en) >= 0.6)).slice(0, 24);
    // The ones below the bar have no kept picture: the supplier's own, while it lives.
    const blind = rows.filter(r => !r.photo).map(r => r.id);
    if (blind.length) {
        const { data: posts } = await admin.from("finder_posts").select("product_id, photos").eq("business_id", x.business).in("product_id", blind).order("posted_at", { ascending: false }).limit(60);
        for (const r of rows) r.photo ??= ((posts || []).find(p => p.product_id === r.id && (p.photos as string[]).length)?.photos as string[] | undefined)?.[0] ?? null;
    }
    return said(rows.map(r => put(x, fromRow(r))), `These are only the few collected in the last weeks.${rows.length < 8 && status[0] === "new" ? " Too few: use search_suppliers as well, it looks in the whole history of all the channels." : ""}`);
}

const LOOK = 16, UA = "Mozilla/5.0 (compatible; product-reader/1.0)";
const channelPage = (path: string) => fetch(`https://t.me/s/${path}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12_000) }).then(r => r.ok ? r.text() : "").catch(() => "");
/** Several at once, in order. */
async function many<A, B>(of: A[], at: number, work: (a: A) => Promise<B>): Promise<B[]> {
    const out: B[] = new Array(of.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(at, of.length) }, async () => { while (next < of.length) { const i = next++; out[i] = await work(of[i]); } }));
    return out;
}

async function searchSuppliers(x: Bench, a: Args): Promise<string> {
    const w = list(a.words).slice(0, 3), max = numOf(a.max_cost), since = Date.now() - Math.min(365, numOf(a.days) ?? 60) * 86_400_000;
    if (!w.length) return "Give words to search for.";
    const [{ data: channels }, know] = await Promise.all([admin.from("finder_channels").select("username, vendor").eq("business_id", x.business).eq("enabled", true), knowing(x.business)]);
    if (!channels?.length) return "No suppliers' channels are set.";
    const pages = await many(channels.flatMap(c => w.map(q => ({ c, q }))), 10, async ({ c, q }) => toPosts(parsePage(await channelPage(`${c.username}?q=${encodeURIComponent(q)}`)), c).posts);
    const all = new Map<string, Post>();
    for (const p of pages.flat()) if (Date.parse(p.at) >= since) all.set(p.key, p);
    // The same words from the same supplier are the same product posted again: the newest speaks for them.
    const once = new Map<string, Post>(), fit = fits(w);
    for (const p of [...all.values()].sort((m, n2) => n2.at.localeCompare(m.at))) { const k = `${p.channel}:${plain(p.text).replace(/\d+/g, "").slice(0, 60)}`; if (!once.has(k)) once.set(k, p); }
    // One from each supplier in turn, so that one busy channel does not take all the places.
    const by = new Map<string, Post[]>();
    for (const p of [...once.values()].sort((m, n2) => fit(n2.text.split("\n").slice(0, 2).join(" ")) - fit(m.text.split("\n").slice(0, 2).join(" ")) || n2.at.localeCompare(m.at))) by.set(p.channel, [...(by.get(p.channel) || []), p]);
    const line: Post[] = [];
    for (let i = 0; line.length < LOOK && [...by.values()].some(l => l[i]); i++) for (const l of by.values()) if (l[i] && line.length < LOOK) line.push(l[i]);

    // What a run of the finder saw already is not looked at again.
    const { data: old } = await admin.from("finder_posts").select("key, seen, product_id").eq("business_id", x.business).in("key", line.map(p => p.key));
    const before = new Map((old || []).map(o => [o.key as string, o as { seen: Seen | null; product_id: string | null }]));
    const ids = [...new Set((old || []).map(o => o.product_id as string | null).filter((i): i is string => !!i))];
    const { data: rows } = ids.length ? await admin.from("finder_products").select(ROW).eq("business_id", x.business).in("id", ids) : { data: [] };
    const rated = new Map((rows as unknown as Row[] || []).map(r => [r.id, r]));

    type Looked = { p: Post; seen: Seen; picture: Buffer | null; print: string | null; row: Row | null };
    let priceless = 0, out = 0, dear = 0;
    const looked = (await many(line, 8, async (p): Promise<Looked | null> => {
        const was = before.get(p.key), row = was?.product_id ? rated.get(was.product_id) ?? null : null;
        // Its pictures were posted on their own before it: the page that ends with it has them.
        if (!p.photos.length) p = toPosts(parsePage(await channelPage(`${p.channel}?before=${Number(p.key.split("/")[1]) + 1}`)), { username: p.channel, vendor: p.vendor }).posts.find(o => o.key === p.key) || p;
        const pictures = (await Promise.all(p.photos.slice(0, 2).map(openPicture))).filter((b): b is Buffer => !!b), sheet = row || was?.seen ? null : await sheetOf(pictures);
        const seen = row ? { ...(was!.seen as Seen) } : was?.seen ?? await x.spend.ask<Seen>(EYES, SEEN_PROMPT, p.text.slice(0, 1200), sheet ? [sheet] : [], SEEN_SCHEMA, { maxTokens: 400 });
        return seen ? { p, seen, picture: pictures[0] || null, print: pictures[0] ? await fingerprint(pictures[0]) : null, row } : null;
    })).filter((l): l is Looked => !!l && l.seen.product !== false);

    // One product from two suppliers is one card with both.
    const groups: Looked[][] = [], rare = rarity(looked.map(l => wordsOf(l.seen.ar, l.seen.en)));
    for (const l of looked) {
        const g = groups.find(([o]) => (l.row && l.row.id === o.row?.id) || apart(l.print, o.print) <= 5 || (alike(wordsOf(l.seen.ar, l.seen.en), wordsOf(o.seen.ar, o.seen.en), rare) >= 0.95 && !!l.seen.cost && Math.abs(l.seen.cost - (o.seen.cost || 0)) <= 5));
        if (g) g.push(l); else groups.push([l]);
    }
    const near = nearestOf(know.own.filter(o => o.active)), fresh = groups.filter(g => !g[0].row), beside = fresh.map(g => near({ seen: g[0].seen, prints: g[0].print ? [g[0].print] : [], text: g[0].p.text }, { most: 3 }));
    await withThumbs(x.business, beside);
    const found: Found[] = groups.filter(g => g[0].row).map(g => put(x, fromRow(g[0].row!)));
    found.push(...(await many(fresh.map((g, i) => ({ g, others: beside[i] })), 8, async ({ g, others }) => {
        const { seen, p, picture } = g[0], gone = outBy(seen, p.text), offers = g.map((l): Offer => ({ vendor: l.p.vendor, url: l.p.url, cost: (l.p as Post & { now?: number | null }).now ?? l.seen.cost, was: l.seen.was ?? null, pack: l.seen.pack, at: l.p.at }));
        if (gone?.sure) { out++; return null; }
        const { same, kind } = picture && others.length && Date.now() < x.until ? await sideBySide(x.spend, { name: `${seen.ar} (${seen.en})`, picture }, others) : { same: null, kind: null };
        const like = (o: Own | null): Like | null => o ? { ref: o.ref, name: shortName(o), sku: o.skus[0] || null, image: o.image, price: o.price, best: o.sold?.best || 0, net: o.sold?.net ?? null } : null;
        const r = rate({ seen, offers, times: 1, coverOnly: p.coverOnly, like: like(same ?? kind) }, know), cost = r.money?.cost ?? null;
        if (!cost) priceless++;
        if (max && cost && cost > max) { dear++; return null; }
        return put(x, {
            kind: "post", name: seen.ar, picture: p.photos[0] || null, link: p.url, from: [...new Set(offers.map(o => o.vendor))].join("، "), cost, price: r.money?.price ?? null, keep: r.money?.keep ?? null, rating: r.rating, section: r.section,
            facts: [...(same ? [SAME] : []), ...(gone ? [`ممكن ما ينفعش: ${gone.why}`] : []), ...r.reasons.slice(0, 2), ...r.doubts.slice(0, 1)], ours: same || kind ? tagOf((same || kind)!) : null,
            hold: { seen, offers, like: like(same ?? kind), text: p.text.slice(0, 700), photos: p.photos.slice(0, 4), prints: g.map(l => l.print).filter((z): z is string => !!z).slice(0, 4), cover: p.coverOnly },
        });
    })).filter((f): f is Found => !!f));
    found.sort((m, n2) => (n2.rating || 0) - (m.rating || 0));
    return said(found, `${once.size} posts matched in ${channels.length} channels; the ${line.length} nearest were looked at.${out ? ` ${out} were left out (breakable, a copied brand…).` : ""}${dear ? ` ${dear} cost more than ${max}.` : ""}${once.size > line.length ? " Another name for the thing, or a narrower one, would bring others." : ""}${priceless ? ` ${priceless} without a written price.` : ""}`);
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

async function searchWeb(x: Bench, a: Args): Promise<string> {
    if (x.web >= 2) return "Two web searches is the most for one question: answer with what you have.";
    x.web++;
    const r = await chat({ model: EYES, web: 6, reasoning: "none", maxTokens: 700, timeoutMs: 30_000, messages: [{ role: "user", content: `${String(a.query || "").slice(0, 200)}\n\nFrom the results only: one line for each useful page: shop, product, price in EGP if written, link. Then any fact that answers the query.` }] });
    if ("error" in r) throw new Error(/credit|402|afford|insufficient/i.test(r.error) ? "رصيد OpenRouter خلص" : r.error.slice(0, 120));
    x.spend.cost += r.cost; x.spend.calls++; x.spend.tokensIn += r.inputTokens; x.spend.tokensOut += r.outputTokens;
    const links = [...new Map((r.message.annotations || []).flatMap(n2 => n2.url_citation ? [[n2.url_citation.url, n2.url_citation] as const] : [])).values()].slice(0, 6);
    // A product's page becomes a card, with the price read from the page itself.
    const cards = (await many(links.filter(l => landingKey(l.url, null)), 6, async l => {
        try { const host = await publicHost(l.url), p = Date.now() < x.until ? await pageOf(l.url) : null; return p?.price ? put(x, { kind: "rival", name: p.name.slice(0, 90), picture: p.picture, link: l.url, from: host.replace(/^www\./, ""), price: p.price, was: p.was, facts: [], ours: null }) : null; } catch { return null; }
    })).filter((f): f is Found => !!f);
    return `${said(cards)}\n\nWhat the search says:\n${(r.message.content || "").slice(0, 2500)}`;
}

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
    if (name === "rated_products") return w.length ? `بيدوّر على ${quoted(w)} في المنتجات المتقيّمة` : "بيبص على المنتجات المتقيّمة";
    if (name === "search_suppliers") return `بيدوّر على ${quoted(w)} في قنوات الموردين وبيقيّم اللي لقاه`;
    if (name === "our_products") return w.length ? `بيشوف ${quoted(w)} عندك` : "بيراجع منتجاتك";
    if (name === "competitor_store") return `بيقرا متجر ${hostOf(String(a.site || "")) || "المنافس"}${w.length ? `، وبيدوّر على ${quoted(w)}` : ""}`;
    if (name === "ad_library") return `بيقرا مكتبة إعلانات فيسبوك${w.length ? ` عن ${quoted(w)}` : ""} (من دقيقة لأربعة)`;
    if (name === "search_web") return `بيدوّر على النت: «${String(a.query || "").slice(0, 70)}»`;
    if (name === "open_page") return `بيفتح صفحة من ${hostOf(String(a.url || "")) || "النت"}`;
    if (name === "decide") return `بينقل «${found[String(a.id || "").toUpperCase()]?.name || "المنتج"}»`;
    if (name === "follow_store") return `${a.on === false ? "بيشيل" : "بيضيف"} ${hostOf(String(a.site || ""))} ${a.on === false ? "من" : "لـ"} المنافسين`;
    return "بيشتغل";
}
const SEARCHES = new Set(["rated_products", "search_suppliers", "our_products", "competitor_store", "search_web", "open_page"]);

/** Does one thing the model asked for. A failure is told to it, and shown: it never stops the answer. */
export async function doTool(x: Bench, name: string, a: Args, call: string, by: string): Promise<{ text: string; n: number | null; error?: string; wait?: AdsWait }> {
    const before = new Set(Object.keys(x.found));
    try {
        if (name === "ad_library") { const r = await adLibrary(x, a, call); return typeof r === "string" ? { text: r, n: 0 } : { text: "", n: null, wait: r }; }
        const text = name === "rated_products" ? await ratedProducts(x, a) : name === "search_suppliers" ? await searchSuppliers(x, a) : name === "our_products" ? await ourProducts(x, a) : name === "competitor_store" ? await competitorStore(x, a)
            : name === "search_web" ? await searchWeb(x, a) : name === "open_page" ? await openPage(x, a) : name === "decide" ? await decide(x, a, by) : name === "follow_store" ? await followStore(x, a) : "There is no such tool.";
        const got = text.split("\n").filter(l => /^[SCAO]\d+ \|/.test(l)).length;
        return { text, n: SEARCHES.has(name) ? Math.max(got, Object.keys(x.found).filter(k => !before.has(k)).length) : null };
    } catch (e) {
        const why = e instanceof Closed ? e.message : e instanceof Error ? e.message : String(e);
        return { text: `It failed: ${why.slice(0, 160)}. Try another way, or say so.`, n: null, error: e instanceof Closed ? "المتجر ده قافل القراية على السيستم" : /aborted|timeout/i.test(why) ? "اتأخر في الرد" : /[ء-ي]/.test(why) ? why.slice(0, 120) : "ماردّش" };
    }
}
