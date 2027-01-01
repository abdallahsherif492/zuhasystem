"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Board, BoardProduct, RunNote, Status } from "@/lib/finder/board";
import type { GroupDraft } from "@/lib/finder/group";
import type { Kit } from "@/lib/finder/look";
import type { FinderSettings } from "@/lib/finder/settings";

/** What «منتجات جديدة» shows and does, through /api/new-products (owners and admins; the server checks). */

export interface Say { status: Status; note?: string; days?: number | null; price?: number }
/** What a product's message for the group is made of (group.tsx). */
export interface Ready { draft: (id: string, at: number) => Promise<GroupDraft | { error: string }>; pictures: (id: string, at: number) => Promise<{ pictures: { name: string; data: string }[] } | { error: string }> }
export interface BoardActs {
    ready: Ready;
    decide: (p: BoardProduct, say: Say) => Promise<void>;
    steps: (p: BoardProduct, steps: string[]) => void;
    kit: (id: string) => Promise<void>;
    ignore: (ref: string, offer: number) => void;
    channel: (body: { username: string; vendor?: string; enabled?: boolean; remove?: boolean }) => Promise<boolean>;
    save: (settings: Partial<FinderSettings>) => Promise<boolean>;
    search: () => Promise<void>;
    reload: () => Promise<void>;
}
type Reply = Record<string, unknown> & { error?: string };
const reach = (path: string, init?: RequestInit): Promise<Reply> => fetch(path, init).then(r => r.json()).catch(() => ({ error: "النت قطع قبل ما الطلب يخلص. جرّب تاني." }));

export function useBoard(businessId: string) {
    const [board, setBoard] = useState<Board | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    /** What was said in this visit: the day's strip shows it. */
    const [said, setSaid] = useState<Record<string, Status>>({});
    const [writing, setWriting] = useState<string[]>([]);
    const [starting, setStarting] = useState(false);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

    const post = useCallback((body: Record<string, unknown>) => reach("/api/new-products", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, ...body }) }), [businessId]);
    const take = useCallback((r: Reply) => {
        if (!alive.current) return;
        setProblem(r.error || null);
        if (!r.error) setBoard(r as unknown as Board);
    }, []);
    const load = useCallback(() => reach(`/api/new-products?business_id=${businessId}`).then(take), [businessId, take]);
    useEffect(() => { reach(`/api/new-products?business_id=${businessId}`).then(take); }, [businessId, take]);

    // A search takes some minutes: its steps are followed, and what it found is read when it ends.
    const going = !!board?.run && !board.run.doneAt && board.run.id;
    useEffect(() => {
        if (!going) return;
        const t = setInterval(async () => {
            if (document.visibilityState === "hidden") return;
            const r = await reach(`/api/new-products?business_id=${businessId}&view=run`), run = r.run as RunNote | null | undefined;
            if (!run || !alive.current) return;
            if (run.doneAt) { clearInterval(t); await load(); } else setBoard(b => b && { ...b, run });
        }, 4000);
        return () => clearInterval(t);
    }, [going, businessId, load]);

    const change = (id: string, patch: Partial<BoardProduct>) => setBoard(b => b && { ...b, products: b.products.map(p => p.id === id ? { ...p, ...patch } : p), trying: b.trying.map(p => p.id === id ? { ...p, ...patch } : p) });
    /** Moves a product to where its status belongs. */
    const place = (p: BoardProduct) => setBoard(b => {
        if (!b) return b;
        const products = b.products.filter(x => x.id !== p.id), trying = b.trying.filter(x => x.id !== p.id);
        if (p.status === "try") return { ...b, products, trying: [p, ...trying] };
        if (p.status === "new" && p.section !== "rest") return { ...b, trying, products: [...products, p].sort((x, y) => y.rating - x.rating) };
        return { ...b, products, trying };
    });

    const kit = async (id: string) => {
        setWriting(w => [...w, id]);
        const r = await post({ action: "kit", id });
        if (!alive.current) return;
        setWriting(w => w.filter(x => x !== id));
        if (r.error) toast.error(r.error); else change(id, { kit: r.kit as Kit });
    };
    const decide = async (p: BoardProduct, say: Say): Promise<void> => {
        const was = said[p.id];
        setSaid(s => { const n = { ...s }; if (say.status === "new") delete n[p.id]; else n[p.id] = say.status; return n; });
        place({ ...p, status: say.status, statusAt: new Date().toISOString(), note: say.note || null, price: say.price ?? p.price });
        const r = await post({ action: "decide", id: p.id, ...say });
        if (!alive.current) return;
        if (r.error) { toast.error(r.error); setSaid(s => { const n = { ...s }; if (was) n[p.id] = was; else delete n[p.id]; return n; }); place(p); return; }
        const now = r.product as BoardProduct;
        setBoard(b => b && { ...b, counts: { ...b.counts, later: b.counts.later + Number(now.status === "later") - Number(p.status === "later"), no: b.counts.no + Number(now.status === "no") - Number(p.status === "no") } });
        if (now.status === "try") change(p.id, now);
        const back = { label: "رجّعه", onClick: () => { void decide(now, { status: "new" }); } };
        if (say.status === "try") { toast.success("اتنقل لـ «بنجرّبها»", { action: back }); if (!now.kit) void kit(p.id); }
        else if (say.status === "later") toast(say.days ? "هيرجعلك بعد شوية" : "هيرجعلك لو سعره نزل", { action: back });
        else if (say.status === "no") toast("مش هيظهر تاني", { action: back });
        else toast("رجع مع المنتجات اللي مستنية قرارك");
    };
    // Asked for once in a visit: the same product opened again has it at once.
    const ready = useMemo<Ready>(() => {
        const had = new Map<string, Promise<Reply>>(), ask = (view: string, id: string, at: number) => { const k = `${view}${id}${at}`; if (!had.has(k)) had.set(k, reach(`/api/new-products?business_id=${businessId}&view=${view}&of=${id}&at=${at}`).then(r => { if (r.error) had.delete(k); return r; })); return had.get(k)!; };
        return { draft: (id, at) => ask("group", id, at) as unknown as ReturnType<Ready["draft"]>, pictures: (id, at) => ask("pictures", id, at) as unknown as ReturnType<Ready["pictures"]> };
    }, [businessId]);
    const acts: BoardActs = {
        ready, decide, kit, reload: load,
        steps: (p, steps) => { change(p.id, { steps }); void post({ action: "steps", id: p.id, steps }).then(r => { if (r.error) { toast.error(r.error); change(p.id, { steps: p.steps }); } }); },
        ignore: (ref, offer) => { setBoard(b => b && { ...b, cheaper: b.cheaper.filter(c => c.ref !== ref) }); void post({ action: "ignore", ref, offer }).then(r => { if (r.error) { toast.error(r.error); void load(); } }); },
        channel: async body => { const r = await post({ action: "channel", ...body }); if (r.error) { toast.error(r.error); return false; } await load(); return true; },
        save: async settings => { const r = await post({ action: "settings", settings }); if (r.error) { toast.error(r.error); return false; } setBoard(b => b && { ...b, settings: r.settings as FinderSettings }); toast.success("الإعدادات اتحفظت"); return true; },
        search: async () => { setStarting(true); const r = await post({ action: "run" }); setStarting(false); if (r.error) { toast.error(r.error); return; } setBoard(b => b && { ...b, run: r.run as RunNote }); },
    };
    /** One of the lists behind the page. */
    const list = useCallback((view: "later" | "no" | "rest" | "out", more = "") => reach(`/api/new-products?business_id=${businessId}&view=${view}${more}`), [businessId]);
    return { board, problem, said, writing, starting, acts, list };
}
