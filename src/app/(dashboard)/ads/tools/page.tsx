"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { AdPerformance } from "@/components/ads/ad-performance";
import { DailySpend } from "@/components/ads/daily-spend";
import { MetaConnection } from "@/components/ads/meta-connection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBusiness } from "@/contexts/BusinessContext";

/**
 * What the Ads page does not need every day: the Meta connection and pulling
 * an older period, uploaded ad reports with their ad-to-product links, and the
 * daily spend totals Insights reads.
 */
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export default function AdsToolsPage() {
    const { activeBusiness } = useBusiness();
    const [today] = useState(() => iso(Date.now()));
    const [period, setPeriod] = useState(() => ({ from: iso(Date.parse(today) - 29 * 86_400_000), to: today }));
    const business = activeBusiness?.id;
    return (
        <div dir="rtl" className="space-y-10">
            <header>
                <Button variant="link" className="mb-2 h-auto px-0" asChild><Link href="/ads"><ArrowRight className="h-4 w-4" />ارجع للإعلانات</Link></Button>
                <h1 className="text-3xl font-bold tracking-tight">أدوات الإعلانات</h1>
                <p className="mt-1 text-sm text-muted-foreground">حاجات مش محتاجها كل يوم. القرارات والتعديلات كلها في صفحة الإعلانات.</p>
            </header>
            {business && (
                <>
                    <section aria-labelledby="ads-meta" className="space-y-4">
                        <div>
                            <h2 id="ads-meta" className="text-xl font-semibold">الربط بميتا</h2>
                            <p className="mt-1 text-sm text-muted-foreground">آخر الأيام بتتسحب لوحدها كل يوم. لو محتاج فترة قديمة، اختارها واسحبها من هنا.</p>
                        </div>
                        <div className="flex flex-wrap gap-4">
                            <div className="space-y-1.5"><Label htmlFor="ads-from">من</Label><Input id="ads-from" type="date" dir="ltr" max={period.to} value={period.from} onChange={e => e.target.value && setPeriod(p => ({ ...p, from: e.target.value }))} className="w-44" /></div>
                            <div className="space-y-1.5"><Label htmlFor="ads-to">لحد</Label><Input id="ads-to" type="date" dir="ltr" min={period.from} max={today} value={period.to} onChange={e => e.target.value && setPeriod(p => ({ ...p, to: e.target.value }))} className="w-44" /></div>
                        </div>
                        <MetaConnection key={business} businessId={business} from={period.from} to={period.to} onSynced={() => {}} />
                    </section>
                    <Tabs dir="rtl" defaultValue="uploads">
                        <TabsList dir="rtl" className="h-auto flex-wrap">
                            <TabsTrigger value="uploads">تقارير مرفوعة وربط الإعلانات بالمنتجات</TabsTrigger>
                            <TabsTrigger value="daily">المصروف اليومي</TabsTrigger>
                        </TabsList>
                        <TabsContent value="uploads" className="mt-4" dir="rtl"><AdPerformance key={business} businessId={business} ar /></TabsContent>
                        <TabsContent value="daily" className="mt-4" dir="ltr"><DailySpend /></TabsContent>
                    </Tabs>
                </>
            )}
        </div>
    );
}
