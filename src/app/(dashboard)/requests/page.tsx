"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeftRight, ArrowRight, ExternalLink, Loader2, MessageCircle, RotateCcw, Search, Truck } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { useResync } from "@/hooks/use-resync";
import { isOwnerRole } from "@/lib/whatsapp/roles";
import { teamName } from "@/lib/team-names";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signedUrls } from "@/lib/requests/media";
import {
    KIND_AR, STATUS_AR, WAREHOUSE_SHARE, egp, isUnread, piecesText,
    type OrderRequest, type RequestKind, type RequestMessage, type RequestStatus,
} from "@/lib/requests/shared";
import { MediaStrip } from "@/components/requests/media-strip";
import { RequestThread } from "@/components/requests/request-thread";
import { AcceptDialog, ChangeKindDialog, ReceiveDialog, RefundDialog, RejectDialog, otherKinds, retryCourier } from "@/components/requests/request-actions";

type Filter = "open" | "accepted" | "done" | "rejected" | "all";
const FILTERS: { key: Filter; label: string }[] = [
    { key: "open", label: "مستنية رد" },
    { key: "accepted", label: "شغالة" },
    { key: "done", label: "خلصت" },
    { key: "rejected", label: "اترفضت" },
    { key: "all", label: "الكل" },
];
const KIND_TONE: Record<RequestKind, string> = {
    return: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
    exchange: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
    complete: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
    refund_missing: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
    compensation: "bg-stone-200 text-stone-800 dark:bg-stone-800 dark:text-stone-100",
};
const STATUS_TONE: Record<RequestStatus, string> = {
    open: "text-amber-700 dark:text-amber-400",
    accepted: "text-sky-700 dark:text-sky-400",
    done: "text-emerald-700 dark:text-emerald-400",
    rejected: "text-muted-foreground",
};
const LIST_COLS = "id, order_id, kind, status, items, items_value, customer_name, customer_phone, created_by, created_at, last_message_at, last_message_by, participants, new_order_id, refund_due, refunded_at, received_at, courier_error, courier_code";

const ago = (iso: string | null) => {
    if (!iso) return "";
    const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
    if (m < 60) return m <= 1 ? "دلوقتي" : `من ${m} دقيقة`;
    const h = Math.round(m / 60);
    if (h < 24) return `من ${h} ساعة`;
    return `من ${Math.round(h / 24)} يوم`;
};
const localPhone = (p: string | null) => {
    const d = String(p || "").replace(/\D/g, "");
    return /^201\d{9}$/.test(d) ? `0${d.slice(2)}` : /^1\d{9}$/.test(d) ? `0${d}` : d;
};

/** Where an accepted request stands, in a few words. */
function stage(r: Pick<OrderRequest, "kind" | "status" | "refund_due" | "refunded_at" | "received_at" | "courier_error" | "courier_code">): string | null {
    if (r.status !== "accepted") return null;
    if (r.kind === "compensation") return Number(r.refund_due) > 0 && !r.refunded_at ? `مستني التعويض ${egp(Number(r.refund_due))}` : null;
    if (r.kind === "return" && r.courier_error && !r.courier_code) return "⚠️ ماتبعتش لتليغراف";
    if ((r.kind === "return" || r.kind === "exchange") && !r.received_at) return "مستني المرتجع يوصل";
    if (Number(r.refund_due) > 0 && !r.refunded_at) return `باقي تحويل ${egp(Number(r.refund_due))}`;
    return null;
}

export default function RequestsPage() {
    return <Suspense fallback={<div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin" /></div>}><Requests /></Suspense>;
}

function Requests() {
    const { activeBusiness, currentUser, userRole } = useBusiness();
    const businessId = activeBusiness?.id;
    const me = String(currentUser?.email || "").toLowerCase();
    const owner = isOwnerRole(userRole);
    const params = useSearchParams();
    const router = useRouter();
    const [rows, setRows] = useState<OrderRequest[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [reads, setReads] = useState<Map<string, string>>(new Map());
    const [owners, setOwners] = useState<Set<string>>(new Set());
    const [filter, setFilter] = useState<Filter | null>(null);
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [q, setQ] = useState("");
    const selected = params.get("id");
    const shownFilter: Filter = filter ?? (owner ? "open" : "all");

    // Read again: on a tick (after an answer, when the page comes back to the front, every 2 minutes).
    const [tick, setTick] = useState(0);
    const load = useCallback(() => setTick(t => t + 1), []);
    useResync(load, !!businessId, 120_000);
    useEffect(() => {
        if (!businessId || !me) return;
        let gone = false;
        (async () => {
            const [r, rd] = await Promise.all([
                supabase.from("order_requests").select(LIST_COLS).eq("business_id", businessId).order("last_message_at", { ascending: false }).limit(300),
                supabase.from("order_request_reads").select("request_id, read_at").eq("business_id", businessId).eq("user_email", me),
            ]);
            if (gone) return;
            if (r.error) { setProblem(r.error.message.includes("order_requests") ? "صفحة الطلبات محتاجة تحديث قاعدة البيانات (20261213_order_requests.sql)." : r.error.message); setRows([]); return; }
            setProblem(null);
            setRows((r.data || []) as unknown as OrderRequest[]);
            setReads(new Map((rd.data || []).map(x => [x.request_id, x.read_at])));
        })();
        return () => { gone = true; };
    }, [businessId, me, tick]);
    useEffect(() => {
        if (!businessId) return;
        supabase.from("business_users").select("user_email, role").eq("business_id", businessId)
            .then(({ data }) => setOwners(new Set((data || []).filter(u => isOwnerRole(u.role)).map(u => String(u.user_email).toLowerCase()))));
    }, [businessId]);

    const unread = useCallback((r: OrderRequest) => isUnread(r, me, owner, reads.get(r.id)), [me, owner, reads]);
    const counts = useMemo(() => {
        const c: Record<Filter, number> = { open: 0, accepted: 0, done: 0, rejected: 0, all: 0 };
        for (const r of rows || []) { c[r.status as Filter]++; c.all++; }
        return c;
    }, [rows]);
    const unreadCount = (rows || []).filter(unread).length;
    const list = useMemo(() => {
        const s = q.trim().toLowerCase();
        return (rows || []).filter(r =>
            (shownFilter === "all" || r.status === shownFilter) && (!unreadOnly || unread(r)) &&
            (!s || [r.customer_name, r.customer_phone, r.order_id.slice(0, 8), piecesText(r.items)].some(x => String(x || "").toLowerCase().includes(s))));
    }, [rows, shownFilter, unreadOnly, unread, q]);

    const open = (id: string | null) => router.replace(id ? `/requests?id=${id}` : "/requests", { scroll: false });
    const markRead = useCallback((id: string, at: string) => {
        setReads(prev => new Map(prev).set(id, at));
    }, []);

    if (!businessId) return null;
    return (
        // Room at the bottom for the floating help button, which would cover the chat box.
        <div dir="rtl" className="space-y-4 pb-24">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold">طلبات الاسترجاع والاستبدال والتعويض</h1>
                    <p className="text-sm text-muted-foreground">
                        {owner ? "الطلبات اللي التيم قدمها: اقبل أو ارفض أو اسأل عليها." : "كل الطلبات المتقدمة وحالتها. الطلب الجديد بيتقدم من الأوردر نفسه أو من شات العميلة."}
                    </p>
                </div>
            </div>

            {problem && <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">{problem}</p>}

            <div className={cn("grid gap-4 lg:grid-cols-[minmax(320px,400px)_1fr]")}>
                <aside className={cn("space-y-3", selected && "hidden lg:block")}>
                    <div className="flex flex-wrap gap-1.5">
                        {FILTERS.map(f => (
                            <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={shownFilter === f.key}
                                className={cn("rounded-full px-3 py-1 text-sm", shownFilter === f.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>
                                {f.label} <span className="tabular-nums opacity-70">{counts[f.key]}</span>
                            </button>
                        ))}
                        <button type="button" onClick={() => setUnreadOnly(u => !u)} aria-pressed={unreadOnly}
                            className={cn("rounded-full px-3 py-1 text-sm", unreadOnly ? "bg-rose-600 text-white" : "bg-muted text-muted-foreground hover:text-foreground")}>
                            رسايل جديدة <span className="tabular-nums opacity-80">{unreadCount}</span>
                        </button>
                    </div>
                    <div className="relative">
                        <Search className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="اسم، موبايل، رقم أوردر، منتج" className="ps-8" />
                    </div>
                    {!rows && <div className="flex h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
                    {rows && !list.length && (
                        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                            {rows.length ? "مفيش طلبات هنا." : "مفيش طلبات لسه. الطلب بيتقدم من زرار «استرجاع / استبدال» على أوردر اتسلم، في صفحة الأوردرات أو في شات العميلة."}
                        </p>
                    )}
                    <ul className="space-y-2">
                        {list.map(r => {
                            const isNew = unread(r);
                            const st = stage(r);
                            return (
                                <li key={r.id}>
                                    <button type="button" onClick={() => open(r.id)}
                                        className={cn("w-full rounded-xl border p-3 text-start transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                            selected === r.id && "border-primary bg-primary/5", isNew && "border-rose-300 dark:border-rose-800")}>
                                        <div className="flex items-center gap-2">
                                            <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-semibold", KIND_TONE[r.kind])}>{KIND_AR[r.kind]}</span>
                                            <bdi className="font-mono text-xs text-muted-foreground">#{r.order_id.slice(0, 8).toUpperCase()}</bdi>
                                            <span className="ms-auto text-xs text-muted-foreground">{ago(r.last_message_at || r.created_at)}</span>
                                            {isNew && <span className="h-2.5 w-2.5 rounded-full bg-rose-600" aria-label="فيه جديد" />}
                                        </div>
                                        <p className="mt-1.5 truncate text-sm font-semibold">{r.customer_name || "عميلة"}</p>
                                        <p className="truncate text-xs text-muted-foreground">{piecesText(r.items)}</p>
                                        <div className="mt-1.5 flex items-center gap-2 text-xs">
                                            <span className={cn("font-semibold", STATUS_TONE[r.status])}>{STATUS_AR[r.status]}</span>
                                            {st && <span className="text-muted-foreground">· {st}</span>}
                                            <span className="ms-auto text-muted-foreground">{teamName(r.created_by)}</span>
                                        </div>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </aside>

                <main className={cn("min-w-0", !selected && "hidden lg:block")}>
                    {selected ? (
                        <RequestDetail key={selected} businessId={businessId} id={selected} me={me} owner={owner} owners={owners}
                            onBack={() => open(null)} onChanged={load} onRead={markRead} />
                    ) : (
                        <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-muted-foreground">
                            <RotateCcw className="h-8 w-8 opacity-40" />
                            <p className="text-sm">اختار طلب من القايمة.</p>
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}

interface OrderLite { id: string; status: string; ref_code: string | null; total_amount: number; customer_info: { name?: string; phone?: string; address?: string; governorate?: string } | null; courier_code?: string | null }

function RequestDetail({ businessId, id, me, owner, owners, onBack, onChanged, onRead }: {
    businessId: string; id: string; me: string; owner: boolean; owners: Set<string>;
    onBack: () => void; onChanged: () => void; onRead: (id: string, at: string) => void;
}) {
    const [r, setR] = useState<OrderRequest | null>(null);
    const [missing, setMissing] = useState(false);
    const [messages, setMessages] = useState<RequestMessage[]>([]);
    const [original, setOriginal] = useState<OrderLite | null>(null);
    const [made, setMade] = useState<OrderLite | null>(null);
    const [signed, setSigned] = useState<Map<string, string>>(new Map());
    const [dialog, setDialog] = useState<"accept" | "reject" | "kind" | "refund" | "receive" | null>(null);
    const [retrying, setRetrying] = useState(false);
    const signedRef = useRef<Map<string, string>>(new Map());
    const readRef = useRef<string | null>(null);
    const signedAt = useRef(0);

    const [tick, setTick] = useState(0);
    const reload = useCallback(() => setTick(t => t + 1), []);
    // While it is open and in front: new messages every minute (useResync's floor).
    useResync(reload, true, 30_000);
    useEffect(() => {
        let gone = false;
        (async () => {
            const [a, m] = await Promise.all([
                supabase.from("order_requests").select("*").eq("business_id", businessId).eq("id", id).maybeSingle(),
                supabase.from("order_request_messages").select("*").eq("request_id", id).order("created_at"),
            ]);
            if (gone) return;
            const req = a.data as OrderRequest | null;
            if (!req) { setMissing(true); return; }
            const ids = [req.order_id, req.new_order_id].filter(Boolean) as string[];
            const { data: orders } = await supabase.from("orders").select("id, status, ref_code, total_amount, customer_info, courier_code").in("id", ids);
            const byId = new Map((orders || []).map(o => [o.id, o as OrderLite]));
            const msgs = (m.data || []) as RequestMessage[];
            // Links only for files not signed yet; all again after 50 minutes (they last an hour).
            if (Date.now() - signedAt.current > 50 * 60_000) { signedRef.current = new Map(); signedAt.current = Date.now(); }
            const paths = [...req.media, ...msgs.flatMap(x => x.media || [])].map(x => x.path).filter((p): p is string => !!p && !signedRef.current.has(p));
            if (paths.length) {
                const fresh = await signedUrls(paths);
                if (gone) return;
                signedRef.current = new Map([...signedRef.current, ...fresh]);
                setSigned(signedRef.current);
            }
            setR(req); setMessages(msgs);
            setOriginal(byId.get(req.order_id) || null);
            setMade(req.new_order_id ? byId.get(req.new_order_id) || null : null);
            // Read: only when there is something newer than the last time.
            if (!readRef.current || (req.last_message_at && Date.parse(req.last_message_at) > Date.parse(readRef.current))) {
                const at = new Date().toISOString();
                readRef.current = at;
                await supabase.from("order_request_reads").upsert({ request_id: id, user_email: me, business_id: businessId, read_at: at }, { onConflict: "request_id,user_email" });
                onRead(id, at);
            }
        })();
        return () => { gone = true; };
    }, [businessId, id, me, onRead, tick]);

    const changed = () => { reload(); onChanged(); };
    if (missing) return <p className="rounded-lg border p-6 text-sm text-muted-foreground">الطلب ده مش موجود.</p>;
    if (!r) return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

    const ci = original?.customer_info || {};
    const phone = localPhone(r.customer_phone || ci.phone || "");
    const d = r.decision;
    const canReceive = r.status === "accepted" && (r.kind === "return" || r.kind === "exchange") && !r.received_at;
    const owesRefund = r.status === "accepted" && Number(r.refund_due) > 0 && !r.refunded_at;
    const courierStuck = r.status === "accepted" && r.kind === "return" && !r.courier_code && made && String(made.status).toLowerCase() === "pending";

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" size="sm" onClick={onBack} className="lg:hidden"><ArrowRight className="me-1 h-4 w-4" />الطلبات</Button>
                <span className={cn("rounded-md px-2 py-0.5 text-sm font-semibold", KIND_TONE[r.kind])}>{KIND_AR[r.kind]}</span>
                <span className={cn("text-sm font-semibold", STATUS_TONE[r.status])}>{STATUS_AR[r.status]}</span>
                {stage(r) && <span className="text-sm text-muted-foreground">· {stage(r)}</span>}
                <div className="ms-auto flex flex-wrap gap-2">
                    {phone && (
                        <Button asChild variant="outline" size="sm">
                            <Link href={`/whatsapp?phone=${phone}`}><MessageCircle className="me-1.5 h-4 w-4 text-[#25d366]" />افتح شات العميلة</Link>
                        </Button>
                    )}
                    <Button asChild variant="outline" size="sm">
                        <Link href={`/orders/${r.order_id}`}>الأوردر #{r.order_id.slice(0, 8).toUpperCase()}<ExternalLink className="ms-1.5 h-3.5 w-3.5" /></Link>
                    </Button>
                </div>
            </div>

            <section className="space-y-3 rounded-xl border p-4">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2 className="text-lg font-bold">{r.customer_name || "عميلة"}</h2>
                    <bdi dir="ltr" className="text-sm text-muted-foreground">{phone}</bdi>
                    <span className="text-xs text-muted-foreground">{ci.address}{ci.governorate ? `، ${ci.governorate}` : ""}</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                        <p className="mb-1 text-xs font-semibold text-muted-foreground">{r.kind === "complete" || r.kind === "refund_missing" ? "الناقص" : r.kind === "compensation" ? "اتكسر أو ضاع" : "راجع"}</p>
                        <ul className="space-y-0.5 text-sm">
                            {r.items.map(i => <li key={i.order_item_id}>{i.name} <span className="text-muted-foreground">×{i.qty} · {egp(i.price)}</span></li>)}
                        </ul>
                        <p className="mt-1 text-xs text-muted-foreground">القيمة زي ما اتدفعت: <b className="text-foreground">{egp(r.items_value)}</b></p>
                    </div>
                    {r.kind === "exchange" && (
                        <div>
                            <p className="mb-1 text-xs font-semibold text-muted-foreground">هتاخد بدالها</p>
                            <ul className="space-y-0.5 text-sm">
                                {r.replacement.map(i => <li key={i.variant_id}>{i.name} <span className="text-muted-foreground">×{i.qty} · {egp(i.price)}</span></li>)}
                            </ul>
                        </div>
                    )}
                </div>
                {r.details && <p className="whitespace-pre-line rounded-lg bg-muted/40 p-3 text-sm">{r.details}</p>}
                <MediaStrip media={r.media} businessId={businessId} signed={signed} />
                <p className="text-xs text-muted-foreground">
                    قدّمه {teamName(r.created_by)} {ago(r.created_at)}
                    {r.wallet && <> · المحفظة / انستا: <bdi dir="ltr" className="font-medium text-foreground">{r.wallet}</bdi></>}
                </p>
            </section>

            {r.status === "open" && owner && (
                <div className="flex flex-wrap gap-2">
                    <Button onClick={() => setDialog("accept")}>{r.kind === "compensation" ? "شركة الشحن وافقت" : "اقبل الطلب"}</Button>
                    <Button variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => setDialog("reject")}>{r.kind === "compensation" ? "شركة الشحن رفضت" : "ارفض"}</Button>
                    {otherKinds(r, original?.status).length > 0 && <Button variant="outline" onClick={() => setDialog("kind")}><ArrowLeftRight className="me-1.5 h-4 w-4" />غيّر نوع الطلب</Button>}
                </div>
            )}
            {r.status === "open" && !owner && <p className="text-sm text-muted-foreground">{r.kind === "compensation" ? "ارفع الطلب لشركة الشحن بالصور، واكتب ردهم في المحادثة تحت. الأونر بيسجّل المبلغ اللي وافقوا عليه." : "مستني رد الأونر. لو عندك تفاصيل زيادة اكتبها في المحادثة تحت."}</p>}
            {r.kind === "compensation" && r.status === "open" && owner && <p className="text-sm text-muted-foreground">لما شركة الشحن ترد على التعويض، سجّل ردها من هنا.</p>}

            {(r.status === "accepted" || r.status === "done") && d && (
                <section className="space-y-2 rounded-xl border p-4 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold">اتقبل {r.decided_by ? `من ${teamName(r.decided_by)}` : ""}</p>
                        {made && (
                            <Button asChild variant="outline" size="sm" className="ms-auto">
                                <Link href={`/orders/${made.id}`}><Truck className="me-1.5 h-4 w-4" />الأوردر {(made.ref_code || made.id.slice(0, 8)).toUpperCase()} · {made.status}</Link>
                            </Button>
                        )}
                    </div>
                    <ul className="space-y-0.5 text-muted-foreground">
                        {d.shipping_payer && <li>الشحن على {d.shipping_payer === "company" ? "الشركة" : `العميلة (${egp(d.shipping_fee)})`}</li>}
                        {/* With a transfer the order's total turns negative once she is paid: that is not the courier's. */}
                        {made && d.refund_method !== "transfer" && Number(made.total_amount) < 0 && <li>المندوب يسلّمها {egp(-Number(made.total_amount))}</li>}
                        {made && Number(made.total_amount) > 0 && <li>المندوب يحصّل {egp(Number(made.total_amount))}</li>}
                        {r.kind === "compensation" && Number(r.refund_due) > 0 && <li>التعويض {egp(Number(r.refund_due))} {r.refunded_at ? `وصل في ${r.refund_treasury}` : "لسه ماوصلش"} · نصيب المخزن {Math.round(WAREHOUSE_SHARE * 100)}%: {egp(Number(r.refund_due) * WAREHOUSE_SHARE)}</li>}
                        {r.kind !== "compensation" && Number(r.refund_due) > 0 && <li>تحويل {egp(Number(r.refund_due))} {r.refunded_at ? `اتعمل من ${r.refund_treasury}` : "بعد ما المرتجع يوصلنا"}</li>}
                        {r.kind === "refund_missing" && r.refunded_at && <li>اتحوّلها {egp(d.refund_amount)} من {r.refund_treasury}</li>}
                        {r.courier_code && <li>تليغراف: <bdi className="font-mono">{r.courier_code}</bdi></li>}
                        {r.received_at && <li>المرتجع وصل {r.received_intact ? "سليم ورجع المخزن" : "تالف أو ناقص"} ({teamName(r.received_by)})</li>}
                        {d.send_message && <li>رسالة العميلة: {d.sent_via === "text" ? "اتبعتت" : d.sent_via === "template" ? "اتبعتت كرسالة جاهزة" : "ماوصلتش، ابعتلها من الشات"}</li>}
                    </ul>
                    {courierStuck && (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2 dark:border-amber-800 dark:bg-amber-950/40">
                            <span className="text-amber-900 dark:text-amber-200">ماتبعتش لتليغراف: {r.courier_error}</span>
                            {owner && (
                                <Button size="sm" variant="outline" disabled={retrying} className="ms-auto"
                                    onClick={async () => { setRetrying(true); if (await retryCourier(businessId, r.id)) changed(); setRetrying(false); }}>
                                    {retrying && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}ابعت تاني
                                </Button>
                            )}
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                        {canReceive && <Button size="sm" onClick={() => setDialog("receive")}>وصلنا المرتجع</Button>}
                        {owesRefund && r.kind === "compensation" && owner && <Button size="sm" onClick={() => setDialog("refund")}>التعويض وصل ({egp(Number(r.refund_due))})</Button>}
                        {owesRefund && r.kind !== "compensation" && r.received_at && owner && <Button size="sm" onClick={() => setDialog("refund")}>سجّل التحويل ({egp(Number(r.refund_due))})</Button>}
                        {owesRefund && r.kind !== "compensation" && !r.received_at && <span className="text-xs text-muted-foreground">التحويل بيتسجل بعد ما المرتجع يوصلنا.</span>}
                    </div>
                </section>
            )}
            {r.status === "rejected" && d && (
                <p className="rounded-xl border p-4 text-sm">{r.kind === "compensation" ? "شركة الشحن رفضت التعويض" : "اترفض"}{r.decided_by ? ` من ${teamName(r.decided_by)}` : ""}{d.note ? `: ${d.note}` : "."}</p>
            )}

            <RequestThread businessId={businessId} requestId={r.id} me={me} owners={owners} messages={messages} signed={signed}
                onSent={m => setMessages(prev => [...prev, m])} />

            {dialog === "accept" && <AcceptDialog open onOpenChange={o => !o && setDialog(null)} businessId={businessId} request={r} governorate={ci.governorate || null} onDone={changed} />}
            {dialog === "reject" && <RejectDialog open onOpenChange={o => !o && setDialog(null)} businessId={businessId} request={r} onDone={changed} />}
            {dialog === "kind" && <ChangeKindDialog open onOpenChange={o => !o && setDialog(null)} businessId={businessId} request={r} orderStatus={original?.status || null} onDone={changed} />}
            {dialog === "refund" && <RefundDialog open onOpenChange={o => !o && setDialog(null)} businessId={businessId} request={r} onDone={changed} />}
            {dialog === "receive" && <ReceiveDialog open onOpenChange={o => !o && setDialog(null)} businessId={businessId} request={r} onDone={changed} />}
        </div>
    );
}
