"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FileX2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { useResync } from "@/hooks/use-resync";
import { governorateArabic } from "@/lib/governorates";
import { arabicProductLabel } from "@/lib/orders/product-label";
import { Button } from "@/components/ui/button";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * Orders whose customer cancelled while their paper is in the warehouse (step «pull», lib/whatsapp/cancel-flow.ts). The
 * warehouse gets each one on WhatsApp with the same two buttons; here they are for whoever is at the page, so nothing
 * cancelled is packed or handed to a courier.
 */
export interface PullRequest { id: string; code: string; name: string; gov: string; items: string; status: string; at: string }
interface Row {
    order_id: string; asked_at: string;
    order: {
        ref_code: string | null; status: string; customer_info: { name?: string; governorate?: string } | null;
        order_items: { quantity: number; unmapped_name: string | null; variants: { products: { name: string | null; description: string | null } | null } | null }[];
    } | null;
}

export function usePullRequests(businessId: string | undefined) {
    const [list, setList] = useState<PullRequest[]>([]);
    const load = useCallback(async () => {
        if (!businessId) return;
        const { data, error } = await supabase.from("whatsapp_confirm_flow")
            .select("order_id, asked_at, order:orders!whatsapp_confirm_flow_order_id_fkey(ref_code, status, customer_info, order_items(quantity, unmapped_name, variants(products(name, description))))")
            .eq("business_id", businessId).eq("step", "pull").order("asked_at").limit(60);
        if (error) return;
        setList(((data || []) as unknown as Row[]).filter(r => r.order).map(r => ({
            id: r.order_id, code: String(r.order!.ref_code || r.order_id.slice(0, 8)).toUpperCase(), at: r.asked_at, status: r.order!.status,
            name: r.order!.customer_info?.name?.trim() || "عميل", gov: governorateArabic(r.order!.customer_info?.governorate) || r.order!.customer_info?.governorate || "",
            items: r.order!.order_items.map(i => `${arabicProductLabel(i.variants?.products?.description) || i.variants?.products?.name || i.unmapped_name || "منتج"} × ${i.quantity}`).join("، "),
        })));
    }, [businessId]);
    useEffect(() => { (async () => { await load(); })(); }, [load]);
    useResync(load, !!businessId, 180_000);
    const ids = useMemo(() => new Set(list.map(p => p.id)), [list]);
    return { list, ids, reload: load };
}

export function PullRequests({ businessId, list, onDone }: { businessId: string; list: PullRequest[]; onDone: () => void }) {
    const [busy, setBusy] = useState<string | null>(null);
    const [left, setLeft] = useState<PullRequest | null>(null);
    if (!list.length) return null;
    const answer = async (p: PullRequest, what: "done" | "left") => {
        setBusy(`${what}:${p.id}`);
        const res = await fetch("/api/whatsapp/pull", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, order_id: p.id, what }) }).catch(() => null);
        const body = await res?.json().catch(() => ({}));
        setBusy(null);
        if (res?.ok) toast.success(String(body?.text || "تمام").replace(/\s*شكراً 🙏$/, "")); else toast.error(body?.error || "الاتصال وقع، جرّب تاني.");
        onDone();
    };
    return (
        <section dir="rtl" aria-label="أوردرات العميل لغاها" className="overflow-hidden rounded-lg border border-red-300 bg-card dark:border-red-900">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-red-50 px-4 py-3 dark:bg-red-950/40">
                <FileX2 className="h-5 w-5 shrink-0 text-red-700 dark:text-red-300" />
                <h2 className="text-base font-bold text-red-950 dark:text-red-100">{list.length === 1 ? "أوردر العميل لغاه: طلّعه من الورق" : `${list.length} أوردرات العملاء لغوها: طلّعهم من الورق`}</h2>
                <p className="text-sm text-red-900/80 dark:text-red-200/80">أول ما تدوس «طلعته من الورق» الأوردر بيتلغي والعميل بيتبلّغ.</p>
            </div>
            <ul className="max-h-72 divide-y overflow-y-auto">
                {list.map(p => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                        <div className="min-w-0 flex-1 basis-64">
                            <p className="flex flex-wrap items-baseline gap-x-2 text-[15px]"><span dir="ltr" className="font-mono font-bold">#{p.code}</span><span className="font-semibold">{p.name}</span>{p.gov && <span className="text-sm text-muted-foreground">{p.gov}</span>}</p>
                            <p className="line-clamp-2 text-sm text-muted-foreground">{p.items}</p>
                        </div>
                        <span className="text-xs text-muted-foreground tabular-nums">لغى {new Date(p.at).toLocaleString("ar-EG-u-nu-latn", { weekday: "long", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" })}</span>
                        <div className="flex gap-2">
                            <Button size="sm" className="h-10 gap-2 px-4 font-semibold" disabled={!!busy} onClick={() => answer(p, "done")}>{busy === `done:${p.id}` && <Loader2 className="h-4 w-4 animate-spin" />}طلعته من الورق</Button>
                            <Button size="sm" variant="outline" className="h-10 px-4" disabled={!!busy} onClick={() => setLeft(p)}>خرج مع المندوب</Button>
                        </div>
                    </li>
                ))}
            </ul>
            <AlertDialog open={!!left} onOpenChange={o => { if (!o) setLeft(null); }}>
                <AlertDialogContent dir="rtl">
                    <AlertDialogHeader className="text-start">
                        <AlertDialogTitle>#{left?.code} خرج مع المندوب فعلاً؟</AlertDialogTitle>
                        <AlertDialogDescription>الأوردر مش هيتلغي، والعميل هتوصله رسالة إن المندوب في الطريق ونطلب منه مصاريف الشحن.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>لأ، لسه هنا</AlertDialogCancel>
                        <AlertDialogAction onClick={() => { const p = left!; setLeft(null); void answer(p, "left"); }}>أيوه، خرج</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    );
}

export function PullBadge({ className }: { className?: string }) {
    return (
        <span dir="rtl" title="طلّعه من الورق من الخانة اللي فوق، والأوردر يتلغي." className={cn("mt-1 inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900 dark:bg-red-950 dark:text-red-200", className)}>
            <FileX2 className="h-3 w-3" />العميل لغاه
        </span>
    );
}
