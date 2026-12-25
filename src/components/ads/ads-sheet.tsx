"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { addDays } from "@/lib/ads/credit";
import { cairoDayOf, type CampaignRow, type ProductRow, type Step } from "@/lib/ads/brain";
import { isKept, type Move } from "@/lib/ads/moves";
import { ActionLine, isLast } from "@/components/ads/ads-log";
import { MOVE_WORD, Num, OrderCost, Percent, ProfitBars, Word, about, counted, perOrder, productSay, profitOf, sayOf, sells, smallDay, toneOf } from "@/components/ads/ads-parts";
import type { AdsActs, AdsData } from "@/components/ads/use-ads";

/**
 * One campaign or product opened beside the page: the decision and why, where
 * it gains or loses against the rest of the store, its days, and its changes.
 */

export type Open = { kind: "campaign" | "product"; id: string } | null;
interface Props { data: AdsData; acts: AdsActs; moves: Move[]; now: number; old: boolean; setOpen: (o: Open) => void }

export function DetailsSheet({ open, ...p }: Props & { open: Open }) {
    const b = p.data.report;
    const campaign = open?.kind === "campaign" ? b.campaigns.find(c => c.id === open.id) : undefined;
    const product = open?.kind === "product" ? b.products.find(x => x.id === open.id) : undefined;
    return (
        <Sheet open={!!(campaign || product)} onOpenChange={o => { if (!o) p.setOpen(null); }}>
            <SheetContent side="left" dir="rtl" className="w-full gap-0 overflow-y-auto sm:max-w-xl [&>button]:left-4 [&>button]:right-auto">
                {campaign && <Campaign key={campaign.id} c={campaign} {...p} />}
                {product && <Product key={product.id} p={product} {...p} />}
            </SheetContent>
        </Sheet>
    );
}

const Part = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => (
    <section className="border-t px-6 py-6"><h3 className="font-semibold">{title}</h3>{note && <p className="mt-1 text-xs leading-5 text-muted-foreground">{note}</p>}<div className="mt-4">{children}</div></section>
);
const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div><dt className="text-xs text-muted-foreground">{name}</dt><dd className="mt-0.5 font-semibold">{children}</dd></div>;

// ------------------------------------------------------------------ a campaign

/** Each step's name, how it is written, and what to do when it is the weak one. */
const STEP: Record<Step["key"], { name: string; unit: "egp" | "pct" | "share"; weak: string }> = {
    cpm: { name: "سعر كل 1000 مشاهدة", unit: "egp", weak: "المشاهدة غالية عليه. وسّع الجمهور أو جرّب إعلان بيشد أكتر، ميتا بترخّص للإعلان اللي الناس بتتفاعل معاه." },
    ctr: { name: "اللي بيدوسوا على الإعلان", unit: "pct", weak: "الناس بتشوف الإعلان ومش بتدوس. غيّر أول 3 ثواني في الفيديو أو الصورة الأولى." },
    buy: { name: "اللي بيطلبوا من اللي داسوا", unit: "pct", weak: "الناس بتدوس ومش بتطلب. راجع صفحة المنتج: السعر والصور وسعر الشحن." },
    confirm: { name: "الأوردرات اللي بتتأكد", unit: "share", weak: "أوردرات كتير بتتلغي قبل الشحن. راجع أسباب الإلغاء، وهل الإعلان بيوعد بحاجة مش في المنتج." },
    deliver: { name: "اللي بيتسلّم من اللي اتشحن", unit: "share", weak: "بيترجع منه كتير. راجع جودة المنتج ووصفه، والمحافظات اللي بيرجع منها." },
    margin: { name: "ربح الأوردر المتسلّم", unit: "egp", weak: "ربح الأوردر قليل. زوّد السعر، أو قلّل التكلفة، أو اعرض قطعتين بسعر." },
};
const Value = ({ step, v }: { step: Step["key"]; v: number }) => (STEP[step].unit === "egp" ? <><Num v={v} /> ج</> : <Percent v={STEP[step].unit === "share" ? v * 100 : v} digits={STEP[step].unit === "share" ? 0 : 1} />);

function Campaign({ c, data, acts, moves, now, old, setOpen }: Props & { c: CampaignRow }) {
    const b = data.report, move = moves.find(m => m.campaign === c.id), kept = isKept(data.settings, c.id, now), say = sayOf(c, move, kept ? data.settings.keep[c.id] : undefined);
    const busy = acts.busy !== null;
    const [sums, since] = c.d7.orders >= 4 || c.d30.orders < 1.5 ? [c.d7, "آخر 7 أيام"] : [c.d30, "آخر 30 يوم"], each = perOrder(sums), left = Math.round(each.worth - each.cost);
    /** How this verdict turned out in the tests. */
    const [given = 0, lostAfter = 0] = b.test.verdicts[c.verdict] || [];
    const history = data.actions.filter(a => a.campaign_id === c.id), first = addDays(b.to, -(c.series.length - 1));
    const days = c.series.map(([spend, value, orders], i) => ({ d: addDays(first, i), spend, value, orders }));
    const marks = new Set(history.map(a => cairoDayOf(Date.parse(a.at))));
    const weak = [...c.steps].sort((x, y) => x.effect - y.effect)[0], most = Math.max(1, ...c.steps.map(s => Math.abs(s.effect)));
    const ads = c.ads.filter(a => a.spend > 0).sort((x, y) => y.spend - x.spend);
    const lasted = c.age >= 60 ? `${Math.round(c.age / 30)} شهور` : counted(Math.max(1, c.age), "يوم", "يومين", "أيام");

    return (
        <>
            <SheetHeader className="gap-1 px-6 pb-5 pt-6 pe-14">
                <SheetTitle className="text-lg leading-snug"><bdi>{sells(b, c)}</bdi></SheetTitle>
                <SheetDescription className="text-xs"><bdi dir="ltr">{c.name}</bdi></SheetDescription>
                <p className="mt-1 text-sm text-muted-foreground">{c.active ? <>شغال من {lasted}{c.budget !== null && <>، ميزانيته <Num v={c.budget} /> ج في اليوم</>}</> : "واقف دلوقتي"}</p>
            </SheetHeader>

            <section className="border-t bg-muted/40 px-6 py-6">
                <p className="text-xl font-semibold"><Word say={say} />{move && move.kind !== "pause" && <span className="ms-2 text-base font-medium">من <Num v={move.from} /> لـ <Num v={move.to} /> ج في اليوم</span>}</p>
                <p className="mt-2 max-w-[60ch] text-sm leading-6">
                    {say.line}. {sums.orders >= 1.5 && <>في {since} كل أوردر {left >= 0 ? "كسّبك" : "خسّرك"} <Num v={Math.abs(left)} /> ج بعد إعلاناته.{" "}</>}
                    {move && <>التعديل ده متوقع يفرق <Num v={about(7 * move.gain)} /> ج في الأسبوع.</>}
                </p>
                {move && given >= 10 && <p className="mt-1 max-w-[60ch] text-sm leading-6 text-muted-foreground">في التجربة على أيامك قال نفس الكلام <Num v={given} /> مرة، والكامبين {move.kind === "grow" ? "كسب" : "خسر"} في الأسبوع اللي بعده <Num v={move.kind === "grow" ? given - lostAfter : lostAfter} /> مرة منهم.</p>}
                <div className="mt-4"><OrderCost sums={sums} max={Math.max(each.cost, each.worth) * 1.15} /></div>
                {data.manager && c.active && (
                    <div className="mt-5 flex flex-wrap gap-2">
                        {move && <Button size="sm" disabled={busy || old} onClick={() => acts.apply([c.id])}>{acts.busy === `move:${c.id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{MOVE_WORD[move.kind]}{move.kind === "pause" ? "ه دلوقتي" : "ه"}</Button>}
                        {kept
                            ? <Button size="sm" variant="outline" className="bg-background" disabled={busy} onClick={() => acts.aside(c.id, "back")}>رجّعه تحت المتابعة</Button>
                            : <>
                                <Button size="sm" variant="outline" className="bg-background" disabled={busy} onClick={() => acts.aside(c.id, "week")}>سيبه أسبوع</Button>
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => acts.aside(c.id, "always")}>محدش يلمسه خالص</Button>
                            </>}
                    </div>
                )}
            </section>

            <Part title="اللي حصل">
                <dl className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))] gap-x-4 gap-y-2 text-sm">
                    <dt className="col-start-2 text-xs text-muted-foreground">الصرف</dt><dt className="text-xs text-muted-foreground">الأوردرات</dt><dt className="text-xs text-muted-foreground">المكسب</dt>
                    {([["آخر 7 أيام", c.d7], ["آخر 30 يوم", c.d30]] as const).map(([label, s]) => [
                        <dt key={label} className="text-muted-foreground">{label}</dt>, <dd key={`${label}s`}><Num v={s.spend} /></dd>, <dd key={`${label}o`}><Num v={s.orders} /></dd>,
                        <dd key={`${label}p`}><Num v={profitOf(s)} className={cn("font-semibold", toneOf(profitOf(s)))} /></dd>,
                    ])}
                </dl>
                <div className="mt-14"><ProfitBars days={days} height={110} marks={marks} /></div>
                {marks.size > 0 && <p className="mt-2 text-xs text-muted-foreground">النقطة تحت العمود يوم ميزانيته اتغيرت.</p>}
            </Part>

            {c.steps.length > 0 && (
                <Part title="بيكسب وبيخسر فين" note="كل خطوة مقارنة بمتوسط كامبينات المتجر، وفرقها كام جنيه في الأوردر الواحد.">
                    {weak && weak.effect <= -5 && <p className="mb-4 rounded-lg bg-muted px-3.5 py-3 text-sm leading-6"><span className="font-medium">أضعف حاجة فيه: {STEP[weak.key].name}.</span> {STEP[weak.key].weak}</p>}
                    <ul className="space-y-3.5">
                        {c.steps.map(s => (
                            <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_7rem_3.5rem] items-center gap-x-3 text-sm">
                                <span className="min-w-0"><span className="block">{STEP[s.key].name}</span><span className="block text-xs text-muted-foreground"><Value step={s.key} v={s.own} />، والمتوسط <Value step={s.key} v={s.store} /></span></span>
                                <span dir="ltr" aria-hidden className="relative h-2"><span className="absolute inset-y-0 left-1/2 w-px -translate-y-1 bg-border [height:calc(100%+0.5rem)]" />
                                    <span className={cn("absolute inset-y-0", s.effect >= 0 ? "left-1/2 rounded-r-full bg-gain" : "right-1/2 rounded-l-full bg-loss")} style={{ width: `${(Math.abs(s.effect) / most) * 50}%` }} /></span>
                                <Num v={s.effect} sign className="font-semibold" />
                            </li>
                        ))}
                    </ul>
                </Part>
            )}

            {ads.length > 0 && (
                <Part title="إعلاناته في آخر 14 يوم" note={c.tagged !== null && c.tagged < 0.35 ? "الأوردرات هنا بأرقام ميتا، لأن لينك التتبع مش محطوط في الإعلانات دي." : undefined}>
                    <ul className="divide-y text-sm">
                        {ads.slice(0, 8).map(a => {
                            const got = c.chat ? a.conversations : a.purchases;
                            return (
                                <li key={a.id} className={cn("py-2.5 first:pt-0", !a.active && "opacity-60")}>
                                    <p dir="ltr" className="truncate text-right">{a.name}</p>
                                    <p className="mt-0.5 text-xs text-muted-foreground">صرف <Num v={a.spend} /> ج، {got < 1 ? c.chat ? "ومجابش محادثات" : "وميتا بتقول مجابش أوردرات" : <>وميتا بتقول {c.chat ? counted(got, "محادثة", "محادثتين", "محادثات") : counted(got, "أوردر", "أوردرين", "أوردرات")}، يعني <Num v={a.spend / got} /> ج {c.chat ? "للمحادثة" : "للأوردر"}</>}{!a.active && "، واقف"}</p>
                                </li>
                            );
                        })}
                    </ul>
                </Part>
            )}

            {history.length > 0 && <Part title="تعديلاته"><ul className="border-b">{history.map(a => <ActionLine key={a.id} a={a} data={data} acts={acts} last={isLast(data.actions, a)} />)}</ul></Part>}
            {c.product && b.products.some(p => p.id === c.product) && <div className="border-t px-6 py-5"><Button variant="outline" size="sm" onClick={() => setOpen({ kind: "product", id: c.product! })}>المنتج ده في كل الكامبينات</Button></div>}
        </>
    );
}

// ------------------------------------------------------------------ a product

function Product({ p, data, moves, now, setOpen }: Props & { p: ProductRow }) {
    const b = data.report, say = productSay(p), month = profitOf(p.d30), { cost, worth } = perOrder(p.d30);
    const weeks = p.weeks.map(([orders, spend, value], i) => ({ d: addDays(b.to, -7 * (5 - i) - 6), orders, spend, value }));
    const selling = p.campaigns.map(id => b.campaigns.find(c => c.id === id)).filter((c): c is CampaignRow => !!c);
    return (
        <>
            <SheetHeader className="gap-1 px-6 pb-5 pt-6 pe-14">
                <SheetTitle className="text-lg leading-snug"><bdi>{p.name}</bdi></SheetTitle>
                <SheetDescription>{p.sku && <bdi dir="ltr">{p.sku}</bdi>}{p.price !== null && <>{p.sku && "، "}بيعه <Num v={p.price} /> ج</>}{p.cost !== null && <>، تكلفته <Num v={p.cost} /> ج</>}</SheetDescription>
            </SheetHeader>
            <section className="border-t bg-muted/40 px-6 py-6">
                <p className="text-xl font-semibold"><Word say={say} /></p>
                <p className="mt-2 max-w-[60ch] text-sm leading-6">{say.line}. في 30 يوم {month >= 0 ? "كسب" : "خسر"} <Num v={Math.abs(month)} /> ج بعد إعلاناته: {p.d30.orders >= 1 ? <><Num v={p.d30.orders} /> أوردر وصرف <Num v={p.d30.spend} /> ج</> : <>صرف <Num v={p.d30.spend} /> ج من غير أوردرات</>}{p.catalog > 0 && <>، منهم <Num v={p.catalog} /> ج نصيبه من الكتالوج</>}.</p>
                <div className="mt-4"><OrderCost sums={p.d30} max={Math.max(cost, worth) * 1.15} /></div>
            </section>
            {weeks.length > 0 && (
                <Part title="مكسبه أسبوع بأسبوع" note="آخر 6 أسابيع، بعد الإعلانات. آخر أسبوع لسه فيه أوردرات في السكة.">
                    <ul className="space-y-3">
                        {weeks.map((w, i) => { const v = w.value - w.spend, most = Math.max(1, ...weeks.map(x => Math.abs(x.value - x.spend))); return (
                            <li key={w.d} className="grid grid-cols-[6rem_minmax(0,1fr)_4rem] items-center gap-x-3 text-sm">
                                <span className="text-xs text-muted-foreground">من {smallDay(w.d)}</span>
                                <span className="min-w-0"><span dir="ltr" aria-hidden className="relative block h-2"><span className="absolute left-1/2 top-[-0.25rem] h-4 w-px bg-border" /><span className={cn("absolute inset-y-0", v >= 0 ? "left-1/2 rounded-r-full bg-gain" : "right-1/2 rounded-l-full bg-loss")} style={{ width: `${(Math.abs(v) / most) * 50}%` }} /></span>
                                    <span className="mt-1 block text-xs text-muted-foreground"><Num v={w.orders} /> أوردر، صرف <Num v={w.spend} />{p.weeks[i][3] > 0 && <>، تسليم <Percent v={p.weeks[i][3] * 100} /></>}</span></span>
                                <Num v={v} sign className={cn("font-semibold", toneOf(v))} />
                            </li>
                        ); })}
                    </ul>
                </Part>
            )}
            <Part title="من الطلب للتسليم" note={p.ended < 20 ? "أوردراته اللي خلصت قليلة، فالنسب دي متقرّبة من متوسط المتجر." : undefined}>
                <dl className="grid grid-cols-3 gap-4 text-sm">
                    <Fact name="بيتأكد"><Percent v={p.rates.confirm * 100} /></Fact>
                    <Fact name="بيتسلّم من اللي اتشحن"><Percent v={p.rates.deliver * 100} /></Fact>
                    <Fact name="ربح الأوردر المتسلّم"><Num v={p.rates.margin} /> ج</Fact>
                </dl>
                <p className="mt-3 text-xs text-muted-foreground">في المتجر كله الأسبوع ده: <Percent v={b.rates.confirm * 100} /> و <Percent v={b.rates.deliver * 100} /> و <Num v={b.rates.margin} /> ج.</p>
            </Part>
            <Part title="الكامبينات اللي بتبيعه">
                {!selling.length ? <p className="text-sm text-muted-foreground">مفيش كامبين شغال ليه لوحده{p.catalog > 0 && "، بس بيظهر في إعلانات الكتالوج"}.</p> : (
                    <ul className="divide-y">
                        {selling.map(c => { const s = sayOf(c, moves.find(m => m.campaign === c.id), isKept(data.settings, c.id, now) ? data.settings.keep[c.id] : undefined); return (
                            <li key={c.id}><button type="button" onClick={() => setOpen({ kind: "campaign", id: c.id })} className="flex w-full items-center justify-between gap-4 rounded py-3 text-start text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring">
                                <span className="min-w-0"><span dir="ltr" className="block truncate text-right">{c.name}</span><span className="block text-xs text-muted-foreground">آخر 7 أيام: صرف <Num v={c.d7.spend} />، <Num v={profitOf(c.d7)} sign className={toneOf(profitOf(c.d7))} /> ج</span></span><Word say={s} className="shrink-0" />
                            </button></li>
                        ); })}
                    </ul>
                )}
            </Part>
            <div className="border-t px-6 py-5"><Button variant="outline" size="sm" asChild><Link href={`/products/${p.id}`}>افتح صفحة المنتج</Link></Button></div>
        </>
    );
}
