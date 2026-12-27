import { createHash } from "crypto";
import { admin, businessOf } from "@/lib/whatsapp/server";
import { logRun } from "@/lib/ai/openrouter";
import { blindNow, EYES, JUDGE, sideBySide, Spend, type Facing } from "./ask";
import { SEEN_PROMPT, SEEN_SCHEMA } from "./look";
import type { Seen } from "./niches";
import { nearestOf, ownList, shortName, tagOf, withThumbs } from "./own";
import { apart, fingerprint, openPicture, sheetOf, smallCopy } from "./photos";
import { learnFit, rate, THINK, type Decided, type Facts, type Like, type Offer, type Own, type Rated } from "./rate";
import { sound } from "./talk";
import { readChannels, type Channel } from "./telegram";
import { tellOwners } from "./tell";
import { alike, plain, rarity, wordsOf } from "./words";

/**
 * One run of «منتجات جديدة», a step a call (each under a minute; the database makes the next call: finder_next):
 *  read     the channels' new posts
 *  own      what the shop sells and how it sold, once a day; a new product of ours is looked at once
 *  look     a cheap model reads every post: what it is, its price (also when it is written on the picture)
 *  sort     the owner's rules throw out what never fits; the same product from two suppliers becomes one
 *  judge    the best of the rest: a second, closer look, compared with the pictures of what we sell, then the rating
 *  cheap    what we already sell, offered for less than we pay
 *  tell     one WhatsApp message with the best, when there is something worth it
 */

const STEP_MS = 40_000, JUDGED = 38, ADDONS = 8, HOUR = 3_600_000, DAY = 24 * HOUR;
type Step = "read" | "own" | "look" | "sort" | "judge" | "cheap" | "tell" | "done";
const ORDER: Step[] = ["read", "own", "look", "sort", "judge", "cheap", "tell", "done"];
interface Run { id: string; business_id: string; slot: string; step: Step; hops: number; counts: Record<string, number>; errors: string[]; cost: number; started_at: string }
interface PostRow { business_id: string; key: string; run_id: string | null; vendor: string; url: string; posted_at: string; text: string; photos: string[]; cover_only: boolean; seen: Seen | null; prints: string[]; product_id: string | null; out: string | null; mark: string | null; own_ref: string | null }
interface ProductRow { id: string; name: string; niche: string; seen: Seen; prints: string[]; offers: Offer[]; cost: number | null; price: number | null; rating: number; section: string; status: string; times: number; first_at: string; last_at: string; photos: string[]; detail: Record<string, unknown>; run_id: string | null; later_until: string | null }

/** Several at once, until the time is up: what is left waits for the next call. */
async function each<T>(list: T[], many: number, until: number, work: (x: T) => Promise<void>): Promise<number> {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(many, list.length) }, async () => { while (next < list.length && Date.now() < until) await work(list[next++]); }));
    return Math.max(0, list.length - next);
}
/** Free models are busy for a minute at a time: where nobody answered they get that long, at most to the end of the step. */
const breathe = async (until: number) => { const ms = Math.min(Math.max(blindNow() + 500, 4000), until - Date.now()); if (ms > 0) await new Promise(ok => setTimeout(ok, ms)); };
/** How many steps ask for pictures nobody could look at, before the words are enough. */
const LOOKS = 2, JUDGES = 3;
/** What the owner never sells, whoever offers it. Null: it goes on. */
export function outBy(s: Seen, text: string): string | null {
    if (!s.product || !s.ar.trim()) return "مش منتج واحد واضح";
    if (s.breaks === 2) return "بيتكسر";
    if (s.size === 4) return "كبير على الشحن";
    const ban: Record<string, string> = { food: "أكل ومشروبات", cosmetics: "مستحضرات تجميل", medical: "صحي أو طبي", liquid: "سايل ممكن يسرّب", weapon: "سلاح أبيض", brand: "ماركة مقلّدة", character: "شخصيات عليها حقوق" };
    if (s.ban !== "none") return ban[s.ban];
    if (/ستاربكس|starbucks|\bstanley\b|ستانلي(?!س)|اوالا|أوالا|\bowala\b/i.test(text)) return "ماركة مقلّدة";
    return null;
}
/** The price before a cut, when the post says so («بدل 550», «كان 550»). */
const wasOf = (text: string, cost: number | null) => {
    const m = text.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).match(/(?:بدل(?:ا)?(?: من)?|كان(?:ت)?(?: ب)?)\s*(\d{2,5})/);
    return m && cost && Number(m[1]) > cost && Number(m[1]) < cost * 4 ? Number(m[1]) : null;
};
const samePicture = (a: string[], b: string[]) => a.some(x => b.some(y => apart(x, y) <= 5));

export async function runStep(runId: string): Promise<{ step: string; next: string; counts?: Record<string, number>; error?: string }> {
    const { data: found } = await admin.from("finder_runs").select("*").eq("id", runId).is("done_at", null).maybeSingle();
    const run = found as Run | null;
    if (!run) return { step: "-", next: "done" };
    // Taken by one call at a time: whoever moved it last goes on.
    const { data: mine } = await admin.from("finder_runs").update({ hops: run.hops + 1, touched_at: new Date().toISOString() }).eq("id", run.id).eq("hops", run.hops).select("id");
    if (!mine?.length) return { step: run.step, next: "busy" };
    const biz = await businessOf(run.business_id);
    const spend = new Spend(1, true), until = Date.now() + STEP_MS;
    const counts = { ...run.counts }, errors = [...run.errors], add = (k: string, n = 1) => { counts[k] = (counts[k] || 0) + n; };
    let next: Step = "done", failed: string | undefined;
    try {
        next = await STEPS[run.step]({ run, biz: biz?.theme_config, spend, until, counts, add, errors });
    } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
        errors.push(`${run.step}: ${failed}`.slice(0, 200));
        // A step that keeps failing is passed over; the run still ends with what it has.
        next = run.hops >= 30 || errors.filter(x => x.startsWith(`${run.step}:`)).length >= 2 ? ORDER[ORDER.indexOf(run.step) + 1] : run.step;
    }
    if (spend.over && !errors.includes(spend.last)) errors.push(spend.last);
    if (run.hops >= 36) next = "done";
    await admin.from("finder_runs").update({ step: next, counts, errors: errors.slice(-12), cost: Number(run.cost || 0) + spend.cost, touched_at: new Date().toISOString(), done_at: next === "done" ? new Date().toISOString() : null }).eq("id", run.id);
    if (spend.calls) await logRun({ businessId: run.business_id, kind: "product_finder", model: run.step === "look" ? EYES : JUDGE, inputTokens: spend.tokensIn, outputTokens: spend.tokensOut, cost: spend.cost, ok: !spend.bad || spend.bad < spend.calls / 2, error: spend.last || null, summary: `${run.step}: ${spend.calls} calls` });
    if (next !== "done") await admin.rpc("finder_next", { p_run: run.id });
    return { step: run.step, next, counts, ...(failed ? { error: failed } : {}) };
}

interface Work { run: Run; biz: unknown; spend: Spend; until: number; counts: Record<string, number>; add: (k: string, n?: number) => void; errors: string[] }
const STEPS: Record<Step, (w: Work) => Promise<Step>> = { read: stepRead, own: stepOwn, look: stepLook, sort: stepSort, judge: stepJudge, cheap: stepCheap, tell: stepTell, done: async () => "done" };
const must = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };

// ---------------------------------------------------------------------------
async function stepRead({ run, add, errors }: Work): Promise<Step> {
    const b = run.business_id, rows = (must(await admin.from("finder_channels").select("username, vendor, last_post").eq("business_id", b).eq("enabled", true)) || []) as (Channel & { last_post: number | null })[];
    const { posts, cursors, errors: bad } = await readChannels(rows, Object.fromEntries(rows.filter(r => r.last_post).map(r => [r.username, r.last_post!])), { firstHours: 30, budgetMs: 28_000 });
    errors.push(...bad);
    for (let i = 0; i < posts.length; i += 200) must(await admin.from("finder_posts").upsert(posts.slice(i, i + 200).map(p => ({
        business_id: b, key: p.key, run_id: run.id, vendor: p.vendor, url: p.url, posted_at: p.at, text: sound(p.text.slice(0, 900)), photos: p.photos, cover_only: p.coverOnly, out: p.photos.length ? null : "من غير صورة",
    })), { onConflict: "business_id,key", ignoreDuplicates: true }));
    for (const [username, last_post] of Object.entries(cursors)) await admin.from("finder_channels").update({ last_post, read_at: new Date().toISOString() }).eq("business_id", b).eq("username", username);
    add("posts", posts.length); add("no_photo", posts.filter(p => !p.photos.length).length);
    // Three weeks of posts are enough to know who else offers a thing; what nobody wanted goes after six.
    await admin.from("finder_posts").delete().eq("business_id", b).is("own_ref", null).lt("created_at", new Date(Date.now() - 21 * DAY).toISOString());
    // One of a product of ours is that supplier's price for it: «التحضير والمشتريات» shows them for 45 days (supplier_prices).
    await admin.from("finder_posts").delete().eq("business_id", b).lt("created_at", new Date(Date.now() - 45 * DAY).toISOString());
    await clearOld(b);
    return "own";
}

/** What was never chosen, six weeks after it was last offered: the row and its pictures. */
async function clearOld(b: string) {
    const { data } = await admin.from("finder_products").select("id, photos").eq("business_id", b).in("status", ["new", "no"]).lt("last_at", new Date(Date.now() - 42 * DAY).toISOString()).limit(200);
    if (!data?.length) return;
    const files = data.flatMap(p => ((p.photos || []) as string[]).map(u => u.split("/new-products/")[1]).filter(Boolean));
    if (files.length) await admin.storage.from("new-products").remove(files);
    await admin.from("finder_products").delete().in("id", data.map(p => p.id));
}

// ---------------------------------------------------------------------------
async function storeProducts(themeConfig: unknown): Promise<{ id: string; name: string; price: number | null; slug: string; thumb: string | null }[]> {
    const t = (themeConfig || {}) as { integrations?: { platforms?: { easyorders?: { apiKey?: string } } }; easyorders_api_key?: string };
    const key = t.integrations?.platforms?.easyorders?.apiKey || t.easyorders_api_key;
    if (!key) return [];
    const out: { id: string; name: string; price: number | null; slug: string; thumb: string | null }[] = [];
    for (let page = 1; page <= 20; page++) {
        const res = await fetch(`https://api.easy-orders.net/api/v1/external-apps/products?page=${page}&limit=50`, { headers: { "Api-Key": key }, signal: AbortSignal.timeout(12_000) });
        if (!res.ok) throw new Error(`EasyOrders ${res.status}`);
        const j = await res.json() as { data?: { id: string; name: string; price?: number; slug?: string; thumb?: string; hidden?: boolean }[]; totalPages?: number };
        for (const p of j.data || []) if (!p.hidden) out.push({ id: p.id, name: p.name, price: Number(p.price) || null, slug: p.slug || "", thumb: p.thumb || null });
        if (page >= (j.totalPages || 1)) break;
        await new Promise(r => setTimeout(r, 900));
    }
    return out;
}

async function stepOwn({ run, biz, spend, until, add, errors }: Work): Promise<Step> {
    const b = run.business_id;
    let own = await ownList(b);
    const { data: last } = await admin.from("finder_own").select("updated_at").eq("business_id", b).order("updated_at", { ascending: false }).limit(1);
    if (!last?.length || Date.now() - Date.parse(last[0].updated_at) > 20 * HOUR) {
        const now = new Date().toISOString(), before = new Map(own.map(o => [o.ref, o]));
        const rows = (must(await admin.rpc("finder_own_results", { p_business: b })) || []) as { product_id: string; name: string; description: string; image_url: string | null; archived: boolean; skus: string[]; price: number | null; cost: number | null; best: number; last30: number; done: number; net: number | null }[];
        let store: Awaited<ReturnType<typeof storeProducts>> = [];
        try { store = await storeProducts(biz); } catch (e) { errors.push(`منتجات الستور ماتقرتش: ${String(e instanceof Error ? e.message : e).slice(0, 60)}`); }
        const bySku = new Map(rows.flatMap(r => r.skus.map(s => [s.toLowerCase(), r.product_id] as const))), pictures = new Map<string, string>(), extra: typeof store = [];
        for (const s of store) {
            const mine = (`${s.name} ${s.slug}`.match(/[A-Za-z]{1,4}\d{1,3}/g) || []).map(c => bySku.get(c.toLowerCase())).find(Boolean);
            if (mine) { if (s.thumb) pictures.set(mine, s.thumb); } else extra.push(s);
        }
        const up = [
            ...rows.map(r => ({ business_id: b, ref: `p:${r.product_id}`, product_id: r.product_id, name: `${r.name}${r.description ? ` | ${r.description.split(/[\n.،:|–—-]/)[0].trim().slice(0, 60)}` : ""}`, skus: r.skus, image: r.image_url || pictures.get(r.product_id) || null, price: r.price, cost: r.cost, sold: { best: r.best, net: r.net === null ? null : Number(r.net), done: r.done, last30: r.last30 }, active: !r.archived, updated_at: now })),
            ...extra.map(s => ({ business_id: b, ref: `eo:${s.id}`, product_id: null, name: s.name.slice(0, 160), skus: [] as string[], image: s.thumb, price: s.price, cost: null, sold: null, active: true, updated_at: now })),
        ];
        for (let i = 0; i < up.length; i += 300) must(await admin.from("finder_own").upsert(up.slice(i, i + 300), { onConflict: "business_id,ref" }));
        // Gone from both lists: no longer ours to compare with (a store that could not be read keeps its rows).
        const now2 = new Set(up.map(u => u.ref)), gone = [...before.keys()].filter(r => !now2.has(r) && (store.length > 0 || !r.startsWith("eo:")));
        for (let i = 0; i < gone.length; i += 100) await admin.from("finder_own").delete().eq("business_id", b).in("ref", gone.slice(i, i + 100));
        own = await ownList(b);
        add("own", up.length);
    }
    // Each is looked at once; one whose picture did not open then is tried again.
    const blind = own.filter(o => !o.seen || (o.image && !o.print));
    const left = await each(blind, 20, until, async o => {
        const picture = o.image ? await openPicture(o.image) : null, sheet = picture ? await sheetOf([picture]) : null;
        const seen = o.seen ?? await spend.ask<Seen>(JUDGE, SEEN_PROMPT, `Text:\n${o.name.replace(/\b[A-Z]{1,3}\d{1,3}\b/g, "")}`, sheet ? [sheet] : [], SEEN_SCHEMA);
        if (seen && (picture || !o.seen)) await admin.from("finder_own").update({ seen, print: picture ? await fingerprint(picture) : null, thumb: picture ? await sheetOf([picture], 200) : null }).eq("business_id", b).eq("ref", o.ref);
    });
    return left && !spend.over && run.hops < 14 ? "own" : "look";
}

// ---------------------------------------------------------------------------
const POST = "business_id, key, run_id, vendor, url, posted_at, text, photos, cover_only, seen, prints, product_id, out, mark, own_ref";
async function stepLook({ run, spend, until, add, errors }: Work): Promise<Step> {
    const posts = (must(await admin.from("finder_posts").select(POST).eq("run_id", run.id).is("seen", null).is("out", null).limit(400)) || []) as unknown as PostRow[];
    const done: PostRow[] = [], tries = run.counts.tries || 0;
    spend.words = tries >= LOOKS;
    await each(posts, 24, until, async p => {
        const pictures = (await Promise.all(p.photos.slice(0, 4).map(openPicture))).filter((x): x is Buffer => !!x);
        if (!pictures.length) { done.push({ ...p, out: "الصورة مافتحتش" }); return; }
        const sheet = await sheetOf(pictures), prints = (await Promise.all(pictures.slice(0, 3).map(fingerprint))).filter((x): x is string => !!x && !/^(0+|f+)$/.test(x));
        // The suppliers post the same thing day after day: the same words with the same picture were looked at already.
        const mark = prints[0] ? createHash("sha1").update(`${plain(p.text)}|${prints[0]}`).digest("hex").slice(0, 20) : null;
        const { data: before } = mark ? await admin.from("finder_posts").select("seen").eq("business_id", p.business_id).eq("mark", mark).not("seen", "is", null).limit(1) : { data: null };
        const seen = (before?.[0]?.seen as Seen | undefined) ?? await spend.ask<Seen>(EYES, SEEN_PROMPT, `Supplier: ${p.vendor}\nText:\n${p.text}`, sheet ? [sheet] : [], SEEN_SCHEMA);
        if (before?.length) add("looked_before");
        if (seen) done.push({ ...p, seen: { ...seen, was: wasOf(p.text, seen.cost) ?? (seen.was && seen.cost && seen.was > seen.cost * 1.05 && seen.was < seen.cost * 4 ? seen.was : null) }, prints, mark, out: outBy(seen, p.text) });
    });
    for (let i = 0; i < done.length; i += 150) must(await admin.from("finder_posts").upsert(done.slice(i, i + 150), { onConflict: "business_id,key" }));
    add("looked", done.length);
    if (done.length === posts.length || spend.over || (tries >= LOOKS && done.length) || tries > LOOKS + 3) {
        if (done.length < posts.length) errors.push(`${posts.length - done.length} بوست ماحدش بص عليهم: الموديلات المجانية زحمة`);
        return "sort";
    }
    // Those left are asked again.
    add("tries"); await breathe(until);
    return "look";
}

// ---------------------------------------------------------------------------
const offerOf = (p: PostRow): Offer => ({ vendor: p.vendor, url: p.url, cost: p.seen?.cost && p.seen.cost >= 5 ? p.seen.cost : null, was: p.seen?.was ?? null, pack: p.seen?.pack || "", at: p.posted_at });
/** The newest offer of each supplier, the cheapest first. */
export function joinOffers(list: Offer[]): Offer[] {
    const by = new Map<string, Offer>();
    for (const o of [...list].sort((a, b) => a.at.localeCompare(b.at))) { const old = by.get(o.vendor); by.set(o.vendor, old && !o.cost ? { ...old, at: o.at } : { ...o, was: o.was ?? (old?.cost && o.cost && old.cost > o.cost * 1.08 ? old.cost : null) }); }
    return [...by.values()].sort((a, b) => (a.cost ?? 1e9) - (b.cost ?? 1e9)).slice(0, 6);
}
const PRODUCT = "id, name, niche, seen, prints, offers, cost, price, rating, section, status, times, first_at, last_at, photos, detail, run_id, later_until";
/** What sorting needs of each known product: no more, it reads hundreds. */
const KNOWN = "id, seen, prints, offers, cost, price, status, times, last_at, photos, detail";

async function knowledge(b: string): Promise<{ own: Own[]; fit: ReturnType<typeof learnFit>; facts: Facts; past: Decided[]; now: number }> {
    const [own, facts, past] = await Promise.all([
        ownList(b),
        admin.rpc("finder_facts", { p_business: b }),
        admin.from("finder_products").select("niche, offers, price, status").eq("business_id", b).in("status", ["try", "made", "no"]).order("status_at", { ascending: false }).limit(300),
    ]);
    const f = (must(facts) || { bands: [] }) as { bands: Facts["bands"]; spend: number | null; incoming: number | null };
    return {
        own, fit: learnFit(own), now: Date.now(),
        // Meta charges 14% VAT on top of what it reports. A shop with no ads yet: the usual 65.
        facts: { bands: f.bands, ad: f.spend && f.incoming && f.incoming >= 100 ? Math.round(f.spend * 1.14 / f.incoming) : 65 },
        past: (past.data || []).map(p => ({ niche: p.niche, vendor: (p.offers as Offer[])?.[0]?.vendor || "", price: Number(p.price) || null, yes: p.status !== "no" }) as Decided),
    };
}

interface Group { posts: PostRow[]; product: ProductRow | null }
async function stepSort({ run, spend, until, add }: Work): Promise<Step> {
    const b = run.business_id, know = await knowledge(b);
    const posts = (must(await admin.from("finder_posts").select(POST).eq("run_id", run.id).not("seen", "is", null).limit(600)) || []) as unknown as PostRow[];
    for (const p of posts) if (p.out) add(`out:${p.out}`);
    const [known, ours] = await Promise.all([
        admin.from("finder_products").select(KNOWN).eq("business_id", b).gte("last_at", new Date(Date.now() - 45 * DAY).toISOString()).order("last_at", { ascending: false }).limit(1000),
        admin.from("finder_posts").select("prints, seen, out, own_ref").eq("business_id", b).not("own_ref", "is", null).neq("run_id", run.id).order("posted_at", { ascending: false }).limit(600),
    ]);
    const products = (must(known) || []) as unknown as ProductRow[], mine = ((ours.data || []) as unknown as PostRow[]);
    const bags = new Map<object, Set<string>>(), bag = (x: { seen: Seen | null }) => { let w = bags.get(x); if (!w) bags.set(x, w = wordsOf(x.seen?.ar, x.seen?.en)); return w; };
    const go = posts.filter(p => !p.out), rare = rarity([...go, ...products, ...mine].map(bag));
    let groups: Group[] = [];
    const changed: PostRow[] = [];
    // The same picture is the same product.
    for (const p of go) {
        const twin = mine.find(m => samePicture(m.prints, p.prints));
        if (twin) { changed.push({ ...p, out: twin.out, own_ref: twin.own_ref }); add("out:عندنا"); continue; }
        const product = products.find(x => samePicture(p.prints, x.prints)), g = product ? groups.find(x => x.product === product) : groups.find(x => x.posts.some(q => samePicture(p.prints, q.prints)));
        if (g) g.posts.push(p); else groups.push({ posts: [p], product: product || null });
    }
    // The same name with other pictures only may be: the pictures are put side by side.
    const near = (a: number | null, c: number | null) => !a || !c || Math.abs(Math.log(a / c)) < 0.4;
    // Suppliers name the same thing differently. For the ones that may be shown, what is of their kind at about their price is looked at too, whatever it is called.
    const guess = new Map(groups.map(g => [g, rate({ seen: g.posts[0].seen!, offers: g.posts.map(offerOf), times: 1, coverOnly: false, like: null }, know).rating]));
    groups.sort((x, y) => guess.get(y)! - guess.get(x)!);
    const asked = groups.flatMap((g, i) => {
        if (g.product) return [];
        const s = g.posts[0].seen!, mine = bag(g.posts[0]), gap = (c: number | null) => c && s.cost ? Math.abs(Math.log(c / s.cost)) : 1;
        const all = [
            ...products.map(p => ({ it: p as ProductRow | Group, seen: p.seen, cost: p.cost, picture: p.photos[0] || (p.detail as { photos?: string[] }).photos?.[0] })),
            ...groups.slice(0, i).filter(x => !x.product).map(x => ({ it: x as ProductRow | Group, seen: x.posts[0].seen!, cost: x.posts[0].seen!.cost, picture: x.posts[0].photos[0] })),
        ].filter(o => o.picture && near(s.cost, o.cost)).map(o => ({ ...o, s: alike(mine, wordsOf(o.seen.ar, o.seen.en), rare) }));
        const named = all.filter(o => o.s >= 0.3).sort((x, y) => y.s - x.s).slice(0, 4);
        const kin = i >= JUDGED || guess.get(g)! < THINK - 5 ? [] : all.filter(o => o.seen.niche === s.niche && !named.includes(o)).sort((x, y) => y.s - x.s || gap(x.cost) - gap(y.cost)).slice(0, 4);
        return [{ g, rounds: [named, kin].filter(r => r.length).map(r => r.map((o): Facing<ProductRow | Group> => ({ it: o.it, name: `${o.seen.ar} (${o.seen.en})`, picture: o.picture!, near: o.s }))) }];
    }).filter(x => x.rounds.length);
    const joins = new Map<Group, ProductRow | Group>();
    await each(asked, 16, until, async ({ g, rounds }) => {
        const s = g.posts[0].seen!;
        for (const others of rounds) {
            const { same } = await sideBySide(spend, { name: `${s.ar} (${s.en})`, picture: g.posts[0].photos[0] }, others);
            if (same) { joins.set(g, same); return; }
        }
    });
    const root = (x: ProductRow | Group): ProductRow | Group => { let r = x; while ("posts" in r && joins.has(r)) r = joins.get(r)!; return r; };
    for (const g of joins.keys()) {
        const to = root(g);
        const home = "posts" in to ? to : groups.find(x => x.product === to) ?? (() => { const n: Group = { posts: [], product: to }; groups.push(n); return n; })();
        home.posts.push(...g.posts); g.posts = [];
    }
    groups = groups.filter(g => g.posts.length);
    add("groups", groups.length);

    const fresh: { posts: PostRow[]; seen: Seen; offers: Offer[]; first: number; addon: boolean }[] = [];
    for (const g of groups) {
        const offers = joinOffers([...(g.product?.offers || []), ...g.posts.map(offerOf)]), newest = g.posts.reduce((a, p) => p.posted_at > a ? p.posted_at : a, g.posts[0].posted_at);
        if (!g.product) {
            const main = [...g.posts].sort((a, c) => (c.photos.length - a.photos.length) || (c.text.length - a.text.length))[0], seen = main.seen!;
            const r = rate({ seen, offers, times: 1, coverOnly: main.cover_only, like: null }, know);
            fresh.push({ posts: [main, ...g.posts.filter(p => p !== main)], seen, offers, first: r.rating, addon: r.adds !== null });
            continue;
        }
        const p = g.product, again = newest.slice(0, 10) > p.last_at.slice(0, 10), cost = offers.find(o => o.cost)?.cost ?? null, cheaper = !!p.cost && !!cost && cost < p.cost * 0.92;
        const d = p.detail as { like?: Like | null; cover?: boolean };
        const r = rate({ seen: p.seen, offers, times: p.times + (again ? 1 : 0), coverOnly: !!d.cover, like: d.like || null }, know);
        // Put off, and now cheaper: it comes back to be decided. What was turned down or taken stays so.
        const back = p.status === "later" && cheaper;
        if (cheaper && ["new", "later"].includes(p.status)) r.reasons = [`السعر نزل من ${p.cost} لـ ${cost}`, ...r.reasons].slice(0, 4);
        // One that was below the bar, and now is above it, has no pictures yet: it is looked at again like a new one.
        const risen = p.status === "new" && !p.photos.length && r.section !== "rest";
        const text = sound(g.posts[0].text.slice(0, 700)), photos = [...g.posts].sort((a, c) => c.photos.length - a.photos.length)[0].photos;
        must(await admin.from("finder_products").update({
            offers, cost, price: r.money?.price ?? p.price, rating: r.rating, section: risen ? "rest" : r.section, times: p.times + (again ? 1 : 0), last_at: newest > p.last_at ? newest : p.last_at,
            detail: { ...p.detail, ...detailOf(r), ...(risen ? { waiting: true, text, photos } : {}) }, updated_at: new Date().toISOString(), ...(back ? { status: "new", status_note: "السعر نزل", told_at: null } : {}), ...(back || risen ? { run_id: run.id } : {}),
        }).eq("id", p.id));
        for (const q of g.posts) changed.push({ ...q, product_id: p.id });
        add("again");
    }
    fresh.sort((a, c) => c.first - a.first);
    const take = [...fresh.filter(f => !f.addon).slice(0, JUDGED), ...fresh.filter(f => f.addon).slice(0, ADDONS)];
    for (const f of fresh) if (!take.includes(f)) { for (const p of f.posts) changed.push({ ...p, out: `تقييمه الأولي قليل (${f.first})` }); add("weak"); }
    if (take.length) {
        const rows = must(await admin.from("finder_products").insert(take.map(f => ({
            business_id: b, run_id: run.id, name: f.seen.ar, name_en: f.seen.en, niche: f.seen.niche, seen: f.seen, prints: [...new Set(f.posts.flatMap(p => p.prints))].slice(0, 8), offers: f.offers, cost: f.offers[0]?.cost ?? null,
            rating: 0, section: "rest", detail: { waiting: true, cover: f.posts[0].cover_only, text: sound(f.posts[0].text.slice(0, 700)), photos: f.posts[0].photos }, last_at: f.posts.reduce((a, p) => p.posted_at > a ? p.posted_at : a, f.posts[0].posted_at),
        }))).select("id")) as { id: string }[];
        take.forEach((f, i) => { for (const p of f.posts) changed.push({ ...p, product_id: rows[i].id }); });
    }
    for (let i = 0; i < changed.length; i += 150) must(await admin.from("finder_posts").upsert(changed.slice(i, i + 150), { onConflict: "business_id,key" }));
    return "judge";
}
const detailOf = (r: Rated) => ({ parts: r.parts, money: r.money, adds: r.adds, chance: Math.round(r.chance * 100) / 100, base: Math.round(r.base * 100) / 100, reasons: r.reasons, doubts: r.doubts });

// ---------------------------------------------------------------------------
async function stepJudge({ run, spend, until, add }: Work): Promise<Step> {
    const b = run.business_id, know = await knowledge(b);
    const { data } = await admin.from("finder_products").select(PRODUCT).eq("business_id", b).or(`run_id.eq.${run.id},last_at.gte.${new Date(Date.now() - 1.5 * DAY).toISOString()}`).eq("detail->>waiting", "true").limit(60);
    const nearest = nearestOf(know.own), first = new Map(((data || []) as unknown as ProductRow[]).map(p => [p, rate({ seen: p.seen, offers: p.offers, times: p.times, coverOnly: !!(p.detail as { cover?: boolean }).cover, like: null }, know).rating]));
    // The best first: the free models that see are few. What is far below the bar is held against ours only when it is called the same.
    const list = [...first.keys()].sort((x, y) => first.get(y)! - first.get(x)!);
    const near = new Map(list.map(p => [p.id, nearest({ seen: p.seen, prints: p.prints, text: (p.detail as { text: string }).text }, { among: o => o.active || (o.sold?.best || 0) >= 20, least: first.get(p)! < THINK - 12 ? 0.45 : undefined })]));
    await withThumbs(b, [...near.values()]);
    const tries = run.counts.judge_tries || 0; let blind = 0, done = 0;
    const left = await each(list, 9, until, async p => {
        const d = p.detail as { cover: boolean; text: string; photos: string[] };
        const pictures = (await Promise.all(d.photos.slice(0, 4).map(openPicture))).filter((x): x is Buffer => !!x), sheet = await sheetOf(pictures);
        if (!sheet) { await admin.from("finder_products").update({ detail: { ...d, waiting: false }, section: "rest" }).eq("id", p.id); return; }
        const { same: hit, kind: close, unseen } = await sideBySide(spend, { name: `${p.seen.ar} (${p.seen.en})`, picture: pictures[0] }, near.get(p.id)!);
        // Nobody could compare the pictures now: it waits for the next step. In the end its name decides, and the card says so.
        if (unseen && tries < JUDGES) { blind++; return; }
        done++;
        const seen = p.seen, out = hit ? `عندنا: ${tagOf(hit)}` : outBy(seen, d.text);
        if (out) {
            await admin.from("finder_posts").update({ out, product_id: null, own_ref: hit?.ref ?? null }).eq("business_id", b).eq("product_id", p.id);
            await admin.from("finder_products").delete().eq("id", p.id);
            add(hit ? "out:عندنا" : `out:${out}`);
            return;
        }
        const like: Like | null = close ? { ref: close.ref, name: shortName(close), sku: close.skus[0] || null, image: close.image, price: close.price, best: close.sold?.best || 0, net: close.sold?.net ?? null } : null;
        const offers = p.offers.map((o, i) => i === 0 && !o.cost && seen.cost ? { ...o, cost: seen.cost } : o), r = rate({ seen, offers, times: p.times, coverOnly: d.cover, like }, know);
        if (unseen) r.doubts.unshift(like ? `ممكن يكون عندك: ${tagOf(close!)}` : "ماتقارنش بصور منتجاتك، بص عليه");
        const photos: string[] = [];
        if (r.section !== "rest") for (const [i, pic] of pictures.slice(0, 4).entries()) {
            const small = await smallCopy(pic), path = `${b}/${p.id}/${i + 1}.webp`;
            if (small && !(await admin.storage.from("new-products").upload(path, small, { contentType: "image/webp", cacheControl: "31536000", upsert: true })).error) photos.push(admin.storage.from("new-products").getPublicUrl(path).data.publicUrl);
        }
        must(await admin.from("finder_products").update({ run_id: run.id, name: seen.ar, name_en: seen.en, niche: seen.niche, seen, offers, cost: offers.find(o => o.cost)?.cost ?? null, price: r.money?.price ?? null, rating: r.rating, section: r.section, photos, detail: { cover: d.cover, text: d.text, like, ...detailOf(r) }, updated_at: new Date().toISOString() }).eq("id", p.id));
        add(r.section === "rest" ? "weak" : "kept");
    });
    if (spend.over || run.hops > 26 || !left && !blind) return "cheap";
    if (blind) { if (done < 3) add("judge_tries"); await breathe(until); }
    return "judge";
}

// ---------------------------------------------------------------------------
/** What we sell and buy every month, offered by someone for less: the posts not yet known to be ours, against what sells. */
async function stepCheap({ run, spend, until, add }: Work): Promise<Step> {
    const b = run.business_id, own = await ownList(b), nearest = nearestOf(own.filter(o => o.active && o.cost && (o.sold?.last30 || 0) >= 4));
    const { data } = await admin.from("finder_posts").select(POST).eq("run_id", run.id).is("own_ref", null).is("product_id", null).not("seen", "is", null).limit(500);
    const list = ((data || []) as unknown as PostRow[]).filter(p => p.seen?.cost && p.photos.length)
        .map(p => ({ p, others: nearest({ seen: p.seen!, prints: p.prints, text: p.text }, { among: o => p.seen!.cost! < o.cost! * 0.95 && p.seen!.cost! > o.cost! * 0.4, least: 0.24, most: 3 }) })).filter(x => x.others.length);
    await withThumbs(b, list.map(x => x.others));
    const found: PostRow[] = [];
    let open = list;
    for (let k = 0; k < 2 && open.length && Date.now() < until - 8000; k++) {
        const blind: typeof list = [];
        await each(open, 14, until, async x => {
        const { p, others } = x, { same, unseen } = await sideBySide(spend, { name: `${p.seen!.ar} (${p.seen!.en})`, picture: p.photos[0] }, others);
        if (unseen) blind.push(x);
        if (same) found.push({ ...p, own_ref: same.ref, out: `عندنا: ${tagOf(same)}` });
        });
        open = blind;
        if (open.length && !k) await breathe(until - 8000);
    }
    if (found.length) must(await admin.from("finder_posts").upsert(found, { onConflict: "business_id,key" }));
    add("cheap_checked", list.length); add("out:عندنا", found.length);
    return "tell";
}

async function stepTell({ run, biz, add }: Work): Promise<Step> {
    add("told", await tellOwners(run.business_id, biz, run.id));
    return "done";
}
