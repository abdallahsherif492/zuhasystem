"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { normalizeGovernorate } from "@/lib/governorates";
import { treasuries } from "@/lib/accounting/order-deposits";
import {
    KIND_AR, WAREHOUSE_SHARE, acceptMessage, egp, eligibility, moneyOf, piecesText, rejectMessage, requestRef, suggested,
    type OrderRequest, type ReplacementItem, type RequestKind,
} from "@/lib/requests/shared";
import { KINDS, ReplacementPicker } from "@/components/requests/request-form";

type Payer = "company" | "customer";
type Method = "courier" | "transfer";

async function post(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const res = await fetch("/api/order-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { toast.error(String(j.error || "حصلت مشكلة، جرّب تاني.")); return null; }
    return j;
}

function Choice<T extends string>({ value, onChange, options, label }: { value: T | null; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
    return (
        <fieldset className="space-y-1.5">
            <legend className="text-sm font-semibold">{label}</legend>
            <div className="flex flex-wrap gap-2">
                {options.map(o => (
                    <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
                        className={cn("rounded-md border px-3 py-1.5 text-sm", value === o.value ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                        {o.label}
                    </button>
                ))}
            </div>
        </fieldset>
    );
}

function Money({ id, label, value, onChange, hint }: { id: string; label: string; value: number; onChange: (n: number) => void; hint?: string }) {
    return (
        <div className="space-y-1">
            <label htmlFor={id} className="text-sm font-semibold">{label}</label>
            <div className="flex items-center gap-2">
                <Input id={id} type="number" inputMode="numeric" min={0} value={Number.isFinite(value) ? value : 0}
                    onChange={e => onChange(Math.max(0, Math.round(Number(e.target.value) || 0)))} className="w-32 tabular-nums" />
                <span className="text-sm text-muted-foreground">جنيه</span>
            </div>
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
    );
}

function Treasury({ businessId, value, onChange, label = "الخزنة اللي الفلوس طلعت منها" }: { businessId: string; value: string; onChange: (v: string) => void; label?: string }) {
    const [list, setList] = useState<{ id: string; name: string }[]>([]);
    useEffect(() => { treasuries(businessId).then(setList); }, [businessId]);
    return (
        <div className="space-y-1">
            <p className="text-sm font-semibold">{label}</p>
            <Select value={value} onValueChange={onChange}>
                <SelectTrigger className="w-64"><SelectValue placeholder="اختار الخزنة" /></SelectTrigger>
                <SelectContent>{list.map(t => <SelectItem key={t.id} value={t.name}>{t.name}</SelectItem>)}</SelectContent>
            </Select>
        </div>
    );
}

function MessageBox({ value, onChange, send, onSend, edited, onReset }: { value: string; onChange: (v: string) => void; send: boolean; onSend: (b: boolean) => void; edited: boolean; onReset: () => void }) {
    return (
        <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3">
            <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm font-semibold">
                    <Checkbox checked={send} onCheckedChange={c => onSend(!!c)} />ابعت للعميلة على الواتساب
                </label>
                {edited && <button type="button" onClick={onReset} className="text-xs text-muted-foreground underline">رجّع الرسالة الأصلية</button>}
            </div>
            {send && <Textarea value={value} onChange={e => onChange(e.target.value)} rows={6} className="bg-background text-sm" />}
            {send && <p className="text-xs text-muted-foreground">لو العميلة ماكتبتش في آخر 24 ساعة، بتروح في رسالة جاهزة متوافق عليها من واتساب بنفس الكلام.</p>}
        </div>
    );
}

type AcceptProps = { open: boolean; onOpenChange: (o: boolean) => void; businessId: string; request: OrderRequest; governorate: string | null; onDone: () => void };

/** «اقبل الطلب»: a compensation has its own (the courier's answer); the rest, below. */
export function AcceptDialog(props: AcceptProps) {
    return props.request.kind === "compensation" ? <CompensationAcceptDialog {...props} /> : <CustomerAcceptDialog {...props} />;
}

/** «شركة الشحن وافقت»: the amount they agreed to pay. */
function CompensationAcceptDialog({ open, onOpenChange, businessId, request: r, onDone }: AcceptProps) {
    const [amount, setAmount] = useState(Math.round(Number(r.items_value) || 0));
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    const submit = async () => {
        if (amount <= 0) { toast.error("اكتب مبلغ التعويض."); return; }
        setBusy(true);
        const j = await post({ business_id: businessId, id: r.id, action: "accept", kind: r.kind, refund_amount: amount, note });
        setBusy(false);
        if (!j) return;
        toast.success(`اتسجل إن شركة الشحن وافقت على ${egp(amount)}.`);
        onOpenChange(false);
        onDone();
    };
    return (
        <Dialog open={open} onOpenChange={o => !busy && onOpenChange(o)}>
            <DialogContent dir="rtl" className="max-w-md">
                <DialogHeader className="pr-8 text-start">
                    <DialogTitle>شركة الشحن وافقت على التعويض</DialogTitle>
                    <DialogDescription>{piecesText(r.items)} · قيمتهم زي ما اتباعوا {egp(r.items_value)}. الفلوس بتتسجل في الخزنة لما توصل.</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <Money id="comp-amount" label="المبلغ اللي وافقوا عليه" value={amount} onChange={setAmount}
                        hint={`نصيب المخزن ${Math.round(WAREHOUSE_SHARE * 100)}%: ${egp(amount * WAREHOUSE_SHARE)}`} />
                    <Textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="ملاحظة (اختياري): هيتخصم من التسوية، هيتحوّل، رقم الشكوى…" />
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>رجوع</Button>
                        <Button onClick={submit} disabled={busy}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}سجّل الموافقة</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

/** Who pays the shipping, how the money goes back, the message. */
function CustomerAcceptDialog({ open, onOpenChange, businessId, request: r, governorate, onDone }: AcceptProps) {
    const k = r.kind;
    const [payer, setPayer] = useState<Payer | null>(k === "complete" ? "company" : null);
    const [fee, setFee] = useState(0);
    const [method, setMethod] = useState<Method | null>(null);
    const [refund, setRefund] = useState(0);
    const [collect, setCollect] = useState(0);
    const [amountsEdited, setAmountsEdited] = useState(false);
    const [stillHave, setStillHave] = useState(true);
    const [treasury, setTreasury] = useState("");
    const [note, setNote] = useState("");
    const [earlier, setEarlier] = useState(0);
    const [message, setMessage] = useState("");
    const [messageEdited, setMessageEdited] = useState(false);
    const [send, setSend] = useState(true);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!open) return;
        let gone = false;
        (async () => {
            const [c, n] = await Promise.all([
                supabase.from("shipping_companies").select("rates, is_default").eq("business_id", businessId).eq("is_default", true).limit(1).maybeSingle(),
                supabase.from("orders").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("parent_order_id", r.order_id),
            ]);
            if (gone) return;
            const key = normalizeGovernorate(governorate || "") || governorate || "";
            const rate = Number((c.data?.rates as Record<string, number> | null)?.[key]);
            setFee(Number.isFinite(rate) && rate > 0 ? rate : 70);
            setEarlier(n.count || 0);
            setNote(`${KIND_AR[k]} من الأوردر #${r.order_id.slice(0, 8).toUpperCase()}: ${piecesText(r.items)}${k === "exchange" ? ` ← ${piecesText(r.replacement)}` : ""}`);
        })();
        return () => { gone = true; };
    }, [open, businessId, r, k, governorate]);

    // The amounts follow the shipping until the owner types their own.
    const auto = useMemo(() => suggested(k, r, payer, fee), [k, r, payer, fee]);
    const refundShown = amountsEdited ? refund : auto.refund_amount;
    const collectShown = amountsEdited ? collect : auto.collect;
    const exchangeOwesHer = k === "exchange" && (amountsEdited ? refund > 0 && collect === 0 : auto.refund_amount > 0);
    const needsMethod = k === "return" || exchangeOwesHer;
    const money = moneyOf(k, r, { shipping_payer: payer, shipping_fee: fee, refund_method: method, refund_amount: refundShown, collect: k === "exchange" && exchangeOwesHer ? 0 : collectShown });
    const ref = requestRef(r.order_id, earlier);
    const autoMessage = acceptMessage(k, r, money, ref);
    const shownMessage = messageEdited ? message : autoMessage;

    const editAmount = (which: "refund" | "collect", n: number) => {
        if (!amountsEdited) { setRefund(auto.refund_amount); setCollect(auto.collect); setAmountsEdited(true); }
        if (which === "refund") setRefund(n); else setCollect(n);
    };

    const submit = async () => {
        if ((k === "return" || k === "exchange") && !payer) { toast.error("اختار الشحن على مين."); return; }
        if (needsMethod && refundShown > 0 && !method) { toast.error("اختار الفلوس هترجعلها إزاي."); return; }
        if (k === "refund_missing" && !treasury) { toast.error("اختار الخزنة."); return; }
        setBusy(true);
        const j = await post({
            business_id: businessId, id: r.id, action: "accept", kind: k,
            shipping_payer: payer, shipping_fee: fee, refund_method: needsMethod ? method : k === "refund_missing" ? "transfer" : null,
            refund_amount: k === "exchange" && !exchangeOwesHer ? 0 : refundShown,
            collect: k === "exchange" && exchangeOwesHer ? 0 : collectShown,
            still_have: stillHave, treasury, note, message: shownMessage, send_message: send,
        });
        setBusy(false);
        if (!j) return;
        const courier = j.courier as { ok: boolean; error?: string } | null;
        if (courier && !courier.ok) toast.warning(`الطلب اتقبل، بس الاسترجاع ماتبعتش لتليغراف: ${courier.error}`);
        else toast.success(`الطلب اتقبل، واتعمل أوردر ${String(j.ref || "").toUpperCase()}${courier?.ok ? " واتبعت لتليغراف" : ""}.`);
        if (send && !j.sent) toast.warning("رسالة الواتساب ماوصلتش للعميلة: ابعتلها من الشات.");
        onOpenChange(false);
        onDone();
    };

    return (
        <Dialog open={open} onOpenChange={o => !busy && onOpenChange(o)}>
            <DialogContent dir="rtl" className="max-h-[92dvh] max-w-xl overflow-y-auto">
                <DialogHeader className="pr-8 text-start">
                    <DialogTitle>قبول طلب {KIND_AR[k]}</DialogTitle>
                    <DialogDescription>هيتعمل أوردر <bdi className="font-mono font-semibold">{ref.toUpperCase()}</bdi> بالتفاصيل دي.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    {k !== "refund_missing" && (
                        <>
                            <Choice label="الشحن على مين؟" value={payer} onChange={setPayer}
                                options={[{ value: "company", label: "على الشركة" }, { value: "customer", label: "على العميلة" }]} />
                            {payer === "customer" && <Money id="acc-fee" label="مصاريف الشحن" value={fee} onChange={setFee} hint="من أسعار شركة الشحن لمحافظتها، تقدر تغيّرها." />}
                        </>
                    )}

                    {k === "return" && (
                        <Money id="acc-refund" label="المبلغ اللي هيرجعلها" value={refundShown} onChange={n => editAmount("refund", n)}
                            hint={`القطع ${egp(r.items_value)}${payer === "customer" ? ` ناقص الشحن ${egp(fee)}` : ""}.`} />
                    )}
                    {k === "exchange" && (exchangeOwesHer
                        ? <Money id="acc-refund" label="فرق السعر اللي هيرجعلها" value={refundShown} onChange={n => editAmount("refund", n)} hint="البديل أرخص من اللي راجع." />
                        : <Money id="acc-collect" label="المندوب يحصّل منها" value={collectShown} onChange={n => editAmount("collect", n)} hint={payer === "customer" ? "فرق السعر ومصاريف الشحن." : "فرق السعر."} />)}
                    {needsMethod && refundShown > 0 && (
                        <Choice label="الفلوس هترجعلها إزاي؟" value={method} onChange={setMethod}
                            options={[{ value: "courier", label: "مع المندوب كاش" }, { value: "transfer", label: "تحويل بعد ما المرتجع يوصلنا" }]} />
                    )}
                    {method === "transfer" && needsMethod && (
                        <p className={cn("text-xs", r.wallet ? "text-muted-foreground" : "font-semibold text-amber-700 dark:text-amber-400")}>
                            {r.wallet ? `هيتحوّلها على ${r.wallet}.` : "مفيش رقم محفظة في الطلب: اطلبه منها في الشات قبل التحويل."}
                        </p>
                    )}

                    {k === "complete" && (
                        <Money id="acc-collect" label="المندوب يحصّل منها" value={collectShown} onChange={n => editAmount("collect", n)}
                            hint="صفر لو اللي دفعته في الأوردر الأصلي كان شامل القطعة." />
                    )}
                    {k === "refund_missing" && (
                        <>
                            <Money id="acc-refund" label="المبلغ اللي هيتحوّلها دلوقتي" value={refundShown} onChange={n => editAmount("refund", n)} hint={r.wallet ? `على ${r.wallet}` : "مفيش رقم محفظة في الطلب."} />
                            <Treasury businessId={businessId} value={treasury} onChange={setTreasury} />
                        </>
                    )}
                    {(k === "complete" || k === "refund_missing") && (
                        <label className="flex items-start gap-2 text-sm">
                            <Checkbox checked={stillHave} onCheckedChange={c => setStillHave(!!c)} className="mt-0.5" />
                            <span>القطعة لسه عندنا في المخزن (اتنست في التغليف)<span className="block text-xs text-muted-foreground">بترجع لعدد المخزن عشان ماتتخصمش مرتين. شيلها لو القطعة ضاعت فعلاً.</span></span>
                        </label>
                    )}

                    <div className="space-y-1">
                        <label htmlFor="acc-note" className="text-sm font-semibold">ملاحظة الأوردر <span className="font-normal text-muted-foreground">(بتظهر على البوليصة)</span></label>
                        <Textarea id="acc-note" value={note} onChange={e => setNote(e.target.value)} rows={2} />
                    </div>

                    <MessageBox value={shownMessage} onChange={v => { setMessage(v); setMessageEdited(true); }} send={send} onSend={setSend}
                        edited={messageEdited} onReset={() => setMessageEdited(false)} />

                    <div className="rounded-lg bg-muted/40 p-3 text-sm">
                        {k === "return" && <>هيتبعت لتليغراف على طول كاسترجاع{money.total < 0 ? `، والمندوب يسلّمها ${egp(-money.total)}` : ""}{money.refund_due > 0 ? `، وتحويل ${egp(money.refund_due)} بعد ما يوصلنا` : ""}. مش هيتطبع.</>}
                        {k === "exchange" && <>هيتطبع للمخزن كاستبدال{money.total > 0 ? `، والمندوب يحصّل ${egp(money.total)}` : money.total < 0 ? `، والمندوب يسلّمها ${egp(-money.total)}` : ""}{money.refund_due > 0 ? `، وتحويل ${egp(money.refund_due)} بعد ما المرتجع يوصلنا` : ""}.</>}
                        {k === "complete" && <>هيتطبع للمخزن كأوردر عادي{money.total > 0 ? ` يحصّل ${egp(money.total)}` : " من غير تحصيل"}.</>}
                        {k === "refund_missing" && <>التحويل {egp(money.refund_now)} بيتسجل دلوقتي{treasury ? ` من ${treasury}` : ""}، والأوردر بيتقفل على طول.</>}
                    </div>

                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>رجوع</Button>
                        <Button onClick={submit} disabled={busy}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}اقبل الطلب</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

/** «غيّر نوع الطلب»: the owner turns an open request into another kind, before answering it. */
export function ChangeKindDialog({ open, onOpenChange, businessId, request: r, orderStatus, onDone }: {
    open: boolean; onOpenChange: (o: boolean) => void; businessId: string; request: OrderRequest; orderStatus: string | null; onDone: () => void;
}) {
    const [kind, setKind] = useState<RequestKind | null>(null);
    const [replacement, setReplacement] = useState<(ReplacementItem & { stock?: number })[]>([]);
    const [busy, setBusy] = useState(false);
    const can = eligibility({ status: orderStatus, created_at: r.created_at });
    const submit = async () => {
        if (!kind) return;
        if (kind === "exchange" && !replacement.length) { toast.error("اختار هتاخد إيه بدالها."); return; }
        const short = kind === "exchange" ? replacement.find(x => x.qty > (x.stock ?? Infinity)) : undefined;
        if (short) { toast.error(`مفيش مخزون كفاية من ${short.name}.`); return; }
        setBusy(true);
        const j = await post({ business_id: businessId, id: r.id, action: "kind", kind, replacement: kind === "exchange" ? replacement.map(({ variant_id, qty, name }) => ({ variant_id, qty, name })) : [] });
        setBusy(false);
        if (!j) return;
        toast.success(`الطلب بقى ${KIND_AR[kind]}. راجعه واقبله أو ارفضه.`);
        onOpenChange(false);
        onDone();
    };
    return (
        <Dialog open={open} onOpenChange={o => !busy && onOpenChange(o)}>
            <DialogContent dir="rtl" className="max-h-[92dvh] max-w-lg overflow-y-auto">
                <DialogHeader className="pr-8 text-start">
                    <DialogTitle>تغيير نوع الطلب</DialogTitle>
                    <DialogDescription>الطلب دلوقتي {KIND_AR[r.kind]}: {piecesText(r.items)}. القطع والتفاصيل والصور هيفضلوا زي ما هم، والعميلة مش هيتبعتلها حاجة.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {KINDS.filter(x => x.kind !== r.kind).map(x => (
                            <button key={x.kind} type="button" onClick={() => setKind(x.kind)} aria-pressed={kind === x.kind} disabled={!can.kinds.includes(x.kind)}
                                className={cn("rounded-lg border p-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                                    kind === x.kind ? "border-primary bg-primary/5 ring-1 ring-primary" : "enabled:hover:bg-muted/60")}>
                                <span className="block text-sm font-semibold">{KIND_AR[x.kind]}</span>
                                <span className="block text-xs text-muted-foreground">{x.about}</span>
                            </button>
                        ))}
                    </div>
                    {can.unsure && kind && kind !== "compensation" && <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">الأوردر لسه Shipped عندنا: غيّر النوع لو العميلة استلمته فعلاً.</p>}
                    {!can.delivered && !can.unsure && <p className="text-xs text-muted-foreground">الأوردر حالته {orderStatus || "مش معروفة"}، يعني العميلة ماستلمتوش: ينفع عليه تعويض بس.</p>}
                    {kind === "exchange" && <ReplacementPicker businessId={businessId} value={replacement} onChange={setReplacement} sameAs={r.items} returnedValue={Number(r.items_value) || 0} />}
                    {r.kind === "exchange" && kind && !!r.replacement.length && <p className="text-xs text-muted-foreground">البديل ({piecesText(r.replacement)}) هيتشال من الطلب، وهيفضل مكتوب في المحادثة.</p>}
                    {(kind === "return" || kind === "refund_missing") && !r.wallet && <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">مفيش رقم محفظة في الطلب: لو الفلوس هترجع تحويل، اطلبه منها في الشات.</p>}
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>رجوع</Button>
                        <Button onClick={submit} disabled={busy || !kind}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{kind ? `خليه ${KIND_AR[kind]}` : "اختار النوع"}</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

/** «ارفض»: the reason, and what the customer is told. */
export function RejectDialog({ open, onOpenChange, businessId, request: r, onDone }: {
    open: boolean; onOpenChange: (o: boolean) => void; businessId: string; request: OrderRequest; onDone: () => void;
}) {
    const [reason, setReason] = useState("");
    const [message, setMessage] = useState("");
    const [edited, setEdited] = useState(false);
    const comp = r.kind === "compensation";
    const [send, setSend] = useState(!comp);
    const [busy, setBusy] = useState(false);
    const shown = edited ? message : rejectMessage(r.kind, r, r.order_id.slice(0, 8), reason);
    const submit = async () => {
        setBusy(true);
        const j = await post({ business_id: businessId, id: r.id, action: "reject", kind: r.kind, reason, message: shown, send_message: send });
        setBusy(false);
        if (!j) return;
        toast.success(comp ? "اتسجل إن شركة الشحن رفضت التعويض." : "الطلب اترفض.");
        if (send && !j.sent) toast.warning("رسالة الواتساب ماوصلتش للعميلة: ابعتلها من الشات.");
        onOpenChange(false);
        onDone();
    };
    return (
        <Dialog open={open} onOpenChange={o => !busy && onOpenChange(o)}>
            <DialogContent dir="rtl" className="max-w-lg">
                <DialogHeader className="pr-8 text-start">
                    <DialogTitle>{comp ? "شركة الشحن رفضت التعويض" : `رفض طلب ${KIND_AR[r.kind]}`}</DialogTitle>
                    <DialogDescription>{comp ? "السبب بيتكتب في الطلب للتيم. العميلة مابيتبعتلهاش حاجة." : "السبب بيتكتب في الطلب للتيم، وفي الرسالة للعميلة لو سبته."}</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <Textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} placeholder={comp ? "قالوا إيه؟" : "ليه؟ مثلاً: القطعة مستعملة"} />
                    {!comp && <MessageBox value={shown} onChange={v => { setMessage(v); setEdited(true); }} send={send} onSend={setSend} edited={edited} onReset={() => setEdited(false)} />}
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>رجوع</Button>
                        <Button variant="destructive" onClick={submit} disabled={busy}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{comp ? "سجّل الرفض" : "ارفض الطلب"}</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

/** «سجّل التحويل»: after the parcel is back, the money leaves a treasury. */
export function RefundDialog({ open, onOpenChange, businessId, request: r, onDone }: {
    open: boolean; onOpenChange: (o: boolean) => void; businessId: string; request: OrderRequest; onDone: () => void;
}) {
    const [amount, setAmount] = useState(Math.round(Number(r.refund_due) || 0));
    const [treasury, setTreasury] = useState("");
    const comp = r.kind === "compensation";
    const [send, setSend] = useState(!comp);
    const [busy, setBusy] = useState(false);
    const submit = async () => {
        if (!treasury) { toast.error("اختار الخزنة."); return; }
        setBusy(true);
        const j = await post({ business_id: businessId, id: r.id, action: "refund", treasury, amount, send_message: send });
        setBusy(false);
        if (!j) return;
        toast.success(comp ? `التعويض ${egp(amount)} اتسجل في ${treasury}، والطلب خلص.` : `التحويل ${egp(amount)} اتسجل، والطلب خلص.`);
        onOpenChange(false);
        onDone();
    };
    return (
        <Dialog open={open} onOpenChange={o => !busy && onOpenChange(o)}>
            <DialogContent dir="rtl" className="max-w-md">
                <DialogHeader className="pr-8 text-start">
                    <DialogTitle>{comp ? "التعويض وصل" : "تسجيل التحويل للعميلة"}</DialogTitle>
                    <DialogDescription>{comp ? "بيتسجل إيراد في الخزنة اللي الفلوس دخلتها." : r.wallet ? `حوّل على ${r.wallet}، وبعدين سجّله هنا.` : "مفيش رقم محفظة في الطلب: خده منها في الشات."}</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <Money id="ref-amount" label={comp ? "المبلغ اللي وصل" : "المبلغ اللي اتحوّل"} value={amount} onChange={setAmount}
                        hint={comp ? `نصيب المخزن ${Math.round(WAREHOUSE_SHARE * 100)}%: ${egp(amount * WAREHOUSE_SHARE)}` : undefined} />
                    <Treasury businessId={businessId} value={treasury} onChange={setTreasury} label={comp ? "الخزنة اللي الفلوس دخلتها" : undefined} />
                    {!comp && <label className="flex items-center gap-2 text-sm"><Checkbox checked={send} onCheckedChange={c => setSend(!!c)} />ابعتلها على الواتساب إن الفلوس اتحولت</label>}
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>رجوع</Button>
                        <Button onClick={submit} disabled={busy}>{busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{comp ? "سجّل التعويض" : "سجّل التحويل"}</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

/** «وصلنا المرتجع»: intact pieces go back to stock. */
export function ReceiveDialog({ open, onOpenChange, businessId, request: r, onDone }: {
    open: boolean; onOpenChange: (o: boolean) => void; businessId: string; request: OrderRequest; onDone: () => void;
}) {
    const [busy, setBusy] = useState<boolean | null>(null);
    const go = async (intact: boolean) => {
        setBusy(intact);
        const j = await post({ business_id: businessId, id: r.id, action: "receive", intact });
        setBusy(null);
        if (!j) return;
        toast.success(intact ? "المرتجع اتستلم ورجع المخزن." : "المرتجع اتستلم، ومارجعش المخزن.");
        onOpenChange(false);
        onDone();
    };
    return (
        <Dialog open={open} onOpenChange={o => busy === null && onOpenChange(o)}>
            <DialogContent dir="rtl" className="max-w-md">
                <DialogHeader className="pr-8 text-start">
                    <DialogTitle>وصلنا المرتجع</DialogTitle>
                    <DialogDescription>{piecesText(r.items)}. رجعت حالتها إيه؟</DialogDescription>
                </DialogHeader>
                <div className="grid gap-2">
                    <Button onClick={() => go(true)} disabled={busy !== null} className="h-auto justify-start py-3 text-start">
                        {busy === true && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}
                        <span>سليمة<span className="block text-xs font-normal opacity-80">ترجع عدد المخزن وتتباع تاني</span></span>
                    </Button>
                    <Button variant="outline" onClick={() => go(false)} disabled={busy !== null} className="h-auto justify-start py-3 text-start">
                        {busy === false && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}
                        <span>تالفة أو ناقصة<span className="block text-xs font-normal text-muted-foreground">ماترجعش المخزن، وتكلفتها بتتحسب خسارة</span></span>
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

/** «ابعت لتليغراف تاني». */
export async function retryCourier(businessId: string, id: string): Promise<boolean> {
    const j = await post({ business_id: businessId, id, action: "courier" });
    if (j) toast.success("الاسترجاع اتبعت لتليغراف.");
    return !!j;
}
