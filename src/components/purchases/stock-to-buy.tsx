"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, ShoppingCart } from "lucide-react";
import { cn } from "@/lib/utils";
import { COVER_OPTIONS, HISTORY_DAYS, isReturnProduct, purchaseLines, type PurchaseLine } from "@/lib/purchases/purchase-list";
import { loadPurchaseData, type PurchaseData } from "@/lib/purchases/purchase-data";
import { arabicProductLabel } from "@/lib/orders/product-label";

/**
 * «نشتري إيه» on the Purchases page: the same list as the PDF (what the open
 * orders need, plus the next 3/5/7 days at last week's rate, less the shelf),
 * and the goods sitting on the shelf for longer than two months at that rate.
 */

const money = (n: number) => `${Math.round(n).toLocaleString("en-US")} ج`;
const fold = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\s\-_#]+/g, "");
const SLOW_DAYS = 60;

function Picture({ src }: { src: string | null }) {
    const [failed, setFailed] = useState(false);
    return (
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border bg-muted/40">
            {src && !failed ? <img src={src} alt="" loading="lazy" className="h-full w-full object-contain" onError={() => setFailed(true)} />
                : <div className="flex h-full w-full items-center justify-center text-muted-foreground"><ShoppingCart className="h-4 w-4" /></div>}
        </div>
    );
}

export function StockToBuy({ businessId, query }: { businessId: string; query: string }) {
    const [data, setData] = useState<PurchaseData | null>(null);
    const [failed, setFailed] = useState(false);
    const [cover, setCover] = useState<number>(5);
    useEffect(() => {
        let gone = false;
        setData(null); setFailed(false);
        loadPurchaseData(businessId).then(d => { if (!gone) setData(d); }).catch(e => { console.error("stock to buy", e); if (!gone) setFailed(true); });
        return () => { gone = true; };
    }, [businessId]);

    const q = fold(query.trim());
    const match = (l: { productName: string; arabic: string | null; sku: string; variantTitle: string | null; vendor?: string | null }) =>
        !q || [l.productName, l.arabic || "", l.sku, l.variantTitle || "", l.vendor || ""].some(s => fold(s).includes(q));

    const lines = useMemo(() => (data ? purchaseLines(data.variants, data.sold, data.open, cover) : null), [data, cover]);
    const toBuy = (lines?.toBuy || []).filter(match);
    const total = toBuy.reduce((a, l) => a + l.lineCost, 0);

    // On the shelf for longer than two months at last week's rate (or not sold at all this week).
    const slow = useMemo(() => {
        if (!data) return [];
        return data.variants.filter(v => !v.archived && v.product && !v.product.archived && !isReturnProduct(v.product.name) && (Number(v.stock_qty) || 0) > 0)
            .map(v => {
                const stock = Number(v.stock_qty) || 0, perDay = (data.sold.get(v.id) || 0) / HISTORY_DAYS;
                const days = perDay > 0 ? stock / perDay : Infinity;
                return {
                    id: v.id, productName: String(v.product!.name || "منتج"), arabic: arabicProductLabel(v.product!.description), sku: String(v.sku || "").trim(),
                    variantTitle: v.title && v.title !== "Default" ? v.title : null, image: v.product!.image_url, stock, days, value: stock * (Number(v.cost_price) || 0),
                };
            })
            .filter(r => r.days > SLOW_DAYS).sort((a, b) => b.value - a.value);
    }, [data]);
    const slowShown = slow.filter(match);
    const slowValue = slowShown.reduce((a, r) => a + r.value, 0);

    if (failed) return <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">ماقدرناش نجيب المخزون. جرّب تاني.</p>;
    if (!lines) return <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>;

    const row = (l: PurchaseLine) => (
        <div key={l.variantId} className="flex flex-wrap items-center gap-3 border-s-4 border-s-red-500 p-3">
            <Picture src={l.imageUrl} />
            <div className="min-w-40 flex-1">
                <p className="truncate font-semibold">{l.arabic || l.productName}</p>
                <p className="truncate text-xs text-muted-foreground" dir="auto">{[l.sku, l.variantTitle].filter(Boolean).join(" · ") || l.productName}{l.vendor && <span className="ms-1.5 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800 dark:bg-violet-950 dark:text-violet-300">{l.vendor}</span>}</p>
                <p className="mt-1 text-xs text-muted-foreground">سعر القطعة {l.cost ? money(l.cost) : "مش متسجل"}</p>
            </div>
            <div className="flex items-center gap-4 text-center text-sm tabular-nums">
                <span><span className="block text-xs text-muted-foreground">مطلوب للأوردرات</span><b className={cn("text-lg", l.required > l.stock && "text-red-600")}>{l.required}</b></span>
                <span><span className="block text-xs text-muted-foreground">في المخزن</span><b className="text-lg">{l.stock}</b></span>
                <span className="min-w-28 rounded-xl bg-red-600 px-3 py-1.5 text-white">
                    <b className="block text-lg leading-tight">اشتري {l.buy}</b>
                    <span className="block text-xs opacity-90">{l.cost ? money(l.lineCost) : "من غير تكلفة"}</span>
                </span>
            </div>
        </div>
    );

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                    «نشتري» = المطلوب للأوردرات + اللي هيتباع في الأيام دي (على قد آخر {HISTORY_DAYS} أيام) − اللي في المخزن.
                </p>
                <div className="flex items-center gap-1 rounded-xl border p-1" role="radiogroup" aria-label="يكفي كام يوم">
                    {COVER_OPTIONS.map(d => (
                        <button key={d} type="button" role="radio" aria-checked={cover === d} onClick={() => setCover(d)}
                            className={cn("rounded-lg px-3 py-1.5 text-sm font-semibold", cover === d ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                            {d} أيام
                        </button>
                    ))}
                </div>
            </div>

            <section className="overflow-hidden rounded-2xl border border-red-200 bg-card dark:border-red-900">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b bg-red-50 px-4 py-3 dark:bg-red-950/40">
                    <h3 className="text-lg font-bold text-red-800 dark:text-red-300">نشتري ({toBuy.length} صنف)</h3>
                    <span className="text-sm">{toBuy.reduce((a, l) => a + l.buy, 0).toLocaleString("en-US")} قطعة · الإجمالي <b className="tabular-nums">{money(total)}</b></span>
                </div>
                {toBuy.length ? <div className="divide-y">{toBuy.map(row)}</div>
                    : <p className="p-6 text-center text-muted-foreground">المخزن مكفّي {cover} أيام{q ? " (بالبحث ده)" : ""} 👌</p>}
            </section>

            {slowShown.length > 0 && (
                <section className="rounded-2xl border bg-card">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
                        <div>
                            <h3 className="font-bold">مخزون راكد ({slowShown.length})</h3>
                            <p className="text-xs text-muted-foreground">يكفي أكتر من {SLOW_DAYS} يوم على قد بيع آخر أسبوع، أو ماتباعش خالص الأسبوع ده: ماتشتريش منه، وفكّر في عرض.</p>
                        </div>
                        <span className="text-sm">قيمته بالتكلفة: <b className="tabular-nums">{money(slowValue)}</b></span>
                    </div>
                    <div className="divide-y">
                        {slowShown.slice(0, 60).map(r => (
                            <div key={r.id} className="flex flex-wrap items-center gap-3 p-3">
                                <Picture src={r.image} />
                                <div className="min-w-40 flex-1">
                                    <p className="truncate font-semibold">{r.arabic || r.productName}</p>
                                    <p className="truncate text-xs text-muted-foreground" dir="auto">{[r.sku, r.variantTitle].filter(Boolean).join(" · ") || r.productName}</p>
                                </div>
                                <div className="grid grid-cols-3 gap-3 text-center text-sm tabular-nums">
                                    <span><span className="block text-xs text-muted-foreground">في المخزن</span><b>{r.stock}</b></span>
                                    <span><span className="block text-xs text-muted-foreground">يكفي</span><b>{Number.isFinite(r.days) ? `${Math.round(r.days)} يوم` : "مابيتباعش"}</b></span>
                                    <span><span className="block text-xs text-muted-foreground">قيمته</span><b>{money(r.value)}</b></span>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            )}
        </div>
    );
}
