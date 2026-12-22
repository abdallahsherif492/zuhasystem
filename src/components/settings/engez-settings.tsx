"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Loader2, PlugZap } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { engezTestAction } from "@/app/(dashboard)/logistics/courier-actions";
import { ENGEZ_WEBHOOK_HEADER, type EngezConfig } from "@/lib/shipping/engez";

/**
 * Engez («انجز») in Settings: the account the orders are sent with, and what
 * to paste into Engez's own webhook settings so its statuses reach the orders
 * (it has no way to be asked for them).
 */
export function EngezSettings({ businessId, value, companies, onChange }: {
    businessId: string;
    value: EngezConfig;
    companies: { id: string; name: string }[];
    onChange: (field: keyof EngezConfig, value: string | boolean) => void;
}) {
    const [testing, setTesting] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
    const origin = typeof window === "undefined" ? "" : window.location.origin;

    const turn = (on: boolean) => {
        onChange("enabled", on);
        if (on && !value.webhookKey) onChange("webhookKey", crypto.randomUUID().replace(/-/g, ""));
    };
    const test = async () => {
        setTesting(true); setResult(null);
        const r = await engezTestAction(businessId, value.username || "", value.password || "").catch(() => ({ ok: false, error: "الموقع ماردش، جرّب تاني." } as { ok: boolean; areas?: number; error?: string }));
        setTesting(false);
        setResult(r.ok ? { ok: true, text: `متوصلة: ${r.areas} منطقة` } : { ok: false, text: r.error || "ماتوصلتش" });
    };
    const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success("اتنسخ"), () => toast.error("ماتنسخش، انسخه بإيدك"));

    const paste: [label: string, text: string, secret?: boolean][] = [
        ["Webhook URL", `${origin}/api/webhooks/engez?business=${businessId}`],
        ["Webhook API Key Name", ENGEZ_WEBHOOK_HEADER],
        ["Webhook API Key Value", value.webhookKey || "", true],
    ];

    return (
        <div className="space-y-4 rounded-md border bg-muted/20 p-4">
            <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-3 text-lg font-medium">
                    <div className="flex h-8 items-center justify-center rounded bg-emerald-600 px-2 font-bold text-white">انجز</div>
                    {value.enabled && <Badge variant="outline" className="border-green-200 bg-green-50 text-green-700">Active</Badge>}
                </h3>
                <Switch checked={!!value.enabled} onCheckedChange={turn} aria-label="انجز" />
            </div>
            <p className="text-sm text-muted-foreground" dir="rtl">
                ابعت الأوردرات لانجز من صفحة Logistics، وكل أوردر بياخد رقم بوليصته على طول. حالات الشحنات بتوصل من انجز لوحدها.
            </p>

            {value.enabled && (
                <div className="space-y-4 border-t pt-4" dir="rtl">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor="engez-user">API Name</Label>
                            <Input id="engez-user" dir="ltr" autoComplete="off" value={value.username || ""} onChange={e => onChange("username", e.target.value.trim())} />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="engez-pass">API Password</Label>
                            <Input id="engez-pass" dir="ltr" type="password" autoComplete="new-password" value={value.password || ""} onChange={e => onChange("password", e.target.value)} />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button type="button" variant="outline" size="sm" className="gap-2" disabled={testing || !value.username || !value.password} onClick={test}>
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
                        <p className="text-xs text-muted-foreground">الأوردر اللي يتبعت لانجز بيتسجل على الشركة دي، بسعر المنطقة عند انجز.</p>
                    </div>
                    <div className="space-y-3 rounded-md border bg-background p-3">
                        <p className="text-sm font-semibold">عشان الحالات توصل: حط التلاتة دول في إعدادات الـ Webhook عند انجز</p>
                        {paste.map(([label, text, secret]) => (
                            <div key={label} className="space-y-1">
                                <Label className="text-xs text-muted-foreground"><bdi>{label}</bdi></Label>
                                <div className="flex gap-2">
                                    <Input readOnly dir="ltr" type={secret ? "password" : "text"} value={text} className="font-mono text-xs" aria-label={label} />
                                    <Button type="button" variant="outline" size="icon" aria-label={`انسخ ${label}`} disabled={!text} onClick={() => copy(text)}><Copy className="h-4 w-4" /></Button>
                                </div>
                            </div>
                        ))}
                        <p className="text-xs text-muted-foreground">احفظ الإعدادات هنا الأول، وبعدها حطهم عند انجز.</p>
                    </div>
                </div>
            )}
        </div>
    );
}
