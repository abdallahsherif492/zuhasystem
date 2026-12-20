"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Bot, Loader2, RotateCcw, Send } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AI_MODELS, aiSettingsOf, isFreeModel, type AiSettings } from "@/lib/ai/settings";

interface Status {
    configured: boolean;
    spend: { today: number; d7: number; d30: number };
    week: { address_checks: number; address_fills: number; sales_replies: number; failed: number; orders_created: number; confirmed_after_address: number };
    latest: { id: string; kind: string; customer_phone: string | null; order_id: string | null; cost: number; ok: boolean; error: string | null; summary: string | null; created_at: string }[];
    paused: { customer_phone: string; paused_until: string; pause_reason: string | null }[];
}

const KIND: Record<string, string> = { address_check: "مراجعة عنوان", address_fill: "تكملة عنوان", sales: "البائع" };
const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const when = (iso: string) => new Date(iso).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });

/**
 * Settings → «الذكاء الاصطناعي» (lib/ai): the address check at confirmation,
 * the WhatsApp salesperson and its instructions, a place to try it, and what
 * it did and cost. Saved in businesses.theme_config.ai.
 */
export function AiSettingsCard() {
    const { activeBusiness } = useBusiness();
    const [form, setForm] = useState<AiSettings>(() => aiSettingsOf(activeBusiness?.theme_config));
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState<Status | null>(null);

    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { setForm(aiSettingsOf(activeBusiness?.theme_config)); }, [activeBusiness?.id]);

    const load = useCallback(async () => {
        if (!activeBusiness) return;
        const res = await fetch(`/api/ai/status?business_id=${activeBusiness.id}`);
        if (res.ok) setStatus(await res.json());
    }, [activeBusiness]);
    useEffect(() => { load(); }, [load]);

    const sales = form.sales;
    const setSales = (patch: Partial<AiSettings["sales"]>) => setForm(f => ({ ...f, sales: { ...f.sales, ...patch } }));

    const save = async (next: AiSettings = form) => {
        if (!activeBusiness) return;
        setSaving(true);
        try {
            const { data: fresh, error: readError } = await supabase.from("businesses").select("theme_config").eq("id", activeBusiness.id).single();
            if (readError) throw readError;
            const theme_config = { ...(fresh?.theme_config || {}), ai: next };
            const { data, error } = await supabase.from("businesses").update({ theme_config }).eq("id", activeBusiness.id).select("id");
            if (error) throw error;
            if (!data?.length) throw new Error("RLS_BLOCKED");
            activeBusiness.theme_config = theme_config;
            setForm(next);
            toast.success("اتحفظ. بيشتغل خلال 3 دقايق.");
        } catch (e) {
            console.error(e);
            toast.error((e as Error).message === "RLS_BLOCKED" ? "مش مسموحلك تعدّل الإعدادات (لازم تكون الأونر)." : "ماتحفظش، جرّب تاني.");
        } finally {
            setSaving(false);
        }
    };
    // The switches save at once: turning the AI off must not wait for a button.
    const toggle = (patch: Partial<AiSettings>, salesPatch?: Partial<AiSettings["sales"]>) =>
        save({ ...form, ...patch, sales: { ...form.sales, ...(salesPatch || {}) } });

    const resume = async (phone: string) => {
        if (!activeBusiness) return;
        const res = await fetch("/api/ai/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: activeBusiness.id, phone, action: "resume" }) });
        if (res.ok) { toast.success("الـ AI رجع للشات ده."); load(); } else toast.error("ماتنفذش.");
    };
    const [pausePhone, setPausePhone] = useState("");
    const pause = async () => {
        if (!activeBusiness || !pausePhone.trim()) return;
        const res = await fetch("/api/ai/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: activeBusiness.id, phone: pausePhone.trim(), action: "pause", hours: 24 * 30 }) });
        if (res.ok) { toast.success("الـ AI مش هيرد على الرقم ده 30 يوم."); setPausePhone(""); load(); } else toast.error("ماتنفذش.");
    };

    return (
        <div className="space-y-4" dir="rtl">
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2"><Bot className="h-5 w-5" /> الذكاء الاصطناعي</CardTitle>
                    <CardDescription>بيشتغل من خلال OpenRouter. كل حاجة هنا مقفولة لحد ما تفتحها، ولو الـ AI وقع أو مارَدّش الأوردر بيكمل عادي والمودريتور بياخده.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                    {status && !status.configured && (
                        <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">مفتاح OpenRouter مش متسجل على السيرفر. ضيفه في Netlify باسم OPENROUTER_API_KEY واعمل deploy، وبعدها الـ AI يشتغل.</p>
                    )}
                    <div className="max-w-md space-y-1">
                        <Label>لو الموديل المختار وقع أو اتأخر (المجاني بيحصله كده)</Label>
                        <Select value={form.fallback_model || "none"} onValueChange={v => save({ ...form, fallback_model: v === "none" ? "" : v })}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                                {AI_MODELS.filter(m => !m.free).map(m => <SelectItem key={m.id} value={m.id}>يرد بداله {m.label}</SelectItem>)}
                                <SelectItem value="none">ولا حاجة: يسيبه للمودريتور</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    {[form.check_model, sales.model].some(isFreeModel) && (
                        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
                            الموديلات المجانية: لحد 1000 طلب في اليوم، أبطأ، وساعات بتقع (وساعتها البديل اللي فوق بيرد). والشركات اللي بتشغّلها ممكن تستخدم الكلام اللي بيتبعتلها (أسماء وعناوين العملاء) في التدريب.
                        </p>
                    )}
                    {status && (
                        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 text-sm">
                            <Stat label="صرف النهارده" value={usd(status.spend.today)} />
                            <Stat label="آخر 7 أيام" value={usd(status.spend.d7)} />
                            <Stat label="آخر 30 يوم" value={usd(status.spend.d30)} />
                            <Stat label="ردود البائع (أسبوع)" value={String(status.week.sales_replies)} />
                            <Stat label="أوردرات عملها الـ AI (أسبوع)" value={String(status.week.orders_created)} />
                            <Stat label="اتأكدت بعد تكملة العنوان" value={String(status.week.confirmed_after_address)} />
                        </div>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <div className="flex items-center justify-between gap-4">
                        <CardTitle>مراجعة العنوان والمحافظة</CardTitle>
                        <Switch checked={form.address_check} disabled={saving} onCheckedChange={v => toggle({ address_check: v })} />
                    </div>
                    <CardDescription>
                        لما العميل يدوس «تأكيد» على الواتساب، الـ AI يقرا العنوان: فيه المنطقة ورقم العمارة والدور، أو علامة مميزة لو مفيش رقم؟
                        لو ناقص يسأل العميل عن الناقص بالظبط، ويكمّل العنوان في الأوردر من رده، ويأكد الأوردر لوحده لو مفيش حاجة تانية محتاجة مودريتور.
                        ولو المحافظة غلط يصلحها، ولو سعر الشحن مختلف يسيب ملاحظة للمودريتور من غير ما يغيّر المبلغ.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="max-w-sm space-y-1">
                        <Label>الموديل</Label>
                        <Select value={form.check_model} onValueChange={v => setForm(f => ({ ...f, check_model: v }))}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{AI_MODELS.map(m => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <div className="flex items-center justify-between gap-4">
                        <CardTitle>البائع الذكي على الواتساب</CardTitle>
                        <Switch checked={sales.enabled} disabled={saving} onCheckedChange={v => toggle({}, { enabled: v })} />
                    </div>
                    <CardDescription>
                        بيرد على الشاتات اللي محدش رد عليها: يفهم العميل عايز إيه، يرشح ويبعت صور المنتجات، يعرض حاجة واحدة تكمّل الطلب، ويعمل الأوردر بعد ما العميل يوافق على الملخص.
                        الشكاوى والتعديلات والإلغاء والمرتجعات بيحولها لزميلة. أول ما مودريتور يكتب في شات، الـ AI بيبعد عنه.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="space-y-1">
                            <Label>الموديل</Label>
                            <Select value={sales.model} onValueChange={v => setSales({ model: v })}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>{AI_MODELS.map(m => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <NumberField label="يرد لو محدش رد خلال (دقيقة)" value={sales.delay_minutes} min={1} onChange={v => setSales({ delay_minutes: v })} />
                        <NumberField label="يبعد عن الشات بعد رد المودريتور (ساعة)" value={sales.moderator_pause_hours} min={0} onChange={v => setSales({ moderator_pause_hours: v })} />
                        <NumberField label="أقصى ردود للشات في اليوم" value={sales.max_replies_per_day} min={1} onChange={v => setSales({ max_replies_per_day: v })} />
                    </div>
                    <div className="flex items-center gap-3">
                        <Switch id="ai-can-order" checked={sales.can_create_orders} onCheckedChange={v => setSales({ can_create_orders: v })} />
                        <Label htmlFor="ai-can-order">يعمل الأوردر بنفسه ويأكده في الشات (لو مقفولة: ياخد البيانات ويحوّل لمودريتور)</Label>
                    </div>
                    <div className="space-y-1">
                        <Label>تعليماتك للبائع</Label>
                        <Textarea rows={7} value={sales.instructions} onChange={e => setSales({ instructions: e.target.value })}
                            placeholder={"مثال:\n- اتكلمي بأسلوب أنثوي ودود، وقولي «يا قمر» للبنات.\n- ركزي على منتجات المطبخ والهدايا.\n- لو العميل طلب خصم: مفيش خصومات، بس الشحن عند الاستلام والمعاينة قبل الاستلام.\n- ماتوعديش بميعاد توصيل محدد."} />
                    </div>
                    <div className="space-y-1">
                        <Label>معلومات يعرفها (سياسات، أسئلة متكررة، تفاصيل منتجات)</Label>
                        <Textarea rows={6} value={sales.knowledge} onChange={e => setSales({ knowledge: e.target.value })}
                            placeholder={"مثال:\n- التوصيل للقاهرة والجيزة 2-3 أيام، والمحافظات 3-5 أيام.\n- الأطقم الصيني مش بتتحط في الميكروويف.\n- مواعيد خدمة العملاء: 10 الصبح لـ 10 بالليل."} />
                        <p className="text-xs text-muted-foreground">الكتالوج (الأسماء والأسعار والمخزون والصور) بيقراه لوحده من المنتجات، مش محتاج تكتبه.</p>
                    </div>
                </CardContent>
                <CardFooter>
                    <Button onClick={() => save()} disabled={saving}>
                        {saving && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}
                        حفظ الإعدادات
                    </Button>
                </CardFooter>
            </Card>

            <TryIt settings={sales} businessId={activeBusiness?.id || ""} />

            {status && (
                <Card>
                    <CardHeader>
                        <CardTitle>اللي عمله الـ AI</CardTitle>
                        <CardDescription>آخر 40 مرة اشتغل فيها، وتكلفة كل مرة. الشاتات اللي الـ AI مبعد عنها تحت.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label>الشاتات اللي الـ AI مش بيرد عليها دلوقتي</Label>
                            <div className="flex gap-2 max-w-md">
                                <Input placeholder="رقم عميل يتوقف الـ AI عنده (01…)" value={pausePhone} onChange={e => setPausePhone(e.target.value)} />
                                <Button variant="outline" onClick={pause}>وقّف</Button>
                            </div>
                            {status.paused.length ? (
                                <ul className="divide-y rounded-md border text-sm">
                                    {status.paused.map(p => (
                                        <li key={p.customer_phone} className="flex items-center justify-between gap-2 p-2">
                                            <span><b dir="ltr">{p.customer_phone}</b> · {p.pause_reason || "متوقف"} · لحد {when(p.paused_until)}</span>
                                            <Button size="sm" variant="ghost" onClick={() => resume(p.customer_phone)}><RotateCcw className="ml-1 h-3 w-3" />رجّع الـ AI</Button>
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className="text-sm text-muted-foreground">مفيش.</p>}
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead><tr className="text-muted-foreground text-right"><th className="p-2">الوقت</th><th className="p-2">النوع</th><th className="p-2">العميل</th><th className="p-2">عمل إيه</th><th className="p-2">التكلفة</th></tr></thead>
                                <tbody>
                                    {status.latest.map(r => (
                                        <tr key={r.id} className={`border-t ${r.ok ? "" : "bg-red-50"}`}>
                                            <td className="p-2 whitespace-nowrap">{when(r.created_at)}</td>
                                            <td className="p-2 whitespace-nowrap">{KIND[r.kind] || r.kind}</td>
                                            <td className="p-2 whitespace-nowrap" dir="ltr">{r.customer_phone || "—"}</td>
                                            <td className="p-2">{r.ok ? r.summary : `فشل: ${r.error}`}</td>
                                            <td className="p-2 whitespace-nowrap">{usd(Number(r.cost) || 0)}</td>
                                        </tr>
                                    ))}
                                    {!status.latest.length && <tr><td colSpan={5} className="p-2 text-muted-foreground">لسه مشتغلش.</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}

function Stat({ label, value }: { label: string; value: string }) {
    return <div className="rounded-md border p-3"><div className="text-muted-foreground text-xs">{label}</div><div className="text-lg font-semibold">{value}</div></div>;
}

function NumberField({ label, value, min, onChange }: { label: string; value: number; min: number; onChange: (v: number) => void }) {
    return (
        <div className="space-y-1">
            <Label>{label}</Label>
            <Input type="number" inputMode="numeric" min={min} value={value} onChange={e => onChange(Math.max(min, Number(e.target.value) || 0))} />
        </div>
    );
}

/** The owner plays the customer; the settings as typed, nothing sent, no order made. */
function TryIt({ settings, businessId }: { settings: AiSettings["sales"]; businessId: string }) {
    const [chat, setChat] = useState<{ role: "user" | "assistant"; content: string; note?: string }[]>([]);
    const [text, setText] = useState("");
    const [busy, setBusy] = useState(false);
    const end = useRef<HTMLDivElement>(null);
    useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [chat]);

    const send = async () => {
        const said = text.trim();
        if (!said || busy || !businessId) return;
        const next = [...chat, { role: "user" as const, content: said }];
        setChat(next); setText(""); setBusy(true);
        try {
            const res = await fetch("/api/ai/test", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ business_id: businessId, conversation: next.map(({ role, content }) => ({ role, content })), settings }),
            });
            const r = await res.json();
            if (!res.ok || r.error) { toast.error(r.error || "ماردّش."); return; }
            const note = [...(r.actions || []), r.handoff ? `🙋 اتحوّل لزميلة: ${r.handoff}` : "", `💵 ${usd(Number(r.cost) || 0)}`].filter(Boolean).join(" · ");
            setChat([...next, { role: "assistant", content: r.reply || "(ماردّش)", note }]);
        } finally { setBusy(false); }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle>جرّب البائع</CardTitle>
                <CardDescription>اكتب كأنك عميل. بيرد بالتعليمات اللي فوق حتى لو لسه ماحفظتهاش. مفيش رسايل بتتبعت لحد ومفيش أوردرات بتتعمل.</CardDescription>
            </CardHeader>
            <CardContent>
                <div className="h-80 overflow-y-auto rounded-md border bg-muted/30 p-3 space-y-2">
                    {!chat.length && <p className="text-sm text-muted-foreground">مثلاً: «عايزة هدية لماما بـ 500 جنيه»</p>}
                    {chat.map((m, i) => (
                        <div key={i} className={`flex ${m.role === "user" ? "justify-start" : "justify-end"}`}>
                            <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${m.role === "user" ? "bg-white border" : "bg-green-100"}`}>
                                {m.content}
                                {m.note && <div className="mt-1 text-[11px] text-muted-foreground">{m.note}</div>}
                            </div>
                        </div>
                    ))}
                    {busy && <div className="flex justify-end"><Loader2 className="h-4 w-4 animate-spin" /></div>}
                    <div ref={end} />
                </div>
            </CardContent>
            <CardFooter className="gap-2">
                <Input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter") send(); }} placeholder="رسالة العميل…" disabled={busy} />
                <Button onClick={send} disabled={busy || !text.trim()}><Send className="h-4 w-4" /></Button>
                <Button variant="ghost" onClick={() => setChat([])} disabled={busy}>من الأول</Button>
            </CardFooter>
        </Card>
    );
}
