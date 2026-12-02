"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Target } from "lucide-react";
import { toast } from "sonner";
import { useBusiness } from "@/contexts/BusinessContext";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { cairoDate } from "@/lib/cairo-day";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loadForecast, monthLabel } from "@/components/insights/month-forecast-view";
import { addMonths, type Forecast } from "@/lib/insights/month-forecast";
import { makePlan, outcome, type Baseline, type Need, type Targets } from "@/lib/planner/plan";

/**
 * «خطة الشهر»: the month's targets (collected orders, collected sales,
 * profit) turned back down the funnel into ads a day, orders a day and
 * confirmed a day (lib/planner/plan.ts), from the forecast's measured rates
 * (lib/insights/month-forecast.ts); whether they can be met, what each
 * improvement is worth, and what to do with each product (the ads engine's
 * last run). Targets are kept in theme_config.planner.targets[YYYY-MM].
 */

type Saved = { collected?: number | null; sales?: number | null; profit?: number | null; maxAdsPerDay?: number | null };
type EngineProduct = { productId: string; name: string; spend: number; cpo: number | null; breakEvenCpo: number; stockDays: number | null; profitNow: number; orders: number };

const egp = (n: number) => `${n < 0 ? "−" : ""}${Math.abs(Math.round(n)).toLocaleString("en-US")} ج`;
const int = (n: number) => Math.round(n).toLocaleString("en-US");
const pct = (p: number) => `${Math.round(p * 1000) / 10}%`;
const isManager = (role: string | null) => ["owner", "admin", "super admin"].includes(String(role || "").toLowerCase().replace(/_/g, " "));
const TARGET_AR: Record<Need["target"], string> = { collected: "أوردرات متسلّمة", sales: "مبيعات متسلّمة", profit: "صافي الربح" };
const daysIn = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

/** Today's month: the orders already in as the forecast sees them, and the days left. A month to come: a whole month from zero. */
function baselineOf(f: Forecast, month: string, thisMonth: string): Baseline {
    const r = f.rates;
    const gain = r.avg.revenue - r.avg.cogs - r.avg.courier;
    const varPerConfirmed = f.expenses.filter(e => e.basis === "per-order" || (e.kind === "variable" && e.category !== "ads" && e.perOrder)).reduce((a, e) => a + (e.perOrder || 0), 0);
    const current = month === thisMonth;
    return {
        days: current ? f.daysLeft : daysIn(month),
        ordersPerDay: r.ordersPerDay, adsPerDay: f.ads?.daily || 0,
        confirm: r.ordersPerDay ? r.confirmedPerDay / r.ordersPerDay : 0.65, deliver: r.deliver,
        aov: r.avg.revenue, gain, varPerConfirmed, fixed: f.fixedProjected,
        existing: current ? {
            confirmed: f.confirmed.total - f.confirmed.future,
            collected: f.collected.sofar + f.collected.onTheWay,
            revenue: f.expected.revenue - f.collected.future * r.avg.revenue,
            gross: f.expected.revenue - f.expected.cogs - f.expected.courier - f.collected.future * gain,
            ads: f.ads?.sofar || 0,
        } : { confirmed: 0, collected: 0, revenue: 0, gross: 0, ads: 0 },
    };
}

function NumberInput({ label, hint, value, onChange, disabled }: { label: string; hint: string; value: number | null | undefined; onChange: (v: number | null) => void; disabled: boolean }) {
    return (
        <label className="space-y-1.5">
            <span className="block text-sm font-semibold">{label}</span>
            <Input type="number" inputMode="numeric" min={0} className="h-11 text-lg tabular-nums" value={value ?? ""} disabled={disabled} placeholder="—"
                onChange={e => onChange(e.target.value === "" ? null : Number(e.target.value))} />
            <span className="block text-xs text-muted-foreground">{hint}</span>
        </label>
    );
}

export default function PlannerPage() {
    const { activeBusiness, userRole } = useBusiness();
    const manager = isManager(userRole);
    const thisMonth = cairoDate().slice(0, 7);
    const [month, setMonth] = useState(thisMonth);
    const [beta, setBeta] = useState(0.7);
    const [f, setF] = useState<Forecast | null>(null);
    const [failed, setFailed] = useState(false);
    const [allTargets, setAllTargets] = useState<Record<string, Saved>>({});
    const [targets, setTargets] = useState<Saved>({});
    const [saving, setSaving] = useState(false);
    const [products, setProducts] = useState<{ ranAt: string; list: EngineProduct[] } | null>(null);

    // The forecast of today's month: its rates, and its orders for today's plan.
    useEffect(() => {
        if (!activeBusiness) return;
        let gone = false;
        setF(null); setFailed(false);
        loadForecast(activeBusiness.id, thisMonth).then(x => { if (!gone) setF(x); }).catch(e => { console.error("planner", e); if (!gone) setFailed(true); });
        supabase.from("businesses").select("theme_config").eq("id", activeBusiness.id).maybeSingle().then(({ data }) => {
            if (gone) return;
            const saved = ((data?.theme_config as { planner?: { targets?: Record<string, Saved> } } | null)?.planner?.targets) || {};
            setAllTargets(saved);
        });
        supabase.from("ads_engine_runs").select("ran_at, products:summary->products").eq("business_id", activeBusiness.id).order("ran_at", { ascending: false }).limit(1).maybeSingle()
            .then(({ data }) => { if (!gone && data) setProducts({ ranAt: data.ran_at as string, list: ((data as unknown as { products?: EngineProduct[] }).products || []) }); });
        return () => { gone = true; };
    }, [activeBusiness, thisMonth]);
    useEffect(() => { setTargets(allTargets[month] || {}); }, [allTargets, month]);

    const base = useMemo(() => (f ? baselineOf(f, month, thisMonth) : null), [f, month, thisMonth]);
    const t: Targets = { collected: targets.collected || null, sales: targets.sales || null, profit: targets.profit ?? null, maxAdsPerDay: targets.maxAdsPerDay || null };
    const hasTargets = !!(t.collected || t.sales || (t.profit !== null && t.profit !== undefined));
    const p = useMemo(() => (base ? makePlan(base, t, beta) : null),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [base, beta, t.collected, t.sales, t.profit, t.maxAdsPerDay]);

    const save = async () => {
        if (!activeBusiness) return;
        setSaving(true);
        const { data: fresh } = await supabase.from("businesses").select("theme_config").eq("id", activeBusiness.id).single();
        const tc = (fresh?.theme_config || {}) as Record<string, unknown> & { planner?: { targets?: Record<string, Saved> } };
        const next = { ...(tc.planner?.targets || {}), [month]: targets };
        const { data, error } = await supabase.from("businesses").update({ theme_config: { ...tc, planner: { ...(tc.planner || {}), targets: next } } }).eq("id", activeBusiness.id).select("id");
        setSaving(false);
        if (error || !data?.length) { toast.error("الأهداف ما اتحفظتش. الأونر أو الأدمن بس."); return; }
        setAllTargets(next);
        toast.success("الأهداف اتحفظت.");
    };

    if (failed) return <p className="m-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">ماقدرناش نحسب الخطة. جرّب تاني.</p>;
    if (!f || !base || !p) return <div className="flex flex-col items-center gap-3 py-24 text-muted-foreground"><Loader2 className="h-8 w-8 animate-spin" />بيقيس أرقام آخر 3 شهور…</div>;

    const r = f.rates;
    const current = month === thisMonth;
    const days = base.days;
    const plan = p.plan, now = p.current;
    const perDay = (n: number) => (days > 0 ? n / days : 0);
    const funnel = (o: typeof plan) => [
        { label: "إعلان في اليوم", v: egp(o.adsPerDay) },
        { label: "أوردرات داخلة في اليوم", v: int(perDay(o.orders)) },
        { label: "متأكد في اليوم", v: int(perDay(o.orders * base.confirm)) },
        { label: `أوردرات متسلّمة ${current ? "في الشهر كله" : "في الشهر"}`, v: int(o.collected) },
        { label: "مبيعات متسلّمة", v: egp(o.revenue) },
        { label: "صافي الربح", v: egp(o.net) },
    ];
    const failing = (Object.keys(p.met) as Need["target"][]).filter(k => p.met[k] === false);
    const lowChance = (["collected", "sales", "profit"] as const).some(k => p.met[k] && (p.range[k].hit ?? 1) < 0.6);
    const risky = !failing.length && (p.stretch || lowChance);
    const tone = failing.length || risky ? "amber" : "green";
    const topLever = p.levers[0];
    const adsLever = p.levers.find(l => l.key === "ads");

    return (
        <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6" dir="rtl">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-bold"><Target className="h-6 w-6 text-primary" />خطة الشهر</h1>
                    <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                        حط هدف الشهر، والسيستم يقلبه لورا في القمع: محتاج كام متسلّم، يعني كام متأكد، يعني كام أوردر داخل، يعني إعلان قد إيه في اليوم. وبيقولك الهدف ممكن ولا لأ، وإيه أكتر حاجة تستاهل تشتغل عليها.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {[thisMonth, addMonths(thisMonth, 1)].map(m => (
                        <button key={m} type="button" onClick={() => setMonth(m)}
                            className={cn("rounded-full border px-4 py-1.5 text-sm font-medium", month === m ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                            {monthLabel(m)}{m === thisMonth ? " (الشهر ده)" : ""}
                        </button>
                    ))}
                </div>
            </header>

            {/* The targets. */}
            <section className="rounded-2xl border bg-card p-5">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <NumberInput label="أوردرات متسلّمة" hint={`لو كمّلت زي ما انت: ${int(now.collected)}`} value={targets.collected} disabled={!manager}
                        onChange={v => setTargets(x => ({ ...x, collected: v }))} />
                    <NumberInput label="مبيعات متسلّمة (جنيه)" hint={`لو كمّلت زي ما انت: ${egp(now.revenue)}`} value={targets.sales} disabled={!manager}
                        onChange={v => setTargets(x => ({ ...x, sales: v }))} />
                    <NumberInput label="صافي الربح (جنيه)" hint={`لو كمّلت زي ما انت: ${egp(now.net)}`} value={targets.profit} disabled={!manager}
                        onChange={v => setTargets(x => ({ ...x, profit: v }))} />
                    <NumberInput label="أقصى إعلان في اليوم (اختياري)" hint={`دلوقتي: ${egp(base.adsPerDay)} في اليوم بالضريبة`} value={targets.maxAdsPerDay} disabled={!manager}
                        onChange={v => setTargets(x => ({ ...x, maxAdsPerDay: v }))} />
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-sm text-muted-foreground">
                        كل ما الإعلان يزيد الأوردر الجاي بيغلى، بمعامل
                        <select value={beta} onChange={e => setBeta(Number(e.target.value))} className="rounded-lg border bg-background px-2 py-1 text-foreground">
                            {[0.5, 0.6, 0.7, 0.8, 0.9].map(b => <option key={b} value={b}>{b}{b === 0.7 ? " (المقاس)" : ""}</option>)}
                        </select>
                    </label>
                    {manager && <Button onClick={save} disabled={saving}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}احفظ أهداف {monthLabel(month)}</Button>}
                </div>
            </section>

            {/* The verdict. */}
            {hasTargets ? (
                <section className={cn("rounded-2xl border p-5", tone === "amber" ? "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40" : "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40")}>
                    <p className={cn("text-2xl font-bold", tone === "amber" ? "text-amber-900 dark:text-amber-200" : "text-emerald-900 dark:text-emerald-200")}>
                        {failing.length ? (p.capped ? "مش ممكن بالميزانية دي" : "مش ممكن بالإعلانات لوحدها") : risky ? "ممكن على الورق، بس مخاطرة" : "الهدف ممكن"}
                    </p>
                    <p className="mt-2 text-sm leading-7">
                        {failing.length
                            ? <>أقرب خطة: إعلان <b>{egp(plan.adsPerDay)}</b> في اليوم بيجيب {failing.map(k => `${TARGET_AR[k]} ${k === "collected" ? int(plan.collected) : egp(k === "sales" ? plan.revenue : plan.net)}`).join("، ")}.
                                {topLever && <> أرخص طريق تكمّل بيه: <b>{topLever.label}</b> = {egp(topLever.value)} في الشهر{adsLever && adsLever.value > 0 && topLever.key !== "ads" ? `، زي ما تزوّد حوالي ${egp(topLever.value / adsLever.value * 1000)} إعلان` : ""}.</>}</>
                            : <>إعلان <b>{egp(plan.adsPerDay)}</b> في اليوم{current ? " في الأيام الباقية" : ""} (دلوقتي {egp(base.adsPerDay)})، يعني <b>{int(perDay(plan.orders))}</b> أوردر داخل و<b>{int(perDay(plan.orders * base.confirm))}</b> متأكد في اليوم.
                                {p.stretch && <> ده {(plan.adsPerDay / Math.max(1, base.adsPerDay)).toFixed(1)} مرة الإعلان دلوقتي، وعمره ما اتجرّب: لو الأوردر الجاي غلي أكتر من المتوقّع النتيجة هتيجي أقل بكتير. والزيادة الآمنة 20% كل يومين، يعني الوصول للرقم ده بياخد حوالي {Math.ceil(Math.log(plan.adsPerDay / Math.max(1, base.adsPerDay)) / Math.log(1.2)) * 2} يوم.</>}</>}
                    </p>
                    {p.alternative && (
                        <div className="mt-3 rounded-xl bg-background/70 p-3 text-sm leading-7">
                            <p className="font-semibold">أو من غير ما تزوّد الإعلان عن {egp(p.alternative.adsPerDay)} في اليوم: ناقص {egp(p.alternative.gap)}، وتقفله واحدة من دول لوحدها:</p>
                            <ul className="list-disc ps-5">
                                {p.alternative.deliverPts !== null && <li><b>{p.alternative.deliverPts.toFixed(1)}</b> نقطة تسليم زيادة ({pct(base.deliver)} ← {pct(Math.min(1, base.deliver + p.alternative.deliverPts / 100))})</li>}
                                {p.alternative.confirmPts !== null && <li><b>{p.alternative.confirmPts.toFixed(1)}</b> نقطة تأكيد زيادة ({pct(base.confirm)} ← {pct(Math.min(1, base.confirm + p.alternative.confirmPts / 100))})</li>}
                                {p.alternative.gainEgp !== null && <li><b>{int(p.alternative.gainEgp)} ج</b> ربح زيادة في كل أوردر متسلّم (سعر، باندل، أو upsell)</li>}
                            </ul>
                        </div>
                    )}
                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                        {(["collected", "sales", "profit"] as const).filter(k => p.met[k] !== null).map(k => {
                            const rg = p.range[k], fmt = k === "collected" ? int : egp;
                            return (
                                <div key={k} className="rounded-xl bg-background/70 p-3">
                                    <p className="text-xs text-muted-foreground">{TARGET_AR[k]}</p>
                                    <p className="text-xl font-bold tabular-nums">{fmt(rg.p50)}</p>
                                    <p className="text-xs text-muted-foreground">غالباً بين {fmt(rg.p10)} و{fmt(rg.p90)}</p>
                                    {rg.hit !== null && <p className={cn("mt-1 text-sm font-semibold", rg.hit >= 0.6 ? "text-emerald-700" : rg.hit >= 0.35 ? "text-amber-700" : "text-red-600")}>فرصة تحقيق الهدف {Math.round(rg.hit * 100)}%</p>}
                                </div>
                            );
                        })}
                    </div>
                </section>
            ) : (
                <section className="rounded-2xl border bg-card p-5 text-sm leading-7">
                    <p className="font-semibold">من غير أهداف: لو كمّلت بنفس الإعلان ({egp(base.adsPerDay)} في اليوم)</p>
                    <p>هتقفل {monthLabel(month)} على حوالي <b>{int(now.collected)}</b> أوردر متسلّم و<b>{egp(now.revenue)}</b> مبيعات متسلّمة و<b>{egp(now.net)}</b> صافي.
                        أعلى ربح ممكن بالإعلان لوحده: <b>{egp(p.best.net)}</b> عند {egp(p.best.adsPerDay)} إعلان في اليوم
                        {p.best.adsPerDay > base.adsPerDay * 1.5 ? ` (${(p.best.adsPerDay / Math.max(1, base.adsPerDay)).toFixed(1)} مرة الإعلان دلوقتي، وعمره ما اتجرّب، فده تقدير ضعيف)` : ""}.</p>
                </section>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
                {/* The funnel: now and the plan. */}
                <section className="overflow-hidden rounded-2xl border bg-card">
                    <h2 className="border-b p-4 font-bold">القمع: دلوقتي والخطة</h2>
                    <table className="w-full text-sm">
                        <thead className="bg-muted/40 text-muted-foreground"><tr>
                            <th className="p-3 text-start font-medium"></th><th className="p-3 text-end font-medium">لو كمّلت زي ما انت</th>
                            <th className="p-3 text-end font-medium">{hasTargets ? "الخطة" : "أعلى ربح"}</th>
                        </tr></thead>
                        <tbody className="divide-y tabular-nums">
                            {funnel(now).map((row, i) => (
                                <tr key={row.label}>
                                    <td className="p-3">{row.label}</td><td className="p-3 text-end">{row.v}</td>
                                    <td className="p-3 text-end font-semibold">{funnel(hasTargets ? plan : p.best)[i].v}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <p className="border-t p-3 text-xs leading-6 text-muted-foreground">
                        من كل أوردر داخل بيتأكد {pct(base.confirm)} (آخر 14 يوم)، ومن المتأكد بيتسلّم ويتحصّل {pct(base.deliver)} (آخر 3 شهور).
                        الأوردر المتسلّم: {egp(base.aov)} مبيعات و{egp(base.gain)} بعد البضاعة والشحن. المصاريف الثابتة {egp(base.fixed)}، والتغليف وغيره {base.varPerConfirmed.toFixed(1)} ج للمتأكد.
                        {current && <> الأوردرات اللي دخلت خلاص محسوبة زي التوقّع، والخطة للـ {days.toFixed(1)} يوم الباقيين.</>}
                    </p>
                </section>

                {/* Each target's spend. */}
                <section className="rounded-2xl border bg-card">
                    <h2 className="border-b p-4 font-bold">كل هدف محتاج إيه</h2>
                    {p.needs.length ? (
                        <ul className="divide-y">
                            {p.needs.map(n => {
                                const o = n.adsPerDay !== null ? outcome({ ...base, beta }, n.adsPerDay) : null;
                                const rules = p.ruling === n;
                                return (
                                    <li key={n.target} className={cn("p-4", rules && "bg-primary/5")}>
                                        <p className="flex flex-wrap items-center gap-2 font-semibold">
                                            {TARGET_AR[n.target]}: {n.target === "collected" ? int(n.wanted) : egp(n.wanted)}
                                            {rules && <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">ده اللي بيحكم</span>}
                                        </p>
                                        <p className="mt-1 text-sm text-muted-foreground">
                                            {n.reason === "done" ? "متحقق من الأوردرات اللي دخلت وبأقل إعلان."
                                                : n.reason === "ceiling" ? `فوق أعلى ربح ممكن بالإعلان لوحده (${egp(p.best.net)} عند ${egp(p.best.adsPerDay)} في اليوم): بعد كده كل جنيه إعلان بيرجع أقل من جنيه.`
                                                : o ? `إعلان ${egp(n.adsPerDay!)} في اليوم ← ${int(perDay(o.orders))} أوردر داخل و${int(perDay(o.orders * base.confirm))} متأكد في اليوم.` : "مش ممكن."}
                                        </p>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : <p className="p-4 text-sm text-muted-foreground">حط هدف أو أكتر فوق.</p>}
                </section>
            </div>

            {/* The levers. */}
            <section className="rounded-2xl border bg-card">
                <div className="border-b p-4">
                    <h2 className="font-bold">تشتغل على إيه الأول؟</h2>
                    <p className="mt-1 text-sm text-muted-foreground">كل تحسين بيزوّد صافي الشهر قد إيه، على نفس الإعلان{hasTargets ? " بتاع الخطة" : ""}.</p>
                </div>
                <ul className="divide-y">
                    {p.levers.map(l => {
                        const max = Math.max(1, ...p.levers.map(x => Math.abs(x.value)));
                        return (
                            <li key={l.key} className="grid gap-2 p-4 sm:grid-cols-[1fr_12rem_7rem] sm:items-center">
                                <span>{l.label}</span>
                                <span className="h-2.5 overflow-hidden rounded-full bg-muted" dir="ltr">
                                    <span className={cn("block h-full rounded-full", l.value >= 0 ? "bg-emerald-500" : "bg-red-500")} style={{ width: `${(Math.abs(l.value) / max) * 100}%` }} />
                                </span>
                                <b className={cn("text-end tabular-nums", l.value < 0 && "text-red-600")}>{l.value >= 0 ? "+" : ""}{egp(l.value)}</b>
                            </li>
                        );
                    })}
                </ul>
            </section>

            {/* The products. */}
            {products && products.list.length > 0 && (
                <section className="overflow-hidden rounded-2xl border bg-card">
                    <div className="border-b p-4">
                        <h2 className="font-bold">المنتجات: نزوّد فين؟</h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                            من آخر تحليل للإعلانات ({new Date(products.ranAt).toLocaleDateString("ar-EG", { day: "numeric", month: "long" })}). الأوردر الجاي بيتكلّف تكلفة الأوردر ÷ {beta}، ولو أقل من نقطة التعادل فيه مساحة نزوّد، بشرط البضاعة تكفي.
                        </p>
                    </div>
                    {/* Scrolls on its own: a wide table must not widen the page on a phone. */}
                    <div className="overflow-x-auto [contain:inline-size]">
                        <table className="w-full min-w-[640px] text-sm">
                            <thead className="bg-muted/40 text-muted-foreground"><tr>
                                <th className="p-3 text-start font-medium">المنتج</th><th className="p-3 text-end font-medium">صرف</th>
                                <th className="p-3 text-end font-medium">تكلفة الأوردر</th><th className="p-3 text-end font-medium">الأوردر الجاي</th>
                                <th className="p-3 text-end font-medium">نقطة التعادل</th><th className="p-3 text-end font-medium">المخزون يكفي</th>
                                <th className="p-3 text-start font-medium">الخطة</th>
                            </tr></thead>
                            <tbody className="divide-y tabular-nums">
                                {products.list.filter(x => x.spend > 0 && x.cpo).sort((a, b) => b.spend - a.spend).slice(0, 20).map(x => {
                                    const next = (x.cpo || 0) / beta;
                                    const short = x.stockDays !== null && x.stockDays < 7;
                                    const act = (x.cpo || 0) > x.breakEvenCpo ? { t: "قلّل أو وقّف", c: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" }
                                        : next > x.breakEvenCpo ? { t: "ثبّت: عند حدّه", c: "bg-muted text-foreground" }
                                        : short ? { t: "اطلب بضاعة قبل ما تزوّد", c: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" }
                                        : { t: "زوّد 20%", c: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" };
                                    return (
                                        <tr key={x.productId}>
                                            <td className="max-w-56 truncate p-3">{x.name}</td>
                                            <td className="p-3 text-end">{egp(x.spend)}</td>
                                            <td className="p-3 text-end">{egp(x.cpo || 0)}</td>
                                            <td className={cn("p-3 text-end", next > x.breakEvenCpo && "text-red-600")}>{egp(next)}</td>
                                            <td className="p-3 text-end">{egp(x.breakEvenCpo)}</td>
                                            <td className={cn("p-3 text-end", short && "font-semibold text-amber-700")}>{x.stockDays === null ? "—" : `${x.stockDays.toFixed(1)} يوم`}</td>
                                            <td className="p-3"><span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", act.c)}>{act.t}</span></td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}

            <details className="rounded-2xl border bg-card p-4 text-sm leading-7">
                <summary className="cursor-pointer font-semibold">الحسبة دي مبنية على إيه؟</summary>
                <ul className="mt-2 list-disc space-y-1 ps-5 text-muted-foreground">
                    <li>الأوردرات الداخلة والمتأكدة في اليوم والإعلان في اليوم: آخر 14 يوم ({int(r.ordersPerDay)} أوردر، {r.confirmedPerDay.toFixed(1)} متأكد، {egp(base.adsPerDay)} إعلان بالضريبة).</li>
                    <li>التسليم ومتوسط الأوردر المتسلّم: آخر 3 شهور كاملة، زي التوقّع في «صافي الأرباح».</li>
                    <li>الإعلان: كل ما يزيد، الأوردرات بتزيد بنسبة أقل. بمعامل {beta}: زيادة الإعلان 10% بتجيب حوالي {((Math.pow(1.1, beta) - 1) * 100).toFixed(1)}% أوردرات زيادة. من أكتوبر لنوفمبر الإعلان زاد 26% والأوردرات 17%، يعني حوالي 0.7.</li>
                    <li>الرينج: الخطة اتحسبت 2,000 مرة، والمعامل ونسب التأكيد والتسليم وعدد الأوردرات ومتوسط الأوردر بيتغيّروا كل مرة في حدود اللي بيحصل من شهر للتاني.</li>
                    <li>لسه ناقص: تكلفة التغليف للأوردر ورسوم التحصيل والمرتجع عند شركة الشحن مش متسجّلين، فالربح ممكن يطلع أعلى شوية من الحقيقة.</li>
                </ul>
            </details>
        </div>
    );
}
