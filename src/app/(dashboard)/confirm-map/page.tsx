"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmMap, type MapNumbers } from "@/components/confirm-map/confirm-map";
import { useBusiness } from "@/contexts/BusinessContext";
import { useResync } from "@/hooks/use-resync";
import { supabase } from "@/lib/supabase";
import { NOT_SAVED, saveWhatsAppSettings } from "@/lib/whatsapp/save-settings";
import { whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";

/**
 * «خريطة التأكيد»: the whole confirmation as one drawing (lib/whatsapp/confirm-map.ts, the map the engine walks), with
 * how many orders stand at each box now, what became of the last 7 days', and the switches of each box in the box. The
 * team reads it; owners and admins change it.
 */
export default function ConfirmMapPage() {
    const { activeBusiness, userRole } = useBusiness();
    const businessId = activeBusiness?.id;
    const manager = ["owner", "admin", "super admin"].includes(String(userRole || "").toLowerCase().replace(/_/g, " "));
    const [saved, setSaved] = useState<WhatsAppSettings | null>(null), [failed, setFailed] = useState(false);
    const [numbers, setNumbers] = useState<MapNumbers | null>(null);
    const [meta, setMeta] = useState<Map<string, string> | null>(null);

    useEffect(() => {
        if (!businessId) return;
        let gone = false;
        supabase.from("businesses").select("whatsapp:theme_config->whatsapp").eq("id", businessId).single().then(({ data, error }) => {
            if (gone) return;
            if (error) { setFailed(true); return; }
            setSaved(whatsappSettingsOf({ whatsapp: (data as { whatsapp: Partial<WhatsAppSettings> | null }).whatsapp || {} }));
        });
        return () => { gone = true; };
    }, [businessId]);
    // What Meta has approved: only who can do something about it needs to know.
    useEffect(() => {
        if (!businessId || !manager) return;
        let gone = false;
        fetch(`/api/whatsapp/templates?business_id=${businessId}`).then(r => r.json()).then((b: { connected?: boolean; templates?: { name: string; status: string }[] }) => {
            if (!gone && b.connected) setMeta(new Map((b.templates || []).map(t => [t.name, t.status])));
        }).catch(() => undefined);
        return () => { gone = true; };
    }, [businessId, manager]);

    const read = useCallback(async () => {
        if (!businessId) return;
        const { data, error } = await supabase.rpc("whatsapp_confirm_map", { p_business: businessId, p_since: new Date(Date.now() - 7 * 86_400_000).toISOString() });
        if (!error && data) setNumbers(data as MapNumbers);
    }, [businessId]);
    useEffect(() => { (async () => { await read(); })(); }, [read]);
    useResync(read, !!businessId, 300_000);

    const statusOf = useMemo(() => (name: string) => (meta ? meta.get(name) : null), [meta]);
    const save = async (next: WhatsAppSettings) => {
        const done = saved && businessId ? await saveWhatsAppSettings(businessId, saved, next) : null;
        if (!done) { toast.error(NOT_SAVED); return false; }
        setSaved(done);
        toast.success("اتحفظ. بيشتغل على الرسايل الجاية خلال 3 دقايق.");
        return true;
    };

    if (failed) return <p dir="rtl" className="m-6 rounded-xl border p-5 text-center">مش قادر أقرا إعدادات الواتساب. حدّث الصفحة وجرّب تاني.</p>;
    if (!saved) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
    return (
        <div dir="rtl" className="mx-auto w-full min-w-0 max-w-[1400px] space-y-6 p-4 sm:p-6">
            <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
                <div className="max-w-2xl space-y-1">
                    <h1 className="text-3xl font-bold">خريطة التأكيد</h1>
                    <p className="text-base leading-relaxed text-muted-foreground">كل اللي بيتقال للعميل عن تأكيد أوردره بيطلع من هنا وبس. دوس على أي مربع تشوف رسايله بالنص، ومين واقف عنده دلوقتي، {manager ? "وتغيّر إعداداته." : "والعميل لو رد هيحصل إيه."}</p>
                </div>
                <Link href="/platform-orders" className="flex min-h-11 items-center text-base font-semibold underline underline-offset-4">صفحة التأكيدات</Link>
            </header>
            <ConfirmMap key={businessId} saved={saved} manager={manager} statusOf={statusOf} numbers={numbers} onSave={save} />
        </div>
    );
}
