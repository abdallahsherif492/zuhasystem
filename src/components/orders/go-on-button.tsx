"use client";

import { useState } from "react";
import { CornerUpLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * «كمّل التأكيد من هنا»: what had stopped a customer's steps on WhatsApp is settled (the order is changed as they asked,
 * their question is answered), and the system asks them what is left (api/whatsapp/confirm-step). Only while they can be
 * written to: they wrote to us in the last 24 hours.
 */
export function GoOnButton({ businessId, orderId, onDone, className }: { businessId: string; orderId: string; onDone?: () => void; className?: string }) {
    const [busy, setBusy] = useState(false);
    const go = async () => {
        setBusy(true);
        const res = await fetch("/api/whatsapp/confirm-step", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, order_id: orderId }) }).catch(() => null);
        const body = await res?.json().catch(() => ({}));
        setBusy(false);
        if (!res?.ok) { toast.error(body?.error || "الاتصال وقع، جرّب تاني."); return; }
        toast.success("السيستم بعتله وبيكمّل معاه التأكيد.");
        onDone?.();
    };
    return (
        <button type="button" onClick={go} disabled={busy} title="دوس بعد ما تعدّل اللي طلبه أو ترد على سؤاله: السيستم هيبعتله الأوردر زي ما هو دلوقتي ويسأله على اللي فاضل."
            className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#25d366] px-3 text-sm font-bold text-white hover:bg-[#1fb855] disabled:opacity-60", className)}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CornerUpLeft className="h-4 w-4" />}كمّل التأكيد من هنا
        </button>
    );
}
/** They can still be written to freely: their last message is less than 24 hours old. */
export const canWriteTo = (lastInAt: string | null | undefined, now: number) => !!lastInAt && now - Date.parse(lastInAt) < 23.5 * 3_600_000;
