"use client";

import { useState } from "react";
import { Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { logBusinessAction, type ActionDiff } from "@/lib/logs/actions-logger";
import { syncStatusToEasyOrders } from "@/lib/easyorders";

/**
 * «تراجع عن النقل ده» on an orders' status change in the actions log (one
 * order, or a batch from Logistics): each order goes back to the status it had
 * before, but only while it is still in the status it was moved to, so a
 * change made after it is never undone. The same goes to EasyOrders, one order
 * at a time with its progress shown (its limit refuses a burst). The undo is
 * logged like any move.
 */

type Log = { id: string; entity_id: string; entity_type: string; action_type: string; changes: ActionDiff[]; metadata: Record<string, unknown> | null; created_at: string };

/** A plain status («Pending»), not a description («Pending (from WhatsApp)»). */
const plainStatus = (v: unknown) => (typeof v === "string" && /^[A-Za-z][A-Za-z ]{2,30}$/.test(v.trim()) ? v.trim() : null);

/** What the entry moved: the status it moved to, and each order with where it was. Null: not an orders' status move. */
export function statusMoveOf(log: Log): { to: string; items: { id: string; from: string }[] } | null {
    if (log.entity_type !== "order" || log.action_type !== "update_status") return null;
    const meta = log.metadata || {};
    const orders = Array.isArray(meta.orders) ? meta.orders as { id?: string; from?: string }[] : [];
    if (meta.bulk && orders.length) {
        const to = plainStatus(meta.new_status);
        const items = orders.map(o => ({ id: String(o.id || ""), from: plainStatus(o.from) || "" })).filter(o => o.id && o.from && o.from !== to);
        return to && items.length ? { to, items } : null;
    }
    const st = (log.changes || []).find(c => c.field === "Status");
    const to = plainStatus(st?.new_value), from = plainStatus(st?.old_value);
    return to && from && to !== from && log.entity_id ? { to, items: [{ id: log.entity_id, from }] } : null;
}

export function UndoStatusMove({ log, businessId, userEmail }: { log: Log; businessId: string; userEmail: string | null }) {
    const move = statusMoveOf(log);
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    if (!move) return null;
    const fromSummary = [...new Set(move.items.map(i => i.from))].join("، ");

    const undo = async () => {
        setBusy(true);
        const undone: { id: string; from: string; eo: string | null; customer: string | null }[] = [];
        try {
            // One update a status they go back to, each only for orders still in the status they were moved to.
            const groups = new Map<string, string[]>();
            for (const i of move.items) groups.set(i.from, [...(groups.get(i.from) || []), i.id]);
            for (const [from, ids] of groups) {
                for (let k = 0; k < ids.length; k += 100) {
                    const { data, error } = await supabase.from("orders").update({ status: from })
                        .eq("business_id", businessId).in("id", ids.slice(k, k + 100)).eq("status", move.to)
                        .select("id, easyorders_id, customer_info");
                    if (error) throw error;
                    for (const o of data || []) undone.push({ id: o.id, from, eo: o.easyorders_id, customer: (o.customer_info as { name?: string } | null)?.name || null });
                }
            }
        } catch (e) {
            console.error("undo status move", e);
            toast.error("التراجع ماتمش، جرّب تاني.");
            setBusy(false);
            return;
        }
        setOpen(false);
        if (!undone.length) {
            setBusy(false);
            toast.info(`مفيش أوردرات لسه في ${move.to}: اتغيرت قبل كده، فماتلمستش.`);
            return;
        }
        logBusinessAction({
            businessId, userEmail: userEmail || "Staff", actionType: "update_status", entityType: "order", entityId: undone[0].id,
            entityName: `${undone.length} orders ← تراجع`,
            changes: [{ field: "Status", old_value: move.to, new_value: fromSummary }],
            metadata: {
                bulk: true, count: undone.length, new_status: undone.length === 1 ? undone[0].from : null, from_statuses: [move.to],
                note: `تراجع عن نقل ${log.created_at.slice(0, 16).replace("T", " ")}`, undo_of: log.id,
                orders: undone.map(o => ({ id: o.id, reference: o.id.slice(0, 8), customer: o.customer || "Customer", from: move.to })),
            },
        });
        const skipped = move.items.length - undone.length;
        toast.success(`${undone.length} أوردر رجعوا لحالتهم اللي قبلها${skipped ? `، و${skipped} اتسابوا لأنهم اتغيروا بعدها` : ""}.`);

        // EasyOrders, one at a time with the progress shown: stay on the page until it is done.
        const eo = undone.filter(o => o.eo);
        if (eo.length) {
            const id = toast.loading(`بيرجّعهم على EasyOrders: 0 من ${eo.length}… خليك في الصفحة`);
            let ok = 0;
            for (const [n, o] of eo.entries()) {
                const r = await syncStatusToEasyOrders(o.id, o.from, businessId).catch(() => ({ success: false }));
                if (r?.success) ok++;
                toast.loading(`بيرجّعهم على EasyOrders: ${n + 1} من ${eo.length}… خليك في الصفحة`, { id });
            }
            if (ok === eo.length) toast.success(`ورجعوا على EasyOrders كمان (${ok}).`, { id });
            else toast.warning(`رجع على EasyOrders ${ok} من ${eo.length}؛ الباقي غيّره من EasyOrders.`, { id });
        }
        setBusy(false);
    };

    return (
        <>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={e => { e.stopPropagation(); setOpen(true); }} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}تراجع عن النقل ده
            </Button>
            <AlertDialog open={open} onOpenChange={o => { if (!busy) setOpen(o); }}>
                <AlertDialogContent dir="rtl">
                    <AlertDialogHeader className="text-start">
                        <AlertDialogTitle>تراجع عن النقل ده؟</AlertDialogTitle>
                        <AlertDialogDescription>
                            هيرجّع {move.items.length === 1 ? "الأوردر" : `${move.items.length} أوردر`} من {move.to} لحالتهم اللي قبلها ({fromSummary})،
                            وبنفس الطريقة على EasyOrders. أي أوردر اتغيرت حالته بعد النقل ده مش هيتلمس.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2 sm:justify-start">
                        <AlertDialogAction disabled={busy} onClick={e => { e.preventDefault(); undo(); }}>
                            {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}رجّعهم
                        </AlertDialogAction>
                        <AlertDialogCancel disabled={busy}>لأ</AlertDialogCancel>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
