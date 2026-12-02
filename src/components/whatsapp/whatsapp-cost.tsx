"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { cairoDate } from "@/lib/cairo-day";
import { CATEGORIES, CATEGORY_AR, EGP_PER_USD, FREE_SERVICE_A_MONTH, PRICE_USD, type Category, type CostReport } from "@/lib/whatsapp/cost";

/**
 * Settings → WhatsApp → «التكلفة» (api/whatsapp/cost): what the number sent
 * and cost in a period, and, for a period that runs past today, what it will
 * cost by its end at the last 7 days' rate.
 */

const egp = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 1 : 0 })} ج`;
const int = (n: number) => Math.round(n).toLocaleString("en-US");
const COLOR: Record<Category, string> = { service: "bg-sky-500", utility: "bg-emerald-500", marketing: "bg-amber-500" };

const shift = (ymd: string, n: number) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const monthEnd = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const prevMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };

type Preset = "this" | "last" | "7" | "30" | "custom";

export function WhatsAppCost({ businessId }: { businessId: string }) {
    const today = cairoDate();
    const [preset, setPreset] = useState<Preset>("this");
    const [custom, setCustom] = useState({ from: shift(today, -13), to: today });
    const period = useMemo(() => {
        const ym = today.slice(0, 7);
        if (preset === "this") return { from: `${ym}-01`, to: monthEnd(ym) };
        if (preset === "last") { const p = prevMonth(ym); return { from: `${p}-01`, to: monthEnd(p) }; }
        if (preset === "7") return { from: shift(today, -6), to: today };
        if (preset === "30") return { from: shift(today, -29), to: today };
        return custom;
    }, [preset, custom, today]);

    const [r, setR] = useState<CostReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (!period.from || !period.to || period.from > period.to) return;
        let gone = false;
        setR(null); setError(null);
        fetch(`/api/whatsapp/cost?business_id=${businessId}&from=${period.from}&to=${period.to}`)
            .then(async res => { const body = await res.json(); if (!res.ok) throw new Error(body.error || "حصلت مشكلة"); return body as CostReport; })
            .then(b => { if (!gone) setR(b); }).catch(e => { if (!gone) setError((e as Error).message); });
        return () => { gone = true; };
    }, [businessId, period.from, period.to]);

    const PRESETS: [Preset, string][] = [["this", "الشهر ده"], ["last", "الشهر اللي فات"], ["7", "آخر 7 أيام"], ["30", "آخر 30 يوم"], ["custom", "فترة تانية"]];
    const max = r ? Math.max(1, ...r.days.map(d => CATEGORIES.reduce((a, c) => a + d.sent[c], 0))) : 1;
    const sentTotal = r ? CATEGORIES.reduce((a, c) => a + r.sent[c], 0) : 0;

    return (
        <section className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
                {PRESETS.map(([k, label]) => (
                    <button key={k} type="button" onClick={() => setPreset(k)}
                        className={cn("rounded-full border px-3 py-1.5 text-sm font-medium", preset === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                        {label}
                    </button>
                ))}
                {preset === "custom" && (
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                        من <Input type="date" className="h-9 w-40" value={custom.from} max={custom.to} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} />
                        لـ <Input type="date" className="h-9 w-40" value={custom.to} min={custom.from} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} />
                    </span>
                )}
            </div>

            {error ? <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>
                : !r ? <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>
                : (
                    <>
                        <div className={cn("grid gap-4", r.forecast ? "md:grid-cols-3" : "md:grid-cols-2")}>
                            <div className="rounded-2xl border bg-card p-5">
                                <p className="text-sm text-muted-foreground">اتصرف {r.forecast ? "لحد النهارده" : "في الفترة دي"}</p>
                                <p className="mt-1 text-4xl font-bold tabular-nums">{egp(r.egp)}</p>
                                <p className="mt-1 text-sm text-muted-foreground">${r.usd.toFixed(2)} · {int(sentTotal)} رسالة</p>
                            </div>
                            {r.forecast && (
                                <div className="rounded-2xl border border-sky-200 bg-sky-50 p-5 dark:border-sky-900 dark:bg-sky-950/40">
                                    <p className="text-sm text-muted-foreground">متوقّع لحد {r.to}</p>
                                    <p className="mt-1 text-4xl font-bold tabular-nums text-sky-800 dark:text-sky-300">{egp(r.forecast.egp)}</p>
                                    <p className="mt-1 text-sm text-muted-foreground">الأيام الباقية على قد متوسط آخر 7 أيام</p>
                                </div>
                            )}
                            <div className="rounded-2xl border bg-card p-5">
                                <p className="text-sm text-muted-foreground">حسب فاتورة ميتا</p>
                                {r.meta.ok ? (
                                    <>
                                        <p className="mt-1 text-4xl font-bold tabular-nums">{egp(r.meta.usd * EGP_PER_USD)}</p>
                                        <p className="mt-1 text-sm text-muted-foreground">${r.meta.usd.toFixed(2)} لحد النهارده</p>
                                    </>
                                ) : <p className="mt-2 text-sm text-muted-foreground">ماقدرناش نقرا أرقام ميتا دلوقتي ({r.meta.error}). الأرقام هنا تقدير من الرسايل اللي اتبعتت.</p>}
                            </div>
                        </div>

                        <div className="overflow-hidden rounded-2xl border bg-card">
                            <table className="w-full text-sm">
                                <thead className="bg-muted/50 text-muted-foreground"><tr>
                                    <th className="p-3 text-start font-medium">النوع</th><th className="p-3 text-end font-medium">اتبعت</th>
                                    <th className="p-3 text-end font-medium">مدفوع</th><th className="p-3 text-end font-medium">سعر الرسالة</th>
                                    <th className="p-3 text-end font-medium">التكلفة</th>
                                    {r.forecast && <th className="p-3 text-end font-medium">متوقّع آخر الفترة</th>}
                                </tr></thead>
                                <tbody className="divide-y tabular-nums">
                                    {CATEGORIES.map(c => (
                                        <tr key={c}>
                                            <td className="p-3"><span className={cn("me-2 inline-block h-2.5 w-2.5 rounded-full", COLOR[c])} />{CATEGORY_AR[c]}</td>
                                            <td className="p-3 text-end">{int(r.sent[c])}</td>
                                            <td className="p-3 text-end">{int(r.paid[c])}</td>
                                            <td className="p-3 text-end">{egp(PRICE_USD[c] * EGP_PER_USD)}</td>
                                            <td className="p-3 text-end font-semibold">{egp(r.paid[c] * PRICE_USD[c] * EGP_PER_USD)}</td>
                                            {r.forecast && <td className="p-3 text-end">{egp(r.forecast.paid[c] * PRICE_USD[c] * EGP_PER_USD)}</td>}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <p className="border-t p-3 text-xs text-muted-foreground">
                                رسايل الشات: أول {int(FREE_SERVICE_A_MONTH)} في الشهر ببلاش، وبعدها بتتحسب. من رسايل الشات {int(r.byHand)} كتبها المودريتورز بإيدهم و{int(r.bySystem)} بعتها السيستم أوتوماتيك.
                            </p>
                        </div>

                        <div className="rounded-2xl border bg-card p-4">
                            <p className="mb-3 text-sm font-semibold">كل يوم</p>
                            <div className="flex h-40 items-end gap-px" dir="ltr">
                                {r.days.map(d => {
                                    const total = CATEGORIES.reduce((a, c) => a + d.sent[c], 0);
                                    return (
                                        <div key={d.date} className={cn("flex min-w-0 flex-1 flex-col-reverse", d.projected && "opacity-40")} style={{ height: `${(total / max) * 100}%` }}
                                            title={`${d.date}${d.projected ? " (متوقّع)" : ""}: ${CATEGORIES.map(c => `${CATEGORY_AR[c]} ${int(d.sent[c])}`).join("، ")}`}>
                                            {CATEGORIES.map(c => d.sent[c] > 0 && <div key={c} className={COLOR[c]} style={{ height: `${(d.sent[c] / Math.max(1, total)) * 100}%` }} />)}
                                        </div>
                                    );
                                })}
                            </div>
                            <p className="mt-2 flex justify-between text-xs text-muted-foreground" dir="ltr"><span>{r.days[0]?.date}</span><span>{r.days[r.days.length - 1]?.date}</span></p>
                            {r.forecast && <p className="mt-1 text-xs text-muted-foreground">الأعمدة الفاتحة: الأيام الجاية، متوقّعة.</p>}
                        </div>

                        {r.templates.length > 0 && (
                            <div className="rounded-2xl border bg-card">
                                <p className="border-b p-3 text-sm font-semibold">القوالب اللي اتبعتت</p>
                                <ul className="divide-y text-sm">
                                    {r.templates.slice(0, 12).map(t => (
                                        <li key={t.name} className="flex items-center justify-between gap-3 p-3">
                                            <span dir="ltr" className="truncate font-mono text-xs">{t.name}</span>
                                            <span className="flex gap-4 tabular-nums"><span className="text-muted-foreground">{int(t.count)} رسالة</span><b>{egp(t.egp)}</b></span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        <p className="text-xs text-muted-foreground">
                            الأسعار من فاتورة نوفمبر 2026: رسالة الشات وقالب الأوردر بحوالي {egp(PRICE_USD.service * EGP_PER_USD)}، وقالب العروض بحوالي {egp(PRICE_USD.marketing * EGP_PER_USD)}، والدولار بـ {EGP_PER_USD} جنيه بالضريبة. الرسايل اللي فشلت مش محسوبة.
                        </p>
                    </>
                )}
        </section>
    );
}
