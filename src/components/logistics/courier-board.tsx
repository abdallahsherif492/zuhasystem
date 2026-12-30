"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardCopy, Loader2, Maximize2, Minimize2, PanelLeftClose, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { outcomeLabel } from "@/components/logistics/shipping-followup";
import { boardOf, KIND, placeName, share, STAGE, type Board, type BoardData, type Courier, type Kind, type Problem } from "@/lib/shipping/board";

/**
 * How many problems each courier has, of what kind, where, and how they end. Beside the worklist, for the owners only
 * (the database refuses anybody else). Every number opens its own shipments.
 *
 * One rule of colour: the deeper the red, the larger the share of that courier's own shipments, so a courier that
 * carries more does not look worse for it. Numbers are always ink.
 */

const PERIODS = [{ days: 7, name: "7 أيام" }, { days: 14, name: "14 يوم" }, { days: 30, name: "30 يوم" }];
/** Columns there is room for beside the list. A courier that tells us nothing (Meshwarek has no link to the system) has none. */
const MAX_COLUMNS = 4;

const int = (n: number) => Math.round(n).toLocaleString("en-US");
const pct = (v: number | null) => v === null ? "–" : `${Math.round(v * 100)}%`;
const shortDay = (ymd: string) => `${Number(ymd.slice(8))}/${Number(ymd.slice(5, 7))}`;
const heat = (v: number | null) => v ? { backgroundColor: `color-mix(in oklab, #e11d48 ${Math.min(46, Math.round(6 + v * 220))}%, transparent)` } : undefined;
const daysWord = (n: number) => n === 0 ? "النهارده" : n === 1 ? "يوم" : n === 2 ? "يومين" : n <= 10 ? `${n} أيام` : `${n} يوم`;

interface Pick { title: string; list: Problem[] }

export function CourierBoard({ businessId, full, onFull, onClose, onFind, turn }: {
    businessId: string; full: boolean; onFull: (v: boolean) => void; onClose: () => void; /** Shows one shipment in the list. */ onFind: (id: string) => void;
    /** Changes when the page itself is refreshed. */ turn: number;
}) {
    const [days, setDays] = useState(14);
    const [data, setData] = useState<{ of: string; board: Board } | null>(null);
    const [failed, setFailed] = useState(false), [loading, setLoading] = useState(true);
    const load = useCallback(async () => {
        setLoading(true);
        const { data: d, error } = await supabase.rpc("get_courier_board", { p_business_id: businessId, p_days: days });
        setFailed(!!error);
        if (error) console.error("Courier board failed to load:", error);
        else setData({ of: businessId, board: boardOf(d as BoardData) });
        setLoading(false);
    }, [businessId, days]);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { void load(); }, [load, turn]);
    const board = data?.of === businessId ? data.board : null;
    return <BoardView board={board} days={days} onDays={setDays} loading={loading} failed={failed} onRetry={load} full={full} onFull={onFull} onClose={onClose} onFind={onFind} />;
}

export function BoardView({ board, days, onDays, loading, failed, onRetry, full, onFull, onClose, onFind }: {
    board: Board | null; days: number; onDays: (d: number) => void; loading: boolean; failed: boolean; onRetry: () => void;
    full: boolean; onFull: (v: boolean) => void; onClose: () => void; onFind: (id: string) => void;
}) {
    const [focus, setFocus] = useState<string | null>(null);
    const [open, setOpen] = useState<Pick | null>(null);
    const columns = useMemo(() => (board?.couriers || []).filter(c => c.told && (c.bad || c.open)).slice(0, MAX_COLUMNS), [board]);
    const one = columns.find(c => c.id === focus) || null;
    const pick = (title: string, list: Problem[]) => { if (list.length) setOpen({ title, list }); };

    return (
        <section aria-label="لوحة شركات الشحن" className="@container rounded-2xl border bg-white text-sm dark:bg-card">
            <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-t-2xl border-b bg-inherit px-4 py-3">
                <div className="min-w-0 flex-1 whitespace-nowrap">
                    <h2 className="text-lg font-bold leading-tight">لوحة شركات الشحن</h2>
                    {board && <p className="text-xs text-muted-foreground tabular-nums">من {shortDay(board.days[0])} لـ {shortDay(board.days[board.days.length - 1])}</p>}
                </div>
                <div role="group" aria-label="الفترة" className="order-last flex basis-full rounded-lg bg-muted p-0.5 @md:order-none @md:basis-auto">
                    {PERIODS.map(p => (
                        <button key={p.days} type="button" aria-pressed={days === p.days} onClick={() => onDays(p.days)}
                            className={cn("h-8 flex-1 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold tabular-nums", days === p.days ? "bg-white shadow-sm dark:bg-background" : "text-muted-foreground hover:text-foreground")}>{p.name}</button>
                    ))}
                </div>
                <div className="flex">
                    {full
                        ? <Button variant="outline" size="sm" className="h-9 gap-2" onClick={() => onFull(false)}><Minimize2 className="h-4 w-4" />ارجع للشحنات</Button>
                        : <Button variant="ghost" size="icon" className="h-9 w-9" onClick={() => onFull(true)} aria-label="كبّر اللوحة" title="كبّر اللوحة"><Maximize2 className="h-4 w-4" /></Button>}
                    {!full && <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onClose} aria-label="اخفي اللوحة" title="اخفي اللوحة"><PanelLeftClose className="h-4 w-4" /></Button>}
                </div>
            </header>

            {!board ? (
                <div className="grid min-h-64 place-items-center p-8 text-center text-muted-foreground">
                    {failed && !loading
                        ? <div className="space-y-3"><p>اللوحة مافتحتش.</p><Button variant="outline" size="sm" onClick={onRetry} className="gap-2"><RefreshCw className="h-4 w-4" />جرّب تاني</Button></div>
                        : <Loader2 className="h-6 w-6 animate-spin" />}
                </div>
            ) : columns.length === 0 ? (
                <p className="p-12 text-center text-muted-foreground">مفيش مشاكل مع شركات الشحن في الفترة دي</p>
            ) : (
                <div className={cn("transition-opacity", loading && "opacity-50")}>
                    <Scores board={board} columns={columns} focus={focus} onFocus={id => setFocus(f => f === id ? null : id)} pick={pick} />
                    {/* The long table takes the height of the two short ones beside it. */}
                    <div className="grid @4xl:grid-cols-2 @4xl:grid-rows-[auto_1fr]">
                        <Now board={board} columns={columns} focus={focus} pick={pick} />
                        <div className="@4xl:row-span-2 @4xl:border-s"><Kinds board={board} columns={columns} focus={focus} pick={pick} /></div>
                        <Late board={board} columns={one ? [one] : columns} pick={pick} />
                    </div>
                    <div className="grid @4xl:grid-cols-2">
                        <div>
                            <Places board={board} columns={columns} one={one} pick={pick} />
                            <Ends board={board} columns={one ? [one] : columns} pick={pick} />
                        </div>
                        <div className="@4xl:border-s">
                            <Days board={board} columns={one ? [one] : columns} pick={pick} />
                            <Agents board={board} one={one} pick={pick} />
                        </div>
                    </div>
                </div>
            )}
            <Shipments pick={open} board={board} onClose={() => setOpen(null)} onFind={id => { setOpen(null); onFind(id); }} />
        </section>
    );
}

type Part = { board: Board; columns: Courier[]; focus?: string | null; pick: (title: string, list: Problem[]) => void };

function Block({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
    return (
        <section className="border-t px-4 py-5">
            <div className="mb-3 flex items-baseline justify-between gap-3"><h3 className="text-base font-bold">{title}</h3>{aside && <span className="text-xs text-muted-foreground">{aside}</span>}</div>
            {children}
        </section>
    );
}

const grid = (n: number, total: boolean) => ({ gridTemplateColumns: `minmax(6rem,1.5fr) repeat(${n}, minmax(0,1fr))${total ? " minmax(1.75rem,3rem)" : ""}` });
const LATE = "grid grid-cols-[minmax(4.25rem,1.3fr)_repeat(3,minmax(0,1fr))_minmax(4.75rem,1.2fr)] gap-x-1";

/** Each courier's share of problems first, then what became of its parcels. A courier's name narrows what is below to it. */
function Scores({ board, columns, focus, onFocus, pick }: Part & { onFocus: (id: string) => void }) {
    const of = (c: Courier) => board.problems.filter(p => p.c === c.id);
    const rows: { name: string; value: (c: Courier) => React.ReactNode; list?: (c: Courier) => Problem[] }[] = [
        { name: "شحنات الفترة", value: c => int(c.sent) },
        { name: "اتسلم", value: c => <>{int(c.ok)} <small className="text-muted-foreground">{pct(share(c.ok, c.sent))}</small></> },
        { name: "رجع أو راجع", value: c => <>{int(c.back)} <small className="text-muted-foreground">{pct(share(c.back, c.sent))}</small></>, list: c => of(c).filter(p => p.in && p.end === "back") },
        { name: "مشاكل مفتوحة", value: c => int(c.open), list: c => of(c).filter(p => p.stage) },
        { name: "فلوس واقفة (ج.م)", value: c => int(c.stuck), list: c => of(c).filter(p => p.stage && p.due).sort((a, b) => b.due - a.due) },
        { name: "محدش تابعها", value: c => int(c.uncalled), list: c => of(c).filter(p => p.stage && p.stage !== "unlisted" && !p.calls) },
    ];
    return (
        <div className="px-4 pb-5 pt-4">
            <div className="grid gap-x-1" style={grid(columns.length, false)}>
                <span className="self-end pb-3 text-xs font-medium text-muted-foreground">نسبة الشحنات اللي<br />حصل فيها مشكلة</span>
                {columns.map(c => {
                    const rate = share(c.bad, c.sent), back = share(c.back, c.sent) || 0, ok = share(c.ok, c.sent) || 0;
                    return (
                        <button key={c.id} type="button" aria-pressed={focus === c.id} onClick={() => onFocus(c.id)} title={focus === c.id ? "رجّع كل الشركات" : `${c.name} لوحدها`}
                            className={cn("min-w-0 rounded-xl px-1 pb-3 pt-2 text-start transition-colors @md:px-2", focus === c.id ? "bg-foreground text-background" : "hover:bg-muted")}>
                            <span dir="auto" className="block truncate text-start text-xs font-semibold @md:text-sm">{c.name}</span>
                            <span className="mt-1 block text-2xl font-black leading-none tabular-nums @md:text-3xl @4xl:text-4xl">{pct(rate)}</span>
                            <span className="mt-2.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`اتسلم ${pct(ok)}، رجع ${pct(back)}`}>
                                <i className="rounded-full bg-emerald-600" style={{ width: `${ok * 100}%` }} /><i className="rounded-full bg-rose-600" style={{ width: `${back * 100}%` }} /><i className="flex-1 rounded-full bg-slate-300 dark:bg-slate-600" />
                            </span>
                        </button>
                    );
                })}
            </div>
            <div className="mb-1 mt-2 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                <Dot tone="bg-emerald-600">اتسلم</Dot><Dot tone="bg-rose-600">رجع</Dot><Dot tone="bg-slate-300 dark:bg-slate-600">لسه</Dot>
            </div>
            <div role="table" aria-label="أرقام كل شركة">
                {rows.map(r => (
                    <div role="row" key={r.name} className="grid items-center gap-x-1 border-t py-1 first:border-t-0" style={grid(columns.length, false)}>
                        <span role="rowheader" className="text-muted-foreground">{r.name}</span>
                        {columns.map(c => { const list = r.list?.(c) || []; return <Cell key={c.id} dim={!!focus && focus !== c.id} onClick={list.length ? () => pick(`${r.name} · ${c.name}`, list) : undefined}>{r.value(c)}</Cell>; })}
                    </div>
                ))}
            </div>
        </div>
    );
}
const Dot = ({ tone, children }: { tone: string; children: React.ReactNode }) => <span className="inline-flex items-center gap-1.5"><i className={cn("h-2 w-2 rounded-full", tone)} />{children}</span>;

function Cell({ children, onClick, style, dim }: { children: React.ReactNode; onClick?: () => void; style?: React.CSSProperties; dim?: boolean }) {
    const cls = cn("flex h-9 min-w-0 items-center gap-1 rounded-lg px-1 text-start font-semibold tabular-nums @md:gap-1.5 @md:px-2 [&_small]:text-[11px] [&_small]:font-medium", dim && "opacity-35");
    return onClick ? <button type="button" role="cell" onClick={onClick} style={style} className={cn(cls, "ring-inset hover:ring-2 hover:ring-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground")}>{children}</button>
        : <span role="cell" style={style} className={cls}>{children}</span>;
}

/** Rows of problems, a column for each courier. The count, and its share of what that courier carried. */
function Matrix({ columns, focus, rows, pick, weigh }: { columns: Courier[]; focus?: string | null; rows: { key: string; name: string; list: Problem[] }[]; pick: Part["pick"]; /** Shaded by the share of the courier's shipments. */ weigh: boolean }) {
    return (
        <div role="table">
            <div role="row" className="grid gap-x-1 pb-1.5 text-[11px] font-medium text-muted-foreground @md:text-xs" style={grid(columns.length, true)}>
                <span />{columns.map(c => <span role="columnheader" dir="auto" key={c.id} className={cn("truncate px-0.5 text-right @md:px-2", focus && focus !== c.id && "opacity-35")}>{c.name}</span>)}<span className="px-1">الكل</span>
            </div>
            <div className="space-y-1">
                {rows.map(r => (
                    <div role="row" key={r.key} className="grid items-center gap-x-1" style={grid(columns.length, true)}>
                        <span role="rowheader" className="leading-tight">{r.name}</span>
                        {columns.map(c => {
                            const list = r.list.filter(p => p.c === c.id), v = share(list.filter(p => p.in).length, c.sent);
                            return <Cell key={c.id} dim={!!focus && focus !== c.id} style={weigh && list.length ? heat(v) : undefined} onClick={list.length ? () => pick(`${r.name} · ${c.name}`, list) : undefined}>
                                {list.length ? <>{int(list.length)}{weigh && !!v && v >= 0.005 && <small className="hidden opacity-70 @sm:inline">{pct(v)}</small>}</> : <span className="font-normal text-muted-foreground/50">–</span>}
                            </Cell>;
                        })}
                        <button type="button" onClick={() => pick(r.name, r.list)} className="h-9 rounded-lg px-1 text-start font-bold tabular-nums hover:bg-muted">{int(r.list.length)}</button>
                    </div>
                ))}
            </div>
        </div>
    );
}

function Now({ board, columns, focus, pick }: Part) {
    const shown = new Set(columns.map(c => c.id)), open = board.problems.filter(p => p.stage && shown.has(p.c));
    const rows = STAGE.map(s => ({ key: s.key, name: s.name, list: open.filter(p => p.stage === s.key).sort((a, b) => b.days - a.days) })).filter(r => r.list.length);
    return <Block title="المفتوح دلوقتي" aside={`${int(open.length)} شحنة`}><Matrix columns={columns} focus={focus} rows={rows} pick={pick} weigh={false} /></Block>;
}

function Kinds({ board, columns, focus, pick }: Part) {
    const shown = new Set(columns.map(c => c.id)), all = board.problems.filter(p => shown.has(p.c));
    const rows = (Object.keys(KIND) as Kind[]).map(k => ({ key: k, name: KIND[k], list: all.filter(p => p.kind === k) })).filter(r => r.list.length)
        .sort((a, b) => focus ? b.list.filter(p => p.c === focus).length - a.list.filter(p => p.c === focus).length || b.list.length - a.list.length : b.list.length - a.list.length);
    return <Block title="نوع المشكلة" aside="كل شحنة مرة واحدة"><Matrix columns={columns} focus={focus} rows={rows} pick={pick} weigh /></Block>;
}

/** Shipments whose delivery failed, day by day; one scale for them all. */
function Days({ board, columns, pick }: Part) {
    const of = columns.map(c => ({ c, days: board.days.map(d => board.problems.filter(p => p.c === c.id && p.fails.includes(d))) })).filter(x => x.days.some(d => d.length));
    if (!of.length) return null;
    const top = Math.max(1, ...of.flatMap(x => x.days.map(d => d.length)));
    return (
        <Block title="محاولات فشلت كل يوم">
            <div className="space-y-4">
                {of.map(({ c, days }) => (
                    <div key={c.id}>
                        <div className="mb-1 flex justify-between text-xs"><span className="font-semibold">{c.name}</span><span className="tabular-nums text-muted-foreground">أعلى يوم {Math.max(...days.map(d => d.length))}</span></div>
                        <div dir="ltr" className="flex h-14 items-end gap-0.5 border-b">
                            {days.map((list, i) => (
                                <button key={board.days[i]} type="button" disabled={!list.length} onClick={() => pick(`محاولات فشلت يوم ${shortDay(board.days[i])} · ${c.name}`, list)}
                                    title={`${shortDay(board.days[i])}: ${list.length}`} aria-label={`${shortDay(board.days[i])}: ${list.length} شحنة`} className="group flex h-full min-w-0 flex-1 items-end">
                                    <i className="w-full rounded-t bg-rose-500/80 group-enabled:group-hover:bg-rose-700" style={{ height: `${list.length ? Math.max(6, list.length / top * 100) : 0}%` }} />
                                </button>
                            ))}
                        </div>
                    </div>
                ))}
                <div dir="ltr" className="!mt-1 flex justify-between text-[11px] tabular-nums text-muted-foreground"><span>{shortDay(board.days[0])}</span><span>{shortDay(board.days[board.days.length - 1])}</span></div>
            </div>
        </Block>
    );
}

/** The late ones: how late, and which of them the courier has not moved at all. */
function Late({ board, columns, pick }: Part) {
    const late = board.problems.filter(p => p.stage === "late" && columns.some(c => c.id === p.c));
    if (!late.length) return null;
    const steps = [{ name: `${board.late}–4 أيام`, in: (d: number) => d <= 4 }, { name: "5–6 أيام", in: (d: number) => d === 5 || d === 6 }, { name: "7 وأكتر", in: (d: number) => d >= 7 }];
    const rows = columns.map(c => ({ c, list: late.filter(p => p.c === c.id) })).filter(r => r.list.length), still = (l: Problem[]) => l.filter(p => p.still !== null && p.still >= 2);
    return (
        <Block title="قيد التوصيل ومتأخر: بقالها قد إيه" aside={`${int(late.length)} شحنة`}>
            <div role="table" className="space-y-1">
                <div role="row" className={cn(LATE, "pb-1 text-[11px] font-medium text-muted-foreground @md:text-xs")}>
                    <span />{steps.map(s => <span role="columnheader" key={s.name} className="whitespace-nowrap px-1 @md:px-2">{s.name}</span>)}<span role="columnheader" className="whitespace-nowrap px-1 @md:px-2">من غير حركة</span>
                </div>
                {rows.map(({ c, list }) => { const quiet = still(list); return (
                    <div role="row" key={c.id} className={cn(LATE, "items-center")}>
                        <span role="rowheader" className="truncate">{c.name}</span>
                        {steps.map((s, i) => { const l = list.filter(p => s.in(p.days)); return <Cell key={s.name} style={l.length ? heat([0.04, 0.1, 0.18][i]) : undefined} onClick={l.length ? () => pick(`متأخر ${s.name} · ${c.name}`, l.sort((a, b) => b.days - a.days)) : undefined}>{l.length || <span className="font-normal text-muted-foreground/50">–</span>}</Cell>; })}
                        <Cell onClick={quiet.length ? () => pick(`من غير أي حركة من يومين وأكتر · ${c.name}`, quiet.sort((a, b) => b.still! - a.still!)) : undefined}>
                            {list.some(p => p.still !== null) ? <>{quiet.length}{quiet.length > 0 && <small className="text-muted-foreground">لحد {daysWord(Math.max(...quiet.map(p => p.still!)))}</small>}</> : <span className="font-normal text-muted-foreground">مش معروف</span>}
                        </Cell>
                    </div>
                ); })}
            </div>
        </Block>
    );
}

/** Where the problems are: by their share of what was sent there. A handful of parcels proves nothing, so they are left out. */
function Places({ board, columns, one, pick }: Part & { one: Courier | null }) {
    const [all, setAll] = useState(false);
    const rows = useMemo(() => {
        const ids = new Set((one ? [one] : columns).map(c => c.id)), m = new Map<string, { sent: number; list: Problem[] }>();
        const at = (g: string | null) => { const k = placeName(g); if (!m.has(k)) m.set(k, { sent: 0, list: [] }); return m.get(k)!; };
        for (const p of board.places) if (ids.has(p[0])) at(p[1]).sent += p[2];
        for (const p of board.problems) if (ids.has(p.c) && p.in) at(p.g).list.push(p);
        const least = one ? 4 : 6;
        return [...m].map(([name, x]) => ({ name, ...x, v: share(x.list.length, x.sent) || 0 })).filter(x => x.sent >= least && x.list.length).sort((a, b) => b.v - a.v || b.list.length - a.list.length);
    }, [board, columns, one]);
    if (!rows.length) return null;
    return (
        <Block title="المحافظات الأعلى مشاكل" aside={one?.name}>
            <ol className="space-y-0.5">
                {rows.slice(0, all ? 30 : 8).map(r => (
                    <li key={r.name}><button type="button" onClick={() => pick(`${r.name}${one ? ` · ${one.name}` : ""}`, r.list)} className="grid h-9 w-full grid-cols-[6rem_minmax(0,1fr)_2.5rem_4.25rem] items-center gap-2 rounded-lg px-1 text-start hover:bg-muted">
                        <span className="truncate">{r.name}</span>
                        <span className="h-2 rounded-full bg-muted"><i className="block h-2 rounded-full bg-rose-500" style={{ width: `${Math.min(100, r.v * 100)}%` }} /></span>
                        <span className="font-bold tabular-nums">{pct(r.v)}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{r.list.length} من {r.sent}</span>
                    </button></li>
                ))}
            </ol>
            {rows.length > 8 && <button type="button" onClick={() => setAll(v => !v)} className="mt-1 h-9 w-full rounded-lg text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">{all ? "أول 8 بس" : `كل المحافظات (${rows.length})`}</button>}
        </Block>
    );
}

/** What became of the parcels that had a problem, and whether calling about them changed it. */
function Ends({ board, columns, pick }: Part) {
    const mine = board.problems.filter(p => p.in && p.kind !== "late" && columns.some(c => c.id === p.c));
    const rows = [...columns.map(c => ({ name: c.name, list: mine.filter(p => p.c === c.id) })), { name: "اتابعت", list: mine.filter(p => p.calls), line: true }, { name: "ماتابعتش", list: mine.filter(p => !p.calls) }].filter(r => r.list.length);
    if (!rows.length) return null;
    return (
        <Block title="المشاكل دي انتهت بإيه" aside={<span className="flex gap-3"><Dot tone="bg-emerald-600">اتسلمت</Dot><Dot tone="bg-rose-600">رجعت</Dot><Dot tone="bg-slate-300 dark:bg-slate-600">لسه</Dot></span>}>
            <div className="space-y-1.5">
                {rows.map(r => { const n = (e: Problem["end"]) => r.list.filter(p => p.end === e); return (
                    <div key={r.name} className={cn("grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2", "line" in r && "!mt-3 border-t pt-3")}>
                        <span className="truncate">{r.name}</span>
                        <span className="flex h-7 gap-0.5">
                            {([["ok", "bg-emerald-600 text-white", "اتسلمت"], ["back", "bg-rose-600 text-white", "رجعت"], ["open", "bg-slate-300 text-slate-900 dark:bg-slate-600 dark:text-white", "لسه مفتوحة"]] as const).map(([e, tone, name]) => { const l = n(e); return l.length > 0 && (
                                <button key={e} type="button" onClick={() => pick(`${name} بعد مشكلة · ${r.name}`, l)} title={`${name}: ${l.length} (${pct(l.length / r.list.length)})`} style={{ flexGrow: l.length }} className={cn("min-w-6 basis-0 rounded text-xs font-bold tabular-nums hover:brightness-90", tone)}>{l.length}</button>
                            ); })}
                        </span>
                    </div>
                ); })}
            </div>
        </Block>
    );
}

function Agents({ board, one, pick }: { board: Board; one: Courier | null; pick: Part["pick"] }) {
    const rows = useMemo(() => {
        const m = new Map<string, Problem[]>();
        for (const p of board.problems) if (!one || p.c === one.id) for (const a of p.failedBy) m.set(`${p.c}|${a}`, [...(m.get(`${p.c}|${a}`) || []), p]);
        return [...m].map(([k, list]) => ({ key: k, name: k.slice(k.indexOf("|") + 1), courier: board.couriers.find(c => c.id === list[0].c)?.name || "", list, back: list.filter(p => p.end === "back").length })).filter(r => r.list.length > 1).sort((a, b) => b.list.length - a.list.length).slice(0, 6);
    }, [board, one]);
    if (!rows.length) return null;
    return (
        <Block title="مناديب أكتر من شحنة فشلت معاهم" aside={[...new Set(rows.map(r => r.courier))].join("، ")}>
            <ol className="space-y-0.5">
                {rows.map(r => (
                    <li key={r.key}><button type="button" onClick={() => pick(`المندوب ${r.name}`, r.list)} className="flex h-9 w-full items-center gap-3 rounded-lg px-1 text-start hover:bg-muted">
                        <span className="min-w-0 flex-1 truncate">{r.name}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{r.back} رجعت</span>
                        <span className="w-8 font-bold tabular-nums">{r.list.length}</span>
                    </button></li>
                ))}
            </ol>
        </Block>
    );
}

const END = { ok: "اتسلمت", back: "رجعت", open: "مفتوحة" } as const;
/** The shipments behind a number: what the courier wrote, how often, and each one. */
function Shipments({ pick, board, onClose, onFind }: { pick: Pick | null; board: Board | null; onClose: () => void; onFind: (id: string) => void }) {
    const list = pick?.list || [], said = [...list.reduce((m, p) => { const k = p.said?.replace(/\s+/g, " ").trim() || KIND[p.kind]; return m.set(k, (m.get(k) || 0) + 1); }, new Map<string, number>())].sort((a, b) => b[1] - a[1]);
    const name = (id: string) => board?.couriers.find(c => c.id === id)?.name || "";
    async function copy() {
        try { await navigator.clipboard.writeText(list.map(p => `#${p.id.toUpperCase()}`).join("\n")); toast.success(`اتنسخ ${list.length} كود`); }
        catch { toast.error("المتصفح منع النسخ."); }
    }
    return (
        <Sheet open={!!pick} onOpenChange={o => { if (!o) onClose(); }}>
            <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
                <SheetHeader className="border-b p-4 text-start">
                    <SheetTitle className="ps-8 text-lg">{pick?.title}</SheetTitle>
                    <SheetDescription className="tabular-nums">{int(list.length)} شحنة · {int(list.reduce((n, p) => n + p.due, 0))} ج.م</SheetDescription>
                    <Button variant="outline" size="sm" onClick={copy} className="mt-1 w-fit gap-2"><ClipboardCopy className="h-4 w-4" />انسخ الأكواد</Button>
                </SheetHeader>
                <div className="min-h-0 flex-1 overflow-y-auto">
                    {said.length > 1 && (
                        <ul className="space-y-1.5 border-b p-4 text-sm">
                            {said.slice(0, 6).map(([t, n]) => <li key={t} className="grid grid-cols-[minmax(0,1fr)_5rem_1.75rem] items-center gap-2"><span className="truncate" title={t}>{t}</span><i className="h-1.5 rounded-full bg-rose-500" style={{ width: `${Math.max(4, n / said[0][1] * 100)}%` }} /><b className="tabular-nums">{n}</b></li>)}
                        </ul>
                    )}
                    <ul className="divide-y">
                        {list.slice(0, 200).map(p => (
                            <li key={p.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-baseline gap-x-2"><b className="font-mono tracking-wide" dir="ltr">#{p.id.toUpperCase()}</b><span className="truncate">{p.name}</span></p>
                                    <p className="mt-0.5">{p.said || KIND[p.kind]}</p>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        {[name(p.c), placeName(p.g), p.stage ? `${STAGE.find(s => s.key === p.stage)!.name} من ${daysWord(p.days)}` : END[p.end], p.n ? `محاولة ${p.n}` : null, p.still !== null && p.still >= 2 && p.stage ? `ماتحركتش من ${daysWord(p.still)}` : null, p.calls ? `آخر متابعة: ${outcomeLabel(p.last)}` : p.stage ? "محدش تابعها" : null].filter(Boolean).join(" · ")}
                                    </p>
                                </div>
                                <div className="flex shrink-0 flex-col items-end gap-1">
                                    <span className="font-bold tabular-nums">{int(p.due)}</span>
                                    {p.stage && <button type="button" onClick={() => onFind(p.id)} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-semibold text-primary hover:bg-primary/10"><Search className="h-3.5 w-3.5" />افتحها</button>}
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            </SheetContent>
        </Sheet>
    );
}
