"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useResync } from "@/hooks/use-resync";
import { followMessages, liveFeedPaused } from "@/lib/whatsapp/live";
import { depositNeeds, type OrderDeposit } from "@/lib/orders/deposit-gate";

/** Where a customer stopped in the confirmation steps on WhatsApp (whatsapp_confirm_flow, lib/whatsapp/confirm-flow.ts). */
export interface ConfirmStep {
    order_id: string; customer_phone: string; step: string; asked_at: string; asks: number; order_ok_at: string | null; contact_ok_at: string | null;
    address_at: string | null; delivery_time: string | null; twin_of: string | null; twin_answer: string | null; deposit_state: string | null; result: string | null;
}
const COLUMNS = "order_id, customer_phone, step, asked_at, asks, order_ok_at, contact_ok_at, address_at, delivery_time, twin_of, twin_answer, deposit_state, result";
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
        if (!rows.error) setSteps(prev => put(prev, new Map(((rows.data || []) as ConfirmStep[]).map(r => [r.order_id, r]))));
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
    if (min < 60) return min < 2 ? "دلوقتي" : `من ${min} دقيقة`;
    const h = Math.floor(min / 60);
    if (h < 24) return h === 1 ? "من ساعة" : h === 2 ? "من ساعتين" : `من ${h} ساعات`;
    const d = Math.floor(h / 24);
    return d === 1 ? "من يوم" : d === 2 ? "من يومين" : `من ${d} أيام`;
};

/** Where the customer stopped, in one line for the card; null when there is nothing to say beyond «اتبعتله التأكيد». */
export function stepLine(s: ConfirmStep | null | undefined, now: number): { tone: "danger" | "warning" | "info"; text: string } | null {
    if (!s) return null;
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
        case "review": return { tone: "warning", text: `خلّص خطوات التأكيد كلها${s.delivery_time ? ` والميعاد المناسب له ${s.delivery_time}` : ""}: راجع الأوردر وأكّده.` };
        case "person": return { tone: "danger", text: "محتاج حد يكلمه: السبب مكتوب في آخر محاولة، وكلامه في الشات." };
        default: return s.deposit_state === "proof" ? { tone: "warning", text: "بعت صورة الديبوزت: راجعها وسجّلها." } : null;
    }
}
