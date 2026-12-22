"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, PlugZap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { kangarooTestAction } from "@/app/(dashboard)/logistics/courier-actions";
import type { KangarooConfig } from "@/lib/shipping/kangaroo";

/** Kangaroo («كانجارو») in Settings: the account the orders are sent with, and the sender it prints. */
export function KangarooSettings({ businessId, value, companies, onChange }: {
    businessId: string;
    value: KangarooConfig;
    companies: { id: string; name: string }[];
    onChange: (field: keyof KangarooConfig, value: string | boolean) => void;
}) {
    const [testing, setTesting] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

    const test = async () => {
        setTesting(true); setResult(null);
        const r = await kangarooTestAction(businessId, value.companyId || "", value.accessToken || "").catch(() => ({ ok: false, error: "الموقع ماردش، جرّب تاني." } as { ok: boolean; areas?: number; error?: string }));
        setTesting(false);
        setResult(r.ok ? { ok: true, text: `متوصلة: ${r.areas} مدينة` } : { ok: false, text: r.error || "ماتوصلتش" });
    };

    return (
        <div className="space-y-4 rounded-md border bg-muted/20 p-4">
            <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-3 text-lg font-medium">
                    <div className="flex h-8 items-center justify-center rounded bg-amber-700 px-2 font-bold text-white">كانجارو</div>
                    {value.enabled && <Badge variant="outline" className="border-green-200 bg-green-50 text-green-700">Active</Badge>}
                </h3>
                <Switch checked={!!value.enabled} onCheckedChange={v => onChange("enabled", v)} aria-label="كانجارو" />
            </div>
            <p className="text-sm text-muted-foreground" dir="rtl">
                ابعت الأوردرات لكانجارو من صفحة Logistics. رقم البوليصة عندهم هو رقم الأوردر عندنا.
            </p>

            {value.enabled && (
                <div className="space-y-4 border-t pt-4" dir="rtl">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor="kangaroo-company">Company ID</Label>
                            <Input id="kangaroo-company" dir="ltr" autoComplete="off" value={value.companyId || ""} onChange={e => onChange("companyId", e.target.value.trim())} />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="kangaroo-token">Access Token</Label>
                            <Input id="kangaroo-token" dir="ltr" type="password" autoComplete="new-password" value={value.accessToken || ""} onChange={e => onChange("accessToken", e.target.value.trim())} />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="kangaroo-phone">موبايل الراسل</Label>
                            <Input id="kangaroo-phone" dir="ltr" inputMode="tel" value={value.senderPhone || ""} onChange={e => onChange("senderPhone", e.target.value)} />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="kangaroo-address">عنوان الراسل</Label>
                            <Input id="kangaroo-address" value={value.senderAddress || ""} onChange={e => onChange("senderAddress", e.target.value)} />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button type="button" variant="outline" size="sm" className="gap-2" disabled={testing || !value.companyId || !value.accessToken} onClick={test}>
                            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}جرّب الاتصال
                        </Button>
                        {result && <span className={result.ok ? "flex items-center gap-1 text-sm font-medium text-emerald-700" : "text-sm font-medium text-red-700"}>{result.ok && <CheckCircle2 className="h-4 w-4" />}{result.text}</span>}
                    </div>
                    <div className="space-y-2">
                        <Label>شركة الشحن في السيستم</Label>
                        <Select value={value.shippingCompanyId || undefined} onValueChange={v => onChange("shippingCompanyId", v)}>
                            <SelectTrigger><SelectValue placeholder="اختار شركة الشحن" /></SelectTrigger>
                            <SelectContent>{companies.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">الأوردر اللي يتبعت لكانجارو بيتسجل على الشركة دي، بسعر المحافظة المكتوب عندها.</p>
                    </div>
                    <p className="text-xs text-muted-foreground">كانجارو مابتبعتش حالات الشحنات للسيستم، فحالة الأوردر بتتغير من هنا بالإيد.</p>
                </div>
            )}
        </div>
    );
}
