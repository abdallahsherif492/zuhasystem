import { createHash } from "crypto";
import { admin, businessOf } from "@/lib/whatsapp/server";
import { withClaude } from "@/lib/ai/claude";
import { logRun } from "@/lib/ai/openrouter";
import { blindNow, EYES, JUDGE, rowsBeside, Spend, type Beside, type Facing } from "./ask";
import { SEEN_PROMPT, SEEN_SCHEMA } from "./look";
import type { Seen } from "./niches";
import { nearestOf, ownList, shortName, tagOf, withThumbs } from "./own";
import { fingerprint, keepPicture, openPicture, sheetOf } from "./photos";
import { rate, type Like, type Offer, type Own } from "./rate";
import { sound } from "./talk";
import { channelOf } from "./group";
import { postNow, priceLine, readChannels, type Channel } from "./telegram";
import { tellOwners } from "./tell";
import { alike, plain, rarity, wordsOf } from "./words";
import { DAY, detailOf, each, HOUR, knowledge, must, named, NOT_ONE, outBy, pages, samePicture, type Run, type Step, type Work } from "./work";

/**
 * One run of «منتجات جديدة», a step a call (each under a minute; the database makes the next call: finder_next):
 *  read     the channels' new posts
 *  own      what the shop sells and how it sold, once a day; a new product of ours is looked at once
 *  look     every post is read, and its picture LOOKED AT: what it is, how it looks, its price (also when it is printed on it)
 *  sort     the owner's rules throw out what never fits; the same product from two suppliers becomes one
 *  judge    every one of the rest is compared with the pictures of what we sell, rated and kept, the low rated too: nothing
 *           is lost, it is only further down
 *  cheap    what we already sell, offered for less than we pay
 *  tell     the best of the day on WhatsApp
 * A step that runs out of time leaves the rest to the next call of the same step; what nobody could look at today waits for
 * the next run. Free models do it all.
 */
/** A call ends at 60 seconds whatever it is doing: the questions stop at 44 (ask.ts), then pictures are kept and rows written. */
const STEP_MS = 34_000, HOPS = 60;
/** So many posts a step: what the one model that sees looks at in that time. */
const TAKE = 42;
/** Steps in which nearly nobody could be looked at, before the run goes on without them. */
const LOOKS = 3, JUDGES = 3;
/** Products of earlier runs, rated from words alone, that a run goes back to when it is through with the new ones. */
const OLD = 60;
const ORDER: Step[] = ["read", "own", "look", "sort", "judge", "cheap", "tell", "done"];
interface PostRow { business_id: string; key: string; run_id: string | null; vendor: string; url: string; posted_at: string; text: string; photos: string[]; cover_only: boolean; seen: Seen | null; prints: string[]; product_id: string | null; out: string | null; mark: string | null; own_ref: string | null }
/** What sorting needs of every known product: light, there are thousands. */
interface Known { id: string; name: string; name_en: string | null; niche: string; cost: number | null; prints: string[]; photos: string[]; status: string; last_at: string }
interface Detail { /** Not compared with ours, or not looked at, yet. */ waiting?: boolean; /** The run that could not. */ tried?: string; cover?: boolean; text?: string; photos?: string[]; like?: Like | null; doubt?: string | null; /** Given when its message for the group was made (group-post.ts). */ code?: string; /** Rated before pictures were looked at, and its post is gone. */ lost?: boolean; /** From an earlier run, looked at again: counted apart from today's. */ old?: boolean }
interface ProductRow { id: string; name: string; niche: string; seen: Seen; prints: string[]; offers: Offer[]; cost: number | null; price: number | null; rating: number; section: string; status: string; times: number; first_at: string; last_at: string; photos: string[]; detail: Detail; run_id: string | null; later_until: string | null }

/** The price before a cut, when the post says so («بدل 550», «كان 550»). */
const wasOf = (text: string, cost: number | null) => {
    const m = text.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).match(/(?:بدل(?:ا)?(?: من)?|كان(?:ت)?(?: ب)?)\s*(\d{2,5})/);
    return m && cost && Number(m[1]) > cost && Number(m[1]) < cost * 4 ? Number(m[1]) : null;
};
/** Free models are busy for a minute at a time: where nobody answered they get that long, at most to the end of the step. */
const breathe = async (until: number) => { const ms = Math.min(Math.max(blindNow() + 500, 4000), until - Date.now()); if (ms > 0) await new Promise(ok => setTimeout(ok, ms)); };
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
        next = await withClaude(run.business_id, "finder", () => STEPS[run.step]({ run, biz: biz?.theme_config, spend, until, counts, add, errors }));
    } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
        errors.push(`${run.step}: ${failed}`.slice(0, 200));
        // A step that keeps failing is passed over; the run still ends with what it has.
        next = run.hops >= HOPS - 8 || errors.filter(x => x.startsWith(`${run.step}:`)).length >= 2 ? ORDER[ORDER.indexOf(run.step) + 1] : run.step;
    }
    if (spend.over && !errors.includes(spend.last)) errors.push(spend.last);
    if (run.hops >= HOPS) next = "done";
    await admin.from("finder_runs").update({ step: next, counts, errors: errors.slice(-12), cost: Number(run.cost || 0) + spend.cost, touched_at: new Date().toISOString(), done_at: next === "done" ? new Date().toISOString() : null }).eq("id", run.id);
    if (spend.calls) await logRun({ businessId: run.business_id, kind: "product_finder", model: run.step === "own" || run.step === "judge" ? JUDGE : EYES, inputTokens: spend.tokensIn, outputTokens: spend.tokensOut, cost: spend.cost, ok: !spend.bad || spend.bad < spend.calls / 2, error: spend.last || null, summary: `${run.step}: ${spend.calls} calls` });
    if (next !== "done") await admin.rpc("finder_next", { p_run: run.id });
    return { step: run.step, next, counts, ...(failed ? { error: failed } : {}) };
}

const STEPS: Record<Step, (w: Work) => Promise<Step>> = { read: stepRead, own: stepOwn, look: stepLook, sort: stepSort, judge: stepJudge, cheap: stepCheap, shops: async () => "tell", ads: async () => "tell", size: async () => "tell", tell: stepTell, done: async () => "done" };

// ---------------------------------------------------------------------------
async function stepRead({ run, add, errors }: Work): Promise<Step> {
    const b = run.business_id, rows = (must(await admin.from("finder_channels").select("username, vendor, last_post").eq("business_id", b).eq("enabled", true)) || []) as (Channel & { last_post: number | null })[];
    const { posts, cursors, errors: bad } = await readChannels(rows, Object.fromEntries(rows.filter(r => r.last_post).map(r => [r.username, r.last_post!])), { firstHours: 96, budgetMs: 28_000 });
    errors.push(...bad);
    // Its price may have come as a message of its own: it is the last line, and stays when a long text is cut.
    const words = (p: (typeof posts)[number]) => { const last = p.now ? p.text.slice(p.text.lastIndexOf("\n")) : ""; return sound(p.text.length > 900 ? p.text.slice(0, 900 - last.length) + last : p.text); };
    for (let i = 0; i < posts.length; i += 200) must(await admin.from("finder_posts").upsert(posts.slice(i, i + 200).map(p => ({
        business_id: b, key: p.key, run_id: run.id, vendor: p.vendor, url: p.url, posted_at: p.at, text: words(p), photos: p.photos, cover_only: p.coverOnly, out: p.photos.length ? null : "من غير صورة",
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

/** What was never chosen: six weeks after it was last offered (three for the low rated), the row and its pictures go. */
async function clearOld(b: string) {
    const before = (days: number) => new Date(Date.now() - days * DAY).toISOString();
    const { data } = await admin.from("finder_products").select("id, photos").eq("business_id", b).in("status", ["new", "no"]).or(`last_at.lt.${before(42)},and(section.eq.rest,status.eq.new,last_at.lt.${before(21)})`).limit(300);
    if (!data?.length) return;
    const files = data.flatMap(p => ((p.photos || []) as string[]).map(u => u.split("/new-products/")[1]).filter(Boolean));
    if (files.length) await admin.storage.from("new-products").remove(files);
    for (let i = 0; i < data.length; i += 100) await admin.from("finder_products").delete().in("id", data.slice(i, i + 100).map(p => p.id));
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
/** What was told from words alone, or before looks were asked for, still has to be seen. */
const unseen = (s: Seen | null | undefined) => !s || !!s.blind || s.look === undefined;
async function stepLook({ run, spend, until, add, errors }: Work): Promise<Step> {
    // With what an earlier run could not look at.
    const recent = new Date(Date.now() - 3 * DAY).toISOString(), all = (must(await admin.from("finder_posts").select(POST).eq("business_id", run.business_id).gte("created_at", recent).is("out", null).is("product_id", null).or("seen.is.null,seen->>blind.eq.true").order("posted_at", { ascending: false }).limit(600)) || []) as unknown as PostRow[];
    const posts = all.slice(0, TAKE), done: PostRow[] = [];
    await each(posts, TAKE, until, async p => {
        if (spend.over) return;
        const openAll = async () => (await Promise.all(p.photos.slice(0, 4).map(openPicture))).filter((x): x is Buffer => !!x);
        let pictures = await openAll();
        // A picture's link lives some days: the post itself has a new one.
        if (!pictures.length) { const m = channelOf(p.url), now = m ? await postNow(m[1], p.vendor, Number(m[2])).catch(() => null) : null; if (now?.photos.length) { p.photos = now.photos.slice(0, 4); pictures = await openAll(); } }
        if (!pictures.length) { done.push({ ...p, run_id: run.id, out: "الصورة مافتحتش" }); return; }
        const sheet = await sheetOf(pictures), prints = (await Promise.all(pictures.slice(0, 3).map(fingerprint))).filter((x): x is string => !!x && !/^(0+|f+)$/.test(x));
        // The suppliers post the same thing day after day: the same words with the same picture were looked at already.
        const mark = prints[0] ? createHash("sha1").update(`${plain(p.text)}|${prints[0]}`).digest("hex").slice(0, 20) : null;
        const { data: before } = mark ? await admin.from("finder_posts").select("seen").eq("business_id", p.business_id).eq("mark", mark).not("seen->look", "is", null).limit(3) : { data: null };
        const known = before?.map(x => x.seen as Seen).find(s => !unseen(s));
        const seen = known ?? await spend.ask<Seen>(EYES, SEEN_PROMPT, `Supplier: ${p.vendor}\nText:\n${p.text}`, sheet ? [sheet] : [], SEEN_SCHEMA, { told: p.seen ? { ...p.seen, blind: undefined } : null, enough: s => !!outBy(s, p.text)?.sure });
        if (known) add("looked_before");
        if (!seen) return;
        // The price that came after it is today's; the one in its own words was before.
        const now = priceLine(p.text.slice(p.text.lastIndexOf("\n") + 1)), was = wasOf(p.text, seen.cost) ?? (seen.was && seen.cost && seen.was > seen.cost * 1.05 && seen.was < seen.cost * 4 ? seen.was : null);
        const priced = now && now >= 5 ? { cost: now, was: [seen.cost, was].find(x => x && x > now * 1.03 && x < now * 4) ?? null } : { was }, out = outBy(seen, p.text);
        // What only its words say, the picture still has to confirm.
        done.push({ ...p, run_id: run.id, seen: named({ ...seen, ...priced }, p.text), prints, mark, out: out && (out.sure || !seen.blind) ? out.why : null });
    });
    for (let i = 0; i < done.length; i += 150) must(await admin.from("finder_posts").upsert(done.slice(i, i + 150), { onConflict: "business_id,key" }));
    const settled = done.filter(p => p.out || !unseen(p.seen)).length, left = all.length - settled;
    add("looked", settled);
    if (left <= 0) return "sort";
    if (settled < 5) add("tries");
    if (spend.over || (run.counts.tries || 0) + Number(settled < 5) >= LOOKS || run.hops > 30) { errors.push(`${left} بوست لسه ماتبصش على صورهم: الموديلات المجانية زحمة، والبحث الجاي هيكمّلهم`); return "sort"; }
    if (settled < 5) await breathe(until);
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
const KNOWN = "id, name, name_en, niche, cost, prints, photos, status, last_at";

interface Group { posts: PostRow[]; product: Known | null }
async function stepSort({ run, spend, until, add }: Work): Promise<Step> {
    const b = run.business_id, know = await knowledge(b), since = new Date(Date.now() - 45 * DAY).toISOString();
    const posts = (must(await admin.from("finder_posts").select(POST).eq("run_id", run.id).not("seen", "is", null).limit(900)) || []) as unknown as PostRow[];
    const [products, ours] = await Promise.all([
        pages<Known>((from, to) => admin.from("finder_products").select(KNOWN).eq("business_id", b).gte("last_at", since).order("last_at", { ascending: false }).order("id").range(from, to)),
        admin.from("finder_posts").select("prints, seen, out, own_ref").eq("business_id", b).not("own_ref", "is", null).neq("run_id", run.id).order("posted_at", { ascending: false }).limit(600),
    ]);
    for (const p of posts) if (p.out) add(`out:${p.out}`);
    const mine = ((ours.data || []) as unknown as PostRow[]), bags = new Map<object, Set<string>>();
    const bag = (x: PostRow | Known) => { let w = bags.get(x); if (!w) bags.set(x, w = "name" in x ? wordsOf(x.name, x.name_en) : wordsOf(x.seen?.ar, x.seen?.en)); return w; };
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
    // Suppliers name the same thing differently: what is of its kind at about its price is looked at too, whatever it is called.
    const guess = new Map(groups.map(g => [g, rate({ seen: g.posts[0].seen!, offers: g.posts.map(offerOf), times: 1, coverOnly: false, like: null }, know).rating]));
    groups.sort((x, y) => guess.get(y)! - guess.get(x)!);
    const asked = groups.flatMap((g, i) => {
        if (g.product) return [];
        const s = g.posts[0].seen!, words = bag(g.posts[0]), gap = (c: number | null) => c && s.cost ? Math.abs(Math.log(c / s.cost)) : 1;
        const all = [
            ...products.map(p => ({ it: p as Known | Group, ar: p.name, en: p.name_en, niche: p.niche, cost: Number(p.cost) || null, picture: p.photos[0], words: bag(p) })),
            ...groups.slice(0, i).filter(x => !x.product).map(x => { const o = x.posts[0]; return { it: x as Known | Group, ar: o.seen!.ar, en: o.seen!.en, niche: o.seen!.niche as string, cost: o.seen!.cost, picture: o.photos[0], words: bag(o) }; }),
        ].filter(o => o.picture && near(s.cost, o.cost)).map(o => ({ ...o, s: alike(words, o.words, rare) }));
        const called = all.filter(o => o.s >= 0.3).sort((x, y) => y.s - x.s).slice(0, 4);
        const kin = all.filter(o => o.niche === s.niche && o.s >= 0.12 && !called.includes(o)).sort((x, y) => y.s - x.s || gap(x.cost) - gap(y.cost)).slice(0, 6 - called.length);
        return [{ g, name: `${s.ar} (${s.en})`, picture: g.posts[0].photos[0], others: [...called, ...kin].map((o): Facing<Known | Group> => ({ it: o.it, name: `${o.ar} (${o.en})`, picture: o.picture, near: o.s })) }];
    }).filter(x => x.others.length);
    const joins = new Map<Group, Known | Group>();
    const printsOf = (x: Known | Group) => "posts" in x ? x.posts.flatMap(p => p.prints) : x.prints;
    for (const [x, { same }] of await rowsBeside<Known | Group, (typeof asked)[number]>(spend, asked, until, (x, it) => samePicture(printsOf(x.g), printsOf(it)))) if (same) joins.set(x.g, same);
    const root = (x: Known | Group): Known | Group => { let r = x; while ("posts" in r && joins.has(r)) r = joins.get(r)!; return r; };
    for (const g of joins.keys()) {
        const to = root(g);
        const home = "posts" in to ? to : groups.find(x => x.product === to) ?? (() => { const n: Group = { posts: [], product: to }; groups.push(n); return n; })();
        home.posts.push(...g.posts); g.posts = [];
    }
    groups = groups.filter(g => g.posts.length);
    add("groups", groups.length);

    const met = groups.flatMap(g => g.product ? [g.product.id] : []), whole = new Map<string, ProductRow>();
    for (let i = 0; i < met.length; i += 80) for (const p of (must(await admin.from("finder_products").select(PRODUCT).in("id", met.slice(i, i + 80))) || []) as unknown as ProductRow[]) whole.set(p.id, p);
    const fresh: { posts: PostRow[]; seen: Seen; offers: Offer[]; first: number; doubt: string | null }[] = [];
    for (const g of groups) {
        const p = g.product ? whole.get(g.product.id) : null, offers = joinOffers([...(p?.offers || []), ...g.posts.map(offerOf)]), newest = g.posts.reduce((a, q) => q.posted_at > a ? q.posted_at : a, g.posts[0].posted_at);
        if (!p) {
            const main = [...g.posts].sort((a, c) => Number(unseen(a.seen)) - Number(unseen(c.seen)) || (c.photos.length - a.photos.length) || (c.text.length - a.text.length))[0], seen = main.seen!;
            const o = outBy(seen, main.text), doubt = o ? o.doubt ?? `ممكن يكون ${o.why}: بص على صورته` : null;
            fresh.push({ posts: [main, ...g.posts.filter(q => q !== main)], seen, offers, first: rate({ seen, offers, times: 1, coverOnly: main.cover_only, like: null, doubt }, know).rating, doubt });
            continue;
        }
        const again = newest.slice(0, 10) > p.last_at.slice(0, 10), cost = offers.find(o => o.cost)?.cost ?? null, cheaper = !!p.cost && !!cost && cost < p.cost * 0.92, d = p.detail;
        // One that was only read before, and now was looked at, is known better.
        const look = unseen(p.seen) ? g.posts.find(q => !unseen(q.seen))?.seen : null, seen = look ? { ...look, ar: p.seen.ar, en: p.seen.en, cost: p.seen.cost ?? look.cost, was: p.seen.was } : p.seen;
        const r = rate({ seen, offers, times: p.times + (again ? 1 : 0), coverOnly: !!d.cover, like: d.like || null, doubt: d.doubt }, know);
        // Put off, and now cheaper: it comes back to be decided. What was turned down or taken stays so.
        const back = p.status === "later" && cheaper;
        if (cheaper && ["new", "later"].includes(p.status)) r.reasons = [`السعر نزل من ${p.cost} لـ ${cost}`, ...r.reasons].slice(0, 4);
        // One whose pictures were not kept, or that is still to be seen, goes on like a new one.
        const risen = p.status === "new" && (!p.photos.length || unseen(seen));
        const text = sound(g.posts[0].text.slice(0, 900)), photos = [...g.posts].sort((a, c) => c.photos.length - a.photos.length)[0].photos;
        must(await admin.from("finder_products").update({
            seen, offers, cost, price: r.money?.price ?? p.price, rating: r.rating, section: p.photos.length ? r.section : "rest", times: p.times + (again ? 1 : 0), last_at: newest > p.last_at ? newest : p.last_at,
            detail: { ...d, ...detailOf(r), ...(risen ? { waiting: true, text, photos } : {}) }, updated_at: new Date().toISOString(), ...(back ? { status: "new", status_note: "السعر نزل", told_at: null } : {}), ...(back || risen ? { run_id: run.id } : {}),
        }).eq("id", p.id));
        for (const q of g.posts) changed.push({ ...q, product_id: p.id });
        add("again");
    }
    fresh.sort((a, c) => c.first - a.first);
    for (let i = 0; i < fresh.length; i += 100) {
        const some = fresh.slice(i, i + 100), rows = must(await admin.from("finder_products").insert(some.map(f => ({
            business_id: b, run_id: run.id, name: f.seen.ar, name_en: f.seen.en, niche: f.seen.niche, seen: f.seen, prints: [...new Set(f.posts.flatMap(p => p.prints))].slice(0, 8), offers: f.offers, cost: f.offers[0]?.cost ?? null, rating: f.first, section: "rest",
            detail: { waiting: true, doubt: f.doubt, cover: f.posts[0].cover_only, text: sound(f.posts[0].text.slice(0, 900)), photos: f.posts[0].photos } satisfies Detail, last_at: f.posts.reduce((a, p) => p.posted_at > a ? p.posted_at : a, f.posts[0].posted_at),
        }))).select("id")) as { id: string }[];
        some.forEach((f, j) => { for (const p of f.posts) changed.push({ ...p, product_id: rows[j].id }); });
    }
    for (let i = 0; i < changed.length; i += 150) must(await admin.from("finder_posts").upsert(changed.slice(i, i + 150), { onConflict: "business_id,key" }));
    return "judge";
}

// ---------------------------------------------------------------------------
/** The best of what earlier runs rated without a look at its pictures (and hid), with its post opened again. */
async function earlier(b: string, runId: string): Promise<ProductRow[]> {
    const { data } = await admin.from("finder_products").select(PRODUCT).eq("business_id", b).eq("status", "new").is("seen->look", null).is("detail->lost", null).gte("last_at", new Date(Date.now() - 12 * DAY).toISOString()).order("rating", { ascending: false }).order("id").limit(120);
    const list = ((data || []) as unknown as ProductRow[]).filter(p => p.detail.tried !== runId).slice(0, 30);
    await each(list, 8, Date.now() + 12_000, async p => {
        for (const o of p.offers) {
            const m = channelOf(o.url), post = m ? await postNow(m[1], o.vendor, Number(m[2])).catch(() => null) : null;
            if (post?.photos.length) { p.detail = { ...p.detail, photos: post.photos.slice(0, 4), text: sound((post.text || p.detail.text || "").slice(0, 900)), cover: post.coverOnly }; return; }
        }
        p.detail = { ...p.detail, photos: p.photos, lost: !p.photos.length };
    });
    return list;
}
async function stepJudge({ run, spend, until, add }: Work): Promise<Step> {
    const b = run.business_id, know = await knowledge(b), tries = run.counts.judge_tries || 0;
    const { data } = await admin.from("finder_products").select(PRODUCT).eq("business_id", b).eq("status", "new").gte("updated_at", new Date(Date.now() - 3 * DAY).toISOString()).eq("detail->>waiting", "true").order("rating", { ascending: false }).limit(400);
    const all = ((data || []) as unknown as ProductRow[]).filter(p => p.detail.tried !== run.id), back = !all.length && tries < JUDGES && (run.counts.old || 0) < OLD && run.hops < HOPS - 14, list = back ? await earlier(b, run.id) : all.slice(0, 30), nearest = nearestOf(know.own);
    if (!list.length) return "cheap";
    const near = new Map(list.map(p => [p.id, nearest({ seen: p.seen, prints: p.prints, text: p.detail.text || "" }, { among: o => o.active || (o.sold?.best || 0) >= 20, most: 5 })]));
    await withThumbs(b, [...near.values()]);
    const open = new Map<string, Buffer[]>();
    await each(list, 10, until, async p => { open.set(p.id, (await Promise.all((p.detail.photos || []).slice(0, 4).map(openPicture))).filter((x): x is Buffer => !!x)); });
    // What nobody could look at before is looked at first, and what was seen is kept at once: its rating waits for that.
    const dark = tries < JUDGES ? list.filter(p => unseen(p.seen) && open.get(p.id)?.length) : [];
    let lit = 0;
    await each(dark, 30, until, async p => {
        const text = p.detail.text || "", sheet = await sheetOf(open.get(p.id)!), seen = sheet ? await spend.ask<Seen>(EYES, SEEN_PROMPT, `Text:\n${text}`, [sheet], SEEN_SCHEMA, { told: p.seen }) : null;
        if (!seen || unseen(seen)) return;
        lit++;
        p.seen = named({ ...seen, ar: seen.ar || p.seen.ar, en: seen.en || p.seen.en, cost: p.seen.cost ?? seen.cost, was: p.seen.was }, text);
        must(await admin.from("finder_products").update({ seen: p.seen, detail: { ...p.detail, waiting: true, ...(back ? { old: true } : {}) }, updated_at: new Date().toISOString() }).eq("id", p.id));
    });
    if (dark.length && (back || Date.now() > until - 12_000)) {
        if (back) { add("old", Math.max(lit, 1)); for (const p of list.filter(p => p.detail.lost)) must(await admin.from("finder_products").update({ detail: p.detail }).eq("id", p.id)); }
        if (lit < 3) { add("judge_tries"); await breathe(until); }
        return spend.over ? "cheap" : "judge";
    }
    const ours = (prints: string[], o: Own) => !!o.print && samePicture(prints, [o.print]), rows = list.map((p): Beside<Own> & { p: ProductRow } => ({ p, name: `${p.seen.ar} (${p.seen.en})`, picture: open.get(p.id)?.[0], others: near.get(p.id)! })), met = await rowsBeside<Own, (typeof rows)[number]>(spend, rows, until, (x, o) => ours(x.p.prints, o));
    let done = 0;
    await each(rows, 8, Date.now() + 9000, async row => {
        const { p } = row, d = p.detail, found = met.get(row), pictures = open.get(p.id) || [], blind = unseen(p.seen), text = d.text || "";
        // Nobody could look now: it waits for the next step. In the end its name decides, the card says so, and the next run looks again.
        if ((!found || blind) && pictures.length && tries < JUDGES) return;
        done++;
        const seen = p.seen, rule = outBy(seen, text), gone = blind && !rule?.sure ? null : rule, out = found?.same ? `عندنا: ${tagOf(found.same)}` : gone?.why ?? null;
        if (out) {
            await admin.from("finder_posts").update({ out, product_id: null, own_ref: found?.same?.ref ?? null }).eq("business_id", b).eq("product_id", p.id);
            await admin.from("finder_products").delete().eq("id", p.id).eq("status", "new");
            add(found?.same ? "out:عندنا" : `out:${out}`);
            return;
        }
        const close = found?.kind ?? null, like: Like | null = close ? { ref: close.ref, name: shortName(close), sku: close.skus[0] || null, image: close.image, price: close.price, best: close.sold?.best || 0, net: close.sold?.net ?? null } : found ? null : d.like ?? null;
        const doubt = blind ? d.doubt ?? null : null, offers = p.offers.map((o, i) => i === 0 && !o.cost && seen.cost ? { ...o, cost: seen.cost } : o), r = rate({ seen, offers, times: p.times, coverOnly: !!d.cover, like, doubt }, know);
        if (!found && near.get(p.id)!.length) r.doubts.unshift("لسه ماتقارنش بصور منتجاتك، بص عليه");
        if (found?.maybe) r.doubts.unshift(`ممكن يكون هو نفسه ${tagOf(found.maybe)} اللي عندك، بص عليه`);
        // What its words alone make doubtful is not put forward before it is seen.
        const section = doubt ? "rest" : r.section, good = section !== "rest", later = (!found || blind) && pictures.length > 0;
        // The good ones keep all their pictures; the rest one small one.
        const photos: string[] = [];
        for (const [i, pic] of pictures.slice(0, good ? 4 : 1).entries()) { const url = await keepPicture(pic, `${b}/${p.id}/${i + 1}.webp`, good ? 560 : 380); if (url) photos.push(url); }
        const detail: Detail = { cover: d.cover, text, like, doubt, ...(d.code ? { code: d.code } : {}), ...(d.lost ? { lost: true } : {}), ...(d.old && later ? { old: true } : {}), ...(later ? { waiting: true, tried: run.id, photos: d.photos } : {}) };
        must(await admin.from("finder_products").update({ run_id: run.id, name: seen.ar, name_en: seen.en, niche: seen.niche, seen, offers, cost: offers.find(o => o.cost)?.cost ?? null, price: r.money?.price ?? null, rating: r.rating, section, ...(photos.length ? { photos } : {}), detail: { ...detail, ...detailOf(r) }, updated_at: new Date().toISOString() }).eq("id", p.id));
        add(d.old || back ? good ? "old_kept" : "old_low" : good ? "kept" : "low");
    });
    if (spend.over || run.hops > HOPS - 8) return "cheap";
    if (done < 3) { add("judge_tries"); await breathe(until); }
    return "judge";
}

// ---------------------------------------------------------------------------
/** What we sell and buy every month, offered by someone for less: the posts not yet known to be ours, against what sells. */
async function stepCheap({ run, spend, until, add }: Work): Promise<Step> {
    const b = run.business_id, own = await ownList(b), nearest = nearestOf(own.filter(o => o.active && o.cost && (o.sold?.last30 || 0) >= 4)), from = run.counts.cheap_from || 0;
    const { data } = await admin.from("finder_posts").select(POST).eq("run_id", run.id).is("product_id", null).not("seen", "is", null).order("key").limit(600);
    const list = ((data || []) as unknown as PostRow[]).filter(p => p.seen?.cost && p.photos.length && p.out !== NOT_ONE)
        .map(p => ({ p, name: `${p.seen!.ar} (${p.seen!.en})`, picture: p.photos[0], others: p.own_ref ? [] : nearest({ seen: p.seen!, prints: p.prints, text: p.text }, { among: o => p.seen!.cost! < o.cost! * 0.95 && p.seen!.cost! > o.cost! * 0.4, least: 0.24, most: 3 }) })).filter(x => x.others.length);
    const some = list.slice(from, from + 30);
    await withThumbs(b, some.map(x => x.others));
    const found: PostRow[] = [];
    for (const [{ p }, { same }] of await rowsBeside<Own, (typeof some)[number]>(spend, some, until, (x, o) => !!o.print && samePicture(x.p.prints, [o.print]))) { if (same) found.push({ ...p, own_ref: same.ref, out: `عندنا: ${tagOf(same)}` }); }
    if (found.length) must(await admin.from("finder_posts").upsert(found, { onConflict: "business_id,key" }));
    add("cheap_checked", some.length); add("out:عندنا", found.length); add("cheap_from", some.length);
    return list.length > from + some.length && !spend.over && run.hops < HOPS - 4 ? "cheap" : "tell";
}

async function stepTell({ run, biz, add }: Work): Promise<Step> {
    add("told", await tellOwners(run.business_id, biz, run.id));
    return "done";
}
