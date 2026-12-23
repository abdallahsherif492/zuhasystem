"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronsUpDown, Download, FileSpreadsheet, Loader2, Send, Truck, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { arabicProductLabel } from "@/lib/orders/product-label";
import { safeLocal } from "@/lib/safe-storage";
import { courierBookAction, courierCancelAction, courierSendAction, type CourierSendResult } from "@/app/(dashboard)/logistics/courier-actions";
import { KANGAROO_BOOK, KANGAROO_MAX_PER_FILE, KANGAROO_TEMPLATE_URL, kangarooValues } from "@/lib/shipping/kangaroo";
import {
    ENGEZ_MAX_PER_FILE, ENGEZ_TEMPLATE_URL, KIND_LABEL, TELEGRAPH_MAX_PER_FILE, TELEGRAPH_TEMPLATE_URL, buildSheetFiles, buildTelegraphFiles,
    cellText, chunkSizes, collectAmount, egyptMobile, engezValues,
    isReturnItem, kindOf, norm, phonesOf, placeOf, readAreaBook, readEngezBook, returnAmountFromNotes,
    type AreaBook, type Certainty, type SheetRow, type ShipmentKind,
} from "@/lib/shipping/telegraph-sheet";

/** The couriers whose upload sheet the system fills, and what differs between them. */
export type SheetCourier = "telegraph" | "engez" | "kangaroo";
const COURIER: Record<SheetCourier, {
    title: string; name: string; url: string; max: number;
    /** Its colour on the banner and the button, so nobody sends to the wrong courier. */
    banner: string; button: string;
    /** Its areas: read from a sheet of the template, or kept in the code. */
    areas: { listSheet: string; readBook: (rows: unknown[][]) => AreaBook } | { book: AreaBook };
    /** Whether this waybill number is one it gave (Engez) or takes (Telegraph and Kangaroo: the order's own). */
    isIts?: (waybill: string, ref: string) => boolean;
    /** Kinds it does not take. */
    refuses?: Partial<Record<ShipmentKind, string>>;
    senderLabel: string; file: string;
    build: (template: ArrayBuffer, rows: SheetRow[], max: number) => Promise<Uint8Array[]>;
}> = {
    telegraph: {
        banner: "bg-sky-600", button: "bg-sky-600 hover:bg-sky-700", isIts: (w, ref) => w.toLowerCase() === ref.toLowerCase(),
        title: "شيت تليغراف", name: "تليغراف", url: TELEGRAPH_TEMPLATE_URL, areas: { listSheet: "الأقاليم", readBook: readAreaBook }, max: TELEGRAPH_MAX_PER_FILE,
        senderLabel: "الراسل الفرعي (كودكم عند تليغراف)", file: "telegraph",
        build: (t, rows, max) => buildTelegraphFiles(t, rows, max),
    },
    engez: {
        banner: "bg-emerald-700", button: "bg-emerald-700 hover:bg-emerald-800",
        title: "شيت انجز", name: "انجز", url: ENGEZ_TEMPLATE_URL, areas: { listSheet: "Lists", readBook: readEngezBook }, max: ENGEZ_MAX_PER_FILE,
        isIts: w => /^NZ\d+$/i.test(w),
        senderLabel: "اسم الراسل الفرعي عند انجز", file: "engez",
        build: (t, rows, max) => buildSheetFiles(t, rows, engezValues, max),
    },
    kangaroo: {
        banner: "bg-amber-700", button: "bg-amber-700 hover:bg-amber-800",
        title: "شيت كانجارو", name: "كانجارو", url: KANGAROO_TEMPLATE_URL, areas: { book: KANGAROO_BOOK }, max: KANGAROO_MAX_PER_FILE,
        isIts: (w, ref) => w.toLowerCase() === ref.toLowerCase(),
        refuses: { return: "كانجارو مالهاش خدمة استرجاع من العميل، ابعته مع شركة تانية" },
        senderLabel: "اسم الراسل عند كانجارو", file: "kangaroo",
        build: (t, rows, max) => buildSheetFiles(t, rows, kangarooValues, max),
    },
};

/**
 * «سحب شيت تليغراف»: the selected orders in Telegraph's own upload sheet.
 *
 * Nothing is downloaded blind. Every order shows where it goes and what the
 * courier collects; whatever the system is not sure of is marked, and the
 * sheet cannot be downloaded while an order has no area, no valid phone, or a
 * return with no amount. More than 60 orders are split over several files.
 *
 * With `send`, the same review ends in the orders going to the courier by API: each
 * gets its waybill number at once, and the box then asks whether to move them
 * to Shipped.
 */

/** Orders per request to the courier, so one answer never takes the server too long. */
const SEND_AT_ONCE = 25;

// The sub-sender Telegraph knows each business by, as on the sheets uploaded so far.
const SENDER_DEFAULT: Record<string, string> = {
    "96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363": "Zuha Store",
    "c2dd1c5e-d4e0-4859-b8d6-7cb124c6e8c4": "2182",
};

interface OrderData {
    id: string; status: string | null; total_amount: number | null; paid_amount: number | null; payment_status: string | null;
    notes: string | null; order_type: string | null;
    /** re-xxxxxxxx for an order made from a return/exchange request (20261213). */
    ref_code?: string | null;
    /** The courier's own number, once the order was sent to it. */
    courier_code?: string | null;
    shipping_company_id?: string | null;
    customer_info: { name?: string; phone?: string; phone2?: string; address?: string; governorate?: string; raw_easyorders_gov?: string } | null;
    items: { quantity: number | null; unmapped_name: string | null; variant: { title: string | null; product: { id: string; name: string | null; description: string | null } | null } | null }[];
}

interface Row {
    id: string; ref: string; status: string; include: boolean;
    name: string; address: string; notes: string; contents: string; itemsText: string;
    /** The products' Arabic names (Engez's «الوصف») and the number of pieces. */
    arLabels: string; pieces: number;
    gov: string | null; area: string | null; placeCertainty: Certainty; placeWhy?: string;
    phoneRaw: string; phone: string; phone2: string | null; phone2Dropped: boolean;
    kind: ShipmentKind; kindFromText: boolean;
    amount: string; amountWhy?: string;
    collect: number; fromNotes: number | null;
    /** Already at a courier under this number: shown, and never sent again. */
    sent: string | null;
    /** The shipping company on the order. */
    company: string | null;
    /** In a sheet: it already has a waybill, so the sheet would be a second parcel. */
    hasWaybill?: string | null;
    /** Another courier this order is reserved for (its name). */
    reservedFor?: string | null;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function itemsText(o: OrderData): string {
    return (o.items || []).filter(i => !isReturnItem(i.variant?.product?.name || i.unmapped_name)).map(i => {
        const name = i.variant?.product?.name || i.unmapped_name || "منتج";
        const v = i.variant?.title && i.variant.title !== "Default" ? ` - ${i.variant.title}` : "";
        const ar = arabicProductLabel(i.variant?.product?.description);
        return `${name}${v}${ar ? ` (${ar})` : ""} x${Number(i.quantity) || 1}`;
    }).join(" + ");
}

function piecesOf(o: OrderData): { arLabels: string; pieces: number } {
    const lines = (o.items || []).filter(i => !isReturnItem(i.variant?.product?.name || i.unmapped_name));
    const labels = [...new Set(lines.map(i => arabicProductLabel(i.variant?.product?.description) || i.variant?.product?.name || i.unmapped_name || "منتج"))];
    return { arLabels: labels.join("، "), pieces: Math.max(1, lines.reduce((s, i) => s + Math.max(0, Number(i.quantity) || 0), 0)) };
}

function contentsFor(kind: ShipmentKind, items: string, notes: string): string {
    if (kind === "return") return `استرجاع: ${cellText(notes) || items || "مرتجع"}`.slice(0, 250);
    if (kind === "exchange") return `استبدال: ${items || cellText(notes)}`.slice(0, 250);
    return items || "منتجات";
}

function toRow(o: OrderData, book: AreaBook): Row {
    const ci = o.customer_info || {};
    const notes = String(o.notes || "");
    const names = (o.items || []).map(i => String(i.variant?.product?.name || i.unmapped_name || ""));
    const { kind, fromText } = kindOf(o.order_type, notes, names);
    const place = placeOf(ci.governorate || ci.raw_easyorders_gov, ci.address, book);
    const phones = phonesOf(ci.phone, ci.phone2);
    const collect = collectAmount(o.total_amount, o.paid_amount, o.payment_status);
    const fromNotes = returnAmountFromNotes(notes);
    const items = itemsText(o);
    let amount = fmt(collect), amountWhy: string | undefined;
    // A request's order (re-…) carries its own amount: what the courier collects,
    // or (negative) what it hands her.
    const own = o.ref_code ? (Number(o.total_amount) || 0) - (Number(o.paid_amount) || 0) : null;
    if (own !== null && kind !== "normal") {
        amount = fmt(o.payment_status === "Paid" ? 0 : own);
    } else if (kind === "return") {
        amount = fromNotes !== null ? fmt(fromNotes) : "";
        amountWhy = fromNotes !== null ? "المبلغ من الملاحظة: اللي المندوب هيدّيه للعميل" : "اكتب المبلغ: بالسالب لو المندوب هيدّي العميل فلوس";
    } else if (kind === "exchange") amountWhy = "التحصيل في الاستبدال: اتأكد من الفرق";
    return {
        id: o.id, ref: o.ref_code || o.id.slice(0, 8), status: String(o.status || ""), include: true,
        name: cellText(ci.name), address: cellText(ci.address), notes, itemsText: items,
        ...piecesOf(o),
        contents: contentsFor(kind, items, notes),
        gov: place.gov, area: place.area, placeCertainty: place.certainty, placeWhy: place.why,
        phoneRaw: phones.typed, phone: phones.phone || phones.typed, phone2: phones.phone2,
        phone2Dropped: !!String(ci.phone2 || "").trim() && !egyptMobile(ci.phone2) && !phones.phone2,
        kind, kindFromText: fromText, amount, amountWhy, collect, fromNotes, sent: o.courier_code || null, company: o.shipping_company_id || null,
    };
}

type Problem = { level: "block" | "check"; text: string };
function problemsOf(r: Row, book: AreaBook, courierName: string, refuses?: Partial<Record<ShipmentKind, string>>): Problem[] {
    const p: Problem[] = [];
    if (r.sent) return p;
    if (r.hasWaybill) p.push({ level: "check", text: `متبعت قبل كده برقم ${r.hasWaybill}، لو نزل في الشيت هيتشحن مرتين` });
    if (r.reservedFor) p.push({ level: "check", text: `محجوز لـ ${r.reservedFor}. علّم عليه بس لو هيتشحن مع ${courierName} بدالها` });
    const refused = refuses?.[r.kind];
    if (refused) p.push({ level: "block", text: refused });
    if (!r.gov || !book[r.gov]) p.push({ level: "block", text: "اختار المحافظة" });
    else if (!r.area || !book[r.gov].includes(r.area)) p.push({ level: "block", text: "اختار المنطقة" });
    else if (r.placeCertainty === "check" && r.placeWhy) p.push({ level: "check", text: r.placeWhy });
    if (!egyptMobile(r.phone)) p.push({ level: "block", text: "رقم الموبايل غلط" });
    else if (r.phoneRaw.replace(/\D/g, "") !== egyptMobile(r.phone)) p.push({ level: "check", text: `الرقم اتظبط من «${r.phoneRaw}»` });
    if (r.phone2Dropped) p.push({ level: "check", text: "الرقم التاني غلط فاتشال" });
    const amt = r.amount.trim() === "" ? NaN : Number(r.amount);
    if (!Number.isFinite(amt)) p.push({ level: "block", text: "اكتب مبلغ التحصيل" });
    else if (r.kind !== "normal" && r.amountWhy) p.push({ level: "check", text: r.amountWhy });
    if (r.kindFromText) p.push({ level: "check", text: `اتعرف إنه ${KIND_LABEL[r.kind]} من الملاحظة أو اسم المنتج` });
    if (!r.name) p.push({ level: "block", text: "مفيش اسم عميل" });
    if (!r.address) p.push({ level: "check", text: "مفيش عنوان" });
    if (r.status && r.status.toLowerCase() !== "prepared") p.push({ level: "check", text: `حالته ${r.status}` });
    return p;
}

function download(name: string, bytes: Uint8Array) {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function TelegraphSheetDialog({ open, onOpenChange, businessId, businessName, orderIds, courier = "telegraph", companyId, companies, send = false, onSent, onShip }: {
    open: boolean; onOpenChange: (open: boolean) => void; businessId: string; businessName: string; orderIds: string[]; courier?: SheetCourier;
    /** The courier's row in the shipping companies, as Settings has it. */
    companyId?: string;
    /** The shipping companies' names, to say which one an order is reserved for. */
    companies?: { id: string; name: string }[];
    /** Send them to the courier by API instead of downloading its sheet. */
    send?: boolean;
    onSent?: () => void;
    /** Moves these orders to Shipped. */
    onShip?: (orderIds: string[]) => Promise<void>;
}) {
    const cfg = COURIER[courier];
    const senderKey = courier === "telegraph" ? `telegraph-sender:${businessId}` : `${courier}-sender:${businessId}`;
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [template, setTemplate] = useState<ArrayBuffer | null>(null);
    const [book, setBook] = useState<AreaBook>({});
    const [rows, setRows] = useState<Row[]>([]);
    const [sender, setSender] = useState("");
    const [showAll, setShowAll] = useState(false);
    // Orders changed here stay on screen once fixed, so the choice can be seen and undone.
    const [touched, setTouched] = useState<Set<string>>(new Set());
    // A few hundred editable rows at once would freeze the page; more on demand.
    const [limit, setLimit] = useState(100);
    const [building, setBuilding] = useState(false);
    const [progress, setProgress] = useState(0);
    const [results, setResults] = useState<CourierSendResult[]>([]);
    const [shipped, setShipped] = useState<"ask" | "moving" | "done" | "no">("ask");
    const [cancelling, setCancelling] = useState<string | null>(null);
    const [files, setFiles] = useState<{ name: string; bytes: Uint8Array; count: number }[]>([]);

    useEffect(() => {
        if (!open) return;
        let gone = false;
        setLoading(true); setError(null); setRows([]); setFiles([]); setShowAll(false); setTouched(new Set()); setLimit(100); setResults([]); setShipped("ask"); setProgress(0);
        setSender(safeLocal.get(senderKey) || (courier === "telegraph" ? SENDER_DEFAULT[businessId] : null) || (businessId === "96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363" ? "Zuha Store" : businessName));
        (async () => {
            try {
                let buf: ArrayBuffer | null = null;
                let areaBook: AreaBook;
                if (send) {
                    const got = await courierBookAction(businessId, courier);
                    if (got.error) throw new Error(got.error);
                    areaBook = got.book;
                } else {
                    const res = await fetch(cfg.url, { cache: "no-store" });
                    if (!res.ok) throw new Error(`قالب ${cfg.title} ماتحمّلش.`);
                    buf = await res.arrayBuffer();
                    if ("book" in cfg.areas) areaBook = cfg.areas.book;
                    else {
                        const XLSX = await import("xlsx");
                        const wb = XLSX.read(buf, { type: "array" });
                        const areasSheet = wb.Sheets[cfg.areas.listSheet];
                        if (!areasSheet) throw new Error(`قالب ${cfg.title} مش سليم (مفيش صفحة المناطق).`);
                        areaBook = cfg.areas.readBook(XLSX.utils.sheet_to_json(areasSheet, { header: 1, defval: "" }) as unknown[][]);
                    }
                }
                const data: OrderData[] = [];
                for (let i = 0; i < orderIds.length; i += 100) {
                    const read = (extra: string) => supabase.from("orders")
                        .select(`id, status, total_amount, paid_amount, payment_status, notes, order_type${extra}, customer_info, items:order_items(quantity, unmapped_name, variant:variants(title, product:products(id, name, description)))`)
                        .eq("business_id", businessId).in("id", orderIds.slice(i, i + 100));
                    let { data: part, error: e } = await read(", ref_code, courier_code, shipping_company_id");
                    if (e) ({ data: part, error: e } = await read(""));
                    if (e) throw e;
                    data.push(...((part || []) as unknown as OrderData[]));
                }
                const byId = new Map(data.map(o => [o.id, o]));
                if (gone) return;
                setTemplate(buf);
                setBook(areaBook);
                setRows(orderIds.map(id => byId.get(id)).filter((o): o is OrderData => !!o).map(o => toRow(o, areaBook)).map(r => (send ? { ...r, include: !r.sent } : { ...r, sent: null, hasWaybill: r.sent, include: !r.sent })).map(r => {
                    // Reserved for another courier: left out until someone ticks it.
                    if (r.sent || !companyId || !r.company || r.company === companyId || r.status.toLowerCase() !== "prepared") return r;
                    return { ...r, include: false, reservedFor: companies?.find(x => x.id === r.company)?.name || "شركة تانية" };
                }));
            } catch (e) {
                if (!gone) setError(e instanceof Error ? e.message : "حصلت مشكلة، جرّب تاني.");
            } finally {
                if (!gone) setLoading(false);
            }
        })();
        return () => { gone = true; };
    }, [open, businessId, businessName, orderIds, cfg, courier, companyId, companies, senderKey, send]);

    const govs = useMemo(() => Object.keys(book), [book]);
    const checked = useMemo(() => rows.map(r => ({ r, problems: problemsOf(r, book, cfg.name, cfg.refuses) })), [rows, book, cfg]);
    const included = checked.filter(x => x.r.include);
    const blocked = included.filter(x => x.problems.some(p => p.level === "block"));
    const toCheck = included.filter(x => !x.problems.some(p => p.level === "block") && x.problems.length > 0);
    const failedNow = new Map(results.filter(x => !x.ok).map(x => [x.orderId, x.message]));
    const visible = showAll ? checked : checked.filter(x => x.problems.length > 0 || !x.r.include || touched.has(x.r.id) || failedNow.has(x.r.id));
    const total = included.reduce((s, x) => s + (Number(x.r.amount) || 0), 0);
    const sizes = chunkSizes(included.length, cfg.max);

    const patch = (id: string, change: Partial<Row>) => {
        setRows(prev => prev.map(r => r.id === id ? { ...r, ...change } : r));
        setTouched(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
    };
    const setKind = (r: Row, kind: ShipmentKind) => {
        const amount = kind === "return" ? (r.fromNotes !== null ? fmt(r.fromNotes) : "") : fmt(r.collect);
        const amountWhy = kind === "return" ? (r.fromNotes !== null ? "المبلغ من الملاحظة: اللي المندوب هيدّيه للعميل" : "اكتب المبلغ: بالسالب لو المندوب هيدّي العميل فلوس")
            : kind === "exchange" ? "التحصيل في الاستبدال: اتأكد من الفرق" : undefined;
        patch(r.id, { kind, kindFromText: false, amount, amountWhy, contents: contentsFor(kind, r.itemsText, r.notes) });
    };

    const sendAll = async () => {
        if (blocked.length || !included.length) return;
        const who = cellText(sender);
        if (!who) { toast.error(`اكتب ${cfg.senderLabel}.`); return; }
        safeLocal.set(senderKey, who);
        setBuilding(true); setProgress(0); setShipped("ask");
        const all: CourierSendResult[] = [];
        let failure: string | null = null;
        for (let i = 0; i < included.length && !failure; i += SEND_AT_ONCE) {
            try {
                const res = await courierSendAction(businessId, courier, included.slice(i, i + SEND_AT_ONCE).map(({ r }) => ({
                    orderId: r.id, kind: r.kind, gov: r.gov!, area: r.area!, name: r.name, phone: r.phone, phone2: r.phone2, address: r.address,
                    items: r.itemsText, contents: r.kind === "normal" ? r.arLabels || r.contents : r.contents, pieces: r.pieces,
                    amount: Number(r.amount), notes: cellText(r.notes), sender: who,
                })));
                if (res.error) failure = res.error;
                all.push(...res.results);
            } catch {
                failure = "الموقع ماردش. اضغط ابعت تاني من غير ما تغيّر حاجة، الشحنات مش هتتكرر.";
            }
            setProgress(all.length);
        }
        setBuilding(false);
        setResults(prev => [...prev.filter(p => !all.some(a => a.orderId === p.orderId)), ...all]);
        const ok = new Map(all.filter(a => a.ok).map(a => [a.orderId, a.waybill!]));
        // Sent ones leave the list; the ones that failed stay in it to be fixed and sent again.
        setRows(prev => prev.map(r => (ok.has(r.id) ? { ...r, sent: ok.get(r.id)!, include: false, company: companyId || r.company, reservedFor: null } : r)));
        if (failure) toast.error(failure);
        const bad = all.length - ok.size;
        if (bad) toast.error(`${bad} أوردر ماتبعتش، السبب مكتوب جنب كل واحد`);
        if (ok.size) { toast.success(`اتبعت ${ok.size} أوردر ل${cfg.name}`); onSent?.(); }
    };

    const cancelOne = async (r: Row) => {
        if (!window.confirm(`نلغي بوليصة ${r.sent} عند ${cfg.name}؟ الأوردر ${r.ref} هيرجع ينفع يتبعت تاني.`)) return;
        setCancelling(r.id);
        const res = await courierCancelAction(businessId, courier, r.id).catch(() => ({ ok: false, error: "الموقع ماردش، جرّب تاني." }));
        setCancelling(null);
        if (!res.ok) { toast.error(res.error || "البوليصة ماتلغتش."); return; }
        toast.success(`بوليصة ${r.sent} اتلغت`);
        setResults(prev => prev.filter(p => p.orderId !== r.id));
        patch(r.id, { sent: null, include: false });
        onSent?.();
    };

    const sentNow = results.filter(x => x.ok);
    const toShip = sentNow.map(x => x.orderId).filter(id => rows.find(r => r.id === id)?.status.toLowerCase() !== "shipped");
    const ship = async () => {
        setShipped("moving");
        const moving = toShip;
        try {
            await onShip?.(moving);
            setRows(prev => prev.map(r => (moving.includes(r.id) ? { ...r, status: "Shipped" } : r)));
            setShipped("done");
        }
        catch { setShipped("ask"); toast.error("الأوردرات ماتنقلتش لـ Shipped. جرّب تاني."); }
    };

    const build = async () => {
        if (!template || blocked.length || !included.length) return;
        const who = cellText(sender);
        if (!who) { toast.error(`اكتب ${cfg.senderLabel}.`); return; }
        setBuilding(true);
        try {
            safeLocal.set(senderKey, who);
            const sheetRows: SheetRow[] = included.map(({ r }) => ({
                ref: r.ref, kind: r.kind, name: r.name, gov: r.gov!, area: r.area!, phone: egyptMobile(r.phone)!, phone2: r.phone2,
                address: r.address, contents: r.contents, amount: Number(r.amount),
                notes: cellText(r.notes), sender: who, items: r.itemsText, pieces: r.pieces,
                ...(courier !== "telegraph" ? { contents: r.kind === "normal" ? r.arLabels || r.contents : r.contents } : {}),
            }));
            const out = await cfg.build(template, sheetRows, cfg.max);
            const day = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
            const base = `${cfg.file}-${(businessName || "orders").replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, "-")}-${day}`;
            const named = out.map((bytes, i) => ({ name: out.length > 1 ? `${base}-part${i + 1}.xlsx` : `${base}.xlsx`, bytes, count: sizes[i] }));
            setFiles(named);
            for (const [i, f] of named.entries()) {
                if (i) await new Promise(res => setTimeout(res, 700));
                download(f.name, f.bytes);
            }
            toast.success(named.length > 1 ? `اتحمّل ${included.length} أوردر على ${named.length} ملفات` : `اتحمّل شيت فيه ${included.length} أوردر`);
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "الشيت ماتعملش، جرّب تاني.");
        } finally {
            setBuilding(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={o => { if (!building) onOpenChange(o); }}>
            {/* sm:max-w-* and not max-w-*: the dialog's own sm:max-w-lg would win over it. */}
            <DialogContent dir="rtl" showCloseButton={false}
                className="flex h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:max-w-[100rem]">
                <DialogHeader className={cn("shrink-0 flex-row items-center gap-3 px-4 py-3 text-start text-white sm:px-6 sm:text-start", cfg.banner)}>
                    {send ? <Send className="h-6 w-6 shrink-0" /> : <FileSpreadsheet className="h-6 w-6 shrink-0" />}
                    <div className="min-w-0 flex-1">
                        <DialogTitle className="text-xl font-bold leading-tight sm:text-2xl">{send ? `إرسال لـ ${cfg.name}` : `شيت ${cfg.name}`}</DialogTitle>
                        <DialogDescription className="mt-1 text-sm text-white/90">
                            {send ? `راجع المحافظة والمنطقة، وبعدها ابعتهم مرة واحدة. ${courier !== "engez" ? "رقم البوليصة هو رقم الأوردر." : `كل أوردر بياخد رقم بوليصته من ${cfg.name} على طول.`}`
                                : "راجع المحافظة والمنطقة. الشيت مش هيتحمّل وفيه أوردر ناقصه حاجة."}
                        </DialogDescription>
                    </div>
                    <DialogClose disabled={building} className="shrink-0 rounded-md p-2 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40">
                        <X className="h-5 w-5" /><span className="sr-only">قفل</span>
                    </DialogClose>
                </DialogHeader>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
                {loading ? (
                    <div className="flex h-40 items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />بيجهّز الأوردرات…</div>
                ) : error ? (
                    <p className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>
                ) : (
                    <div className="space-y-3">
                        {send && sentNow.length > 0 && (
                            <div className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4 dark:bg-emerald-950/30">
                                <p className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300"><CheckCircle2 className="h-5 w-5" />اتبعت {sentNow.length} أوردر ل{cfg.name}</p>
                                <ul className="flex max-h-32 flex-wrap gap-2 overflow-y-auto text-xs">
                                    {sentNow.map(x => <li key={x.orderId} dir="ltr" className="rounded border bg-background px-2 py-1 font-mono">{x.ref} → <b>{x.waybill}</b></li>)}
                                </ul>
                                {sentNow.filter(x => x.message).map(x => <p key={x.orderId} className="text-sm text-amber-800 dark:text-amber-300">{x.ref}: {x.message}</p>)}
                                <div className="flex flex-wrap items-center gap-2 border-t border-emerald-200 pt-3">
                                    {onShip && shipped !== "no" && (toShip.length > 0 || shipped === "done") && (toShip.length === 0
                                        ? <span className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800 dark:text-emerald-300"><Truck className="h-4 w-4" />الأوردرات بقت Shipped</span>
                                        : <>
                                            <span className="text-sm font-semibold">ننقل {toShip.length} أوردر لـ Shipped؟</span>
                                            <Button size="sm" className="gap-1.5 bg-emerald-600 hover:bg-emerald-700" disabled={shipped === "moving"} onClick={ship}>
                                                {shipped === "moving" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Truck className="h-4 w-4" />}أيوه، انقلهم
                                            </Button>
                                            <Button size="sm" variant="outline" disabled={shipped === "moving"} onClick={() => setShipped("no")}>لأ، سيبهم زي ما هم</Button>
                                        </>)}
                                </div>
                            </div>
                        )}
                        <div className="flex flex-wrap items-end gap-3">
                            <label className="space-y-1">
                                <span className="block text-sm font-medium text-muted-foreground">{cfg.senderLabel}</span>
                                <Input value={sender} onChange={e => setSender(e.target.value)} className="h-10 w-56" dir="ltr" />
                            </label>
                            <div className="flex flex-wrap gap-2 text-sm">
                                <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700">{included.length - blocked.length - toCheck.length} تمام</span>
                                {toCheck.length > 0 && <span className="rounded-full bg-amber-50 px-3 py-1 font-semibold text-amber-800">{toCheck.length} راجعهم</span>}
                                {blocked.length > 0 && <span className="rounded-full bg-red-50 px-3 py-1 font-semibold text-red-700">{blocked.length} ناقصهم حاجة</span>}
                                {rows.length - included.length > 0 && <span className="rounded-full bg-muted px-3 py-1 font-semibold text-muted-foreground">{rows.length - included.length} {send ? "مش هيتبعتوا" : "مش في الشيت"}</span>}
                            </div>
                            <Button variant="ghost" size="sm" className="ms-auto" onClick={() => setShowAll(v => !v)}>
                                {showAll ? "اعرض اللي محتاج مراجعة بس" : `اعرض كل الأوردرات (${rows.length})`}
                            </Button>
                        </div>
                        {rows.length < orderIds.length && (
                            <p className="text-sm text-amber-700">{orderIds.length - rows.length} من الأوردرات المختارة مالقيتهاش.</p>
                        )}

                        {visible.length === 0 ? (
                            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
                                <CheckCircle2 className="h-5 w-5" />كل الأوردرات اتحددت محافظتها ومنطقتها ورقمها ومبلغها من غير ما تحتاج مراجعة.
                            </div>
                        ) : (
                            <div className="rounded-lg border">
                                <div className={cn(ROW_GRID, "sticky -top-4 z-10 hidden rounded-t-lg border-b bg-muted px-4 py-2 text-sm font-semibold text-muted-foreground xl:grid")}>
                                    <span /><span>الأوردر</span><span>العنوان</span><span>المحافظة</span><span>المنطقة</span><span>الموبايل</span><span>النوع</span><span>التحصيل</span>
                                </div>
                                <div className="divide-y">
                                {visible.slice(0, limit).map(({ r, problems }) => {
                                    const block = problems.some(p => p.level === "block");
                                    if (r.sent) return (
                                        <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-emerald-50/60 p-3 dark:bg-emerald-950/20">
                                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                            <span className="font-mono text-sm font-bold" dir="ltr">{r.ref}</span>
                                            <span className="font-semibold">{r.name || "—"}</span>
                                            <span className="text-sm text-emerald-800 dark:text-emerald-300">متبعت برقم <bdi className="font-mono font-bold">{r.sent}</bdi></span>
                                            {cfg.isIts?.(r.sent, r.ref) && (!companyId || r.company === companyId) && (
                                                <Button size="sm" variant="ghost" className="ms-auto h-8 gap-1.5 text-red-700 hover:text-red-800" disabled={!!cancelling || building} onClick={() => cancelOne(r)}>
                                                    {cancelling === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}الغي البوليصة
                                                </Button>
                                            )}
                                        </div>
                                    );
                                    return (
                                        <div key={r.id} className={cn("space-y-2 px-4 py-3", !r.include ? "opacity-50" : block ? "bg-red-50/60 dark:bg-red-950/20" : problems.length ? "bg-amber-50/50 dark:bg-amber-950/20" : "")}>
                                            <div className={cn(ROW_GRID, "grid grid-cols-2 items-start md:grid-cols-6")}>
                                                <label className="col-span-2 flex cursor-pointer items-start gap-3 md:col-span-2 xl:contents">
                                                    <Checkbox checked={r.include} onCheckedChange={v => patch(r.id, { include: !!v })} aria-label={send ? "يتبعت" : "في الشيت"} className="mt-1 size-5 xl:mt-2.5" />
                                                    <span className="min-w-0">
                                                        <span className="block truncate font-semibold" title={r.name}>{r.name || "—"}</span>
                                                        <span className="block text-end font-mono text-sm text-muted-foreground" dir="ltr">{r.ref}</span>
                                                    </span>
                                                </label>
                                                <p className="col-span-2 break-words text-sm leading-relaxed md:col-span-4 xl:col-span-1">{r.address || "مفيش عنوان"}</p>
                                                <Field label="المحافظة" className="md:col-span-3">
                                                    <Select value={r.gov ?? undefined} onValueChange={g => patch(r.id, { gov: g, area: book[g]?.length === 1 ? book[g][0] : null, placeCertainty: "sure", placeWhy: undefined })} dir="rtl">
                                                        <SelectTrigger className={cn("h-10 w-full bg-background data-[size=default]:h-10", !r.gov && "border-red-400")}><SelectValue placeholder="المحافظة" /></SelectTrigger>
                                                        <SelectContent>{govs.map(g => <SelectItem key={g} value={g} className="py-2">{g}</SelectItem>)}</SelectContent>
                                                    </Select>
                                                </Field>
                                                <Field label="المنطقة" className="md:col-span-3">
                                                    <AreaPicker areas={r.gov ? book[r.gov] || [] : []} value={r.area} disabled={!r.gov} address={r.address}
                                                        invalid={!r.area} onChange={a => patch(r.id, { area: a, placeCertainty: "sure", placeWhy: undefined })} />
                                                </Field>
                                                <Field label="الموبايل" className="md:col-span-2">
                                                    <Input value={r.phone} onChange={e => patch(r.id, { phone: e.target.value, phoneRaw: e.target.value })} dir="ltr"
                                                        className={cn("h-10 w-full bg-background px-2 font-mono", !egyptMobile(r.phone) && "border-red-400 text-red-700")} aria-label="الموبايل" />
                                                </Field>
                                                <Field label="النوع" className="md:col-span-2">
                                                    <Select value={r.kind} onValueChange={k => setKind(r, k as ShipmentKind)} dir="rtl">
                                                        <SelectTrigger className="h-10 w-full bg-background data-[size=default]:h-10"><SelectValue /></SelectTrigger>
                                                        <SelectContent>{(["normal", "exchange", "return"] as ShipmentKind[]).map(k => <SelectItem key={k} value={k}>{KIND_LABEL[k]}</SelectItem>)}</SelectContent>
                                                    </Select>
                                                </Field>
                                                <Field label="التحصيل" className="col-span-2 md:col-span-2">
                                                    <Input value={r.amount} onChange={e => patch(r.id, { amount: e.target.value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)) })} inputMode="decimal" dir="ltr"
                                                        className={cn("h-10 w-full bg-background font-mono", !Number.isFinite(r.amount.trim() === "" ? NaN : Number(r.amount)) && "border-red-400")} aria-label="التحصيل" />
                                                </Field>
                                            </div>
                                            {r.kind === "return" && r.notes.trim() && (
                                                <p className="rounded bg-background/80 px-2 py-1 text-sm text-muted-foreground">الملاحظة: {cellText(r.notes)}</p>
                                            )}
                                            {failedNow.has(r.id) && (
                                                <p className="flex items-center gap-1 text-sm font-semibold text-red-700"><XCircle className="h-4 w-4 shrink-0" />ماتبعتش: {failedNow.get(r.id)}</p>
                                            )}
                                            {problems.length > 0 && (
                                                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                                                    {problems.map((p, i) => (
                                                        <li key={i} className={cn("flex items-center gap-1", p.level === "block" ? "font-semibold text-red-700" : "text-amber-800 dark:text-amber-300")}>
                                                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />{p.text}
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                    );
                                })}
                                </div>
                            </div>
                        )}

                        {visible.length > limit && (
                            <Button variant="outline" className="w-full" onClick={() => setLimit(l => l + 100)}>
                                اعرض {Math.min(100, visible.length - limit)} كمان (فاضل {visible.length - limit})
                            </Button>
                        )}

                        {files.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm dark:bg-sky-950/30">
                                <span className="font-semibold">لو ملف ماتحمّلش:</span>
                                {files.map(f => (
                                    <Button key={f.name} size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => download(f.name, f.bytes)}>
                                        <Download className="h-3.5 w-3.5" />{f.name.endsWith(".xlsx") && files.length > 1 ? `الملف ${files.indexOf(f) + 1} (${f.count})` : `الشيت (${f.count})`}
                                    </Button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                </div>

                <DialogFooter className="shrink-0 flex-col items-stretch gap-2 border-t bg-background px-4 py-3 sm:px-6 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm text-muted-foreground">
                        {included.length} أوردر، التحصيل {fmt(Math.round(total * 100) / 100)} جنيه
                        {!send && sizes.length > 1 && <> · هيتقسم على {sizes.length} ملفات ({sizes.join(" + ")})</>}
                    </p>
                    {send ? (
                        <Button onClick={sendAll} disabled={loading || !!error || building || blocked.length > 0 || included.length === 0} className={cn("min-w-40 gap-2 text-white", cfg.button)}>
                            {building ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                            {building ? `بيتبعت… ${progress} من ${included.length}` : blocked.length > 0 ? `كمّل ${blocked.length} أوردر الأول` : `ابعت ${included.length} ل${cfg.name}`}
                        </Button>
                    ) : <Button onClick={build} disabled={loading || !!error || building || blocked.length > 0 || included.length === 0} className={cn("min-w-40 gap-2 text-white", cfg.button)}>
                        {building ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                        {blocked.length > 0 ? `كمّل ${blocked.length} أوردر الأول` : `حمّل شيت ${cfg.name}`}
                    </Button>}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

/** One order's columns on a wide screen; below that its fields wrap under each other. */
const ROW_GRID = "gap-x-3 gap-y-2 xl:grid-cols-[1.25rem_minmax(8rem,1fr)_minmax(13rem,2.2fr)_9rem_minmax(12rem,1.4fr)_8.5rem_6.5rem_5.5rem]";

/** A field with its name above it, which on a wide screen is the column's heading instead. */
function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
    return (
        <div className={cn("min-w-0 space-y-1 xl:col-span-1", className)}>
            <span className="block text-sm text-muted-foreground xl:hidden">{label}</span>
            {children}
        </div>
    );
}

function AreaPicker({ areas, value, onChange, disabled, invalid, address }: {
    areas: string[]; value: string | null; onChange: (a: string) => void; disabled?: boolean; invalid?: boolean;
    /** Shown over the list, so the area can be read off it while choosing. */
    address?: string;
}) {
    const [open, setOpen] = useState(false);
    return (
        // modal: inside a dialog the list does not scroll with the mouse wheel otherwise.
        <Popover open={open} onOpenChange={setOpen} modal>
            <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" aria-expanded={open} aria-label="المنطقة" disabled={disabled}
                    className={cn("h-10 w-full justify-between gap-2 bg-background px-3 text-sm font-normal", invalid && "border-red-400 text-red-700")}>
                    <span className="truncate" title={value ?? undefined}>{value ?? "اختار المنطقة"}</span>
                    <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="flex max-h-[min(30rem,var(--radix-popover-content-available-height))] w-[min(28rem,calc(100vw-2rem))] flex-col p-0" align="start" dir="rtl" collisionPadding={16}>
                <Command className="h-auto min-h-0 flex-1" filter={(itemValue, search) => (itemValue.includes(norm(search)) ? 1 : 0)}>
                    {address && <p className="max-h-24 shrink-0 overflow-y-auto border-b bg-muted/60 px-3 py-2 text-sm leading-relaxed">{address}</p>}
                    <CommandInput placeholder={`دوّر في ${areas.length} منطقة…`} className="h-11 shrink-0 text-base" />
                    <CommandList className="max-h-none min-h-0 flex-1">
                        <CommandEmpty>مفيش منطقة بالاسم ده</CommandEmpty>
                        <CommandGroup>
                            {areas.map(a => (
                                <CommandItem key={a} value={`${norm(a)} #${a}`} onSelect={() => { onChange(a); setOpen(false); }} className="py-2.5 text-base">
                                    <span>{a}</span>
                                    {value === a && <Check className="ms-auto h-4 w-4" />}
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
