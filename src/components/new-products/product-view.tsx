"use client";

import { useState, type ReactNode } from "react";
import { ArrowUpLeft, ChevronDown, CircleCheck, Clock, FlaskConical, Send, TriangleAlert, Undo2, X } from "lucide-react";
import { Num } from "@/components/ads/ads-parts";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { NO_REASONS, type Board, type BoardProduct } from "@/lib/finder/board";
import { NICHES } from "@/lib/finder/niches";
import { moneyOf, type Money } from "@/lib/finder/rate";
import { GroupPost } from "./group";
import { ago, Gallery, MoneySplit, PriceStep, Rating, SECTION_WORD, Tens } from "./parts";
import type { BoardActs, Say } from "./use-board";

/** One product with everything needed to decide on it, in the order the questions come: what is it, does it earn, why, who sells it. */

const sellers = (p: BoardProduct) => { const n = new Set(p.offers.map(o => o.vendor)).size; return n <= 1 ? `عند ${p.offers[0]?.vendor || "مورد واحد"}` : n === 2 ? "عند موردين" : `عند ${n} موردين`; };

export function ProductView({ p, board, acts, after }: { p: BoardProduct; board: Board; acts: BoardActs; /** Once it is decided. */ after?: () => void }) {
    const [price, setPrice] = useState(p.price ?? 0), money: Money | null = p.cost && price ? moneyOf(price, p.cost, board.facts) : null, addon = p.adds !== null;
    const say = (s: Say) => { after?.(); void acts.decide(p, s.status === "try" && price && price !== p.price ? { ...s, price } : s); };
    return (
        <article className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="lg:space-y-8"><Gallery photos={p.photos} name={p.name} /><div className="hidden lg:block"><Offers p={p} /></div></div>
            <div className="min-w-0 space-y-7">
                <header>
                    <h2 className="text-2xl font-bold leading-snug sm:text-3xl">{p.name}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{NICHES[p.niche]}، {sellers(p)}، {ago(p.lastAt)}</p>
                </header>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                    <div className="flex items-end gap-3"><Rating value={p.rating} section={p.section} size="lg" /><span className="pb-1 text-sm leading-5"><span className="block text-muted-foreground">من 100</span><span className="font-semibold">{SECTION_WORD[p.section]}</span></span></div>
                    <Tens chance={p.chance} base={p.base} />
                </div>

                {money ? (
                    <section aria-label="الفلوس" className="space-y-4">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                            <span className="font-semibold">لو بعته بـ</span><PriceStep value={price} onChange={setPrice} least={Math.ceil(p.cost! / 25) * 25} />
                            {price !== p.price && p.price && <button type="button" onClick={() => setPrice(p.price!)} className="text-sm text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">المقترح {p.price.toLocaleString("en-US")}</button>}
                        </div>
                        <MoneySplit money={money} addon={addon} />
                        <p className="text-xs leading-5 text-muted-foreground">{addon ? "محسوب إنه نازل مع أوردر إعلانه وشحنه مدفوعين أصلاً." : "من كل أوردر بيتسلّم. الشحن والمرتجع والإعلان من أرقامك الحقيقية."}</p>
                    </section>
                ) : <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">المورد ماكتبش السعر. اسأله الأول، وبعدها قرّر.</p>}

                {(p.reasons.length > 0 || p.doubts.length > 0) && (
                    <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                        <Points title="ليه يستاهل" list={p.reasons} icon={<CircleCheck className="mt-1 h-4 w-4 shrink-0 text-gain" />} />
                        <Points title="خلي بالك" list={p.doubts} icon={<TriangleAlert className="mt-1 h-4 w-4 shrink-0 text-amber-500" />} />
                    </div>
                )}

                <Decision p={p} say={say} />
                <ForGroup p={p} price={price || null} acts={acts} />
                <div className="lg:hidden"><Offers p={p} /></div>
                <More p={p} />
            </div>
        </article>
    );
}

function Points({ title, list, icon }: { title: string; list: string[]; icon: ReactNode }) {
    if (!list.length) return null;
    return <section><h3 className="text-sm font-semibold text-muted-foreground">{title}</h3><ul className="mt-2 space-y-2">{list.map(x => <li key={x} className="flex gap-2 text-sm leading-6">{icon}{x}</li>)}</ul></section>;
}

/** Made when it is opened: the supplier's post is read again for it. */
export function ForGroup({ p, price, acts }: { p: BoardProduct; price: number | null; acts: BoardActs }) {
    const [open, setOpen] = useState(false);
    return (
        <section aria-label="رسالة الجروب" className="rounded-2xl border">
            <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-start font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"><Send className="h-4 w-4 text-muted-foreground" /><span className="flex-1">رسالة الجروب والصور</span><ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} /></button>
            {open && <div className="px-4 pb-4"><GroupPost p={p} price={price} ready={acts.ready} /></div>}
        </section>
    );
}
/** Yes, not now, or no with why: on a phone they stay under the thumb. */
function Decision({ p, say }: { p: BoardProduct; say: (s: Say) => void }) {
    if (p.status === "try" || p.status === "made") return null;
    const put = p.status === "later" || p.status === "no";
    return (
        <div className="sticky bottom-0 z-20 -mx-4 flex items-center gap-2 border-t bg-background/95 py-3 pe-4 ps-24 backdrop-blur sm:static sm:mx-0 sm:flex-wrap sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none [&_button]:max-sm:px-3">
            <Button size="lg" className="h-12 flex-1 px-6 text-base sm:flex-none" onClick={() => say({ status: "try" })}><FlaskConical className="hidden h-4 w-4 sm:block" />نجرّبه</Button>
            {put && <Button size="lg" variant="outline" className="h-12" onClick={() => say({ status: "new" })}><Undo2 className="h-4 w-4" />رجّعه للقرار</Button>}
            {p.status !== "later" && (
                <DropdownMenu dir="rtl">
                    <DropdownMenuTrigger asChild><Button size="lg" variant="outline" className="h-12"><Clock className="hidden h-4 w-4 sm:block" />بعدين<ChevronDown className="h-3.5 w-3.5 opacity-60" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-52">
                        <DropdownMenuItem className="min-h-11" onSelect={() => say({ status: "later", days: 7 })}>فكّرني بعد أسبوع</DropdownMenuItem>
                        <DropdownMenuItem className="min-h-11" onSelect={() => say({ status: "later", days: 30 })}>فكّرني بعد شهر</DropdownMenuItem>
                        <DropdownMenuItem className="min-h-11" onSelect={() => say({ status: "later", days: null })}>بس لو سعره نزل</DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
            {p.status !== "no" && (
                <DropdownMenu dir="rtl">
                    <DropdownMenuTrigger asChild><Button size="lg" variant="ghost" className="h-12"><X className="hidden h-4 w-4 sm:block" />لأ<ChevronDown className="h-3.5 w-3.5 opacity-60" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-52">
                        {NO_REASONS.map(r => <DropdownMenuItem key={r} className="min-h-11" onSelect={() => say({ status: "no", note: r })}>{r}</DropdownMenuItem>)}
                        <DropdownMenuItem className="min-h-11 text-muted-foreground" onSelect={() => say({ status: "no" })}>مش عاجبني وخلاص</DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
        </div>
    );
}

function Offers({ p }: { p: BoardProduct }) {
    return (
        <section>
            <h3 className="font-semibold">الموردين</h3>
            <ul className="mt-2 divide-y">
                {p.offers.map((o, i) => (
                    <li key={o.url} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                        <span className="min-w-28 font-medium">{o.vendor}</span>
                        <span className="tabular-nums">{o.cost ? <><b className={cn(i === 0 && p.offers.length > 1 && "text-gain")}>{o.cost.toLocaleString("en-US")}</b> ج</> : <span className="text-muted-foreground">من غير سعر</span>}{o.was && <s className="ms-2 text-sm text-muted-foreground">{o.was.toLocaleString("en-US")}</s>}</span>
                        {o.pack && <span className="text-sm text-muted-foreground">{o.pack}</span>}
                        <span className="text-sm text-muted-foreground">{ago(o.at)}</span>
                        <a href={o.url} target="_blank" rel="noreferrer" className="ms-auto inline-flex min-h-9 items-center gap-1 rounded-md text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">البوست على تيليجرام<ArrowUpLeft className="h-3.5 w-3.5" /></a>
                    </li>
                ))}
            </ul>
        </section>
    );
}

const PARTS: { key: keyof BoardProduct["parts"]; name: string; of: number; line: string }[] = [
    { key: "fit", name: "شبه اللي بيكسب عندك", of: 32, line: "مواصفاته وسعره قصاد اللي نجح واللي وقع من منتجاتك" },
    { key: "money", name: "بيسيب كام", of: 25, line: "بعد المورد والشحن والمرتجع والإعلان" },
    { key: "demand", name: "الطلب عليه", of: 18, line: "كام مورد بيبيعه، وبيرجع ينزل ولا لأ، وموسمه" },
    { key: "look", name: "شكله", of: 15, line: "ملفت ولا عادي، ومنتشر ولا جديد، وفيديوهه هيبان إزاي" },
    { key: "taste", name: "ذوقك", of: 10, line: "بيتعلّم من قراراتك: وافقت على إيه ورفضت إيه" },
];
function More({ p }: { p: BoardProduct }) {
    const q = encodeURIComponent(p.name), en = encodeURIComponent(p.en || p.name);
    const places = [
        { name: "أمازون", href: `https://www.amazon.eg/s?k=${q}` }, { name: "نون", href: `https://www.noon.com/egypt-ar/search/?q=${q}` }, { name: "جوميا", href: `https://www.jumia.com.eg/ar/catalog/?q=${q}` },
        { name: "إعلانات فيسبوك عنه", href: `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=EG&q=${q}` }, { name: "تيك توك", href: `https://www.tiktok.com/search?q=${en}` },
    ];
    return (
        <div className="divide-y border-y">
            <Fold title="شوفه في السوق">
                <p className="text-sm text-muted-foreground">بيتباع بكام، ومين بيعلن عنه دلوقتي:</p>
                <div className="mt-2 flex flex-wrap gap-2">{places.map(x => <a key={x.name} href={x.href} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-1 rounded-lg border px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">{x.name}<ArrowUpLeft className="h-3.5 w-3.5 opacity-60" /></a>)}</div>
            </Fold>
            <Fold title={`التقييم ${p.rating} جه منين`}>
                <ul className="space-y-3">
                    {PARTS.filter(x => p.parts[x.key] !== undefined).map(x => (
                        <li key={x.key}>
                            <p className="flex items-baseline justify-between gap-3 text-sm"><span className="font-medium">{x.name}</span><span className="tabular-nums"><b>{p.parts[x.key]}</b> <span className="text-muted-foreground">من {x.of}</span></span></p>
                            <span aria-hidden className="mt-1 flex h-1.5 rounded-full bg-muted"><span className="rounded-full bg-foreground/70" style={{ width: `${Math.min(100, (p.parts[x.key] ?? 0) / x.of * 100)}%` }} /></span>
                            <p className="mt-1 text-xs text-muted-foreground">{x.line}</p>
                        </li>
                    ))}
                </ul>
                {p.like && <p className="mt-4 text-sm leading-6">أقرب حاجة عندك: <b>{p.like.sku || p.like.name}</b>{p.like.price ? <> بـ <Num v={p.like.price} /> ج</> : null}{p.like.best > 0 ? <>، وأحسن شهر ليه كان <Num v={p.like.best} /> أوردر</> : null}.</p>}
            </Fold>
        </div>
    );
}
const Fold = ({ title, children }: { title: string; children: ReactNode }) => (
    <details className="group">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">{title}<ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" /></summary>
        <div className="pb-5 pt-1">{children}</div>
    </details>
);
