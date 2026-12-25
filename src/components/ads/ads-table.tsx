"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn, normalizeSearchText } from "@/lib/utils";
import type { Sums } from "@/lib/ads/brain";
import { isKept, type Move } from "@/lib/ads/moves";
import { CampaignName } from "@/components/ads/ads-autopilot";
import { Choice, Num, OrderCost, Word, productSay, profitOf, sayOf, scaleOf, toneOf, type Say } from "@/components/ads/ads-parts";
import type { Open } from "@/components/ads/ads-sheet";
import type { AdsData } from "@/components/ads/use-ads";

/**
 * Every campaign or every product, one line each: what it did in the chosen
 * days, what an order costs and brings, and what to do about it. The lines add
 * up to the store: orders no ad brought have a line of their own.
 */

type SortKey = "spend" | "orders" | "profit";
interface Line { id: string; name: ReactNode; words: string; sums: Sums; say: Say; onOpen: () => void }

/** Lines shown before asking for the rest. */
const FIRST = 10;
const COLUMNS = "md:grid-cols-[minmax(0,2fr)_5rem_5.5rem_5.5rem_minmax(0,1.3fr)_minmax(0,1.2fr)]";

export function AdsTable({ data, moves, now, onOpen }: { data: AdsData; moves: Move[]; now: number; onOpen: (o: Open) => void }) {
    const { report: b, settings } = data;
    const [view, setView] = useState<"campaigns" | "products">("campaigns");
    const [range, setRange] = useState<"d7" | "d30">("d7");
    const [sort, setSort] = useState<SortKey>("spend");
    const [find, setFind] = useState("");
    const [all, setAll] = useState(false);

    const { running, rest } = useMemo(() => {
        const moveOf = new Map(moves.map(m => [m.campaign, m]));
        const lines: (Line & { main: boolean })[] = view === "campaigns"
            ? b.campaigns.filter(c => c.active || c[range].spend > 0 || c[range].orders >= 0.5).map(c => ({
                id: c.id, name: <CampaignName b={b} id={c.id} />, words: `${c.name} ${b.products.find(p => p.id === c.product)?.name || ""}`, sums: c[range], main: c.active,
                say: sayOf(c, moveOf.get(c.id), isKept(settings, c.id, now) ? settings.keep[c.id] : undefined), onOpen: () => onOpen({ kind: "campaign", id: c.id }),
            }))
            : b.products.filter(p => p[range].spend > 0 || p[range].orders >= 0.5).map(p => ({
                id: p.id, words: `${p.sku || ""} ${p.name}`, sums: p[range], main: p.d30.spend >= 300 || p.d30.orders >= 15 || !!p.wrong,
                name: <span className="block min-w-0"><span dir="auto" className="block truncate text-right font-medium">{p.name}</span><span className="block text-xs text-muted-foreground">{p.price !== null && <>بيعه <Num v={p.price} /> ج</>}{p.cost !== null && <>، تكلفته <Num v={p.cost} /> ج</>}</span></span>,
                say: productSay(p), onOpen: () => onOpen({ kind: "product", id: p.id }),
            }));
        const by = (s: Sums) => (sort === "profit" ? -profitOf(s) : s[sort]);
        const wanted = normalizeSearchText(find);
        const shown = lines.filter(l => !wanted || normalizeSearchText(l.words).includes(wanted)).sort((x, y) => by(y.sums) - by(x.sums));
        return wanted ? { running: shown, rest: [] } : { running: shown.filter(l => l.main), rest: shown.filter(l => !l.main) };
    }, [b, view, range, sort, find, moves, settings, now, onOpen]);

    const shown = all || find ? [...running, ...rest] : running.slice(0, FIRST), hidden = running.length + rest.length - shown.length;
    const store = range === "d7" ? b.week : b.month, loose = b.loose[range];
    const max = scaleOf(running.map(l => l.sums));
    const head = (key: SortKey, label: string) => (
        <button type="button" onClick={() => setSort(key)} aria-pressed={sort === key} className={cn("inline-flex items-center gap-1 rounded text-start outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", sort === key && "font-semibold text-foreground")}>
            {label}{sort === key && <ArrowDown aria-hidden className="h-3 w-3" />}
        </button>
    );
    const row = (l: Line) => (
        <li key={l.id}>
            <button type="button" onClick={l.onOpen} className={cn("grid w-full items-center gap-x-5 gap-y-3 border-t py-3.5 text-start outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted md:px-2", COLUMNS)}>
                {l.name}
                <Figures sums={l.sums} />
                <OrderCost sums={l.sums} max={max} />
                <span className="min-w-0 text-sm"><Word say={l.say} /><span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{l.say.line}</span></span>
            </button>
        </li>
    );

    return (
        <section aria-labelledby="ads-table">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <h2 id="ads-table" className="sr-only">كل الكامبينات والمنتجات</h2>
                <Choice label="اعرض" value={view} onChange={v => { setView(v); setAll(false); }} options={[{ value: "campaigns", label: "الكامبينات" }, { value: "products", label: "المنتجات" }]} />
                <Choice label="الفترة" value={range} onChange={setRange} options={[{ value: "d7", label: "آخر 7 أيام" }, { value: "d30", label: "آخر 30 يوم" }]} />
                <div className="relative w-full sm:ms-auto sm:w-64">
                    <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={find} onChange={e => setFind(e.target.value)} placeholder={view === "campaigns" ? "دوّر على كامبين" : "دوّر على منتج"} aria-label="بحث" className="ps-9" />
                </div>
            </div>
            <div className={cn("mt-5 hidden items-end gap-x-5 pb-2.5 text-xs text-muted-foreground md:grid md:px-2", COLUMNS)}>
                <span>{view === "campaigns" ? "المنتج والكامبين" : "المنتج"}</span>
                {head("spend", "الصرف")}{head("orders", "الأوردرات")}{head("profit", "المكسب")}
                <span>كل أوردر كلّف إعلانات كام وجاب كام
                    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5"><Key tone="bg-spent">إعلانات</Key><Key tone="bg-gain">مكسب</Key><Key tone="bg-loss">خسارة</Key></span>
                </span>
                <span>{view === "campaigns" ? "القرار" : "بيكسب ولا بيخسر"}</span>
            </div>
            <ul className="mt-4 md:mt-0">
                {shown.map(row)}
                {!shown.length && !hidden && <li className="border-t py-10 text-center text-sm text-muted-foreground">مفيش حاجة بالاسم ده</li>}
            </ul>
            {(hidden > 0 || (all && !find)) && (
                <button type="button" onClick={() => setAll(v => !v)} className="w-full border-t py-3 text-start text-sm font-medium text-primary outline-none hover:underline focus-visible:underline md:px-2">
                    {hidden > 0 ? `ورّي الباقي (${hidden})` : `ورّي أول ${FIRST} بس`}
                </button>
            )}
            {!find && (
                <>
                    {view === "campaigns" && loose.orders >= 1 && (
                        <div className={cn("grid items-center gap-x-5 gap-y-3 border-t py-3.5 md:px-2", COLUMNS)}>
                            <span className="min-w-0"><span className="block font-medium">أوردرات من غير إعلان معروف</span><span className="block text-xs text-muted-foreground">عملاء جم لوحدهم أو من لينك مفيهوش تتبع</span></span>
                            <Figures sums={{ ...loose, spend: 0 }} />
                        </div>
                    )}
                    <div className={cn("grid items-center gap-x-5 gap-y-3 border-y-2 border-foreground/15 py-3.5 font-semibold md:px-2", COLUMNS)}>
                        <span>المتجر كله</span><Figures sums={store} />
                    </div>
                </>
            )}
            {view === "campaigns" && <p className="mt-3 max-w-[80ch] text-xs leading-5 text-muted-foreground">تغيير الفترة بيغيّر أرقام اللي حصل بس. القرار مبيتغيرش معاها: بيتبني على كل أيام الكامبين، والأيام القريبة وزنها أكبر.</p>}
        </section>
    );
}

const Key = ({ tone, children }: { tone: string; children: ReactNode }) => <span className="inline-flex items-center gap-1"><span aria-hidden className={cn("h-2 w-2 rounded-full", tone)} />{children}</span>;

/** Spend, orders and profit: three columns, or one line under the name on a phone. */
function Figures({ sums }: { sums: Sums }) {
    const p = profitOf(sums), cell = "flex items-baseline gap-1.5 text-sm md:block", label = "text-xs font-normal text-muted-foreground md:hidden";
    return (
        <span className="flex flex-wrap gap-x-5 gap-y-1 md:contents">
            <span className={cell}><span className={label}>الصرف</span><Num v={sums.spend} /></span>
            <span className={cell}><span className={label}>الأوردرات</span><Num v={sums.orders} /></span>
            <span className={cell}><span className={label}>المكسب</span><Num v={p} className={cn("font-semibold", toneOf(p))} /></span>
        </span>
    );
}
