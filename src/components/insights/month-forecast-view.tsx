"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase, fetchAll } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { cairoDate, cairoDayStart } from "@/lib/cairo-day";
import { addMonths, forecastMonth, historyFrom, monthBounds, RECENT_DAYS, type FExpense, type FOrder, type Forecast, type Range } from "@/lib/insights/month-forecast";

/**
 * «التوقّع» on Actual Returns (lib/insights/month-forecast.ts). Today's month:
 * the confirmed orders and the revenue it will end at, and the profit, step
 * by step (confirmed → collected → variable costs → fixed costs). A month
 * that is over: only its orders still on their way, at their chances.
 */

const COLS = "status, created_at, confirmed_at, cancelled_at, total_amount, total_cost, actual_shipping_cost, shipping_cost, order_type";
const egp = (n: number) => `${n < 0 ? "−" : ""}${Math.abs(Math.round(n)).toLocaleString("en-US")} ج`;
const int = (n: number) => Math.round(n).toLocaleString("en-US");
const pct = (p: number) => `${Math.round(p * 1000) / 10}%`;
export const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export const monthLabel = (ym: string) => `${MONTHS_AR[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** The month's forecast, from the database (also the planner's starting point). */
export async function loadForecast(businessId: string, month: string): Promise<Forecast> {
    const now = Date.now();
    const today = cairoDate();
    const { first, nextFirst } = monthBounds(month);
    const spendFrom = [first, cairoDate(new Date(Date.parse(cairoDayStart(today)) - (RECENT_DAYS + 1) * 86_400_000))].sort()[0];
    const [orders, expenses, spend] = await Promise.all([
        // The month's orders and the rates' (the 3 months before), in one go.
        fetchAll<FOrder>((from, to) => supabase.from("orders").select(COLS).eq("business_id", businessId)
            .gte("created_at", cairoDayStart(historyFrom(month, today))).range(from, to)),
        fetchAll<FExpense>((from, to) => supabase.from("transactions").select("transaction_date, amount, category").eq("business_id", businessId)
            .eq("type", "expense").gte("transaction_date", `${addMonths(month, -3)}-01`).lt("transaction_date", nextFirst).range(from, to)),
        // Meta's spend, for the month's ads (none before the account was connected: the bookings are used).
        (async () => {
            // Not fetchAll: it pages by id, and this table has none.
            const rows: { date: string; spend: number }[] = [];
            for (let from = 0; from < 20_000; from += 1000) {
                const { data, error } = await supabase.from("meta_ad_insights").select("date, spend").eq("business_id", businessId)
                    .gte("date", spendFrom).lt("date", nextFirst).order("date").order("ad_id").range(from, from + 999);
                if (error) return [];
                rows.push(...((data || []) as { date: string; spend: number }[]));
                if (!data || data.length < 1000) break;
            }
            return rows;
        })(),
    ]);
    const byDay = new Map<string, number>();
    for (const r of spend) byDay.set(r.date, (byDay.get(r.date) || 0) + (Number(r.spend) || 0));
    return forecastMonth({ month, now, orders, expenses, adSpend: [...byDay].map(([date, s]) => ({ date, spend: s })) });
}

const BASIS: Record<string, string> = { booked: "متسجّل", usual: "زي كل شهر", rate: "على قد صرف ميتا", "per-order": "على قد الأوردرات" };

function Highlight({ title, value, range, fmt, tone, sub }: { title: string; value: number; range: Range; fmt: (n: number) => string; tone: "sky" | "emerald" | "net"; sub?: string }) {
    const neg = tone === "net" && value < 0;
    return (
        <div className={cn("rounded-2xl border p-5",
            tone === "sky" && "border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40",
            tone === "emerald" && "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40",
            tone === "net" && "bg-card")}>
            <p className="text-sm font-medium text-muted-foreground">{title}</p>
            <p className={cn("mt-1 text-4xl font-bold tabular-nums",
                tone === "sky" && "text-sky-800 dark:text-sky-300", tone === "emerald" && "text-emerald-800 dark:text-emerald-300",
                tone === "net" && (neg ? "text-red-600" : "text-foreground"))}>{fmt(value)}</p>
            <p className="mt-1 text-sm text-muted-foreground">غالباً بين <b className="tabular-nums text-foreground">{fmt(range.p10)}</b> و<b className="tabular-nums text-foreground">{fmt(range.p90)}</b></p>
            {sub && <p className="mt-2 text-xs text-muted-foreground">{sub}</p>}
        </div>
    );
}

function Step({ n, title, children, result }: { n: number; title: string; children: React.ReactNode; result: React.ReactNode }) {
    return (
        <li className="grid gap-3 p-4 sm:grid-cols-[2rem_1fr_auto] sm:items-start">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{n}</span>
            <div className="min-w-0">
                <p className="font-bold">{title}</p>
                <div className="mt-1 text-sm leading-7 text-muted-foreground">{children}</div>
            </div>
            <div className="text-end text-lg font-bold tabular-nums sm:min-w-36">{result}</div>
        </li>
    );
}

export function MonthForecastView({ businessId, month }: { businessId: string; month: string }) {
    const [f, setF] = useState<Forecast | null>(null);
    const [error, setError] = useState(false);
    useEffect(() => {
        let gone = false;
        setF(null); setError(false);
        loadForecast(businessId, month).then(r => { if (!gone) setF(r); }).catch(e => { console.error("month forecast", e); if (!gone) setError(true); });
        return () => { gone = true; };
    }, [businessId, month]);

    if (error) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">ماقدرناش نحسب التوقّع. جرّب تاني.</p>;
    if (!f) return <div className="flex flex-col items-center gap-3 py-20 text-muted-foreground"><Loader2 className="h-8 w-8 animate-spin" />بيحسب أوردرات الشهر واللي في الطريق…</div>;

    if (f.settled) {
        return (
            <div className="rounded-2xl border bg-card p-6" dir="rtl">
                <p className="text-sm text-muted-foreground">{monthLabel(f.month)} اتقفل: كل أوردراته خلصت.</p>
                <p className="mt-2 text-4xl font-bold tabular-nums">{egp(f.net)}</p>
                <p className="mt-2 text-sm text-muted-foreground">ده الصافي النهائي، ونفس رقم «النتيجة».</p>
            </div>
        );
    }

    const r = f.rates;
    const variable = f.expenses.filter(e => e.kind === "variable"), fixed = f.expenses.filter(e => e.kind === "fixed");
    const lo = Math.min(f.range.p10, 0, f.netNow), hi = Math.max(f.range.p90, 0, f.netNow);
    const at = (v: number) => `${((v - lo) / Math.max(1, hi - lo)) * 100}%`;
    const pipeCount = f.pipeline.reduce((a, l) => a + l.count, 0);
    const pipeCollected = f.pipeline.reduce((a, l) => a + l.expCollected, 0);
    const pipeNet = f.pipeline.reduce((a, l) => a + l.expNet, 0);
    const gross = f.expected.revenue - f.expected.cogs - f.expected.courier;

    return (
        <div className="space-y-5" dir="rtl">
            {/* The highlights. */}
            {f.current ? (
                <div className="grid gap-4 md:grid-cols-3">
                    <Highlight title={`الأوردرات المتأكدة في ${monthLabel(f.month)}`} value={f.confirmed.total} range={f.confirmed.range} fmt={int} tone="sky"
                        sub={`اتأكد لحد النهارده ${int(f.confirmed.sofar)} (نفس رقم الداشبورد)، والباقي على قد آخر ${RECENT_DAYS} يوم`} />
                    <Highlight title="الإيراد المتوقّع (المحصّل)" value={f.expected.revenue} range={f.revenueRange} fmt={egp} tone="emerald"
                        sub={`${int(f.collected.total)} أوردر محصّل، اتحصّل منهم لحد النهارده ${int(f.collected.sofar)}`} />
                    <Highlight title="صافي الربح المتوقّع" value={f.net} range={f.range} fmt={egp} tone="net" sub={`لحد النهارده ${egp(f.netNow)}`} />
                </div>
            ) : (
                <div className="grid gap-4 md:grid-cols-3">
                    <div className="rounded-2xl border bg-card p-5">
                        <p className="text-sm font-medium text-muted-foreground">الأوردرات المتأكدة في {monthLabel(f.month)}</p>
                        <p className="mt-1 text-4xl font-bold tabular-nums">{int(f.confirmed.sofar)}</p>
                        <p className="mt-1 text-sm text-muted-foreground">الشهر خلص: مفيش أوردرات جديدة.</p>
                    </div>
                    <Highlight title="الإيراد المحصّل لما اللي في الطريق يخلص" value={f.expected.revenue} range={f.revenueRange} fmt={egp} tone="emerald"
                        sub={`اتحصّل لحد النهارده ${egp(f.actual.revenue)} من ${int(f.collected.sofar)} أوردر`} />
                    <Highlight title="الصافي لما اللي في الطريق يخلص" value={f.net} range={f.range} fmt={egp} tone="net" sub={`لحد النهارده ${egp(f.netNow)}. المصاريف زي ما هي متسجّلة، والمرتبات زي كل شهر`} />
                </div>
            )}

            <section className="rounded-2xl border bg-card p-5">
                <div className="relative h-10" aria-hidden dir="ltr">
                    <div className="absolute inset-x-0 top-4 h-2 rounded-full bg-muted" />
                    <div className="absolute top-4 h-2 rounded-full bg-emerald-200 dark:bg-emerald-900" style={{ left: at(f.range.p10), width: `${((f.range.p90 - f.range.p10) / Math.max(1, hi - lo)) * 100}%` }} />
                    {lo < 0 && <div className="absolute top-1 h-8 w-px bg-foreground/40" style={{ left: at(0) }}><span className="absolute -top-4 -translate-x-1/2 text-[10px] text-muted-foreground">0</span></div>}
                    <div className="absolute top-2.5 h-5 w-1.5 -translate-x-1/2 rounded-full bg-emerald-700" style={{ left: at(f.net) }} />
                    <div className="absolute top-3 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-background bg-sky-600" style={{ left: at(f.netNow) }} title="لحد النهارده" />
                </div>
                <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-600" />الصافي لحد النهارده {egp(f.netNow)}</span>
                    <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-1 rounded-full bg-emerald-700" />المتوقّع {egp(f.net)}</span>
                    <span className="flex items-center gap-1"><span className="inline-block h-2 w-4 rounded-full bg-emerald-200 dark:bg-emerald-900" />8 مرات من 10 بيقع هنا</span>
                </p>
                {f.notes.length > 0 && (
                    <ul className="mt-4 space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                        {f.notes.map((n, i) => <li key={i}>• {n}</li>)}
                    </ul>
                )}
            </section>

            {/* Step by step. */}
            <section className="rounded-2xl border bg-card">
                <h3 className="border-b p-4 font-bold">التوقّع اتحسب إزاي</h3>
                <ol className="divide-y">
                    <Step n={1} title="الأوردرات المتأكدة" result={int(f.confirmed.total)}>
                        <ul className="space-y-0.5">
                            <li className="flex justify-between gap-3"><span>اتأكد لحد النهارده (نفس رقم الداشبورد: من غير الملغي والاستبدال)</span><b className="tabular-nums text-foreground">{int(f.confirmed.sofar)}</b></li>
                            {f.confirmed.cancelLater >= 0.5 && (
                                <li className="flex justify-between gap-3">
                                    <span>− من {int(f.confirmed.notShipped)} متأكدين لسه ماتشحنوش، بيتلغي حوالي {pct(1 - r.shipAfterConfirm)} بعد التأكيد</span>
                                    <b className="tabular-nums text-foreground">{int(f.confirmed.cancelLater)}</b>
                                </li>
                            )}
                            {f.confirmed.waiting > 0 && (
                                <li className="flex justify-between gap-3">
                                    <span>+ من {int(f.confirmed.waiting)} مستنيين تأكيد (فرصتهم بتقل كل ما يستنوا أكتر)</span>
                                    <b className="tabular-nums text-foreground">{int(f.confirmed.fromWaiting)}</b>
                                </li>
                            )}
                            {f.current && f.daysLeft > 0 && (
                                <li className="flex justify-between gap-3">
                                    <span>+ الأيام الباقية: {f.daysLeft.toFixed(1)} يوم × {r.confirmedPerDay.toFixed(1)} أوردر متأكد في اليوم (متوسط آخر {RECENT_DAYS} يوم، من {int(r.ordersPerDay)} أوردر في اليوم)</span>
                                    <b className="tabular-nums text-foreground">{int(f.confirmed.future)}</b>
                                </li>
                            )}
                        </ul>
                    </Step>
                    <Step n={2} title="اللي هيتحصّل منهم" result={int(f.collected.total)}>
                        من كل 100 أوردر متأكد بيتسلّم <b className="text-foreground">{(r.deliver * 100).toFixed(1)}</b>، واللي بيتسلّم بيتحصّل كله. على قد آخر 3 شهور:
                        <div className="mt-2 overflow-x-auto [contain:inline-size]">
                            <table className="w-full min-w-96 text-xs tabular-nums">
                                <thead><tr className="text-muted-foreground">
                                    <th className="py-1 text-start font-medium">الشهر</th><th className="py-1 text-end font-medium">متأكد</th>
                                    <th className="py-1 text-end font-medium">اتلغى بعد التأكيد</th>
                                    <th className="py-1 text-end font-medium">اتسلّم واتحصّل من المتأكد</th>
                                    <th className="py-1 text-end font-medium">لسه في الطريق</th>
                                </tr></thead>
                                <tbody className="text-foreground">
                                    {r.byMonth.map(m => (
                                        <tr key={m.month} className="border-t">
                                            <td className="py-1">{monthLabel(m.month)}</td><td className="py-1 text-end">{int(m.confirmed)}</td>
                                            <td className="py-1 text-end">{m.cancelledAfter == null ? "—" : int(m.cancelledAfter)}</td>
                                            <td className="py-1 text-end font-semibold">{pct(m.deliver)}</td>
                                            <td className="py-1 text-end">{m.open ? int(m.open) : "—"}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <p className="mt-2 text-xs">«اتلغى بعد التأكيد» مش محسوب في المتأكد (زي الداشبورد)، ومعروف من أكتوبر بس (من ساعة ما وقت التأكيد بقى بيتسجّل).</p>
                        {f.pipeline.length > 0 && <p className="mt-1">اللي في الطريق من الشهر ده بيتحسب بحالته (الجدول تحت).</p>}
                    </Step>
                    <Step n={3} title="الإيراد ناقص البضاعة والشحن" result={egp(gross)}>
                        إيراد <b className="text-foreground">{egp(f.expected.revenue)}</b> − بضاعة {egp(f.expected.cogs)} − شحن {egp(f.expected.courier)}.
                        {f.current && f.daysLeft > 0 && <> الأوردر المحصّل في المتوسط: {egp(r.avg.revenue)} إيراد، {egp(r.avg.cogs)} بضاعة، {egp(r.avg.courier)} شحن.</>}
                    </Step>
                    <Step n={4} title="التكاليف المتغيّرة" result={`− ${egp(f.variableProjected)}`}>
                        <ul className="space-y-0.5">
                            {variable.map(e => (
                                <li key={e.category} className="flex justify-between gap-3">
                                    <span>{e.label} <span className="text-xs">({BASIS[e.basis]}{e.basis === "per-order" && e.perOrder ? ` ${e.perOrder.toFixed(1)} ج للأوردر المتأكد` : ""}{e.basis !== "booked" ? `، متسجّل ${egp(e.booked)}` : ""})</span></span>
                                    <b className="tabular-nums text-foreground">{egp(e.projected)}</b>
                                </li>
                            ))}
                            {!variable.length && <li>مفيش.</li>}
                        </ul>
                        {f.current && variable.some(e => e.basis === "rate") && <p className="mt-1 text-xs">الإعلانات: صرف ميتا لحد النهارده + معدّل آخر {RECENT_DAYS} يوم للأيام الباقية، بالضريبة.</p>}
                    </Step>
                    <Step n={5} title="التكاليف الثابتة" result={`− ${egp(f.fixedProjected)}`}>
                        <ul className="space-y-0.5">
                            {fixed.map(e => (
                                <li key={e.category} className="flex justify-between gap-3">
                                    <span>{e.label} <span className="text-xs">({BASIS[e.basis]}{e.basis !== "booked" ? `، متسجّل ${egp(e.booked)}` : ""})</span></span>
                                    <b className="tabular-nums text-foreground">{egp(e.projected)}</b>
                                </li>
                            ))}
                            {!fixed.length && <li>مفيش.</li>}
                        </ul>
                        <p className="mt-1 text-xs">{f.current
                            ? "اللي لسه ماتسجّلش (زي المرتبات اللي بتتسجّل آخر الشهر) محسوب زي العادة: الوسيط بتاع آخر 3 شهور."
                            : "الشهر خلص: المصاريف زي ما هي متسجّلة، ماعدا المرتبات: زي كل شهر (الوسيط بتاع الـ 3 شهور اللي قبله) لو المتسجّل أقل."}</p>
                    </Step>
                    <li className="flex items-center justify-between gap-3 bg-muted/40 p-4">
                        <span className="font-bold">صافي الربح</span>
                        <span className={cn("text-2xl font-bold tabular-nums", f.net < 0 ? "text-red-600" : "text-emerald-700 dark:text-emerald-400")}>{egp(f.net)}</span>
                    </li>
                </ol>
            </section>

            {f.pipeline.length > 0 && (
                <section className="rounded-2xl border bg-card">
                    <div className="border-b p-4">
                        <h3 className="font-bold">أوردرات {monthLabel(f.month)} اللي لسه في الطريق</h3>
                        <p className="mt-1 text-sm text-muted-foreground">{int(pipeCount)} أوردر: متوقّع يتحصّل منهم {int(pipeCollected)}، بصافي {egp(pipeNet)} قبل المصاريف.</p>
                    </div>
                    <table className="w-full text-sm">
                        <thead className="text-muted-foreground"><tr>
                            <th className="p-3 text-start font-medium">الحالة</th><th className="p-3 text-end font-medium">العدد</th>
                            <th className="p-3 text-end font-medium">فرصة إنه يتحصّل</th><th className="p-3 text-end font-medium">صافي متوقّع</th>
                        </tr></thead>
                        <tbody className="divide-y tabular-nums">
                            {f.pipeline.map(l => (
                                <tr key={l.status}>
                                    <td className="p-3">{l.label}</td><td className="p-3 text-end">{l.count}</td>
                                    <td className="p-3 text-end">{pct(l.p)}</td><td className="p-3 text-end">{egp(l.expNet)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <p className="border-t p-3 text-xs text-muted-foreground">
                        مستني تأكيد: فرصة التأكيد على قد عمره × {pct(r.fromConfirmed)}. متأكد ولسه ماتشحنش: {pct(r.fromConfirmed)}. اتشحن: {pct(r.deliver)}.
                        المندوب ماقدرش يوصله وراجع: من تاريخ الحالات. اتسلّم: 100%.
                    </p>
                </section>
            )}

            <details className="rounded-2xl border bg-card p-4 text-sm leading-7">
                <summary className="cursor-pointer font-semibold">الرينج بيتحسب إزاي؟</summary>
                <ul className="mt-2 list-disc space-y-1 ps-5 text-muted-foreground">
                    <li>الشهر اتحسب 2,000 مرة. كل مرة كل أوردر مستني بيتأكد أو لأ بفرصته، وكل أوردر بيتحصّل أو لأ، ونسب الشحن والتسليم بتتغيّر شوية زي ما بتتغيّر من شهر للتاني.</li>
                    {f.current && <li>الأوردرات المتأكدة في اليوم ممكن تطلع أو تنزل حوالي 15% في الشهر (زي ما حصل من أغسطس لنوفمبر)، والإعلانات بتتحرك معاها.</li>}
                    <li>«غالباً بين» = 8 مرات من 10 النتيجة بتقع في الرينج ده.</li>
                    <li>اتجرّب على أكتوبر من أول يوم فيه: توقّع 1,506 أوردر متأكد، والفعلي طلع 1,521.</li>
                </ul>
            </details>
        </div>
    );
}
