"use client";

import Link from "next/link";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBusiness } from "@/contexts/BusinessContext";
import { AdsBoard } from "@/components/ads/ads-board";
import { MetaConnection } from "@/components/ads/meta-connection";
import { useAds } from "@/components/ads/use-ads";

/**
 * Ads: what they earned, what to change (alone or with the owner's yes), and
 * each campaign and product. The numbers come from the daily report the server
 * makes (lib/ads/autopilot.ts); older periods, uploads and the daily spend are
 * in /ads/tools.
 */
export default function AdsPage() {
    const { activeBusiness } = useBusiness();
    return activeBusiness ? <Ads key={activeBusiness.id} businessId={activeBusiness.id} /> : <Waiting />;
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

function Ads({ businessId }: { businessId: string }) {
    const { status, data, phase, acts, now, reload } = useAds(businessId);
    if (phase === "loading" || (!data && !status)) return <Waiting />;
    const connect = status && !status.connected ? <MetaConnection businessId={businessId} from={iso(now - 29 * 86_400_000)} to={iso(now)} onSynced={reload} onStatus={s => { if (s.connected) reload(); }} /> : null;
    if (data) return <div className="space-y-8" dir="rtl">{connect}<AdsBoard data={data} acts={acts} now={now} /></div>;
    return (
        <div dir="rtl" className="space-y-6">
            <h1 className="text-3xl font-bold tracking-tight">الإعلانات</h1>
            {phase === "missing" ? <p className="max-w-[70ch] rounded-xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">الصفحة محتاجة جداول جديدة. شغّل <code dir="ltr">supabase/migrations/20261228_ads_autopilot.sql</code> على Supabase.</p>
                : phase === "failed" ? <div className="space-y-3"><p className="text-muted-foreground">الأرقام ماتحملتش.</p><Button variant="outline" onClick={reload}><RefreshCw className="h-4 w-4" />جرّب تاني</Button></div>
                : connect || (
                    <div className="max-w-[60ch] space-y-4">
                        <p className="leading-7 text-muted-foreground">لسه مفيش تقرير. هيسحب أرقام آخر شهرين من ميتا، ويحسب كل كامبين ومنتج بيكسب ولا بيخسر. بعد كده بيتعمل لوحده كل يوم الساعة 6 الصبح.</p>
                        <Button onClick={() => acts.refresh()} disabled={acts.busy !== null}>{acts.busy === "refresh" && <Loader2 className="h-4 w-4 animate-spin" />}{acts.busy === "refresh" ? "بيسحب من ميتا، ممكن ياخد دقيقة" : "اعمل أول تقرير"}</Button>
                    </div>
                )}
            <Button variant="link" className="px-0" asChild><Link href="/ads/tools">أدوات الإعلانات</Link></Button>
        </div>
    );
}

function Waiting() {
    return (
        <div dir="rtl" className="space-y-8" role="status" aria-label="بيحمّل">
            <div className="h-9 w-40 animate-pulse rounded-lg bg-muted" />
            <div className="h-12 w-full max-w-2xl animate-pulse rounded-lg bg-muted" />
            <div className="h-48 animate-pulse rounded-2xl bg-muted" />
            <div className="h-64 animate-pulse rounded-2xl bg-muted" />
        </div>
    );
}
