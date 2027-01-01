import { plain } from "./words";

/**
 * «منتجات جديدة», where it begins: the suppliers' public Telegram channels, read from their public pages
 * (t.me/s/<name>: no account, no bot), turned into products. Most suppliers post a product's pictures one by one and then
 * its text, sometimes hours later; its price may follow as a message of its own. Others post a picture with the name and
 * the price printed on it and not a word beside: each of those is a product too (a third of one channel's are).
 */

export interface Post {
    /** "<channel>/<post>" of the text. */
    key: string; channel: string; vendor: string; at: string; url: string; text: string;
    /** Real pictures first, then video covers. The links die after some days: what is kept is saved (photos.ts). */
    photos: string[]; video: boolean; coverOnly: boolean;
    /** The price posted on its own right after it («عرض الجمعه ب 75ج»): what it costs now. */
    now?: number | null;
}
export interface Channel { username: string; vendor: string }
interface Message { id: number; date: string; photos: string[]; thumbs: string[]; text: string; video: boolean }

/** Pictures with a longer silence between them than this are not of one product (minutes). */
const SILENCE = 6;
/** The last ones before a text are its pictures: one supplier writes them up to sixteen hours later. When the text came on a picture of its own, only what was sent with it. */
const BEFORE_MIN = 18 * 60, ALBUM_MIN = 2;
/** So long pictures without words wait for them: nearly all come within an hour and a half, and a whole set of one thing's pictures longer. Words that come later still know theirs again. */
const WORDS_MIN = 90, SET = 5, SET_MIN = 10 * 60;
/** A price on its own belongs to the text before it, this long after at the most; a text younger than that other mark may still be waiting for its price. */
const AFTER_MIN = 20, YOUNG_MIN = 8;
const MAX_PICTURES = 4, MAX_ALONE = 12, MAX_PAGES = 70;
const UA = "Mozilla/5.0 (compatible; product-reader/1.0)";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));

/** One page of a channel: its messages, oldest first. A video counts by its cover picture. */
export function parsePage(html: string): Message[] {
    // Service messages (pinned, deleted) are not posts.
    return html.split('<div class="tgme_widget_message_wrap').slice(1).filter(b => !/service_message|message_deleted/.test(b)).map(b => {
        const text = b.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
        return {
            id: Number((b.match(/data-post="[^/"]+\/(\d+)"/) || [])[1]),
            date: (b.match(/<time datetime="([^"]+)"/) || [])[1] || "",
            photos: [...b.matchAll(/tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/g)].map(m => m[1]),
            thumbs: [...b.matchAll(/tgme_widget_message_video_thumb"[^>]*background-image:url\('([^']+)'\)/g)].map(m => m[1]),
            text: text ? unescape(text[1].replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "")).trim() : "",
            video: /tgme_widget_message_video/.test(b),
        };
    }).filter(m => m.id && m.date);
}

const PRICE_WORD = /^(?:ال)?(?:عرض|عروض|سعر|سعره|بسعر|بدل|خصم|تخفيض|ب|ج|جم|جنيه|le|egp)$/;
const FILLER = /^(?:و?ال)?(?:جمعه|اسبوع|يوم|نهارده|ان|دلوقتي|خاص|محدود|فقط+|و?بس+|وصل|بقي|بقت|كان|كانت|من|الي|ل|لل|جمله|قطعه|للقطعه|حرق|نهايي|جديد|لفتره|محدوده|فتره|هايل|تحفه)$/;
/** A text that is only a price: «عرض الجمعه ب 75ج فقططط», «السعر الان 120 بدل 150». Null for anything that says more. */
export function priceLine(text: string): number | null {
    // «عرض الجمعة 25/12» is a date, «225ج × 50ق» a carton.
    if (text.length > 80 || /\d\s*[/×*x-]\s*\d/i.test(text)) return null;
    const words = plain(text.normalize("NFKC")).split(" "), numbers = words.filter(w => /^\d{1,5}$/.test(w)).map(Number).filter(n => n >= 3);
    if (!numbers.length || numbers.length > (words.some(w => /^(?:بدل|كان|كانت|من)$/.test(w)) ? 2 : 1) || !words.some(w => PRICE_WORD.test(w))) return null;
    return words.every(w => /^\d+$/.test(w) || PRICE_WORD.test(w) || FILLER.test(w)) ? Math.min(...numbers) : null;
}
const CAPTION = /^(?:صور|صوره|فيديو|فديو|علي|ع|الطبيعه|طبيعه|طبيعي|حقيقي|حقيقيه|واقعيه|للمنتج|المنتج|من|و|في)$/;
/** Signs only, or «صور على الطبيعة»: a picture's caption, not a product's words. */
export function wordless(text: string): boolean {
    const w = plain(text);
    return !/\d/.test(w) && (w.length < 2 || w.split(" ").every(x => CAPTION.test(x)));
}

/** The messages since `afterId` (or since `since` the first time), back to front, until the deadline. What was read before and lies on the same pages comes along: a late text finds its pictures there. */
async function messages(username: string, afterId: number | null, since: number, deadline: number): Promise<{ list: Message[]; complete: boolean }> {
    let url = `https://t.me/s/${username}`, complete = false;
    const all = new Map<number, Message>();
    for (let page = 0; page < MAX_PAGES && Date.now() < deadline; page++) {
        let html = "";
        for (let attempt = 0; attempt < 3; attempt++) {
            const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
            if (res?.ok) { html = await res.text(); break; }
            if (attempt === 2) throw new Error(`${username}: ${res?.status ?? "مفيش رد"}`);
            await sleep(700 * (attempt + 1));
        }
        const found = parsePage(html);
        if (!found.length) { complete = true; break; }
        for (const m of found) all.set(m.id, m);
        const oldest = found[0];
        if (Date.parse(oldest.date) < since || (afterId && oldest.id <= afterId)) { complete = true; break; }
        url = `https://t.me/s/${username}?before=${oldest.id}`;
        await sleep(120);
    }
    return { list: [...all.values()].sort((a, b) => a.id - b.id).filter(m => Date.parse(m.date) >= since), complete };
}

const at = (m: Message) => Date.parse(m.date), shows = (m: Message) => m.photos.length + m.thumbs.length > 0;
/**
 * Messages, oldest first, as products. `cursor`: how far they were used up; what still waits (pictures for their words, a
 * text for its price) lies after it and is read again. What lies before `after` was used already: it only lends its pictures.
 */
export function toPosts(list: Message[], ch: Channel, o: { after?: number | null; now?: number; /** Pictures of one post, when they are to be saved: all of them, and a video's cover only when there is nothing else. */ most?: number } = {}): { posts: Post[]; cursor: number | null } {
    const posts: Post[] = [], after = o.after || 0, now = o.now ?? Date.now(), link = (id: number) => `https://t.me/${ch.username}/${id}`;
    /** Pictures with no words yet, those of one moment together. */
    let waiting: Message[][] = [], last: Message | null = null;
    const alone = (burst: Message[]) => {
        const each = burst.filter(m => m.id > after).flatMap(m => [...m.photos.map(p => ({ p, cover: false })), ...m.thumbs.map(p => ({ p, cover: true }))].map(({ p, cover }, i) => ({ m, p, cover, id: m.id + i })));
        for (const { m, p, cover, id } of each.slice(0, MAX_ALONE)) posts.push({ key: `${ch.username}/${id}`, channel: ch.username, vendor: ch.vendor, at: m.date, url: link(id), text: "", photos: [p], video: cover, coverOnly: cover, now: null });
    };
    for (const m of list) {
        if (!m.text || (shows(m) && wordless(m.text))) {
            if (!shows(m)) continue;
            const burst = waiting.at(-1), before = burst?.at(-1);
            if (burst && before && at(m) - at(before) <= SILENCE * 60_000) burst.push(m); else waiting.push([m]);
            continue;
        }
        const own = shows(m), burst = waiting.at(-1), mine = burst && at(m) - at(burst.at(-1)!) <= (own ? ALBUM_MIN : BEFORE_MIN) * 60_000 ? burst : null;
        // Two texts with no picture between them: the second is the first one's price, or the rest of its words.
        if (!own && !burst) {
            const price = priceLine(m.text), close = last && at(m) - at(last) <= AFTER_MIN * 60_000, post = posts.at(-1);
            if (close && (price || plain(last!.text).length < 8)) {
                if (post && post.key === `${ch.username}/${last!.id}` && m.id > after) { post.text = `${post.text}\n${m.text}`; post.now = price ?? post.now; }
                continue;
            }
            if (price) continue;
        }
        for (const b of waiting) if (b !== mine) alone(b);
        waiting = [];
        last = m;
        if (m.id <= after) continue;
        const parts = own ? [m, ...(mine || [])] : mine || [], real = parts.flatMap(p => p.photos);
        posts.push({
            key: `${ch.username}/${m.id}`, channel: ch.username, vendor: ch.vendor, at: m.date, url: link(m.id), text: m.text,
            photos: [...real, ...(o.most && real.length ? [] : parts.flatMap(p => p.thumbs))].slice(0, o.most ?? MAX_PICTURES), video: parts.some(p => p.video), coverOnly: !real.length && parts.some(p => p.thumbs.length > 0), now: null,
        });
    }
    let cursor = list.at(-1)?.id ?? null;
    const tail = waiting.pop();
    waiting.forEach(alone);
    if (tail && now - at(tail.at(-1)!) < (tail.length < SET ? WORDS_MIN : SET_MIN) * 60_000 && tail.at(-1)!.id > after) cursor = list.filter(m => m.id < tail[0].id).at(-1)?.id ?? null;
    else if (tail) alone(tail);
    return { posts, cursor };
}

/** One post as its channel shows it now, with all its pictures and whole words. Null when it is no longer there. */
export async function postNow(username: string, vendor: string, id: number): Promise<Post | null> {
    // What came right after it may be its price or the rest of its words.
    const html = await fetch(`https://t.me/s/${username}?before=${id + 12}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12_000) }).then(r => r.ok ? r.text() : "").catch(() => "");
    return toPosts(parsePage(html), { username, vendor }, { most: 12, now: Date.now() + 3_600_000 }).posts.find(p => p.key === `${username}/${id}`) ?? null;
}
/** Every channel at once: its new products and how far it was read. A channel that fails keeps its place for the next run. */
export async function readChannels(channels: Channel[], cursors: Record<string, number>, opts: { firstHours: number; budgetMs: number }): Promise<{ posts: Post[]; cursors: Record<string, number>; errors: string[] }> {
    const since = Date.now() - opts.firstHours * 3_600_000, deadline = Date.now() + opts.budgetMs;
    const out: Post[] = [], next: Record<string, number> = {}, errors: string[] = [];
    await Promise.all(channels.map(async ch => {
        try {
            const after = cursors[ch.username] || null, { list, complete } = await messages(ch.username, after, since, deadline);
            // A text of the last few minutes may still be waiting for its price: the next run reads it whole, with its pictures.
            const young = list.at(-1);
            if (young?.text && young.id > (after || 0) && Date.now() - Date.parse(young.date) < YOUNG_MIN * 60_000) list.pop();
            const { posts, cursor } = toPosts(list, ch, { after });
            out.push(...posts);
            if (cursor && cursor > (after || 0)) next[ch.username] = cursor;
            if (!complete) errors.push(`${ch.vendor}: البوستات كتير، والأقدم منها اتساب`);
        } catch (e) { errors.push(String(e instanceof Error ? e.message : e).slice(0, 120)); }
    }));
    return { posts: out, cursors: next, errors };
}
