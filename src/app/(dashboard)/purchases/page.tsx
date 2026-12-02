"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, CircleAlert, ClipboardList, HandCoins, Loader2, MapPin, PackageCheck, PackageX, RefreshCw, Search, ShoppingCart, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PurchaseListPdf } from "@/components/purchases/purchase-list-pdf";
import { StockToBuy } from "@/components/purchases/stock-to-buy";
import { OPEN_STATUSES, isReturnProduct } from "@/lib/purchases/purchase-list";
import { ZONE_LABEL, rankForPrep, waitedLabel, type PrepItem, type PrepOrder, type Ranked } from "@/lib/purchases/prep-priority";
import { arabicProductLabel } from "@/lib/orders/product-label";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";
import { logBusinessAction } from "@/lib/logs/actions-logger";
import { syncStatusToEasyOrders } from "@/lib/easyorders";

/**
 * التحضير والمشتريات: the confirmed orders waiting at the shelf (Pending,
 * Processing), in the order to prepare them (lib/purchases/prep-priority.ts),
 * which of them the shelf can fill now, the pieces they need, and what to buy.
 */

const SHOWN = 30;
const money = (n: number) => `${Math.round(n).toLocaleString("en-US")} ج`;
const fold = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\s\-_#]+/g, "");

type Row = {
    id: string; created_at: string; status: string; paid_amount: number | null; total_amount: number | null; notes: string | null;
    customer_info: { name?: string; phone?: string; governorate?: string; address?: string } | null;
    order_items: {
        quantity: number | null; variant_id: string | null; unmapped_name: string | null;
        variants: { id: string; title: string | null; sku: string | null; stock_qty: number | null; cost_price: number | null;
            products: { id: string; name: string | null; description: string | null; image_url: string | null } | null } | null;
    }[];
};

async function loadOrders(businessId: string): Promise<PrepOrder[]> {
    const rows: Row[] = [];
    for (let from = 0; ; from += 500) {
        const { data, error } = await supabase.from("orders")
            .select("id, created_at, status, paid_amount, total_amount, notes, customer_info, order_items(quantity, variant_id, unmapped_name, variants(id, title, sku, stock_qty, cost_price, products(id, name, description, image_url)))")
            .eq("business_id", businessId).in("status", OPEN_STATUSES).order("created_at", { ascending: true }).range(from, from + 499);
        if (error) throw error;
        rows.push(...((data || []) as unknown as Row[]));
        if (!data || data.length < 500) break;
    }
    return rows.map(r => ({
        id: r.id, created_at: r.created_at, status: r.status, paid: Number(r.paid_amount) || 0, total: Number(r.total_amount) || 0, notes: r.notes,
        customer: {
            name: r.customer_info?.name?.trim() || "عميل", phone: r.customer_info?.phone || "",
            governorate: r.customer_info?.governorate || null, address: r.customer_info?.address || "",
        },
        items: (r.order_items || []).filter(i => !isReturnProduct(i.variants?.products?.name || i.unmapped_name)).map((i): PrepItem => {
            const v = i.variants, p = v?.products;
            return {
                variantId: v?.id || i.variant_id || null, quantity: Number(i.quantity) || 1, productId: p?.id || null,
                name: p?.name || i.unmapped_name || "منتج مش مربوط", arabic: arabicProductLabel(p?.description),
                variantTitle: v?.title && v.title !== "Default" ? v.title : null, sku: String(v?.sku || "").trim(),
                image: p?.image_url || null, cost: Number(v?.cost_price) || 0, stock: Number(v?.stock_qty) || 0,
            };
        }),
    }));
}

function ProductPicture({ src, size = 56 }: { src: string | null; size?: number }) {
    const [failed, setFailed] = useState(false);
    return (
        <div className="shrink-0 overflow-hidden rounded-lg border bg-muted/40" style={{ width: size, height: size }}>
            {src && !failed
                ? <img src={src} alt="" loading="lazy" className="h-full w-full object-contain" onError={() => setFailed(true)} />
                : <div className="flex h-full w-full items-center justify-center text-muted-foreground"><ShoppingCart className="h-5 w-5" /></div>}
        </div>
    );
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Check; label: string; value: string; tone: string }) {
    return (
        <div className="rounded-2xl border bg-card p-4">
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className={cn("h-4 w-4", tone)} />{label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
        </div>
    );
}

export default function PurchasesPage() {
    const { activeBusiness, currentUser } = useBusiness();
    const businessId = activeBusiness?.id;
    const [orders, setOrders] = useState<PrepOrder[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [query, setQuery] = useState("");
    const [gov, setGov] = useState("all");
    const [tab, setTab] = useState("ready");
    const [shown, setShown] = useState(SHOWN);
    const [picked, setPicked] = useState<Record<string, Set<number>>>({});
    const [busy, setBusy] = useState<Set<string>>(new Set());

    const load = useCallback(async () => {
        if (!businessId) return;
        setFailed(false);
        try { setOrders(await loadOrders(businessId)); }
        catch (e) { console.error("purchases: orders", e); setFailed(true); setOrders([]); }
    }, [businessId]);
    useEffect(() => { setOrders(null); load(); }, [load]);
    useEffect(() => { setShown(SHOWN); }, [query, gov, tab]);

    const ranked = useMemo(() => rankForPrep(orders || []), [orders]);

    const q = fold(query.trim());
    const itemMatches = (it: PrepItem) => !q || [it.name, it.arabic || "", it.sku, it.variantTitle || ""].some(s => fold(s).includes(q));
    const orderMatches = (o: Ranked) => !q || o.items.some(itemMatches) || fold(o.id.slice(0, 8)).includes(q) || fold(o.customer.name).includes(q) || o.customer.phone.includes(query.trim());
    const govKey = (o: PrepOrder) => normalizeGovernorate(o.customer.governorate) || o.customer.governorate || "";
    const visible = ranked.filter(o => (gov === "all" || govKey(o) === gov) && orderMatches(o));
    const ready = visible.filter(o => o.ready);
    const waiting = visible.filter(o => !o.ready);

    const govs = useMemo(() => {
        const m = new Map<string, number>();
        for (const o of ranked) { const g = govKey(o); if (g) m.set(g, (m.get(g) || 0) + 1); }
        return [...m].sort((a, b) => b[1] - a[1]);
    }, [ranked]);

    // The pieces these orders need, a product a row.
    const pieces = useMemo(() => {
        const m = new Map<string, { item: PrepItem; need: number; orders: number; readyNeed: number }>();
        for (const o of visible) for (const it of o.items) {
            const key = it.variantId || `x:${it.name}`;
            const r = m.get(key) || { item: it, need: 0, orders: 0, readyNeed: 0 };
            r.need += it.quantity; r.orders += 1; if (o.ready) r.readyNeed += it.quantity;
            m.set(key, r);
        }
        return [...m.values()].filter(r => itemMatches(r.item)).map(r => ({
            ...r, short: r.item.variantId ? Math.max(0, r.need - Math.max(0, r.item.stock)) : 0,
        })).sort((a, b) => b.short * (b.item.cost || 1) - a.short * (a.item.cost || 1) || b.short - a.short || b.need - a.need);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible.map(o => o.id).join(","), q]);
    const shortCost = pieces.reduce((a, r) => a + r.short * r.item.cost, 0);
    const shortPieces = pieces.reduce((a, r) => a + r.short, 0);

    const togglePiece = (orderId: string, i: number) => setPicked(prev => {
        const s = new Set(prev[orderId] || []);
        if (s.has(i)) s.delete(i); else s.add(i);
        return { ...prev, [orderId]: s };
    });

    const prepare = async (o: Ranked) => {
        if (!businessId || busy.has(o.id)) return;
        setBusy(prev => new Set(prev).add(o.id));
        try {
            // Only while it is still waiting at the shelf: someone may have moved it meanwhile.
            const { data, error } = await supabase.from("orders").update({ status: "Prepared" })
                .eq("business_id", businessId).eq("id", o.id).in("status", OPEN_STATUSES).select("id");
            if (error) throw error;
            if (!data?.length) {
                toast.warning(`#${o.id.slice(0, 8).toUpperCase()} اتغيّرت حالته من مكان تاني، فشلناه من القايمة.`);
            } else {
                toast.success(`#${o.id.slice(0, 8).toUpperCase()} اتجهّز ✓`);
                logBusinessAction({
                    businessId, userEmail: currentUser?.email || "Staff", actionType: "update_status", entityType: "order", entityId: o.id,
                    entityName: `Order #${o.id.slice(0, 8)} (${o.customer.name})`, changes: [{ field: "Status", old_value: o.status, new_value: "Prepared" }],
                    metadata: { from_page: "purchases", priority_rank: o.rank },
                });
                syncStatusToEasyOrders(o.id, "Prepared", businessId).catch(err => console.error("EasyOrders status sync", err));
            }
            // Off the list, and its pieces off the shelf (the database did the same).
            setOrders(prev => {
                if (!prev) return prev;
                const used = new Map<string, number>();
                if (data?.length) for (const it of o.items) if (it.variantId) used.set(it.variantId, (used.get(it.variantId) || 0) + it.quantity);
                return prev.filter(x => x.id !== o.id).map(x => ({ ...x, items: x.items.map(it => (it.variantId && used.has(it.variantId) ? { ...it, stock: it.stock - used.get(it.variantId)! } : it)) }));
            });
            setPicked(prev => { const n = { ...prev }; delete n[o.id]; return n; });
        } catch (e) {
            console.error("prepare", e);
            toast.error("ماقدرناش نحوّله لـ «اتجهّز». جرّب تاني.");
        } finally {
            setBusy(prev => { const n = new Set(prev); n.delete(o.id); return n; });
        }
    };

    const list = tab === "ready" ? ready : waiting;

    return (
        <div className="space-y-6" dir="rtl">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">التحضير والمشتريات</h1>
                    <p className="mt-1 text-muted-foreground">الأوردرات المتأكدة اللي مستنية تتجهّز، بالترتيب اللي تبدأ بيه، والبضاعة الناقصة عشانها.</p>
                </div>
                <div className="flex items-center gap-2">
                    <Button variant="outline" size="icon" onClick={() => { setOrders(null); load(); }} aria-label="حدّث"><RefreshCw className="h-4 w-4" /></Button>
                    {activeBusiness && <PurchaseListPdf businessId={activeBusiness.id} businessName={activeBusiness.name} />}
                </div>
            </div>

            {!orders ? (
                <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
            ) : (
                <>
                    {failed && <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">ماقدرناش نجيب الأوردرات. دوس «حدّث» وجرّب تاني.</p>}
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <Stat icon={PackageCheck} tone="text-emerald-600" label="جاهزين يتجهّزوا" value={ready.length.toLocaleString("en-US")} />
                        <Stat icon={PackageX} tone="text-amber-600" label="ناقصهم بضاعة" value={waiting.length.toLocaleString("en-US")} />
                        <Stat icon={ShoppingCart} tone="text-red-600" label="قطع ناقصة" value={shortPieces.toLocaleString("en-US")} />
                        <Stat icon={HandCoins} tone="text-sky-600" label="تكلفة الناقص" value={money(shortCost)} />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-60 flex-1">
                            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="دوّر باسم المنتج أو كوده (أو رقم الأوردر، أو العميل)" className="h-11 ps-9 pe-9" />
                            {query && (
                                <button type="button" onClick={() => setQuery("")} className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted" aria-label="امسح البحث">
                                    <X className="h-4 w-4" />
                                </button>
                            )}
                        </div>
                        <Select value={gov} onValueChange={setGov}>
                            <SelectTrigger className="h-11 w-48"><MapPin className="h-4 w-4 text-muted-foreground" /><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">كل المحافظات</SelectItem>
                                {govs.map(([g, n]) => <SelectItem key={g} value={g}>{governorateArabic(g) || g} ({n})</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>

                    <Tabs value={tab} onValueChange={setTab}>
                        <TabsList className="h-auto flex-wrap">
                            <TabsTrigger value="ready">حضّر بالترتيب ({ready.length})</TabsTrigger>
                            <TabsTrigger value="waiting">ناقصهم بضاعة ({waiting.length})</TabsTrigger>
                            <TabsTrigger value="pieces">القطع المطلوبة ({pieces.length})</TabsTrigger>
                            <TabsTrigger value="buy">نشتري إيه</TabsTrigger>
                        </TabsList>

                        {(["ready", "waiting"] as const).map(k => (
                            <TabsContent key={k} value={k} className="mt-4 space-y-3">
                                <p className="text-sm text-muted-foreground">
                                    {k === "ready"
                                        ? "الترتيب: اللي دافع عربون الأول، بعدين الأقدم، وفي نفس اليوم الأقرب للمخزن. كل الأوردرات دي قطعها موجودة في المخزن بعد ما اللي قبلها ياخد قطعه."
                                        : "دول ناقصهم قطع في المخزن بعد ما الأوردرات اللي قبلهم في الترتيب تاخد قطعها. أول ما البضاعة توصل بيرجعوا «حضّر بالترتيب» لوحدهم."}
                                </p>
                                {list.length === 0 ? (
                                    <div className="rounded-2xl border border-dashed py-14 text-center text-muted-foreground">
                                        {q || gov !== "all" ? "مفيش أوردرات بالبحث ده." : k === "ready" ? "مفيش أوردرات جاهزة دلوقتي 👌" : "كل الأوردرات قطعها موجودة 👌"}
                                    </div>
                                ) : (
                                    <>
                                        <ol className="space-y-3">
                                            {list.slice(0, shown).map(o => (
                                                <OrderCard key={o.id} o={o} picked={picked[o.id] || new Set()} busy={busy.has(o.id)} highlight={it => !!q && itemMatches(it)}
                                                    onPick={i => togglePiece(o.id, i)} onPrepare={() => prepare(o)} />
                                            ))}
                                        </ol>
                                        {list.length > shown && (
                                            <Button variant="outline" className="w-full" onClick={() => setShown(s => s + SHOWN)}>اعرض كمان ({list.length - shown})</Button>
                                        )}
                                    </>
                                )}
                            </TabsContent>
                        ))}

                        <TabsContent value="pieces" className="mt-4">
                            {pieces.length === 0 ? (
                                <div className="rounded-2xl border border-dashed py-14 text-center text-muted-foreground">مفيش قطع مطلوبة{q ? " بالبحث ده" : ""}.</div>
                            ) : (
                                <div className="space-y-5">
                                    {[
                                        { key: "buy", rows: pieces.filter(r => r.short > 0), title: "لازم نشتري", sub: `${shortPieces.toLocaleString("en-US")} قطعة بـ ${money(shortCost)}: المخزن مش مكفّي الأوردرات اللي مستنية` },
                                        { key: "ok", rows: pieces.filter(r => r.short <= 0), title: "موجود في المخزن", sub: "المخزن مكفّي كل الأوردرات اللي مستنية منه" },
                                    ].filter(g => g.rows.length).map(g => (
                                        <section key={g.key} className={cn("overflow-hidden rounded-2xl border bg-card", g.key === "buy" && "border-red-200 dark:border-red-900")}>
                                            <div className={cn("flex flex-wrap items-baseline justify-between gap-2 border-b px-4 py-3", g.key === "buy" ? "bg-red-50 dark:bg-red-950/40" : "bg-emerald-50/60 dark:bg-emerald-950/30")}>
                                                <h3 className={cn("text-lg font-bold", g.key === "buy" ? "text-red-800 dark:text-red-300" : "text-emerald-800 dark:text-emerald-300")}>{g.title} ({g.rows.length})</h3>
                                                <p className="text-sm text-muted-foreground">{g.sub}</p>
                                            </div>
                                            <div className="divide-y">
                                                {g.rows.map(r => (
                                                    <button key={r.item.variantId || r.item.name} type="button" onClick={() => { setQuery(r.item.sku || r.item.name); setTab(r.short > 0 ? "waiting" : "ready"); }}
                                                        className={cn("flex w-full flex-wrap items-center gap-3 p-3 text-start hover:bg-muted/40", r.short > 0 && "border-s-4 border-s-red-500")}>
                                                        <ProductPicture src={r.item.image} size={56} />
                                                        <div className="min-w-40 flex-1">
                                                            <p className="truncate font-semibold">{r.item.arabic || r.item.name}</p>
                                                            <p className="truncate text-xs text-muted-foreground" dir="auto">{[r.item.sku, r.item.variantTitle].filter(Boolean).join(" · ") || r.item.name}</p>
                                                            <p className="mt-1 text-xs text-muted-foreground">في {r.orders.toLocaleString("en-US")} أوردر</p>
                                                        </div>
                                                        <div className="flex items-center gap-4 text-center text-sm tabular-nums">
                                                            <span><span className="block text-xs text-muted-foreground">مطلوب</span><b className="text-lg">{r.need}</b></span>
                                                            <span><span className="block text-xs text-muted-foreground">في المخزن</span><b className="text-lg">{Math.max(0, r.item.stock)}</b></span>
                                                            {r.short > 0 ? (
                                                                <span className="min-w-28 rounded-xl bg-red-600 px-3 py-1.5 text-white">
                                                                    <b className="block text-lg leading-tight">اشتري {r.short}</b>
                                                                    <span className="block text-xs opacity-90">{r.item.cost ? money(r.short * r.item.cost) : "من غير تكلفة"}</span>
                                                                </span>
                                                            ) : (
                                                                <span className="flex min-w-28 items-center justify-center gap-1 rounded-xl bg-emerald-100 px-3 py-2.5 font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                                                    <Check className="h-4 w-4" />مغطّي
                                                                </span>
                                                            )}
                                                        </div>
                                                    </button>
                                                ))}
                                            </div>
                                        </section>
                                    ))}
                                </div>
                            )}
                            <p className="mt-2 text-xs text-muted-foreground">الأغلى في الشراء فوق. دوس على أي منتج تشوف الأوردرات اللي فيه.</p>
                        </TabsContent>

                        <TabsContent value="buy" className="mt-4">
                            {businessId && <StockToBuy businessId={businessId} query={query} />}
                        </TabsContent>
                    </Tabs>
                </>
            )}
        </div>
    );
}

function OrderCard({ o, picked, busy, highlight, onPick, onPrepare }: {
    o: Ranked; picked: Set<number>; busy: boolean; highlight: (it: PrepItem) => boolean; onPick: (i: number) => void; onPrepare: () => void;
}) {
    const all = o.items.length > 0 && picked.size === o.items.length;
    const gov = governorateArabic(normalizeGovernorate(o.customer.governorate)) || o.customer.governorate || "من غير محافظة";
    return (
        <li className={cn("rounded-2xl border bg-card p-4", !o.ready && "border-amber-200 dark:border-amber-900")}>
            <div className="flex flex-wrap items-start gap-3">
                <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums",
                    o.ready ? "bg-emerald-600 text-white" : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200")}>{o.rank}</span>
                <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 font-semibold">
                        <span dir="ltr" className="font-mono">#{o.id.slice(0, 8).toUpperCase()}</span>
                        <span className="truncate">{o.customer.name}</span>
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                        {o.paid > 0 && <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">دافع عربون {money(o.paid)}</span>}
                        <span className={cn("rounded-full px-2 py-0.5", o.days >= 2 ? "bg-red-100 font-semibold text-red-800 dark:bg-red-950 dark:text-red-300" : "bg-muted")}>جه {waitedLabel(o.days)}</span>
                        <span className="rounded-full bg-muted px-2 py-0.5" title={ZONE_LABEL[o.zone]}>{gov}</span>
                        {o.status.toLowerCase() === "processing" && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-800 dark:bg-sky-950 dark:text-sky-300">بيتجهّز</span>}
                        <span className="rounded-full bg-muted px-2 py-0.5 tabular-nums">{money(o.total)}</span>
                    </div>
                </div>
                {o.ready && (
                    <Button onClick={onPrepare} disabled={busy} className={cn("h-11 gap-2 font-semibold", all ? "bg-emerald-600 text-white hover:bg-emerald-700" : "")} variant={all ? "default" : "outline"}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}اتجهّز
                    </Button>
                )}
            </div>

            <ul className="mt-3 space-y-2">
                {o.items.map((it, i) => {
                    const short = o.missing.find(m => m.variantId === it.variantId);
                    return (
                        <li key={i}>
                            <label className={cn("flex cursor-pointer items-center gap-3 rounded-xl border p-2 transition-colors",
                                picked.has(i) ? "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40" : "hover:bg-muted/40",
                                highlight(it) && "ring-1 ring-sky-300")}>
                                {o.ready && <Checkbox checked={picked.has(i)} onCheckedChange={() => onPick(i)} aria-label="اتلمّت" />}
                                <ProductPicture src={it.image} />
                                <span className="min-w-0 flex-1">
                                    <span className={cn("block truncate font-medium", picked.has(i) && "text-muted-foreground line-through")}>{it.arabic || it.name}</span>
                                    <span className="block truncate text-xs text-muted-foreground" dir="auto">{[it.sku, it.variantTitle].filter(Boolean).join(" · ") || it.name}</span>
                                    {short && <span className="mt-0.5 block text-xs font-semibold text-red-600">ناقص: محتاج {short.need}، والموجود للأوردر ده {Math.max(0, short.have)}</span>}
                                    {!it.variantId && <span className="mt-0.5 block text-xs text-muted-foreground">منتج مش مربوط بالكتالوج: اتأكد من الرف</span>}
                                </span>
                                <span className="rounded-lg bg-muted px-2.5 py-1 text-lg font-bold tabular-nums">×{it.quantity}</span>
                            </label>
                        </li>
                    );
                })}
            </ul>
            {o.notes?.trim() && <p className="mt-2 flex items-start gap-1.5 text-sm text-muted-foreground"><ClipboardList className="mt-0.5 h-4 w-4 shrink-0" />{o.notes.trim()}</p>}
            {!o.ready && <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-amber-800 dark:text-amber-300"><CircleAlert className="h-4 w-4" />مستني البضاعة الناقصة</p>}
        </li>
    );
}
