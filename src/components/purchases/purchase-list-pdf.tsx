"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileDown, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { COVER_OPTIONS, HISTORY_DAYS, OPEN_STATUSES, purchaseLines, type CatalogVariant, type PurchaseLine } from "@/lib/purchases/purchase-list";

/**
 * «قائمة المشتريات PDF»: what to buy so the stock covers the next 3, 5 or 7
 * days at last week's rate, one product a row with its picture, code and cost.
 *
 * The pages are laid out here and photographed into the PDF, so Arabic and
 * English print exactly as on screen. Pictures come from the store (the
 * catalogue's, else EasyOrders'); one that does not load leaves an empty frame
 * and the list goes on.
 */

const PAGE_W = 794, PAGE_H = 1123; // A4 at 96 dpi
const FIRST_PAGE = 3, PER_PAGE = 4;
const FONT = `Tahoma, "Segoe UI", "Geeza Pro", "Noto Naskh Arabic", Arial, sans-serif`;
const num = (n: number) => Math.round(n).toLocaleString("en-US");
const money = (n: number) => `${num(n)} ج.م`;

type Loaded = { variants: CatalogVariant[]; sold: Map<string, number>; open: Map<string, number>; orders: number };

async function loadData(businessId: string): Promise<Loaded> {
    const variants: CatalogVariant[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("variants")
            .select("id, sku, title, cost_price, stock_qty, track_inventory, archived, product:products(id, name, description, image_url, archived)")
            .eq("business_id", businessId).range(from, from + 999);
        if (error) throw error;
        variants.push(...((data || []) as unknown as CatalogVariant[]));
        if (!data || data.length < 1000) break;
    }
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString();
    const ids: string[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("orders").select("id").eq("business_id", businessId)
            .gte("created_at", since).not("status", "in", "(Cancelled,Unavailable,cancelled,unavailable)").range(from, from + 999);
        if (error) throw error;
        ids.push(...(data || []).map(o => o.id));
        if (!data || data.length < 1000) break;
    }
    const sold = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("order_items").select("variant_id, quantity").in("order_id", ids.slice(i, i + 200));
        if (error) throw error;
        for (const it of data || []) if (it.variant_id) sold.set(it.variant_id, (sold.get(it.variant_id) || 0) + (Number(it.quantity) || 1));
    }
    // Pieces in orders still to be filled (Pending, Processing), whenever placed.
    const openIds: string[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("orders").select("id").eq("business_id", businessId)
            .in("status", OPEN_STATUSES).range(from, from + 999);
        if (error) throw error;
        openIds.push(...(data || []).map(o => o.id));
        if (!data || data.length < 1000) break;
    }
    const open = new Map<string, number>();
    for (let i = 0; i < openIds.length; i += 200) {
        const { data, error } = await supabase.from("order_items").select("variant_id, quantity").in("order_id", openIds.slice(i, i + 200));
        if (error) throw error;
        for (const it of data || []) if (it.variant_id) open.set(it.variant_id, (open.get(it.variant_id) || 0) + (Number(it.quantity) || 1));
    }
    return { variants, sold, open, orders: ids.length };
}

/** A small JPEG of the picture, or null when it cannot be had. */
async function thumbnail(url: string, size = 600): Promise<string | null> {
    try {
        const res = await fetch(url, { mode: "cors", cache: "no-store", signal: AbortSignal.timeout(15_000) });
        if (!res.ok) return null;
        const bmp = await createImageBitmap(await res.blob());
        const k = Math.min(1, size / Math.max(bmp.width, bmp.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bmp.width * k));
        canvas.height = Math.max(1, Math.round(bmp.height * k));
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", 0.9);
    } catch {
        return null;
    }
}

/**
 * Opens the print dialog on the PDF, from a frame on this page (a new tab
 * opened after the work would be stopped as a pop-up). Where the browser will
 * not print a PDF from a frame, the PDF opens in a tab, or downloads.
 */
function printPdf(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const fallback = () => {
        const tab = window.open(url, "_blank");
        if (!tab) {
            const a = document.createElement("a");
            a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        }
    };
    const frame = document.createElement("iframe");
    Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" });
    frame.src = url;
    frame.onload = () => {
        setTimeout(() => {
            try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch { fallback(); }
        }, 300);
    };
    document.body.appendChild(frame);
    // Kept a while: closing the print dialog must not find it gone.
    setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 10 * 60_000);
}

async function pool<T>(items: T[], n: number, work: (item: T) => Promise<void>) {
    const queue = items.slice();
    await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
        for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x);
    }));
}

type Page = { first: boolean; section: "buy" | "untracked"; title?: string; lines: PurchaseLine[] };

function paginate(toBuy: PurchaseLine[], untracked: PurchaseLine[]): Page[] {
    const pages: Page[] = [];
    let i = 0;
    pages.push({ first: true, section: "buy", lines: toBuy.slice(0, FIRST_PAGE) });
    i = FIRST_PAGE;
    while (i < toBuy.length) { pages.push({ first: false, section: "buy", lines: toBuy.slice(i, i + PER_PAGE) }); i += PER_PAGE; }
    for (let j = 0; j < untracked.length; j += PER_PAGE - 1) {
        pages.push({ first: false, section: "untracked", title: j === 0 ? "منتجات مخزونها مش متسجل في السيستم" : undefined, lines: untracked.slice(j, j + PER_PAGE - 1) });
    }
    return pages;
}

export function PurchaseListPdf({ businessId, businessName }: { businessId: string; businessName: string }) {
    const [open, setOpen] = useState(false);
    const [days, setDays] = useState<number>(7);
    const [data, setData] = useState<Loaded | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [pics, setPics] = useState<Record<string, string | null>>({});
    const [render, setRender] = useState(false);
    const pagesRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        let gone = false;
        setLoading(true); setError(null);
        loadData(businessId).then(d => { if (!gone) setData(d); })
            .catch(e => { if (!gone) setError(e?.message || "البيانات ماتحمّلتش، جرّب تاني."); })
            .finally(() => { if (!gone) setLoading(false); });
        return () => { gone = true; };
    }, [open, businessId]);

    const lists = useMemo(() => (data ? purchaseLines(data.variants, data.sold, data.open, days) : null), [data, days]);
    const pages = useMemo(() => (lists ? paginate(lists.toBuy, lists.untracked) : []), [lists]);
    const totals = useMemo(() => ({
        items: lists?.toBuy.length || 0,
        pieces: lists?.toBuy.reduce((s, l) => s + l.buy, 0) || 0,
        cost: lists?.toBuy.reduce((s, l) => s + l.lineCost, 0) || 0,
        required: lists?.toBuy.reduce((s, l) => s + requiredOf(l), 0) || 0,
        requiredCost: lists?.toBuy.reduce((s, l) => s + requiredOf(l) * l.cost, 0) || 0,
    }), [lists]);
    const today = new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" });

    const makePdf = async (mode: "print" | "download") => {
        if (!lists) return;
        const all = [...lists.toBuy, ...lists.untracked];
        if (!all.length) { toast.info("مفيش حاجة محتاجة تتشرى للأيام دي."); return; }
        try {
            // Pictures: the catalogue's, else the store's.
            const products = new Map<string, { id: string; name: string; url: string | null }>();
            for (const l of all) if (!products.has(l.productId)) products.set(l.productId, { id: l.productId, name: l.productName, url: l.imageUrl });
            const missing = [...products.values()].filter(p => !p.url);
            if (missing.length) {
                setBusy("بيدوّر على الصور الناقصة في إيزي أوردرز…");
                const res = await fetch("/api/purchases/product-images", {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ business_id: businessId, products: missing.map(p => ({ id: p.id, name: p.name })) }),
                }).catch(() => null);
                const out = await res?.json().catch(() => null) as { images?: Record<string, string> } | null;
                for (const p of missing) p.url = out?.images?.[p.id] || null;
            }
            const got: Record<string, string | null> = {};
            let done = 0;
            const list = [...products.values()];
            setBusy(`بيحمّل الصور 0/${list.length}`);
            await pool(list, 6, async p => {
                got[p.id] = p.url ? await thumbnail(p.url) : null;
                setBusy(`بيحمّل الصور ${++done}/${list.length}`);
            });
            setPics(got);
            setRender(true);
            // Let the pages lay out with their pictures.
            await new Promise(r => setTimeout(r, 400));
            const nodes = Array.from(pagesRef.current?.querySelectorAll<HTMLElement>("[data-pdf-page]") || []);
            if (!nodes.length) throw new Error("الصفحات ماتجهزتش.");
            const [{ toJpeg }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);
            const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
            for (const [i, node] of nodes.entries()) {
                setBusy(`بيعمل صفحة ${i + 1}/${nodes.length}`);
                const img = await toJpeg(node, { quality: 0.9, pixelRatio: 2, backgroundColor: "#ffffff", skipFonts: true, width: PAGE_W, height: PAGE_H });
                if (i) pdf.addPage();
                pdf.addImage(img, "JPEG", 0, 0, 210, 297);
            }
            const day = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
            const name = `purchases-${day}-${days}days.pdf`;
            if (mode === "download") pdf.save(name);
            else printPdf(pdf.output("blob"), name);
            const noPic = list.filter(p => !got[p.id]).length;
            toast.success(mode === "print" ? "ملف المشتريات اتفتح للطباعة" : "اتحمّل ملف المشتريات", { description: noPic ? `${noPic} منتج من غير صورة (الصورة ماتحمّلتش أو مش موجودة).` : undefined });
        } catch (e) {
            console.error("purchase pdf", e);
            toast.error(e instanceof Error ? e.message : "الملف ماتعملش، جرّب تاني.");
        } finally {
            setBusy(null);
            setRender(false);
        }
    };

    return (
        <>
            <Button variant="outline" className="gap-2" onClick={() => setOpen(true)}>
                <FileDown className="h-4 w-4" />قائمة المشتريات PDF
            </Button>
            <Dialog open={open} onOpenChange={o => { if (!busy) setOpen(o); }}>
                <DialogContent dir="rtl" className="max-w-lg">
                    <DialogHeader className="ps-8 text-start">
                        <DialogTitle>قائمة المشتريات</DialogTitle>
                        <DialogDescription>
                            «المطلوب» = القطع اللي في الأوردرات اللي حالتها Pending وProcessing دلوقتي.
                            «المقترح» = المطلوب + اللي هيتباع في الأيام اللي هتختارها (على قد آخر {HISTORY_DAYS} أيام) − المخزون. منتج «Return Order» مش محسوب.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div>
                            <p className="mb-2 text-sm font-semibold">المخزون يكفي كام يوم قدام؟</p>
                            <div className="grid grid-cols-3 gap-2">
                                {COVER_OPTIONS.map(d => (
                                    <button key={d} type="button" onClick={() => setDays(d)} disabled={!!busy}
                                        className={cn("rounded-lg border-2 py-3 text-center text-lg font-bold transition-colors",
                                            days === d ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted")}>
                                        {d} أيام
                                    </button>
                                ))}
                            </div>
                        </div>
                        {loading ? (
                            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />بيحسب المبيعات والمخزون…</div>
                        ) : error ? (
                            <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>
                        ) : lists && (
                            <div className="grid grid-cols-3 gap-2 text-center">
                                <div className="rounded-lg bg-muted/60 p-3"><p className="text-2xl font-black tabular-nums">{totals.items}</p><p className="text-xs text-muted-foreground">صنف ناقص</p></div>
                                <div className="rounded-lg bg-muted/60 p-3"><p className="text-2xl font-black tabular-nums">{num(totals.pieces)}</p><p className="text-xs text-muted-foreground">قطعة مقترحة (المطلوب {num(totals.required)})</p></div>
                                <div className="rounded-lg bg-muted/60 p-3"><p className="text-xl font-black tabular-nums">{num(totals.cost)}</p><p className="text-xs text-muted-foreground">جنيه تكلفة المقترح</p></div>
                                {lists.untracked.length > 0 && (
                                    <p className="col-span-3 text-start text-xs text-muted-foreground">
                                        و{lists.untracked.length} منتج بيتباع ومخزونه مش متسجل في السيستم: هيبقوا في آخر الملف بالكمية المتوقع بيعها، راجع الرف.
                                    </p>
                                )}
                            </div>
                        )}
                        {busy && <p className="flex items-center gap-2 text-sm font-medium text-primary"><Loader2 className="h-4 w-4 animate-spin" />{busy}</p>}
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" onClick={() => makePdf("download")} disabled={!lists || !!busy || loading} className="gap-2">
                            <FileDown className="h-4 w-4" />حمّل الملف
                        </Button>
                        <Button onClick={() => makePdf("print")} disabled={!lists || !!busy || loading} className="min-w-36 gap-2">
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}اطبع
                        </Button>
                    </DialogFooter>
                    {render && lists && (
                        <div aria-hidden style={{ position: "fixed", top: 0, left: -20000, pointerEvents: "none" }} ref={pagesRef}>
                            {pages.map((p, i) => (
                                <PdfPage key={i} page={p} index={i} count={pages.length} days={days} pics={pics}
                                    businessName={businessName} today={today} totals={totals} untrackedCount={lists.untracked.length} />
                            ))}
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </>
    );
}

const C = { ink: "#111827", soft: "#6b7280", line: "#e5e7eb", brand: "#0f766e", tint: "#f0fdfa", warn: "#b45309", warnTint: "#fffbeb", cost: "#1e3a8a", costTint: "#eff6ff" };

/** Pieces the coming days need, before what is on the shelf. */
const requiredOf = (l: PurchaseLine) => l.required;

function PdfPage({ page, index, count, days, pics, businessName, today, totals, untrackedCount }: {
    page: Page; index: number; count: number; days: number; pics: Record<string, string | null>;
    businessName: string; today: string; totals: { items: number; pieces: number; cost: number; required: number; requiredCost: number }; untrackedCount: number;
}) {
    const untracked = page.section === "untracked";
    return (
        <div data-pdf-page dir="rtl" style={{ width: PAGE_W, height: PAGE_H, background: "#fff", color: C.ink, fontFamily: FONT, padding: "30px 34px 22px", boxSizing: "border-box", display: "flex", flexDirection: "column", marginBottom: 8 }}>
            {page.first ? (
                <div style={{ borderBottom: `3px solid ${C.brand}`, paddingBottom: 12, marginBottom: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
                        <div>
                            <div style={{ fontSize: 28, fontWeight: 800 }}>قائمة المشتريات</div>
                            <div style={{ fontSize: 14, color: C.soft, marginTop: 4 }}>{businessName} · {today}</div>
                        </div>
                        <div style={{ fontSize: 15, color: C.soft }}>تكفي <b style={{ color: C.ink }}>{days} أيام</b></div>
                    </div>
                    <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                        {[["أصناف", num(totals.items)], ["المطلوب", `${num(totals.required)} قطعة · ${money(totals.requiredCost)}`], ["المقترح نشتريه", `${num(totals.pieces)} قطعة · ${money(totals.cost)}`]].map(([k, v], i) => (
                            <div key={k} style={{ flex: i === 0 ? 0.6 : 1, background: i === 2 ? C.tint : "#f9fafb", borderRadius: 10, padding: "10px 14px" }}>
                                <div style={{ fontSize: 12, color: C.soft }}>{k}</div>
                                <div style={{ fontSize: 19, fontWeight: 800, color: i === 2 ? C.brand : C.ink }}>{v}</div>
                            </div>
                        ))}
                    </div>
                    {untrackedCount > 0 && <div style={{ fontSize: 12, color: C.warn, marginTop: 8 }}>+ {untrackedCount} منتج مخزونه مش متسجل في السيستم، في آخر الملف.</div>}
                </div>
            ) : (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: C.soft, borderBottom: `1px solid ${C.line}`, paddingBottom: 8, marginBottom: 10 }}>
                    <span>قائمة المشتريات · {businessName}</span><span>{today} · {days} أيام</span>
                </div>
            )}
            {page.title && (
                <div style={{ background: C.warnTint, border: `1px solid #fcd34d`, borderRadius: 10, padding: "8px 14px", marginBottom: 10 }}>
                    <div style={{ fontSize: 17, fontWeight: 800, color: C.warn }}>{page.title}</div>
                    <div style={{ fontSize: 12, color: C.soft, marginTop: 2 }}>مش معروف عندنا كام قطعة منها على الرف، فالمقترح محسوب على إن الرف فاضي. راجع الرف واشتري الفرق.</div>
                </div>
            )}
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
                {page.lines.map(l => <LineRow key={l.variantId} l={l} pic={pics[l.productId] ?? null} />)}
            </div>
            <div style={{ textAlign: "left", fontSize: 11, color: C.soft, borderTop: `1px solid ${C.line}`, paddingTop: 6 }}>صفحة {index + 1} من {count}</div>
        </div>
    );
}

function LineRow({ l, pic }: { l: PurchaseLine; pic: string | null }) {
    const required = requiredOf(l);
    // Printed in black and white: the required box is solid black, the suggestion outlined.
    const box = (label: string, qty: number, total: number, strong: boolean) => (
        <div style={{ textAlign: "center", flex: strong ? 1.25 : 1, borderRadius: 10, padding: "10px 6px", background: strong ? "#000" : "#fff", color: strong ? "#fff" : C.ink, border: strong ? "3px solid #000" : "2px solid #4b5563" }}>
            <div style={{ fontSize: strong ? 15 : 13, fontWeight: 800 }}>{label}</div>
            <div style={{ fontSize: strong ? 40 : 30, fontWeight: 900, lineHeight: 1.15 }}>{num(qty)}</div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{money(total)}</div>
        </div>
    );
    return (
        <div style={{ display: "flex", alignItems: "stretch", gap: 14, border: `1.5px solid #9ca3af`, borderRadius: 12, padding: 10, height: 222, boxSizing: "border-box" }}>
            <div style={{ width: 200, height: 200, borderRadius: 10, border: `1px solid ${C.line}`, background: "#f9fafb", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {pic ? <img src={pic} alt="" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} /> : <span style={{ fontSize: 11, color: C.soft }}>مفيش صورة</span>}
            </div>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
                <div>
                    <div dir="auto" style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.3, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{l.productName}</div>
                    <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center", flexWrap: "wrap" }}>
                        {l.sku && <span dir="ltr" style={{ fontFamily: "Menlo, Consolas, monospace", fontSize: 14, fontWeight: 800, border: "1.5px solid #111", borderRadius: 6, padding: "1px 8px" }}>{l.sku}</span>}
                        {l.variantTitle && <span dir="auto" style={{ fontSize: 14, fontWeight: 700, border: "1px solid #6b7280", borderRadius: 6, padding: "1px 8px" }}>{l.variantTitle}</span>}
                    </div>
                </div>
                <div style={{ display: "flex", gap: 10, alignItems: "stretch" }}>
                    {box("المطلوب", required, required * l.cost, true)}
                    <div style={{ textAlign: "center", flex: 0.85, borderRadius: 10, padding: "10px 6px", border: "2px solid #9ca3af", background: "#f3f4f6" }}>
                        <div style={{ fontSize: 13, fontWeight: 800 }}>في المخزن</div>
                        <div style={{ fontSize: 30, fontWeight: 900, lineHeight: 1.15 }}>{l.tracked ? num(l.stock) : "؟"}</div>
                        <div style={{ fontSize: 12, fontWeight: 700 }}>{l.tracked ? "قطعة" : "مش متسجل"}</div>
                    </div>
                    {box("المقترح نشتريه", l.buy, l.lineCost, false)}
                    <div style={{ textAlign: "center", flex: 1, borderRadius: 10, padding: "10px 6px", border: "2px dashed #4b5563" }}>
                        <div style={{ fontSize: 13, fontWeight: 800 }}>سعر شراء القطعة</div>
                        <div style={{ fontSize: 30, fontWeight: 900, lineHeight: 1.15 }}>{num(l.cost)}</div>
                        <div style={{ fontSize: 13, fontWeight: 700 }}>ج.م</div>
                    </div>
                </div>
            </div>
        </div>
    );
}
