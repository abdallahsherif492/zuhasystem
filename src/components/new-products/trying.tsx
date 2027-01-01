"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowUpLeft, Check, ChevronDown, Loader2, PackagePlus, Rocket, PenLine, Undo2 } from "lucide-react";
import { Num } from "@/components/ads/ads-parts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { aboutText, STEPS, testPlan, verdictOf, type Board, type BoardProduct } from "@/lib/finder/board";
import { moneyOf } from "@/lib/finder/rate";
import { ForGroup } from "./product-view";
import { ago, CopyButton, Empty, Picture, VerdictWord } from "./parts";
import type { BoardActs } from "./use-board";

/** «بنجرّبها»: each one's next step, the words ready to sell it with, how to test it, and what the test says. */
export function Trying({ board, acts, writing }: { board: Board; acts: BoardActs; writing: string[] }) {
    const [open, setOpen] = useState<string | null>(() => board.trying[0]?.id ?? null);
    if (!board.trying.length) return <Empty title="لسه ماختارتش حاجة تجرّبها"><p>لما تدوس «نجرّبه» على منتج، هتلاقي هنا خطواته لحد الإعلان، ووصفه وكلام إعلانه جاهزين، ونتيجة التجربة بالأرقام.</p></Empty>;
    return <ul className="divide-y border-y">{board.trying.map(p => <Trial key={p.id} p={p} board={board} acts={acts} open={open === p.id} toggle={() => setOpen(o => o === p.id ? null : p.id)} busy={writing.includes(p.id)} />)}</ul>;
}

function Trial({ p, board, acts, open, toggle, busy }: { p: BoardProduct; board: Board; acts: BoardActs; open: boolean; toggle: () => void; busy: boolean }) {
    const money = p.price && p.cost ? moneyOf(p.price, p.cost, board.facts) : null, made = p.status === "made", done = new Set([...p.steps, ...(made ? ["store"] : [])]);
    const next = STEPS.find(s => !done.has(s.key)), v = p.trial && money && (p.trial.incoming > 0 || p.trial.spend) ? verdictOf(p.trial, money) : null;
    const flip = (key: string) => acts.steps(p, done.has(key) ? p.steps.filter(s => s !== key) : [...p.steps, key]);
    return (
        <li>
            <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-4 py-4 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Picture src={p.photos[0]} alt="" className="h-16 w-16 shrink-0 rounded-xl border bg-white" />
                <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{p.name}{p.kit && <span className="ms-2 text-sm font-normal text-muted-foreground"><bdi>{p.kit.code}</bdi></span>}</span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">{v ? <><VerdictWord v={v} />، {v.line}</> : next ? <>الخطوة الجاية: <b className="font-semibold text-foreground">{next.title}</b></> : "مستنيين نتيجة الإعلان"}</span>
                </span>
                <span className="hidden shrink-0 items-center gap-1 sm:flex" aria-label={`${done.size} من ${STEPS.length} خطوات`}>{STEPS.map(s => <span key={s.key} className={cn("h-1.5 w-6 rounded-full", done.has(s.key) ? "bg-gain" : "bg-foreground/15")} />)}</span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
            </button>
            {open && (
                <div className="grid gap-x-10 gap-y-8 pb-8 pt-2 lg:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
                    <div className="space-y-8">
                        <Block title="الخطوات">
                            <ol className="space-y-1">
                                {STEPS.map(s => {
                                    const ok = done.has(s.key);
                                    return (
                                        <li key={s.key}>
                                            <button type="button" role="checkbox" aria-checked={ok} disabled={s.key === "store" && made} onClick={() => flip(s.key)} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-start outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:hover:bg-transparent">
                                                <span aria-hidden className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2", ok ? "border-gain bg-gain text-white" : "border-foreground/25")}>{ok && <Check className="h-3.5 w-3.5" strokeWidth={3} />}</span>
                                                <span><span className={cn("block font-medium", ok && "text-muted-foreground")}>{s.title}</span>{!ok && <span className="block text-xs text-muted-foreground">{s.hint}</span>}</span>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ol>
                            <div className="mt-3 flex flex-wrap gap-2">
                                {made ? <Button variant="outline" asChild><Link href={`/products/${p.madeProductId}`}>افتحه في المنتجات</Link></Button>
                                    : <><Button asChild><Link href={`/assistant?p=${p.id}`}><Rocket className="h-4 w-4" />ابدأ إطلاقه</Link></Button><Button variant="outline" asChild><Link href={`/products/new?from=${p.id}`}><PackagePlus className="h-4 w-4" />ضيفه للمنتجات بس</Link></Button></>}
                                {p.offers[0] && <Button variant="outline" asChild><a href={p.offers[0].url} target="_blank" rel="noreferrer">بوست {p.offers[0].vendor}<ArrowUpLeft className="h-3.5 w-3.5" /></a></Button>}
                                {!made && <Button variant="ghost" onClick={() => void acts.decide(p, { status: "new" })}><Undo2 className="h-4 w-4" />مش هجرّبه</Button>}
                            </div>
                        </Block>
                        {money && <Test p={p} v={v} plan={testPlan(money)} />}
                    </div>
                    <div className="space-y-6"><ForGroup p={p} price={p.price} acts={acts} /><Words p={p} busy={busy} write={() => void acts.kit(p.id)} /></div>
                </div>
            )}
        </li>
    );
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => <section><h3 className="mb-2 font-semibold">{title}</h3>{children}</section>;

function Test({ p, v, plan }: { p: BoardProduct; v: ReturnType<typeof verdictOf> | null; plan: ReturnType<typeof testPlan> }) {
    const t = p.trial;
    return (
        <Block title={v ? "نتيجة التجربة" : "إعلان الاختبار"}>
            {v && t && (
                <div className="mb-4 space-y-3">
                    <p className="text-lg"><VerdictWord v={v} /></p><p className="text-sm text-muted-foreground">{v.line}</p>
                    <dl className="grid grid-cols-4 gap-2 text-sm">
                        {([["دخلوا", t.incoming], ["اتأكدوا", t.confirmed], ["اتسلّموا", t.delivered], ["رجعوا", t.returned]] as const).map(([k, n]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="text-lg font-bold"><Num v={n} /></dd></div>)}
                    </dl>
                </div>
            )}
            <ul className="space-y-1.5 text-sm leading-6">
                <li>ميزانية <b><Num v={plan.daily} /> ج</b> في اليوم، {plan.days} أيام.</li>
                <li>وقّفه لو صرف <b><Num v={plan.stopAt} /> ج</b> من غير ولا أوردر.</li>
                <li>كمّل لو الأوردر في مدير الإعلانات بـ <b><Num v={plan.keepUnder} /> ج</b> أو أقل.</li>
            </ul>
        </Block>
    );
}

/** The words, written the moment it was chosen: the store's page, three openings for the ad, and what to sell it with. */
function Words({ p, busy, write }: { p: BoardProduct; busy: boolean; write: () => void }) {
    const k = p.kit;
    if (!k) return (
        <Block title="الكلام الجاهز">
            {busy ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />بيكتب الوصف وكلام الإعلان، ثواني</p>
                : <><p className="text-sm text-muted-foreground">الاسم والكود والوصف و3 بدايات للإعلان.</p><Button variant="outline" className="mt-3" onClick={write}><PenLine className="h-4 w-4" />اكتبه</Button></>}
        </Block>
    );
    return (
        <Block title="الكلام الجاهز">
            <div className="rounded-xl bg-muted/50 p-4">
                <p className="whitespace-pre-line text-sm leading-7">{aboutText(k)}</p>
                <div className="mt-3 flex flex-wrap gap-1 border-t pt-2"><CopyButton text={aboutText(k)}>انسخ الوصف</CopyButton></div>
            </div>
            <h4 className="mt-5 text-sm font-semibold text-muted-foreground">بدايات للإعلان</h4>
            <ul className="mt-1 divide-y">{k.hooks.map(h => <li key={h} className="flex items-center justify-between gap-3 py-2 text-sm leading-6"><span>«{h}»</span><CopyButton text={h}>انسخ</CopyButton></li>)}</ul>
            {k.pair && <p className="mt-4 text-sm leading-6">بِعه مع <b><bdi dir="ltr">{k.pair}</bdi></b>: {k.pair_why}</p>}
            <p className="mt-4 text-xs text-muted-foreground">اخترته {p.statusAt ? ago(p.statusAt) : ""}. راجع الكلام على العينة قبل ما تنشره.</p>
        </Block>
    );
}
