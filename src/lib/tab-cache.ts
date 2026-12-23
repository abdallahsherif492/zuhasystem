/**
 * What a page read, kept for a reload of the same tab, so it only asks for
 * what changed since. In the tab's own session storage: it goes when the tab
 * closes, and on logging out. Kept per database, since the marks inside mean
 * nothing on another one. Anything that does not fit is simply not kept.
 */
const PREFIX = "ecx:kept:";
const DB = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/^https?:\/\//, "").slice(0, 40);
const MAX_CHARS = 3_500_000;
/** Logged out: a page closing after it must not write its copy back. */
let closed = false;

export function readTab<T>(name: string): T | null {
    try {
        const text = window.sessionStorage.getItem(`${PREFIX}${DB}:${name}`);
        return text ? (JSON.parse(text) as T) : null;
    } catch { return null; }
}

export function writeTab(name: string, value: unknown) {
    if (closed) return;
    const key = `${PREFIX}${DB}:${name}`;
    try {
        const text = JSON.stringify(value);
        if (text.length > MAX_CHARS) window.sessionStorage.removeItem(key);
        else window.sessionStorage.setItem(key, text);
    } catch {
        try { window.sessionStorage.removeItem(key); } catch { /* no storage */ }
    }
}

/** On logging out: nothing of the last person's stays. */
export function clearTab() {
    closed = true;
    try { for (const k of Object.keys(window.sessionStorage)) if (k.startsWith(PREFIX)) window.sessionStorage.removeItem(k); } catch { /* no storage */ }
}
