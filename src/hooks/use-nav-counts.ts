"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useResync } from "@/hooks/use-resync";
import { followMessages, liveFeedPaused } from "@/lib/whatsapp/live";
import { WAITING_STATUSES } from "@/lib/orders/confirm-queue";
import { MISSED_ORDERS_IN_QUEUE } from "@/components/orders/missed-order";

/**
 * The menu's counters: store orders waiting to be confirmed, requests with
 * something this person has not read, WhatsApp chats waiting for a reply
 * (the customer wrote last), which the tab's title shows too, so it is seen
 * from another tab, and for owners and admins the new products still to be
 * decided on today.
 *
 * One read for all of them (nav_counts, 20261226; before it, three): when the
 * page opens, when a WhatsApp message comes in or goes out (at most once a
 * minute: a store order sends one too), when the tab comes back to the front,
 * and every 5 minutes while it is in front. None in the background: every
 * read is data out of Supabase and a request it logs, and its free plan
 * counts both.
 */
const MIN_GAP_MS = 60_000;

export interface NavCounts { orders: number; requests: number; chats: number; products: number }

export function useNavCounts(businessId: string | undefined): NavCounts {
    const [counts, setCounts] = useState<NavCounts>({ orders: 0, requests: 0, chats: 0, products: 0 });
    const loadRef = useRef<() => void>(() => {});
    const resync = useCallback(() => loadRef.current(), []);
    useResync(resync, !!businessId, 300_000, () => liveFeedPaused(businessId));
    useEffect(() => {
        if (!businessId) return;
        let gone = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let lastLoad = 0;
        let together = !MISSED_ORDERS_IN_QUEUE;
        const load = async () => {
            if (document.visibilityState === "hidden") return;
            lastLoad = Date.now();
            if (together) {
                const { data, error } = await supabase.rpc("nav_counts", { p_business: businessId });
                if (gone) return;
                if (!error && data) { setCounts({ products: 0, ...(data as Omit<NavCounts, "products">) }); return; }
                if (error?.code !== "PGRST202") return; // could not be read now: the numbers shown stay
                together = false;
            }
            // Missed orders join the queue as Waiting orders; whoever has the
            // system open moves them in (20261101_missed_orders_in_queue.sql).
            // While they are switched off they are not counted either.
            if (MISSED_ORDERS_IN_QUEUE) await supabase.rpc("missed_leads_promote", { p_business_id: businessId });
            let waiting = supabase.from("orders").select("id", { count: "exact", head: true })
                .eq("business_id", businessId).in("status", WAITING_STATUSES);
            if (!MISSED_ORDERS_IN_QUEUE) waiting = waiting.or("order_type.is.null,order_type.neq.missed");
            const [orders, requests, chats] = await Promise.all([
                waiting,
                supabase.rpc("order_requests_unread", { p_business_id: businessId }),
                supabase.rpc("whatsapp_waiting_count", { p_business: businessId }),
            ]);
            if (!gone) setCounts({ orders: orders.count ?? 0, requests: Number(requests.data) || 0, chats: Number(chats.data) || 0, products: 0 });
        };
        loadRef.current = () => { void load(); };
        void load();
        const soon = () => {
            if (timer || document.visibilityState !== "visible") return;
            timer = setTimeout(() => { timer = null; void load(); }, Math.max(2_000, MIN_GAP_MS - (Date.now() - lastLoad)));
        };
        const stop = followMessages(businessId, (m: { type?: string }) => { if (m.type !== "reaction") soon(); }, resync);
        // Opened in the background: read as soon as it is looked at.
        const onVisible = () => { if (!lastLoad) void load(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => { gone = true; if (timer) clearTimeout(timer); loadRef.current = () => {}; document.removeEventListener("visibilitychange", onVisible); stop(); };
    }, [businessId, resync]);

    // The chats waiting in the tab's title, so they show from any other tab.
    const { chats } = counts;
    useEffect(() => {
        const base = document.title.replace(/^\(\d+\)\s*/, "");
        document.title = chats > 0 ? `(${chats}) ${base}` : base;
    }, [chats]);
    return counts;
}
