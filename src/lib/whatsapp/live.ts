import { supabase } from "@/lib/supabase";

/**
 * The live feed of a business's WhatsApp messages, one per tab.
 *
 * Every message sent, received, delivered or read is pushed whole to every
 * channel that follows the table, and that is data out of Supabase. The menu
 * badge, the offer badge, the orders' chat line and the chats page each had a
 * channel of their own in every open tab, tabs in the background included.
 * Now they share one: new messages once per tab, changes (ticks) only when
 * something on the page shows them, and nothing at all for a tab that has
 * been in the background for a minute. When it comes back the feed is joined
 * again and each follower reads what it missed (`again`), as it always did
 * after a dropped connection.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Follower { on: (row: any, isNew: boolean) => void; again: () => void; changes: boolean }
type Kind = "INSERT" | "UPDATE";
interface Feed {
    followers: Set<Follower>;
    channels: Partial<Record<Kind, ReturnType<typeof supabase.channel>>>;
    /** Joined before: the next join follows a gap. */
    joined: Set<Kind>;
    paused: boolean;
    /** Changes that came before their own message (two channels, one socket): it is delivered as it is now. */
    early: Map<string, { row: any; at: number }>;
}

const feeds = new Map<string, Feed>();
const PAUSE_AFTER_MS = 60_000;
const JOIN_WAIT_MS = 6_000;
let pauseTimer: ReturnType<typeof setTimeout> | null = null;

const caughtUp = (feed: Feed) => { feed.paused = false; for (const f of [...feed.followers]) f.again(); };

function join(businessId: string, feed: Feed, kind: Kind) {
    if (feed.channels[kind]) return;
    feed.channels[kind] = supabase.channel(`wa-live-${kind.toLowerCase()}-${businessId}`)
        .on("postgres_changes" as any, { event: kind, schema: "public", table: "whatsapp_messages", filter: `business_id=eq.${businessId}` }, (payload: any) => {
            let row = payload.new;
            if (!row?.id) return;
            const isNew = kind === "INSERT";
            if (isNew) { row = feed.early.get(row.id)?.row ?? row; feed.early.delete(row.id); }
            else {
                feed.early.set(row.id, { row, at: Date.now() });
                if (feed.early.size > 200) for (const [id, e] of feed.early) if (Date.now() - e.at > 10_000) feed.early.delete(id);
            }
            for (const f of [...feed.followers]) if (isNew || f.changes) f.on(row, isNew);
        })
        .subscribe(status => {
            if (status !== "SUBSCRIBED") return;
            // Joined again after a drop or a pause: what arrived meanwhile is not replayed.
            if (feed.joined.has(kind) || (feed.paused && kind === "INSERT")) caughtUp(feed);
            feed.joined.add(kind);
        });
}

function leave(feed: Feed, kind: Kind) {
    const ch = feed.channels[kind];
    if (!ch) return;
    delete feed.channels[kind];
    feed.joined.delete(kind);
    void supabase.removeChannel(ch);
}

function onVisibility() {
    if (document.visibilityState === "hidden") {
        if (!pauseTimer) pauseTimer = setTimeout(() => {
            pauseTimer = null;
            for (const feed of feeds.values()) { feed.paused = true; leave(feed, "INSERT"); leave(feed, "UPDATE"); }
        }, PAUSE_AFTER_MS);
        return;
    }
    if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null; }
    for (const [businessId, feed] of feeds) {
        if (!feed.paused) continue;
        // Paused until joined: then its followers read what they missed (or after a wait, if it never joins).
        join(businessId, feed, "INSERT");
        if ([...feed.followers].some(f => f.changes)) join(businessId, feed, "UPDATE");
        setTimeout(() => { if (feed.paused && document.visibilityState === "visible") caughtUp(feed); }, JOIN_WAIT_MS);
    }
}

/** The feed is off, or being joined again: its followers are about to read again anyway. */
export const liveFeedPaused = (businessId: string | undefined) => !!businessId && !!feeds.get(businessId)?.paused;

/**
 * Follows the business's messages until the returned function is called.
 * `on`: a new message, or a changed one when `changes` is asked for.
 * `again`: messages may have been missed; read again.
 */
export function followMessages(businessId: string, on: Follower["on"], again: () => void, changes = false): () => void {
    let feed = feeds.get(businessId);
    if (!feed) {
        if (!feeds.size) document.addEventListener("visibilitychange", onVisibility);
        feed = { followers: new Set(), channels: {}, joined: new Set(), paused: false, early: new Map() };
        feeds.set(businessId, feed);
        // Opened in the background (a middle click): the same minute, then off.
        if (document.visibilityState === "hidden") onVisibility();
    }
    const f: Follower = { on, again, changes };
    const own = feed;
    own.followers.add(f);
    if (!own.paused) {
        join(businessId, own, "INSERT");
        if (changes) join(businessId, own, "UPDATE");
    }
    return () => {
        own.followers.delete(f);
        // A moment later: moving between pages, the next one may follow it too.
        setTimeout(() => {
            if (![...own.followers].some(x => x.changes)) leave(own, "UPDATE");
            if (own.followers.size) return;
            leave(own, "INSERT");
            if (feeds.get(businessId) === own) feeds.delete(businessId);
            if (!feeds.size) document.removeEventListener("visibilitychange", onVisibility);
        }, 2_000);
    };
}
