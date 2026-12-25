"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Check, Copy, Loader2, RefreshCw, TriangleAlert, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cairoDayOf, type Brain, type Task } from "@/lib/ads/brain";
import { isKept, type Move } from "@/lib/ads/moves";
import { AutopilotPanel } from "@/components/ads/ads-autopilot";
import { ChangeLog } from "@/components/ads/ads-log";
import { Num, Percent, ProfitBars, about, counted, longDay, orders, productCodeOf, productTitle, profitOf, smallDay, whenOf } from "@/components/ads/ads-parts";
import { DetailsSheet, type Open } from "@/components/ads/ads-sheet";
import { AdsTable } from "@/components/ads/ads-table";
import type { AdsActs, AdsData } from "@/components/ads/use-ads";

/**
 * The Ads page, top to bottom in the order the questions come: did the ads
 * earn or lose, what should change, what only a person can do, each campaign
 * and product, what was changed, and how far to trust all this.
 */
export function AdsBoard({ data, acts, now }: { data: AdsData; acts: AdsActs; now: number }) {
    const { report: b } = data;
    const [open, setOpen] = useState<Open>(null);
    /** What the report asks for, less what was done or put aside since. */
    const moves = useMemo<Move[]>(() => {
        const touched = new Set(data.actions.filter(a => a.at >= data.madeAt).map(a => a.campaign_id));
        return b.moves.filter(m => !touched.has(m.campaign) && !isKept(data.settings, m.campaign, now)).sort((x, y) => y.gain - x.gain);
    }, [b, data, now]);
    const old = data.day !== cairoDayOf(now);

    return (
        <div dir="rtl" className="space-y-12">
            <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">الإعلانات</h1>
                    <p className="mt-1 text-sm text-muted-foreground">الأرقام لحد آخر يوم {longDay(b.to)}. اتحسبت {whenOf(data.madeAt)}.</p>
                </div>
                <div className="flex items-center gap-2">
                    <Button variant="outline" onClick={() => acts.refresh()} disabled={acts.busy !== null}>
                        {acts.busy === "refresh" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{acts.busy === "refresh" ? "بيسحب من ميتا" : "حدّث الأرقام"}
                    </Button>
                    <Button variant="ghost" asChild><Link href="/ads/tools"><Wrench className="h-4 w-4" />الأدوات</Link></Button>
                </div>
            </header>

            {old && (
                <p className="!mt-6 flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />الأرقام دي مش بتاعة النهارده. بتتحدّث لوحدها كل يوم الساعة 6 الصبح، أو دوس «حدّث الأرقام» دلوقتي. لحد ما تتحدّث مفيش تعديل هيتنفّذ.
                </p>
            )}

            <Result b={b} couriers={data.couriers} />
            <AutopilotPanel data={data} moves={moves} acts={acts} old={old} onOpen={id => setOpen({ kind: "campaign", id })} />
            <Tasks b={b} onOpen={setOpen} />
            <AdsTable data={data} moves={moves} now={now} onOpen={setOpen} />
            <ChangeLog data={data} acts={acts} onOpen={id => setOpen({ kind: "campaign", id })} />
            <Trust b={b} />

            <DetailsSheet open={open} setOpen={setOpen} data={data} acts={acts} moves={moves} now={now} old={old} />
        </div>
    );
}

// ------------------------------------------------------------------ did the ads earn or lose

function Result({ b, couriers }: { b: Brain; couriers: AdsData["couriers"] }) {
    const profit = profitOf(b.week), was = profitOf(b.before), diff = profit - was, open = b.days.slice(-7).reduce((a, d) => a + d.open, 0);
    const of100 = (r: Brain["rates"]) => Math.round(r.confirm * r.deliver * 100);
    const per = (s: Brain["before"]) => (s.orders ? s.spend / s.orders : 0);
    const reasons = ([
        { v: b.why.delivery, text: of100(b.rates) === of100(b.ratesBefore) ? "التأكيد والتسليم" : <>من كل 100 أوردر بيتسلّم <Num v={of100(b.rates)} /> بدل <Num v={of100(b.ratesBefore)} /></> },
        { v: b.why.volume, text: <><Num v={b.week.orders} /> أوردر بدل <Num v={b.before.orders} /></> },
        { v: b.why.margin, text: <>ربح الأوردر المتسلّم <Num v={b.rates.margin} /> ج بدل <Num v={b.ratesBefore.margin} /></> },
        { v: b.why.cost, text: <>إعلانات كل أوردر <Num v={per(b.week)} /> ج بدل <Num v={per(b.before)} /></> },
    ] as { v: number; text: ReactNode }[]).sort((x, y) => Math.abs(y.v) - Math.abs(x.v));
    const most = Math.max(1, ...reasons.map(r => Math.abs(r.v)));
    const side = (v: number) => <>{v < 0 && "خسارة "}<Num v={about(Math.abs(v))} /></>;

    return (
        <section aria-label="النتيجة" className="!mt-8">
            <h2 className="max-w-[24ch] text-3xl font-bold leading-snug sm:max-w-none sm:text-4xl sm:leading-snug">
                الإعلانات {profit >= 0 ? "كسّبتك" : "خسّرتك"} <Num v={Math.abs(profit)} /> جنيه في آخر 7 أيام
            </h2>
            <p className="mt-3 max-w-[75ch] leading-7 text-muted-foreground">
                {open > 0 && <>فيه {orders(open)} لسه في السكة، فالرقم النهائي ممكن يطلع بين {side(b.week.low)} و{side(b.week.high)} ج. </>}
                ده بعد الإعلانات والبضاعة والشحن والمرتجع والتغليف، وقبل المرتبات والإيجار.
            </p>
            <div className="mt-8 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
                <div>
                    <div className="mb-10 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <h3 className="font-semibold">آخر 30 يوم: {profitOf(b.month) >= 0 ? "مكسب" : "خسارة"} <Num v={Math.abs(profitOf(b.month))} /> ج</h3>
                        <p className="text-xs text-muted-foreground">العمود الباهت يوم لسه أوردراته في السكة</p>
                    </div>
                    <ProfitBars days={b.days} height={170} />
                </div>
                <div>
                    <h3 className="font-semibold">{Math.abs(diff) < 100 ? "زي الأسبوع اللي قبله تقريباً" : <>{diff > 0 ? "أحسن" : "أقل"} من الأسبوع اللي قبله بـ <Num v={about(Math.abs(diff))} /> ج</>}</h3>
                    <ul className="mt-4 space-y-4">
                        {reasons.map((r, i) => (
                            <li key={i} className="space-y-1.5 text-sm">
                                <p className="flex items-baseline justify-between gap-3"><span>{r.text}</span><Num v={about(r.v * 7)} sign className="font-semibold" /></p>
                                <span className="flex h-1.5 rounded-full bg-muted"><span className={cn("rounded-full", r.v >= 0 ? "bg-gain" : "bg-loss")} style={{ width: `${(Math.abs(r.v) / most) * 100}%` }} /></span>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
            {b.silent.length > 0 && (
                <p className="mt-8 text-sm text-muted-foreground">
                    {b.silent.map(s => `${couriers.find(c => c.id === s.courier)?.name || "شركة شحن"} (${orders(s.parcels)})`).join("، ")}: حالات الأوردرات دي مش بتوصلنا، فمحسوبة كأنها لسه في السكة. حدّث حالاتها عشان الرقم يبقى أدق.
                </p>
            )}
        </section>
    );
}

// ------------------------------------------------------------------ what only a person can do

const TAGS = "utm_source={{site_source_name}}&utm_campaign={{ad.id}}";

function Tasks({ b, onOpen }: { b: Brain; onOpen: (o: Open) => void }) {
    if (!b.tasks.length) return null;
    const named = (id: string) => { const code = productCodeOf(b, id); return code ? <bdi dir="ltr">{code}</bdi> : <bdi>{productTitle(b, id) || "منتج"}</bdi>; };
    const product = (id: string): Open => ({ kind: "product", id });
    const say = (t: Task): { key: string; title: ReactNode; text: ReactNode; act: ReactNode } => {
        switch (t.kind) {
            case "cost": return {
                key: `cost-${t.product}`, title: <>صلّح تكلفة {named(t.product)}</>,
                text: <>مكتوب عليه إن بيعه <Num v={t.price} /> ج وتكلفته <Num v={t.cost} /> ج، يعني بيطلع خسران في كل الحسابات. لحد ما تتصلّح محدش هيلمس ميزانيته.</>,
                act: <Button size="sm" variant="outline" asChild><Link href={`/products/${t.product}`}>افتح المنتج</Link></Button>,
            };
            case "tags": return {
                key: "tags", title: <>حط لينك التتبع في {counted(t.campaigns.length, "كامبين", "كامبينين", "كامبينات")}</>,
                text: <>
                    <Num v={t.purchases} /> أوردر جم منهم في 30 يوم ومش عارفين كل أوردر جه من أنهي إعلان، فبنقسّمهم بالتقريب. افتح الإعلان على ميتا، وفي خانة URL parameters حط السطر ده:
                    <code dir="ltr" className="mt-2 block overflow-x-auto rounded-md bg-muted px-3 py-2 text-left text-xs text-foreground">{TAGS}</code>
                    <span className="mt-2 block" dir="ltr">{t.campaigns.map(c => <button key={c.id} type="button" onClick={() => onOpen({ kind: "campaign", id: c.id })} className="me-4 inline-block max-w-full truncate rounded text-xs underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{c.name}</button>)}</span>
                </>,
                act: <CopyTags />,
            };
            case "price": return {
                key: `price-${t.product}`, title: <>سعر {named(t.product)} مش مغطي إعلاناته</>,
                text: <>الأوردر بيكلّف إعلانات <Num v={t.cost} /> ج وبيجيب <Num v={t.worth} /> ج، فبيخسّرك حوالي <Num v={about(7 * Math.abs(t.perDay))} /> ج في الأسبوع. محتاج زيادة <Num v={t.raise} /> ج في السعر (أو نفس الرقم أقل في التكلفة) عشان يكسب، لو الطلب عليه فضل زي ما هو.</>,
                act: <Button size="sm" variant="outline" onClick={() => onOpen(product(t.product))}>التفاصيل</Button>,
            };
            case "delivery": return {
                key: `delivery-${t.product}`, title: <>{named(t.product)} بيترجع كتير</>,
                text: <>بيتسلّم منه <Percent v={t.deliver * 100} /> بس، والمتجر كله <Percent v={t.store * 100} />. الفرق بيكلّفك حوالي <Num v={about(7 * Math.abs(t.perDay))} /> ج في الأسبوع. راجع صور المنتج ووصفه، واسأل العملاء اللي رفضوه عن السبب.</>,
                act: <Button size="sm" variant="outline" onClick={() => onOpen(product(t.product))}>التفاصيل</Button>,
            };
            case "fresh": return {
                key: `fresh-${t.campaign}`, title: <>جهّز فيديو جديد لـ <bdi dir="ltr">{b.campaigns.find(c => c.id === t.campaign)?.name}</bdi></>,
                text: <>الكامبين كسبان، بس الشخص الواحد شافه <bdi dir="ltr">{t.frequency.toFixed(1)}</bdi> مرة في آخر 4 أيام، واللي بيدوسوا عليه نزلوا من <Percent v={t.before} digits={1} /> لـ <Percent v={t.now} digits={1} />.</>,
                act: <Button size="sm" variant="outline" onClick={() => onOpen({ kind: "campaign", id: t.campaign })}>التفاصيل</Button>,
            };
        }
    };
    return (
        <section aria-labelledby="ads-tasks">
            <h2 id="ads-tasks" className="text-xl font-semibold">محتاج إيدك انت</h2>
            <p className="mt-1 text-sm text-muted-foreground">حاجات مينفعش تتعمل لوحدها، مترتبة بالأهم.</p>
            <ol className="mt-4 divide-y border-y">
                {b.tasks.map(t => { const s = say(t); return (
                    <li key={s.key} className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 py-5">
                        <div className="min-w-0 flex-1 basis-80"><h3 className="font-medium">{s.title}</h3><div className="mt-1 max-w-[75ch] text-sm leading-6 text-muted-foreground">{s.text}</div></div>
                        {s.act}
                    </li>
                ); })}
            </ol>
        </section>
    );
}

function CopyTags() {
    const [done, setDone] = useState(false);
    return (
        <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(TAGS).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); }).catch(() => {})}>
            {done ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{done ? "اتنسخ" : "انسخ السطر"}
        </Button>
    );
}

// ------------------------------------------------------------------ how far to trust it

function Trust({ b }: { b: Brain }) {
    const t = b.test, [lost = 0, lostTrue = 0] = t.verdicts.losing || [], [won = 0, wonLost = 0] = t.verdicts.winner || [];
    if (!t.moves.asked && !t.forecast.days) return null;
    const facts: { big: ReactNode; text: ReactNode }[] = [
        ...(t.moves.asked ? [{ big: <Percent v={(t.moves.right / t.moves.asked) * 100} />, text: <>من التعديلات اللي كان هيطلبها طلعت صح: <Num v={t.moves.right} /> من <Num v={t.moves.asked} />.</> }] : []),
        ...(t.forecast.days ? [{ big: <Percent v={t.forecast.error * 100} />, text: <>متوسط الغلط لما بيتوقع الأوردرات اللي في السكة هتجيب كام.</> }] : []),
        ...(lost >= 5 ? [{ big: <><Num v={lostTrue} /> من <Num v={lost} /></>, text: <>كامبين قال عليهم «بيخسروا» خسروا فعلاً في الأسبوع اللي بعده.{won >= 5 && <> واللي قال عليهم كسبانين، <Num v={won - wonLost} /> من <Num v={won} /> كسبوا.</>}</> }] : []),
    ];
    return (
        <section aria-labelledby="ads-trust" className="rounded-2xl bg-muted/50 px-6 py-7">
            <h2 id="ads-trust" className="text-xl font-semibold">تعتمد عليه قد إيه؟</h2>
            <p className="mt-1 max-w-[75ch] text-sm leading-6 text-muted-foreground">كل يوم بيراجع نفسه: بيرجع لكل يوم من {smallDay(t.from)} لـ {smallDay(t.to)}، يقرر من غير ما يشوف اللي حصل بعده، ويقارن قراره بالحقيقة.</p>
            <dl className="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-3">
                {facts.map((f, i) => <div key={i} className="flex flex-col-reverse justify-end gap-1"><dt className="text-sm leading-6 text-muted-foreground">{f.text}</dt><dd className="text-2xl font-semibold">{f.big}</dd></div>)}
            </dl>
            <p className="mt-6 max-w-[75ch] text-sm leading-6 text-muted-foreground">
                لو الغلط زاد أو التعديلات الصح قلّت عن 60%، بيبطّل يغيّر لوحده ويسألك الأول. وتوقع الأسبوع الجاي أصعب من كده: بيفرق حوالي <Num v={about(7 * t.next.error)} /> ج في المتوسط.
            </p>
        </section>
    );
}
