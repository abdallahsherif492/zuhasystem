"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { teamName } from "@/lib/team-names";
import type { WhatsAppSettings, WorkloadAlerts } from "@/lib/whatsapp/settings";

/**
 * Settings → WhatsApp → «فريق الشحن» → «تنبيهات ضغط الشغل»
 * (lib/whatsapp/workload-alerts.ts): when confirmations or chats pile up, the
 * moderators on shift get a WhatsApp telling them what to do now. Shows the
 * thresholds, how the work stands right now with them, and the last ones sent.
 */

type Now = {
    workload: { late: number; oldestHours: number; unanswered: number; longestMinutes: number };
    lines: string[];
    sent: { id: string; at: string; member: string; late: number; unanswered: number; failed: boolean }[];
};

const when = (iso: string) => new Date(iso).toLocaleString("ar-EG", { weekday: "short", hour: "numeric", minute: "2-digit" });

function NumberField({ label, hint, value, min, max, disabled, onChange }: {
    label: string; hint?: string; value: number; min: number; max: number; disabled: boolean; onChange: (n: number) => void;
}) {
    return (
        <label className="space-y-1.5">
            <span className="block text-sm font-medium">{label}</span>
            <Input type="number" min={min} max={max} value={value} disabled={disabled} className="h-10 w-28 tabular-nums"
                onChange={e => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} />
            {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
        </label>
    );
}

export function WorkloadAlertsSettings({ businessId, value, team, onChange, onSave, saving, manager }: {
    businessId: string; value: WorkloadAlerts; team: WhatsAppSettings["team_alerts"];
    onChange: (v: WorkloadAlerts) => void; onSave: () => void; saving: boolean; manager: boolean;
}) {
    const [now, setNow] = useState<Now | null>(null);
    const [loading, setLoading] = useState(false);
    const [sending, setSending] = useState(false);
    const set = (patch: Partial<WorkloadAlerts>) => onChange({ ...value, ...patch });

    const load = useCallback(async (s: WorkloadAlerts) => {
        setLoading(true);
        try {
            const res = await fetch(`/api/whatsapp/workload?business_id=${businessId}&settings=${encodeURIComponent(JSON.stringify(s))}`);
            const body = await res.json();
            if (!res.ok) throw new Error(body.error || "حصلت مشكلة");
            setNow(body as Now);
        } catch (e) {
            toast.error(`ماقدرناش نشوف الشغل دلوقتي: ${(e as Error).message}`);
        } finally { setLoading(false); }
    }, [businessId]);

    // The thresholds change what counts as late: look again a moment after they stop changing.
    const key = `${value.late_hours}|${value.min_late}|${value.unanswered_minutes}|${value.min_unanswered}`;
    useEffect(() => {
        const t = setTimeout(() => load(value), 500);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, load]);

    const sendNow = async () => {
        setSending(true);
        try {
            const res = await fetch("/api/whatsapp/workload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId }) });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error || "حصلت مشكلة");
            if (body.sent?.length) toast.success(`اتبعت لـ ${body.sent.map(teamName).join("، ")}`);
            else toast.message(body.skipped === "nothing late" ? "مفيش شغل متأخر فوق الحدود دي، ماتبعتش حاجة."
                : body.skipped === "nobody on shift" ? "مفيش مودريتور في الشيفت دلوقتي، ماتبعتش حاجة."
                : body.skipped === "no WhatsApp account" ? "الواتساب مش متربط." : "ماوصلتش لحد. شوف الأرقام في «مين يستلم؟».");
            load(value);
        } catch (e) {
            toast.error((e as Error).message);
        } finally { setSending(false); }
    };

    const ready = team.members.filter(m => m.on && m.phone.replace(/\D/g, "").length >= 10).length;
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    const sentToday = new Set((now?.sent || []).filter(s => new Date(s.at).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === today).map(s => s.at.slice(0, 16))).size;
    const w = now?.workload;
    const lateHit = !!w && w.late >= value.min_late, chatHit = !!w && w.unanswered >= value.min_unanswered;

    return (
        <section className="space-y-5 rounded-2xl border bg-card p-5">
            <label className="flex items-start justify-between gap-4">
                <span>
                    <span className="flex items-center gap-2 text-lg font-bold"><BellRing className="h-5 w-5 text-amber-500" />تنبيهات ضغط الشغل</span>
                    <span className="mt-1 block text-sm text-muted-foreground">
                        كل ساعة السيستم بيبص على الشغل. لو فيه أوردرات متأخرة في التأكيد أو عملاء مستنيين رد على الواتساب، المودريتورز اللي في الشيفت بتوصلهم رسالة بالمطلوب دلوقتي.
                        بتتبعت لنفس الناس المفعّلين في «مين يستلم؟» تحت، ولو مفيش حاجة متأخرة مابيتبعتش حاجة.
                    </span>
                </span>
                <Switch checked={value.enabled} onCheckedChange={v => set({ enabled: v })} disabled={!manager} />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
                <div className={cn("rounded-xl border p-4", lateHit ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40" : "bg-muted/30")}>
                    <p className="text-sm text-muted-foreground">📞 مستنيين تأكيد من أكتر من {value.late_hours} ساعة ومحتاجين مكالمة</p>
                    <p className={cn("mt-1 text-3xl font-bold tabular-nums", lateHit && "text-red-700 dark:text-red-300")}>{w ? w.late : "…"}</p>
                    <p className="text-xs text-muted-foreground">{w && w.late ? `أقدمهم من ${Math.round(w.oldestHours)} ساعة` : " "}{lateHit ? " · هيتبعت عنهم" : ""}</p>
                </div>
                <div className={cn("rounded-xl border p-4", chatHit ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40" : "bg-muted/30")}>
                    <p className="text-sm text-muted-foreground">💬 عملاء مستنيين رد من أكتر من {value.unanswered_minutes} دقيقة</p>
                    <p className={cn("mt-1 text-3xl font-bold tabular-nums", chatHit && "text-red-700 dark:text-red-300")}>{w ? w.unanswered : "…"}</p>
                    <p className="text-xs text-muted-foreground">{w && w.unanswered ? `أقدمهم من ${Math.round(w.longestMinutes)} دقيقة` : " "}{chatHit ? " · هيتبعت عنهم" : ""}</p>
                </div>
            </div>

            <div className="rounded-xl border border-dashed p-4">
                <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">لو اتبعت دلوقتي، الرسالة هتقول:</p>
                    <Button variant="ghost" size="sm" onClick={() => load(value)} disabled={loading} aria-label="حدّث">
                        <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
                    </Button>
                </div>
                {now?.lines.length ? (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-7">{`🔔 تنبيه شغل يا (اسم المودريتور)\n\nفيه شغل متأخر محتاج يتعمل دلوقتي:\n${now.lines.join("\n")}\n\nبرجاء البدء فيه على طول 🙏`}</p>
                ) : (
                    <p className="mt-2 text-sm text-muted-foreground">{now ? "مفيش حاجة فوق الحدود دي دلوقتي، فمش هيتبعت حاجة 👌" : "بنشوف…"}</p>
                )}
            </div>

            <div className="space-y-3">
                <p className="text-sm font-semibold">إمتى تتبعت؟</p>
                <div className="flex flex-wrap gap-x-6 gap-y-4">
                    <NumberField label="الأوردر متأخر بعد (ساعات)" value={value.late_hours} min={1} max={48} disabled={!manager} onChange={n => set({ late_hours: n })} />
                    <NumberField label="من كام أوردر متأخر" value={value.min_late} min={1} max={500} disabled={!manager} onChange={n => set({ min_late: n })} />
                    <NumberField label="العميل مستني رد بعد (دقايق)" value={value.unanswered_minutes} min={5} max={600} disabled={!manager} onChange={n => set({ unanswered_minutes: n })} />
                    <NumberField label="من كام عميل مستني" value={value.min_unanswered} min={1} max={500} disabled={!manager} onChange={n => set({ min_unanswered: n })} />
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-4 border-t pt-3">
                    <NumberField label="أقصى عدد في اليوم" hint="لكل مودريتور" value={value.max_per_day} min={1} max={10} disabled={!manager} onChange={n => set({ max_per_day: n })} />
                    <NumberField label="بين كل تنبيه والتاني (ساعات)" hint="عشان ييجوا في أوقات مختلفة" value={value.gap_hours} min={1} max={8} disabled={!manager} onChange={n => set({ gap_hours: n })} />
                </div>
                <p className="text-xs text-muted-foreground">
                    الأوردرات اللي ليها ميعاد اتصال لسه ماجاش مش بتتحسب. لو المودريتور كتب على رقم الشركة في آخر 24 ساعة (زي «جاهز» أول الشيفت) الرسالة ببلاش،
                    غير كده بتتبعت كقالب «team_workload_alert» (حوالي 0.2 جنيه)، ولازم يكون متقدّم ومتوافق عليه من «القوالب».
                </p>
                {value.enabled && ready === 0 && <p className="text-sm font-medium text-amber-700">مفيش حد مفعّل برقمه في «مين يستلم؟»: مش هيتبعت لحد.</p>}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
                {manager && (
                    <Button variant="outline" onClick={sendNow} disabled={sending || !ready}>
                        {sending ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}ابعت دلوقتي
                    </Button>
                )}
                <Button onClick={onSave} disabled={!manager || saving}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}احفظ</Button>
            </div>

            {now && now.sent.length > 0 && (
                <div className="space-y-2 border-t pt-4">
                    <p className="text-sm font-semibold">آخر اللي اتبعت <span className="font-normal text-muted-foreground">(النهارده {sentToday} من {value.max_per_day})</span></p>
                    <ul className="divide-y rounded-xl border text-sm">
                        {now.sent.slice(0, 12).map(s => (
                            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                                <span>لـ {teamName(s.member)}{s.failed && <span className="ms-2 text-xs font-medium text-red-600">ماوصلتش</span>}</span>
                                <span className="text-muted-foreground">📞 {s.late} · 💬 {s.unanswered}</span>
                                <span className="text-xs text-muted-foreground">{when(s.at)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}
