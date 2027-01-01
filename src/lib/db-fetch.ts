/**
 * How long a server call waits for the database.
 *
 * The site is paid for by the second it runs. On 29 and 31 December 2026 the
 * database stopped answering for an hour or two at a time, and every message,
 * tick and lead that arrived meanwhile held a server for up to a minute each.
 * The database itself gives up on a question after 8 seconds, so one that has
 * said nothing in 12 is not going to.
 *
 * `restMs`: after one such silence, how long this server answers «not now» at
 * once instead of asking again. Only for callers that are told to come back
 * (Meta sends a message again for days): it also lets the database recover.
 *
 * Files (/storage/) are left alone: a video may take longer than that.
 */
const WAIT_MS = 12_000;

export function dbFetch({ waitMs = WAIT_MS, restMs = 0, fetcher }: { waitMs?: number; restMs?: number; fetcher?: typeof fetch } = {}): typeof fetch {
    let restUntil = 0;
    return async (input, init) => {
        const ask = fetcher ?? fetch;
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!url.includes("/rest/v1/")) return ask(input, init);
        // Plain errors, with no code of their own: db-down.ts reads that as «the database did not answer».
        if (Date.now() < restUntil) throw new Error("the database did not answer a moment ago: not asked again yet");
        const stop = new AbortController(), theirs = init?.signal;
        const pass = () => stop.abort(theirs?.reason);
        if (theirs?.aborted) pass(); else theirs?.addEventListener("abort", pass, { once: true });
        let late = false;
        // Until it starts to answer: a long answer is read to its end.
        const timer = setTimeout(() => { late = true; stop.abort(); }, waitMs);
        try {
            const res = await ask(input, { ...init, signal: stop.signal });
            restUntil = 0;
            return res;
        } catch (e) {
            if (!late) throw e;
            if (restMs) restUntil = Date.now() + restMs;
            throw new Error(`the database did not answer in ${Math.round(waitMs / 1000)} seconds`);
        } finally {
            clearTimeout(timer);
        }
    };
}
