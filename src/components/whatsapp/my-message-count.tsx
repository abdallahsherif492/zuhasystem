"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useResync } from "@/hooks/use-resync";
import { EGP_PER_USD, PRICE_USD } from "@/lib/whatsapp/cost";

/**
 * How many messages I wrote to customers today, and about what they cost:
 * since October 2026 Meta charges every reply in a chat (~0.19 EGP), so one
 * complete message is cheaper than three short ones. Read once and when the
 * page comes back to the front; each message sent here adds one (`sent`).
 */
const EGP_A_MESSAGE = PRICE_USD.service * EGP_PER_USD;

export function MyMessageCount({ businessId, email, sent }: { businessId: string; email: string | null; sent: number }) {
    const [base, setBase] = useState<{ count: number; atSent: number } | null>(null);
    const [tick, setTick] = useState(0);
    const resync = useCallback(() => setTick(t => t + 1), []);
    useResync(resync, !!email);
    useEffect(() => {
        if (!email) return;
        let gone = false;
        const startOfDay = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) + "T00:00:00+02:00").toISOString();
        const atSent = sent;
        (async () => {
            const { count } = await supabase.from("whatsapp_messages").select("id", { count: "exact", head: true })
                .eq("business_id", businessId).eq("direction", "out").ilike("sent_by", email).is("template_name", null)
                .neq("status", "failed").neq("type", "note").gte("sent_at", startOfDay);
            if (!gone && count !== null) setBase({ count, atSent });
        })();
        return () => { gone = true; };
        // `sent` is read once per load on purpose: the messages after it are added below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [businessId, email, tick]);
    if (!base) return null;
    const count = base.count + Math.max(0, sent - base.atSent);
    return (
        <div className="flex items-center justify-between rounded-lg bg-background px-3 py-1.5 text-xs ring-1 ring-border"
            title="كل رسالة للعميل بتتحاسب من واتساب: اكتب رسالة واحدة كاملة بدل كذا رسالة قصيرة.">
            <span className="text-muted-foreground">رسايلك النهارده</span>
            <span className="font-semibold">{count.toLocaleString("en-US")} · ≈ {Math.round(count * EGP_A_MESSAGE).toLocaleString("en-US")} جنيه</span>
        </div>
    );
}
