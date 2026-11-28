"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
    ArrowLeftRight, Ban, BookOpen, CirclePause, Clapperboard, History, LayoutTemplate, Lightbulb, Link2, ListChecks, Loader2,
    MessageCircle, PackageX, PhoneCall, Play, RefreshCw, RotateCcw, Settings2, Tag, Timer, TrendingDown, TrendingUp, Undo2, Users, X, type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { DEFAULT_SETTINGS, settingsOf, type EngineResult, type EngineSettings, type FollowUp, type Level } from "@/lib/ads/engine";
import { applyTodo, closeTodo, loadRuns, loadTodos, runAndSave, type RunRow, type SavedEntity, type TodoRow } from "@/lib/ads/engine-data";
import { MetaConnection, type MetaStatus } from "./meta-connection";

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export const egp = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${Math.round(v).toLocaleString("en")} ج`);
export const rate = (v: number | null | undefined, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);
export const pctv = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(d)}%`);
export const num = (v: number | null | undefined, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("en", { maximumFractionDigits: d, minimumFractionDigits: d }));
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
export const daysBack = (n: number) => iso(Date.parse(`${today()}T12:00:00Z`) - (n - 1) * 86_400_000);
const when = (v: string) => new Date(v).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });

const ACTION: Record<string, { icon: LucideIcon; label: string }> = {
    scale: { icon: TrendingUp, label: "زوّد الميزانية" },
    revert: { icon: RotateCcw, label: "رجّع الميزانية" },
    reduce: { icon: TrendingDown, label: "نزّل الميزانية" },
    pause: { icon: CirclePause, label: "وقّف" },
    shift: { icon: ArrowLeftRight, label: "انقل الميزانية" },
    refresh: { icon: RefreshCw, label: "كرييتف جديد" },
    new_hook: { icon: Clapperboard, label: "هوك جديد" },
    hold: { icon: Timer, label: "الفيديو" },
    new_angle: { icon: Lightbulb, label: "أنجل جديد" },
    broaden: { icon: Users, label: "الجمهور" },
    fix_landing: { icon: LayoutTemplate, label: "صفحة المنتج" },
    reply: { icon: MessageCircle, label: "الرد على الرسايل" },
    kill_product: { icon: Ban, label: "المنتج نفسه" },
    price: { icon: Tag, label: "السعر" },
    confirm_flow: { icon: PhoneCall, label: "التأكيد" },
    quality: { icon: PackageX, label: "المرتجع" },
    quality_ad: { icon: PackageX, label: "جودة الأوردرات" },
    tracking: { icon: Link2, label: "ربط الأوردرات" },
};
export const VERDICT: Record<SavedEntity["verdict"], { label: string; cls: string }> = {
    winner: { label: "كسبان", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
    good: { label: "كويس", cls: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300" },
    thin: { label: "على الحافة", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
    losing: { label: "خسران", cls: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
    learning: { label: "بيتعلم", cls: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
    "no-data": { label: "مش مربوط بمنتج", cls: "bg-muted text-muted-foreground" },
    paused: { label: "واقف", cls: "bg-muted text-muted-foreground" },
};

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

type Field = { key: keyof EngineSettings; label: string; unit: string; scale?: number; help?: string };
const SETTING_GROUPS: { title: string; fields: Field[] }[] = [
    { title: "التكاليف", fields: [
        { key: "vat", label: "ضريبة ميتا", unit: "%", scale: 100 },
        { key: "packagingPerOrder", label: "تغليف الأوردر", unit: "ج", help: "اللي مش متسجل على الأوردر" },
        { key: "collectionFeePct", label: "عمولة التحصيل", unit: "%", help: "نسبة شركة الشحن من المبلغ" },
        { key: "returnLossFallback", label: "خسارة المرتجع لو مش متسجلة", unit: "ج" },
    ] },
    { title: "الربح والحكم", fields: [
        { key: "safety", label: "هامش الأمان", unit: "%", scale: 100, help: "الهدف = أقصى تكلفة × (1 − ده)" },
        { key: "judgeAfter", label: "يحكم بعد صرف", unit: "× الهدف" },
        { key: "learningDays", label: "أيام التعلم", unit: "يوم" },
        { key: "halfLifeDays", label: "اليوم ده عمره كام يبقى نص الوزن", unit: "يوم" },
        { key: "recentDays", label: "آخر كام يوم", unit: "يوم" },
    ] },
    { title: "الميزانية", fields: [
        { key: "scaleStep", label: "زيادة عادية", unit: "%", scale: 100 },
        { key: "bigScaleStep", label: "زيادة كبيرة", unit: "%", scale: 100 },
        { key: "cutStep", label: "تخفيض", unit: "%", scale: 100 },
        { key: "budgetCooldownHours", label: "متلمسش الميزانية تاني قبل", unit: "ساعة" },
        { key: "curveMinDays", label: "أيام لحساب الميزانية المثالية", unit: "يوم" },
    ] },
    { title: "الكرييتف", fields: [
        { key: "fatigueFrequency", label: "فريكونسي الحرق", unit: "مرة" },
        { key: "ctrFloor", label: "أقل CTR", unit: "%" },
        { key: "ctrGood", label: "CTR كويس", unit: "%" },
        { key: "hookFloor", label: "أقل Hook rate", unit: "%" },
        { key: "holdFloor", label: "أقل Hold rate", unit: "%" },
        { key: "cvrFloor", label: "أقل تحويل للموقع", unit: "%" },
    ] },
    { title: "المنتج", fields: [
        { key: "minConfirm", label: "أقل تأكيد", unit: "%" },
        { key: "minDeliver", label: "أقل تسليم", unit: "%" },
        { key: "qualityGapPts", label: "إعلان تسليمه أقل من المنتج بـ", unit: "نقطة" },
        { key: "priorStrength", label: "وزن نسب المتجر على المنتج", unit: "أوردر" },
        { key: "entityPriorStrength", label: "وزن نسب المنتج على الإعلان", unit: "أوردر" },
    ] },
];

function SettingsDialog({ open, onOpenChange, value, onSave }: { open: boolean; onOpenChange: (v: boolean) => void; value: EngineSettings; onSave: (s: EngineSettings) => void }) {
    const [draft, setDraft] = useState<Record<string, string>>({});
    useEffect(() => {
        if (!open) return;
        const d: Record<string, string> = {};
        for (const g of SETTING_GROUPS) for (const f of g.fields) d[f.key] = String(+(Number(value[f.key]) * (f.scale || 1)).toFixed(4));
        setDraft(d);
    }, [open, value]);
    const save = () => {
        const s = { ...value };
        for (const g of SETTING_GROUPS) for (const f of g.fields) {
            const n = Number(draft[f.key]);
            if (Number.isFinite(n) && n >= 0) (s[f.key] as number) = n / (f.scale || 1);
        }
        onSave(s);
    };
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto" dir="rtl">
                <DialogHeader>
                    <DialogTitle>إعدادات التحليل</DialogTitle>
                    <DialogDescription>بتتحفظ مع التحليل وبتفضل للي بعده.</DialogDescription>
                </DialogHeader>
                <div className="space-y-5">
                    {SETTING_GROUPS.map(g => (
                        <section key={g.title}>
                            <h4 className="text-sm font-semibold mb-2">{g.title}</h4>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                {g.fields.map(f => (
                                    <div key={f.key} className="space-y-1">
                                        <Label htmlFor={`s-${f.key}`} className="text-xs">{f.label}</Label>
                                        <div className="flex items-center gap-2">
                                            <Input id={`s-${f.key}`} dir="ltr" inputMode="decimal" className="h-8" value={draft[f.key] ?? ""} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />
                                            <span className="text-xs text-muted-foreground whitespace-nowrap">{f.unit}</span>
                                        </div>
                                        {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
                                    </div>
                                ))}
                            </div>
                        </section>
                    ))}
                </div>
                <DialogFooter className="gap-2">
                    <Button variant="ghost" onClick={() => setDraft(Object.fromEntries(SETTING_GROUPS.flatMap(g => g.fields.map(f => [f.key, String(+(Number(DEFAULT_SETTINGS[f.key]) * (f.scale || 1)).toFixed(4))])))) }>رجّع الافتراضي</Button>
                    <Button onClick={save}><Play className="h-4 w-4" /> احفظ وشغّل</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

export function PeriodPicker({ from, to, onChange }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void }) {
    const presets = [7, 14, 30, 60, 90];
    const active = presets.find(n => from === daysBack(n) && to === today());
    return (
        <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border p-0.5">
                {presets.map(n => (
                    <button key={n} type="button" onClick={() => onChange({ from: daysBack(n), to: today() })}
                        className={cn("px-2.5 py-1 text-xs rounded-sm", active === n ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                        {n} يوم
                    </button>
                ))}
            </div>
            <div className="flex items-center gap-1 text-xs" dir="ltr">
                <Input type="date" className="h-8 w-[9.5rem]" value={from} max={to} onChange={e => e.target.value && onChange({ from: e.target.value, to })} />
                <span>→</span>
                <Input type="date" className="h-8 w-[9.5rem]" value={to} min={from} max={today()} onChange={e => e.target.value && onChange({ from, to: e.target.value })} />
            </div>
        </div>
    );
}

export function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" }) {
    return (
        <div className="rounded-lg border p-3 min-w-0">
            <p className="text-xs text-muted-foreground truncate">{label}</p>
            <p className={cn("text-lg xl:text-xl font-bold tabular-nums mt-0.5 whitespace-nowrap", tone === "good" && "text-emerald-600 dark:text-emerald-400", tone === "bad" && "text-red-600 dark:text-red-400")}>{value}</p>
            {sub && <p className="text-[11px] text-muted-foreground mt-0.5 truncate">{sub}</p>}
        </div>
    );
}

type CloseFn = (t: TodoRow, status: "done" | "dismissed" | "open", note: string | null) => Promise<void>;
const APPLIABLE = ["scale", "reduce", "revert", "pause", "shift"];
const GROUPS: { title: string; actions: string[] }[] = [
    { title: "الميزانيات", actions: ["revert", "scale", "reduce", "pause", "shift"] },
    { title: "الكرييتف والجمهور", actions: ["refresh", "new_hook", "hold", "new_angle", "broaden", "fix_landing", "reply", "quality_ad"] },
    { title: "المنتجات", actions: ["kill_product", "price", "confirm_flow", "quality"] },
    { title: "الإعداد", actions: ["tracking"] },
];

/** One to-do as a quiet row: what to do, the number when there is one, the reason on demand, and the buttons. */
function TodoLine({ t, current, canApply, onClose, onApply }: { t: TodoRow; current: number | null; canApply: boolean; onClose: CloseFn; onApply: (t: TodoRow) => void }) {
    const [open, setOpen] = useState(false);
    const [noteOpen, setNoteOpen] = useState(false);
    const [note, setNote] = useState("");
    const a = ACTION[t.action] || { icon: ListChecks, label: t.action };
    const Icon = a.icon;
    const budget = ["scale", "reduce", "revert"].includes(t.action) && t.value !== null;
    const up = t.action === "scale";
    const appliable = canApply && t.status === "open" && APPLIABLE.includes(t.action);
    return (
        <li className={cn("group px-4 py-3", t.status !== "open" && "opacity-60")}>
            <div className="flex items-start gap-3">
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><Icon className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {t.priority === 1 && t.status === "open" && <span className="h-1.5 w-1.5 rounded-full bg-red-500" title="عاجل" />}
                        <p className="font-medium leading-snug">{t.title}</p>
                        {budget && (
                            <span className={cn("rounded-full px-2 py-0.5 text-xs tabular-nums", up ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-muted text-foreground/80")}>
                                {current !== null ? `${num(current)} ← ` : ""}{num(t.value)} ج
                            </span>
                        )}
                    </div>
                    <button type="button" onClick={() => setOpen(v => !v)} className="mt-1 block w-full text-start text-sm text-muted-foreground">
                        <span className={cn(!open && "line-clamp-1")}>{t.detail}</span>
                    </button>
                    {(t.status !== "open" || t.note || (t.status === "open" && !t.still_recommended)) && (
                        <p className="mt-1 text-xs text-muted-foreground">
                            {t.status === "open" && !t.still_recommended && "آخر تحليل مطلبهاش تاني · "}
                            {t.status !== "open" && `${t.status === "done" ? "اتعملت" : "اتجاهلت"}${t.done_by ? ` · ${t.done_by.split("@")[0]}` : ""}${t.done_at ? ` · ${when(t.done_at)}` : ""}`}
                            {t.note && ` · ${t.note}`}
                        </p>
                    )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {t.status === "open" ? (
                        <>
                            {appliable
                                ? <Button size="sm" onClick={() => onApply(t)}>وافق ونفّذ</Button>
                                : <Button size="sm" variant="outline" onClick={() => setNoteOpen(true)}>تمّ</Button>}
                            {appliable && <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setNoteOpen(true)} title="عملتها بنفسي">يدوي</Button>}
                            <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" onClick={() => onClose(t, "dismissed", null)} title="تجاهل" aria-label="تجاهل"><X className="h-4 w-4" /></Button>
                        </>
                    ) : (
                        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => onClose(t, "open", null)}><Undo2 className="h-4 w-4" /> رجّعها</Button>
                    )}
                </div>
            </div>
            <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
                <DialogContent dir="rtl">
                    <DialogHeader>
                        <DialogTitle>عملتها بنفسك</DialogTitle>
                        <DialogDescription>{t.title}</DialogDescription>
                    </DialogHeader>
                    <Textarea placeholder="ملاحظة (اختياري): مثلاً خليتها 450 بدل 500" value={note} onChange={e => setNote(e.target.value)} />
                    <DialogFooter><Button onClick={() => { setNoteOpen(false); onClose(t, "done", note.trim() || null); }}>تمام</Button></DialogFooter>
                </DialogContent>
            </Dialog>
        </li>
    );
}

const FOLLOW: Record<FollowUp["status"], { label: string; cls: string }> = {
    early: { label: "لسه بدري", cls: "bg-muted text-muted-foreground" },
    good: { label: "ماشية كويس", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" },
    worse: { label: "الأوردر غلي", cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" },
    losing: { label: "بتخسّر", cls: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300" },
};

/** How each budget change has gone since it was made. */
function FollowUps({ items }: { items: FollowUp[] }) {
    if (!items.length) return null;
    return (
        <section className="space-y-2">
            <h3 className="text-sm font-semibold">متابعة الميزانيات اللي اتغيّرت</h3>
            <ul className="divide-y rounded-xl border bg-card">
                {items.map(f => (
                    <li key={`${f.targetId}-${f.at}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                        <span className="min-w-0 flex-1 truncate font-medium" title={f.name}>{f.name}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">{f.from !== null ? `${num(f.from)} ← ` : ""}{f.to !== null ? `${num(f.to)} ج` : ACTION[f.action]?.label} · {when(f.at)}</span>
                        <span className="text-xs tabular-nums">الأوردر {egp(f.cpoBefore)} ← {egp(f.cpoAfter)}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{num(f.ordersPerDayBefore, 1)} ← {num(f.ordersPerDayAfter, 1)} أوردر/يوم</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-xs", FOLLOW[f.status].cls)}>{FOLLOW[f.status].label}</span>
                    </li>
                ))}
            </ul>
        </section>
    );
}

export function ProductsTable({ products, onPick }: { products: EngineResult["products"]; onPick?: (id: string) => void }) {
    if (!products.length) return <p className="text-sm text-muted-foreground py-6 text-center">مفيش منتجات عليها صرف أو أوردرات في الفترة دي.</p>;
    return (
        <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:text-start [&>th]:whitespace-nowrap">
                        <th>المنتج</th><th>الصرف</th><th>الأوردرات</th><th>تأكيد</th><th>تسليم</th><th>تكلفة الأوردر</th><th>أقصى تكلفة</th><th>الهدف</th>
                        <th>تكلفة المتأكد</th><th>تكلفة المتسلم</th><th>الربح لحد دلوقتي</th><th>الربح المتوقع</th><th>احتمال الربح</th>
                    </tr>
                </thead>
                <tbody className="divide-y tabular-nums">
                    {products.map(p => {
                        const over = p.cpo !== null && p.cpo > p.breakEvenCpo;
                        return (
                            <tr key={p.productId} className={cn("[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap", onPick && "cursor-pointer hover:bg-muted/40")} onClick={() => onPick?.(p.productId)}>
                                <td className="font-medium max-w-[16rem] truncate" title={p.name}>{p.name}</td>
                                <td>{egp(p.spend)}</td>
                                <td>{num(p.orders)}</td>
                                <td>{rate(p.confirmRate)}</td>
                                <td>{rate(p.deliverRate)}</td>
                                <td className={cn(over && "text-red-600 dark:text-red-400 font-medium")}>{egp(p.cpo)}</td>
                                <td>{egp(p.breakEvenCpo)}</td>
                                <td>{egp(p.targetCpo)}</td>
                                <td>{egp(p.cpco)}</td>
                                <td>{egp(p.cpdo)}</td>
                                <td className={cn(p.profitNow < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400")}>{egp(p.profitNow)}</td>
                                <td className={cn("font-medium", p.profitForecast < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400")}>{egp(p.profitForecast)}</td>
                                <td>{rate(p.pProfitable)}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

export function EntitiesTable({ entities, productName }: { entities: SavedEntity[]; productName: (id: string | null) => string }) {
    const [level, setLevel] = useState<Level>("adset");
    const rows = entities.filter(e => e.level === level);
    const levels: [Level, string][] = [["campaign", "الكامبينات"], ["adset", "الـ Ad sets"], ["ad", "الإعلانات"]];
    return (
        <div className="space-y-3">
            <div className="inline-flex rounded-md border p-0.5">
                {levels.map(([l, label]) => (
                    <button key={l} type="button" onClick={() => setLevel(l)} className={cn("px-3 py-1 text-xs rounded-sm", level === l ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                        {label} ({entities.filter(e => e.level === l).length})
                    </button>
                ))}
            </div>
            {!rows.length ? <p className="text-sm text-muted-foreground py-6 text-center">مفيش صرف على المستوى ده (التقارير المرفوعة فيها إعلانات بس).</p> : (
                <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-sm">
                        <thead className="bg-muted/50 text-xs text-muted-foreground">
                            <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:text-start [&>th]:whitespace-nowrap">
                                <th>الاسم</th><th>الحكم</th><th>الصرف</th><th>CPM</th><th>CTR</th><th>CPC</th><th>فريكونسي</th><th>النتايج</th><th>CPR</th>
                                <th>أوردرات</th><th>تكلفة الأوردر</th><th>أقصى تكلفة</th><th>احتمال الربح</th><th>تسليم</th><th>الميزانية</th><th>المثالية</th><th>اتجاه CTR</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y tabular-nums">
                            {rows.map(e => (
                                <tr key={e.id} className="[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                                    <td className="max-w-[18rem]">
                                        <p className="font-medium truncate" title={e.name}>{e.name}</p>
                                        <p className="text-[11px] text-muted-foreground truncate">{productName(e.productId)} · {e.source === "messages" ? "رسايل" : "موقع"}{e.ageDays !== null ? ` · ${e.ageDays} يوم` : ""}</p>
                                    </td>
                                    <td><span className={cn("rounded px-1.5 py-0.5 text-[11px]", VERDICT[e.verdict].cls)}>{VERDICT[e.verdict].label}</span></td>
                                    <td>{egp(e.spend)}</td>
                                    <td>{egp(e.cpm)}</td>
                                    <td>{pctv(e.ctr, 2)}</td>
                                    <td>{egp(e.cpc)}</td>
                                    <td>{num(e.recentFrequency ?? e.frequency, 1)}</td>
                                    <td>{num(e.results)}</td>
                                    <td>{egp(e.cpr)}</td>
                                    <td>{num(e.orders, 1)}{e.exactOrders ? <span className="text-[11px] text-muted-foreground"> ({e.exactOrders} مربوط)</span> : null}</td>
                                    <td className={cn(e.cpo !== null && e.breakEvenCpo !== null && e.cpo > e.breakEvenCpo && "text-red-600 dark:text-red-400 font-medium")}>{egp(e.cpo)}</td>
                                    <td>{egp(e.breakEvenCpo)}</td>
                                    <td>{rate(e.pBelowBreakEven)}</td>
                                    <td>{rate(e.deliver)}</td>
                                    <td>{e.budgetOwner?.id === e.id ? egp(e.dailyBudget) : "—"}</td>
                                    <td>{egp(e.curve?.optimalBudget)}</td>
                                    <td className={cn(e.ctrTrend !== null && e.ctrTrend < -0.03 && "text-red-600 dark:text-red-400")}>{e.ctrTrend === null ? "—" : `${(e.ctrTrend * 100).toFixed(1)}%/يوم`}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}

function Method() {
    const items: [string, string][] = [
        ["الأوردر يستحمل كام إعلان؟", "من أوردرات السيستم نفسها: نسبة التأكيد × (نسبة التسليم × مكسب الأوردر المتسلم − نسبة المرتجع × خسارة المرتجع). مكسب الأوردر = المبلغ − تكلفة المنتجات − الشحن − التغليف − عمولة التحصيل. ده «أقصى تكلفة»؛ أي إعلان بيجيب الأوردر بأغلى منها بيخسّر. «الهدف» أقل منها بهامش الأمان."],
        ["المنتج قليل الأوردرات؟", "نسبه بتتسحب ناحية نسب المتجر كله (Bayesian smoothing) لحد ما يبقى عنده أوردرات كفاية، عشان 3 أوردرات ماتحكمش على منتج."],
        ["الأوردر جه من أنهي إعلان؟", "لو لينك الإعلان فيه utm_campaign={{ad.id}}، الأوردر بيتربط بالإعلان بالظبط، وتأكيد وتسليم الإعلان بيتحسبوا من أوردراته هو. الباقي بيتوزع على الإعلانات حسب النتايج اللي ميتا بتعدّها (ميتا بتغلط في العدد، لكن نسبتها بين الإعلانات دليل كويس)."],
        ["متأكد قد إيه؟", "بنحسب احتمال إن التكلفة الحقيقية للأوردر أقل من أقصى تكلفة ومن الهدف (توزيع Gamma-Poisson)، والأيام الأخيرة واخدة وزن أكبر. مفيش قرار قبل ما يصرف كفاية أو وهو لسه في أيام التعلم."],
        ["الميزانية المثالية", "من أيام الـ Ad set نفسه: الأوردرات ≈ a × الصرف^b. كل ما b أقل من 1 الأوردر الزيادة بيغلى. الميزانية اللي بتطلّع أعلى ربح هي اللي عندها آخر جنيه بيجيب أوردر بالظبط بأقصى تكلفة."],
        ["الكرييتف", "الفريكونسي واتجاه الـ CTR يوم بيوم بيقولوا لو الإعلان اتحرق؛ Hook rate (3 ثواني ÷ الظهور) و Hold rate بيقولوا المشكلة في أول الفيديو ولا آخره؛ CTR واطي مع CPM عادي يبقى الرسالة نفسها محتاجة أنجل تاني؛ CTR كويس وتحويل واطي يبقى العيب في الصفحة."],
        ["بيشتغل إمتى؟", "لما حد يضغط «شغّل التحليل» بس، على جهازه، فمفيش تكلفة سيرفر. النتيجة والمطلوب بيتحفظوا، واللي اتعمل بيفضل متعلّم عليه، والتحليل الجاي بيحدّث المفتوح بدل ما يكرره."],
    ];
    return (
        <div className="grid gap-3 md:grid-cols-2">
            {items.map(([q, a]) => (
                <div key={q} className="rounded-lg border p-4">
                    <p className="font-medium mb-1">{q}</p>
                    <p className="text-sm text-muted-foreground leading-relaxed">{a}</p>
                </div>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/**
 * Ads → «مركز القرارات»: pulls Meta's numbers when asked, runs the decision
 * engine in the browser, and keeps its to-do list (done, dismissed, still
 * asked for) and every run's summary.
 */
export function DecisionCenter({ businessId, onAnalyzeProduct }: { businessId: string; onAnalyzeProduct?: (productId: string, from: string, to: string) => void }) {
    const [range, setRange] = useState(() => ({ from: daysBack(30), to: today() }));
    const [runs, setRuns] = useState<RunRow[]>([]);
    const [todos, setTodos] = useState<TodoRow[]>([]);
    const [missing, setMissing] = useState(false);
    const [loading, setLoading] = useState(true);
    const [running, setRunning] = useState(false);
    const [selectedRun, setSelectedRun] = useState<string | null>(null);
    const [filter, setFilter] = useState<"open" | "done" | "dismissed">("open");
    const [settingsOpen, setSettingsOpen] = useState(false);

    const refresh = useCallback(async () => {
        const [r, t] = await Promise.all([loadRuns(businessId), loadTodos(businessId)]);
        setRuns(r.runs); setTodos(t.todos); setMissing(r.missing || t.missing);
        setLoading(false);
    }, [businessId]);
    useEffect(() => { refresh(); }, [refresh]);

    const latest = runs[0];
    const run = runs.find(r => r.id === selectedRun) || latest;
    const settings = useMemo(() => settingsOf(latest?.settings), [latest]);

    const doRun = async (s?: EngineSettings) => {
        setRunning(true);
        try {
            const { run: saved, result, data } = await runAndSave(businessId, range.from, range.to, s || settings);
            if (data.source === "none") toast.warning("مفيش أرقام إعلانات في الفترة دي: اسحب من ميتا أو ارفع تقرير.");
            else toast.success(`خلص التحليل: ${result.todos.length} حاجة مطلوبة`);
            setSelectedRun(saved.id);
            setFilter("open");
            await refresh();
        } catch (e) {
            const err = e as { message?: string; code?: string };
            if (/ads_engine_runs|ads_todos|schema cache|does not exist/i.test(err.message || "")) setMissing(true);
            toast.error(err.message || "التحليل وقف");
        } finally { setRunning(false); }
    };

    // Shown at once; put back if saving fails.
    const onClose = async (t: TodoRow, status: "done" | "dismissed" | "open", note: string | null) => {
        const before = todos;
        const now = new Date().toISOString();
        setTodos(list => list.map(x => (x.id === t.id ? { ...x, status, note, done_at: status === "open" ? null : now, updated_at: now } : x)));
        const { error } = await closeTodo(t.id, status, note);
        if (error) { setTodos(before); toast.error(/uq_ads_todos_open|duplicate/.test(error.message) ? "فيه نسخة مفتوحة منها بالفعل." : error.message); }
    };

    const [meta, setMeta] = useState<MetaStatus | null>(null);
    const [applying, setApplying] = useState<TodoRow | null>(null);
    const [applyBusy, setApplyBusy] = useState(false);
    const currentBudget = useCallback((id: string | null) => {
        const e = id ? run?.summary?.entities.find(x => x.id === id && (x.level === "adset" || x.level === "campaign")) : undefined;
        return e?.dailyBudget ?? null;
    }, [run]);
    const doApply = async () => {
        if (!applying) return;
        setApplyBusy(true);
        const r = await applyTodo(businessId, applying.id);
        setApplyBusy(false);
        if (r.error) { toast.error(r.error, { duration: 10000 }); return; }
        toast.success(r.note || "اتنفذ على ميتا");
        setApplying(null);
        await refresh();
    };

    const summary = run?.summary;
    const productName = useCallback((id: string | null) => (id ? summary?.products.find(p => p.productId === id)?.name || "منتج" : "مش مربوط بمنتج"), [summary]);
    const shown = todos.filter(t => t.status === filter);
    const counts = { open: todos.filter(t => t.status === "open").length, done: todos.filter(t => t.status === "done").length, dismissed: todos.filter(t => t.status === "dismissed").length };

    if (missing) return (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            مركز القرارات محتاج <code className="font-mono" dir="ltr">supabase/migrations/20261204_meta_ads_engine.sql</code>: شغّله على Supabase وافتح الصفحة تاني.
        </div>
    );

    return (
        <div className="space-y-4">
            <MetaConnection businessId={businessId} from={range.from} to={range.to} onSynced={() => { /* the next run reads the new numbers */ }} onStatus={setMeta} />

            <div className="flex flex-wrap items-center gap-3">
                <PeriodPicker from={range.from} to={range.to} onChange={setRange} />
                <div className="flex items-center gap-2 ms-auto">
                    <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}><Settings2 className="h-4 w-4" /> الإعدادات</Button>
                    <Button onClick={() => doRun()} disabled={running}>
                        {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} شغّل التحليل
                    </Button>
                </div>
            </div>

            {loading ? <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" /> : !run?.summary ? (
                <div className="rounded-lg border border-dashed p-8 text-center space-y-2">
                    <ListChecks className="h-8 w-8 mx-auto text-muted-foreground" />
                    <p className="font-medium">لسه مفيش تحليل</p>
                    <p className="text-sm text-muted-foreground max-w-lg mx-auto">اسحب أرقام الفترة من ميتا (أو ارفع تقرير من تاب «أداء الإعلانات»)، بعدين اضغط «شغّل التحليل». هيطلعلك المطلوب تعمله في كل كامبين وإعلان ومنتج، ويفتكره لحد ما تخلّصه.</p>
                </div>
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <History className="h-3.5 w-3.5" />
                        <span>تحليل {run.period_from} → {run.period_to} · {when(run.ran_at)}{run.ran_by ? ` · ${run.ran_by.split("@")[0]}` : ""}</span>
                        <Badge variant="outline" className="font-normal">{summary!.source === "meta" ? "أرقام ميتا" : summary!.source === "uploads" ? "تقارير مرفوعة" : "من غير أرقام إعلانات"}</Badge>
                        {run.id !== latest?.id && <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setSelectedRun(null)}>ارجع لآخر تحليل</Button>}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
                        <Kpi label="الصرف (بالضريبة)" value={egp(summary!.totals.spend)} sub={summary!.unlinkedSpend > 0 ? `${egp(summary!.unlinkedSpend)} مش مربوط بمنتج` : undefined} />
                        <Kpi label="الأوردرات" value={num(summary!.totals.orders)} />
                        <Kpi label="تكلفة الأوردر" value={egp(summary!.totals.cpo)} />
                        <Kpi label="تكلفة المتسلم (متوقع)" value={egp(summary!.totals.cpdo)} />
                        <Kpi label="الربح لحد دلوقتي" value={egp(summary!.totals.profitNow)} tone={summary!.totals.profitNow < 0 ? "bad" : "good"} sub="المتسلم − المرتجع − الإعلانات" />
                        <Kpi label="الربح المتوقع" value={egp(summary!.totals.profitForecast)} tone={summary!.totals.profitForecast < 0 ? "bad" : "good"} sub="لما الباقي يتسلم بنسب كل منتج" />
                        <Kpi label="أوردرات مربوطة بإعلانها" value={rate(summary!.tiedShare)} sub="من أوردرات الموقع" tone={summary!.tiedShare !== null && summary!.tiedShare < 0.6 ? "bad" : undefined} />
                    </div>
                </>
            )}

            <Tabs defaultValue="todos">
                <TabsList className="flex-wrap h-auto">
                    <TabsTrigger value="todos"><ListChecks className="h-4 w-4 me-1" /> المطلوب ({counts.open})</TabsTrigger>
                    <TabsTrigger value="products">المنتجات</TabsTrigger>
                    <TabsTrigger value="entities">الكامبينات والإعلانات</TabsTrigger>
                    <TabsTrigger value="history"><History className="h-4 w-4 me-1" /> اللي فات</TabsTrigger>
                    <TabsTrigger value="method"><BookOpen className="h-4 w-4 me-1" /> بيفكر إزاي</TabsTrigger>
                </TabsList>

                <TabsContent value="todos" className="mt-4 space-y-4">
                    <div className="inline-flex rounded-md border p-0.5">
                        {([["open", "مفتوحة"], ["done", "اتعملت"], ["dismissed", "اتجاهلت"]] as const).map(([k, label]) => (
                            <button key={k} type="button" onClick={() => setFilter(k)} className={cn("px-3 py-1 text-xs rounded-sm", filter === k ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                                {label} ({counts[k]})
                            </button>
                        ))}
                    </div>
                    {filter === "open" && <FollowUps items={summary?.followUps || []} />}
                    {!shown.length ? (
                        <p className="text-sm text-muted-foreground py-8 text-center">{filter === "open" ? (run ? "مفيش حاجة مطلوبة دلوقتي. شغّل التحليل تاني بعد يوم أو اتنين." : "شغّل التحليل الأول.") : "مفيش."}</p>
                    ) : filter === "open" ? (
                        GROUPS.map(g => {
                            const list = shown.filter(t => g.actions.includes(t.action) || (g.title === "الإعداد" && !GROUPS.some(x => x.actions.includes(t.action))))
                                .sort((a, b) => a.priority - b.priority || (b.impact ?? 0) - (a.impact ?? 0));
                            if (!list.length) return null;
                            return (
                                <section key={g.title} className="space-y-2">
                                    <h3 className="text-sm font-semibold">{g.title} <span className="text-muted-foreground font-normal">({list.length})</span></h3>
                                    <ul className="divide-y rounded-xl border bg-card">
                                        {list.map(t => <TodoLine key={t.id} t={t} current={currentBudget(t.target_id)} canApply={!!meta?.connected && !!meta?.manager} onClose={onClose} onApply={setApplying} />)}
                                    </ul>
                                </section>
                            );
                        })
                    ) : (
                        <ul className="divide-y rounded-xl border bg-card">{[...shown].sort((a, b) => (b.done_at || "").localeCompare(a.done_at || "")).map(t => <TodoLine key={t.id} t={t} current={null} canApply={false} onClose={onClose} onApply={setApplying} />)}</ul>
                    )}
                </TabsContent>

                <TabsContent value="products" className="mt-4">
                    {summary ? <ProductsTable products={summary.products} onPick={onAnalyzeProduct && run ? id => onAnalyzeProduct(id, run.period_from, run.period_to) : undefined} /> : <p className="text-sm text-muted-foreground py-6 text-center">شغّل التحليل الأول.</p>}
                    {summary && onAnalyzeProduct && <p className="text-xs text-muted-foreground mt-2">اضغط على منتج عشان تشوف تحليله بالتفصيل.</p>}
                </TabsContent>

                <TabsContent value="entities" className="mt-4">
                    {summary ? <EntitiesTable entities={summary.entities} productName={productName} /> : <p className="text-sm text-muted-foreground py-6 text-center">شغّل التحليل الأول.</p>}
                </TabsContent>

                <TabsContent value="history" className="mt-4">
                    {!runs.length ? <p className="text-sm text-muted-foreground py-6 text-center">مفيش تحليلات لسه.</p> : (
                        <ul className="divide-y rounded-lg border">
                            {runs.map(r => (
                                <li key={r.id}>
                                    <button type="button" onClick={() => setSelectedRun(r.id)} className={cn("w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm text-start hover:bg-muted/40", r.id === run?.id && "bg-muted/60")}>
                                        <span className="font-medium" dir="ltr">{r.period_from} → {r.period_to}</span>
                                        <span className="text-muted-foreground">{when(r.ran_at)}{r.ran_by ? ` · ${r.ran_by.split("@")[0]}` : ""}</span>
                                        <span className="ms-auto tabular-nums">صرف {egp(r.summary?.totals.spend)} · ربح متوقع {egp(r.summary?.totals.profitForecast)} · {r.summary?.todoCount ?? 0} مطلوب</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </TabsContent>

                <TabsContent value="method" className="mt-4"><Method /></TabsContent>
            </Tabs>

            <Dialog open={!!applying} onOpenChange={v => !v && !applyBusy && setApplying(null)}>
                <DialogContent dir="rtl">
                    <DialogHeader>
                        <DialogTitle>تنفّذ على ميتا؟</DialogTitle>
                        <DialogDescription>{applying?.title}</DialogDescription>
                    </DialogHeader>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                        {applying?.action === "pause" ? "هيتوقف على ميتا دلوقتي. تقدر تشغّله تاني من Ads Manager."
                            : applying?.action === "shift" ? "نص ميزانيته هيتنقل للتاني على ميتا دلوقتي."
                            : `الميزانية اليومية هتبقى ${num(applying?.value)} ج على ميتا دلوقتي (السيستم بيقرا الحالية من ميتا الأول). هيتابعها في التحليلات الجاية، ولو الأوردر غلي هيقولك ترجّعها.`}
                    </p>
                    <DialogFooter className="gap-2">
                        <Button variant="ghost" disabled={applyBusy} onClick={() => setApplying(null)}>لأ</Button>
                        <Button disabled={applyBusy} onClick={doApply}>{applyBusy && <Loader2 className="h-4 w-4 animate-spin" />} نفّذ</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} value={settings} onSave={s => { setSettingsOpen(false); doRun(s); }} />
        </div>
    );
}
