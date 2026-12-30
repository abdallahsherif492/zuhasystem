"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpLeft, Check, ChevronDown, Clapperboard, Loader2, Pencil, Rocket, RotateCcw, TriangleAlert } from "lucide-react";
import { counted, Num } from "@/components/ads/ads-parts";
import { ago, CopyButton, Picture, Rating } from "@/components/new-products/parts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Step, Turn } from "@/lib/finder/talk";
import { cn } from "@/lib/utils";
import { AdsCards, type AdsPress } from "./ads-cards";
import { LINK, Media } from "./media";
import type { AssistantState } from "./use-assistant";

/** A chat as it is read: the question in its bubble, how it was looked for, the answer in plain text, then what was found. */

export interface Acts extends Pick<AssistantState, "send" | "retry" | "media"> { see: (id: string) => Promise<void>; take: (item: string) => Promise<void>; /** Its launch, open beside the chat. */ launch: (id: string) => void; /** «ابدأ إطلاقه» on a card. */ begin: (item: string) => Promise<void>; /** The ads' cards. */ ads: AdsPress }
type Item = Turn["items"][number];
const COLUMN = "mx-auto w-full max-w-3xl", WIDE = "mx-auto w-full max-w-5xl";

// ------------------------------------------------------------------ the text

const bold = (s: string): ReactNode => s.split(/\*\*(.+?)\*\*/g).map((x, i) => i % 2 ? <strong key={i} className="font-semibold">{x}</strong> : <Fragment key={i}>{x}</Fragment>);
/** The little that these answers use: paragraphs, bold, titles, and lists. */
export function Rich({ text }: { text: string }) {
    const blocks: { kind: "p" | "ul" | "ol" | "h"; lines: string[] }[] = [];
    for (const raw of text.split("\n")) {
        const l = raw.trim(), kind = /^[-*•]\s+/.test(l) ? "ul" : /^\d+[.)-]\s+/.test(l) ? "ol" : /^#{1,4}\s/.test(l) ? "h" : "p", line = kind === "p" ? l : l.replace(/^(?:[-*•]|\d+[.)-]|#{1,4})\s+/, "");
        if (!l) { blocks.push({ kind: "p", lines: [] }); continue; }
        const last = blocks.at(-1);
        if (last && last.kind === kind && last.lines.length && kind !== "h") last.lines.push(line); else blocks.push({ kind, lines: [line] });
    }
    return (
        <div className="space-y-3 leading-8">
            {blocks.filter(b => b.lines.length).map((b, i) => b.kind === "ul" ? <ul key={i} className="list-disc space-y-1 ps-6 marker:text-muted-foreground">{b.lines.map((l, k) => <li key={k}>{bold(l)}</li>)}</ul>
                : b.kind === "ol" ? <ol key={i} className="list-decimal space-y-1 ps-6 marker:text-muted-foreground">{b.lines.map((l, k) => <li key={k}>{bold(l)}</li>)}</ol>
                : b.kind === "h" ? <h3 key={i} className="pt-2 font-bold">{bold(b.lines[0])}</h3> : <p key={i} className="whitespace-pre-line">{bold(b.lines.join("\n"))}</p>)}
        </div>
    );
}

// ------------------------------------------------------------------ how it looked

const found = (s: Step) => s.error ? s.error : s.n === null ? "" : s.n ? counted(s.n, "نتيجة", "نتيجتين", "نتايج") : "مالقاش";
function Steps({ t }: { t: Turn }) {
    const [open, setOpen] = useState(false), working = t.state === "working", now = t.steps.findLast(s => !s.done);
    if (!working && !t.steps.length) return null;
    const line = working ? now?.say || (t.waits ? "الموديلات المجانية زحمة، بيجرّب تاني" : t.text ? "بيكمّل" : t.steps.length ? "بيراجع اللي لقاه ويكتب" : "بيفكّر") : `دوّر في ${counted(t.steps.length, "مكان", "مكانين", "أماكن")}`;
    return (
        <div className="text-sm">
            <button type="button" aria-expanded={open} disabled={!t.steps.length} onClick={() => setOpen(!open)} className="flex min-h-9 max-w-full items-center gap-2 rounded-lg text-start text-muted-foreground outline-none enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                {working && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />}<span role={working ? "status" : undefined} className="leading-6">{line}</span>{t.steps.length > 0 && <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
            </button>
            {open && (
                <ul className="mt-2 space-y-2 border-s-2 ps-4 leading-6 text-muted-foreground">
                    {t.steps.map((s, i) => <li key={i} className="flex items-start gap-2">{!s.done ? <Loader2 className="mt-1 h-4 w-4 shrink-0 animate-spin" /> : s.error ? <TriangleAlert className="mt-1 h-4 w-4 shrink-0 text-amber-600" /> : <Check className="mt-1 h-4 w-4 shrink-0 text-gain" />}<span>{s.say}{s.done && found(s) && `: ${found(s)}`}</span></li>)}
                </ul>
            )}
        </div>
    );
}

// ------------------------------------------------------------------ one question and its answer

export function Ask({ text, picture, edit }: { text: string; picture?: string | null; edit?: (text: string) => Promise<boolean> }) {
    const [draft, setDraft] = useState<string | null>(null);
    if (draft !== null && edit) return (
        <form className="ms-auto w-full max-w-xl space-y-3 rounded-2xl bg-muted p-3" onSubmit={e => { e.preventDefault(); if (draft.trim().length > 1) { void edit(draft.trim()); setDraft(null); } }}>
            <textarea value={draft} onChange={e => setDraft(e.target.value)} autoFocus rows={2} maxLength={2000} aria-label="عدّل السؤال" className="field-sizing-content max-h-64 w-full resize-none rounded-lg bg-background px-3 py-2 leading-7 outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setDraft(null)}>إلغاء</Button><Button type="submit">ابعت</Button></div>
        </form>
    );
    return (
        <div className="group flex flex-col items-end gap-1.5">
            {picture && <Picture src={picture} alt="الصورة اللي اتبعتت" className="h-40 w-40 rounded-2xl border bg-white" />}
            <div className="flex w-full items-center justify-end gap-1">
            {edit && <button type="button" onClick={() => setDraft(text)} aria-label="عدّل السؤال" title="عدّل السؤال" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring sm:opacity-0 sm:group-hover:opacity-100"><Pencil className="h-4 w-4" /></button>}
                <p dir="auto" className="w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-2.5 leading-7">{text}</p>
            </div>
        </div>
    );
}

export function TurnView({ t, last, busy, acts }: { t: Turn; last: boolean; busy: boolean; acts: Acts }) {
    const top = useRef<HTMLElement>(null), began = useRef(false), open = t.items.filter(i => i.open), cards = t.items.filter(i => !i.open), idle = last && !busy;
    // A new question comes to the top, where its answer will be read.
    useEffect(() => { if (last && t.state === "working" && !began.current) { began.current = true; top.current?.scrollIntoView({ block: "start", behavior: "smooth" }); } }, [last, t.state]);
    return (
        <article ref={top} className={cn("scroll-mt-16 space-y-5", last && t.state === "working" && "min-h-[50dvh]")}>
            <div className={cn(COLUMN, "space-y-4")}>
                <Ask text={t.ask} picture={t.picture} edit={idle && !Object.keys(t.ads?.did || {}).length ? acts.retry : undefined} />
                <Steps t={t} />
                {t.text && (t.state === "failed" ? <p className="flex items-start gap-2.5 rounded-xl bg-amber-50 px-4 py-3 leading-7 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><TriangleAlert className="mt-1.5 h-4 w-4 shrink-0" />{t.text}</p> : <Rich text={t.text} />)}
                {t.state === "stopped" && <p className="text-muted-foreground">وقّفته قبل ما يخلص.</p>}
            </div>
            {t.ads && <div className={COLUMN}><AdsCards card={t.ads} at={t.at} ask={t.ask} last={idle} acts={acts.ads} /></div>}
            {t.launch && t.state !== "working" && <div className={COLUMN}><button type="button" onClick={() => acts.launch(t.launch!)} className="flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 py-3 text-start outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><Rocket className="h-5 w-5 shrink-0 text-primary" /><span className="flex-1 font-semibold">لوحة الإطلاق</span><ArrowUpLeft className="h-4 w-4 text-muted-foreground" /></button></div>}
            {open.map(i => (
                <section key={i.id} className={cn(WIDE, "space-y-4")} aria-label={i.name}>
                    {(open.length > 1 || i.kind !== "idea") && <h3 className="flex items-center gap-3 text-lg font-bold"><Picture src={i.picture} alt="" className="h-12 w-12 rounded-lg border bg-white" />{i.name}</h3>}
                    <Media i={i} />
                </section>
            ))}
            {cards.length > 0 && <Cards items={cards} acts={acts} />}
            {!!t.more?.length && (
                <details className={cn("group", WIDE)}>
                    <summary className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center rounded-xl border px-4 text-sm font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"><span className="group-open:hidden">لقى كمان {counted(t.more.length, "منتج", "منتجين", "منتجات")}، اعرضهم</span><span className="hidden group-open:inline">اخفي الباقي</span></summary>
                    <div className="mt-6"><Cards items={t.more} acts={acts} /></div>
                </details>
            )}
            {t.state !== "working" && (
                <div className={cn(COLUMN, "space-y-4")}>
                    <div className="-mx-2.5 flex flex-wrap items-center text-muted-foreground">
                        {t.text && t.state === "done" && <CopyButton text={t.text}>انسخ الرد</CopyButton>}
                        {idle && !Object.keys(t.ads?.did || {}).length && <button type="button" onClick={() => void acts.retry()} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><RotateCcw className="h-4 w-4" />جرّب تاني</button>}
                        {t.model && t.state === "done" && <span className="ms-auto px-2.5 text-xs"><bdi>{t.model}</bdi></span>}
                    </div>
                    {idle && t.next.length > 0 && <ul className="divide-y border-y">{t.next.map(n => <li key={n}><button type="button" onClick={() => void acts.send(n, null)} className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-start leading-6 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">{n}<ArrowUpLeft className="h-4 w-4 shrink-0 text-muted-foreground" /></button></li>)}</ul>}
                </div>
            )}
        </article>
    );
}

// ------------------------------------------------------------------ products

function Cards({ items, acts }: { items: Item[]; acts: Acts }) {
    const [media, setMedia] = useState<string | null>(null), [busy, setBusy] = useState(false), i = items.find(x => x.id === media);
    const show = async (x: Item) => { setMedia(x.id); if (x.reels && x.photos) return; setBusy(true); await acts.media(x.id); setBusy(false); };
    return (
        <>
            <ul className={cn(items.length > 3 ? cn(WIDE, "lg:grid-cols-4") : COLUMN, "grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3")}>{items.map(x => <Card key={x.id} i={x} acts={acts} show={() => void show(x)} />)}</ul>
            <Sheet open={!!i} onOpenChange={o => { if (!o) setMedia(null); }}>
                <SheetContent side="left" dir="rtl" className="w-full gap-0 overflow-y-auto sm:max-w-2xl [&>button]:left-4 [&>button]:right-auto">
                    <SheetHeader className="px-5 pb-2 pt-6 text-start"><SheetTitle className="pe-0 ps-0 text-xl leading-8">{i?.name}</SheetTitle><SheetDescription className="sr-only">فيديوهات وصور المنتج</SheetDescription></SheetHeader>
                    {i && <div className="px-5 pb-10 pt-3"><Media i={i} busy={busy} narrow /></div>}
                </SheetContent>
            </Sheet>
        </>
    );
}

const WHERE: Record<Item["kind"], string> = { rated: "بوست المورد", post: "بوست المورد", rival: "صفحته عندهم", ad: "صفحة المنتج", ours: "افتحه", idea: "الفيديو" };
function Card({ i, acts, show }: { i: Item; acts: Acts; show: () => void }) {
    const [busy, setBusy] = useState(false), supplier = i.kind === "rated" || i.kind === "post", during = async (work: Promise<void>) => { setBusy(true); await work; setBusy(false); }, clips = i.videos?.length || 0;
    const face = (
        <span className="relative block overflow-hidden rounded-xl border bg-white">
            <Picture src={i.picture} alt="" className="aspect-square w-full" />
            {i.rating !== undefined && <span className="absolute bottom-0 start-0 rounded-se-xl bg-background px-3 py-1.5"><Rating value={i.rating} section={i.section} /></span>}
        </span>
    );
    const link = "block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background";
    return (
        <li className="flex min-w-0 flex-col">
            {i.productId ? <button type="button" className={cn(link, "w-full text-start")} aria-label={`افتح ${i.name}`} onClick={() => void during(acts.see(i.productId!))}>{face}</button>
                : i.link ? <a href={i.link} target="_blank" rel="noreferrer" className={link} aria-label={`افتح ${i.name}`}>{face}</a> : face}
            <h3 dir="auto" className="mt-2 line-clamp-2 text-sm font-semibold leading-6">{i.name}</h3>
            {(i.from || i.at) && <p className="truncate text-xs leading-5 text-muted-foreground">{[i.from, i.at && supplier ? ago(i.at, true) : ""].filter(Boolean).join("، ")}</p>}
            {i.known && <p className="text-xs leading-5 text-muted-foreground">موجود في «منتجات جديدة»</p>}
            {i.kind !== "idea" && <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm">
                {supplier ? i.cost ? <><span>جملة <b><Num v={i.cost} /></b></span>{i.price && <span className="text-muted-foreground">تبيعه <Num v={i.price} /></span>}</> : <span className="text-muted-foreground">اسأل المورد عن السعر</span>
                    : i.price ? <><b><Num v={i.price} /> ج</b>{i.was && <s className="text-xs text-muted-foreground"><Num v={i.was} /></s>}</> : <span className="text-muted-foreground">السعر مش مكتوب</span>}
            </p>}
            {supplier && i.keep !== null && i.keep !== undefined && <p className={cn("text-xs font-semibold leading-6", i.keep >= 0 ? "text-gain" : "text-loss")}>{i.keep >= 0 ? "يفضلك" : "بتخسر"} <Num v={Math.abs(i.keep)} /> ج بعد الشحن والإعلان</p>}
            {i.why && <p className="mt-1.5 text-sm leading-6">{i.why}</p>}
            {i.facts.length > 0 && <ul className="mt-1 space-y-0.5 text-xs leading-5 text-muted-foreground">{i.facts.slice(0, 3).map(f => <li key={f}>{f}</li>)}</ul>}
            {i.rival && <p className="mt-1 text-xs leading-5 text-muted-foreground">شبهه عند <a href={i.rival.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"><bdi>{i.rival.site}</bdi></a>{i.rival.price ? <> بـ <Num v={i.rival.price} /> ج</> : ""}</p>}
            {i.ours && i.kind !== "ours" && <p className="mt-1 truncate text-xs leading-5 text-muted-foreground">{i.facts.includes("عندك هو نفسه") ? "كوده عندك" : "عندك شبهه"}: <bdi>{i.ours}</bdi></p>}
            <div className="mt-auto flex flex-wrap items-center gap-x-3 pt-2 text-sm">
                {i.kind === "post" && <Button size="sm" disabled={busy} onClick={() => void during(acts.take(i.id))}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}نجرّبه</Button>}
                {supplier && !i.facts.includes("عندك هو نفسه") && <Button size="sm" variant={i.kind === "post" ? "outline" : "default"} disabled={busy} onClick={() => void during(acts.begin(i.id))}><Rocket className="h-4 w-4" />ابدأ إطلاقه</Button>}
                {i.productId && <Button size="sm" variant="outline" disabled={busy} onClick={() => void during(acts.see(i.productId!))}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}التفاصيل</Button>}
                {i.kind !== "idea" && <button type="button" onClick={show} className={LINK}><Clapperboard className="h-4 w-4" />{clips ? counted(clips, "فيديو", "فيديوهين", "فيديوهات") : "فيديوهات وصور"}</button>}
                {i.link && <a href={i.link} target="_blank" rel="noreferrer" className={LINK}>{WHERE[i.kind]}<ArrowUpLeft className="h-3.5 w-3.5" /></a>}
                {i.ad && <a href={i.ad} target="_blank" rel="noreferrer" className={LINK}>الإعلان<ArrowUpLeft className="h-3.5 w-3.5" /></a>}
            </div>
        </li>
    );
}
