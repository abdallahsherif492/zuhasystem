"use client";

import { useState, type ReactNode } from "react";
import { Check, Clapperboard, Loader2, RefreshCw, TriangleAlert, Undo2 } from "lucide-react";
import { Num, Trend, Word } from "@/components/ads/ads-parts";
import { Picture } from "@/components/new-products/parts";
import { Button } from "@/components/ui/button";
import { fresh as still, type AdLine, type AdsCard, type CampLine, type Op } from "@/lib/ads/spoken";
import { cn } from "@/lib/utils";

/** The ads inside an answer: what to do, with a button for each; a campaign and its ads; and what came of a press, where it was pressed. */

export interface AdsPress { /** One of the card's things, all of them, or one put back. */ press: (at: string, key: string) => Promise<boolean>; /** A new ad in place of this one: opens its panel. */ renew: (o: Op) => Promise<void>; /** Meta's numbers again, then the question. */ numbers: (ask: string) => Promise<void> }
interface Hands { card: AdsCard; busy: string | null; go: (key: string) => void; on: boolean }

export function AdsCards({ card, at, ask, last, acts }: { card: AdsCard; at: string; ask: string; last: boolean; acts: AdsPress }) {
    const [busy, setBusy] = useState<string | null>(null), on = still(at), left = card.todo?.all?.filter(k => !card.did[k]) || [];
    const go = (key: string) => void (async () => { if (busy) return; setBusy(key); const o = card.ops.find(x => x.key === key); await (o?.what === "new" ? acts.renew(o) : acts.press(at, key)); setBusy(null); })(), h: Hands = { card, busy, go, on };
    const todo = (card.todo?.keys || []).flatMap(k => card.ops.filter(o => o.key === k));
    // What was done at once, by what was said: it is there to be put back.
    const done = card.todo || card.camps || card.groups ? [] : card.ops;
    return (
        <div className="space-y-8">
            {(todo.length > 0 || done.length > 0) && (
                <section className="space-y-3">
                    {card.todo && <div className="flex min-h-10 flex-wrap items-center justify-between gap-3"><h3 className="font-bold">{card.todo.title}</h3>{on && left.length > 1 && <Button disabled={!!busy} onClick={() => go("all")}>{busy === "all" && <Loader2 className="h-4 w-4 animate-spin" />}نفّذ الكل ({left.length})</Button>}</div>}
                    <ul className="divide-y border-y">{[...todo, ...done].map(o => <Todo key={o.key} o={o} h={h} />)}</ul>
                </section>
            )}
            {card.camps?.map(c => <Campaign key={c.id} c={c} h={h} />)}
            {card.groups?.map(g => <section key={g.title} className="space-y-2"><h3 className="font-bold">{g.title}</h3><Ads list={g.ads} h={h} /></section>)}
            {card.table && (
                <section className="space-y-2"><h3 className="font-bold">{card.table.title}</h3>
                    <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-muted-foreground">{card.table.head.map(x => <th key={x} className="py-2.5 pe-4 text-start font-medium">{x}</th>)}</tr></thead>
                        <tbody className="divide-y">{card.table.rows.map((r, i) => <tr key={i}>{r.map((x, k) => <td key={k} className={cn("py-2.5 pe-4", k === 0 && "font-semibold")}>{typeof x === "number" ? <Num v={x} /> : <bdi>{x}</bdi>}</td>)}</tr>)}</tbody></table></div>
                </section>
            )}
            {!on && card.ops.some(o => !card.did[o.key]) && <p className="text-sm text-muted-foreground">الاقتراحات دي قديمة. اسأل تاني عشان تاخد آخر وضع.</p>}
            {card.old && last && on && <Button variant="outline" disabled={!!busy} onClick={() => void (async () => { setBusy("numbers"); await acts.numbers(ask); setBusy(null); })()}>{busy === "numbers" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{busy === "numbers" ? "بيسحب من ميتا" : "حدّث الأرقام وحلّل تاني"}</Button>}
        </div>
    );
}

const STOPS = new Set(["off", "ad_off"]);
/** The button of one thing; once pressed, what came of it. */
function Press({ o, h, small, quiet }: { o: Op; h: Hands; small?: boolean; quiet?: boolean }) {
    const d = h.card.did[o.key], own = h.busy === o.key || h.busy === `undo:${o.key}`;
    if (d) return (
        <span role="status" className={cn("flex items-start gap-1.5 text-sm leading-6", d.ok && !d.undone ? "text-gain" : "text-muted-foreground")}>
            {d.ok ? d.undone ? <Undo2 className="mt-1 h-4 w-4 shrink-0" /> : <Check className="mt-1 h-4 w-4 shrink-0" /> : <TriangleAlert className="mt-1 h-4 w-4 shrink-0 text-amber-600" />}
            <span>{d.undone ? "رجع زي ما كان" : d.say}{d.ok && d.id && !d.undone && h.on && <button type="button" disabled={!!h.busy} onClick={() => h.go(`undo:${o.key}`)} className="ms-2 rounded font-semibold text-foreground underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">{own ? "بيرجّعه" : "رجّعه"}</button>}</span>
        </span>
    );
    if (!h.on) return null;
    return <Button size={small ? "sm" : "default"} variant={quiet ? "outline" : "default"} className={cn("shrink-0", STOPS.has(o.what) && "border-loss/40 bg-transparent text-loss shadow-none hover:bg-loss/10 hover:text-loss border")} disabled={!!h.busy} onClick={() => h.go(o.key)}>{own ? <Loader2 className="h-4 w-4 animate-spin" /> : o.what === "new" ? <Clapperboard className="h-4 w-4" /> : null}{o.say}</Button>;
}
function Todo({ o, h }: { o: Op; h: Hands }) {
    return (
        <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
            <div className="min-w-0 flex-1 basis-64"><p className="font-semibold">{o.of}{o.what === "daily" && o.from ? <span className="ms-2 text-sm font-normal text-muted-foreground">دلوقتي <Num v={o.from} /> ج</span> : null}</p>
                {o.adName && <p dir="auto" className="truncate text-start text-sm">{o.adName}</p>}{o.why && <p className="text-sm leading-6 text-muted-foreground">{o.why}</p>}</div>
            <Press o={o} h={h} quiet />
        </li>
    );
}
const opsOf = (keys: string[], h: Hands) => keys.flatMap(k => h.card.ops.filter(o => o.key === k));
const Fact = ({ name, children, tone }: { name: string; children: ReactNode; tone?: string }) => <div><dt className="text-xs text-muted-foreground">{name}</dt><dd className={cn("text-lg font-bold leading-7", tone)}>{children}</dd></div>;
function Campaign({ c, h }: { c: CampLine; h: Hands }) {
    const w = c.week;
    return (
        <section aria-label={c.of} className="space-y-4 rounded-xl border p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                <div className="min-w-0"><h3 className="text-lg font-bold">{c.of}</h3><p dir="ltr" className="truncate text-right text-xs text-muted-foreground">{c.name}</p></div>
                <Word say={c} />
            </div>
            <p className="leading-7">{c.say}</p>
            {w && (
                <dl className="flex flex-wrap items-end gap-x-8 gap-y-3">
                    <Fact name={w.profit >= 0 ? "كسب في 7 أيام" : "خسر في 7 أيام"} tone={w.profit >= 0 ? "text-gain" : "text-loss"}><Num v={Math.abs(w.profit)} /> ج</Fact>
                    <Fact name="أوردرات"><Num v={w.orders} /></Fact>
                    {w.cost !== null && w.worth !== null && <Fact name="الأوردر كلّف وجاب"><Num v={w.cost} /> <span className="text-sm font-normal text-muted-foreground">جاب</span> <Num v={w.worth} /></Fact>}
                    {c.budget !== null && <Fact name="في اليوم"><Num v={c.budget} /> ج</Fact>}
                    {c.days.length > 4 && <div className="ms-auto"><Trend values={c.days} className="h-10 w-32" /><p className="mt-1 text-center text-xs text-muted-foreground">المكسب، أسبوعين</p></div>}
                </dl>
            )}
            {c.weak && <p className="rounded-lg bg-amber-50 px-3.5 py-2.5 text-sm leading-6 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{c.weak}</p>}
            {c.ads.length > 0 && <Ads list={c.ads} h={h} />}
            {c.ops.length > 0 && <div className="flex flex-wrap items-center gap-2 pt-1">{opsOf(c.ops, h).map(o => <Press key={o.key} o={o} h={h} quiet={o.what !== "daily"} />)}</div>}
        </section>
    );
}
function Ads({ list, h }: { list: AdLine[]; h: Hands }) {
    return (
        <ul className="divide-y border-y">{list.map(a => (
            <li key={a.id} className="flex gap-3.5 py-3.5">
                <Picture src={a.picture} alt="" className="h-16 w-16 shrink-0 rounded-lg border bg-white" />
                <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-baseline justify-between gap-3 text-sm"><p dir="auto" className="min-w-0 truncate text-start font-semibold">{a.name}</p><Word say={a} className="shrink-0" /></div>
                    <p className="text-sm leading-6 text-muted-foreground">{a.say}. صرف <Num v={a.spend} /> ج في أسبوعين.</p>
                    {a.ops.length > 0 && <div className="flex flex-wrap items-center gap-2 pt-1">{opsOf(a.ops, h).map(o => <Press key={o.key} o={o} h={h} small quiet />)}</div>}
                </div>
            </li>))}
        </ul>
    );
}

/** Above an empty chat: the ads' first things today, and one press to go through them. */
export function AdsToday({ today, open }: { today: { old: boolean; lines: { of: string; say: string; tone: "good" | "warn" | "bad" }[]; more: number }; open: () => void }) {
    if (!today.lines.length) return null;
    return (
        <button type="button" onClick={open} className="w-full rounded-xl border px-4 py-3.5 text-start outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex items-center justify-between gap-3"><span className="font-bold">{today.old ? "إعلاناتك محتاجة منك" : "إعلاناتك النهارده"}</span><span className="text-sm font-semibold text-primary">راجعهم{today.more > 0 && ` (${today.lines.length + today.more})`}</span></span>
            <span className="mt-2 block space-y-1.5">{today.lines.map(l => <span key={l.of} className="flex flex-wrap items-baseline gap-x-3 text-sm"><Word say={{ word: l.of, tone: l.tone }} /><span className="text-muted-foreground">{l.say}</span></span>)}</span>
        </button>
    );
}
