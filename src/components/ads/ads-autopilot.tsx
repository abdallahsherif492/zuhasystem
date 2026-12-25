"use client";

import { useState } from "react";
import { Loader2, MoreHorizontal, Settings2, TriangleAlert } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { StyleKey } from "@/lib/ads/judge";
import { suggestedLimit, waitsForYou, type Autopilot, type Mode, type Move, type MoveKind } from "@/lib/ads/moves";
import { Choice, MOVE_TONE, MOVE_WORD, Num, Percent, Word, about, counted, profitOf, sells, smallDay } from "@/components/ads/ads-parts";
import type { AdsActs, AdsData } from "@/components/ads/use-ads";

/**
 * The autopilot on the Ads page: its switch and limits, and the budget
 * changes today's report asks for, to approve one by one or together.
 */

const HOLD: Record<string, string> = {
    meta: "أرقام امبارح لسه ماوصلتش من ميتا، فمغيّرش حاجة.",
    orders: "الأوردرات اللي وصلت السيستم أقل بكتير من اللي ميتا بتقول عليه. غالباً أوردرات مش بتوصل، فمغيّرش حاجة لحد ما ترجع.",
    record: "توقعاته في الأسابيع الأخيرة ماطلعتش مظبوطة كفاية، فمغيّرش حاجة لوحده.",
    token: "التوكن بتاع ميتا بيقرا بس ومش مسموح له يعدّل. اعمل توكن فيه ads_management واربطه من الأدوات.",
};
const holdText = (h: string) => HOLD[h] || (h.startsWith("pull:") ? `معرفش يسحب أرقام ميتا: ${h.slice(5)}` : h);

const KINDS: { kind: MoveKind; label: string; about: string }[] = [
    { kind: "pause", label: "وقف اللي بيخسر", about: "بيقفل الكامبين لو احتمال خسارته كبير. لو واخد أكتر من ربع الميزانيات بيستأذنك" },
    { kind: "cut", label: "تقليل اللي على الحافة", about: "بينزّل الميزانية الربع" },
    { kind: "grow", label: "زيادة الكسبان", about: "بيعلّي الميزانية درجة درجة" },
];
const STYLE: Record<StyleKey, { label: string; about: string }> = {
    careful: { label: "هادي", about: "مايتحركش غير وهو متأكد جداً" },
    balanced: { label: "متوازن", about: "الوسط بين الاتنين" },
    bold: { label: "جريء", about: "بيتحرك بدري وبيزوّد أكتر" },
};

export function AutopilotPanel({ data, moves, acts, old, onOpen }: { data: AdsData; moves: Move[]; acts: AdsActs; /** The report is not today's: nothing can be carried out. */ old: boolean; onOpen: (campaign: string) => void }) {
    const { report: b, settings: s, manager } = data;
    const [dialog, setDialog] = useState<null | "settings" | "start">(null);
    const [confirming, setConfirming] = useState(false);
    const [all, setAll] = useState(false);
    const held = data.held || b.hold;
    const shown = all ? moves : moves.slice(0, 5);
    const stay = 7 * b.next.stay, after = stay + 7 * moves.reduce((a, m) => a + m.gain, 0);
    const earns = (v: number) => <>{v < 0 ? "تخسر" : "تكسب"} <Num v={about(Math.abs(v))} className="font-semibold text-foreground" /> ج</>;
    /** Changes it leaves to a person even when it is on. */
    const yours = s.on ? moves.filter(m => waitsForYou(m, s, b.running)).length : moves.length, its = moves.length - yours;
    const counts = (["pause", "cut", "grow"] as MoveKind[]).map(k => ({ k, n: moves.filter(m => m.kind === k).length })).filter(x => x.n);

    return (
        <section aria-label="التعديلات والتنفيذ التلقائي" className="overflow-hidden rounded-2xl border">
            <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4", s.on ? "bg-primary/10" : "bg-muted/60")}>
                <Switch dir="ltr" checked={s.on} disabled={!manager || acts.busy !== null} aria-label="التنفيذ التلقائي" onCheckedChange={on => (on ? setDialog("start") : acts.save({ on: false }))} />
                <div className="min-w-0 flex-1 basis-72">
                    <h2 className="font-semibold">{s.on ? "التنفيذ التلقائي شغال" : "التنفيذ التلقائي مقفول"}</h2>
                    <p className="text-sm text-muted-foreground">
                        {s.on
                            ? <>بيراجع كل يوم الساعة 6 الصبح. أقصى {s.maxChanges} تعديلات في اليوم، ومجموع الميزانيات ميعديش <Num v={s.maxDaily ?? b.limit} /> ج.</>
                            : <>لما تشغّله هيوقف اللي بيخسر ويقلّل ويزوّد لوحده كل يوم الصبح، في الحدود اللي تحددها، وأي تعديل تقدر ترجّعه.</>}
                    </p>
                </div>
                {manager && <Button variant="outline" size="sm" className="bg-background" onClick={() => setDialog("settings")}><Settings2 className="h-4 w-4" />الحدود والإعدادات</Button>}
            </div>
            {held && s.on && <p className="flex items-start gap-2 border-t bg-amber-50 px-5 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{holdText(held)}</p>}

            {!moves.length ? (
                <p className="border-t px-5 py-8 text-center text-sm text-muted-foreground">مفيش تعديلات مطلوبة النهارده. كل الكامبينات تكمّل زي ما هي.</p>
            ) : (
                <div className="border-t">
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
                        <div className="min-w-0 flex-1 basis-80">
                            <h3 className="text-lg font-semibold">
                                {data.acted ? "فاضل " : "محتاج "}{counted(moves.length, "تعديل", "تعديلين", "تعديلات")}{data.acted ? "" : " النهارده"}
                            </h3>
                            <p className="mt-1 max-w-[65ch] text-sm leading-6 text-muted-foreground">
                                لو سبت كل حاجة زي ما هي، المتوقع الأسبوع الجاي {earns(stay)}. ولو {moves.length === 1 ? "اتنفّذ" : "اتنفّذوا كلهم"}، {earns(after)}. ده تقدير: توقع الأسبوع بيفرق عن الحقيقة حوالي <Num v={about(7 * b.test.next.error)} /> ج في المتوسط.
                            </p>
                            {its > 0 && !held && (
                                <p className="mt-1 text-sm font-medium">
                                    {yours ? <>{yours} منهم {yours === 1 ? "مستني" : "مستنيين"} موافقتك، والباقي هيعمله لوحده</> : its === 1 ? "هيعمله لوحده" : "هيعملهم لوحده"} من بكرة الساعة 6 الصبح لو لسه لازم.
                                </p>
                            )}
                        </div>
                        {manager && moves.length > 1 && (
                            <Button onClick={() => setConfirming(true)} disabled={acts.busy !== null || old}>
                                {acts.busy === "all" && <Loader2 className="h-4 w-4 animate-spin" />}نفّذهم كلهم
                            </Button>
                        )}
                    </div>
                    <ul>
                        {shown.map(m => {
                            const c = b.campaigns.find(x => x.id === m.campaign);
                            if (!c) return null;
                            const busy = acts.busy === `move:${m.campaign}` || acts.busy === `aside:${m.campaign}`, week = profitOf(c.d7);
                            return (
                                <li key={m.campaign} className="grid grid-cols-2 items-center gap-x-5 gap-y-2.5 border-t px-5 py-3.5 md:grid-cols-[4.5rem_minmax(0,1.4fr)_minmax(0,1.2fr)_9rem_7.5rem_auto]">
                                    <Word say={{ word: MOVE_WORD[m.kind], tone: MOVE_TONE[m.kind] }} />
                                    <button type="button" onClick={() => onOpen(m.campaign)} className="order-3 col-span-2 min-w-0 rounded text-start outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:order-none md:col-span-1">
                                        <CampaignName b={b} id={c.id} />
                                    </button>
                                    <p className="order-4 col-span-2 text-sm md:order-none md:col-span-1">
                                        {week < 0 ? "خسر" : "كسب"} <Num v={Math.abs(week)} className="font-semibold" /> ج في آخر 7 أيام
                                        <span className="mt-0.5 block text-xs text-muted-foreground">{m.kind === "grow" ? <>احتمال الزيادة تكسب <Percent v={c.grow} /></> : <>احتمال يخسر الأسبوع الجاي <Percent v={c.lose} /></>}</span>
                                    </p>
                                    <p className="order-5 text-sm md:order-none">{m.kind === "pause" ? <><Num v={m.from} /> ج في اليوم، يقف</> : <>من <Num v={m.from} /> لـ <Num v={m.to} className="font-semibold" /> ج</>}
                                        {its > 0 && waitsForYou(m, s, b.running) && <span className="mt-0.5 block text-xs text-muted-foreground">مستني موافقتك</span>}</p>
                                    <p className="order-6 text-sm md:order-none"><span className="font-semibold text-gain"><Num v={about(7 * m.gain)} sign /> ج</span> <span className="text-muted-foreground">في الأسبوع</span></p>
                                    {manager ? (
                                        <div className="order-2 flex items-center justify-end gap-1 md:order-none">
                                            <Button size="sm" variant="outline" disabled={acts.busy !== null || old} onClick={() => acts.apply([m.campaign])}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}نفّذ</Button>
                                            <DropdownMenu dir="rtl">
                                                <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" className="px-2" aria-label="اختيارات تانية" disabled={acts.busy !== null}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                                                <DropdownMenuContent align="end">
                                                    <DropdownMenuItem onSelect={() => onOpen(m.campaign)}>ليه القرار ده؟</DropdownMenuItem>
                                                    <DropdownMenuItem onSelect={() => acts.aside(m.campaign, "week")}>سيبه أسبوع</DropdownMenuItem>
                                                    <DropdownMenuItem onSelect={() => acts.aside(m.campaign, "always")}>محدش يلمسه خالص</DropdownMenuItem>
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        </div>
                                    ) : <span className="order-2 md:order-none" />}
                                </li>
                            );
                        })}
                    </ul>
                    {moves.length > 5 && <button type="button" onClick={() => setAll(v => !v)} className="w-full border-t px-5 py-3 text-sm font-medium text-primary outline-none hover:bg-muted/60 focus-visible:bg-muted">{all ? "ورّي أهم 5 بس" : `ورّي الباقي (${moves.length - 5})`}</button>}
                </div>
            )}

            <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent dir="rtl">
                    <AlertDialogHeader className="text-start sm:text-start">
                        <AlertDialogTitle>تنفّذ {counted(moves.length, "تعديل", "تعديلين", "تعديلات")} على ميتا دلوقتي؟</AlertDialogTitle>
                        <AlertDialogDescription className="leading-6">
                            {counts.map(({ k, n }, i) => <span key={k}>{i > 0 && "، و"}{MOVE_WORD[k]} {n}</span>)}. التعديل بيحصل على حساب الإعلانات فوراً، وتقدر ترجّع أي واحد منهم من «آخر التعديلات».
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="sm:justify-start">
                        <AlertDialogAction onClick={() => acts.apply(moves.map(m => m.campaign))}>نفّذهم كلهم</AlertDialogAction>
                        <AlertDialogCancel>لأ، سيبهم</AlertDialogCancel>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            {dialog && <SettingsDialog key={dialog} starting={dialog === "start"} data={data} acts={acts} onClose={() => setDialog(null)} />}
        </section>
    );
}

/** The product a campaign sells, and under it the campaign's own name on Meta. */
export function CampaignName({ b, id, className }: { b: AdsData["report"]; id: string; className?: string }) {
    const c = b.campaigns.find(x => x.id === id);
    if (!c) return null;
    return (
        <span className={cn("block min-w-0 text-right", className)}>
            <span dir="auto" className="block truncate text-right font-medium">{sells(b, c)}</span>
            <span dir="ltr" className="block truncate text-right text-xs text-muted-foreground">{c.name}</span>
        </span>
    );
}

// ------------------------------------------------------------------ limits and settings

type Draft = { style: StyleKey; modes: Record<MoveKind, Mode>; maxDaily: string; maxChanges: string; restDays: string; vat: string; packing: string; free: Record<string, string> };
const numeric = (v: string) => v.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d.]/g, "");

function SettingsDialog({ starting, data, acts, onClose }: { starting: boolean; data: AdsData; acts: AdsActs; onClose: () => void }) {
    const { report: b, settings: s, couriers } = data;
    const [d, setD] = useState<Draft>(() => ({
        style: s.style, modes: s.modes, maxDaily: String(s.maxDaily ?? suggestedLimit(b.running)), maxChanges: String(s.maxChanges), restDays: String(s.restDays),
        vat: String(Math.round(s.costs.vat * 1000) / 10), packing: s.costs.packing === null ? "" : String(s.costs.packing),
        free: Object.fromEntries(Object.entries(s.costs.freeReturns).map(([id, v]) => [id, String(Math.round(v * 1000) / 10)])),
    }));
    const set = (v: Partial<Draft>) => setD(x => ({ ...x, ...v }));
    const save = async () => {
        const settings: Partial<Autopilot> = {
            ...(starting ? { on: true } : {}), style: d.style, modes: d.modes, maxDaily: Number(d.maxDaily) || 0, maxChanges: Number(d.maxChanges) || 5, restDays: Number(d.restDays) || 2,
            costs: { vat: (Number(d.vat) || 0) / 100, packing: d.packing === "" ? null : Number(d.packing) || 0, freeReturns: Object.fromEntries(couriers.map(c => [c.id, (Number(d.free[c.id]) || 0) / 100])) },
        };
        if (await acts.save(settings)) onClose();
    };
    const field = (id: string, value: string, onChange: (v: string) => void, unit: string, wide?: boolean) => (
        <span className="flex items-center gap-2"><Input id={id} dir="ltr" inputMode="decimal" value={value} onChange={e => onChange(numeric(e.target.value))} className={cn("text-center tabular-nums", wide ? "w-28" : "w-20")} /><span className="text-sm text-muted-foreground">{unit}</span></span>
    );
    return (
        <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
            <DialogContent dir="rtl" className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-2xl [&>button]:left-4 [&>button]:right-auto">
                <DialogHeader className="border-b px-6 py-5 pe-12 text-start sm:text-start">
                    <DialogTitle className="text-lg">{starting ? "تشغيل التنفيذ التلقائي" : "حدود التنفيذ التلقائي"}</DialogTitle>
                    <DialogDescription className="leading-6">
                        {starting ? "هيبدأ من بكرة الساعة 6 الصبح، ومش هيعمل غير اللي مسموح له هنا. تقدر تقفله في أي وقت." : "مش هيعمل غير اللي مسموح له هنا. اللي يستأذن بيظهرلك في الصفحة ومستني موافقتك."}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-7 px-6 py-6">
                    <fieldset className="space-y-3">
                        <legend className="mb-3 font-semibold">يعمل إيه لوحده؟</legend>
                        {KINDS.map(k => (
                            <div key={k.kind} className="flex flex-wrap items-center justify-between gap-2">
                                <div><p className="text-sm font-medium">{k.label}</p><p className="text-xs text-muted-foreground">{k.about}</p></div>
                                <Choice label={k.label} small value={d.modes[k.kind]} onChange={m => set({ modes: { ...d.modes, [k.kind]: m } })} options={[{ value: "auto", label: "لوحده" }, { value: "ask", label: "يستأذن" }, { value: "off", label: "مايعملوش" }]} />
                            </div>
                        ))}
                    </fieldset>

                    <fieldset className="space-y-4">
                        <legend className="mb-3 font-semibold">الحدود</legend>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="ads-max" className="block space-y-1 font-normal"><span className="block text-sm font-medium">أقصى مجموع ميزانيات في اليوم</span><span className="block text-xs text-muted-foreground">دلوقتي <Num v={b.running} /> ج، زي ما هي مكتوبة على ميتا (قبل الضريبة)</span></Label>
                            {field("ads-max", d.maxDaily, v => set({ maxDaily: v }), "ج", true)}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="ads-changes" className="text-sm font-medium">أقصى عدد تعديلات في اليوم</Label>
                            {field("ads-changes", d.maxChanges, v => set({ maxChanges: v }), "تعديل")}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="ads-rest" className="block space-y-1 font-normal"><span className="block text-sm font-medium">الراحة بين كل تعديل والتاني لنفس الكامبين</span><span className="block text-xs text-muted-foreground">ميتا بتاخد وقت تتأقلم بعد كل تعديل</span></Label>
                            {field("ads-rest", d.restDays, v => set({ restDays: v }), "يوم")}
                        </div>
                    </fieldset>

                    <fieldset>
                        <legend className="mb-1 font-semibold">أسلوبه</legend>
                        <p className="mb-3 text-xs text-muted-foreground">الأرقام دي من تجربته على أيامك من {smallDay(b.test.from)} لـ {smallDay(b.test.to)}.</p>
                        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="أسلوبه">
                            {(Object.keys(STYLE) as StyleKey[]).map(k => {
                                const t = b.test.styles[k];
                                return (
                                    <button key={k} type="button" role="radio" aria-checked={d.style === k} onClick={() => set({ style: k })}
                                        className={cn("rounded-xl border p-3.5 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", d.style === k ? "border-primary bg-primary/10" : "hover:bg-muted/60")}>
                                        <span className="block font-semibold">{STYLE[k].label}</span>
                                        <span className="mt-0.5 block text-xs text-muted-foreground">{STYLE[k].about}</span>
                                        {t.asked > 0 && <span className="mt-2.5 block text-xs leading-5"><Percent v={(t.right / t.asked) * 100} /> من تعديلاته طلعت صح، وكان هيزوّد <Num v={about(7 * t.perDay)} /> ج في الأسبوع</span>}
                                    </button>
                                );
                            })}
                        </div>
                    </fieldset>

                    <fieldset className="space-y-4">
                        <legend className="mb-1 font-semibold">مصاريف داخلة في حساب المكسب</legend>
                        <p className="text-xs text-muted-foreground">غير تكلفة البضاعة والشحن، ودول بييجوا من الأوردرات نفسها.</p>
                        <div className="flex flex-wrap items-center justify-between gap-2"><Label htmlFor="ads-vat" className="text-sm font-medium">الضريبة على الإعلانات</Label>{field("ads-vat", d.vat, v => set({ vat: v }), "%")}</div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="ads-pack" className="block space-y-1 font-normal"><span className="block text-sm font-medium">التغليف والطباعة لكل أوردر بيتشحن</span><span className="block text-xs text-muted-foreground">سيبها فاضية يحسبها من الحسابات (آخر 3 شهور{s.costs.packing === null ? <>: <Num v={b.costs.packing} /> ج</> : ""})</span></Label>
                            {field("ads-pack", d.packing, v => set({ packing: v }), "ج")}
                        </div>
                        {couriers.length > 0 && (
                            <div>
                                <p className="text-sm font-medium">نسبة المرتجع اللي الشركة بترجّعها ببلاش</p>
                                <p className="mb-2.5 text-xs text-muted-foreground">سيبها فاضية لو بتدفع على كل مرتجع.</p>
                                <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                                    {couriers.map(c => <div key={c.id} className="flex items-center justify-between gap-2"><Label htmlFor={`free-${c.id}`} className="truncate text-sm font-normal">{c.name}</Label>{field(`free-${c.id}`, d.free[c.id] || "", v => set({ free: { ...d.free, [c.id]: v } }), "%")}</div>)}
                                </div>
                            </div>
                        )}
                    </fieldset>
                </div>

                <DialogFooter className="sticky bottom-0 border-t bg-background px-6 py-4 sm:justify-start">
                    <Button onClick={save} disabled={acts.busy !== null || !(Number(d.maxDaily) > 0)}>{acts.busy === "settings" && <Loader2 className="h-4 w-4 animate-spin" />}{starting ? "احفظ وشغّله" : "احفظ"}</Button>
                    <Button variant="ghost" onClick={onClose}>إلغاء</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
