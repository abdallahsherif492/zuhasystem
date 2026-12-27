"use client";

import { useState } from "react";
import { Loader2, Search, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { counted } from "@/components/ads/ads-parts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DAILY, type Board, type RunNote } from "@/lib/finder/board";
import { All } from "./all";
import { Ask } from "./ask";
import { Decide } from "./decide";
import { ago } from "./parts";
import { Savings } from "./savings";
import { SettingsSheet } from "./settings-sheet";
import { Trying } from "./trying";
import { useBoard } from "./use-board";

/**
 * «منتجات جديدة». Five places, each with one job, so nobody gets lost: decide on today's best few, follow what is being tried,
 * save on what is already bought, ask for anything about products and competitors, and, only for whoever wants it, everything by rating.
 */
type Tab = "decide" | "ask" | "trying" | "savings" | "all";

/** Read only once the page has data, so never on the server. */
function tabInAddress(): Tab {
    const t = new URLSearchParams(window.location.search).get("tab");
    return t === "ask" || t === "trying" || t === "savings" || t === "all" ? t : "decide";
}

export function NewProducts({ businessId }: { businessId: string }) {
    const { board, problem, said, writing, starting, acts, list } = useBoard(businessId);
    if (!board) return problem ? (
        <div dir="rtl" className="space-y-4"><h1 className="text-3xl font-bold tracking-tight">منتجات جديدة</h1><p className="max-w-[60ch] leading-7 text-muted-foreground">{problem}</p><Button variant="outline" onClick={() => void acts.reload()}>جرّب تاني</Button></div>
    ) : <Waiting />;
    return <Screen board={board} said={said} writing={writing} starting={starting} acts={acts} list={list} first={tabInAddress()} businessId={businessId} />;
}

export function Screen({ board, said, writing, starting, acts, list, businessId, first = "decide" }: Pick<ReturnType<typeof useBoard>, "said" | "writing" | "starting" | "acts" | "list"> & { board: Board; businessId: string; first?: Tab }) {
    const [tab, pick] = useState<Tab>(first), [settings, setSettings] = useState(false);
    const setTab = (t: Tab) => { pick(t); const u = new URL(window.location.href); if (t === "decide") u.searchParams.delete("tab"); else u.searchParams.set("tab", t); window.history.replaceState(null, "", u); };
    const run = board.run, going = !!run && !run.doneAt;
    // What is left of the day's few, not of everything.
    const waiting = Math.min(board.products.filter(p => p.section !== "extra").length, Math.max(0, DAILY - new Set([...board.today.map(x => x.id), ...Object.keys(said)]).size));
    const tabs: { key: Tab; name: string; n: number }[] = [
        { key: "decide", name: "قرارك", n: waiting }, { key: "ask", name: "اسأل", n: 0 }, { key: "trying", name: "بنجرّبها", n: board.trying.length }, { key: "savings", name: "وفّر", n: board.cheaper.length }, { key: "all", name: "كل المنتجات", n: 0 },
    ];
    const trouble = run?.errors.find(e => /OpenRouter|الصرف اليومي/.test(e));
    return (
        <div dir="rtl" className="space-y-8">
            <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0">
                    <h1 className="text-3xl font-bold tracking-tight">منتجات جديدة</h1>
                    {going ? <Progress run={run} /> : <p className="mt-1 text-sm leading-6 text-muted-foreground">{run ? said1(run, board) : "لسه مفيش بحث اتعمل."}</p>}
                </div>
                <div className="flex items-center gap-2">
                    <Button variant="outline" onClick={() => void acts.search()} disabled={going || starting}>{going || starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{going ? "بيدوّر" : "ابحث دلوقتي"}</Button>
                    <Button variant="ghost" size="icon" aria-label="إعدادات البحث" onClick={() => setSettings(true)}><SlidersHorizontal className="h-4 w-4" /></Button>
                </div>
            </header>
            {trouble && !going && <p className="!mt-4 flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><TriangleAlert className="mt-1 h-4 w-4 shrink-0" />{trouble}</p>}

            <div role="tablist" aria-label="أقسام الصفحة" className="!mt-6 flex gap-6 overflow-x-auto border-b">
                {tabs.map(t => (
                    <button key={t.key} type="button" role="tab" id={`np-${t.key}`} aria-selected={tab === t.key} aria-controls="np-panel" onClick={() => setTab(t.key)}
                        className={cn("-mb-px flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring", tab === t.key ? "border-foreground font-bold" : "border-transparent text-muted-foreground hover:text-foreground")}>
                        {t.name}{t.n > 0 && <span className={cn("min-w-6 rounded-full px-1.5 py-0.5 text-center text-xs font-bold tabular-nums", tab === t.key ? "bg-foreground text-background" : "bg-muted")}>{t.n}</span>}
                    </button>
                ))}
            </div>
            <div role="tabpanel" id="np-panel" aria-labelledby={`np-${tab}`}>
                {tab === "decide" && <Decide key={run?.doneAt || "first"} board={board} acts={acts} said={said} goTo={setTab} />}
                {tab === "ask" && <Ask businessId={businessId} board={board} acts={acts} goTrying={() => setTab("trying")} />}
                {tab === "trying" && <Trying board={board} acts={acts} writing={writing} />}
                {tab === "savings" && <Savings board={board} acts={acts} />}
                {tab === "all" && <All board={board} acts={acts} list={list} />}
            </div>
            <SettingsSheet board={board} acts={acts} open={settings} setOpen={setSettings} />
        </div>
    );
}

/** «آخر بحث النهارده 10:02 ص: قرينا 261 بوست من 10 موردين، و23 منتج بس عدّوا.» */
function said1(run: RunNote, board: Board): string {
    const posts = run.counts.posts || 0, kept = run.counts.kept || 0, from = board.channels.filter(c => c.enabled).length;
    return `آخر بحث ${ago(run.startedAt, true)}: ${posts ? `قرا ${counted(posts, "بوست", "بوستين", "بوستات")} من ${counted(from, "مورد", "موردين", "موردين")}، و${kept ? `عدّى منهم ${counted(kept, "منتج", "منتجين", "منتجات")} بس` : "محدش منهم عدّى"}` : "الموردين مانزّلوش جديد"}.${board.settings.enabled ? "" : " البحث التلقائي مقفول."}`;
}

const WAY = ["read", "own", "look", "sort", "judge", "cheap", "tell"];
const DOING: Record<string, string> = { read: "بيقرا قنوات الموردين", own: "بيراجع منتجاتك ومبيعاتها", look: "بيبص على صور كل منتج", sort: "بيشيل المكرر واللي مش مناسب", judge: "بيقارن بصور منتجاتك وبيقيّم", cheap: "بيدوّر على اللي بتشتريه بأرخص", tell: "بيخلّص" };
function Progress({ run }: { run: RunNote }) {
    const at = Math.max(0, WAY.indexOf(run.step));
    return (
        <div role="status" className="mt-2 w-72 max-w-full space-y-1.5">
            <p className="text-sm">{DOING[run.step] || "بيبدأ"}</p>
            <span aria-hidden className="flex gap-1">{WAY.map((s, i) => <span key={s} className={cn("h-1 flex-1 rounded-full", i < at ? "bg-foreground" : i === at ? "animate-pulse bg-foreground/60" : "bg-foreground/15")} />)}</span>
        </div>
    );
}

export function Waiting() {
    return (
        <div dir="rtl" className="space-y-8" role="status" aria-label="بيحمّل">
            <div className="h-9 w-48 animate-pulse rounded-lg bg-muted" /><div className="h-10 w-full max-w-md animate-pulse rounded-lg bg-muted" />
            <div className="grid gap-10 lg:grid-cols-[5fr_7fr]"><div className="aspect-square animate-pulse rounded-2xl bg-muted" /><div className="space-y-6"><div className="h-10 w-2/3 animate-pulse rounded-lg bg-muted" /><div className="h-24 animate-pulse rounded-lg bg-muted" /><div className="h-32 animate-pulse rounded-lg bg-muted" /></div></div>
        </div>
    );
}
