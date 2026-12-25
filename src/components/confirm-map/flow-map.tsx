"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MAP, type MapNode, type Step } from "@/lib/whatsapp/confirm-map";
import css from "./map.module.css";

/**
 * The confirmation drawn from its own map (lib/whatsapp/confirm-map.ts), the one the engine walks: the way in the middle,
 * what leaves it at the sides, cancelling as a tree by where the parcel is, and what can happen at any step.
 */
export const nodeOf = (id: string) => MAP.find(n => n.id === id)!;
const WAY = ["new", "order", "deposit", "address", "contact", "time", "gate", "confirmed", "offer"];
const ASKS = ["order", "contact", "time"], ENDS = ["confirmed", "offer"];
/** Shortcuts down the way are drawn on one side; what leaves it, on the other. */
const SHORTCUT: Record<string, string[]> = { new: ["address"], address: ["gate"] };
const ARMS = ["cancel_now", "cancel_pull", "cancel_fee"], ANY = ["later", "asks", "edit", "silent", "person"];
const STEP_NO: Record<string, string> = { order: "الخطوة 1", contact: "الخطوة 2", time: "الخطوة 3" };

export type Counts = Partial<Record<Step, { n: number; oldest?: string | null }>>;
const standing = (n: MapNode, counts?: Counts) => (n.steps || []).reduce((sum, s) => sum + (counts?.[s]?.n || 0), 0);

const NONE: Record<string, string> = {};
export function FlowMap({ selected, onSelect, counts, titles = NONE, head, panel, foot, children }: {
    selected: string; onSelect: (id: string) => void;
    /** How many orders stand at each step now. */
    counts?: Counts;
    /** Names of the owner's own («رسالة ليوسف في المخزن»). */
    titles?: Record<string, string>;
    /** A line above the map. */
    head?: ReactNode;
    panel: ReactNode; children?: ReactNode;
    /** Fixed to the window: outside the map's own columns, which would hold it. */
    foot?: ReactNode;
}) {
    const frame = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
    const [ties, setTies] = useState<{ d: string; tone: string }[]>([]), [wide, setWide] = useState(false);
    const title = (id: string) => titles[id] || nodeOf(id).title;

    // The chosen box opens beside the map when there is room for both, else as a sheet from the bottom.
    useLayoutEffect(() => {
        const el = frame.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setWide(el.clientWidth >= 1040));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    useLayoutEffect(() => {
        const el = sheet.current;
        if (!el) return;
        const draw = () => {
            const o = el.getBoundingClientRect(), box = (q: string) => { const b = el.querySelector(q)?.getBoundingClientRect(); return b && { l: b.left - o.left, r: b.right - o.left, t: b.top - o.top, b: b.bottom - o.top, x: b.left - o.left + b.width / 2, y: b.top - o.top + b.height / 2 }; };
            const out: { d: string; tone: string }[] = [], row = el.querySelector("[data-row]");
            /** Three columns: a phone shows one, and there the order of the boxes says it all. */
            const three = !!row && getComputedStyle(row).gridTemplateColumns.split(" ").length > 1;
            if (three) WAY.slice(1).forEach((id, i) => { const a = box(`[data-node="${WAY[i]}"]`), b = box(`[data-node="${id}"]`); if (a && b) out.push({ d: `M${a.x} ${a.b}V${b.t - 2}m-6 -8l6 8l6 -8`, tone: "good" }); });
            if (three) el.querySelectorAll<HTMLElement>("[data-from]").forEach(chip => {
                const from = box(`[data-node="${chip.dataset.from}"]`), c = box(`[data-from="${chip.dataset.from}"][data-to="${chip.dataset.to}"]`);
                if (!from || !c) return;
                const right = c.x > from.x, x1 = right ? from.r : from.l, x2 = right ? c.l : c.r, mid = (x1 + x2) / 2;
                out.push({ d: `M${x1} ${from.y}C${mid} ${from.y} ${mid} ${c.y} ${x2} ${c.y}`, tone: chip.dataset.tone || "wait" });
                const down = chip.dataset.jump ? box(`[data-node="${chip.dataset.to}"]`) : undefined;
                if (!down) return;
                // Down the gap between the columns, so it never runs behind another box; a little above the middle, where its own answers leave.
                const side = right ? -1 : 1, near = right ? c.l : c.r, edge = right ? down.r : down.l, lane = (near + edge) / 2, y = down.y - 13;
                out.push({ d: `M${near - side * 26} ${c.b}q0 14 ${side * 14} 14H${lane - side * 10}q${side * 10} 0 ${side * 10} 10V${y - 8}q0 8 ${side * 8} 8H${edge - side * 3}m${-side * 8} -6l${side * 8} 6l${-side * 8} 6`, tone: chip.dataset.tone || "good" });
            });
            const root = box('[data-node="cancel"]');
            if (root && three) ARMS.forEach(id => { const w = box(`[data-where="${id}"]`); if (w) out.push({ d: `M${root.x} ${root.b}C${root.x} ${(root.b + w.t) / 2 + 8} ${w.x} ${(root.b + w.t) / 2 - 8} ${w.x} ${w.t}`, tone: el.querySelector<HTMLElement>(`[data-where="${id}"]`)?.dataset.tone || "stop" }); });
            setTies(out);
        };
        draw();
        const ro = new ResizeObserver(draw);
        ro.observe(el);
        void document.fonts?.ready.then(draw);
        return () => ro.disconnect();
    }, [counts, titles]);

    const press = (id: string) => ({ type: "button" as const, onClick: () => onSelect(id), "aria-pressed": selected === id });
    const chip = (from: string, to: string, when: string, tone?: string) => (
        <button key={`${to}${when}`} className={css.chip} data-from={from} data-to={to} data-tone={tone} data-jump={SHORTCUT[from]?.includes(to) || undefined} {...press(to)}>
            <span>{when}</span><b>{SHORTCUT[from]?.includes(to) ? (to === "gate" ? "يتأكد على طول، والميعاد بعدها" : "نطلب العنوان من أول رسالة") : title(to)}</b>
        </button>
    );

    return (
        <div className={css.map} dir="rtl">
            <div className={css.frame} ref={frame} data-wide={wide}>
                <div className={css.col}>
                    {head}
                    <div className={css.sheet} ref={sheet}>
                        <svg className={css.ties} aria-hidden="true">{ties.map((t, i) => <path key={i} d={t.d} data-tone={t.tone} style={{ stroke: "var(--tone)" }} />)}</svg>
                        <ol className={css.way}>
                            {WAY.map((id, i) => {
                                const n = nodeOf(id), next = WAY[i + 1], main = n.goes.find(g => g.to === next), off = n.goes.filter(g => g !== main), n0 = standing(n, counts);
                                return (
                                    <li key={id} className={css.row} data-row>
                                        <div className={css.side}>{off.filter(g => !SHORTCUT[id]?.includes(g.to)).map(g => chip(id, g.to, g.when, g.tone))}</div>
                                        <div className={css.mid}>
                                            <button className={css.node} data-node={id} data-kind={ASKS.includes(id) ? "ask" : ENDS.includes(id) ? "end" : undefined} {...press(id)}>
                                                {STEP_NO[id] && <small>{STEP_NO[id]}</small>}{title(id)}
                                                {n0 > 0 && <span className={css.count}>{n0 === 1 ? "واحد واقف هنا" : n0 === 2 ? "اتنين واقفين هنا" : `${n0} ${n0 > 10 ? "واقف" : "واقفين"} هنا`}</span>}
                                            </button>
                                        </div>
                                        <div className={css.side}>{off.filter(g => SHORTCUT[id]?.includes(g.to)).map(g => chip(id, g.to, g.when, g.tone))}</div>
                                        {main && <div className={css.next}><span>{main.when}</span></div>}
                                    </li>
                                );
                            })}
                        </ol>

                        <section className={css.tree}>
                            <button className={`${css.node} ${css.root}`} data-node="cancel" {...press("cancel")}>{title("cancel")}<small>في أي وقت، بالزرار أو بكلامه</small>{standing(nodeOf("cancel"), counts) > 0 && <span className={css.count}>{standing(nodeOf("cancel"), counts)} بنسألهم</span>}</button>
                            <div className={css.arms}>
                                {ARMS.map(id => {
                                    const n = nodeOf(id), g = nodeOf("cancel").goes.find(x => x.to === id)!, n0 = standing(n, counts);
                                    return (
                                        <div key={id} className={css.arm}>
                                            <div className={css.where} data-where={id} data-tone={g.tone}>{g.when}</div>
                                            <button className={css.card} {...press(id)}>
                                                <b>{title(id)}{n0 > 0 ? ` (${n0})` : ""}</b><p>{n.about}</p>
                                                <ul className={css.outs}>{n.goes.map(x => <li key={x.when} data-tone={x.tone}>{x.when}: <b>{x.to === "order" ? "يرجع زي ما كان" : title(x.to)}</b></li>)}</ul>
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    </div>

                    <section className={css.any}>
                        <h3>وفي أي خطوة، لو العميل عمل حاجة تانية</h3>
                        <div className={css.cards}>
                            {ANY.map(id => { const n = nodeOf(id), n0 = standing(n, counts); return <button key={id} className={css.card} {...press(id)}><b>{title(id)}{n0 > 0 ? ` (${n0})` : ""}</b><p>{n.about}</p></button>; })}
                        </div>
                    </section>
                    {children}
                </div>
                {panel}
            </div>
            {foot}
        </div>
    );
}
