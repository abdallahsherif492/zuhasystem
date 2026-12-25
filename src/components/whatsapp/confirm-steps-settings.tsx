"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Plus, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { readAddress } from "@/lib/orders/address";
import { missingText } from "@/lib/orders/address-message";
import { ADDRESS_TEMPLATE, STEPS_TEMPLATE, TWIN_OUT_TEMPLATE, TWIN_TEMPLATE, type WhatsAppSettings } from "@/lib/whatsapp/settings";

/**
 * Settings → WhatsApp → «الرسايل الأوتوماتيك», first section: the confirmation in 3 steps, the address read by rules
 * (with a box to try one), double orders, and the deposit that must come first; and the week's numbers for each step.
 */
type Patch = (p: Partial<WhatsAppSettings>) => void;
const NEW_TEMPLATES = [STEPS_TEMPLATE, ADDRESS_TEMPLATE, TWIN_TEMPLATE, TWIN_OUT_TEMPLATE];

export function ConfirmStepsSettings({ businessId, settings, set, manager, statusOf, saving, onSave }: {
    businessId: string; settings: WhatsAppSettings; set: Patch; manager: boolean;
    /** A template's state at Meta; undefined: not sent yet, null: the list is not read yet. */
    statusOf: (name: string) => string | undefined | null; saving: boolean; onSave: () => void;
}) {
    const steps = settings.confirm_steps, on = settings.auto_confirm && steps.enabled;
    const waiting = NEW_TEMPLATES.filter(n => { const s = statusOf(n); return s !== null && s !== "APPROVED"; });
    return (
        <section className="space-y-6 rounded-2xl border bg-card p-5 lg:col-span-2">
            <Row title="التأكيد على 3 مراحل" checked={steps.enabled} disabled={!manager} big onChange={v => set({ confirm_steps: { ...steps, enabled: v }, ...(v ? { auto_confirm: true } : {}) })}
                text="العميل بيأكد خطوة خطوة، والأوردر بيتأكد لوحده لما يخلّصهم كلهم. اللي داخل في استثناءاتك بيمشي في نفس الخطوات، وبعدها بيستنى مراجعة المودريتور." />
            {steps.enabled && !settings.auto_confirm && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">«تأكيد يأكد الأوردر لوحده» مقفول تحت، فالخطوات مش شغالة.</p>}
            {steps.enabled && (
                <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
                    <ol className="space-y-3 text-[15px]">
                        {[["صور المنتجات وتفاصيل الأوردر", "«الأوردر كده تمام؟»"], ["العنوان ورقم الموبايل", "«العنوان والموبايل كده تمام؟»"], ["موعد التوصيل", "اختياره بيتكتب في ملاحظات الأوردر للمندوب"]].map(([a, b], i) => (
                            <li key={a} className="flex gap-3">
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-bold text-background">{i + 1}</span>
                                <span><b className="block">{a}</b><span className="text-sm text-muted-foreground">{b}</span></span>
                            </li>
                        ))}
                    </ol>
                    <div className="space-y-4">
                        <Times times={steps.times} disabled={!manager} onChange={times => set({ confirm_steps: { ...steps, times } })} />
                        <Number_ label="لو وقف في النص، نفكّره بعد (ساعة)" value={steps.nudge_hours} min={1} max={20} disabled={!manager} onChange={n => set({ confirm_steps: { ...steps, nudge_hours: n } })} />
                    </div>
                </div>
            )}
            {on && waiting.length > 0 && (
                <p className="rounded-lg bg-muted px-3 py-2 text-sm">
                    {waiting.length === NEW_TEMPLATES.length ? "القوالب الجديدة" : `${waiting.length} من القوالب الجديدة`} لسه مستنية موافقة Meta (من تبويب «القوالب»). لحد ما توافق، أول رسالة بتبقى قالب التأكيد اللي مختاره تحت، ولما العميل يأكد بيكمّل باقي الخطوات عادي.
                </p>
            )}

            <div className="space-y-4 border-t pt-5">
                <Row title="راجع العنوان قبل أول رسالة" checked={settings.address_check.enabled} disabled={!manager} onChange={v => set({ address_check: { ...settings.address_check, enabled: v } })}
                    text="من غير AI. العنوان لازم يبقى فيه المنطقة، والشارع، ورقم البيت والدور والشقة، أو علامة مميزة. الناقص بيتطلب من العميل في أول رسالة، وأول ما يبعته بيتضاف للأوردر ويتأكد." />
                {settings.address_check.enabled && <AddressRules settings={settings} set={set} manager={manager} />}
            </div>

            <div className="border-t pt-5">
                <Row title="العميل اللي عنده أوردرين" checked={settings.duplicates.enabled} disabled={!manager} onChange={v => set({ duplicates: { enabled: v } })}
                    text="بدل رسالة التأكيد بيوصله تفاصيل الطلبين وحالة كل واحد، ويختار: ندمجهم، نلغي واحد، أو نلغي الاتنين." />
            </div>

            <Deposit settings={settings} set={set} manager={manager} />
            {on && <Funnel businessId={businessId} />}
            {manager && <Button onClick={onSave} disabled={saving}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}احفظ</Button>}
        </section>
    );
}

function Row({ title, text, checked, disabled, onChange, big }: { title: string; text: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void; big?: boolean }) {
    return (
        <label className="flex items-start justify-between gap-4">
            <span className="max-w-2xl">
                <span className={big ? "block text-lg font-bold" : "block font-semibold"}>{title}</span>
                <span className="block text-sm leading-relaxed text-muted-foreground">{text}</span>
            </span>
            <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
        </label>
    );
}

function Number_({ label, value, min, max, disabled, onChange }: { label: string; value: number; min: number; max: number; disabled: boolean; onChange: (n: number) => void }) {
    return (
        <label className="flex items-center gap-3 text-sm">
            <span>{label}</span>
            <Input type="number" min={min} max={max} value={value} disabled={disabled} className="h-9 w-20" onChange={e => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} />
        </label>
    );
}

/** The times offered at the last step. Up to 3 are buttons (20 characters), more are a list (24). */
function Times({ times, disabled, onChange }: { times: string[]; disabled: boolean; onChange: (t: string[]) => void }) {
    const max = times.length <= 3 ? 20 : 24;
    return (
        <div className="space-y-2">
            <Label>مواعيد التوصيل اللي العميل يختار منها</Label>
            {times.map((t, i) => (
                <div key={i} className="flex items-center gap-2">
                    <Input value={t} maxLength={max} disabled={disabled} className="h-9" aria-label={`الميعاد ${i + 1}`} onChange={e => onChange(times.map((x, j) => (j === i ? e.target.value : x)))} />
                    <Button type="button" size="icon" variant="ghost" className="h-9 w-9 shrink-0" disabled={disabled || times.length <= 2} aria-label="شيل الميعاد" onClick={() => onChange(times.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
                </div>
            ))}
            {times.length < 10 && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange([...times, ""])}><Plus className="me-1 h-4 w-4" />ضيف ميعاد</Button>}
        </div>
    );
}

const PARTS = [["area", "المنطقة"], ["street", "الشارع"], ["building", "رقم البيت"], ["floor", "الدور"], ["apartment", "الشقة"], ["landmark", "علامة مميزة"]] as const;
function AddressRules({ settings, set, manager }: { settings: WhatsAppSettings; set: Patch; manager: boolean }) {
    const rule = settings.address_check;
    const [text, setText] = useState("");
    const r = useMemo(() => (text.trim() ? readAddress(text, { rule }) : null), [text, rule]);
    return (
        <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-2">
                <p className="text-sm font-medium">إيه اللي لازم يكون موجود (غير المنطقة ورقم البيت أو العلامة المميزة)؟</p>
                {([["street", "اسم الشارع"], ["floor", "رقم الدور"], ["apartment", "رقم الشقة"]] as const).map(([k, label]) => (
                    <label key={k} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                        <Checkbox checked={rule[k]} disabled={!manager} onCheckedChange={v => set({ address_check: { ...rule, [k]: v === true } })} />{label}
                    </label>
                ))}
                <p className="text-xs leading-relaxed text-muted-foreground">من أرقامكم: العنوان اللي ناقصه الدور أو الشقة بس بيتسلّم زي الكامل بالظبط. لو الرسالة دي بتوقف عملاء كتير، شيل العلامة من عليهم.</p>
            </div>
            <div className="space-y-2">
                <Label htmlFor="try-address">جرّب عنوان</Label>
                <Textarea id="try-address" rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="مثلاً: فيصل، شارع العشرين، عمارة 12 الدور التالت" />
                {r && (
                    <div className="space-y-2 text-sm">
                        <p className={r.complete ? "font-bold text-emerald-700 dark:text-emerald-400" : "font-bold text-amber-700 dark:text-amber-400"}>{r.complete ? "العنوان كامل: هيتأكد عادي." : `ناقص: ${missingText(r)}`}</p>
                        <ul className="flex flex-wrap gap-x-4 gap-y-1">
                            {PARTS.map(([k, label]) => {
                                const v = k === "street" ? r.street || r.block : r[k];
                                return <li key={k} className={v ? "" : "text-muted-foreground"}>{v ? <Check className="me-1 inline h-3.5 w-3.5 text-emerald-600" /> : null}{label}: {v || "—"}</li>;
                            })}
                        </ul>
                    </div>
                )}
            </div>
        </div>
    );
}

function Deposit({ settings, set, manager }: { settings: WhatsAppSettings; set: Patch; manager: boolean }) {
    const d = settings.deposit_rule, put = (p: Partial<typeof d>) => set({ deposit_rule: { ...d, ...p } });
    return (
        <div className="space-y-4 border-t pt-5">
            <Row title="لازم ديبوزت بقيمة الشحن قبل ما يتأكد" checked={d.enabled} disabled={!manager} onChange={v => put({ enabled: v })}
                text="بيتطلب من العميل على الواتساب، ومحدش يقدر يأكد الأوردر من غيره: لا السيستم ولا المودريتورز. الأونر والأدمن بس يقدروا يأكدوه من غير ديبوزت، وبيتسجل باسمهم." />
            {d.enabled && (
                <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
                    {([["low_rate", "استلامه ضعيف على ايزي أوردر"], ["returned", "رجّع أوردر قبل كده (Returned)"], ["returning", "عنده أوردر راجع دلوقتي (Returning)"]] as const).map(([k, label]) => (
                        <label key={k} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                            <Checkbox checked={d[k]} disabled={!manager} onCheckedChange={v => put({ [k]: v === true })} />{label}
                        </label>
                    ))}
                    <label className="flex min-h-9 flex-wrap items-center gap-2 text-sm">
                        <Checkbox checked={d.road_days > 0} disabled={!manager} onCheckedChange={v => put({ road_days: v === true ? 5 : 0 })} />عنده أوردر Shipped بقاله
                        <Input type="number" min={1} max={30} value={d.road_days || ""} disabled={!manager || !d.road_days} className="h-8 w-16" onChange={e => put({ road_days: Math.min(30, Math.max(1, Number(e.target.value) || 5)) })} />أيام أو أكتر
                    </label>
                    <Number_ label="نستنى صورة التحويل (ساعة)" value={d.window_hours} min={2} max={72} disabled={!manager} onChange={n => put({ window_hours: n })} />
                </div>
            )}
        </div>
    );
}

interface FunnelRow { sent: number; order_ok: number; contact_ok: number; timed: number; confirmed: number; review: number; address_asked: number; address_given: number; twins: number; merged: number; twin_cancelled: number; deposit_asked: number; deposit_paid: number }
/** The last 7 days, step by step: where customers stop. */
function Funnel({ businessId }: { businessId: string }) {
    const [f, setF] = useState<FunnelRow | null>(null);
    useEffect(() => {
        let gone = false;
        supabase.rpc("whatsapp_confirm_funnel", { p_business: businessId, p_since: new Date(Date.now() - 7 * 86_400_000).toISOString() }).then(({ data }) => { if (!gone && data) setF(data as FunnelRow); });
        return () => { gone = true; };
    }, [businessId]);
    if (!f?.sent) return null;
    const bars: [string, number][] = [["وصلتهم أول رسالة", f.sent], ["وافقوا على الأوردر", f.order_ok], ["أكدوا العنوان والموبايل", f.contact_ok], ["اختاروا الميعاد", f.timed], ["اتأكدوا لوحدهم", f.confirmed]];
    return (
        <div className="space-y-3 border-t pt-5">
            <h3 className="font-semibold">آخر 7 أيام: العملاء بيقفوا فين</h3>
            <ul className="max-w-2xl space-y-2 text-sm">
                {bars.map(([label, n]) => (
                    <li key={label} className="grid grid-cols-[10rem_1fr_6.5rem] items-center gap-3">
                        <span>{label}</span>
                        <span className="h-3 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${Math.round((n / f.sent) * 100)}%` }} /></span>
                        <span className="whitespace-nowrap tabular-nums"><b>{n}</b> <span className="text-muted-foreground">({Math.round((n / f.sent) * 100)}%)</span></span>
                    </li>
                ))}
            </ul>
            <p className="text-sm text-muted-foreground">
                {[f.review ? `${f.review} خلّصوا الخطوات ومستنيين مودريتور` : "", f.address_asked ? `${f.address_given} من ${f.address_asked} كمّلوا العنوان` : "",
                    f.twins ? `${f.twins} كان عندهم طلبين (${f.merged} اتدمجوا، ${f.twin_cancelled} لغوا)` : "", f.deposit_asked ? `${f.deposit_paid} من ${f.deposit_asked} بعتوا الديبوزت` : ""].filter(Boolean).join("، ")}
            </p>
        </div>
    );
}
