"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GOVERNORATES } from "@/lib/governorates";
import { customerShippingOf } from "@/lib/orders/customer-shipping";

/** The names the store shows (EasyOrders), next to the stored English ones. */
const ARABIC: Record<string, string> = {
    "Cairo": "القاهرة", "New Cairo": "القاهرة الجديدة", "Giza": "الجيزة", "Alexandria": "الإسكندرية",
    "Dakahlia": "الدقهلية", "Red Sea": "البحر الأحمر", "Beheira": "البحيرة", "Fayoum": "الفيوم",
    "Gharbiya": "الغربية", "Ismailia": "الإسماعيلية", "Monufia": "المنوفية", "Minya": "المنيا",
    "Qaliubiya": "القليوبية", "New Valley": "الوادي الجديد", "Suez": "السويس", "Aswan": "أسوان",
    "Assiut": "أسيوط", "Beni Suef": "بني سويف", "Port Said": "بورسعيد", "Damietta": "دمياط",
    "Sharkia": "الشرقية", "South Sinai": "جنوب سيناء", "Kafr Al Sheikh": "كفر الشيخ", "Matrouh": "مطروح",
    "Luxor": "الأقصر", "Qena": "قنا", "North Sinai": "شمال سيناء", "Sohag": "سوهاج",
};

const toForm = (themeConfig: unknown) =>
    Object.fromEntries(Object.entries(customerShippingOf(themeConfig)).map(([g, v]) => [g, String(v)]));

/**
 * Settings → Shipping: what the customer pays for shipping to each
 * governorate, filled in when a moderator adds an order by hand. Not the
 * courier's price to the store (the shipping companies below).
 */
export function CustomerShippingSettingsCard() {
    const { activeBusiness } = useBusiness();
    const [form, setForm] = useState<Record<string, string>>(() => toForm(activeBusiness?.theme_config));
    const [saving, setSaving] = useState(false);

    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { setForm(toForm(activeBusiness?.theme_config)); }, [activeBusiness?.id]);

    const save = async () => {
        if (!activeBusiness) return;
        const prices: Record<string, number> = {};
        for (const [gov, v] of Object.entries(form)) {
            if (v.trim() === "") continue;
            const n = Number(v);
            if (!Number.isFinite(n) || n < 0) { toast.error(`سعر ${ARABIC[gov] || gov} مش رقم صحيح.`); return; }
            prices[gov] = Math.round(n);
        }
        setSaving(true);
        try {
            // Merged into what is saved now, so nothing saved from another tab is undone.
            const { data: fresh, error: readError } = await supabase.from("businesses").select("theme_config").eq("id", activeBusiness.id).single();
            if (readError) throw readError;
            const theme_config = { ...(fresh?.theme_config || {}), customer_shipping: prices };
            const { data, error } = await supabase.from("businesses").update({ theme_config }).eq("id", activeBusiness.id).select("id");
            if (error) throw error;
            if (!data?.length) throw new Error("RLS_BLOCKED");
            activeBusiness.theme_config = theme_config;
            toast.success("اتحفظت أسعار الشحن.");
        } catch (e) {
            console.error(e);
            toast.error((e as Error).message === "RLS_BLOCKED" ? "مش مسموحلك تعدّل الإعدادات (لازم تكون الأونر)." : "ماتحفظتش، جرّب تاني.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card dir="rtl">
            <CardHeader>
                <CardTitle>أسعار الشحن على العميل</CardTitle>
                <CardDescription>
                    اللي العميل بيدفعه للشحن لكل محافظة، وبيتحط لوحده لما حد يضيف أوردر ويختار المحافظة. خليها زي أسعار EasyOrders.
                    ده مش سعر شركة الشحن علينا (ده في شركات الشحن تحت). محافظة سايبها فاضية: السعر بيتكتب بالإيد.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {GOVERNORATES.map(gov => (
                        <div key={gov} className="space-y-1">
                            <Label htmlFor={`cs-${gov}`}>{ARABIC[gov] || gov}</Label>
                            <Input
                                id={`cs-${gov}`}
                                type="number"
                                inputMode="numeric"
                                min={0}
                                placeholder={gov === "New Cairo" ? "زي القاهرة" : "—"}
                                value={form[gov] ?? ""}
                                onChange={e => setForm(f => ({ ...f, [gov]: e.target.value }))}
                            />
                        </div>
                    ))}
                </div>
            </CardContent>
            <CardFooter>
                <Button onClick={save} disabled={saving}>
                    {saving && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}
                    حفظ الأسعار
                </Button>
            </CardFooter>
        </Card>
    );
}
