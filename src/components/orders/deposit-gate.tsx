"use client";

import { useEffect, useState } from "react";
import { Copy, HandCoins, Loader2, MessageCircle, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { egp } from "@/components/orders/order-summary";
import { treasuries } from "@/lib/accounting/order-deposits";
import { phoneNumbers, whatsappLink } from "@/lib/orders/contact";
import { depositWhy, waiveDeposit, type OrderDeposit } from "@/lib/orders/deposit-gate";
import type { DepositDesk } from "@/lib/whatsapp/prepay";

export interface GatedOrder { id: string; name?: string | null; phone?: string | null; need: OrderDeposit; paid: number }

/**
 * «محتاج ديبوزت قبل ما يتأكد»: opened instead of confirming an order whose customer must pay the shipping ahead.
 * Three ways on: ask the customer for it, write down the one that arrived (then the order is confirmed), or, for an
 * owner or admin, confirm without it. `onReady`: nothing is in the way any more; confirm it now.
 */
export function DepositGate({ businessId, order, canWaive, onClose, onReady, onAsked }: {
    businessId: string; order: GatedOrder | null; canWaive: boolean;
    onClose: () => void; onReady: (paid: number) => void; onAsked?: () => void;
}) {
    return (
        <Dialog open={!!order} onOpenChange={o => { if (!o) onClose(); }}>
            <DialogContent dir="rtl" className="max-h-[92dvh] max-w-lg overflow-y-auto">
                {order && <Body key={order.id} businessId={businessId} order={order} canWaive={canWaive} onReady={onReady} onAsked={onAsked} onClose={onClose} />}
            </DialogContent>
        </Dialog>
    );
}

function Body({ businessId, order, canWaive, onReady, onAsked, onClose }: {
    businessId: string; order: GatedOrder; canWaive: boolean; onReady: (paid: number) => void; onAsked?: () => void; onClose: () => void;
}) {
    const [desk, setDesk] = useState<DepositDesk | null>(null);
    const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
    const [amount, setAmount] = useState(String(Math.max(0, Math.round(order.need.amount - order.paid))));
    const [treasury, setTreasury] = useState("");
    const [busy, setBusy] = useState<"ask" | "record" | "waive" | null>(null);
    const [asked, setAsked] = useState(false);
    useEffect(() => {
        let gone = false;
        treasuries(businessId).then(a => { if (!gone) setAccounts(a); });
        fetch(`/api/whatsapp/deposit?business_id=${businessId}&order_id=${order.id}`).then(r => (r.ok ? r.json() : null)).then((d: DepositDesk | null) => {
            if (gone || !d) return;
            setDesk(d);
            if (d.amount) setAmount(String(d.amount));
        }).catch(() => {});
        return () => { gone = true; };
    }, [businessId, order.id]);

    const post = async (what: "ask" | "record", extra: Record<string, unknown> = {}) => {
        setBusy(what);
        const res = await fetch("/api/whatsapp/deposit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, order_id: order.id, action: what, ...extra }) }).catch(() => null);
        const body = await res?.json().catch(() => ({}));
        setBusy(null);
        if (res?.ok) return true;
        toast.error(body?.error || "الاتصال وقع، جرّب تاني.");
        return false;
    };
    const ask = async () => {
        if (!(await post("ask"))) return;
        setAsked(true);
        toast.success("اتطلب من العميل على الواتساب. أول ما يبعت صورة التحويل هتلاقيها هنا وفي «تحويلات للمراجعة».");
        onAsked?.();
    };
    const record = async () => {
        const n = Number(amount);
        if (!(n > 0) || !treasury) { toast.info("اكتب المبلغ اللي وصل، واختار الخزنة اللي دخل فيها."); return; }
        const seen = desk?.paid ?? order.paid;
        if (await post("record", { amount: n, treasury, seen })) onReady(seen + n);
    };
    const waive = async () => {
        setBusy("waive");
        const error = await waiveDeposit(order.id);
        setBusy(null);
        if (error) toast.error(error); else onReady(order.paid);
    };

    const need = desk?.need || order.need, left = desk?.need ? desk.amount : Math.max(0, Math.round(order.need.amount - order.paid));
    const proof = desk?.state === "proof", phone = phoneNumbers(order.phone)[0];
    const own = desk?.text && phone ? whatsappLink(phone, desk.text) : null;
    return (
        <>
            <DialogHeader className="text-start">
                <DialogTitle className="flex items-center gap-2 text-xl"><HandCoins className="h-6 w-6 text-amber-600" />محتاج ديبوزت {egp(left)} قبل ما يتأكد</DialogTitle>
                <DialogDescription className="text-[15px] leading-relaxed text-foreground">
                    {order.name ? `${order.name}: ` : ""}{depositWhy(need)}. {need.reason === "total" || need.told ? "الديبوزت بيتخصم" : "الديبوزت بقيمة الشحن وبيتخصم"} من اللي هيدفعه للمندوب.
                </DialogDescription>
            </DialogHeader>

            {proof ? (
                <div className="flex items-center gap-3 rounded-xl bg-amber-50 p-3 dark:bg-amber-950/30">
                    {desk.proof_media_id && (
                        <a href={`/api/whatsapp/media/${desk.proof_media_id}?business_id=${businessId}`} target="_blank" rel="noreferrer" className="shrink-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/whatsapp/media/${desk.proof_media_id}?business_id=${businessId}`} alt="صورة التحويل" className="h-32 w-24 rounded-lg border object-cover" />
                        </a>
                    )}
                    <p className="text-[15px] font-semibold leading-relaxed text-amber-950 dark:text-amber-100">العميل بعت صورة التحويل. اتأكد إن الفلوس دخلت الحساب فعلاً، وبعدها سجّلها تحت.</p>
                </div>
            ) : (
                <div className="space-y-2">
                    <h3 className="font-bold">لسه ما دفعش؟ اطلبه منه</h3>
                    {desk?.state === "asked" && !asked && <p className="text-sm text-muted-foreground">اتطلب منه قبل كده على الواتساب ({new Date(desk.asked_at!).toLocaleString("ar-EG", { weekday: "long", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" })}) ولسه ما بعتش الصورة.</p>}
                    <div className="flex flex-wrap gap-2">
                        <Button onClick={ask} disabled={!!busy || asked || !desk?.can_write} className="h-11 gap-2 bg-[#25d366] font-bold text-white hover:bg-[#1fb855]">
                            {busy === "ask" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4 -scale-x-100" />}{asked ? "اتبعتت ✓" : "ابعتله من رقم الشركة"}
                        </Button>
                        {own && (
                            <Button asChild variant="outline" className="h-11 gap-2"><a href={own} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" />ابعتها من موبايلك</a></Button>
                        )}
                        {desk?.text && (
                            <Button variant="ghost" className="h-11 gap-2" onClick={() => navigator.clipboard.writeText(desk.text).then(() => toast.success("الرسالة اتنسخت."))}><Copy className="h-4 w-4" />انسخ الرسالة</Button>
                        )}
                    </div>
                    {desk && !desk.can_write && <p className="text-sm text-muted-foreground">العميل ماكتبلناش في آخر 24 ساعة، فواتساب مش هيوصّلها من رقم الشركة. ابعتها من موبايلك أو قولهاله في المكالمة.</p>}
                </div>
            )}

            <div className="space-y-3 border-t pt-4">
                <h3 className="font-bold">{proof ? "الفلوس وصلت" : "الديبوزت وصل؟ سجّله وأكّد الأوردر"}</h3>
                <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                        <Label htmlFor="deposit-amount">المبلغ اللي وصل</Label>
                        <Input id="deposit-amount" inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value.replace(/\D/g, ""))} className="h-11 text-base" />
                    </div>
                    <div className="space-y-1.5">
                        <Label>دخل خزنة إيه؟</Label>
                        <Select value={treasury} onValueChange={setTreasury} dir="rtl">
                            <SelectTrigger className="h-11 w-full"><SelectValue placeholder="اختار الخزنة" /></SelectTrigger>
                            <SelectContent>{accounts.map(a => <SelectItem key={a.id} value={a.name}>{a.name}</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                </div>
                <p className="text-sm text-muted-foreground">وصل أقل من المطلوب؟ اكتبه زي ما وصل، والأوردر هيتأكد عادي.</p>
                <Button onClick={record} disabled={!!busy} className="h-12 w-full gap-2 bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700">
                    {busy === "record" && <Loader2 className="h-4 w-4 animate-spin" />}سجّل الديبوزت وأكّد الأوردر
                </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <Button variant="ghost" onClick={onClose}>رجوع</Button>
                {canWaive && (
                    <Button variant="ghost" onClick={waive} disabled={!!busy} className="text-destructive hover:text-destructive">
                        {busy === "waive" && <Loader2 className="me-1 h-4 w-4 animate-spin" />}أكّده من غير ديبوزت (على مسؤوليتي)
                    </Button>
                )}
            </div>
        </>
    );
}
