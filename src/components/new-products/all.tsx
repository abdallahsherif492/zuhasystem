"use client";

import { useEffect, useState } from "react";
import { ArrowUpLeft, Loader2 } from "lucide-react";
import { Num } from "@/components/ads/ads-parts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { PAGE, SECTIONS, type Board, type BoardProduct, type OutPost, type Status } from "@/lib/finder/board";
import { moneyOf } from "@/lib/finder/rate";
import { ago, Empty, MoneyBar, Picture, Rating } from "./parts";
import { ProductView } from "./product-view";
import type { BoardActs } from "./use-board";

/** «كل المنتجات»: four sections, the best first, each with its own rating filter, the low rated last and a page at a time; then, out of the way, what was put off, turned down or never got in. */

type View = "later" | "no" | "out";
type List = (v: View | "rest", more?: string) => Promise<Record<string, unknown> & { error?: string }>;
const FIRST = 6, BANDS = [80, 70, 60, 50, 0];
const bandOf = (r: number) => BANDS.find(b => r >= b)!;
const bandName = (b: number) => b === 80 ? "80 فأكتر" : b === 0 ? "أقل من 50" : `${b} لـ ${b + 9}`;

export function All({ board, acts, said, list }: { board: Board; acts: BoardActs; said: Record<string, Status>; list: List }) {
    const [open, setOpen] = useState<BoardProduct | null>(null);
    const shown = SECTIONS.map(s => ({ ...s, items: board.products.filter(p => p.section === s.key) })).filter(s => s.items.length);
    return (
        <div className="space-y-12">
            {!shown.length && !board.counts.rest && <Empty title="مفيش منتجات مستنية"><p>كل اللي عدّى اتقرر فيه. الجديد بيظهر هنا بعد كل بحث.</p></Empty>}
            {shown.map(s => <SectionList key={s.key} title={s.title} hint={s.hint} items={s.items} board={board} onOpen={setOpen} />)}
            {board.counts.rest > 0 && <Rest board={board} said={said} list={list} onOpen={setOpen} />}
            <Behind board={board} list={list} onOpen={setOpen} />
            <Sheet open={!!open} onOpenChange={o => { if (!o) setOpen(null); }}>
                <SheetContent side="left" dir="rtl" className="w-full gap-0 overflow-y-auto sm:max-w-3xl [&>button]:left-4 [&>button]:right-auto">
                    <SheetHeader className="sr-only"><SheetTitle>{open?.name}</SheetTitle><SheetDescription>تفاصيل المنتج والقرار</SheetDescription></SheetHeader>
                    {open && <div className="px-4 pb-6 pt-12 sm:px-6"><ProductView key={open.id} p={open} board={board} acts={acts} after={() => setOpen(null)} /></div>}
                </SheetContent>
            </Sheet>
        </div>
    );
}

/** The low rated: nothing that came in is hidden, it only comes last. */
const LOW_NAMES = ["40 فأكتر", "30 لـ 39", "أقل من 30"];
function Rest({ board, said, list, onOpen }: { board: Board; said: Record<string, Status>; list: List; onOpen: (p: BoardProduct) => void }) {
    const [band, setBand] = useState<number | null>(null), [rows, setRows] = useState<BoardProduct[] | null>(null), [bands, setBands] = useState<number[]>([]), [end, setEnd] = useState(false), [busy, setBusy] = useState(true), [error, setError] = useState<string | null>(null);
    const read = async (b: number | null, had: BoardProduct[]) => {
        setBusy(true); setError(null);
        const r = await list("rest", `&from=${had.length}${b === null ? "" : `&band=${b}`}`), got = (r.products || []) as BoardProduct[];
        setBusy(false);
        if (r.error) { setError(r.error); return; }
        if (r.bands) setBands(r.bands as number[]);
        setRows([...had, ...got.filter(p => !had.some(h => h.id === p.id))]); setEnd(got.length < PAGE);
    };
    useEffect(() => { void read(null, []); /* once, when the tab opens */ // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const pick = (b: number | null) => { setBand(b); setRows(null); setEnd(false); void read(b, []); }, live = rows?.filter(p => !said[p.id]), some = bands.map((n, i) => ({ n, i })).filter(x => x.n);
    return (
        <section aria-label="الباقي حسب التقييم">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div><h2 className="text-xl font-bold">الباقي حسب التقييم <span className="font-normal text-muted-foreground tabular-nums">{board.counts.rest}</span></h2><p className="mt-0.5 text-sm text-muted-foreground">أرقامها أضعف، بس يمكن عينك تشوف فيها حاجة</p></div>
                {some.length > 1 && <div role="group" aria-label="فلتر الباقي بالتقييم" className="flex flex-wrap items-center gap-1"><span className="me-1 text-sm text-muted-foreground">التقييم</span><Chip on={band === null} onClick={() => pick(null)}>الكل</Chip>{some.map(x => <Chip key={x.i} on={band === x.i} onClick={() => pick(x.i)}>{LOW_NAMES[x.i]} <span className="tabular-nums opacity-60">{x.n}</span></Chip>)}</div>}
            </div>
            {live && <ul className={GRID}>{live.map(p => <Card key={p.id} p={p} board={board} onOpen={() => onOpen(p)} />)}</ul>}
            {error && <p className="mt-5 text-sm text-muted-foreground">{error}</p>}
            {busy ? <div className="mt-6"><Wait /></div> : !end && rows && <Button variant="outline" className="mt-6" onClick={() => void read(band, rows)}>اعرض كمان</Button>}
        </section>
    );
}
const GRID = "mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 xl:grid-cols-6";

function SectionList({ title, hint, items, board, onOpen }: { title: string; hint: string; items: BoardProduct[]; board: Board; onOpen: (p: BoardProduct) => void }) {
    const [band, setBand] = useState<number | null>(null), [all, setAll] = useState(false);
    const bands = BANDS.map(b => ({ b, n: items.filter(p => bandOf(p.rating) === b).length })).filter(x => x.n), list = band === null ? items : items.filter(p => bandOf(p.rating) === band), shown = all ? list : list.slice(0, FIRST);
    return (
        <section aria-label={title}>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div><h2 className="text-xl font-bold">{title} <span className="font-normal text-muted-foreground tabular-nums">{items.length}</span></h2><p className="mt-0.5 text-sm text-muted-foreground">{hint}</p></div>
                {bands.length > 1 && (
                    <div role="group" aria-label={`فلتر ${title} بالتقييم`} className="flex flex-wrap items-center gap-1">
                        <span className="me-1 text-sm text-muted-foreground">التقييم</span>
                        <Chip on={band === null} onClick={() => setBand(null)}>الكل</Chip>
                        {bands.map(x => <Chip key={x.b} on={band === x.b} onClick={() => { setBand(x.b); setAll(false); }}>{bandName(x.b)} <span className="tabular-nums opacity-60">{x.n}</span></Chip>)}
                    </div>
                )}
            </div>
            <ul className={GRID}>{shown.map(p => <Card key={p.id} p={p} board={board} onOpen={() => onOpen(p)} />)}</ul>
            {list.length > shown.length && <Button variant="outline" className="mt-6" onClick={() => setAll(true)}>اعرض الباقي ({list.length - shown.length})</Button>}
        </section>
    );
}
const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("min-h-9 rounded-lg px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", on ? "bg-foreground font-semibold text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>{children}</button>
);

function Card({ p, board, onOpen }: { p: BoardProduct; board: Board; onOpen: () => void }) {
    const m = p.price && p.cost ? moneyOf(p.price, p.cost, board.facts) : null, addon = p.adds !== null, keep = m ? addon ? m.margin : m.keep : null;
    return (
        <li>
            <button type="button" onClick={onOpen} className="group block w-full rounded-xl text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background">
                <span className="relative block overflow-hidden rounded-xl border bg-white">
                    <Picture src={p.photos[0]} alt="" className="aspect-square w-full transition-transform duration-200 group-hover:scale-[1.03] motion-reduce:transition-none" />
                    <span className="absolute bottom-0 start-0 rounded-se-xl bg-background px-3 py-1.5"><Rating value={p.rating} section={p.section} /></span>
                </span>
                <span className="mt-2 line-clamp-2 block text-sm font-semibold leading-6">{p.name}</span>
                {m ? (
                    <span className="mt-1.5 block space-y-1.5">
                        <MoneyBar money={m} addon={addon} slim />
                        <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground"><span>من <Num v={m.cost} /> لـ <Num v={m.price} /></span><span className={cn("font-semibold", keep! >= 0 ? "text-gain" : "text-loss")}>{keep! >= 0 ? "يفضل" : "ناقص"} <Num v={Math.abs(keep!)} /></span></span>
                    </span>
                ) : <span className="mt-1 block text-xs text-muted-foreground">اسأل المورد عن السعر</span>}
            </button>
        </li>
    );
}

// ------------------------------------------------------------------ behind the page

function Behind({ board, list, onOpen }: { board: Board; list: List; onOpen: (p: BoardProduct) => void }) {
    const [view, setView] = useState<View | null>(null), [rows, setRows] = useState<BoardProduct[] | null>(null), [out, setOut] = useState<OutPost[] | null>(null), [why, setWhy] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
    const c = board.run?.counts || {}, stopped = Object.entries(c).filter(([k]) => k.startsWith("out:")).reduce((s, [, n]) => s + n, 0);
    const tabs = ([["later", "أجّلته", board.counts.later], ["no", "رفضته", board.counts.no], ["out", "ما عدّاش آخر بحث", stopped + (c.weak || 0)]] as [View, string, number][]).filter(([, , n]) => n > 0);
    if (!tabs.length) return null;
    const show = async (v: View) => {
        if (view === v) { setView(null); return; }
        setView(v); setRows(null); setOut(null); setWhy(null); setError(null);
        const r = await list(v);
        if (r.error) setError(r.error); else if (v === "out") setOut(r.out as OutPost[]); else setRows(r.products as BoardProduct[]);
    };
    const kind = (o: OutPost) => o.why.startsWith("عندنا") ? "عندنا أصلاً" : o.why.startsWith("تقييمه الأولي") ? "تقييمه الأولي قليل" : o.why;
    const kinds = out ? [...out.reduce((m, o) => m.set(kind(o), (m.get(kind(o)) || 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]) : [];
    return (
        <section aria-label="الباقي" className="border-t pt-6">
            <div className="flex flex-wrap items-center gap-1">{tabs.map(([v, name, n]) => <Chip key={v} on={view === v} onClick={() => void show(v)}>{name} <span className="tabular-nums opacity-60">{n}</span></Chip>)}</div>
            {view && (
                <div className="mt-5">
                    {error ? <p className="text-sm text-muted-foreground">{error}</p>
                        : view === "out" ? !out ? <Wait /> : (
                            <>
                                <div className="mb-3 flex flex-wrap gap-1">{kinds.map(([k, n]) => <Chip key={k} on={why === k} onClick={() => setWhy(w => w === k ? null : k)}>{k} <span className="tabular-nums opacity-60">{n}</span></Chip>)}</div>
                                <ul className="divide-y">{out.filter(o => !why || kind(o) === why).slice(0, 80).map(o => (
                                    <li key={o.key} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 py-2.5 text-sm">
                                        <span className="font-medium">{o.name || "بوست"}</span><span className="text-muted-foreground">{o.why}</span>
                                        <a href={o.url} target="_blank" rel="noreferrer" className="ms-auto inline-flex min-h-9 items-center gap-1 text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{o.vendor}<ArrowUpLeft className="h-3.5 w-3.5" /></a>
                                    </li>
                                ))}</ul>
                            </>
                        ) : !rows ? <Wait /> : (
                            <ul className="divide-y">{rows.map(p => (
                                <li key={p.id}>
                                    <button type="button" onClick={() => onOpen(p)} className="flex w-full items-center gap-4 rounded-lg py-3 text-start outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring">
                                        <Picture src={p.photos[0]} alt="" className="h-12 w-12 shrink-0 rounded-lg border bg-white" />
                                        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span><span className="block truncate text-sm text-muted-foreground">{p.note || (view === "later" ? p.laterUntil ? `هيرجع ${ago(p.laterUntil)}` : "هيرجع لو سعره نزل" : p.doubts[0] || "")}</span></span>
                                        <Rating value={p.rating} size="sm" />
                                    </button>
                                </li>
                            ))}</ul>
                        )}
                </div>
            )}
        </section>
    );
}
const Wait = () => <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />بيحمّل</p>;
