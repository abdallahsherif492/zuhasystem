"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { egp } from "@/components/orders/order-summary";
import { readAddress } from "@/lib/orders/address";
import { missingText } from "@/lib/orders/address-message";
import { infoPatch, saveCustomerInfo } from "@/lib/orders/customer-info";
import { TIME_LINE, timeSaid, withLine } from "@/lib/orders/order-notes";
import { stepsOn, type WhatsAppSettings } from "@/lib/whatsapp/settings";

interface Fresh { address: string; governorate: string | null; notes: string | null; time: string | null }

/**
 * «تأكيد أوردر …؟»: the last look before one of the team confirms an order by hand, on the confirmations page and in the
 * chats. With the steps on, a moderator settles the same two things a customer settles on WhatsApp, the full address and
 * the time that suits them, read from the order as it is now (the customer may have completed them a minute ago). It
 * says what is missing and leaves the choice: an address without a floor is delivered as often as a full one. What is
 * written here is saved on the order first; `onConfirm` then only confirms it.
 */
export function ConfirmDialog({ businessId, order, settings, me, onClose, onConfirm, children }: {
    businessId: string; order: { id: string; name?: string | null; total: number }; settings: WhatsAppSettings; me?: string | null;
    onClose: () => void; onConfirm: () => void; children?: React.ReactNode;
}) {
    const steps = stepsOn(settings), checked = settings.address_check.enabled, asks = steps || checked;
    const [fresh, setFresh] = useState<Fresh | null>(null);
    const [address, setAddress] = useState("");
    const [time, setTime] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [turn, setTurn] = useState(0);
    useEffect(() => {
        if (!asks) return;
        let gone = false;
        const soon = AbortSignal.timeout(12_000);
        Promise.all([
            supabase.from("orders").select("customer_info, notes").eq("business_id", businessId).eq("id", order.id).abortSignal(soon).maybeSingle(),
            supabase.from("whatsapp_confirm_flow").select("delivery_time").eq("order_id", order.id).abortSignal(soon).maybeSingle(),
        ]).then(([o, row]) => {
            if (gone) return;
            // Not read: say so. An empty box would look like an order that has no address.
            if (o.error || !o.data) { setFailed(true); return; }
            const info = (o.data?.customer_info || {}) as { address?: string; governorate?: string }, notes = (o.data?.notes as string | null) ?? null;
            const known = timeSaid({ notes }) || (row.data?.delivery_time as string | null) || null;
            setFresh({ address: info.address || "", governorate: info.governorate || null, notes, time: known });
            setAddress(info.address || ""); setTime(known);
        }, () => { if (!gone) setFailed(true); });
        return () => { gone = true; };
    }, [asks, businessId, order.id, turn]);

    const missing = fresh && checked ? missingText(readAddress(address, { rule: settings.address_check, governorate: fresh.governorate })) : "";
    const confirm = async () => {
        setBusy(true);
        try {
            if (fresh && address.trim() && address.trim() !== fresh.address.trim()) await saveCustomerInfo(businessId, order.id, infoPatch("address", address.trim(), me));
            if (fresh && time !== fresh.time) {
                // On the notes as they are now: a note written meanwhile stays.
                const now = await supabase.from("orders").select("notes").eq("business_id", businessId).eq("id", order.id).single();
                if (now.error) throw now.error;
                const { data, error } = await supabase.from("orders").update({ notes: withLine(now.data.notes, TIME_LINE, time || "") }).eq("business_id", businessId).eq("id", order.id).select("id");
                if (error) throw error;
                if (!data?.length) throw new Error("order not saved");
            }
        } catch (e) {
            console.error("confirm dialog", e);
            toast.error("العنوان والميعاد ما اتحفظوش، والأوردر لسه ما اتأكدش. جرّب تاني.");
            setBusy(false);
            return;
        }
        setBusy(false);
        onConfirm();
    };

    return (
        <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
            <DialogContent dir="rtl" className="max-h-[92dvh] max-w-lg overflow-y-auto">
                <DialogHeader className="text-start">
                    <DialogTitle className="text-xl">تأكيد أوردر {order.name || ""}؟</DialogTitle>
                    <DialogDescription className="text-[15px]">{egp(order.total)}. هيروح Pending ويبدأ تجهيزه.</DialogDescription>
                </DialogHeader>
                {children}
                {failed && !fresh && (
                    <div className="space-y-2 rounded-lg bg-amber-50 p-3.5 dark:bg-amber-950/40">
                        <p className="text-[15px] leading-relaxed text-amber-900 dark:text-amber-100">ماقدرناش نقرا العنوان والميعاد من السيستم دلوقتي. جرّب تاني، أو أكّد على اللي مكتوب في الأوردر.</p>
                        <Button variant="outline" className="h-11" onClick={() => { setFailed(false); setTurn(t => t + 1); }}>جرّب تاني</Button>
                    </div>
                )}
                {asks && !fresh && !failed && <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
                {fresh && (
                    <>
                        <div className="space-y-1.5">
                            <Label htmlFor="confirm-address" className="text-[15px] font-bold">العنوان</Label>
                            <Textarea id="confirm-address" value={address} onChange={e => setAddress(e.target.value)} rows={3} className={cn("text-base leading-relaxed", missing && "border-amber-500 focus-visible:ring-amber-500/40")} />
                            {checked && (missing
                                ? <p className="text-[15px] leading-relaxed text-amber-800 dark:text-amber-200">ناقص: <b>{missing}</b>. اسأله عليه واكتبه مع العنوان.</p>
                                : <p className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-300"><Check className="h-4 w-4" />العنوان كامل</p>)}
                        </div>
                        {steps && settings.confirm_steps.times.length > 0 && (
                            <div className="space-y-2">
                                <p className="text-[15px] font-bold">إيه ميعاد التوصيل اللي يناسبه؟</p>
                                <div className="flex flex-wrap gap-2">
                                    {[...new Set([...settings.confirm_steps.times, ...(fresh.time ? [fresh.time] : [])])].map(t => (
                                        <button key={t} type="button" aria-pressed={time === t} onClick={() => setTime(time === t ? null : t)}
                                            className={cn("min-h-11 rounded-lg border px-3.5 text-[15px] font-medium transition-colors", time === t ? "border-emerald-600 bg-emerald-600 text-white" : "bg-background hover:bg-muted")}>
                                            {t}
                                        </button>
                                    ))}
                                </div>
                                <p className="text-sm leading-relaxed text-muted-foreground">{fresh.time && time === fresh.time ? "ده الميعاد المسجّل على الأوردر." : time ? "بيتكتب في ملاحظات الأوردر، وبيطلع على البوليصة." : "لو سيبته فاضي السيستم هيسأله عليه على الواتساب بعد التأكيد، لو كان بيكلمنا هناك."}</p>
                            </div>
                        )}
                    </>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                    <Button onClick={confirm} disabled={busy || (asks && !fresh && !failed)} className="h-12 flex-1 gap-2 bg-emerald-600 text-base font-semibold text-white hover:bg-emerald-700">
                        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}{missing ? "أكّد والعنوان ناقص" : "أكّد"}
                    </Button>
                    <Button variant="outline" onClick={onClose} disabled={busy} className="h-12 px-6 text-base">رجوع</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
