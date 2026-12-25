"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useResync } from "@/hooks/use-resync";
import { followMessages, liveFeedPaused } from "@/lib/whatsapp/live";
import { depositNeeds, type OrderDeposit } from "@/lib/orders/deposit-gate";
import type { WaitsFor } from "@/lib/orders/confirm-queue";

/** Where a customer stopped in the confirmation steps on WhatsApp (whatsapp_confirm_flow, lib/whatsapp/confirm-flow.ts). */
export interface ConfirmStep {
    order_id: string; customer_phone: string; step: string; first_message: string | null; asked_at: string; asks: number; order_ok_at: string | null; contact_ok_at: string | null;
    address_at: string | null; delivery_time: string | null; twin_of: string | null; twin_answer: string | null; deposit_state: string | null; result: string | null; updated_at: string;
    /** What they wrote that only a person can answer, and when. */
    said: string | null; said_at: string | null;
    /** Put off: the day we come back to them. */
    resume_at: string | null;
    deposit_reason: string | null; deposit_amount: number | null; fee_amount: number | null; fee_way: string | null;
}
const COLUMNS = "order_id, customer_phone, step, first_message, asked_at, asks, order_ok_at, contact_ok_at, address_at, delivery_time, twin_of, twin_answer, deposit_state, result, updated_at, said, said_at, resume_at, deposit_reason, deposit_amount, fee_amount, fee_way";
/** Not a row that only something they wrote had opened: they were never asked, so the note from before the steps still speaks. */
const wasAsked = (s: ConfirmStep) => s.step !== "order" || !!s.first_message || !!s.order_ok_at;
const last10 = (p: string | null | undefined) => (p || "").replace(/\D/g, "").slice(-10);

/**
 * The steps and the deposits of the orders on the page. Read once, then only the customer whose chat moved is read
 * again (a few seconds after the last message, once the system has answered).
 */
export function useConfirmSteps(businessId: string | undefined, orders: { id: string; customer_info?: { phone?: string } | null }[]) {
    const [steps, setSteps] = useState<Map<string, ConfirmStep>>(new Map());
    const [needs, setNeeds] = useState<Map<string, OrderDeposit>>(new Map());
    const [tick, setTick] = useState(0);
    const again = useCallback(() => setTick(t => t + 1), []);
    useResync(again, !!businessId, 300_000, () => liveFeedPaused(businessId));

    const byPhone = useMemo(() => {
        const m = new Map<string, string[]>();
        for (const o of orders) { const p = last10(o.customer_info?.phone); if (p.length === 10) m.set(p, [...(m.get(p) || []), o.id]); }
        return m;
    }, [orders]);
    const phones = useRef(byPhone);
    useEffect(() => { phones.current = byPhone; }, [byPhone]);

    const read = useCallback(async (ids: string[]) => {
        if (!businessId || !ids.length) return;
        const [rows, found] = await Promise.all([
            supabase.from("whatsapp_confirm_flow").select(COLUMNS).in("order_id", ids),
            depositNeeds(businessId, ids).catch(() => new Map<string, OrderDeposit>()),
        ]);
        const put = <T,>(prev: Map<string, T>, fresh: Map<string, T>) => {
            const next = new Map(prev);
            for (const id of ids) { const v = fresh.get(id); if (v) next.set(id, v); else next.delete(id); }
            return next;
        };
        if (!rows.error) setSteps(prev => put(prev, new Map(((rows.data || []) as ConfirmStep[]).filter(wasAsked).map(r => [r.order_id, r]))));
        setNeeds(prev => put(prev, found));
    }, [businessId]);

    // An order seen for the first time is read; all of them again when the live feed may have missed something.
    const known = useRef<{ tick: number; ids: Set<string> }>({ tick: -1, ids: new Set() });
    const key = orders.map(o => o.id).sort().join(",");
    useEffect(() => {
        if (!businessId) return;
        const ids = key ? key.split(",") : [];
        if (known.current.tick !== tick) known.current = { tick, ids: new Set() };
        const fresh = ids.filter(id => !known.current.ids.has(id));
        fresh.forEach(id => known.current.ids.add(id));
        for (let i = 0; i < fresh.length; i += 100) void read(fresh.slice(i, i + 100));
    }, [businessId, key, tick, read]);

    useEffect(() => {
        if (!businessId) return;
        const waits = new Map<string, ReturnType<typeof setTimeout>>();
        const stop = followMessages(businessId, (m: { customer_phone?: string }) => {
            const p = last10(m.customer_phone);
            if (!phones.current.has(p)) return;
            clearTimeout(waits.get(p));
            waits.set(p, setTimeout(() => { waits.delete(p); void read(phones.current.get(p) || []); }, 4_000));
        }, again);
        return () => { waits.forEach(clearTimeout); stop(); };
    }, [businessId, read, again]);

    /** Read one order again now (after a deposit was asked for, or written down). */
    const refresh = useCallback((orderId: string) => read([orderId]), [read]);
    return { steps, needs, refresh };
}

const ago = (iso: string, now: number) => {
    const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
    if (min < 60) return min < 2 ? "دلوقتي" : min === 2 ? "من دقيقتين" : `من ${min} ${min <= 10 ? "دقايق" : "دقيقة"}`;
    const h = Math.floor(min / 60);
    if (h < 24) return h === 1 ? "من ساعة" : h === 2 ? "من ساعتين" : `من ${h} ${h <= 10 ? "ساعات" : "ساعة"}`;
    const d = Math.floor(h / 24);
    return d === 1 ? "من يوم" : d === 2 ? "من يومين" : `من ${d} أيام`;
};

/** An order as this file reads it: whether anyone tried it yet, and the note the system left for whoever does. */
interface Tried { created_at?: string; confirm_attempts?: number | null; last_attempt_at?: string | null; last_attempt_note?: string | null }
/** Their chat, as the cards know it (order-chat-status.tsx): what came since our last message, and when the last one did. */
interface Chat { waiting: number; lastInAt: string | null }
/** The steps answer within seconds; words still without an answer after this are for a person. */
const ANSWERED_BY = 2 * 60_000;
/** The system's note, while no attempt of the team's own is shown with it («آخر محاولة»). */
export const systemNote = (o: Tried) => (!o.confirm_attempts && o.last_attempt_note) || null;

/**
 * The customer did their part on WhatsApp and waits for one of the team: what for, and since when. Null when nothing
 * is asked of us. An order with a note and no steps was answered before the steps existed (or with them off).
 * `wrote`: something the steps had no answer to («كام الشحن؟»), and nobody has answered or called since.
 */
export function waitsForUs(s: ConfirmStep | null | undefined, o: Tried, chat: Chat | null, now: number): { what: WaitsFor; at: number; fresh: boolean; wrote?: boolean } | null {
    const tried = Date.parse(o.last_attempt_at || "") || 0;
    const what = s ? (s.deposit_state === "proof" ? "proof" : s.step === "review" || s.step === "person" ? s.step : null) : systemNote(o) ? "person" : null;
    // `fresh`: after the team's last attempt, so an appointment made then does not hide it.
    if (what) { const at = s ? Date.parse(s.updated_at) || 0 : 0; return { what, at, fresh: !!s && at > tried }; }
    const at = chat?.waiting ? Date.parse(chat.lastInAt || "") || 0 : 0;
    return s?.step !== "done" && at > Math.max(tried, Date.parse(o.created_at || "") || 0) && now - at > ANSWERED_BY ? { what: "person", at, fresh: true, wrote: true } : null;
}

const STOPPED_AT: Record<string, string> = {
    twin: "سؤال الطلبين", twin_pick: "اختيار الطلب اللي يتلغي", order: "أول سؤال", deposit: "الديبوزت", address: "العنوان الكامل", contact: "تأكيد العنوان والموبايل", edit: "تعديل العنوان أو الموبايل", time: "ميعاد التوصيل",
    after: "ميعاد التوصيل", later: "اختيار يوم تاني", cancel: "سؤال «تحب نلغي الطلب؟»", fee: "مصاريف الشحن",
};
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Cairo" }).replace("،", "");
/** Their own words, while they still wait for an answer to them: written after the team's last attempt on the order. */
export const saidOf = (s: ConfirmStep | null | undefined, o?: Tried) => (s?.said && s.said_at && !(o?.last_attempt_at && o.last_attempt_at > s.said_at) ? s.said : null);
/** Where the customer stopped, in one line for the card; null when there is nothing to say beyond «اتبعتله التأكيد». */
export function stepLine(s: ConfirmStep | null | undefined, now: number, order: Tried, chat: Chat | null): { tone: "danger" | "warning" | "info"; text: string } | null {
    const why = systemNote(order), wait = waitsForUs(s, order, chat, now);
    const words = saidOf(s, order);
    if (wait?.wrote) return { tone: "danger", text: `كتبلنا ${ago(chat!.lastInAt!, now)} ومحدش رد عليه: ${words ? `«${words}»` : "كلامه في الشات"}.${s && STOPPED_AT[s.step] ? ` وهو واقف عند ${STOPPED_AT[s.step]}.` : ""}` };
    if (!s) return why ? { tone: "warning", text: why } : null;
    const at = ago(s.asked_at, now), done = [s.order_ok_at && "الأوردر", s.contact_ok_at && "العنوان والموبايل", s.delivery_time && `الميعاد (${s.delivery_time})`].filter(Boolean).join("، ");
    const said = done ? `وافق على ${done}، و` : "";
    switch (s.step) {
        case "twin": return { tone: "warning", text: `عنده طلبين: سألناه ${at} ندمجهم ولا نلغي واحد، ولسه ما ردش.` };
        case "twin_pick": return { tone: "warning", text: `عايز يلغي واحد من طلبيه، ومستنيين يختار أنهي واحد (سألناه ${at}).` };
        case "address": return { tone: "warning", text: `عنوانه ناقص: طلبناه منه على الواتساب ${at}${s.asks > 1 ? ` (${s.asks} مرات)` : ""}، ولسه ما كمّلهوش.` };
        case "contact": return { tone: "info", text: `${said}واقف عند تأكيد العنوان والموبايل (سألناه ${at}).` };
        case "edit": return { tone: "warning", text: `قال العنوان أو الموبايل محتاج تعديل ${at}، ومستنيين الصح منه.` };
        case "time": return { tone: "info", text: `${said}واقف عند ميعاد التوصيل (سألناه ${at}).` };
        case "deposit": return s.deposit_state === "proof" ? { tone: "warning", text: "بعت صورة الديبوزت: راجعها وسجّلها." } : { tone: "warning", text: `طلبنا منه الديبوزت على الواتساب ${at}، ولسه ما بعتش صورة التحويل.` };
        case "review": return { tone: "warning", text: why || `خلّص خطوات التأكيد كلها${s.delivery_time ? ` والميعاد المناسب له ${s.delivery_time}` : ""}: راجع الأوردر وأكّده.` };
        case "person": return { tone: "danger", text: [why || "محتاج حد يكلمه.", words && !why?.includes(words) ? `كتب: «${words}»` : why ? "" : "كلامه في الشات."].filter(Boolean).join(" ") };
        case "later": return s.resume_at ? { tone: "info", text: `أجّل الطلب${s.delivery_time ? ` لـ ${s.delivery_time}` : ""}: السيستم هيرجعله لوحده يوم ${dayOf(s.resume_at)}.` } : { tone: "warning", text: `عايز يأجّل: سألناه ${at} لإمتى، ولسه ما ردش.` };
        case "cancel": return { tone: "danger", text: `كلامه إنه عايز يلغي: سألناه ${at} «تحب نلغي الطلب؟» ولسه ما ردش.` };
        case "pull": return { tone: "danger", text: "العميل لغى، ومستنيين المخزن يطلّعه من الورق." };
        case "fee": return { tone: "danger", text: s.fee_way === "transfer" ? `مش عايز الشحنة: طلبنا منه ${at} يحوّل مصاريف الشحن${s.fee_amount ? ` (${s.fee_amount} جنيه)` : ""}، ومستنيين صورة التحويل.` : `مش عايز الشحنة: سألناه ${at} هيدفع مصاريف الشحن${s.fee_amount ? ` (${s.fee_amount} جنيه)` : ""} إزاي، ولسه ما ردش.` };
        default: return s.deposit_state === "proof" ? { tone: "warning", text: "بعت صورة الديبوزت: راجعها وسجّلها." } : null;
    }
}
