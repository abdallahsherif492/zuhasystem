"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Ban, Bot, FileText, Gift, Megaphone, Receipt, Send, Truck, Workflow, Zap } from "lucide-react";
import { BlockedList } from "@/components/whatsapp/blocked-list";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WhatsAppBulkSend } from "@/components/whatsapp/bulk-send";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TEMPLATES } from "@/lib/whatsapp/templates";
import { ConditionsEditor, FlowsEditor } from "@/components/whatsapp/flows-editor";
import { TemplatesManager, type MetaTemplate } from "@/components/whatsapp/templates-manager";
import { CASES, type MessageCase } from "@/lib/whatsapp/template-fields";
import { UpsellSettings } from "@/components/whatsapp/upsell-settings";
import { OfferResults } from "@/components/whatsapp/offer-results";
import { TeamAlertsSettings } from "@/components/whatsapp/team-alerts-settings";
import { CourierAlertsSettings } from "@/components/whatsapp/courier-alerts-settings";
import { WorkloadAlertsSettings } from "@/components/whatsapp/workload-alerts-settings";
import { WhatsAppCost } from "@/components/whatsapp/whatsapp-cost";
import { OrderCampaign } from "@/components/whatsapp/order-campaign";
import { NOT_SAVED, saveWhatsAppSettings } from "@/lib/whatsapp/save-settings";
import { CONFIRM_TEMPLATES, ORDER_EVENTS, stepsOn, whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";

/**
 * Settings → WhatsApp, below the connected number: the message templates and
 * their review status at Meta, and how answers to the confirmation message
 * are handled (businesses.theme_config.whatsapp).
 */


export function WhatsAppTemplatesAndRules({ businessId, manager, owner = false }: { businessId: string; manager: boolean; owner?: boolean }) {
    const [meta, setMeta] = useState<MetaTemplate[] | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [settings, setSettings] = useState<WhatsAppSettings | null>(null);
    /** As read or last saved: only what differs from it is written. */
    const [kept, setKept] = useState<WhatsAppSettings | null>(null);
    const [saving, setSaving] = useState(false);
    const TABS = [
        { key: "auto", label: "الرسايل الأوتوماتيك", icon: Bot },
        { key: "templates", label: "القوالب", icon: FileText },
        { key: "flows", label: "الأتمتة", icon: Zap },
        { key: "offers", label: "العروض والنتايج", icon: Gift },
        { key: "team", label: "فريق الشحن", icon: Truck },
        ...(manager ? [{ key: "campaign", label: "ابعت لأوردرات", icon: Megaphone }, { key: "bulk", label: "إرسال للقديم", icon: Send }, { key: "cost", label: "التكلفة", icon: Receipt }] : []),
        ...(owner ? [{ key: "blocked", label: "المتبلّكين", icon: Ban }] : []),
    ];
    const [tab, setTab] = useState(() => {
        try { return (typeof window !== "undefined" && localStorage.getItem("wa-settings-tab")) || "auto"; } catch { return "auto"; }
    });
    const pickTab = (t: string) => { setTab(t); try { localStorage.setItem("wa-settings-tab", t); } catch { /* private mode */ } };

    useEffect(() => {
        let gone = false;
        (async () => {
            const [t, b] = await Promise.all([
                fetch(`/api/whatsapp/templates?business_id=${businessId}`).then(r => r.json()).catch(() => ({})),
                supabase.from("businesses").select("theme_config").eq("id", businessId).maybeSingle(),
            ]);
            if (gone) return;
            setMeta(t.templates || []);
            // Not read: nothing to show, and nothing to save over what is there.
            if (b.error) { toast.error("مش قادر أقرا إعدادات الواتساب. حدّث الصفحة."); return; }
            setSettings(whatsappSettingsOf(b.data?.theme_config));
            setKept(whatsappSettingsOf(b.data?.theme_config));
        })();
        return () => { gone = true; };
    }, [businessId]);

    const submit = async () => {
        setSubmitting(true);
        const res = await fetch("/api/whatsapp/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId }) });
        const body = await res.json().catch(() => ({}));
        setSubmitting(false);
        if (!res.ok) { toast.error(body.error || "ما اتبعتتش."); return; }
        setMeta(body.templates || []);
        const failed = (body.results || []).filter((r: { ok: boolean }) => !r.ok);
        if (failed.length) toast.error(`${failed.length} ما اتبعتوش: ${failed.map((f: { name: string; error?: string }) => `${f.name} (${f.error})`).join("، ")}`);
        else toast.success(body.results?.length ? `اتبعت ${body.results.length} قالب لـ Meta تراجعهم.` : "كل القوالب متبعتة قبل كده.");
    };

    const save = async () => {
        if (!settings || !kept) return;
        setSaving(true);
        const done = await saveWhatsAppSettings(businessId, kept, settings);
        setSaving(false);
        if (!done) { toast.error(NOT_SAVED); return; }
        setSettings(done);
        setKept(done);
        toast.success("اتحفظ.");
    };

    const byName = new Map((meta || []).map(t => [t.name, t]));
    const missing = TEMPLATES.filter(t => !byName.has(t.name)).length;
    const set = (patch: Partial<WhatsAppSettings>) => setSettings(s => (s ? { ...s, ...patch } : s));

    // The template used for an automatic case: the system's own, or one picked here.
    const usable = (meta || []).filter(t => t.name !== "hello_world" && t.status !== "REJECTED");
    const caseTemplate = (theCase: MessageCase) => {
        const value = settings?.case_templates[theCase] || "";
        const picked = usable.find(t => t.name === value);
        return (
            <label className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">القالب:</span>
                <select value={value} disabled={!manager || !settings}
                    onChange={e => settings && set({ case_templates: { ...settings.case_templates, [theCase]: e.target.value || undefined } })}
                    className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm">
                    <option value="">الأساسي ({CASES.find(c => c.key === theCase)?.builtin})</option>
                    {usable.map(t => <option key={t.id} value={t.name}>{t.name}{t.status === "APPROVED" ? "" : " (لسه بيتراجع)"}</option>)}
                </select>
                {picked && picked.status !== "APPROVED" && <span className="text-xs text-amber-700">لحد ما يتوافق عليه بيتبعت الأساسي.</span>}
            </label>
        );
    };

    // In tabs: the page was nine sections one under the other.
    return (
        <Tabs value={TABS.some(t => t.key === tab) ? tab : "auto"} onValueChange={pickTab} dir="rtl" className="min-w-0 space-y-4">
            <TabsList className="flex h-auto w-full justify-start gap-1 overflow-x-auto bg-muted/60 p-1 [scrollbar-width:none]">
                {TABS.map(t => (
                    <TabsTrigger key={t.key} value={t.key} className="shrink-0 gap-1.5 px-3 py-2 text-sm data-[state=active]:font-bold">
                        <t.icon className="h-4 w-4" />{t.label}
                    </TabsTrigger>
                ))}
            </TabsList>

            <TabsContent value="auto" className="mt-0">
                <div className="grid items-start gap-4 lg:grid-cols-2">
                {settings && (
                    <Link href="/confirm-map" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-foreground p-5 text-background lg:col-span-2">
                        <span className="max-w-2xl">
                            <span className="flex items-center gap-2 text-xl font-bold"><Workflow className="h-6 w-6" />خريطة التأكيد</span>
                            <span className="mt-1 block text-[15px] leading-relaxed opacity-90">{stepsOn(settings)
                                ? "التأكيد كله ماشي بيها: أول رسالة، العنوان، الديبوزت، الميعاد، الإلغاء، التذكير، والعروض. كل إعداد جوه المربع بتاعه."
                                : "التأكيد خطوة خطوة: الأوردر، العنوان، الميعاد، والديبوزت والإلغاء في رسمة واحدة. لسه مقفولة عندك."}</span>
                        </span>
                        <span className="rounded-lg bg-background px-4 py-2.5 text-base font-bold text-foreground">{stepsOn(settings) ? "افتح الخريطة" : "شوفها وشغّلها"}</span>
                    </Link>
                )}
                {settings && (
                    <section className="space-y-3 rounded-2xl border bg-card p-5">
                        <h2 className="text-lg font-bold">رسايل بتتبعت لوحدها</h2>
                        <p className="text-sm text-muted-foreground">أول ما حالة الأوردر تتغير، العميل بتوصله الرسالة في خلال دقيقة من رقم الشركة. الأوردر الواحد مابيوصلوش نفس الرسالة مرتين. اختار القالب لكل حالة: لو القالب اللي اخترته لسه ماتوافقش عليه أو وقع، بيتبعت الأساسي.</p>
                        <ul className="divide-y">
                            {ORDER_EVENTS.map(e => {
                                const ready = (e.key === "new_order" ? CONFIRM_TEMPLATES : [e.template, `${e.template}_photo`]).some(n => byName.get(n)?.status === "APPROVED");
                                return (
                                    <li key={e.key}>
                                        <label className="flex items-center justify-between gap-4 py-3">
                                            <span className="min-w-0">
                                                <span className="block font-semibold">{e.label}</span>
                                                {meta && !ready && <span className="block text-xs text-amber-700">القالب لسه ماتوافقش عليه، هيبدأ يتبعت أول ما Meta توافق.</span>}
                                            </span>
                                            <Switch checked={settings.events[e.key]} disabled={!manager}
                                                onCheckedChange={v => set({ events: { ...settings.events, [e.key]: v } })} />
                                        </label>
                                        {caseTemplate(e.key === "new_order" ? "confirm" : e.key)}
                                    </li>
                                );
                            })}
                            <li className="py-3">
                                <span className="block font-semibold">تذكير بالتأكيد</span>
                                <span className="block text-xs text-muted-foreground">{stepsOn(settings) ? "بيتبعت من خريطة التأكيد، مربع «ماردش»." : "بيتبعت من قواعد الأتمتة (العميل مردش بعد X ساعة)."}</span>
                                {caseTemplate("reminder")}
                            </li>
                        </ul>
                        {manager && <Button onClick={save} disabled={saving}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}احفظ</Button>}
                    </section>
                )}
                {/* With the map, all of this is in its boxes. */}
                {settings && !stepsOn(settings) && (
                    <section className="space-y-4 rounded-2xl border bg-card p-5">
                        <h2 className="text-lg font-bold">لما العميل يرد على رسالة التأكيد</h2>
                        <label className="flex items-start justify-between gap-4">
                            <span>
                                <span className="block font-semibold">«تأكيد» يأكد الأوردر لوحده</span>
                                <span className="block text-sm text-muted-foreground">لو فيه منتج مش متربط، أو العميل استلامه ضعيف، أو العنوان ناقص، الأوردر بيفضل للمودريتور والعميل بيوصله المطلوب منه.</span>
                            </span>
                            <Switch checked={settings.auto_confirm} onCheckedChange={v => set({ auto_confirm: v })} disabled={!manager} />
                        </label>
                        {settings.auto_confirm && (
                            <div className="rounded-xl border bg-muted/30 p-3">
                                <ConditionsEditor title="ماعدا الأوردرات اللي" match={settings.auto_confirm_rule.match} conditions={settings.auto_confirm_rule.conditions} disabled={!manager}
                                    empty="مفيش استثناءات: كل الأوردرات بتتأكد لوحدها (غير الحالات اللي فوق)."
                                    onChange={patch => set({ auto_confirm_rule: { ...settings.auto_confirm_rule, ...patch } })} />
                                <p className="mt-2 text-xs text-muted-foreground">الأوردر اللي داخل في الشروط دي مابيتأكدش لوحده: بيفضل للمودريتور، والعميل بيوصله إننا هنراجع طلبه ونأكده معاه.</p>
                            </div>
                        )}
                        <label className="flex items-start justify-between gap-4 border-t pt-4">
                            <span>
                                <span className="block font-semibold">«إلغاء الطلب» يلغي الأوردر لوحده</span>
                                <span className="block text-sm text-muted-foreground">بيتلغى أول ما العميل يدوس، وبعدين يتسأل عن السبب. لو مقفول، الأوردر بيفضل ومكتوب عليه إن العميل عايز يلغي عشان المودريتور يكلمه.</span>
                            </span>
                            <Switch checked={settings.auto_cancel} onCheckedChange={v => set({ auto_cancel: v })} disabled={!manager} />
                        </label>
                        {settings.auto_cancel && (
                            <div className="rounded-xl border bg-muted/30 p-3">
                                <ConditionsEditor title="ماعدا الأوردرات اللي" match={settings.auto_cancel_rule.match} conditions={settings.auto_cancel_rule.conditions} disabled={!manager}
                                    empty="مفيش استثناءات: كل الأوردرات بتتلغي لوحدها."
                                    onChange={patch => set({ auto_cancel_rule: { ...settings.auto_cancel_rule, ...patch } })} />
                                <p className="mt-2 text-xs text-muted-foreground">الأوردر اللي داخل في الشروط دي مابيتلغيش لوحده: بيفضل ومكتوب عليه إن العميل عايز يلغي عشان المودريتور يكلمه. مثلاً: قيمة الأوردر أكتر من 1500.</p>
                            </div>
                        )}
                        <label className="flex items-start justify-between gap-4 border-t pt-4">
                            <span>
                                <span className="block font-semibold">«آخر فرصة» اللي مردش على الواتساب يتلغى لوحده</span>
                                <span className="block text-sm text-muted-foreground">لو الأوردر وصل «آخر فرصة» في صفحة التأكيدات، ورسالة التأكيد وصلت للعميل وماردّش عليها خالص، بيتلغى «مابيردش» بعد المدة دي من آخر رسالة. اللي رقمه مش عليه واتساب مابيتلغيش (بيروح «للاتصال»)، واستثناءات الإلغاء اللي فوق مابتتلغيش.</span>
                            </span>
                            <Switch checked={settings.auto_cancel_silent} onCheckedChange={v => set({ auto_cancel_silent: v })} disabled={!manager} />
                        </label>
                        {settings.auto_cancel_silent && (
                            <div className="max-w-xs space-y-1.5">
                                <Label>بعد كام ساعة من آخر رسالة</Label>
                                <Input type="number" min={1} max={72} value={settings.auto_cancel_silent_hours} disabled={!manager}
                                    onChange={e => set({ auto_cancel_silent_hours: Math.min(72, Math.max(1, Number(e.target.value) || 24)) })} />
                            </div>
                        )}
                        <div className="grid gap-3 sm:grid-cols-3">
                            <div className="space-y-1.5"><Label>{settings.deposit_rule.enabled ? "الديبوزت لو الشحن مش معروف" : "الديبوزت (جنيه)"}</Label><Input type="number" min={0} value={settings.deposit_amount} disabled={!manager} onChange={e => set({ deposit_amount: Number(e.target.value) || 0 })} /></div>
                            <div className="space-y-1.5"><Label>رقم انستا باي</Label><Input dir="ltr" value={settings.deposit_instapay} disabled={!manager} onChange={e => set({ deposit_instapay: e.target.value })} /></div>
                            <div className="space-y-1.5"><Label>محفظة كاش</Label><Input dir="ltr" value={settings.deposit_wallet} disabled={!manager} onChange={e => set({ deposit_wallet: e.target.value })} /></div>
                        </div>
                        {!settings.address_check.enabled && (
                            <div className="max-w-xs space-y-1.5">
                                <Label>العنوان يعتبر ناقص لو أقل من (كلمة)</Label>
                                <Input type="number" min={1} value={settings.min_address_words} disabled={!manager} onChange={e => set({ min_address_words: Number(e.target.value) || 1 })} />
                            </div>
                        )}
                        {manager && <Button onClick={save} disabled={saving}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}احفظ</Button>}
                    </section>
                )}
                </div>
            </TabsContent>

            <TabsContent value="templates" className="mt-0">
            {settings && (
                <TemplatesManager businessId={businessId} manager={manager} meta={meta} setMeta={setMeta} settings={settings} set={set}
                    missing={missing} submitting={submitting} submitMissing={submit} />
            )}
            </TabsContent>

            <TabsContent value="flows" className="mt-0">
            {settings && (
                <FlowsEditor businessId={businessId} flows={settings.flows} manager={manager} saving={saving} map={stepsOn(settings)}
                    onChange={flows => set({ flows })} onSave={save} />
            )}
            </TabsContent>

            <TabsContent value="offers" className="mt-0 space-y-4">
            <OfferResults businessId={businessId} />

            {settings && (
                <UpsellSettings businessId={businessId} value={settings.upsell} manager={manager} saving={saving}
                    onChange={upsell => set({ upsell })} onSave={save} />
            )}
            </TabsContent>

            <TabsContent value="team" className="mt-0 space-y-4">
                {settings && <CourierAlertsSettings businessId={businessId} settings={settings} set={set} manager={manager} saving={saving} onSave={save} />}
                {settings && (
                    <WorkloadAlertsSettings businessId={businessId} value={settings.workload_alerts} team={settings.team_alerts} manager={manager} saving={saving}
                        onChange={workload_alerts => set({ workload_alerts })} onSave={save} />
                )}
                {settings && (
                    <TeamAlertsSettings businessId={businessId} value={settings.team_alerts} manager={manager} saving={saving}
                        onChange={team_alerts => set({ team_alerts })} onSave={save} />
                )}
            </TabsContent>

            {owner && (
                <TabsContent value="blocked" className="mt-0">
                    <BlockedList businessId={businessId} />
                </TabsContent>
            )}

            {manager && settings && (
                <TabsContent value="campaign" className="mt-0">
                    <OrderCampaign businessId={businessId} settings={settings} />
                </TabsContent>
            )}

            {manager && (
                <TabsContent value="bulk" className="mt-0">
                    <WhatsAppBulkSend businessId={businessId} />
                </TabsContent>
            )}

            {manager && (
                <TabsContent value="cost" className="mt-0">
                    <WhatsAppCost businessId={businessId} />
                </TabsContent>
            )}

        </Tabs>
    );
}
