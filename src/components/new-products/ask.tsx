"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, ArrowUpLeft, Check, Loader2, Plus, Square, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { counted, Num } from "@/components/ads/ads-parts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { Board, BoardProduct } from "@/lib/finder/board";
import { EXAMPLES, type Chat, type Step, type Turn } from "@/lib/finder/talk";
import { ago, Picture, Rating } from "./parts";
import { ProductView } from "./product-view";
import { useAsk } from "./use-ask";
import type { BoardActs } from "./use-board";

/**
 * «اسأل»: the owner writes what they want about products or competitors; the steps show while it searches, then the answer
 * with its products as cards. A card's price and link are what was read from its source.
 */
export function Ask({ businessId, board, acts, goTrying }: { businessId: string; board: Board; acts: BoardActs; goTrying: () => void }) {
    const a = useAsk(businessId), [open, setOpen] = useState<BoardProduct | null>(null);
    const see = async (id: string) => {
        const r = await fetch(`/api/new-products?business_id=${businessId}&id=${id}`).then(x => x.json()).catch(() => ({})) as { product?: BoardProduct; error?: string };
        if (r.product) setOpen(r.product); else toast.error(r.error || "ماتفتحش، جرّب تاني.");
    };
    const take = async (item: string) => { if (await a.take(item)) { toast.success("اتحط في «بنجرّبها»", { action: { label: "افتحها", onClick: goTrying } }); void acts.reload(); } };
    return (
        <>
            <AskView chat={a.chat} lines={a.lines} sending={a.sending} send={a.send} stop={a.stop} fresh={a.fresh} show={a.show} remove={a.remove} see={see} take={take} />
            <Sheet open={!!open} onOpenChange={o => { if (!o) setOpen(null); }}>
                <SheetContent side="left" dir="rtl" className="w-full gap-0 overflow-y-auto sm:max-w-3xl [&>button]:left-4 [&>button]:right-auto">
                    <SheetHeader className="sr-only"><SheetTitle>{open?.name}</SheetTitle><SheetDescription>تفاصيل المنتج والقرار</SheetDescription></SheetHeader>
                    {open && <div className="px-4 pb-6 pt-12 sm:px-6"><ProductView key={open.id} p={open} board={board} acts={acts} after={() => setOpen(null)} /></div>}
                </SheetContent>
            </Sheet>
        </>
    );
}

interface ViewProps extends Pick<ReturnType<typeof useAsk>, "chat" | "lines" | "sending" | "send" | "stop" | "fresh" | "show" | "remove"> { see: (id: string) => Promise<void>; take: (item: string) => Promise<void> }
export function AskView({ chat, lines, sending, send, stop, fresh, show, remove, see, take }: ViewProps) {
    if (!chat) return (
        <div className="mx-auto max-w-3xl space-y-10 py-4 sm:py-8">
            <div className="space-y-4">
                <h2 className="text-2xl font-bold">عايز تلاقي إيه؟</h2>
                <Box send={send} busy={sending} autoFocus />
                <p className="text-sm leading-6 text-muted-foreground">بيدوّر في قنوات الموردين كلها، ومتاجر المنافسين وإعلاناتهم، ومنتجاتك، والنت.</p>
            </div>
            <section aria-label="أمثلة" className="space-y-2">
                <h3 className="text-sm font-semibold">جرّب</h3>
                <ul className="divide-y border-y">{EXAMPLES.map(e => <li key={e}><button type="button" disabled={sending} onClick={() => void send(e)} className="flex min-h-12 w-full items-center py-2.5 text-start leading-6 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">{e}</button></li>)}</ul>
            </section>
            {lines.length > 0 && <Before lines={lines} show={show} remove={remove} />}
        </div>
    );
    return (
        <div className="space-y-10 pb-4">
            <div className="flex justify-end"><Button variant="outline" onClick={fresh}><Plus className="h-4 w-4" />سؤال جديد</Button></div>
            {chat.turns.map((t, i) => <TurnView key={t.at} t={t} last={i === chat.turns.length - 1} send={send} see={see} take={take} busy={sending || chat.working} />)}
            <div className="sticky bottom-0 -mx-1 bg-background px-1 pb-3 pt-2">
                <div className="mx-auto max-w-3xl"><Box send={send} busy={sending} working={chat.working} stop={stop} placeholder="كمّل عليه، زي: الأرخص فيهم بس" /></div>
            </div>
        </div>
    );
}

function Before({ lines, show, remove }: Pick<ViewProps, "lines" | "show" | "remove">) {
    const [all, setAll] = useState(false), [sure, setSure] = useState<string | null>(null);
    return (
        <section aria-label="أسئلة قبل كده" className="space-y-2">
            <h3 className="text-sm font-semibold">أسئلة قبل كده</h3>
            <ul className="divide-y border-y">{(all ? lines : lines.slice(0, 5)).map(l => (
                <li key={l.id} className="flex items-center gap-2">
                    <button type="button" onClick={() => void show(l.id)} className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-4 text-start outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"><span className="truncate">{l.title}</span><span className="shrink-0 text-xs text-muted-foreground">{ago(l.at)}</span></button>
                    {sure === l.id ? <Button variant="destructive" size="sm" onClick={() => void remove(l.id)} onBlur={() => setSure(null)} autoFocus>امسحها</Button>
                        : <Button variant="ghost" size="icon" aria-label={`امسح «${l.title}»`} onClick={() => setSure(l.id)}><Trash2 className="h-4 w-4 text-muted-foreground" /></Button>}
                </li>
            ))}</ul>
            {!all && lines.length > 5 && <Button variant="ghost" onClick={() => setAll(true)}>اعرض الباقي ({lines.length - 5})</Button>}
        </section>
    );
}

function Box({ send, busy, working, stop, autoFocus, placeholder = "مثلاً: هاتلي منظمات مطبخ من الموردين تحت 150 جنيه" }: { send: (t: string) => Promise<boolean>; busy: boolean; working?: boolean; stop?: () => Promise<void>; autoFocus?: boolean; placeholder?: string }) {
    const [text, setText] = useState("");
    const go = async () => { const t = text.trim(); if (t.length < 2 || busy || working) return; if (await send(t)) setText(""); };
    return (
        <form onSubmit={e => { e.preventDefault(); void go(); }} className="flex items-end gap-2 rounded-2xl border bg-card p-2 ps-4 focus-within:ring-2 focus-within:ring-ring">
            <textarea value={text} onChange={e => setText(e.target.value)} rows={1} maxLength={1000} autoFocus={autoFocus} aria-label="اكتب اللي عايزه" placeholder={placeholder}
                onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }}
                className="field-sizing-content max-h-48 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base leading-6 outline-none placeholder:text-muted-foreground" />
            {working && stop ? <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0 rounded-xl" aria-label="وقّف البحث" onClick={() => void stop()}><Square className="h-4 w-4 fill-current" /></Button>
                : <Button type="submit" size="icon" className="h-11 w-11 shrink-0 rounded-xl" aria-label="ابعت" disabled={busy || text.trim().length < 2}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowUp className="h-5 w-5" />}</Button>}
        </form>
    );
}

// ------------------------------------------------------------------ one question and its answer

function TurnView({ t, last, send, see, take, busy }: { t: Turn; last: boolean; send: ViewProps["send"]; see: ViewProps["see"]; take: ViewProps["take"]; busy: boolean }) {
    const top = useRef<HTMLElement>(null);
    // A new question comes to the top, where its answer will be read.
    useEffect(() => { if (last && t.state === "working" && !t.steps.length) top.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [last, t.state, t.steps.length]);
    return (
        <article ref={top} className="scroll-mt-20 space-y-5">
            <div className="mx-auto max-w-3xl space-y-4">
                <h2 className="w-fit max-w-full whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-2.5 font-semibold leading-7">{t.ask}</h2>
                {t.state === "working" ? <Steps steps={t.steps} /> : t.steps.length > 0 && <details className="text-sm text-muted-foreground"><summary className="w-fit cursor-pointer rounded outline-none focus-visible:ring-2 focus-visible:ring-ring">دوّر في {counted(t.steps.length, "مكان", "مكانين", "أماكن")}</summary><div className="mt-3"><Steps steps={t.steps} /></div></details>}
                {t.text && <p className={cn("whitespace-pre-wrap leading-8", t.state === "failed" && "flex items-start gap-2 text-muted-foreground")}>{t.state === "failed" && <TriangleAlert className="mt-2 h-4 w-4 shrink-0" />}{t.text}</p>}
                {t.state === "stopped" && <p className="text-muted-foreground">وقّفته قبل ما يخلص.</p>}
            </div>
            {t.items.length > 0 && <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 xl:grid-cols-5">{t.items.map(i => <Card key={i.id} i={i} see={see} take={take} />)}</ul>}
            {!!t.more?.length && <details className="group"><summary className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center rounded-md border px-4 text-sm font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"><span className="group-open:hidden">لقى كمان {counted(t.more.length, "منتج", "منتجين", "منتجات")}، اعرضهم</span><span className="hidden group-open:inline">اخفي الباقي</span></summary><ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 xl:grid-cols-5">{t.more.map(i => <Card key={i.id} i={i} see={see} take={take} />)}</ul></details>}
            {last && t.next.length > 0 && !busy && (
                <div className="mx-auto flex max-w-3xl flex-wrap gap-2">{t.next.map(n => <Button key={n} variant="outline" className="h-auto min-h-10 whitespace-normal text-start leading-6" onClick={() => void send(n)}>{n}</Button>)}</div>
            )}
        </article>
    );
}

function Steps({ steps }: { steps: Step[] }) {
    const thinking = !steps.length || steps.every(s => s.done);
    return (
        <ul role="status" className="space-y-2 text-sm leading-6">
            {steps.map((s, i) => (
                <li key={i} className="flex items-start gap-2.5">
                    {s.done ? s.error ? <TriangleAlert className="mt-1 h-4 w-4 shrink-0 text-amber-600" /> : <Check className="mt-1 h-4 w-4 shrink-0 text-gain" /> : <Loader2 className="mt-1 h-4 w-4 shrink-0 animate-spin" />}
                    <span className={s.done ? "text-muted-foreground" : ""}>{s.say}{s.done && (s.error ? `: ${s.error}` : s.n !== null ? `: ${s.n ? counted(s.n, "منتج", "منتجين", "منتجات") : "مالقاش"}` : "")}</span>
                </li>
            ))}
            {thinking && <li className="flex items-center gap-2.5"><Loader2 className="h-4 w-4 animate-spin" />{steps.length ? "بيراجع اللي لقاه" : "بيفهم طلبك"}</li>}
        </ul>
    );
}

type Item = Chat["turns"][number]["items"][number];
const LINK: Record<Item["kind"], string> = { rated: "بوست المورد", post: "بوست المورد", rival: "صفحته عندهم", ad: "صفحة المنتج", ours: "افتحه" };
function Card({ i, see, take }: { i: Item; see: ViewProps["see"]; take: ViewProps["take"] }) {
    const [busy, setBusy] = useState(false), supplier = i.kind === "rated" || i.kind === "post", during = async (work: Promise<void>) => { setBusy(true); await work; setBusy(false); };
    const face = (
        <span className="relative block overflow-hidden rounded-xl border bg-white">
            <Picture src={i.picture} alt="" className="aspect-square w-full" />
            {i.rating !== undefined && <span className="absolute bottom-0 start-0 rounded-se-xl bg-background px-3 py-1.5"><Rating value={i.rating} section={i.section} /></span>}
        </span>
    );
    const link = "block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background";
    return (
        <li className="flex min-w-0 flex-col">
            {i.productId ? <button type="button" className={cn(link, "w-full text-start")} aria-label={`افتح ${i.name}`} onClick={() => void during(see(i.productId!))}>{face}</button>
                : i.link ? <a href={i.link} target="_blank" rel="noreferrer" className={link} aria-label={`افتح ${i.name}`}>{face}</a> : face}
            <h3 className="mt-2 line-clamp-2 text-sm font-semibold leading-6">{i.name}</h3>
            <p className="truncate text-xs leading-5 text-muted-foreground">{i.from}</p>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm">
                {supplier ? i.cost ? <><span>جملة <b><Num v={i.cost} /></b></span>{i.price && <span className="text-muted-foreground">تبيعه <Num v={i.price} /></span>}</> : <span className="text-muted-foreground">اسأل المورد عن السعر</span>
                    : i.price ? <><b><Num v={i.price} /> ج</b>{i.was && <s className="text-xs text-muted-foreground"><Num v={i.was} /></s>}</> : <span className="text-muted-foreground">السعر مش مكتوب</span>}
            </p>
            {supplier && i.keep !== null && i.keep !== undefined && <p className={cn("text-xs font-semibold leading-6", i.keep >= 0 ? "text-gain" : "text-loss")}>{i.keep >= 0 ? "يفضلك" : "بتخسر"} <Num v={Math.abs(i.keep)} /> ج بعد الشحن والإعلان</p>}
            {i.why && <p className="mt-1.5 text-sm leading-6">{i.why}</p>}
            {i.facts.length > 0 && <ul className="mt-1 space-y-0.5 text-xs leading-5 text-muted-foreground">{i.facts.slice(0, 3).map(f => <li key={f}>{f}</li>)}</ul>}
            {i.ours && i.kind !== "ours" && <p className="mt-1 truncate text-xs leading-5 text-muted-foreground">{i.facts.includes("عندك هو نفسه") ? "كوده عندك" : "عندك شبهه"}: <bdi>{i.ours}</bdi></p>}
            <div className="mt-auto flex flex-wrap items-center gap-x-3 pt-2 text-sm">
                {i.kind === "post" && <Button size="sm" disabled={busy} onClick={() => void during(take(i.id))}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}نجرّبه</Button>}
                {i.productId && <Button size="sm" variant="outline" disabled={busy} onClick={() => void during(see(i.productId!))}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}التفاصيل</Button>}
                {i.link && <a href={i.link} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{LINK[i.kind]}<ArrowUpLeft className="h-3.5 w-3.5" /></a>}
                {i.ad && <a href={i.ad} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">الإعلان<ArrowUpLeft className="h-3.5 w-3.5" /></a>}
            </div>
        </li>
    );
}
