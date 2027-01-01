"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpLeft, Check, ChevronDown, Ellipsis, Loader2, Power, RefreshCw, Square, TriangleAlert, X } from "lucide-react";
import { Choice, Num, counted } from "@/components/ads/ads-parts";
import { ago, CopyButton, MoneySplit, Picture } from "@/components/new-products/parts";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { testPlan, verdictOf } from "@/lib/finder/board";
import { moneyOf } from "@/lib/finder/rate";
import { previewDoc } from "@/lib/launch/page";
import { Dress } from "./designs";
import { LIMITS, manyIn, piecesOf } from "@/lib/launch/rules";
import { adShots, before, isChat, picked, STAGES, stageOf, type Check as Checked, type Job, type LaunchView, type Stage, type PageText } from "@/lib/launch/types";
import { cn } from "@/lib/utils";
import { AimPicker, DoorPicker } from "./aim";
import { NowPage } from "./redo-page";
import { Shots } from "./shots";
import type { LaunchState } from "./use-launch";

/**
 * A product on its way to its test campaign: five parts, one under the other, each telling in a line how it stands. The owner
 * decides in every one of them; money goes out by the last button only.
 */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring", ICON = cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground", FOCUS);
const PLACE: Record<Job["kind"], Stage> = { look: "media", page: "page", store: "store", ads: "ads", camp: "ads" };
const Lack = ({ list }: { list: string[] }) => list.length > 0 && <ul className="space-y-1 text-sm leading-6 text-muted-foreground">{list.map(t => <li key={t} className="flex items-start gap-2"><span aria-hidden className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />{t}</li>)}</ul>;
const Checks = ({ list }: { list: Checked[] }) => <ul className="space-y-1.5 text-sm leading-6">{list.map(c => <li key={c.say} className="flex items-start gap-2">{c.ok ? <Check className="mt-1 h-4 w-4 shrink-0 text-gain" /> : <X className="mt-1 h-4 w-4 shrink-0 text-loss" />}<span>{c.say}{c.note && <span className="text-muted-foreground">: {c.note}</span>}</span></li>)}</ul>;
const Field = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => <label className={cn("block space-y-1.5", className)}><span className="block text-sm">{label}</span>{children}</label>;
/** A box that saves when it is left, and follows what is saved when something else changed it. */
function Saved({ value, save, area, most, ...p }: { value: string; save: (v: string) => void; area?: boolean; most?: number; className?: string; placeholder?: string; dir?: "ltr" | "rtl" | "auto"; inputMode?: "numeric"; "aria-label"?: string; disabled?: boolean; onType?: (v: string) => void }) {
    const { onType, ...rest } = p, [s, setS] = useState({ from: value, now: value });
    if (s.from !== value) setS({ from: value, now: value });
    const props = { ...rest, value: s.now, maxLength: most, onChange: (e: { target: { value: string } }) => { setS({ ...s, now: e.target.value }); onType?.(e.target.value); }, onBlur: () => { if (s.now.trim() !== value.trim()) save(s.now.trim()); } };
    return area ? <Textarea {...props} className={cn("field-sizing-content leading-7", p.className)} /> : <Input {...props} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} className={cn("h-10", p.className)} />;
}
const numOf = (v: string) => { const n = Number(v.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d.]/g, "")); return n > 0 ? Math.round(n) : null; };

function Part({ stage, name, n, done, line, open, flip, children }: { stage: Stage; name: string; n: number; done: boolean; line: ReactNode; open: boolean; flip: () => void; children: ReactNode }) {
    return (
        <section className="border-t" aria-label={name}>
            <button type="button" aria-expanded={open} aria-controls={`launch-${stage}`} onClick={flip} className={cn("flex min-h-16 w-full items-center gap-3 px-5 py-3 text-start hover:bg-muted/50", FOCUS)}>
                <span aria-hidden className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums", done ? "bg-gain/15 text-gain" : open ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{done ? <Check className="h-4 w-4" /> : n}</span>
                <span className="min-w-0 flex-1"><span className="block font-bold">{name}</span>{line && <span className="block truncate text-sm leading-6 text-muted-foreground">{line}</span>}</span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
            </button>
            {open && <div id={`launch-${stage}`} className="space-y-6 px-5 pb-8 pt-2">{children}</div>}
        </section>
    );
}
/** What the owner wants changed, in their own words. */
function Wish({ say, hint, busy, go }: { say: string; hint: string; busy: boolean; go: (v: string) => Promise<boolean> }) {
    const [v, setV] = useState("");
    return <form className="flex gap-2" onSubmit={async e => { e.preventDefault(); if (v.trim().length > 2 && await go(v.trim())) setV(""); }}><Input aria-label={say} placeholder={hint} value={v} maxLength={500} onChange={e => setV(e.target.value)} className="h-10" /><Button type="submit" variant="outline" className="h-10" disabled={busy || v.trim().length < 3}>عدّل</Button></form>;
}

export function LaunchPanel({ x, close }: { x: LaunchState; close: () => void }) {
    const l = x.l;
    if (!l) return <div className="flex h-full items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />بيفتح المنتج</div>;
    return <Opened key={l.id} x={x} l={l} close={close} />;
}
function Opened({ x, l, close }: { x: LaunchState; l: LaunchView; close: () => void }) {
    // Its own page is changed where it stands: that is the first part.
    const place = (j: Job): Stage => l.redo && !l.page && j.kind === "page" && j.wish ? "product" : PLACE[j.kind];
    const now = stageOf(l), [open, setOpen] = useState<Stage | null>(now === "live" ? "ads" : now), [seen, setSeen] = useState(l.job?.at);
    // What begins to be done opens its own part.
    if (l.job && l.job.at !== seen) { setSeen(l.job.at); setOpen(place(l.job)); }
    // What we sell already has its page and its place: only its ads are made here.
    const stages = l.redo ? STAGES.map(s => ({ ...s, name: ({ product: "الصفحة دلوقتي", page: "صفحة جديدة بدالها", store: "تركيبها في الستور", ads: "الإعلانات" } as Partial<Record<Stage, string>>)[s.key] || s.name })) : l.ours ? STAGES.filter(s => s.key !== "page" && s.key !== "store") : STAGES;
    const part = (stage: Stage) => ({ stage, name: l.ours && !l.redo && stage === "ads" ? "الإعلانات" : l.ours && !l.redo && stage === "product" ? "المنتج" : stages.find(s => s.key === stage)!.name, n: stages.findIndex(s => s.key === stage) + 1, open: open === stage, flip: () => setOpen(open === stage ? null : stage) }), to = (s: Stage) => () => setOpen(s);
    const photos = picked(l, "photo").length, films = picked(l, "video").length, up = !!l.made?.store && !l.made.store.hidden, c = l.camp;
    const next = (s: Stage, say: string, ready: boolean) => <Button className="h-11 w-full" variant={ready ? "default" : "outline"} onClick={to(s)}>{say}<ArrowLeft className="h-4 w-4" /></Button>;
    return (
        <div className="flex h-full min-h-0 flex-col">
            <header className="flex items-center gap-3 px-5 py-3">
                <Picture src={picked(l, "photo")[0]?.src || l.picture} alt="" className="h-12 w-12 shrink-0 rounded-lg border bg-white" />
                <div className="min-w-0 flex-1"><h2 className="truncate font-bold leading-7">{l.name}</h2><p className="truncate text-sm text-muted-foreground">{l.code && <bdi>{l.code}</bdi>}{l.vendor && `${l.code ? "، " : ""}${l.vendor}`}</p></div>
                <DropdownMenu dir="rtl"><DropdownMenuTrigger aria-label="خيارات الإطلاق" className={ICON}><Ellipsis className="h-5 w-5" /></DropdownMenuTrigger><DropdownMenuContent align="end">{l.link && <DropdownMenuItem asChild><a href={l.link} target="_blank" rel="noreferrer"><ArrowUpLeft className="h-4 w-4" />بوست المورد</a></DropdownMenuItem>}<DropdownMenuItem onSelect={() => void x.archive()}><X className="h-4 w-4" />شيله من القايمة</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
                <button type="button" aria-label="اقفل اللوحة" onClick={close} className={ICON}><X className="h-5 w-5" /></button>
            </header>
            {l.job && <div role="status" className="mx-5 mb-3 flex items-center gap-3 rounded-xl bg-muted px-4 py-2.5"><Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" /><p className="min-w-0 flex-1 leading-6">{l.job.say}{!!l.job.waits && <span className="block text-sm text-muted-foreground">الموديلات المجانية زحمة، بيجرّب تاني لوحده.</span>}</p><Button variant="ghost" size="sm" onClick={() => void x.halt()}>وقّفه</Button></div>}
            {l.fault && !l.job && <p role="alert" className="mx-5 mb-3 flex items-start gap-2.5 whitespace-pre-line rounded-xl bg-amber-50 px-4 py-3 text-sm leading-7 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><TriangleAlert className="mt-1.5 h-4 w-4 shrink-0" />{l.fault}</p>}
            <div className="min-h-0 flex-1 overflow-y-auto border-b pb-6">
                {l.redo ? <Part {...part("product")} done={!!l.redo.up || !!l.redo.said && !l.redo.draft?.length} line={l.redo.draft?.length ? `${counted(l.redo.draft.length, "سطر متعدل", "سطرين متعدلين", "سطور متعدلة")} مستني تحفظهم` : l.redo.up ? "الصفحة الجديدة راكبة" : l.redo.said ? "كلامها اتعدل واتحفظ" : l.redo.kind}><NowPage x={x} l={l} anew={to("media")} wish={<Wish say="عايز تغيّر إيه في الصفحة؟" hint="مثلاً: خلي العنوان عن الشغل من السرير" busy={!!l.job || !!x.busy} go={v => x.run("page", v)} />} /></Part>
                : <Part {...part("product")} done={!!l.price && !!l.cost && !!l.code && l.price > l.cost && l.facts.trim().length >= 25} line={l.price ? <>بيع <Num v={l.price} /> ج{l.cost ? <>، تكلفة <Num v={l.cost} /> ج</> : ""}</> : "حدد السعر"}>{l.ours ? <Sold x={x} l={l} /> : <Product x={x} l={l} />}{next("media", "التالي: الصور والفيديوهات", !!l.price && !!l.cost)}</Part>}
                <Part {...part("media")} done={l.ours && !l.redo ? photos + films > 0 : photos > 0} line={photos + films ? [films && counted(films, "فيديو", "فيديوهين", "فيديوهات"), photos && counted(photos, "صورة", "صورتين", "صور")].filter(Boolean).join(" و") : "اختار اللي يعجبك"}><Shots x={x} l={l} />{l.ours && !l.redo ? next("ads", "التالي: الإعلانات", photos + films > 0) : next("page", l.redo ? "التالي: الصفحة الجديدة" : "التالي: صفحة البيع", photos > 0)}</Part>
                {(!l.ours || l.redo) && <><Part {...part("page")} done={!!l.page} line={l.page ? l.page.hook : "بتتكتب وتشوفها قبل ما تنزل"}><Page x={x} l={l} />{l.page && next("store", l.redo ? "التالي: تركيبها" : "التالي: السيستم والستور", true)}</Part>
                <Part {...part("store")} done={l.redo ? !!l.redo.up && !l.stale.store : up && !!l.made?.system} line={l.redo ? l.redo.up ? l.stale.store ? "فيه تعديل لسه مانزلش الستور" : "راكبة والعملاء شايفينها" : "مكان القديمة، بنفس اللينك والسعر" : up ? l.stale.store ? "فيه تعديل لسه مانزلش الستور" : "نازل وظاهر للعملاء" : l.made?.store ? "نازل ومخفي" : "السيستم وإيزي أوردرز مع بعض"}><Store x={x} l={l} />{(l.redo ? l.redo.up : up) && next("ads", l.redo ? "التالي: الإعلانات" : "التالي: كامبين الاختبار", !l.stale.store)}</Part></>}
                <Part {...part("ads")} done={!!c?.onAt} line={c?.on ? "شغال" : c?.onAt ? "واقف" : c?.ready && !l.stale.camp ? "جاهز، مستني تشغّله" : l.into ? `جوه كامبين ${l.into.name}` : `${l.ad?.daily || 150} ج في اليوم${isChat(l) ? "، رسايل" : ""}`}><Ads x={x} l={l} /></Part>
            </div>
        </div>
    );
}

// ------------------------------------------------------------------ 1. the product

function Product({ x, l }: { x: LaunchState; l: LaunchView }) {
    const [typed, setTyped] = useState<{ price?: string; cost?: string }>({}), price = typed.price !== undefined ? numOf(typed.price) : l.price, cost = typed.cost !== undefined ? numOf(typed.cost) : l.cost, up = !!l.made?.store;
    const money = price && cost && l.sums ? moneyOf(price, cost, l.sums) : null, save = (k: "price" | "cost") => (v: string) => { setTyped(t => ({ ...t, [k]: undefined })); void x.patch({ [k]: numOf(v) }); };
    return (
        <>
            <div className="grid grid-cols-2 gap-3">
                <Field label="سعر البيع (ج)"><Saved inputMode="numeric" value={String(l.price ?? "")} onType={v => setTyped({ ...typed, price: v })} save={save("price")} className="h-12 text-xl font-bold tabular-nums" /></Field>
                <Field label="تكلفته عليك (ج)"><Saved inputMode="numeric" value={String(l.cost ?? "")} onType={v => setTyped({ ...typed, cost: v })} save={save("cost")} className="h-12 text-xl tabular-nums" /></Field>
            </div>
            {money && <div className="space-y-2"><MoneySplit money={money} /><p className="text-sm leading-6 text-muted-foreground">من كل أوردر متسلّم، بمتوسط الشحن والمرتجع والإعلان عندك.</p></div>}
            <Field label="مواصفات المنتج"><Saved area value={l.facts} most={2500} save={v => void x.patch({ facts: v })} className="min-h-32" placeholder={"المقاس، الخامة، بييجي معاه إيه، بيستخدم في إيه"} /><span className="block text-sm leading-6 text-muted-foreground">الصفحة والإعلان مابيقولوش حاجة مش مكتوبة هنا.</span>{manyIn(l.facts) && <span className="mt-1 block text-sm leading-6 text-amber-800 dark:text-amber-300">شكل المنتج له أكتر من لون أو مقاس، والفورم في الستور مابتخيّرش العميل. سيب هنا اللي هتبيعه بس.</span>}</Field>
            <div className="grid grid-cols-2 gap-3">
                <Field label="اسم المنتج" className="col-span-2"><Saved value={l.name} most={90} save={v => void x.patch({ name: v })} /></Field>
                <Field label="الاسم بالإنجليزي"><Saved dir="ltr" value={l.en} most={70} disabled={up} save={v => void x.patch({ en: v })} /></Field>
                <Field label="الكود"><Saved dir="ltr" value={l.code} most={7} disabled={up} save={v => void x.patch({ code: v })} /></Field>
            </div>
            {up && <p className="text-sm text-muted-foreground">الاسم الإنجليزي والكود بقوا في لينك المنتج، فمابيتغيروش.</p>}
        </>
    );
}

/** One we sell already: its price and cost are changed where they are kept. */
function Sold({ x, l }: { x: LaunchState; l: LaunchView }) {
    const money = l.price && l.cost && l.sums ? moneyOf(l.price, l.cost, l.sums) : null, s = l.made?.store;
    return (
        <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 leading-7">
                <dt className="text-muted-foreground">السعر</dt><dd className="font-semibold">{l.price ? <><Num v={l.price} /> ج</> : "مش مكتوب"}{l.cost && <span className="font-normal text-muted-foreground">، تكلفته <Num v={l.cost} /> ج</span>}</dd>
                <dt className="text-muted-foreground">صفحته</dt><dd className="min-w-0">{s && !s.hidden && s.url ? <a href={s.url} target="_blank" rel="noreferrer" dir="ltr" className={cn("block truncate rounded text-end text-primary hover:underline", FOCUS)}>{s.url.replace(/^https:\/\/(?:www\.)?/, "")}</a> : s ? "مخفية في الستور، فينفعله إعلان رسايل بس" : "مالوش صفحة بالكود ده، فينفعله إعلان رسايل بس"}</dd>
                {l.into && <><dt className="text-muted-foreground">الكامبين</dt><dd>{l.into.name}</dd></>}
            </dl>
            {money && <div className="space-y-2"><MoneySplit money={money} /><p className="text-sm leading-6 text-muted-foreground">من كل أوردر متسلّم، بمتوسط الشحن والمرتجع والإعلان عندك.</p></div>}
            <Field label="اسم المنتج في الإعلان"><Saved value={l.name} most={90} save={v => void x.patch({ name: v })} /></Field>
            <Field label="مواصفات المنتج"><Saved area value={l.facts} most={2500} save={v => void x.patch({ facts: v })} className="min-h-32" placeholder={"المقاس، الخامة، بييجي معاه إيه، بيستخدم في إيه"} /><span className="block text-sm leading-6 text-muted-foreground">متاخدة من صفحته. الإعلان مابيقولش حاجة مش مكتوبة هنا.</span></Field>
        </>
    );
}

// ------------------------------------------------------------------ 3. the page

const PIECE: Record<string, string> = { title: "اسم المنتج في الستور", label: "سطر فوق العنوان", hook: "العنوان", lead: "الكلام اللي تحته", cta: "الزرار", facts: "حقيقة", "scene.title": "عنوان الاستخدام", "scene.text": "كلام الاستخدام", "demo.title": "عنوان الفيديو", "demo.text": "كلام الفيديو", captions: "تحت الصورة", "order.title": "عنوان الطلب", "order.text": "كلام الطلب", meta: "وصف جوجل", about: "وصف المنتج" };
function pieceName(at: string): string {
    const [k, i, f] = at.split("."), n = Number(i) + 1;
    return PIECE[at] || (k === "steps" ? `خطوة ${n}${f === "text" ? "، شرحها" : ""}` : k === "faq" ? `${f === "q" ? "سؤال" : "إجابة"} ${n}` : `${PIECE[k] || k} ${n}`);
}
function Page({ x, l }: { x: LaunchState; l: LaunchView }) {
    const p = l.page, lack = before(l, "page"), busy = !!l.job || !!x.busy, ready = !!p, early = l.job?.kind === "page" && l.job.draft && !Array.isArray(l.job.draft) ? l.job.draft as PageText : null;
    return (
        <>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
                <div className="space-y-2"><p className="text-sm">بنكلّم مين</p><Choice label="بنكلّم مين" value={l.voice} onChange={v => void x.patch({ voice: v })} options={[{ value: "she", label: "بنت أو ست" }, { value: "he", label: "الكل" }]} /></div>
            </div>
            {l.redo && !early && <Field label="مواصفات المنتج"><Saved area value={l.facts} most={2500} save={v => void x.patch({ facts: v })} className="min-h-32" placeholder={"المقاس، الخامة، بييجي معاه إيه، بيستخدم في إيه"} /><span className="block text-sm leading-6 text-muted-foreground">متاخدة من صفحته القديمة. راجعها: الصفحة الجديدة مابتقولش حاجة مش مكتوبة هنا.</span></Field>}
            {!ready && !early && <><Lack list={lack} /><Button className="h-11 w-full" disabled={busy || lack.length > 0} onClick={() => void x.run("page")}>{l.redo ? "اكتب الصفحة الجديدة" : "اكتب صفحة البيع"}</Button></>}
            {early && <><p className="text-sm text-muted-foreground">دي لسه مسودة، بتتراجع دلوقتي.</p><iframe title="مسودة الصفحة" sandbox="" srcDoc={previewDoc(l, early)} className="mx-auto h-[640px] w-full max-w-[400px] rounded-[1.75rem] border-[6px] border-foreground/20 bg-white" /></>}
            {p && !early && <>
                <Dress l={l} p={p} set={q => void x.patch(q)} />
                <iframe title={`صفحة ${p.title} زي ما هتبان على الموبايل`} sandbox="" srcDoc={previewDoc(l, p)} className="mx-auto h-[640px] w-full max-w-[400px] rounded-[1.75rem] border-[6px] border-foreground/80 bg-white" />
                {l.odd.length > 0 && <p className="text-sm leading-7 text-amber-700 dark:text-amber-400">راجع الكلمات دي، مش مألوفة عندنا: {l.odd.slice(0, 8).join("، ")}</p>}
                <Wish say="عايز تغيّر إيه في الصفحة؟" hint="مثلاً: خلي العنوان عن ضيق المطبخ" busy={busy} go={v => x.run("page", v)} />
                <details className="group"><summary className={cn("flex min-h-11 cursor-pointer list-none items-center justify-between rounded-lg border px-4 text-sm font-semibold [&::-webkit-details-marker]:hidden", FOCUS)}>عدّل الكلام بنفسك<ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" /></summary>
                    <div className="space-y-4 pt-4">{piecesOf(p).map(([at, text, most]) => <Field key={at} label={pieceName(at)}><Saved area={most > 60} value={text} most={most + 20} save={v => void x.patch({ piece: { of: "page", at, text: v } })} /></Field>)}</div>
                </details>
                <Button variant="ghost" className="w-full" disabled={busy || lack.length > 0} onClick={() => void x.run("page")}><RefreshCw className="h-4 w-4" />اكتبها من جديد</Button>
            </>}
        </>
    );
}

// ------------------------------------------------------------------ 4. our system and the store

function Store({ x, l }: { x: LaunchState; l: LaunchView }) {
    const s = l.made?.store, up = !!s && !s.hidden, lack = before(l, "store"), busy = !!l.job || !!x.busy;
    if (l.redo) return (
        <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 leading-7">
                <dt className="text-muted-foreground">بيتغيّر</dt><dd>كلام الصفحة وصورها وتصميمها، والطلب بيبقى من نفس الصفحة</dd>
                <dt className="text-muted-foreground">بيفضل</dt><dd>اللينك والاسم والسعر{l.price && <> (<Num v={l.price} /> ج)</>} والعروض والألوان والريفيوهات</dd>
            </dl>
            {s?.checks && !l.stale.store && l.redo.up && <Checks list={s.checks} />}
            {!l.redo.up && <Lack list={lack} />}
            {(!l.redo.up || l.stale.store) && <Button className="h-11 w-full" disabled={busy || lack.length > 0} onClick={() => void x.run("store")}>{l.redo.up ? "حدّث الصفحة في الستور" : "ركّبها مكان القديمة"}</Button>}
            {!l.redo.up && <p className="text-sm leading-6 text-muted-foreground">القديمة بتتحفظ الأول. لو حاجة طلعت مش مظبوطة بترجع لوحدها، وتقدر ترجّعها في أي وقت من «الصفحة دلوقتي».</p>}
        </>
    );
    return (
        <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 leading-7">
                <dt className="text-muted-foreground">في السيستم</dt><dd>{l.made?.system ? "متضاف" : "هيتضاف"}{l.code && <>، كود <bdi className="font-semibold">{l.code}</bdi></>}{l.cost && <>، تكلفة <Num v={l.cost} /> ج</>}</dd>
                <dt className="text-muted-foreground">في الستور</dt><dd>{l.page?.title || l.name}{l.price && <>، بـ <Num v={l.price} /> ج</>}</dd>
                <dt className="text-muted-foreground">الطلب</dt><dd>من الصفحة نفسها، والدفع عند الاستلام</dd>
            </dl>
            {up && s.url && <div className="space-y-2"><a href={s.url} target="_blank" rel="noreferrer" dir="ltr" className={cn("block truncate rounded-lg border px-4 py-3 text-sm font-medium text-primary hover:bg-muted", FOCUS)}>{s.url.replace("https://www.", "")}</a><div className="flex flex-wrap gap-1"><CopyButton text={s.url}>انسخ اللينك</CopyButton></div></div>}
            {s?.checks && !l.stale.store && <Checks list={s.checks} />}
            {!up && <Lack list={lack} />}
            {(!up || l.stale.store) && <Button className="h-11 w-full" disabled={busy || lack.length > 0} onClick={() => void x.run("store")}>{up ? "حدّث الستور والسيستم" : s ? "كمّل إضافته وأظهره للعملاء" : "ضيفه للسيستم والستور"}</Button>}
            {!s && <p className="text-sm leading-6 text-muted-foreground">بينزل مخفي الأول، ويتراجع، وبعدين يظهر للعملاء.</p>}
        </>
    );
}

// ------------------------------------------------------------------ 5. the test

const whenSay = (iso: string | null | undefined) => iso ? new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" }).format(Date.parse(iso)) : "";
function Ads({ x, l }: { x: LaunchState; l: LaunchView }) {
    const [sure, setSure] = useState(false), [opened] = useState(() => Date.now()), c = l.camp, plan = l.ad, busy = !!l.job || !!x.busy, shots = adShots(l), money = l.price && l.cost && l.sums ? moneyOf(l.price, l.cost, l.sums) : null, test = money && testPlan(money);
    const texts = plan?.texts || [], lack = before(l, "camp").filter(t => !/نصوص الإعلان/.test(t)), ready = !!c?.ready && !l.stale.camp, ran = !!c?.onAt, daily = plan?.daily ?? 150, start = plan?.start ?? "morning", chat = isChat(l), into = l.into, aimed = { audience: "class" as const, ages: [22, 55] as [number, number], ...plan }, page = !!l.made?.store && !l.made.store.hidden || !l.ours, set = (p: Partial<typeof aimed>) => void x.patch({ plan: p });
    const v = c?.now && money && !chat ? verdictOf({ incoming: 0, waiting: 0, confirmed: 0, delivered: 0, returned: 0, cancelled: 0, spend: c.now.spend, ad_orders: c.now.buys }, money) : null;
    if (ran && c) return (
        <>
            <p className="leading-7">{c.on ? c.startAt && Date.parse(c.startAt) > opened ? <>هيبدأ {whenSay(c.startAt)}.</> : <>شغال من {whenSay(c.startAt || c.onAt)}.</> : into ? "الإعلانات الجديدة واقفة." : "الكامبين واقف، ومفيش صرف."} <span className="text-muted-foreground">{into ? `جوه كامبين «${into.name}».` : <><Num v={daily} /> ج في اليوم.</>}</span></p>
            {c.now ? <div className="space-y-3">
                <dl className="grid grid-cols-3 gap-3">{[["صرف", c.now.spend, "ج"], ...(chat ? [["رسايل", c.now.chats || 0, ""], ["تكلفة الرسالة", c.now.chats ? c.now.spend / c.now.chats : null, "ج"]] : [["أوردرات", c.now.buys, ""], ["تكلفة الأوردر", c.now.buys ? c.now.spend / c.now.buys : null, "ج"]])].map(([k, n, u]) => <div key={k as string}><dt className="text-sm text-muted-foreground">{k}</dt><dd className="text-2xl font-bold">{n === null ? <span aria-label="مفيش لسه">–</span> : <Num v={Math.round(n as number)} />} <span className="text-sm font-normal text-muted-foreground">{u}</span></dd></div>)}</dl>
                {v && <p className="leading-7"><b className={v.tone === "good" ? "text-gain" : v.tone === "bad" ? "text-loss" : ""}>{v.word}</b>: {v.line}</p>}
                <p className="text-sm text-muted-foreground"><Num v={c.now.clicks} /> ضغطة، {c.now.ctr.toFixed(1)}% من اللي شافوه ضغطوا. اتقرا {ago(c.now.at, true)}.</p>
            </div> : test && !chat && !into && <p className="leading-7 text-muted-foreground">سيبه {test.days} أيام من غير تعديل. لو صرف <Num v={test.stopAt} /> ج ومجابش أوردر، وقّفه.</p>}
            <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => void x.numbers()}>{x.busy === "numbers" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}اقرا الأرقام</Button>{c.on ? <Button variant="outline" disabled={busy} onClick={() => void x.power(false)}><Square className="h-4 w-4" />{into ? "وقّف الإعلانات الجديدة" : "وقّف الكامبين"}</Button> : <Button variant="outline" disabled={busy} onClick={() => setSure(true)}><Power className="h-4 w-4" />شغّله تاني</Button>}</div>
            <Sure open={sure} setOpen={setSure} go={() => void x.power(true)} daily={daily} start="now" ads={c.ads.length} code={l.code} into={into} />
        </>
    );
    return (
        <>
            {into ? <p className="leading-7">الإعلانات الجديدة هتتضاف جوه كامبين <b>{into.name}</b>، بنفس جمهوره وميزانيته.{into.old && <> ولما تشغّلها، الإعلان القديم «{into.oldName}» هيقف.</>}</p> : <>
                <DoorPicker v={aimed} set={set} ask={x.ask} page={page} />
                <div className="grid grid-cols-[8rem_1fr] items-end gap-x-4 gap-y-5">
                    <Field label="في اليوم (ج)"><Saved inputMode="numeric" value={String(daily)} save={s => void x.patch({ plan: { daily: numOf(s) || 150 } })} className="text-lg font-bold tabular-nums" /></Field>
                    <div className="space-y-1.5"><p className="text-sm">يبدأ</p><Choice label="يبدأ إمتى" value={start} onChange={s => void x.patch({ plan: { start: s } })} options={[{ value: "morning", label: "6 الصبح" }, { value: "now", label: "أول ما أشغّله" }]} /></div>
                </div>
                <div className="space-y-2"><h4 className="text-sm">مين يشوفه</h4><AimPicker v={aimed} set={set} ask={x.ask} /></div>
            </>}
            {texts.length > 0 && (plan?.wrote || "site") !== (chat ? "chat" : "site") && <p className="text-sm leading-6 text-amber-700 dark:text-amber-400">النصوص دي مكتوبة لإعلان {chat ? "بيفتح الصفحة" : "رسايل"}. هتتكتب من جديد لوحدها لما تجهّز الكامبين.</p>}
            {texts.length > 0 && <ol className="space-y-5">{texts.map((t, i) => (
                <li key={i} className="grid grid-cols-[5.5rem_1fr] gap-3">
                    <span className="self-start overflow-hidden rounded-lg bg-muted">{shots[i] && (shots[i].thumb || shots[i].kind === "photo" ? <Picture src={shots[i].thumb || shots[i].src} alt={`إعلان ${i + 1}`} className="aspect-[9/16] w-full" /> : <video src={`${shots[i].src}#t=0.6`} preload="metadata" muted playsInline aria-label={`فيديو إعلان ${i + 1}`} className="aspect-[9/16] w-full object-cover" />)}</span>
                    <div className="min-w-0 space-y-2"><Saved aria-label={`نص إعلان ${i + 1}`} area value={t.text} most={LIMITS.adText + 60} save={s => void x.patch({ piece: { of: "ad", at: `${i}.text`, text: s } })} className="min-h-40 text-sm" /><Saved aria-label={`عنوان إعلان ${i + 1}`} value={t.title} most={LIMITS.adTitle + 10} save={s => void x.patch({ piece: { of: "ad", at: `${i}.title`, text: s } })} className="font-semibold" /></div>
                </li>
            ))}</ol>}
            {texts.length > 0 && <Wish say="عايز تغيّر إيه في الإعلانات؟" hint="مثلاً: خلي التاني أقصر" busy={busy} go={s => x.run("ads", s)} />}
            {texts.length > 0 && texts.length !== shots.length && <p className="text-sm leading-6 text-amber-700 dark:text-amber-400">عدد النصوص ({texts.length}) مش قد الفيديوهات المختارة ({shots.length}). اكتبها تاني.</p>}
            <Lack list={lack} />
            {ready && c ? <><Checks list={c.checks} /><Button className="h-12 w-full text-base" disabled={busy} onClick={() => setSure(true)}><Power className="h-5 w-5" />{into ? "شغّل الإعلانات الجديدة" : "شغّل الكامبين"}</Button></>
                : <><Button className="h-11 w-full" disabled={busy || lack.length > 0} onClick={() => void x.run("camp")}>{c && l.stale.camp ? "جهّزه تاني بالتعديل الجديد" : into ? "جهّز الإعلانات الجديدة" : "جهّز الكامبين"}</Button><p className="text-sm leading-6 text-muted-foreground">{texts.length ? "" : "بيكتب نص لكل فيديو، و"}بيتعمل على ميتا وهو واقف. الصرف بيبدأ لما تدوس «شغّل» بعد ما تراجعه.</p>{c && !c.ready && !l.job && !l.stale.camp && c.checks.length > 0 && <Checks list={c.checks} />}</>}
            {texts.length > 0 ? <Button variant="ghost" className="w-full" disabled={busy} onClick={() => void x.run("ads")}><RefreshCw className="h-4 w-4" />اكتب النصوص من جديد</Button> : <Button variant="ghost" className="w-full" disabled={busy || !shots.length} onClick={() => void x.run("ads")}>اكتب النصوص بس</Button>}
            <Sure open={sure} setOpen={setSure} go={() => void x.power(true)} daily={daily} start={start} ads={c?.ads.length || shots.length} code={l.code} into={into} {...(chat || into ? {} : { stopAt: test?.stopAt, days: test?.days })} />
        </>
    );
}
/** The one question before money goes out. */
function Sure({ open, setOpen, go, daily, start, ads, code, stopAt, days, into }: { open: boolean; setOpen: (o: boolean) => void; go: () => void; daily: number; start: "now" | "morning"; ads: number; code: string; stopAt?: number; days?: number; into?: LaunchView["into"] }) {
    return (
        <AlertDialog open={open} onOpenChange={setOpen}>
            <AlertDialogContent dir="rtl">
                <AlertDialogHeader className="text-start"><AlertDialogTitle>{into ? "تشغّل الإعلانات الجديدة؟" : <>تشغّل كامبين <bdi>{code}</bdi>؟</>}</AlertDialogTitle><AlertDialogDescription asChild><div className="space-y-2 leading-7">{into ? <><p>{counted(ads, "إعلان جديد", "إعلانين جداد", "إعلانات جديدة")} جوه كامبين «{into.name}»، من نفس ميزانيته.</p>{into.old && <p>الإعلان القديم «{into.oldName}» هيقف.</p>}</> : <><p>هيصرف <b className="text-foreground">{daily.toLocaleString("en-US")} ج في اليوم</b> من الحساب الإعلاني، لحد ما توقّفه.</p><p>{counted(ads, "إعلان", "إعلانين", "إعلانات")}، {start === "now" ? "ويبدأ دلوقتي" : "ويبدأ 6 الصبح الجاي"}.</p></>}{stopAt && <p>سيبه {days} أيام من غير تعديل. لو صرف {stopAt.toLocaleString("en-US")} ج ومجابش أوردر، وقّفه.</p>}</div></AlertDialogDescription></AlertDialogHeader>
                <AlertDialogFooter><AlertDialogCancel>لسه</AlertDialogCancel><AlertDialogAction onClick={go}>شغّله</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
