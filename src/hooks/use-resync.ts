"use client";

import { useEffect, useRef } from "react";

/**
 * Reads again what a page follows from the live feed, whenever the feed may
 * have missed something: the tab comes back to the front, the window gets
 * focus, the internet comes back, and every couple of minutes while the tab
 * is in front. The live feed drops silently (a tab in the background, a phone
 * that slept, a weak connection) and the messages that arrive meanwhile never
 * come; before this, they showed only after the page was opened again.
 * At most once a minute: switching windows fires «focus» again and again, and
 * every read is a request Supabase logs (its free plan counts the log volume).
 * `skip`: another reader is about to do it (the live feed being joined again).
 * `gapMs`: how soon after the last read coming back may read again; longer for a page whose read is heavy.
 */
export function useResync(run: () => void, enabled = true, everyMs = 300_000, skip?: () => boolean, gapMs = 60_000) {
    const ref = useRef(run);
    const skipRef = useRef(skip);
    useEffect(() => { ref.current = run; skipRef.current = skip; });
    useEffect(() => {
        if (!enabled) return;
        let last = Date.now();
        const go = () => {
            if (document.visibilityState !== "visible" || Date.now() - last < gapMs) return;
            last = Date.now();
            if (skipRef.current?.()) return;
            ref.current();
        };
        document.addEventListener("visibilitychange", go);
        window.addEventListener("focus", go);
        window.addEventListener("online", go);
        const timer = setInterval(go, everyMs);
        return () => {
            document.removeEventListener("visibilitychange", go);
            window.removeEventListener("focus", go);
            window.removeEventListener("online", go);
            clearInterval(timer);
        };
    }, [enabled, everyMs, gapMs]);
}
