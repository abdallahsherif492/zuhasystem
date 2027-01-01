"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpLeft, Loader2, Menu, PanelRight, Plus } from "lucide-react";
import { toast } from "sonner";
import { ProductView } from "@/components/new-products/product-view";
import { useBoard } from "@/components/new-products/use-board";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { BoardProduct } from "@/lib/finder/board";
import { cn } from "@/lib/utils";
import { Composer } from "./composer";
import { Ask, TurnView, type Acts } from "./conversation";
import { History } from "./history";
import { Settings } from "./settings";
import { LaunchPanel } from "./launch/panel";
import { useLaunch, type LaunchState } from "./launch/use-launch";
import { AdsToday } from "./ads-cards";
import { useAssistant, type AdsToday as Today, type AssistantState } from "./use-assistant";

/**
 * «مساعد البحث»: the owner writes, or sends a picture, and gets products, competitors, prices, videos and pictures back.
 * The chats are on one side, the open one in the middle, and the business's own instructions and sources one press away.
 */
export function Assistant({ businessId }: { businessId: string }) {
    const a = useAssistant(businessId), x = useLaunch(businessId), router = useRouter(), [open, setOpen] = useState<BoardProduct | null>(null);
    const see = async (id: string) => {
        const r = await fetch(`/api/new-products?business_id=${businessId}&id=${id}`).then(x => x.json()).catch(() => ({})) as { product?: BoardProduct; error?: string };
        if (r.product) setOpen(r.product); else toast.error(r.error || "ماتفتحش، جرّب تاني.");
    };
    const take = async (item: string) => { if (await a.take(item)) toast.success("اتحط في «بنجرّبها»", { action: { label: "افتحها", onClick: () => router.push("/new-products?tab=trying") } }); };
    return (
        <>
            <Frame a={a} x={x} see={see} take={take} />
            <Sheet open={!!open} onOpenChange={o => { if (!o) setOpen(null); }}>
                <SheetContent side="left" dir="rtl" className="w-full gap-0 overflow-y-auto sm:max-w-3xl [&>button]:left-4 [&>button]:right-auto">
                    <SheetHeader className="sr-only"><SheetTitle>{open?.name}</SheetTitle><SheetDescription>تفاصيل المنتج والقرار</SheetDescription></SheetHeader>
                    {open && <Details key={open.id} p={open} businessId={businessId} close={() => setOpen(null)} />}
                </SheetContent>
            </Sheet>
        </>
    );
}
/** The product as «منتجات جديدة» shows it; its board is read only now. */
function Details({ p, businessId, close }: { p: BoardProduct; businessId: string; close: () => void }) {
    const { board, acts, problem } = useBoard(businessId);
    return board ? <div className="px-4 pb-6 pt-12 sm:px-6"><ProductView p={p} board={board} acts={acts} after={close} /></div> : <p className="flex items-center gap-2 px-6 pt-16 text-muted-foreground">{problem || <><Loader2 className="h-4 w-4 animate-spin" />بيفتح المنتج</>}</p>;
}

const SIDE = "zuha-assistant-side";
/** The panel stands beside the chat where there is room for both; else it covers it. */
function useWide() {
    return useSyncExternalStore(f => { const m = window.matchMedia("(min-width: 1180px)"); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => window.matchMedia("(min-width: 1180px)").matches, () => true);
}
export function Frame({ a, x, see, take }: { a: AssistantState; x: LaunchState } & Pick<Acts, "see" | "take">) {
    const [view, setView] = useState<"chat" | "settings">("chat"), [drawer, setDrawer] = useState(false), [side, setSide] = useState(() => typeof window === "undefined" || localStorage.getItem(SIDE) !== "off");
    const wide = useWide(), launching = !!x.l || x.opening, begin = async (item: string) => { if (a.chat) await x.start({ chat: a.chat.id, item }); }, panel = <LaunchPanel x={x} close={x.shut} />;
    // An answer that began or changed a launch: it is read again, and opened.
    const last = a.chat?.turns.at(-1), spoken = last?.launch && last.state !== "working" ? `${last.launch} ${last.at}` : null, heard = useRef<string | null>(null), { show } = x;
    useEffect(() => { if (!spoken || heard.current === spoken) return; const first = heard.current === null && a.chat!.turns.length > 1 && Date.now() - Date.parse(last!.at) > 120_000; heard.current = spoken; if (!first) void show(spoken.split(" ")[0]); }, [spoken, show, a.chat, last]);
    // Choosing a chat, or a new one, leaves the settings.
    const at = { ...a, show: (id: string) => { setView("chat"); return a.show(id); }, fresh: () => { setView("chat"); a.fresh(); } }, listed = <History a={at} x={x} settings={view === "settings"} openSettings={() => setView("settings")} went={() => setDrawer(false)} />;
    const flip = () => { localStorage.setItem(SIDE, side ? "off" : "on"); setSide(!side); }, title = view === "settings" ? "" : a.chat?.title || "";
    const icon = "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
    return (
        <div dir="rtl" className="-m-4 flex min-h-[calc(100dvh-3.5rem)] lg:-m-6 lg:min-h-[calc(100dvh-60px)]">
            {side && <aside className={cn("sticky top-0 hidden h-dvh w-68 shrink-0 border-e bg-sidebar", launching ? "min-[1700px]:block" : "xl:block")}>{listed}</aside>}
            <Sheet open={drawer} onOpenChange={setDrawer}>
                <SheetContent side="right" dir="rtl" className="w-80 gap-0 p-0 pt-10"><SheetHeader className="sr-only"><SheetTitle>المحادثات</SheetTitle><SheetDescription>محادثاتك مع المساعد</SheetDescription></SheetHeader>{listed}</SheetContent>
            </Sheet>
            <div className="flex min-w-0 flex-1 flex-col">
                <div className="sticky top-0 z-20 flex h-14 items-center gap-1 bg-background/95 px-3 backdrop-blur-sm">
                    <button type="button" aria-label="المحادثات" onClick={() => setDrawer(true)} className={cn(icon, launching ? "min-[1700px]:hidden" : "xl:hidden")}><Menu className="h-5 w-5" /></button>
                    <button type="button" aria-label={side ? "اخفي المحادثات" : "اظهر المحادثات"} aria-expanded={side} onClick={flip} className={cn(icon, "hidden", launching ? "min-[1700px]:flex" : "xl:flex")}><PanelRight className="h-5 w-5" /></button>
                    <p dir="auto" className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{title}</p>
                    {(a.chat || view === "settings") && <Button variant="ghost" onClick={at.fresh} className={cn("h-10", side && "xl:hidden")}><Plus className="h-4 w-4" />محادثة جديدة</Button>}
                </div>
                {view === "settings" ? a.settings ? <Settings a={a} first={a.settings} ask={x.ask} /> : <Loader2 className="m-8 h-5 w-5 animate-spin text-muted-foreground" /> : <Talk a={a} see={see} take={take} launch={id => void x.show(id)} begin={begin} launching={!!x.l} ads={{
                    press: a.ads, renew: async o => { await x.start({ chat: a.chat?.id, code: o.code, into: o.what === "new" && o.goal ? undefined : o.campaign, ...(o.ad ? { old: o.ad } : {}), ...(o.goal ? { goal: o.goal } : {}) }); },
                    numbers: async ask => { if (await a.numbers()) await a.send(ask, null); },
                }} />}
            </div>
            {launching && wide && <aside aria-label="لوحة الإطلاق" className="sticky top-0 h-dvh w-[29rem] shrink-0 border-s bg-background">{panel}</aside>}
            {!wide && <Sheet open={launching} onOpenChange={o => { if (!o) x.shut(); }}><SheetContent side="left" dir="rtl" className="w-full gap-0 p-0 sm:max-w-lg [&>button]:hidden"><SheetHeader className="sr-only"><SheetTitle>لوحة الإطلاق</SheetTitle><SheetDescription>من السعر لحد كامبين الاختبار</SheetDescription></SheetHeader>{panel}</SheetContent></Sheet>}
        </div>
    );
}

function Talk({ a, see, take, launch, begin, launching, ads }: { a: AssistantState; launching: boolean } & Pick<Acts, "see" | "take" | "launch" | "begin" | "ads">) {
    const { chat, sending, settings } = a, [box, setBox] = useState({ n: 0, start: "" });
    const acts: Acts = { send: a.send, retry: a.retry, media: a.media, see, take, launch, begin, ads }, busy = !!sending || !!chat?.working;
    const [today, setToday] = useState<Today | null>(null), read = useRef(false), empty = !chat && !sending;
    useEffect(() => { if (empty && !read.current) { read.current = true; void a.today().then(setToday); } }, [empty, a]);
    if (a.opening && a.opening !== chat?.id) return <Loader2 className="m-auto h-6 w-6 animate-spin text-muted-foreground" aria-label="بيفتح المحادثة" />;
    if (!chat && !sending) return (
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-4 pb-[14dvh] pt-6">
            {a.problem ? <div className="space-y-3 text-center"><p className="leading-7">{a.problem}</p><Button variant="outline" onClick={() => void a.again()}>جرّب تاني</Button></div> : <>
                <h1 className="text-center text-3xl font-bold leading-tight sm:text-4xl">بتدوّر على إيه؟</h1>
                <Composer claude={a.claude} setClaude={a.setClaude} key={box.n} start={box.start} send={a.send} busy={busy} settings={settings} save={a.save} autoFocus placeholder="اكتب منتج أو كوده، ابعت صورته، أو اسأل عن إعلاناتك" />
                {today && <AdsToday today={today} open={() => void a.send("حلل الإعلانات", null)} />}
                {settings && settings.prompts.length > 0 && <ul className="divide-y border-y">{settings.prompts.map(p => <li key={p}><button type="button" onClick={() => { /* one that ends open waits for the rest of it */ if (/(?:\s|:)$/.test(p) || /(?:كوده|كود|اسمه|هو)$/.test(p.trim())) setBox({ n: box.n + 1, start: `${p.trimEnd()} ` }); else void a.send(p, null); }} className="flex min-h-12 w-full items-center justify-between gap-3 py-2.5 text-start leading-6 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{p}<ArrowUpLeft className="h-4 w-4 shrink-0" /></button></li>)}</ul>}
            </>}
        </div>
    );
    return (
        <>
            <div className="flex-1 space-y-12 px-4 pb-10 pt-4 sm:px-6">
                {chat?.turns.map((t, i) => <TurnView key={t.at} t={t} last={i === chat.turns.length - 1 && !sending} busy={busy} acts={acts} />)}
                {sending && <div className="mx-auto min-h-[40dvh] w-full max-w-3xl space-y-4" ref={el => el?.scrollIntoView({ block: "center", behavior: "smooth" })}><Ask text={sending.text || "هاتلي فيديوهات وصور للمنتج اللي في الصورة"} picture={sending.picture} /><p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin text-primary" />بيفكّر</p></div>}
            </div>
            <div className="sticky bottom-0 z-10 bg-gradient-to-t from-background from-80% to-transparent px-4 pb-4 pt-6 sm:px-6"><div className="mx-auto max-w-3xl"><Composer claude={a.claude} setClaude={a.setClaude} send={a.send} busy={!!sending} working={chat?.working} stop={a.stop} settings={settings} save={a.save} placeholder={launching ? "قوله يعمل إيه، زي: السعر 450" : chat?.turns.at(-1)?.ads ? "قوله يعمل إيه، زي: نفّذ الكل، أو زوّد الكتالوج 20%" : "كمّل عليه، زي: الأرخص فيهم بس"} /></div></div>
        </>
    );
}
