"use client";

import { useState } from "react";
import { useBusiness } from "@/contexts/BusinessContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AdPerformance } from "@/components/ads/ad-performance";
import { DailySpend } from "@/components/ads/daily-spend";
import { DecisionCenter } from "@/components/ads/decision-center";
import { ProductAnalysis } from "@/components/ads/product-analysis";

/**
 * Ads: the decision center (Meta's numbers + the system's orders → what to
 * do with each campaign, ad and product), one product's profitability,
 * performance by product from uploaded ad reports, and the daily spend
 * totals the Insights page reads (which uploads here fill in by themselves).
 */
export default function AdsPage() {
    const { activeBusiness } = useBusiness();
    const { language } = useLanguage();
    const ar = language === "ar";
    const [tab, setTab] = useState("decisions");
    const [pick, setPick] = useState<{ productId: string; from: string; to: string } | null>(null);

    return (
        <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
            <div>
                <h1 className="text-3xl font-bold tracking-tight">{ar ? "الإعلانات" : "Ads"}</h1>
                <p className="text-muted-foreground">
                    {ar ? "اسحب أرقام ميتا، وشوف كل كامبين وإعلان ومنتج المفروض تعمل فيه إيه، وكل منتج بيكسبك كام." : "Pull Meta's numbers and see what to do with each campaign, ad and product, and what each product earns."}
                </p>
            </div>
            <Tabs value={tab} onValueChange={setTab}>
                <TabsList className="flex-wrap h-auto">
                    <TabsTrigger value="decisions">{ar ? "مركز القرارات" : "Decisions"}</TabsTrigger>
                    <TabsTrigger value="product">{ar ? "تحليل المنتج" : "Product analysis"}</TabsTrigger>
                    <TabsTrigger value="performance">{ar ? "أداء الإعلانات حسب المنتج" : "Performance by product"}</TabsTrigger>
                    <TabsTrigger value="daily">{ar ? "المصروف اليومي" : "Daily spend"}</TabsTrigger>
                </TabsList>
                <TabsContent value="decisions" className="mt-4" dir="rtl">
                    {activeBusiness && <DecisionCenter key={activeBusiness.id} businessId={activeBusiness.id} onAnalyzeProduct={(productId, from, to) => { setPick({ productId, from, to }); setTab("product"); }} />}
                </TabsContent>
                <TabsContent value="product" className="mt-4" dir="rtl">
                    {activeBusiness && <ProductAnalysis key={activeBusiness.id} businessId={activeBusiness.id} initial={pick} />}
                </TabsContent>
                <TabsContent value="performance" className="mt-4">
                    {activeBusiness && <AdPerformance key={activeBusiness.id} businessId={activeBusiness.id} ar={ar} />}
                </TabsContent>
                <TabsContent value="daily" className="mt-4" dir="ltr">
                    <DailySpend />
                </TabsContent>
            </Tabs>
        </div>
    );
}
