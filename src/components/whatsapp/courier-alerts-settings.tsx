"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Loader2, Siren } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { LOSS_LABEL, type LossKind } from "@/lib/shipping/losses";
import { teamName } from "@/lib/team-names";
import type { WhatsAppSettings } from "@/lib/whatsapp/settings";

/**
 * Settings → WhatsApp → «فريق الشحن» → «مشاكل التوصيل» (lib/shipping/loss-alerts.ts): what is told to everyone, what goes
 * to the one on shift to call about, which cases, who has no number yet, and the last week's.
 */
const KINDS = Object.keys(LOSS_LABEL) as LossKind[];
interface Row { kind: LossKind; stage: string; status: string }

export function CourierAlertsSettings({ businessId, settings, set, manager, saving, onSave }: {
    businessId: string; settings: WhatsAppSettings; set: (p: Partial<WhatsAppSettings>) => void; manager: boolean; saving: boolean; onSave: () => void;
}) {
    const v = settings.courier_alerts, put = (p: Partial<typeof v>) => set({ courier_alerts: { ...v, ...p } });
    const [week, setWeek] = useState<Row[] | null>(null);
    useEffect(() => {
        let gone = false;
        supabase.from("courier_alerts").select("kind, stage, status").eq("business_id", businessId).gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString()).limit(1000)
            .then(({ data }) => { if (!gone) setWeek((data || []) as Row[]); });
        return () => { gone = true; };
    }, [businessId]);
    const has = (p: string) => p.replace(/\D/g, "").length >= 10;
    const mods = settings.team_alerts.members, owners = v.owners ? settings.supplier_feed.members.filter(m => has(m.phone)) : [];
    const missing = mods.filter(m => !has(m.phone));
    return (
        <section className="space-y-4 rounded-2xl border bg-card p-5">
            <label className="flex items-start justify-between gap-4">
                <span className="max-w-2xl">
                    <span className="flex items-center gap-2 text-lg font-bold"><Siren className="h-5 w-5 text-red-600" />مشاكل التوصيل على الواتساب</span>
                    <span className="block text-sm leading-relaxed text-muted-foreground">أول ما شركة الشحن تسجّل مشكلة (تليغراف وانجز وكنجارو)، بتوصل رسالة بالأوردر ورقم العميل والسبب والمطلوب دلوقتي. لو العميل اتهرّب، أو الشحنة راجعة والشحن ما اتدفعش: لكل المودريتورز والأونرز.</span>
                </span>
                <Switch checked={v.enabled} disabled={!manager} onCheckedChange={enabled => put({ enabled })} />
            </label>
            {v.enabled && (
                <>
                    <label className="flex items-start justify-between gap-4 rounded-xl bg-muted/40 p-3">
                        <span className="max-w-2xl text-sm leading-relaxed">
                            <b>أي شحنة تانية ما اتسلمتش، عشان حد يكلم العميل</b>
                            <span className="block text-muted-foreground">ما بيردش، تليفونه مقفول، رفض، عايز ميعاد تاني، العنوان غلط، أو الشركة هترجّعها. كل شحنة بتروح لواحد بس من اللي في الشيفت، من 9:30 الصبح لـ 10 بالليل، واللي ييجي بالليل بيوصل أول الشيفت.</span>
                        </span>
                        <Switch checked={v.calls} disabled={!manager} onCheckedChange={calls => put({ calls })} />
                    </label>
                    <div className="grid gap-x-8 sm:grid-cols-2">
                        {KINDS.map(k => (
                            <label key={k} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                                <Checkbox checked={v.kinds[k]} disabled={!manager} onCheckedChange={on => put({ kinds: { ...v.kinds, [k]: on === true } })} />
                                {k === "evaded" ? "تهرّب (حتى لو لسه مع المندوب)" : k === "sender" ? "راجع بطلبنا إحنا" : LOSS_LABEL[k]}
                            </label>
                        ))}
                        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                            <Checkbox checked={v.owners} disabled={!manager} onCheckedChange={on => put({ owners: on === true })} />التهرّب والراجع من غير شحن: للأونرز كمان
                        </label>
                    </div>
                    <div className="space-y-1 rounded-xl bg-muted/40 p-3 text-sm">
                        <p><b>بتوصل لـ:</b> {[...mods.filter(m => has(m.phone)).map(m => teamName(m.email)), ...owners.map(o => o.name)].join("، ") || "محدش لسه: ضيف أرقام المودريتورز تحت."}{v.owners && <> <span className="text-muted-foreground">(أرقام الأونرز بتتعدّل من إعدادات <Link href="/new-products" className="underline underline-offset-4">منتجات جديدة</Link>)</span></>}</p>
                        {missing.length > 0 && <p className="text-amber-700 dark:text-amber-400"><b>من غير رقم:</b> {missing.map(m => teamName(m.email)).join("، ")}. ضيف أرقامهم تحت عشان توصلهم.</p>}
                    </div>
                    {!!week?.length && <p className="text-sm text-muted-foreground"><b className="text-foreground">آخر 7 أيام: {week.length} حالة.</b> {KINDS.map(k => [k, week.filter(w => w.kind === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${LOSS_LABEL[k]} ${n}`).join("، ")}</p>}
                </>
            )}
            {manager && <Button onClick={onSave} disabled={saving}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}احفظ</Button>}
        </section>
    );
}
