"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Do, Patch } from "@/lib/launch/run";
import type { LaunchLine, LaunchView, Shot } from "@/lib/launch/types";

/** One product being launched, through /api/launch: what is changed shows at once, and what takes time is asked for step by step until it is done. */

type Reply = { launch?: LaunchView; launches?: LaunchLine[]; door?: { path: string; url: string }; error?: string };
const LOST = "النت قطع قبل ما الطلب يخلص. جرّب تاني.", PATH = "/api/launch";
const reach = (path: string, init?: RequestInit): Promise<Reply> => fetch(path, init).then(r => r.json()).catch(() => ({ error: LOST })), wait = (ms: number) => new Promise(ok => setTimeout(ok, ms));
const address = (id: string | null) => { const u = new URL(window.location.href); if (id) u.searchParams.set("l", id); else u.searchParams.delete("l"); u.searchParams.delete("p"); window.history.replaceState(null, "", u); };
/** A file straight into the bucket, with how much of it went. */
const send = (url: string, f: File, sent: (part: number) => void) => new Promise<boolean>(ok => {
    const x = new XMLHttpRequest();
    x.open("PUT", url); x.setRequestHeader("content-type", f.type); x.upload.onprogress = e => { if (e.lengthComputable) sent(e.loaded / e.total); };
    x.onload = () => ok(x.status < 300); x.onerror = () => ok(false); x.send(f);
});
/** What a change looks like before the server says so. */
function guess(l: LaunchView, p: Patch): LaunchView {
    const n = { ...l, ...Object.fromEntries((["name", "vendor", "cost", "price", "facts", "look", "voice"] as const).flatMap(k => p[k] === undefined ? [] : [[k, p[k]]])) } as LaunchView;
    if (p.on) { const at = new Map(p.on.map((x, i) => [x, i])); n.shots = l.shots.map(x => ({ ...x, on: at.has(x.id) })).sort((x, y) => (at.get(x.id) ?? 999) - (at.get(y.id) ?? 999)); }
    if (p.drop) n.shots = n.shots.filter(s => s.id !== p.drop);
    if (p.plan && l.ad) n.ad = { ...l.ad, ...p.plan };
    return n;
}
export interface Sending { key: string; name: string; part: number }

export function useLaunch(businessId: string) {
    const [l, setL] = useState<LaunchView | null>(null), [lines, setLines] = useState<LaunchLine[]>([]), [opening, setOpening] = useState(false), [busy, setBusy] = useState<string | null>(null), [files, setFiles] = useState<Sending[]>([]);
    const open = useRef<string | null>(null), line = useRef<Promise<unknown>>(Promise.resolve());
    const post = useCallback((body: Record<string, unknown>) => reach(PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, ...body }) }), [businessId]);
    /** Never an older copy over a newer one. */
    const take = useCallback((x: LaunchView) => setL(c => open.current !== x.id ? c : c && c.id === x.id && c.rev > x.rev ? c : { ...x, sums: x.sums ?? (c?.id === x.id ? c.sums : null) }), []);
    const list = useCallback(async () => { const r = await reach(`${PATH}?business_id=${businessId}`); if (r.launches) setLines(r.launches); }, [businessId]);
    const show = useCallback(async (id: string) => {
        const again = open.current === id;
        open.current = id; if (!again) { setL(null); setOpening(true); }
        const r = await reach(`${PATH}?business_id=${businessId}&id=${id}`);
        if (open.current !== id) return;
        setOpening(false);
        if (r.launch) { take(r.launch); address(id); } else if (!again) { open.current = null; address(null); toast.error(r.error || LOST); }
    }, [businessId, take]);
    const start = useCallback(async (body: { chat?: string; item?: string; product?: string; name?: string }): Promise<boolean> => {
        const r = await post({ action: "start", ...body });
        if (!r.launch) { toast.error(r.error || LOST); return false; }
        open.current = r.launch.id; setOpening(false); setL(r.launch); address(r.launch.id); void list();
        return true;
    }, [post, list]);
    useEffect(() => {
        const q = new URLSearchParams(window.location.search), id = q.get("l"), product = q.get("p");
        void (async () => { await list(); if (id) await show(id); else if (product) await start({ product }); })();
        return () => { open.current = null; };
    }, [list, show, start]);

    const working = l?.working ? l.id : null;
    useEffect(() => {
        if (!working) return;
        let gone = false, last = -1, busyTimes = 0, lost = 0;
        void (async () => {
            while (!gone) {
                const r = await post({ action: "go", id: working });
                if (gone || open.current !== working) return;
                if (r.launch) { lost = 0; take(r.launch); if (!r.launch.working) { void show(working); void list(); return; } }
                else if (r.error !== LOST || ++lost > 4) { toast.error(r.error || LOST); return; }
                const waits = r.launch?.job?.waits || 0;
                if (waits > busyTimes) await wait(7000); else if (!r.launch || r.launch.rev === last) await wait(2500);
                busyTimes = waits; last = r.launch?.rev ?? last;
            }
        })();
        return () => { gone = true; };
    }, [working, post, take, list, show]);

    /** The changes go one after the other, in the order they were made. */
    const patch = (p: Patch): Promise<boolean> => {
        if (!l) return Promise.resolve(false);
        const id = l.id;
        setL(c => c && c.id === id ? guess(c, p) : c);
        const mine = line.current.then(async () => { const r = await post({ action: "patch", id, patch: p }); if (r.launch) take(r.launch); else { toast.error(r.error || LOST); void show(id); } return !!r.launch; });
        line.current = mine.catch(() => null);
        return mine;
    };
    const act = async (name: string, body: Record<string, unknown>): Promise<boolean> => {
        if (!l) return false;
        setBusy(name); await line.current;
        const r = await post({ id: l.id, ...body });
        setBusy(null);
        if (r.launch) take(r.launch); else toast.error(r.error || LOST, { duration: 9000 });
        return !!r.launch;
    };
    return {
        l, lines, opening, busy, files, show, start, patch, refresh: list,
        shut: () => { open.current = null; setL(null); setOpening(false); address(null); void list(); },
        run: (what: Do, wish?: string) => act(what, { action: "do", what, ...(wish ? { wish } : {}) }), halt: () => act("halt", { action: "halt" }), power: (on: boolean) => act("power", { action: "power", on }), numbers: () => act("numbers", { action: "numbers" }),
        archive: async () => { if (await act("close", { action: "close", on: true })) { open.current = null; setL(null); address(null); void list(); } },
        /** Files from the device; `instead`: the file of a TikTok or Instagram video that was chosen. */
        upload: async (chosen: File[], instead?: Shot) => {
            if (!l) return;
            const id = l.id;
            await Promise.all(chosen.slice(0, instead ? 1 : 12).map(async f => {
                const key = `${f.name}-${f.size}-${Math.random()}`, off = () => setFiles(x => x.filter(s => s.key !== key));
                setFiles(x => [...x, { key, name: f.name, part: 0 }]);
                const d = await post({ action: "door", id, type: f.type, size: f.size });
                if (!d.door) { off(); toast.error(`${f.name}: ${d.error || LOST}`); return; }
                const ok = await send(d.door.url, f, part => setFiles(x => x.map(s => s.key === key ? { ...s, part } : s)));
                const r = ok ? await post({ action: "put", id, path: d.door.path, name: f.name, ...(instead ? { instead: instead.id } : {}) }) : { error: `${f.name} ماوصلش. جرّب تاني.` } as Reply;
                off();
                if (r.launch) take(r.launch); else toast.error(r.error || LOST);
            }));
        },
    };
}
export type LaunchState = ReturnType<typeof useLaunch>;
