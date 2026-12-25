"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Clock, Loader2, PackageCheck, Printer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { loadPrepOrders } from "@/lib/purchases/prep-orders";
import { rankForPrep, type Ranked } from "@/lib/purchases/prep-priority";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";
import { GREATER_CAIRO } from "@/lib/egypt-places";
import { logBusinessAction } from "@/lib/logs/actions-logger";
import { syncStatusToEasyOrders } from "@/lib/easyorders";

/**
 * Two things from the purchases page's prep list, on top of the logistics
 * page:
 *   - how many confirmed orders the shelf can fill now, in the purchases
 *     page's order (deposit first, then the oldest), with their waybills one
 *     click away (all, Cairo and Giza only, or the other governorates only),
 *     and once the print tab is closed, whether to move the
 *     printed ones on to Processing;
 *   - the confirmed orders waiting at the shelf for more than a day.
 */

const LATE_HOURS = 24;
const PENDING = ["Pending", "pending"];

const hoursSince = (iso: string | null | undefined) => (iso ? (Date.now() - new Date(iso).getTime()) / 36e5 : 0);
const waited = (h: number) => (h < 48 ? `${Math.floor(h)} ساعة` : `${Math.floor(h / 24)} يوم`);

export function PrepQueue({ onMoved }: { onMoved?: () => void }) {
    const { activeBusiness, currentUser } = useBusiness();
    const businessId = activeBusiness?.id;
    const [orders, setOrders] = useState<Ranked[] | null>(null);
    const [ask, setAsk] = useState<Ranked[] | null>(null);
    const [moving, setMoving] = useState(false);
    const watch = useRef<number | null>(null);

    const load = useCallback(async () => {
        if (!businessId) return;
        try { setOrders(rankForPrep(await loadPrepOrders(businessId))); }
        catch (e) { console.error("prep queue", e); setOrders([]); }
    }, [businessId]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => () => { if (watch.current) window.clearInterval(watch.current); }, []);

    // Ready and not yet in Processing: the ones whose waybills are still to print.
    const ready = useMemo(() => (orders || []).filter(o => o.ready && PENDING.includes(o.status)), [orders]);
    const groups = useMemo(() => {
        // "New Cairo" counts as Cairo. No governorate: in neither part, only in «اطبع كله».
        const known = ready.map(o => ({ o, gov: normalizeGovernorate(o.customer.governorate) || o.customer.governorate?.trim() || "" }));
        return {
            cairo: known.filter(x => GREATER_CAIRO.has(x.gov)).map(x => x.o),
            rest: known.filter(x => x.gov && !GREATER_CAIRO.has(x.gov)).map(x => x.o),
            unknown: known.filter(x => !x.gov).length,
        };
    }, [ready]);
    const late = useMemo(() => (orders || [])
        .map(o => ({ o, h: hoursSince(o.confirmed_at || o.created_at) }))
        .filter(x => x.h >= LATE_HOURS)
        .sort((a, b) => b.h - a.h), [orders]);

    const print = (which: Ranked[]) => {
        if (!which.length) return;
        const batch = which.slice();
        // The same print page as the orders page, in the same order as the list.
        const win = window.open(`/orders/print?ids=${batch.map(o => o.id).join(",")}`, "_blank");
        if (!win) { toast.error("المتصفح منع فتح صفحة الطباعة. اسمح بالـ pop-ups للموقع وجرّب تاني."); return; }
        if (watch.current) window.clearInterval(watch.current);
        // Printed or saved, the tab is closed after: then ask.
        watch.current = window.setInterval(() => {
            if (!win.closed) return;
            window.clearInterval(watch.current!); watch.current = null;
            setAsk(batch);
        }, 500);
    };

    const moveToProcessing = async () => {
        if (!businessId || !ask) return;
        setMoving(true);
        try {
            // Only those still Pending: someone may have moved one meanwhile.
            const { data, error } = await supabase.from("orders").update({ status: "Processing" })
                .eq("business_id", businessId).in("id", ask.map(o => o.id)).in("status", PENDING).select("id");
            if (error) throw error;
            const moved = ask.filter(o => (data || []).some(d => d.id === o.id));
            if (moved.length) {
                logBusinessAction({
                    businessId, userEmail: currentUser?.email || "Staff", actionType: "update_status", entityType: "order",
                    entityId: moved[0].id, entityName: `${moved.length} orders → Processing (بعد طباعة البوالص)`,
                    changes: [{ field: "Status", old_value: "Pending", new_value: "Processing" }],
                    metadata: {
                        bulk: true, count: moved.length, new_status: "Processing", from_statuses: ["Pending"], from_page: "logistics-prep",
                        orders: moved.map(o => ({ id: o.id, reference: o.id.slice(0, 8), customer: o.customer.name, from: o.status })),
                    },
                });
                for (const o of moved) syncStatusToEasyOrders(o.id, "Processing", businessId).catch(err => console.error("EasyOrders status sync", err));
            }
            toast.success(`${moved.length} أوردر اتحوّلوا لـ Processing`);
            // Cancelled (or moved) between the printing and now: their papers are in the pile all the same.
            const skipped = ask.filter(o => !moved.includes(o));
            if (skipped.length) toast.warning(`طلّع من الورق: ${skipped.map(o => `#${o.id.slice(0, 8).toUpperCase()}`).join("، ")}. حالتهم اتغيّرت بعد ما اتطبعوا.`, { duration: 30_000 });
            setAsk(null);
            await load();
            onMoved?.();
        } catch (e) {
            console.error("prep queue move", e);
            toast.error("ماقدرناش نحوّلهم لـ Processing. جرّب تاني.");
        } finally {
            setMoving(false);
        }
    };

    return (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" dir="rtl">
            <div className="flex items-center gap-4 rounded-lg border bg-card p-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                    <PackageCheck className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                    <p className="text-sm text-muted-foreground">جاهزين للتحضير</p>
                    <p className="text-2xl font-bold tabular-nums">{orders ? ready.length.toLocaleString("en-US") : <Loader2 className="h-5 w-5 animate-spin" />}</p>
                    <p className="text-xs text-muted-foreground">بضاعتهم في المخزن، العربون والأقدم الأول</p>
                </div>
                <DropdownMenu dir="rtl">
                    <DropdownMenuTrigger asChild>
                        <Button disabled={!ready.length} className="gap-2">
                            <Printer className="h-4 w-4" />اطبع البوالص<ChevronDown className="h-4 w-4" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-56">
                        {([["اطبع كله", ready], ["اطبع قاهرة وجيزة فقط", groups.cairo], ["اطبع محافظات فقط", groups.rest]] as const).map(([label, list]) => (
                            <DropdownMenuItem key={label} disabled={!list.length} onSelect={() => print(list)} className="justify-between gap-6 py-2.5">
                                <span>{label}</span><span className="font-semibold tabular-nums text-muted-foreground">{list.length}</span>
                            </DropdownMenuItem>
                        ))}
                        {groups.unknown > 0 && (<>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{groups.unknown} من غير محافظة، بيتطبعوا مع «اطبع كله» بس</DropdownMenuLabel>
                        </>)}
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>

            <div className="rounded-lg border bg-card">
                <div className="flex items-center gap-2 border-b px-4 py-2.5">
                    <Clock className={cn("h-4 w-4", late.length ? "text-red-600" : "text-muted-foreground")} />
                    <p className="text-sm font-semibold">متأخرين في التحضير أكتر من يوم</p>
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-bold tabular-nums", late.length ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" : "bg-muted")}>{late.length}</span>
                </div>
                {!orders ? (
                    <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
                ) : late.length === 0 ? (
                    <p className="px-4 py-6 text-center text-sm text-muted-foreground">مفيش أوردرات متأخرة في التحضير 👌</p>
                ) : (
                    <ul className="max-h-48 divide-y overflow-y-auto">
                        {late.map(({ o, h }) => (
                            <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
                                <span dir="ltr" className="font-mono font-semibold">#{o.id.slice(0, 8).toUpperCase()}</span>
                                <span className="min-w-0 flex-1 truncate">{o.customer.name}</span>
                                <span className="text-xs text-muted-foreground">{governorateArabic(normalizeGovernorate(o.customer.governorate)) || o.customer.governorate || ""}</span>
                                <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{o.status}</span>
                                {o.ready
                                    ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">بضاعته موجودة</span>
                                    : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">ناقصه بضاعة</span>}
                                <span className="text-xs font-semibold text-red-700 tabular-nums dark:text-red-300">مستني {waited(h)}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <AlertDialog open={!!ask} onOpenChange={open => { if (!open && !moving) setAsk(null); }}>
                <AlertDialogContent dir="rtl">
                    <AlertDialogHeader>
                        <AlertDialogTitle>نحوّل الـ {ask?.length ?? 0} أوردر لـ Processing؟</AlertDialogTitle>
                        <AlertDialogDescription>
                            دي الأوردرات اللي بوالصها اتفتحت للطباعة دلوقتي. لو اتطبعت فعلًا حوّلها عشان متتطبعش تاني. لو لأ، سيبها زي ما هي.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2">
                        <AlertDialogCancel disabled={moving}>لأ، سيبهم</AlertDialogCancel>
                        <AlertDialogAction disabled={moving} onClick={e => { e.preventDefault(); moveToProcessing(); }}>
                            {moving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}أيوه، حوّلهم
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
