"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ImagePlus, Loader2, Minus, Plus, Search, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { egyptMobile } from "@/lib/shipping/telegraph-sheet";
import { arabicProductLabel } from "@/lib/orders/product-label";
import { fileProblem, uploadMedia, waMediaUrl } from "@/lib/requests/media";
import {
    ITEMS_LABEL, KIND_AR, VIDEO_MAX_MB, egp, eligibility, paidPerPiece, valueOf,
    type ReplacementItem, type RequestItem, type RequestKind, type RequestMedia,
} from "@/lib/requests/shared";

/** A photo or video the customer sent in her chat, offered to attach without uploading. */
export interface ChatMedia { id: string; type: "image" | "video"; sent_at: string }

interface OrderLine {
    id: string; quantity: number; price_at_sale: number; cost_at_sale: number | null; variant_id: string | null; unmapped_name: string | null;
    variants: { title: string | null; cost_price: number | null; products: { name: string; image_url: string | null; description: string | null } | null } | null;
}
interface OrderRow {
    id: string; status: string; status_changed_at: string | null; created_at: string; ref_code?: string | null;
    subtotal: number | null; discount: number | null; total_amount: number; customer_info: { name?: string; phone?: string; address?: string; governorate?: string } | null;
    order_items: OrderLine[];
}
interface CatalogVariant { id: string; title: string | null; sale_price: number; cost_price: number | null; stock_qty: number | null; track_inventory: boolean | null; archived?: boolean | null }
interface CatalogProduct { id: string; name: string; image_url: string | null; description: string | null; archived?: boolean | null; variants: CatalogVariant[] }

export const KINDS: { kind: RequestKind; about: string }[] = [
    { kind: "return", about: "العميلة ترجّع قطع وتاخد فلوسها" },
    { kind: "exchange", about: "ترجّع قطع وتاخد غيرها" },
    { kind: "complete", about: "نبعتلها القطعة اللي كانت ناقصة من الطرد" },
    { kind: "refund_missing", about: "نحوّلها تمن القطعة اللي كانت ناقصة" },
    { kind: "compensation", about: "الشحنة اتكسرت أو ضاعت مع شركة الشحن، ونطلب تمنها منهم" },
];
const DETAILS_HINT: Record<RequestKind, string> = {
    return: "إيه سبب الاسترجاع؟ وحالة القطع إيه (مفتوحة، مستعملة، فيها عيب)؟",
    exchange: "ليه عايزة تبدّل؟ وعايزة إيه بالظبط بدالها (مقاس، لون، موديل)؟",
    complete: "إيه اللي وصلها ناقص بالظبط؟ واتأكدت إزاي (فتحت الطرد قدام المندوب، صورت)؟",
    refund_missing: "إيه اللي وصلها ناقص بالظبط؟ وليه عايزة الفلوس بدل ما نبعتها؟",
    compensation: "إيه اللي اتكسر أو ضاع؟ واتعرف إمتى (وصل المخزن مكسور، العميلة استلمته مكسور)؟ رقم البوليصة ومين المندوب لو معروف.",
};

/** The Arabic name the customer knows (as on the waybill), else the catalogue's; with the variant. */
const variantName = (product: string, title: string | null | undefined, description?: string | null) =>
    `${arabicProductLabel(description) || product}${title && title !== "Default" ? ` - ${title}` : ""}`;

/**
 * «طلب استرجاع / استبدال» on a delivered order: what kind, which pieces, what
 * happened, pictures and videos. Made by any member; the owner answers it on
 * the requests page.
 */
export function RequestForm({ businessId, orderId, open, onOpenChange, chatMedia, onCreated }: {
    businessId: string; orderId: string | null; open: boolean; onOpenChange: (open: boolean) => void;
    chatMedia?: ChatMedia[]; onCreated?: (id: string) => void;
}) {
    const { currentUser } = useBusiness();
    const me = String(currentUser?.email || "").toLowerCase();
    const [order, setOrder] = useState<OrderRow | null>(null);
    const [openRequest, setOpenRequest] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [kind, setKind] = useState<RequestKind | null>(null);
    const [picked, setPicked] = useState<Map<string, number>>(new Map());
    const [replacement, setReplacement] = useState<(ReplacementItem & { stock?: number })[]>([]);
    const [details, setDetails] = useState("");
    const [files, setFiles] = useState<{ file: File; url: string }[]>([]);
    const [fromChat, setFromChat] = useState<Set<string>>(new Set());
    const [wallet, setWallet] = useState("");
    const [received, setReceived] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!open || !orderId) return;
        let gone = false;
        (async () => {
            setLoading(true);
            setOrder(null); setOpenRequest(null); setKind(null); setPicked(new Map()); setReplacement([]);
            setDetails(""); setFiles([]); setFromChat(new Set()); setWallet(""); setReceived(false);
            const [o, r] = await Promise.all([
                supabase.from("orders")
                    .select("id, status, status_changed_at, created_at, subtotal, discount, total_amount, customer_info, order_items(id, quantity, price_at_sale, cost_at_sale, variant_id, unmapped_name, variants(title, cost_price, products(name, image_url, description)))")
                    .eq("business_id", businessId).eq("id", orderId).maybeSingle(),
                supabase.from("order_requests").select("id").eq("business_id", businessId).eq("order_id", orderId).eq("status", "open").maybeSingle(),
            ]);
            if (gone) return;
            setOrder((o.data as unknown as OrderRow) || null);
            // Coming back or not handed over: a compensation is the only request it can take.
            if (o.data) { const g = eligibility(o.data as unknown as OrderRow); if (g.kinds.length === 1) setKind(g.kinds[0]); }
            setOpenRequest(r.data?.id || null);
            setLoading(false);
        })();
        return () => { gone = true; };
    }, [open, orderId, businessId]);

    const lines = useMemo(() => (order?.order_items || []).filter(l => Number(l.quantity) > 0).map(l => ({
        ...l,
        name: l.variants?.products?.name ? variantName(l.variants.products.name, l.variants.title, l.variants.products.description) : l.unmapped_name || "منتج",
        image: l.variants?.products?.image_url || null,
        paid: paidPerPiece(Number(l.price_at_sale) || 0, order || {}),
        cost: Number(l.cost_at_sale ?? l.variants?.cost_price) || 0,
    })), [order]);
    const items: RequestItem[] = useMemo(() => lines.filter(l => picked.has(l.id)).map(l => ({
        order_item_id: l.id, variant_id: l.variant_id, name: l.name, qty: picked.get(l.id)!, price: l.paid, cost: l.cost,
    })), [lines, picked]);
    const itemsValue = valueOf(items);
    const gate = order ? eligibility(order) : null;
    /** Still «Shipped» here: a return or an exchange needs someone to say she has the parcel. */
    const mustSay = !!gate?.unsure && !!kind && kind !== "compensation";

    const toggle = (id: string, max: number) => setPicked(prev => {
        const next = new Map(prev);
        if (next.has(id)) next.delete(id); else next.set(id, max);
        return next;
    });
    const setQty = (id: string, q: number, max: number) => setPicked(prev => new Map(prev).set(id, Math.max(1, Math.min(max, q))));

    const addFiles = (list: FileList | null) => {
        const add: { file: File; url: string }[] = [];
        for (const f of Array.from(list || [])) {
            const p = fileProblem(f);
            if (p) toast.error(p); else add.push({ file: f, url: f.type.startsWith("image/") ? URL.createObjectURL(f) : "" });
        }
        if (add.length) setFiles(prev => [...prev, ...add].slice(0, 12));
    };

    const submit = async () => {
        if (!order || !kind || !gate?.ok || !gate.kinds.includes(kind)) return;
        if (!items.length) { toast.error(`اختار ${ITEMS_LABEL[kind]}.`); return; }
        if (kind === "exchange" && !replacement.length) { toast.error("اختار هتاخد إيه بدالها."); return; }
        const short = replacement.find(x => x.qty > (x.stock ?? Infinity));
        if (short) { toast.error(`مفيش مخزون كفاية من ${short.name}.`); return; }
        if (details.trim().length < 5) { toast.error("اكتب تفاصيل الطلب."); return; }
        if (mustSay && !received) { toast.error("علّم إن العميلة استلمت الأوردر، لأنه لسه Shipped عندنا."); return; }
        if (kind === "compensation" && !files.length && !fromChat.size) { toast.error("ضيف صور المنتج والكرتونة والبوليصة."); return; }
        const id = crypto.randomUUID();
        try {
            const media: RequestMedia[] = [];
            for (let i = 0; i < files.length; i++) {
                setBusy(`بيرفع ${i + 1} من ${files.length}…`);
                media.push(await uploadMedia(businessId, id, files[i].file));
            }
            for (const m of chatMedia || []) if (fromChat.has(m.id)) media.push({ type: m.type, wa_media_id: m.id });
            setBusy("بيسجّل الطلب…");
            const ci = order.customer_info || {};
            const { error } = await supabase.from("order_requests").insert({
                id, business_id: businessId, order_id: order.id, kind,
                items, replacement: kind === "exchange" ? replacement.map(({ variant_id, name, qty, price, cost }) => ({ variant_id, name, qty, price, cost })) : [],
                items_value: itemsValue, details: details.trim(), media,
                wallet: kind === "compensation" ? null : wallet.trim() || null, customer_name: ci.name || null,
                customer_phone: egyptMobile(ci.phone) || ci.phone || null,
                delivered_at: order.status_changed_at, created_by: me,
            });
            if (error) {
                if (media.some(m => m.path)) await supabase.storage.from("order-requests").remove(media.filter(m => m.path).map(m => m.path!));
                throw new Error(error.code === "23505" ? "فيه طلب مفتوح على الأوردر ده خلاص." : error.message);
            }
            toast.success(kind === "compensation" ? "طلب التعويض اتقدم. ارفعه لشركة الشحن، والأونر يسجّل ردهم في «طلبات الاسترجاع»." : "الطلب اتقدم، والأونر هيرد عليه في «طلبات الاسترجاع».", {
                action: { label: "افتحه", onClick: () => { window.location.href = `/requests?id=${id}`; } },
            });
            onCreated?.(id);
            onOpenChange(false);
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "الطلب ماتقدمش، جرّب تاني.");
        } finally {
            setBusy(null);
        }
    };

    const ci = order?.customer_info || {};
    return (
        <Dialog open={open} onOpenChange={o => { if (!busy) onOpenChange(o); }}>
            <DialogContent dir="rtl" className="max-h-[92dvh] max-w-2xl overflow-y-auto">
                <DialogHeader className="pr-8 text-start">
                    <DialogTitle>{gate?.kinds.length === 1 ? "طلب تعويض من شركة الشحن" : "طلب استرجاع أو استبدال أو تعويض"}</DialogTitle>
                    <DialogDescription>
                        {order ? <>أوردر <bdi className="font-mono font-semibold">#{(order.ref_code || order.id.slice(0, 8)).toUpperCase()}</bdi> · {ci.name || "بدون اسم"} · <bdi dir="ltr">{ci.phone}</bdi></> : "…"}
                    </DialogDescription>
                </DialogHeader>

                {loading && <div className="flex h-32 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
                {!loading && !order && <p className="text-sm text-muted-foreground">الأوردر مش موجود.</p>}
                {!loading && order && openRequest && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
                        فيه طلب مفتوح على الأوردر ده خلاص. <Link href={`/requests?id=${openRequest}`} className="font-semibold underline">افتحه</Link> واكتب فيه.
                    </div>
                )}
                {!loading && order && !openRequest && gate && !gate.ok && (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">{gate.why}</div>
                )}

                {!loading && order && !openRequest && gate?.ok && (
                    <div className="space-y-5">
                        <p className="text-xs text-muted-foreground">
                            {gate.delivered ? (gate.days === 0 ? "اتسلم النهارده" : `اتسلم من ${gate.days} يوم`) : `حالته ${order.status}`} · {ci.address}{ci.governorate ? `، ${ci.governorate}` : ""}
                        </p>

                        <fieldset className="space-y-2">
                            <legend className="mb-2 text-sm font-semibold">نوع الطلب</legend>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {KINDS.filter(k => gate.kinds.includes(k.kind)).map(k => (
                                    <button key={k.kind} type="button" onClick={() => setKind(k.kind)} aria-pressed={kind === k.kind}
                                        className={cn("rounded-lg border p-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                            kind === k.kind ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/60")}>
                                        <span className="block text-sm font-semibold">{KIND_AR[k.kind]}</span>
                                        <span className="block text-xs text-muted-foreground">{k.about}</span>
                                    </button>
                                ))}
                            </div>
                        </fieldset>

                        {mustSay && (
                            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
                                <Checkbox checked={received} onCheckedChange={v => setReceived(v === true)} className="mt-0.5" />
                                <span><b>العميلة استلمت الأوردر فعلاً.</b> هو لسه Shipped عندنا لأن شركة الشحن ماقفلتش حسابه.</span>
                            </label>
                        )}

                        {kind && (
                            <>
                                <fieldset className="space-y-2">
                                    <legend className="mb-2 text-sm font-semibold">{ITEMS_LABEL[kind]}</legend>
                                    {lines.map(l => {
                                        const on = picked.has(l.id);
                                        return (
                                            <div key={l.id} className={cn("flex items-center gap-3 rounded-lg border p-2", on && "border-primary/60 bg-primary/5")}>
                                                <Checkbox checked={on} onCheckedChange={() => toggle(l.id, l.quantity)} aria-label={l.name} />
                                                {l.image ? /* eslint-disable-next-line @next/next/no-img-element */
                                                    <img src={l.image} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
                                                    : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted">📦</span>}
                                                <div className="min-w-0 flex-1">
                                                    <p className="truncate text-sm font-medium">{l.name}</p>
                                                    <p className="text-xs text-muted-foreground">{egp(l.paid)} للقطعة · في الأوردر {l.quantity}</p>
                                                </div>
                                                {on && l.quantity > 1 && (
                                                    <div className="flex items-center gap-1">
                                                        <Button type="button" size="icon" variant="outline" className="h-7 w-7" onClick={() => setQty(l.id, picked.get(l.id)! - 1, l.quantity)} aria-label="أقل"><Minus className="h-3 w-3" /></Button>
                                                        <span className="w-6 text-center text-sm tabular-nums">{picked.get(l.id)}</span>
                                                        <Button type="button" size="icon" variant="outline" className="h-7 w-7" onClick={() => setQty(l.id, picked.get(l.id)! + 1, l.quantity)} aria-label="أكتر"><Plus className="h-3 w-3" /></Button>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {items.length > 0 && <p className="text-xs text-muted-foreground">قيمتهم زي ما اتدفعت: <b className="text-foreground">{egp(itemsValue)}</b></p>}
                                </fieldset>

                                {kind === "exchange" && (
                                    <ReplacementPicker businessId={businessId} value={replacement} onChange={setReplacement} sameAs={items} returnedValue={itemsValue} />
                                )}

                                <div className="space-y-2">
                                    <label htmlFor="req-details" className="text-sm font-semibold">التفاصيل</label>
                                    <Textarea id="req-details" value={details} onChange={e => setDetails(e.target.value)} rows={4} placeholder={DETAILS_HINT[kind]} />
                                </div>

                                <div className="space-y-2">
                                    <p className="text-sm font-semibold">صور وفيديوهات</p>
                                    {!!chatMedia?.length && (
                                        <div className="space-y-1.5">
                                            <p className="text-xs text-muted-foreground">من شات العميلة (دوس عشان تختار، من غير ما ترفع حاجة):</p>
                                            <div className="flex flex-wrap gap-2">
                                                {chatMedia.slice(0, 18).map(m => {
                                                    const on = fromChat.has(m.id);
                                                    return (
                                                        <button key={m.id} type="button" aria-pressed={on}
                                                            onClick={() => setFromChat(prev => { const n = new Set(prev); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}
                                                            className={cn("relative h-16 w-16 overflow-hidden rounded-lg border-2", on ? "border-primary" : "border-transparent opacity-80 hover:opacity-100")}>
                                                            {m.type === "image" ? /* eslint-disable-next-line @next/next/no-img-element */
                                                                <img src={waMediaUrl(businessId, m.id)} alt="" loading="lazy" className="h-full w-full object-cover" />
                                                                : <span className="flex h-full w-full items-center justify-center bg-muted text-xs">🎬 فيديو</span>}
                                                            {on && <span className="absolute end-1 top-1 rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">✓</span>}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}
                                    <div
                                        onDragOver={e => e.preventDefault()}
                                        onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
                                        className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3">
                                        {files.map((f, i) => (
                                            <span key={`${f.file.name}-${i}`} className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg bg-muted text-xs">
                                                {f.url ? /* eslint-disable-next-line @next/next/no-img-element */
                                                    <img src={f.url} alt="" className="h-full w-full object-cover" /> : "🎬 فيديو"}
                                                <button type="button" onClick={() => setFiles(prev => prev.filter((_, j) => j !== i))} aria-label="شيل"
                                                    className="absolute end-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white"><X className="h-3 w-3" /></button>
                                            </span>
                                        ))}
                                        <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                                            <ImagePlus className="me-1.5 h-4 w-4" />ضيف صور أو فيديوهات
                                        </Button>
                                        <span className="text-xs text-muted-foreground">الفيديو لحد {VIDEO_MAX_MB} ميجا</span>
                                        <input ref={fileInput} type="file" accept="image/*,video/*" multiple hidden onChange={e => { addFiles(e.target.files); e.target.value = ""; }} />
                                    </div>
                                </div>

                                {kind !== "complete" && kind !== "compensation" && (
                                    <div className="space-y-2">
                                        <label htmlFor="req-wallet" className="text-sm font-semibold">رقم المحفظة أو انستا باي <span className="font-normal text-muted-foreground">(لو الفلوس هترجع تحويل)</span></label>
                                        <Input id="req-wallet" value={wallet} onChange={e => setWallet(e.target.value)} dir="ltr" className="text-start" placeholder="01xxxxxxxxx أو name@instapay" />
                                    </div>
                                )}
                            </>
                        )}

                        <div className="flex items-center justify-end gap-2 border-t pt-4">
                            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={!!busy}>إلغاء</Button>
                            <Button type="button" onClick={submit} disabled={!kind || !!busy}>
                                {busy ? <><Loader2 className="me-1.5 h-4 w-4 animate-spin" />{busy}</> : "قدّم الطلب"}
                            </Button>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}

/** For an exchange: what she gets instead, from the catalogue, with what is in stock. */
export function ReplacementPicker({ businessId, value, onChange, sameAs, returnedValue }: {
    businessId: string; value: (ReplacementItem & { stock?: number })[]; onChange: (v: (ReplacementItem & { stock?: number })[]) => void;
    sameAs: RequestItem[]; returnedValue: number;
}) {
    const [catalog, setCatalog] = useState<CatalogProduct[] | null>(null);
    const [q, setQ] = useState("");
    useEffect(() => {
        let gone = false;
        supabase.from("products").select("id, name, image_url, description, archived, variants(id, title, sale_price, cost_price, stock_qty, track_inventory, archived)")
            .eq("business_id", businessId).order("name").limit(1000)
            .then(({ data }) => { if (!gone) setCatalog(((data || []) as unknown as CatalogProduct[]).filter(p => !p.archived)); });
        return () => { gone = true; };
    }, [businessId]);

    const variants = useMemo(() => (catalog || []).flatMap(p => (p.variants || []).filter(v => !v.archived).map(v => ({
        id: v.id, name: variantName(p.name, v.title, p.description), search: `${p.name} ${arabicProductLabel(p.description) || ""} ${v.title || ""}`.toLowerCase(), image: p.image_url, price: Number(v.sale_price) || 0, cost: Number(v.cost_price) || 0,
        stock: v.track_inventory === false ? Infinity : Number(v.stock_qty) || 0,
    }))), [catalog]);
    const found = useMemo(() => {
        const s = q.trim().toLowerCase();
        return s.length < 2 ? [] : variants.filter(v => v.search.includes(s)).slice(0, 12);
    }, [q, variants]);

    // The same piece again is at what she paid for it (a like-for-like swap costs her nothing);
    // anything else at today's price.
    const priceOf = (v: { id: string; price: number }) => sameAs.find(i => i.variant_id === v.id)?.price ?? v.price;
    const add = (v: { id: string; name: string; price: number; cost: number; stock: number }, qty = 1) => {
        const at = value.findIndex(x => x.variant_id === v.id);
        if (at >= 0) onChange(value.map((x, i) => i === at ? { ...x, qty: x.qty + qty } : x));
        else onChange([...value, { variant_id: v.id, name: v.name, qty, price: priceOf(v), cost: v.cost, stock: v.stock }]);
        setQ("");
    };
    const same = () => {
        const next: (ReplacementItem & { stock?: number })[] = [];
        for (const it of sameAs) {
            const v = variants.find(x => x.id === it.variant_id);
            if (v) next.push({ variant_id: v.id, name: v.name, qty: it.qty, price: priceOf(v), cost: v.cost, stock: v.stock });
        }
        onChange(next);
    };
    const diff = valueOf(value) - returnedValue;

    return (
        <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-semibold">هتاخد إيه بدالها</legend>
            {value.map((x, i) => (
                <div key={x.variant_id} className="flex items-center gap-3 rounded-lg border p-2">
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{x.name}</p>
                        <p className={cn("text-xs", (x.stock ?? 0) < x.qty ? "font-semibold text-destructive" : "text-muted-foreground")}>
                            {egp(x.price)} للقطعة · {x.stock === Infinity ? "مخزون مفتوح" : `في المخزن ${x.stock}`}
                        </p>
                    </div>
                    <div className="flex items-center gap-1">
                        <Button type="button" size="icon" variant="outline" className="h-7 w-7" aria-label="أقل" onClick={() => onChange(x.qty <= 1 ? value.filter((_, j) => j !== i) : value.map((y, j) => j === i ? { ...y, qty: y.qty - 1 } : y))}><Minus className="h-3 w-3" /></Button>
                        <span className="w-6 text-center text-sm tabular-nums">{x.qty}</span>
                        <Button type="button" size="icon" variant="outline" className="h-7 w-7" aria-label="أكتر" onClick={() => onChange(value.map((y, j) => j === i ? { ...y, qty: y.qty + 1 } : y))}><Plus className="h-3 w-3" /></Button>
                    </div>
                </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                    <Search className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input value={q} onChange={e => setQ(e.target.value)} placeholder={catalog ? "دوّر على المنتج بالاسم" : "بيحمّل المنتجات…"} className="ps-8" disabled={!catalog} />
                </div>
                {sameAs.some(i => i.variant_id) && <Button type="button" variant="outline" size="sm" onClick={same} disabled={!catalog}>نفس المنتج</Button>}
            </div>
            {found.length > 0 && (
                <ul className="max-h-56 overflow-y-auto rounded-lg border">
                    {found.map(v => (
                        <li key={v.id}>
                            <button type="button" onClick={() => add(v)} disabled={v.stock <= 0}
                                className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-muted disabled:opacity-50">
                                <span className="min-w-0 flex-1 truncate">{v.name}</span>
                                <span className="shrink-0 text-xs text-muted-foreground">{egp(v.price)} · {v.stock === Infinity ? "متاح" : v.stock > 0 ? `${v.stock} في المخزن` : "خلصان"}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {value.length > 0 && (
                <p className="text-xs text-muted-foreground">
                    {diff > 0 ? <>البديل أغلى بـ <b className="text-foreground">{egp(diff)}</b> (العميلة تدفع الفرق)</>
                        : diff < 0 ? <>البديل أرخص بـ <b className="text-foreground">{egp(-diff)}</b> (يرجعلها الفرق)</>
                            : "نفس السعر"}
                    {" "}· الأونر بيحدد الشحن والمبلغ النهائي وهو بيقبل.
                </p>
            )}
        </fieldset>
    );
}
