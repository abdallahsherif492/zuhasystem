"use client";

import { ArrowUpLeft } from "lucide-react";
import { about, counted, Num } from "@/components/ads/ads-parts";
import { savingOf, type Board } from "@/lib/finder/board";
import { ago, Empty, Picture } from "./parts";
import type { BoardActs } from "./use-board";

/** «وفّر»: what the shop already buys, found at another supplier for less. The same pictures, compared one by one. */
export function Savings({ board, acts }: { board: Board; acts: BoardActs }) {
    const list = [...board.cheaper].sort((a, b) => savingOf(b) - savingOf(a)), sum = list.reduce((s, c) => s + savingOf(c), 0);
    if (!list.length) return <Empty title="مفيش مورد أرخص دلوقتي"><p>مع كل بحث، منتجاتك اللي بتتباع بتتقارن بصور الموردين. لو حد عرض نفس الحاجة بأقل من اللي بتدفعه، هتظهر هنا.</p></Empty>;
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-2xl font-bold leading-snug">{counted(list.length, "منتج", "منتجين", "منتجات")} بتشتريهم، ولقيناهم بأقل عند مورد تاني</h2>
                {sum >= 100 && <p className="mt-1 leading-7 text-muted-foreground">لو الجودة واحدة، ده حوالي <b className="text-foreground"><Num v={about(sum)} /> ج</b> في الشهر. اطلب عينة قبل ما تنقل.</p>}
            </div>
            <ul className="divide-y border-y">
                {list.map(c => {
                    const each = Math.round(c.cost - c.offer), month = savingOf(c);
                    return (
                        <li key={c.ref} className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 py-4 sm:grid-cols-[4rem_minmax(0,1fr)_auto]">
                            <Picture src={c.image} alt="" className="h-16 w-16 rounded-xl border bg-white" />
                            <div className="min-w-0">
                                <p className="truncate font-semibold"><bdi>{c.name}</bdi></p>
                                <p className="mt-0.5 text-sm">بتدفع <Num v={c.cost} />، وعند <b>{c.vendor}</b> بـ <b className="text-gain"><Num v={c.offer} /> ج</b>{c.pack && <span className="text-muted-foreground"> ({c.pack})</span>}</p>
                                <p className="mt-0.5 text-sm text-muted-foreground">{month >= 50 ? <>أقل <Num v={each} /> ج في القطعة، حوالي <Num v={about(month)} /> في الشهر</> : <>أقل <Num v={each} /> ج في القطعة</>}{c.also > 0 && `، و${c.also === 1 ? "مورد تاني" : `${c.also} موردين`} كمان أرخص منك`}، {ago(c.at)}</p>
                            </div>
                            <div className="col-span-2 flex flex-wrap items-center gap-1 sm:col-span-1 sm:justify-end">
                                <a href={c.url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-1 rounded-lg border px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">البوست<ArrowUpLeft className="h-3.5 w-3.5 opacity-60" /></a>
                                <button type="button" onClick={() => acts.ignore(c.ref, c.offer)} className="min-h-10 rounded-lg px-3 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">مش نفس الحاجة</button>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
