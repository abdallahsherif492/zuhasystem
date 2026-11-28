"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { supabase, fetchAll } from "@/lib/supabase";
import { dayOf, runEngine, settingsOf, weeklyTrend, type EngineResult } from "@/lib/ads/engine";
import { budgetChanges, changesOf, compactEntity, loadEngineData, loadRuns, loadTodos, type EngineData } from "@/lib/ads/engine-data";
import { AdProductPicker, type PickerProduct } from "./product-picker";
import { EntitiesTable, Kpi, PeriodPicker, daysBack, egp, num, rate } from "./decision-center";

type Loaded = { key: string; data: EngineData; result: EngineResult; vat: number };

/**
 * Ads → «تحليل المنتج»: one product over a chosen period, like a profitability
 * report: its funnel from order to delivery, what one order earns and loses,
 * what its ads cost per order, per confirmed and per delivered order, its
 * profit so far and once the orders still out are settled (at its own rates),
 * week by week, and each of its ads.
 */
export function ProductAnalysis({ businessId, initial }: { businessId: string; initial?: { productId: string; from: string; to: string } | null }) {
    const [range, setRange] = useState(() => initial ? { from: initial.from, to: initial.to } : { from: daysBack(30), to: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date()) });
    const [productId, setProductId] = useState<string | null>(initial?.productId ?? null);
    const [products, setProducts] = useState<PickerProduct[]>([]);
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!initial) return;
        setProductId(initial.productId);
        setRange({ from: initial.from, to: initial.to });
    }, [initial]);

    const analyse = async () => {
        setBusy(true);
        try {
            const key = `${range.from}|${range.to}`;
            if (loaded?.key === key) return;
            const [data, { runs }, { todos }] = await Promise.all([loadEngineData(businessId, range.from, range.to), loadRuns(businessId, 1), loadTodos(businessId)]);
            const settings = settingsOf(runs[0]?.settings);
            const result = runEngine({ from: range.from, to: range.to, ...data, settings, lastBudgetChange: budgetChanges(todos), changes: changesOf(todos) });
            setProducts(data.products.map(p => ({ id: p.id, name: p.name, skus: p.skus })).sort((a, b) => a.name.localeCompare(b.name)));
            setLoaded({ key, data, result, vat: settings.vat });
        } catch (e) {
            toast.error((e as Error).message || "مش قادر أحمّل البيانات");
        } finally { setBusy(false); }
    };

    // The catalogue first (quick), so a product can be picked while the orders load.
    useEffect(() => {
        let off = false;
        fetchAll<{ id: string; name: string; variants: { sku: string | null }[] }>((f, t) => supabase.from("products").select("id, name, variants(sku)").eq("business_id", businessId).range(f, t))
            .then(rows => { if (!off) setProducts(cur => cur.length ? cur : rows.map(r => ({ id: r.id, name: r.name, skus: (r.variants || []).map(v => v.sku || "").filter(Boolean) })).sort((a, b) => a.name.localeCompare(b.name))); })
            .catch(() => null);
        return () => { off = true; };
    }, [businessId]);

    // The period's data, read again when the period changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { analyse(); }, [businessId, range.from, range.to]);

    const p = loaded?.result.products.find(x => x.productId === productId) || null;
    const weeks = useMemo(() => (loaded && productId ? weeklyTrend(productId, loaded.data.orders.filter(o => { const d = dayOf(o.created_at); return d >= range.from && d <= range.to; }), loaded.data.insights, loaded.data.productOfAd, loaded.vat) : []), [loaded, productId, range]);
    const entities = useMemo(() => (loaded && productId ? loaded.result.entities.filter(e => e.productId === productId && e.total.spend > 0).map(compactEntity) : []), [loaded, productId]);
    const todos = useMemo(() => (loaded && productId ? loaded.result.todos.filter(t => t.productId === productId) : []), [loaded, productId]);

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <div className="w-full sm:w-80"><AdProductPicker products={products} value={productId ?? undefined} onChange={id => setProductId(id)} ar /></div>
                <PeriodPicker from={range.from} to={range.to} onChange={setRange} />
                {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </div>

            {!productId ? (
                <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                    <Search className="h-7 w-7 mx-auto mb-2" />
                    اختار منتج وفترة: هيطلعلك كسب كام فعلاً، وهيكسب كام لما الأوردرات اللي لسه برّه تخلص، وكل إعلان من إعلاناته عامل إيه.
                </div>
            ) : !loaded || busy ? (
                <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />بحمّل أوردرات الفترة…</div>
            ) : !p ? (
                <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">مفيش أوردرات ولا صرف إعلانات للمنتج ده في الفترة دي.</p>
            ) : (
                <>
                    <Verdict p={p} />

                    <section className="space-y-2">
                        <h3 className="text-sm font-semibold">الأوردرات</h3>
                        <div className="grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-7 gap-2">
                            <Kpi label="الأوردرات" value={num(p.orders)} sub={`${num(p.bySource.website)} موقع · ${num(p.bySource.messages)} رسايل`} />
                            <Kpi label="اتأكدت" value={num(p.confirmed)} sub={`تأكيد ${rate(p.confirmRate)}`} />
                            <Kpi label="اتلغت" value={num(p.cancelled)} />
                            <Kpi label="مستنية تأكيد" value={num(p.waiting)} />
                            <Kpi label="في الطريق" value={num(p.transit)} />
                            <Kpi label="اتسلمت" value={num(p.delivered)} sub={`تسليم ${rate(p.deliverRate)}`} tone="good" />
                            <Kpi label="رجعت" value={num(p.returned)} tone={p.returned ? "bad" : undefined} />
                        </div>
                        <FunnelBar p={p} />
                    </section>

                    <section className="space-y-2">
                        <h3 className="text-sm font-semibold">الأوردر الواحد</h3>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                            <Kpi label="متوسط الأوردر" value={egp(p.avgOrder)} />
                            <Kpi label="مكسب المتسلم" value={egp(p.gainPerDelivered)} sub="بعد المنتج والشحن والتغليف" />
                            <Kpi label="خسارة المرتجع" value={egp(p.lossPerReturn)} />
                            <Kpi label="أقصى تكلفة إعلان للأوردر" value={egp(p.breakEvenCpo)} sub={`بنسب ${rate(p.confirm)} تأكيد و ${rate(p.deliver)} تسليم`} />
                            <Kpi label="الهدف" value={egp(p.targetCpo)} />
                        </div>
                    </section>

                    <section className="space-y-2">
                        <h3 className="text-sm font-semibold">الإعلانات والربح</h3>
                        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
                            <Kpi label="الصرف (بالضريبة)" value={egp(p.spend)} />
                            <Kpi label="تكلفة الأوردر" value={egp(p.cpo)} tone={p.cpo !== null && p.cpo > p.breakEvenCpo ? "bad" : p.cpo !== null && p.cpo <= p.targetCpo ? "good" : undefined} />
                            <Kpi label="تكلفة المتأكد" value={egp(p.cpco)} />
                            <Kpi label="تكلفة المتسلم" value={egp(p.cpdo)} />
                            <Kpi label="ROAS (المتوقع يتسلم)" value={p.roas === null ? "—" : `${p.roas.toFixed(2)}x`} />
                            <Kpi label="الربح لحد دلوقتي" value={egp(p.profitNow)} tone={p.profitNow < 0 ? "bad" : "good"} sub="المتسلم − المرتجع − الإعلانات" />
                            <Kpi label="الربح المتوقع" value={egp(p.profitForecast)} tone={p.profitForecast < 0 ? "bad" : "good"} sub={`+ ${num(p.transit + p.waiting * p.confirm)} أوردر لسه هيخلصوا`} />
                        </div>
                    </section>

                    {weeks.length > 1 && (
                        <section className="space-y-2">
                            <h3 className="text-sm font-semibold">أسبوع بأسبوع</h3>
                            {p.spend > 0 && <div className="rounded-lg border p-3" dir="ltr">
                                <ResponsiveContainer width="100%" height={260}>
                                    <ComposedChart data={weeks.map(w => ({ ...w, cpo: w.cpo === null ? undefined : Math.round(w.cpo), spend: Math.round(w.spend) }))}>
                                        <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                                        <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                                        <YAxis yAxisId="l" tick={{ fontSize: 11 }} />
                                        <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11 }} />
                                        <Tooltip />
                                        <Legend />
                                        <Bar yAxisId="l" dataKey="spend" name="الصرف" fill="var(--primary)" fillOpacity={0.3} />
                                        <Line yAxisId="r" dataKey="cpo" name="تكلفة الأوردر" stroke="var(--primary)" strokeWidth={2} dot />
                                        <ReferenceLine yAxisId="r" y={Math.round(p.breakEvenCpo)} stroke="#dc2626" strokeDasharray="4 4" label={{ value: "أقصى تكلفة", fontSize: 11, fill: "#dc2626" }} />
                                    </ComposedChart>
                                </ResponsiveContainer>
                            </div>}
                            <div className="overflow-x-auto rounded-lg border">
                                <table className="w-full text-sm tabular-nums">
                                    <thead className="bg-muted/50 text-xs text-muted-foreground">
                                        <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:text-start"><th>الأسبوع</th><th>الصرف</th><th>الأوردرات</th><th>تكلفة الأوردر</th><th>تأكيد</th><th>تسليم</th><th>اتسلم</th><th>رجع</th></tr>
                                    </thead>
                                    <tbody className="divide-y">
                                        {weeks.map(w => (
                                            <tr key={w.week} className="[&>td]:px-3 [&>td]:py-2">
                                                <td dir="ltr" className="text-start">{w.week}</td><td>{egp(w.spend)}</td><td>{num(w.orders)}</td>
                                                <td className={cn(w.cpo !== null && w.cpo > p.breakEvenCpo && "text-red-600 dark:text-red-400")}>{egp(w.cpo)}</td>
                                                <td>{rate(w.confirmRate)}</td><td>{rate(w.deliverRate)}</td><td>{num(w.delivered)}</td><td>{num(w.returned)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </section>
                    )}

                    {todos.length > 0 && (
                        <section className="space-y-2">
                            <h3 className="text-sm font-semibold">المطلوب للمنتج ده</h3>
                            <ul className="space-y-2">
                                {todos.map(t => (
                                    <li key={t.key} className={cn("rounded-lg border border-s-4 p-3", t.priority === 1 ? "border-s-red-500" : t.priority === 2 ? "border-s-amber-500" : "border-s-slate-400")}>
                                        <p className="font-medium">{t.title}</p>
                                        <p className="text-sm text-muted-foreground mt-1">{t.detail}</p>
                                    </li>
                                ))}
                            </ul>
                            <p className="text-xs text-muted-foreground">دي معاينة: عشان تتحفظ في القايمة وتتعلّم عليها، شغّل التحليل من «مركز القرارات».</p>
                        </section>
                    )}

                    {entities.length > 0 && (
                        <section className="space-y-2">
                            <h3 className="text-sm font-semibold">إعلاناته</h3>
                            <EntitiesTable entities={entities} productName={() => p.name} />
                        </section>
                    )}
                </>
            )}
        </div>
    );
}

function FunnelBar({ p }: { p: EngineResult["products"][number] }) {
    const parts = [
        { v: p.delivered, label: "اتسلم", cls: "bg-emerald-500" },
        { v: p.transit, label: "في الطريق", cls: "bg-sky-500" },
        { v: p.waiting, label: "مستني", cls: "bg-slate-400" },
        { v: p.returned, label: "رجع", cls: "bg-red-500" },
        { v: p.cancelled, label: "اتلغى", cls: "bg-zinc-300 dark:bg-zinc-700" },
    ];
    const total = parts.reduce((s, x) => s + x.v, 0) || 1;
    return (
        <div className="space-y-1.5">
            <div className="flex h-3 w-full overflow-hidden rounded-full">
                {parts.map(x => x.v > 0 && <div key={x.label} className={x.cls} style={{ width: `${(x.v / total) * 100}%` }} title={`${x.label}: ${num(x.v)}`} />)}
            </div>
            <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                {parts.map(x => <span key={x.label} className="inline-flex items-center gap-1"><span className={cn("h-2 w-2 rounded-full", x.cls)} />{x.label} {Math.round((x.v / total) * 100)}%</span>)}
            </div>
        </div>
    );
}

function Verdict({ p }: { p: EngineResult["products"][number] }) {
    const profitable = p.profitForecast >= 0;
    const perOrder = p.orders > 0 ? p.profitForecast / p.orders : null;
    let text: string;
    if (!p.spend) text = `مفيش صرف إعلانات متسجل على المنتج ده في الفترة؛ الأوردرات دي هتسيب حوالي ${egp(p.forecastGain + p.gainDelivered - p.lossReturned - p.forecastLoss)}.`;
    else if (p.cpo === null) text = `اتصرف ${egp(p.spend)} ومفيش أوردرات.`;
    else if (p.cpo <= p.targetCpo) text = `بيكسب كويس: الأوردر بيكلّف ${egp(p.cpo)} والمنتج يستحمل لحد ${egp(p.breakEvenCpo)}. متوقع يسيب ${egp(p.profitForecast)}${perOrder !== null ? ` (${egp(perOrder)} في الأوردر)` : ""}. فيه مساحة تكبّر.`;
    else if (p.cpo <= p.breakEvenCpo) text = `بيكسب بس الهامش رفيع: الأوردر بـ ${egp(p.cpo)} والحد ${egp(p.breakEvenCpo)}. متوقع ${egp(p.profitForecast)}. حسّن الكرييتف أو التأكيد قبل ما تكبّر.`;
    else {
        const priceUp = Math.max(0, (p.cpo - p.breakEvenCpo) / Math.max(0.05, p.confirm * p.deliver));
        text = `بيخسر: الأوردر بـ ${egp(p.cpo)} والمنتج يستحمل ${egp(p.breakEvenCpo)} بس. متوقع ${egp(p.profitForecast)}. عشان يتعادل محتاج تكلفة الأوردر تنزل للحد ده، أو السعر يزيد حوالي ${egp(priceUp)}.`;
    }
    return (
        <div className={cn("rounded-lg border p-4", profitable ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30" : "border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/30")}>
            <p className="font-semibold">{p.name}</p>
            <p className="text-sm mt-1 leading-relaxed">{text}</p>
        </div>
    );
}
