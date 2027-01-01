"use client";

import { useState } from "react";
import { Check, Clock, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DAILY, type Board, type BoardProduct, type Status } from "@/lib/finder/board";
import { Empty, Picture, Rating } from "./parts";
import { ProductView } from "./product-view";
import type { BoardActs } from "./use-board";

/**
 * «قرارك»: the best few of the day, one at a time. It ends: after ten the day is done, and the rest stays in «كل المنتجات»
 * for whoever wants more.
 */
export function Decide({ board, acts, said, goTo }: { board: Board; acts: BoardActs; said: Record<string, Status>; goTo: (tab: "trying" | "all") => void }) {
    // What carries its own ad first, then what goes with an order.
    const waiting = [...board.products.filter(p => p.section !== "extra"), ...board.products.filter(p => p.section === "extra")], today = new Map<string, Status>([...board.today.map(x => [x.id, x.status] as const), ...Object.entries(said)]);
    const [deck, setDeck] = useState<BoardProduct[]>(() => waiting.slice(0, Math.max(0, DAILY - today.size)));
    const [at, setAt] = useState<string | null>(() => deck[0]?.id ?? null);
    const open = deck.filter(p => !said[p.id]), current = open.find(p => p.id === at) ?? open[0], rest = waiting.filter(p => !deck.some(d => d.id === p.id));
    const next = () => { const i = open.findIndex(p => p.id === current?.id), then = open[i + 1] ?? open.find(p => p.id !== current?.id); setAt(then?.id ?? null); window.scrollTo({ top: 0 }); };
    const more = () => { const add = rest.slice(0, DAILY); setDeck(d => [...d, ...add]); setAt(add[0]?.id ?? null); window.scrollTo({ top: 0 }); };

    if (!deck.length && !today.size) return (
        <Empty title="مفيش منتج مستني قرارك دلوقتي">
            {board.run ? <p>كل اللي عدّى اتقرر فيه. اللي تقييمه أقل موجود في «كل المنتجات». البحث الجاي {board.settings.enabled ? "لوحده الساعة 10 الصبح و6 بالليل" : "لما تشغّله"}.</p> : <p>لسه مفيش بحث اتعمل. دوس «ابحث دلوقتي» فوق، وبعد كام دقيقة هتلاقي أحسن المنتجات هنا.</p>}
        </Empty>
    );
    if (!current) {
        const n = (s: Status) => [...today.values()].filter(x => x === s).length;
        const line = [[n("try"), "هتجرّبهم"], [n("later"), "أجّلتهم"], [n("no"), "رفضتهم"]].filter(([k]) => k).map(([k, w]) => `${k} ${w}`).join("، ");
        return (
            <Empty title="خلّصت قرارات النهارده">
                {line && <p>{line}.</p>}
                <div className="mt-5 flex flex-wrap gap-2">
                    {board.trying.length > 0 && <Button onClick={() => goTo("trying")}>كمّل اللي بتجرّبه</Button>}
                    {rest.length > 0 && <Button variant="outline" onClick={more}>هات {Math.min(DAILY, rest.length)} كمان</Button>}
                    {!rest.length && <Button variant="outline" onClick={() => goTo("all")}>شوف كل المنتجات</Button>}
                </div>
            </Empty>
        );
    }
    return (
        <div className="space-y-6">
            {deck.length > 1 && (
                <ol aria-label="قرارات النهارده" className="flex gap-2 overflow-x-auto p-1">
                    {deck.map(p => {
                        const word = said[p.id], here = p.id === current.id;
                        return (
                            <li key={p.id}>
                                <button type="button" disabled={!!word} onClick={() => setAt(p.id)} aria-current={here ? "step" : undefined} aria-label={`${p.name}، تقييمه ${p.rating}${word ? "، اتقرر" : ""}`}
                                    className={cn("relative block w-14 overflow-hidden rounded-xl border bg-white text-center outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring sm:w-16", here && "ring-2 ring-foreground", word && "opacity-45 grayscale")}>
                                    <Picture src={p.photos[0]} alt="" className="aspect-square w-full" />
                                    <span className="block bg-background py-1"><Rating value={p.rating} section={p.section} size="sm" /></span>
                                    {word && <span className="absolute inset-x-0 top-0 flex aspect-square items-center justify-center bg-background/60">{word === "try" ? <Check className="h-6 w-6" /> : word === "later" ? <Clock className="h-5 w-5" /> : <X className="h-6 w-6" />}</span>}
                                </button>
                            </li>
                        );
                    })}
                </ol>
            )}
            <ProductView key={current.id} p={current} board={board} acts={acts} after={next} />
            {open.length > 1 && <Button variant="link" className="px-0 text-muted-foreground" onClick={next}>عدّيه من غير قرار</Button>}
        </div>
    );
}
