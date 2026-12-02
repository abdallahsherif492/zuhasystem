"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { onRejoin, useResync } from "@/hooks/use-resync";

/**
 * How many WhatsApp chats are waiting for a reply (the customer wrote last),
 * for the menu badge. Live: a message in or out updates it within seconds,
 * and the tab's title shows it too, so it is seen from another tab. Read
 * once, then kept current from the live feed. Nothing before 20261124 is
 * run, or for a business with no number.
 *
 * Every read is a request Supabase logs (its free plan counts the log
 * volume), and every open tab used to read it on every message the business
 * sent or received and to rejoin the live feed every minute. Now: at most one
 * read every 20 seconds per tab (the first within 2), none while the tab is
 * in the background (it reads again when it comes back), and the live feed
 * stays joined.
 */
const MIN_GAP_MS = 20_000;

export function useWhatsAppWaiting(businessId: string | undefined) {
    const [count, setCount] = useState(0);
    // Read again when the live feed may have missed messages (see useResync): the tab
    // comes back, the window gets focus, the internet returns, every 5 minutes in front.
    const loadRef = useRef<() => void>(() => {});
    const resync = useCallback(() => loadRef.current(), []);
    useResync(resync, !!businessId, 5 * 60_000);
    useEffect(() => {
        if (!businessId) return;
        let gone = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let lastLoad = 0;
        // One number from the database (whatsapp_waiting_count, 20261129); before
        // that migration, worked out here from the latest messages.
        const last = new Map<string, { direction: string; at: string }>();
        let fromDb = true;
        const recount = () => { if (!gone) setCount([...last.values()].filter(v => v.direction === "in").length); };
        const load = async () => {
            lastLoad = Date.now();
            if (fromDb) {
                const { data, error } = await supabase.rpc("whatsapp_waiting_count", { p_business: businessId });
                if (gone) return;
                if (!error) { setCount(Number(data) || 0); return; }
                fromDb = false;
            }
            const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
            const { data, error } = await supabase.from("whatsapp_messages").select("customer_phone, direction, type, sent_at")
                .eq("business_id", businessId).gte("sent_at", since).order("sent_at", { ascending: false }).limit(1000);
            if (gone || error) return;
            last.clear();
            for (const m of data || []) if (m.type !== "reaction" && !last.has(m.customer_phone)) last.set(m.customer_phone, { direction: m.direction, at: m.sent_at });
            recount();
        };
        loadRef.current = () => { if (document.visibilityState === "visible") void load(); };
        load();
        const channel = supabase.channel(`wa-waiting-${businessId}`)
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "whatsapp_messages", filter: `business_id=eq.${businessId}` }, payload => {
                const m = payload.new as { customer_phone: string; direction: string; type: string; sent_at: string };
                if (!m?.customer_phone || m.type === "reaction") return;
                if (fromDb) {
                    // In the background: read when the tab comes back (useResync). In front: one read, soon.
                    if (document.visibilityState !== "visible" || timer) return;
                    timer = setTimeout(() => { timer = null; loadRef.current(); }, Math.max(2_000, MIN_GAP_MS - (Date.now() - lastLoad)));
                    return;
                }
                const prev = last.get(m.customer_phone);
                if (!prev || prev.at <= m.sent_at) last.set(m.customer_phone, { direction: m.direction, at: m.sent_at });
                recount();
            })
            .subscribe(onRejoin(resync));
        return () => { gone = true; if (timer) clearTimeout(timer); loadRef.current = () => {}; supabase.removeChannel(channel); };
    }, [businessId, resync]);

    // The count in the tab's title, so it shows from any other tab.
    useEffect(() => {
        const base = document.title.replace(/^\(\d+\)\s*/, "");
        document.title = count > 0 ? `(${count}) ${base}` : base;
    }, [count]);
    return count;
}
