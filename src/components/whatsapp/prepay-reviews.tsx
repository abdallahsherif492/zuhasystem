"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { egp } from "@/components/orders/order-summary";
import { treasuries } from "@/lib/accounting/order-deposits";
import { useResync } from "@/hooks/use-resync";

interface Row {
    id: string; order_id: string; customer_phone: string; customer_name: string | null;
    amount: number; due_before: number; discount: number; late: boolean;
    proof_at: string | null; proof_media_id: string | null; order_status: string | null; kind?: "prepay" | "deposit" | "shipping" | null;
}

/**
 * «تحويلات للمراجعة»: customers who chose to pay ahead for 5% off and sent a
 * screenshot (lib/whatsapp/prepay.ts). The discount is already on the order;
 * here a moderator checks the money arrived (the treasury it went into books
 * it and the order is paid) or did not (the discount is taken back). A
 * deposit is the same without a discount: once its money is seen, the order
 * is confirmed on its own if the customer finished the steps. The shipping of
 * a parcel its customer does not want is written on the order, and they are
 * thanked. Shown only when there is one; read again when the page comes back
 * to the front.
 */
export function PrepayReviews({ businessId, onOpenChat }: { businessId: string; onOpenChat: (phone: string) => void }) {
    const [rows, setRows] = useState<Row[]>([]);
    const [open, setOpen] = useState(false);
    // Read again when the page comes back to the front (see useResync).
    const [tick, setTick] = useState(0);
    const resync = useCallback(() => setTick(t => t + 1), []);
    useResync(resync, true);
    useEffect(() => {
        let gone = false;
        (async () => {
            const res = await fetch(`/api/whatsapp/prepay?business_id=${businessId}`).catch(() => null);
            if (!res?.ok || gone) return;
            const j = await res.json().catch(() => ({}));
            if (!gone) setRows(Array.isArray(j.rows) ? j.rows : []);
        })();
        return () => { gone = true; };
    }, [businessId, tick]);

    const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
    useEffect(() => { if (open && !accounts.length) treasuries(businessId).then(setAccounts); }, [open, accounts.length, businessId]);

    if (!rows.length) return null;
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}
                className="flex w-full items-center justify-between rounded-lg bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:ring-amber-800">
                <span>💳 تحويلات للمراجعة</span>
                <span className="rounded-full bg-amber-600 px-2 text-xs text-white">{rows.length}</span>
            </button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent dir="rtl" className="max-h-[90dvh] max-w-2xl overflow-y-auto">
                    <DialogHeader className="text-start">
                        <DialogTitle>تحويلات للمراجعة</DialogTitle>
                        <DialogDescription>
                            اتأكد إن الفلوس وصلت فعلاً في الحساب قبل ما تدوس. الديبوزت لما يتأكد الأوردر بيكمّل تأكيده لوحده، والدفع المسبق خصمه متطبق على الأوردر من دلوقتي.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3">
                        {rows.map(r => (
                            <Item key={r.id} row={r} businessId={businessId} accounts={accounts}
                                onChat={() => { setOpen(false); onOpenChat(r.customer_phone); }}
                                onDone={() => setRows(prev => prev.filter(x => x.id !== r.id))} />
                        ))}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}

function Item({ row: r, businessId, accounts, onChat, onDone }: {
    row: Row; businessId: string; accounts: { id: string; name: string }[]; onChat: () => void; onDone: () => void;
}) {
    const [treasury, setTreasury] = useState("");
    const deposit = r.kind === "deposit", shipping = r.kind === "shipping", asked = deposit || shipping;
    // Some send the whole price instead of the deposit, and some less: whatever arrived is enough.
    const [amount, setAmount] = useState(String(Math.round(r.amount)));
    const [busy, setBusy] = useState<"verify" | "reject" | null>(null);
    const act = async (action: "verify" | "reject") => {
        if (action === "verify" && !treasury) { toast.info("اختار الخزنة اللي الفلوس دخلت فيها."); return; }
        if (action === "verify" && asked && !(Number(amount) > 0)) { toast.info("اكتب المبلغ اللي وصل."); return; }
        setBusy(action);
        const res = await fetch("/api/whatsapp/prepay", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ business_id: businessId, id: r.id, action, treasury: action === "verify" ? treasury : undefined, amount: asked && action === "verify" ? Number(amount) : undefined }),
        }).catch(() => null);
        const j = await res?.json().catch(() => ({}));
        setBusy(null);
        if (!res?.ok) { toast.error(j?.error || "ماتسجلش، جرّب تاني."); if (res?.status === 409) onDone(); return; }
        toast.success(shipping
            ? action === "verify" ? `اتسجل ${egp(Number(amount))} مصاريف شحن في ${treasury}. بلّغ شركة الشحن ترجّع الشحنة.` : "اتبعت للعميل إن التحويل ما وصلش."
            : deposit
            ? action === "verify" ? `اتسجل ${egp(Number(amount))} في ${treasury}. الأوردر هيتأكد لوحده أول ما العميل يخلص الخطوات.` : "اتبعت للعميل إن التحويل ما وصلش، ومستنيين صورة تانية."
            : action === "verify" ? `اتسجل ${egp(r.amount)} في ${treasury}، والأوردر بقى مدفوع.` : "الخصم اتشال والأوردر رجع كاش عند الاستلام.");
        onDone();
    };
    const shipped = r.order_status && !["waiting", "pending", "processing", "prepared"].includes(r.order_status.toLowerCase());
    return (
        <div className="flex gap-3 rounded-lg border p-3">
            {r.proof_media_id ? (
                <a href={`/api/whatsapp/media/${r.proof_media_id}?business_id=${businessId}`} target="_blank" rel="noreferrer" className="shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/whatsapp/media/${r.proof_media_id}?business_id=${businessId}`} alt="صورة التحويل" className="h-28 w-20 rounded-md border object-cover" />
                </a>
            ) : <div className="flex h-28 w-20 shrink-0 items-center justify-center rounded-md border text-xs text-muted-foreground">ملف</div>}
            <div className="min-w-0 flex-1 space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-x-2">
                    <span className="font-semibold">{r.customer_name || r.customer_phone}</span>
                    <span className="font-mono text-xs text-muted-foreground" dir="ltr">#{r.order_id.slice(0, 8).toUpperCase()}</span>
                    <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{shipping ? "شحن أوردر مش عايز يستلمه" : deposit ? "ديبوزت الشحن" : "دفع مسبق بخصم 5٪"}</span>
                    {r.late && <span className="rounded bg-muted px-1.5 text-xs">بعد المعاد</span>}
                    {shipped && !shipping && <span className="rounded bg-red-100 px-1.5 text-xs text-red-700">الأوردر اتشحن</span>}
                </div>
                {asked ? (
                    <label className="flex flex-wrap items-center gap-2">
                        <span>المطلوب <b>{egp(r.amount)}</b>، واللي وصل:</span>
                        <Input inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value.replace(/\D/g, ""))} className="h-8 w-24" aria-label="المبلغ اللي وصل" />
                    </label>
                ) : <div>المفروض يحوّل <b>{egp(r.amount)}</b> <span className="text-muted-foreground">(بدل {egp(r.due_before)}، خصم {egp(r.discount)})</span></div>}
                <div className="flex flex-wrap items-center gap-2">
                    <Select value={treasury} onValueChange={setTreasury} dir="rtl">
                        <SelectTrigger className="h-8 w-40"><SelectValue placeholder="الخزنة" /></SelectTrigger>
                        <SelectContent>{accounts.map(a => <SelectItem key={a.id} value={a.name}>{a.name}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button size="sm" onClick={() => act("verify")} disabled={!!busy}>
                        {busy === "verify" && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}الفلوس وصلت
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => act("reject")} disabled={!!busy}>
                        {busy === "reject" && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" />}ماوصلتش
                    </Button>
                    <Button size="sm" variant="ghost" onClick={onChat}>افتح الشات</Button>
                </div>
            </div>
        </div>
    );
}
