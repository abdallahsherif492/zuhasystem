"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import type { Step } from "@/lib/whatsapp/confirm-map";
import { settingsMoved } from "@/lib/whatsapp/save-settings";
import { stepsOn, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import { NodeControls } from "./controls";
import { FlowMap, nodeOf } from "./flow-map";
import { NodePanel } from "./node-panel";
import { TryBox } from "./try-box";
import css from "./map.module.css";

/** An order standing at a step (whatsapp_confirm_map, 20270102). */
interface Standing { id: string; ref: string; name: string | null; phone: string; waiting: boolean; since: string }
export interface MapNumbers {
    /** The store's own number, as written in the messages. */
    phone: string | null;
    now: Partial<Record<Step, { n: number; oldest: string | null; orders: Standing[] | null }>>;
    /** What became of the orders whose confirmation started in the last 7 days. */
    days: Record<"sent" | "answered" | "order_ok" | "contact_ok" | "timed" | "confirmed" | "confirmed_alone" | "cancelled_by_them" | "cancelled_silent" | "address_asked" | "address_given" | "twins" | "merged" | "twin_cancelled" | "deposit_asked" | "deposit_paid", number>;
    offers: number;
}

const counted = (n: number, [one, two, few, many]: [string, string, string, string]) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
/** «من 3 ساعات». */
function since(iso: string, now: number): string {
    const m = Math.max(1, Math.round((now - Date.parse(iso)) / 60_000));
    if (m < 60) return `من ${counted(m, ["دقيقة", "دقيقتين", "دقايق", "دقيقة"])}`;
    const h = Math.round(m / 60);
    return `من ${h < 48 ? counted(h, ["ساعة", "ساعتين", "ساعات", "ساعة"]) : counted(Math.round(h / 24), ["يوم", "يومين", "أيام", "يوم"])}`;
}
const local = (phone: string | null) => (phone || "").replace(/\D/g, "").replace(/^20(?=1\d{9}$)/, "0") || null;

/** What the last 7 days did at one box. */
function lately(id: string, n: MapNumbers): React.ReactNode {
    const d = n.days, of = (a: number, b: number) => (b ? ` (${Math.round((a / b) * 100)}%)` : "");
    switch (id) {
        case "new": return d.sent ? <><b>{d.sent}</b> وصلتهم أول رسالة، و<b>{d.answered}</b> ردوا{of(d.answered, d.sent)}.</> : null;
        case "twin": return d.twins ? <><b>{d.twins}</b> كان عندهم أوردرين: <b>{d.merged}</b> اتدمجوا، و<b>{d.twin_cancelled}</b> لغوا.</> : null;
        case "order": return d.sent ? <><b>{d.order_ok}</b> من {d.sent} وافقوا على الأوردر{of(d.order_ok, d.sent)}.</> : null;
        case "deposit": return d.deposit_asked ? <><b>{d.deposit_paid}</b> من {d.deposit_asked} اتطلب منهم ديبوزت وبعتوه.</> : null;
        case "address": return d.address_asked ? <><b>{d.address_given}</b> من {d.address_asked} كمّلوا عنوانهم بنفسهم{of(d.address_given, d.address_asked)}.</> : null;
        case "contact": return d.contact_ok ? <><b>{d.contact_ok}</b> أكدوا العنوان والموبايل.</> : null;
        case "time": return d.timed ? <><b>{d.timed}</b> اختاروا ميعاد.</> : null;
        case "confirmed": return d.confirmed ? <><b>{d.confirmed}</b> اتأكدوا، منهم <b>{d.confirmed_alone}</b> لوحدهم من غير مودريتور.</> : null;
        case "offer": return n.offers ? <><b>{n.offers}</b> وصلهم العرض.</> : null;
        case "cancel": case "cancel_now": return d.cancelled_by_them ? <><b>{d.cancelled_by_them}</b> لغوا بنفسهم.</> : null;
        case "silent": return d.cancelled_silent ? <><b>{d.cancelled_silent}</b> اتلغوا عشان ماردوش.</> : null;
        default: return null;
    }
}

/** The drawing with its panel, its numbers and its switches: what is changed shows at once in the messages, and is kept only when saved. */
export function ConfirmMap({ saved, manager, statusOf, numbers, onSave }: {
    saved: WhatsAppSettings; manager: boolean; statusOf: (name: string) => string | undefined | null; numbers: MapNumbers | null;
    onSave: (next: WhatsAppSettings) => Promise<boolean>;
}) {
    const [draft, setDraft] = useState(saved), [base, setBase] = useState(saved);
    const [picked, setPicked] = useState("order"), [open, setOpen] = useState(false), [saving, setSaving] = useState(false);
    const [now] = useState(() => Date.now());
    if (base !== saved) { setBase(saved); setDraft(saved); }
    const moved = useMemo(() => settingsMoved(saved, draft), [saved, draft]), on = stepsOn(draft);
    const titles = useMemo(() => (draft.cancel_flow.warehouse.name ? { cancel_pull: `رسالة لـ${draft.cancel_flow.warehouse.name} في المخزن` } : undefined), [draft.cancel_flow.warehouse.name]);

    const here = (nodeOf(picked).steps || []).flatMap(s => numbers?.now[s]?.orders || []).sort((a, b) => Date.parse(a.since) - Date.parse(b.since)).slice(0, 6);
    const total = (nodeOf(picked).steps || []).reduce((sum, s) => sum + (numbers?.now[s]?.n || 0), 0), week = numbers && lately(picked, numbers);

    return (
        <FlowMap selected={picked} onSelect={id => { setPicked(id); setOpen(true); }} counts={numbers?.now} titles={titles}
            head={!on && <p className={css.off}>الخريطة مقفولة: «تأكيد» من العميل بتأكد الأوردر بضغطة واحدة، من غير الخطوات دي.{manager && <> تتفتح من مربع <button type="button" onClick={() => { setPicked("new"); setOpen(true); }}>أوردر جديد نزل</button>.</>}</p>}
            panel={
                <NodePanel id={picked} settings={draft} storePhone={local(numbers?.phone ?? null)} title={titles?.[picked as keyof typeof titles]} open={open} onClose={() => setOpen(false)}>
                    {week && <p className={css.facts}>آخر 7 أيام: {week}</p>}
                    {here.length > 0 && (
                        <div className={css.standing}>
                            <h4>{total > here.length ? `أقدم ${here.length} من ${total} واقفين هنا` : "الواقفين هنا دلوقتي"}</h4>
                            <ul>{here.map(o => <li key={o.id}><Link href={`/whatsapp?phone=${o.phone}`}><span>{o.name?.trim() || `#${o.ref.toUpperCase()}`}</span><span>{since(o.since, now)}</span></Link></li>)}</ul>
                            {picked === "person" && <Link className={css.more} href="/platform-orders">افتح «مستنيينك» في صفحة التأكيدات</Link>}
                        </div>
                    )}
                    <NodeControls id={picked} s={draft} set={p => setDraft(d => ({ ...d, ...p }))} can={manager} statusOf={statusOf} />
                </NodePanel>
            }
            foot={moved && (
                <div className={css.save} role="status">
                    <span>فيه تعديلات لسه ما اتحفظتش</span>
                    <div>
                        <button type="button" onClick={() => setDraft(saved)} disabled={saving}>رجّعها</button>
                        <button type="button" data-main disabled={saving} onClick={async () => { setSaving(true); await onSave(draft); setSaving(false); }}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}احفظ</button>
                    </div>
                </div>
            )}>
            <TryBox />
        </FlowMap>
    );
}
