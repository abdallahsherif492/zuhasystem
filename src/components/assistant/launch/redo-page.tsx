"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpLeft, ChevronDown, Loader2, RotateCcw, TriangleAlert, Undo2 } from "lucide-react";
import { counted } from "@/components/ads/ads-parts";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { PageLine } from "@/lib/launch/redo";
import type { LaunchView } from "@/lib/launch/types";
import { cn } from "@/lib/utils";
import type { LaunchState } from "./use-launch";

/** The page a product of ours has in the store: what is wrong on it, its lines to be changed where they stand, and the way back to how it was. */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** What makes a promise right, in the owner's words, as they would ask for it. */
const MEND: Record<string, string> = {
    "بتوعد بالمعاينة": "شيل أي وعد بالمعاينة أو الفحص أو فتح الشحنة قبل الاستلام أو الدفع من كل الصفحة، ولو سؤال بيسأل عنها شيله هو وإجابته. اللي يفضل: الدفع عند الاستلام",
    "بتوعد بشحن مجاني": "شيل أي كلام عن شحن مجاني من كل الصفحة. اللي يفضل: الشحن لكل المحافظات",
};

export function NowPage({ x, l, wish, anew }: { x: LaunchState; l: LaunchView; wish: ReactNode; anew: () => void }) {
    const s = l.made?.store, redo = l.redo!, busy = !!l.job || !!x.busy, [sure, setSure] = useState(false), [round, setRound] = useState(0), writing = l.job?.kind === "page" && !l.page;
    return (
        <>
            {s?.url && <a href={s.url} target="_blank" rel="noreferrer" className={cn("flex items-center gap-2 rounded-lg border px-4 py-3 text-sm font-medium text-primary hover:bg-muted", FOCUS)}><span dir="ltr" className="min-w-0 flex-1 truncate text-end">{s.url.replace(/^https:\/\/(?:www\.)?/, "")}</span><ArrowUpLeft className="h-4 w-4 shrink-0" /></a>}
            {redo.bad.length > 0 && !redo.up && <div className="space-y-2.5">{redo.bad.map(b => <div key={b} className="flex items-center gap-3"><TriangleAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" /><p className="min-w-0 flex-1 leading-6">الصفحة {b}، والمحل مابيعملش كده.</p>{MEND[b] && !l.page && <Button size="sm" variant="outline" disabled={busy} onClick={() => void x.run("page", MEND[b])}>صلّحها</Button>}</div>)}</div>}
            {!l.page && wish}
            {writing ? <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />السطور الجديدة هتظهر هنا جنب القديمة.</p> : <Lines key={`${round} ${redo.up}`} x={x} l={l} />}
            <div className="flex flex-wrap gap-2 border-t pt-5">
                {!redo.up && <Button variant="outline" onClick={anew}>اعمل صفحة جديدة بدالها</Button>}
                {redo.kept && <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>{x.busy === "old" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}رجّع الصفحة القديمة</Button>}
            </div>
            <AlertDialog open={sure} onOpenChange={setSure}><AlertDialogContent dir="rtl"><AlertDialogHeader><AlertDialogTitle>ترجع الصفحة زي ما كانت؟</AlertDialogTitle><AlertDialogDescription>العملاء هيشوفوا الصفحة اللي كانت موجودة قبل أول تعديل من هنا. السعر والعروض مش هيتغيروا.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>لأ</AlertDialogCancel><AlertDialogAction onClick={() => void x.old().then(ok => { if (ok) setRound(n => n + 1); })}>رجّعها</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
        </>
    );
}

/** Every line of it. The ones written again stand first, beside what is there now; all go up by one press. */
function Lines({ x, l }: { x: LaunchState; l: LaunchView }) {
    const [lines, setLines] = useState<PageLine[] | null>(null), [lost, setLost] = useState(false), [mine, setMine] = useState<Record<string, string>>({}), [all, setAll] = useState(false), draft = l.redo?.draft, sent = JSON.stringify(draft || []), [from, setFrom] = useState("[]"), { page } = x, get = useRef(page);
    useEffect(() => { get.current = page; });
    const load = () => { setLost(false); void get.current().then(r => { if (r) setLines(r); else setLost(true); }); };
    useEffect(() => { let on = true; void get.current().then(r => { if (on) { if (r) setLines(r); else setLost(true); } }); return () => { on = false; }; }, []);
    // What was just written for them goes over what they had typed in the same line.
    if (sent !== from) { setFrom(sent); setMine(m => ({ ...m, ...Object.fromEntries((draft || []).map(d => [d.at, d.text])) })); }
    if (!lines) return lost ? <Button variant="outline" onClick={load}><RotateCcw className="h-4 w-4" />الصفحة ماتقرتش. جرّب تاني</Button> : <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />بيقرا الصفحة من الستور</p>;
    const changed = lines.filter(p => mine[p.at] !== undefined && mine[p.at].trim() !== p.text), first = lines.filter(p => p.bad || draft?.some(d => d.at === p.at && d.was === p.text)), rest = lines.filter(p => !first.includes(p));
    const save = async () => { const r = await page(changed.map(p => ({ at: p.at, was: p.text, text: mine[p.at] }))); if (r) { setLines(r); setMine({}); } };
    const line = (p: PageLine) => {
        const now = mine[p.at] ?? p.text, differs = now.trim() !== p.text;
        return (
            <li key={p.at} className="space-y-1.5">
                {differs && <p className="whitespace-pre-line text-sm leading-6 text-muted-foreground line-through decoration-muted-foreground/60">{p.text}</p>}
                <Textarea aria-label={`سطر: ${p.text.slice(0, 50)}`} value={now} maxLength={2000} placeholder="هيتشال من الصفحة" onChange={e => setMine({ ...mine, [p.at]: e.target.value })} className={cn("field-sizing-content min-h-11 leading-7", differs && "border-primary", !differs && p.bad && "border-amber-500")} />
                {differs ? <button type="button" onClick={() => setMine(m => ({ ...m, [p.at]: p.text }))} className={cn("min-h-8 rounded text-sm text-primary hover:underline", FOCUS)}>سيبه زي ما كان</button> : p.bad && <p className="text-sm text-amber-700 dark:text-amber-400">السطر ده {p.bad}</p>}
            </li>
        );
    };
    if (!lines.length) return <p className="leading-7 text-muted-foreground">الصفحة مافيهاش كلام يتعدل. اعمل صفحة جديدة بدالها.</p>;
    return (
        <div className="space-y-5">
            {first.length > 0 && <ul className="space-y-5">{first.map(line)}</ul>}
            {rest.length > 0 && <div>
                <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn("flex min-h-11 w-full items-center justify-between rounded-lg border px-4 text-sm font-semibold hover:bg-muted", FOCUS)}>عدّل الكلام سطر سطر<span className="flex items-center gap-2 font-normal text-muted-foreground">{counted(rest.length, "سطر", "سطرين", "سطور")}<ChevronDown className={cn("h-4 w-4 transition-transform motion-reduce:transition-none", all && "rotate-180")} /></span></button>
                {all && <ul className="space-y-4 pt-4">{rest.map(line)}</ul>}
            </div>}
            {changed.length > 0 && <div className="sticky bottom-0 -mx-5 border-t bg-background px-5 py-3"><Button className="h-11 w-full" disabled={!!x.busy || !!l.job} onClick={() => void save()}>{x.busy === "reword" && <Loader2 className="h-4 w-4 animate-spin" />}احفظ {counted(changed.length, "تعديل", "تعديلين", "تعديلات")} في الستور</Button></div>}
        </div>
    );
}
