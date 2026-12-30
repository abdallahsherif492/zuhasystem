"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { ShippingChatStatus, chatStateOf, useChatStates } from "@/components/whatsapp/order-chat-status";
import { useWhatsAppConnected } from "@/components/whatsapp/send-confirmation";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, cn, normalizeSearchText } from "@/lib/utils";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    Loader2, LifeBuoy, Phone, Search, RefreshCw, MessageCircle,
    BarChart3, ChevronDown, ClipboardCopy, Clock, Download, PhoneCall, PhoneMissed, PhoneOff, ClipboardCheck,
} from "lucide-react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { format } from "date-fns";
import { ago } from "@/components/orders/confirmation-attempts";
import { isOwnerRole } from "@/lib/whatsapp/roles";
import { placeName } from "@/lib/shipping/board";
import { CourierBoard } from "@/components/logistics/courier-board";
import {
    FOLLOW_TONE, FollowupRecorder, OrderBrief, loadOrderBriefs, type OrderBriefData, dayLabel, followChip, followDueAt, followStateOf, isFailed, outcomeLabel,
    phoneNumbers, quickFollowup, todayStr, waLink, type Followup, type FollowState, type Issue,
} from "@/components/logistics/shipping-followup";

/**
 * Four lists, in the order they matter. «لم يتم التسليم» is the one a call
 * still saves: the courier tried today and nothing has gone back yet.
 * «مؤجل للتسليم» waits on a new day. «قيد التوصيل ومتأخر» is a call to the
 * courier, not the customer: it says «out for delivery» for days. What is going
 * back is last. Beside them, for the owners, each courier's problems in numbers
 * (courier-board.tsx).
 */
type Tab = "not_delivered" | "hold" | "late" | "returning";
const TABS: { key: Tab; label: string; hint: string }[] = [
    { key: "not_delivered", label: "لم يتم التسليم", hint: "المندوب حاول ومعرفش يسلّم — لسه ماترجعش، كلّم العميل دلوقتي" },
    { key: "hold", label: "مؤجل للتسليم", hint: "مستني ميعاد تسليم جديد — اتأكد إن العميل موجود وعايزه" },
    { key: "late", label: "قيد التوصيل ومتأخر", hint: "مع المندوب من أيام ومحدش سلّمها — كلّم شركة الشحن" },
    { key: "returning", label: "راجع لينا", hint: "في طريقها للمخزن" },
];
const tabOf = (r: Issue): Tab => r.bucket === "stale" ? "late" : r.bucket;
/** Handed back to us, says the courier, and nobody has recorded it. */
const unlisted = (r: Issue) => r.courier_state === "RTRN";

/** The courier reported something after our last call: it is news, and due now. */
const isFresh = (r: Issue) => !!r.courier_state_at && (!r.last_followup || Date.parse(r.courier_state_at) > Date.parse(r.last_followup));
/** Due now first, then needs a decision, then has a time, then waiting on delivery. */
const STATE_RANK: Record<FollowState, number> = { today: 0, decide: 1, later: 2, delivering: 3 };
const stateOf = (r: Issue, now: number): FollowState => isFresh(r) ? "today" : followStateOf(r, now);

/** "من 5 دقايق", "من ساعتين", "من 3 أيام". */
function since(iso: string | null | undefined, now: number) {
    if (!iso) return null;
    const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
    if (m < 1) return "دلوقتي";
    if (m < 60) return m === 1 ? "من دقيقة" : `من ${m} دقيقة`;
    const h = Math.round(m / 60);
    if (h < 24) return h === 1 ? "من ساعة" : h === 2 ? "من ساعتين" : `من ${h} ساعات`;
    const d = Math.round(h / 24);
    return d === 1 ? "من يوم" : d === 2 ? "من يومين" : `من ${d} أيام`;
}

/** Room for the list and the board side by side. */
const WIDE = "(min-width: 1280px)", BOARD_KEY = "courier-board";

/** Filter key for orders with no courier attached. */
const NO_COURIER = "__none__";

/**
 * Worklist for orders stuck with the courier.
 *
 * These are not lost orders. A parcel only becomes a return when it physically
 * reaches the warehouse, so until then a phone call still recovers it — and
 * recovering one is far cheaper than winning a new order, because the courier
 * fee and the ad spend have already been paid.
 *
 * Sorted by how long each order has been stuck rather than by when it was
 * created: an order placed three weeks ago that shipped yesterday is healthy,
 * and one that has been Returning since Tuesday is not.
 */
export default function ShippingIssuesPage() {
    const { activeBusiness, currentUser, userRole } = useBusiness();
    const owner = isOwnerRole(userRole);
    const { t } = useLanguage();

    const [rows, setRows] = useState<Issue[]>([]);
    const [loading, setLoading] = useState(true);
    const [unavailable, setUnavailable] = useState(false);
    const [tab, setTab] = useState<Tab>("not_delivered");
    // When Telegraf was last asked (courier_watch, every 3 minutes in working hours).
    const [watch, setWatch] = useState<{ checked_at: string; ok: boolean } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    // Worked out again each minute, so a retry whose time comes moves to "today".
    const [now, setNow] = useState(() => Date.now());
    const chatStates = useChatStates(activeBusiness?.id, rows.map(r => r.customer_phone));
    // No WhatsApp number connected: the customer's chat opens in the moderator's own WhatsApp instead.
    const manualWhatsApp = useWhatsAppConnected(activeBusiness?.id) === false;
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 60_000);
        return () => clearInterval(timer);
    }, []);
    // Courier by name — the RPC returns the name, and one courier's problems
    // are one conversation with one account manager.
    const [courier, setCourier] = useState("all");
    const [exporting, setExporting] = useState(false);
    const [query, setQuery] = useState("");
    const [staleDays, setStaleDays] = useState(3);
    const [expanded, setExpanded] = useState<string | null>(null);
    const [history, setHistory] = useState<Record<string, Followup[]>>({});

    // The owners' board: beside the list, over the whole page, or put away. On a narrow screen it opens over the page.
    const [board, setBoard] = useState<"side" | "full" | "off">("off");
    const [turn, setTurn] = useState(0);
    useEffect(() => {
        if (!owner || !window.matchMedia(WIDE).matches) return;
        if (localStorage.getItem(BOARD_KEY) !== "off") setBoard("side");
    }, [owner]);
    const showBoard = (v: "side" | "full" | "off") => {
        const to = v === "side" && !window.matchMedia(WIDE).matches ? "off" : v;
        setBoard(to);
        if (window.matchMedia(WIDE).matches) localStorage.setItem(BOARD_KEY, to === "off" ? "off" : "on");
    };

    // The order the follow-up panel is open on.
    const [recording, setRecording] = useState<Issue | null>(null);

    // `quiet`: the automatic refresh — no spinner, and a failed refresh
    // leaves the list as it was instead of replacing it with an error.
    const readAt = useRef(0);
    const load = useCallback(async (quiet = false) => {
        if (!activeBusiness) return;
        readAt.current = Date.now();
        if (!quiet) setLoading(true);
        const { data, error } = await supabase.rpc("get_shipping_issues", {
            p_business_id: activeBusiness.id,
            p_stale_days: staleDays,
        });
        if (error) {
            console.error("Shipping issues failed to load:", error);
            if (!quiet) { setUnavailable(true); setRows([]); }
        } else {
            setUnavailable(false);
            // The reference is the order's own: its first 8 characters, as
            // printed on the waybill. The function in the database returned
            // the EasyOrders id for some orders — a UUID that matches no
            // parcel — so it is worked out here rather than trusted.
            setRows(((data as Issue[]) || []).map(r => ({ ...r, reference: String(r.order_id).slice(0, 8) })));
        }
        const { data: w } = await supabase.from("courier_watch").select("checked_at, ok").eq("business_id", activeBusiness.id).maybeSingle();
        setWatch(w as { checked_at: string; ok: boolean } | null);
        if (!quiet) setLoading(false);
    }, [activeBusiness, staleDays]);

    useEffect(() => { load(); }, [load]);

    // Several people work this list. Every 30 seconds while the page is visible,
    // and whenever someone comes back to the tab, it reloads quietly, so a
    // follow-up a colleague recorded moves the order to its tab here too.
    useEffect(() => {
        // Coming back fires both events below, and switching windows fires them again and again: one read for them all.
        const refresh = () => { if (document.visibilityState === "visible" && Date.now() - readAt.current > 10_000) load(true); };
        const timer = setInterval(refresh, 30_000);
        document.addEventListener("visibilitychange", refresh);
        window.addEventListener("focus", refresh);
        return () => {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", refresh);
            window.removeEventListener("focus", refresh);
        };
    }, [load]);

    // Each order's products and address, fetched once for the orders on the page.
    const [briefs, setBriefs] = useState<Record<string, OrderBriefData>>({});
    const missingBriefs = useMemo(() => rows.map(r => r.order_id).filter(id => !(id in briefs)), [rows, briefs]);
    useEffect(() => {
        if (!activeBusiness || missingBriefs.length === 0) return;
        let live = true;
        loadOrderBriefs(activeBusiness.id, missingBriefs).then(found => {
            if (!live) return;
            // An order with nothing found is marked too, so it is not asked for again.
            const empty: OrderBriefData = { address: null, phone2: null, notes: null, shipping: 0, paid: 0, items: [] };
            setBriefs(prev => ({ ...prev, ...Object.fromEntries(missingBriefs.map(id => [id, found[id] ?? empty])) }));
        });
        return () => { live = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeBusiness?.id, missingBriefs.join(",")]);

    async function loadHistory(orderId: string) {
        if (history[orderId] || !activeBusiness) return;
        const { data } = await supabase
            .from("shipping_followups")
            .select("id, outcome, note, next_action_at, created_by, created_at")
            .eq("business_id", activeBusiness.id)
            .eq("order_id", orderId)
            .order("created_at", { ascending: false });
        setHistory(prev => ({ ...prev, [orderId]: (data as Followup[]) || [] }));
    }

    // The search, then the courier: the tabs count from both, the couriers' buttons from the open tab.
    const found = useMemo(() => {
        const q = normalizeSearchText(query);
        return rows.filter(r => {
            if (!q) return true;
            const hay = normalizeSearchText(
                `${r.reference} ${r.customer_name || ""} ${r.customer_phone || ""} ${r.governorate || ""} ${r.courier || ""} ${(briefs[r.order_id]?.items || []).map(i => i.name).join(" ")}`);
            return hay.includes(q);
        });
    }, [rows, query, briefs]);
    const searched = useMemo(() => courier === "all" ? found : found.filter(r => (r.courier || NO_COURIER) === courier), [found, courier]);

    const counts = useMemo(() => {
        const c: Record<Tab, number> = { not_delivered: 0, hold: 0, late: 0, returning: 0 };
        for (const r of searched) c[tabOf(r)]++;
        return c;
    }, [searched]);

    // The open tab: who is due now first, and among them the newest word from
    // the courier (the customer still remembers the delivery agent's call).
    const base = useMemo(() => {
        const at = (r: Issue) => (r.courier_state_at ? Date.parse(r.courier_state_at) : 0);
        const due = (r: Issue) => followDueAt(r) ?? Infinity;
        const mine = searched.filter(r => tabOf(r) === tab);
        // One courier at a time, since it is one call to each; its latest first.
        if (tab === "late") {
            const n = new Map<string, number>();
            for (const r of mine) n.set(r.courier || NO_COURIER, (n.get(r.courier || NO_COURIER) || 0) + 1);
            return mine.sort((a, b) => n.get(b.courier || NO_COURIER)! - n.get(a.courier || NO_COURIER)! || (a.courier || "").localeCompare(b.courier || "") || Number(b.days_stuck) - Number(a.days_stuck));
        }
        return mine.sort((a, b) =>
            Number(unlisted(b)) - Number(unlisted(a)) ||
            STATE_RANK[stateOf(a, now)] - STATE_RANK[stateOf(b, now)]
            || at(b) - at(a)
            || due(a) - due(b)
            || Number(b.days_stuck) - Number(a.days_stuck));
    }, [searched, tab, now]);
    const filtered = base;
    const dueNow = useMemo(() => base.filter(r => stateOf(r, now) === "today"), [base, now]);

    /** Every courier holding something, with how many of the open tab are its. */
    const couriers = useMemo(() => {
        const m = new Map<string, number>(rows.map(r => [r.courier || NO_COURIER, 0]));
        found.forEach(r => { if (tabOf(r) === tab) m.set(r.courier || NO_COURIER, (m.get(r.courier || NO_COURIER) || 0) + 1); });
        return [...m.entries()].sort((a, b) => b[1] - a[1]);
    }, [rows, found, tab]);

    /** The late ones of a courier, to send to it: its waybills and how long, and nothing of the customer. */
    async function copyFor(name: string) {
        const mine = base.filter(r => (r.courier || NO_COURIER) === name);
        const lines = mine.map(r => [`#${r.reference.toUpperCase()}`, r.courier_code && r.courier_code.toLowerCase() !== r.reference.toLowerCase() ? r.courier_code : null, r.governorate && placeName(r.governorate), `${r.days_stuck} يوم`].filter(Boolean).join(" - "));
        try { await navigator.clipboard.writeText(`شحنات قيد التوصيل ومتأخرة (${mine.length})\n\n${lines.join("\n")}`); toast.success(`اتنسخت ${mine.length} شحنة، ابعتها للشركة`); }
        catch { toast.error("المتصفح منع النسخ. جرّب زرار الشيت."); }
    }
    /** From the board: one shipment, in its list. */
    function findOne(id: string) {
        const r = rows.find(x => x.reference.toLowerCase() === id.toLowerCase());
        setCourier("all"); setQuery(id);
        if (r) setTab(tabOf(r)); else toast.info("الشحنة دي مش في القوايم المفتوحة دلوقتي");
        if (board === "full") showBoard("side");
    }

    /**
     * The sheet is every stuck order under the filters — same bucket, same
     * courier, same search, whatever list it is in — so picking one courier and
     * exporting gives the file to send that courier.
     *
     * The issues RPC carries what the cards need and no more, so the address,
     * second phone and payment are read for just these orders at export time.
     * A courier cannot chase a parcel without the address, and needs the
     * amount still due rather than the total when a deposit was taken. Read in
     * chunks: a few hundred ids in one filter overflows the request URL.
     */
    async function exportSheet() {
        if (!activeBusiness || base.length === 0) return;
        setExporting(true);
        try {
            const ids = base.map(r => r.order_id);
            const extra = new Map<string, any>();
            let partial = false;
            for (let i = 0; i < ids.length; i += 100) {
                const { data, error } = await supabase
                    .from("orders")
                    .select("id, created_at, customer_info, notes, payment_status, paid_amount")
                    .eq("business_id", activeBusiness.id)
                    .in("id", ids.slice(i, i + 100));
                if (error) { partial = true; continue; }
                (data || []).forEach(o => extra.set(o.id, o));
            }

            const bucketLabel = (b: string) => ({ not_delivered: "لم يتم التسليم", hold: "مؤجل للتسليم", returning: "راجع لينا", stale: "قيد التوصيل ومتأخر" } as Record<string, string>)[b] || b;
            const sheetRows = base.map(r => {
                const o = extra.get(r.order_id) || {};
                const info = o.customer_info || {};
                const total = Number(r.total_amount) || 0;
                const paid = Number(o.paid_amount) || 0;
                const due = o.payment_status === "Paid" ? 0 : Math.max(total - paid, 0);
                return {
                    "رقم الأوردر": r.reference,
                    "الحالة": r.status,
                    "نوع المشكلة": bucketLabel(r.bucket),
                    "عالق من (يوم)": r.days_stuck,
                    "حالة شركة الشحن": r.courier_state_name || "",
                    "سبب شركة الشحن": r.courier_reason || "",
                    "المحاولات": r.courier_attempts ?? "",
                    "ميعاد التسليم الجاي": r.courier_redeliver_on || "",
                    "شركة الشحن": r.courier || "",
                    "بوليصة الشركة": r.courier_code || "",
                    "آخر حركة عند الشركة": r.courier_moved_at ? String(r.courier_moved_at).slice(0, 10) : "",
                    "العميل": r.customer_name || "",
                    "موبايل 1": info.phone || r.customer_phone || "",
                    "موبايل 2": info.phone2 || "",
                    "المحافظة": r.governorate || "",
                    "العنوان": info.address || "",
                    "قيمة الأوردر": total,
                    "المطلوب تحصيله": due,
                    "عدد المتابعات": Number(r.followup_count) || 0,
                    "آخر متابعة": r.followup_count ? outcomeLabel(r.last_outcome) : "",
                    "المتابعة الجاية": r.next_action_at || "",
                    "أكده": r.closed_by || "",
                    "ملاحظات الأوردر": o.notes || "",
                    "تاريخ الأوردر": o.created_at ? String(o.created_at).slice(0, 10) : "",
                };
            });

            const ws = XLSX.utils.json_to_sheet(sheetRows);
            // Widths from the longest value in each column, so the sheet opens
            // readable instead of as a wall of truncated cells.
            const keys = Object.keys(sheetRows[0]);
            ws["!cols"] = keys.map(k => ({
                wch: Math.min(60, Math.max(k.length, ...sheetRows.map(r => String((r as any)[k] ?? "").length)) + 2),
            }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "مشاكل الشحن");
            // Arabic content reads right to left in Excel too.
            wb.Workbook = { Views: [{ RTL: true }] } as any;

            const tag = courier === "all" ? "all" : courier.replace(/[^\p{L}\p{N}]+/gu, "_");
            XLSX.writeFile(wb, `shipping_issues_${tag}_${todayStr()}.xlsx`);

            if (partial) toast.warning("اتصدّر، بس بعض العناوين مااتحملتش. جرّب تاني لو محتاجها.");
            else toast.success(`اتصدّر ${sheetRows.length} أوردر`);
        } catch (e: any) {
            console.error("Export failed:", e);
            toast.error(e?.message || "مش قادر يصدّر الشيت");
        } finally {
            setExporting(false);
        }
    }

    // One sentence over the list instead of four cards: the tabs already
    // count the untouched and the due ones.
    const totals = useMemo(() => ({
        count: base.length,
        val: base.reduce((s, r) => s + Number(r.total_amount || 0), 0),
    }), [base]);

    function openRecorder(r: Issue) {
        setRecording(r);
        loadHistory(r.order_id);
    }

    /** The order after this one in the list as it is on screen. */
    const nextAfter = (r: Issue | null) => {
        if (!r) return null;
        const i = filtered.findIndex(x => x.order_id === r.order_id);
        return filtered.slice(i + 1).find(x => x.order_id !== r.order_id) ?? null;
    };

    // Saved: forget the cached history, reload quietly, and either close the
    // panel or carry straight on to the next order — a moderator working
    // through the list should not have to find their place again.
    /** One tap on a card: a call that got nowhere. */
    async function quick(r: Issue, outcome: "no_answer" | "phone_off") {
        if (!activeBusiness) return;
        setBusy(`${r.order_id}:${outcome}`);
        const error = await quickFollowup(activeBusiness.id, r.order_id, outcome, currentUser?.email ?? null);
        setBusy(null);
        if (error) { toast.error("ماتسجلتش، جرّب تاني."); return; }
        const n = Number(r.followup_count) + 1;
        const after = { ...r, followup_count: n, last_outcome: outcome, last_followup: new Date().toISOString(), next_action_at: null };
        setRows(prev => prev.map(x => x.order_id === r.order_id ? after : x));
        setHistory(prev => { const h = { ...prev }; delete h[r.order_id]; return h; });
        const st = followStateOf(after);
        toast.success(st === "decide" ? `اتسجلت. ${n} محاولات من غير نتيجة — في «محتاج قرار».` : `اتسجلت. هيرجعلك ${followChip(after).text.replace("نكلّمه ", "")}.`);
    }

    function afterSave(openNext: boolean) {
        const done = recording;
        const following = openNext ? nextAfter(done) : null;
        if (done) setHistory(prev => { const n = { ...prev }; delete n[done.order_id]; return n; });
        load(true);
        if (following) openRecorder(following);
        else setRecording(null);
    }

    if (unavailable) {
        return (
            <Card>
                <CardHeader>
                    <CardTitle>{t("مشاكل الشحن")}</CardTitle>
                    <CardDescription>
                        شغّل supabase/migrations/20260825_shipping_issues.sql عشان الصفحة دي تشتغل.
                    </CardDescription>
                </CardHeader>
            </Card>
        );
    }

    const selectedCourier = courier === "all" ? null : courier === NO_COURIER ? "بدون شركة شحن" : courier;

    const list = (
        <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
                        <LifeBuoy className="h-6 w-6 text-primary sm:h-7 sm:w-7" />
                        {t("مشاكل الشحن")}
                    </h1>
                    {!loading && (
                        <p className="mt-1 text-sm text-muted-foreground">
                            {totals.count > 0 && <>{totals.count} أوردر بقيمة <span dir="ltr" className="font-semibold text-foreground">{formatCurrency(totals.val)}</span> · </>}
                            {/* How fresh the courier's word is, so nobody has to open Telegraf to check. */}
                            {watch
                                ? <span className={cn(!watch.ok && "text-red-600")}>{watch.ok ? "تيليجراف اتحدّث" : "تيليجراف وقع"} {since(watch.checked_at, now)}</span>
                                : "تيليجراف بيتحدّث كل 3 دقايق"}
                        </p>
                    )}
                </div>
                <div className="flex gap-2">
                    {owner && board === "off" && (
                        <Button variant="outline" onClick={() => showBoard(window.matchMedia(WIDE).matches ? "side" : "full")} className="h-11 gap-2"><BarChart3 className="h-4 w-4" />لوحة الشركات</Button>
                    )}
                    <Button variant="outline" onClick={exportSheet} disabled={exporting || loading || base.length === 0}
                        className="h-11 gap-2 border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400">
                        {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                        {/* The count says what will be in the file, so a filter
                            left on by accident is noticed before sending it. */}
                        {selectedCourier ? `شيت ${selectedCourier}` : "Excel"} ({base.length})
                    </Button>
                    <Button variant="outline" size="icon" onClick={() => { void load(); setTurn(n => n + 1); }} className="h-11 w-11" aria-label={t("تحديث")}>
                        <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
                    </Button>
                </div>
            </div>

            {/* The first two are the ones a call still saves. */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {TABS.map(f => {
                    const active = tab === f.key;
                    const n = counts[f.key];
                    return (
                        <button key={f.key} type="button" onClick={() => setTab(f.key)}
                            className={cn("flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-2 py-2 text-center transition-colors",
                                active ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted",
                                !active && f.key === "not_delivered" && n > 0 && "border-red-400 dark:border-red-800")}>
                            <span className="text-2xl font-black tabular-nums leading-none">{n}</span>
                            <span className="text-sm font-semibold leading-tight">{f.label}</span>
                        </button>
                    );
                })}
            </div>
            <p className="text-sm text-muted-foreground">{TABS.find(f => f.key === tab)?.hint}</p>

            <div className="space-y-2">
                {couriers.length > 1 && (
                    <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
                        <button type="button" onClick={() => setCourier("all")}
                            className={cn("h-10 shrink-0 rounded-full border px-3.5 text-sm font-medium",
                                courier === "all" ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>
                            كل الشركات
                        </button>
                        {couriers.map(([name, n]) => (
                            <button key={name} type="button" onClick={() => setCourier(name)}
                                className={cn("h-10 shrink-0 rounded-full border px-3.5 text-sm font-medium",
                                    courier === name ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>
                                {name === NO_COURIER ? "بدون شركة" : name} <span className="opacity-70">({n})</span>
                            </button>
                        ))}
                    </div>
                )}
                <div className="flex gap-2">
                    <div className="relative min-w-0 flex-1 sm:max-w-sm">
                        <Search className="absolute start-2.5 top-3 h-4 w-4 text-muted-foreground" />
                        <Input placeholder="رقم الأوردر أو العميل أو التليفون" value={query}
                               onChange={e => setQuery(e.target.value)} className="h-10 bg-background ps-8" />
                    </div>
                    {tab === "late" && <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title="الشحن يعتبر متأخر بعد كام يوم">
                        متأخر بعد
                        <Input type="number" min={1} max={60} value={staleDays}
                               onChange={e => setStaleDays(Math.max(1, Number(e.target.value) || 3))}
                               className="h-10 w-14 bg-background" />
                        يوم
                    </label>}
                </div>
            </div>

            {/* The one button for working the list: the most urgent order
                due today, opened with its panel. On a phone, under the thumb. */}
            {dueNow.length > 0 && (
                <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 p-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0">
                    <Button onClick={() => openRecorder(dueNow[0])}
                        className="h-14 w-full gap-2 text-base font-bold sm:h-12 sm:w-auto sm:px-8 [&_svg]:size-5">
                        <PhoneCall />اللي عليه الدور ({dueNow.length})
                    </Button>
                </div>
            )}

            {loading ? (
                <div className="flex justify-center p-16"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>
            ) : filtered.length === 0 ? (
                <div className="rounded-xl border border-dashed p-12 text-center text-sm text-muted-foreground">
                    {tab === "not_delivered" ? "مفيش شحنات معرفتش تتسلّم دلوقتي 👌" : "مفيش أوردرات هنا"}
                </div>
            ) : (
                <div className="space-y-3">
                    {filtered.map((r, i) => {
                        const open = expanded === r.order_id;
                        const heads = tab === "late" && (i === 0 || (filtered[i - 1].courier || NO_COURIER) !== (r.courier || NO_COURIER));
                        const quiet = r.courier_moved_at ? Math.floor((now - Date.parse(r.courier_moved_at)) / 86_400_000) : null;
                        const fresh = isFresh(r);
                        const chip = fresh ? { state: "today" as FollowState, text: Number(r.followup_count) ? "جديد من شركة الشحن بعد آخر مكالمة" : "محدش كلّمه" } : followChip(r, now);
                        const phones = phoneNumbers(r.customer_phone);
                        const n = Number(r.followup_count) || 0;
                        return (
                            <Fragment key={r.order_id}>
                            {heads && (
                                <div className={cn("flex items-center justify-between gap-3", i > 0 && "pt-4")}>
                                    <h2 className="text-lg font-bold">{r.courier || "بدون شركة"} <span className="font-semibold tabular-nums text-muted-foreground">{filtered.filter(x => (x.courier || NO_COURIER) === (r.courier || NO_COURIER)).length}</span></h2>
                                    <Button variant="outline" size="sm" className="h-10 gap-2" onClick={() => copyFor(r.courier || NO_COURIER)}><ClipboardCopy className="h-4 w-4" />انسخهم للشركة</Button>
                                </div>
                            )}
                            <article className="overflow-hidden rounded-xl border-2 bg-card shadow-sm">
                                <div className="space-y-3 p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            {/* The same 8 characters printed on the waybill. */}
                                            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                                                <span className="font-mono text-lg font-black tracking-wider" dir="ltr">#{r.reference}</span>
                                                <span className="truncate text-base font-semibold">{r.customer_name || "—"}</span>
                                            </div>
                                            <p className="mt-0.5 text-sm text-muted-foreground">
                                                {[r.courier, r.governorate && placeName(r.governorate)].filter(Boolean).join(" · ") || "—"}
                                            </p>
                                        </div>
                                        <span className="shrink-0 text-lg font-bold tabular-nums" dir="ltr">{formatCurrency(Number(r.total_amount))}</span>
                                    </div>

                                    {/* What the courier says, in its words: the reason is what the call is about. */}
                                    <div className={cn("rounded-lg border px-3 py-2",
                                        r.bucket === "not_delivered" ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40"
                                            : r.bucket === "hold" || r.bucket === "stale" || unlisted(r) ? "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40"
                                            : "bg-muted/40")}>
                                        <p className="text-base font-bold">
                                            {r.bucket === "stale" ? `قيد التوصيل من ${since(new Date(now - r.days_stuck * 86_400_000).toISOString(), now)?.replace("من ", "")}`
                                                : unlisted(r) ? "الشركة بتقول إنها رجّعتها: دوّر عليها في المخزن وسجّلها"
                                                : r.courier_reason || r.courier_state_name || ({ not_delivered: "لم يتم التسليم", hold: "مؤجل للتسليم", returning: "راجع لينا", stale: "" } as Record<string, string>)[r.bucket]}
                                        </p>
                                        <p className="mt-0.5 text-xs text-muted-foreground">
                                            {[
                                                r.bucket === "stale" || unlisted(r) ? r.courier_reason : r.courier_reason && r.courier_state_name,
                                                r.courier_attempts ? `محاولة ${r.courier_attempts}` : null,
                                                r.bucket === "stale" ? quiet === null ? null : quiet >= 1 ? `الشركة ماحركتهاش ${since(r.courier_moved_at, now)}` : "اتحركت النهارده"
                                                    : r.courier_state_at ? since(r.courier_state_at, now) : `${r.days_stuck} يوم`,
                                                r.courier_redeliver_on && r.bucket !== "returning" ? `التسليم الجاي ${dayLabel(r.courier_redeliver_on)}` : null,
                                                r.courier_agent ? `المندوب ${r.courier_agent}` : null,
                                            ].filter(Boolean).join(" · ")}
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-semibold", FOLLOW_TONE[chip.state])}>{chip.text}</span>
                                    </div>

                                    <OrderBrief brief={briefs[r.order_id]} total={Number(r.total_amount)} />

                                    {n > 0 && (
                                        <p className="text-sm">
                                            <span className="font-semibold">{outcomeLabel(r.last_outcome)}</span>
                                            <span className="text-muted-foreground"> · {ago(r.last_followup)}</span>
                                        </p>
                                    )}

                                    {activeBusiness && !manualWhatsApp && (
                                        <ShippingChatStatus state={chatStateOf(chatStates, r.customer_phone)} phone={phones[0] || r.customer_phone} now={now}
                                            businessId={activeBusiness.id} orderId={r.order_id}
                                            kind={r.bucket === "hold" || r.bucket === "not_delivered" ? "hold" : r.bucket === "returning" ? "returning" : null} />
                                    )}

                                    {phones.length === 0 ? (
                                        <p className="text-sm text-muted-foreground">مفيش رقم مسجل</p>
                                    ) : (
                                        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                                            {phones.map(num => (
                                                <Button key={num} asChild variant="outline" className="h-12 gap-1.5 font-mono text-base tabular-nums sm:min-w-44 [&_svg]:size-5">
                                                    <a href={`tel:${num}`}><Phone /><span>{num}</span></a>
                                                </Button>
                                            ))}
                                            {manualWhatsApp && phones.map(waLink).find(Boolean) && (
                                                <Button asChild variant="outline"
                                                    className={cn("h-12 gap-1.5 border-emerald-500/40 text-base text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400 sm:min-w-32 [&_svg]:size-5", phones.length % 2 === 0 && "col-span-2")}>
                                                    <a href={phones.map(waLink).find(Boolean)!} target="_blank" rel="noopener noreferrer"><MessageCircle /><span>واتساب</span></a>
                                                </Button>
                                            )}
                                        </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                                        <Button onClick={() => openRecorder(r)} disabled={!!busy}
                                            className="col-span-2 h-14 gap-2 text-base font-semibold sm:h-12 sm:min-w-44 sm:flex-1 [&_svg]:size-5">
                                            <ClipboardCheck />سجّل اللي حصل
                                        </Button>
                                        <Button variant="outline" disabled={!!busy} onClick={() => quick(r, "no_answer")}
                                            className="h-12 gap-2 border-orange-300 text-[15px] font-semibold text-orange-800 hover:bg-orange-50 dark:border-orange-900 dark:text-orange-300 sm:min-w-32 [&_svg]:size-5">
                                            {busy === `${r.order_id}:no_answer` ? <Loader2 className="animate-spin" /> : <PhoneMissed />}مابيردش
                                        </Button>
                                        <Button variant="outline" disabled={!!busy} onClick={() => quick(r, "phone_off")}
                                            className="h-12 gap-2 text-[15px] font-semibold sm:min-w-32 [&_svg]:size-5">
                                            {busy === `${r.order_id}:phone_off` ? <Loader2 className="animate-spin" /> : <PhoneOff />}مقفول
                                        </Button>
                                    </div>

                                    {n > 0 && (
                                        <button type="button"
                                            className="flex min-h-10 w-full items-center justify-center gap-1 rounded-lg text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                                            onClick={() => { setExpanded(open ? null : r.order_id); if (!open) loadHistory(r.order_id); }}
                                            aria-expanded={open}>
                                            {open ? "اخفي المتابعات" : `المتابعات (${n})`}
                                            <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
                                        </button>
                                    )}
                                </div>

                                {open && (
                                    <div className="border-t bg-muted/20 px-4 py-3">
                                        {!history[r.order_id] ? (
                                            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                                        ) : (
                                            <ol className="space-y-2.5">
                                                {history[r.order_id].map(f => (
                                                    <li key={f.id} className="flex gap-2.5 text-sm">
                                                        <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", isFailed(f.outcome) ? "bg-orange-500" : "bg-emerald-500")} aria-hidden />
                                                        <div className="min-w-0">
                                                            <div className="flex flex-wrap items-center gap-x-2">
                                                                <span className="font-semibold">{outcomeLabel(f.outcome)}</span>
                                                                <span className="text-xs text-muted-foreground">
                                                                    {(f.created_by || "—").split("@")[0]}، {format(new Date(f.created_at), "dd/MM hh:mm a")}
                                                                </span>
                                                                {f.next_action_at && (
                                                                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                                                        <Clock className="h-3 w-3" /> ميعاد {dayLabel(f.next_action_at)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            {f.note && <p className="mt-0.5 text-muted-foreground">{f.note}</p>}
                                                        </div>
                                                    </li>
                                                ))}
                                            </ol>
                                        )}
                                    </div>
                                )}
                            </article>
                            </Fragment>
                        );
                    })}
                </div>
            )}

        </div>
    );

    return (
        <div className="pb-24 sm:pb-0" dir="rtl">
            <div className={cn(board === "side" && "grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,36rem)]")}>
                {board !== "full" && list}
                {owner && activeBusiness && board !== "off" && (
                    <aside className={cn("min-w-0", board === "side" && "hidden xl:sticky xl:top-4 xl:block xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto xl:rounded-2xl xl:[scrollbar-width:thin]")}>
                        <CourierBoard businessId={activeBusiness.id} full={board === "full"} onFull={v => showBoard(v ? "full" : "side")} onClose={() => showBoard("off")} onFind={findOne} turn={turn} />
                    </aside>
                )}
            </div>
            {activeBusiness && (
                <FollowupRecorder
                    issue={recording}
                    brief={recording ? briefs[recording.order_id] : undefined}
                    history={recording ? history[recording.order_id] : undefined}
                    businessId={activeBusiness.id}
                    userEmail={currentUser?.email ?? null}
                    hasNext={!!nextAfter(recording)}
                    onClose={() => setRecording(null)}
                    onSaved={afterSave}
                />
            )}
        </div>
    );
}
