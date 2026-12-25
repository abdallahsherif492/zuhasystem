/**
 * «منتجات جديدة», where it begins: the suppliers' public Telegram channels, read from their public pages
 * (t.me/s/<name>: no account, no bot), turned into products. A supplier posts a product's pictures (or a video) one by
 * one and then its text, so the pictures since the last text are that product's; some post them hours before.
 */

export interface Post {
    /** "<channel>/<post>" of the text. */
    key: string; channel: string; vendor: string; at: string; url: string; text: string;
    /** Real pictures first, then video covers. The links die after some days: what is kept is saved (photos.ts). */
    photos: string[]; video: boolean; coverOnly: boolean;
}
export interface Channel { username: string; vendor: string }
interface Message { id: number; date: string; photos: string[]; thumbs: string[]; text: string; video: boolean }

// Pictures on their own before a text are its pictures: up to 6 hours before it, or 30 minutes when the text came with
// its own pictures (an album).
const BEFORE_MIN = 6 * 60, BEFORE_ALBUM_MIN = 30, MAX_PICTURES = 4, MAX_PAGES = 70;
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

/** The messages since `afterId` (or since `since` the first time), back to front, until the deadline. */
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
    return { list: [...all.values()].sort((a, b) => a.id - b.id).filter(m => Date.parse(m.date) >= since && (!afterId || m.id > afterId)), complete };
}

/** Pictures (and videos) posted on their own, then the text: one product. Pictures still waiting for their text stay for the next run. */
export function toPosts(list: Message[], ch: Channel): { posts: Post[]; lastTextId: number | null } {
    const posts: Post[] = [];
    let media: Message[] = [], lastTextId: number | null = null;
    for (const m of list) {
        if (!m.text) { if (m.photos.length || m.thumbs.length) media.push(m); continue; }
        const own = m.photos.length > 0, window = (own ? BEFORE_ALBUM_MIN : BEFORE_MIN) * 60_000;
        const near = media.filter(p => Date.parse(m.date) - Date.parse(p.date) <= window), parts = own ? [m, ...near] : [...near, m];
        const real = parts.flatMap(p => p.photos);
        posts.push({
            key: `${ch.username}/${m.id}`, channel: ch.username, vendor: ch.vendor, at: m.date, url: `https://t.me/${ch.username}/${m.id}`, text: m.text,
            photos: [...real, ...parts.flatMap(p => p.thumbs)].slice(0, MAX_PICTURES), video: parts.some(p => p.video), coverOnly: !real.length && parts.some(p => p.thumbs.length > 0),
        });
        media = []; lastTextId = m.id;
    }
    return { posts, lastTextId };
}

/** Every channel at once: its new products and how far it was read. A channel that fails keeps its place for the next run. */
export async function readChannels(channels: Channel[], cursors: Record<string, number>, opts: { firstHours: number; budgetMs: number }): Promise<{ posts: Post[]; cursors: Record<string, number>; errors: string[] }> {
    const since = Date.now() - opts.firstHours * 3_600_000, deadline = Date.now() + opts.budgetMs;
    const out: Post[] = [], next: Record<string, number> = {}, errors: string[] = [];
    await Promise.all(channels.map(async ch => {
        try {
            const { list, complete } = await messages(ch.username, cursors[ch.username] || null, since, deadline);
            const { posts, lastTextId } = toPosts(list, ch);
            out.push(...posts);
            if (lastTextId) next[ch.username] = lastTextId;
            if (!complete) errors.push(`${ch.vendor}: البوستات كتير، والأقدم منها اتساب`);
        } catch (e) { errors.push(String(e instanceof Error ? e.message : e).slice(0, 120)); }
    }));
    return { posts: out, cursors: next, errors };
}
