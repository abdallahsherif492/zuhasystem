"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StoreOrderEditor } from "@/components/orders/store-order-editor";
import { egp } from "@/components/orders/order-summary";
import { useOrderEditor } from "@/hooks/use-order-editor";
import { bookedDeposits, treasuries } from "@/lib/accounting/order-deposits";
import { logBusinessAction } from "@/lib/logs/actions-logger";

/**
 * «عدّل الأوردر» in the chats: the same edit section as «New from stores»,
 * over the conversation, so the moderator never leaves the chat. Every
 * change saves as it is made; «تمام» waits for the last one, then closes.
 *
 * A deposit raised here on an order that is already confirmed asks which
 * treasury the money went into before the dialog closes, and books the
 * difference (what the treasury does not already hold for the order). It used
 * to save on the order only, so the books never saw it. On a Waiting order
 * the deposit is asked for when the order is confirmed, as before.
 */
export function OrderEditDialog({ orderId, businessId, userEmail, onClose }: {
    orderId: string | null; businessId: string; userEmail: string | null; onClose: () => void;
}) {
    if (!orderId) return null;
    return <Editor key={orderId} orderId={orderId} businessId={businessId} userEmail={userEmail} onClose={onClose} />;
}

type Due = { amount: number; name: string | null };

function Editor({ orderId, businessId, userEmail, onClose }: { orderId: string; businessId: string; userEmail: string | null; onClose: () => void }) {
    const { order, products, bundles, actions, flush } = useOrderEditor(businessId, orderId, userEmail);
    const [closing, setClosing] = useState(false);
    // The deposit when the dialog opened: only a change made here is asked about.
    const paidAtOpen = useRef<number | null>(null);
    useEffect(() => { if (order && paidAtOpen.current === null) paidAtOpen.current = Number(order.paid_amount) || 0; }, [order]);

    const [due, setDue] = useState<Due | null>(null);
    const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
    const [account, setAccount] = useState("");
    const [booking, setBooking] = useState(false);

    const done = async () => {
        if (closing || due) return;
        setClosing(true);
        try {
            await flush();
            const { data: fresh } = await supabase.from("orders").select("status, paid_amount, customer_info")
                .eq("business_id", businessId).eq("id", orderId).maybeSingle();
            const paid = Number(fresh?.paid_amount) || 0;
            const raised = paid - (paidAtOpen.current ?? paid);
            if (fresh && raised > 0) {
                if (String(fresh.status || "").trim().toLowerCase() === "waiting") {
                    toast.info("العربون هيتسجل في الخزنة لما تأكد الأوردر.");
                } else {
                    const booked = await bookedDeposits(businessId, orderId);
                    const amount = booked === null ? raised : Math.min(raised, paid - booked);
                    if (amount > 0) {
                        setAccounts(await treasuries(businessId));
                        setAccount("");
                        setDue({ amount, name: (fresh.customer_info as { name?: string } | null)?.name || null });
                        return; // the treasury question first
                    }
                }
            }
            onClose();
        } finally {
            setClosing(false);
        }
    };

    const book = async () => {
        if (!due || !account) return;
        setBooking(true);
        const { error } = await supabase.from("transactions").insert({
            business_id: businessId,
            transaction_date: new Date().toISOString().split("T")[0],
            type: "revenue",
            category: "orders_collection",
            order_id: orderId,
            amount: due.amount,
            description: `Deposit for Order #${orderId.slice(0, 8)}${due.name ? ` (${due.name})` : ""}`,
            account_name: account,
        });
        setBooking(false);
        if (error) { toast.error("العربون ماتسجلش في الخزنة، جرّب تاني."); return; }
        logBusinessAction({
            businessId, userEmail: userEmail || "Staff", actionType: "edit", entityType: "order", entityId: orderId,
            entityName: `Order #${orderId.slice(0, 8)}`, changes: [{ field: "Deposit Payment", old_value: null, new_value: `${due.amount} EGP (${account})` }],
        });
        toast.success(`العربون ${egp(due.amount)} اتسجل في ${account}.`);
        onClose();
    };

    const skip = () => {
        toast.warning("العربون اتحفظ على الأوردر بس، ومش متسجل في الخزنة: سجّله من صفحة الحسابات.");
        onClose();
    };

    return (
        // Closing by X, Escape or a click outside goes through the same check as «تمام»;
        // the treasury question itself only closes by an answer.
        <Dialog open onOpenChange={o => { if (!o && !due) done(); }}>
            {due ? (
                <DialogContent dir="rtl" className="max-w-md" onInteractOutside={e => e.preventDefault()} onEscapeKeyDown={e => e.preventDefault()}>
                    <DialogHeader className="text-start">
                        <DialogTitle>سجّل العربون في الخزنة</DialogTitle>
                        <DialogDescription>
                            زودت العربون على الأوردر {egp(due.amount)}. اختار الخزنة اللي الفلوس دخلت فيها علشان الحسابات تفضل مظبوطة.
                        </DialogDescription>
                    </DialogHeader>
                    <Select value={account} onValueChange={setAccount} dir="rtl">
                        <SelectTrigger><SelectValue placeholder="اختار الخزنة" /></SelectTrigger>
                        <SelectContent>{accounts.map(a => <SelectItem key={a.id} value={a.name}>{a.name}</SelectItem>)}</SelectContent>
                    </Select>
                    <DialogFooter className="gap-2 sm:justify-start">
                        <Button onClick={book} disabled={!account || booking} className="min-w-28">
                            {booking && <Loader2 className="me-2 h-4 w-4 animate-spin" />}سجّل
                        </Button>
                        <Button variant="ghost" onClick={skip} disabled={booking}>متسجل قبل كده / بعدين</Button>
                    </DialogFooter>
                </DialogContent>
            ) : (
                <DialogContent dir="rtl" className="max-h-[94dvh] w-[calc(100vw-1rem)] max-w-5xl overflow-y-auto p-4 sm:p-6">
                    <DialogHeader className="ps-8 text-start">
                        <DialogTitle className="flex flex-wrap items-center gap-2">
                            تعديل الأوردر <span className="font-mono text-base" dir="ltr">#{orderId.slice(0, 8).toUpperCase()}</span>
                            {order?.customer_info?.name && <span className="text-base font-normal text-muted-foreground">· {order.customer_info.name}</span>}
                        </DialogTitle>
                        <DialogDescription>كل تعديل بيتحفظ لوحده أول ما تخلصه. الشات مفتوح وراك.</DialogDescription>
                    </DialogHeader>
                    {!order ? <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                        : <StoreOrderEditor order={order} businessId={businessId} products={products} bundles={bundles} edit={actions} />}
                    <DialogFooter>
                        <Button onClick={done} disabled={closing} className="min-w-28">{closing && <Loader2 className="me-2 h-4 w-4 animate-spin" />}تمام</Button>
                    </DialogFooter>
                </DialogContent>
            )}
        </Dialog>
    );
}
