"use client";

import { useState } from "react";
import { Ellipsis, Loader2, Pencil, Pin, PinOff, Plus, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { Picture } from "@/components/new-products/parts";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { ChatLine } from "@/lib/finder/talk";
import { plain } from "@/lib/finder/words";
import { cn } from "@/lib/utils";
import { STAGES } from "@/lib/launch/types";
import type { LaunchState } from "./launch/use-launch";
import type { AssistantState } from "./use-assistant";

/** The chats, the pinned ones first and the rest by day, as in any assistant. */

const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }), daysAgo = (iso: string) => Math.round((Date.parse(dayKey.format(Date.now())) - Date.parse(dayKey.format(Date.parse(iso)))) / 86_400_000);
const WHEN: [string, (l: ChatLine) => boolean][] = [["مثبّتة", l => !!l.pinned], ["النهارده", l => daysAgo(l.at) <= 0], ["امبارح", l => daysAgo(l.at) === 1], ["آخر أسبوع", l => daysAgo(l.at) <= 7], ["آخر شهر", l => daysAgo(l.at) <= 30], ["أقدم", () => true]];
const ROW = "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

export function History({ a, x, settings, openSettings, went }: { a: AssistantState; x: LaunchState; /** The settings are what is open. */ settings: boolean; openSettings: () => void; /** Something was chosen. */ went: () => void }) {
    const [q, setQ] = useState(""), [naming, setNaming] = useState<{ id: string; text: string } | null>(null), [gone, setGone] = useState<ChatLine | null>(null);
    const w = plain(q), left = (a.lines || []).filter(l => !w || plain(l.title).includes(w)), groups = WHEN.map(([name, is]) => ({ name, list: left.filter(l => { if (!is(l)) return false; const first = WHEN.find(([, f]) => f(l))![0]; return first === name; }) })).filter(g => g.list.length);
    const name = () => { if (naming && naming.text.trim()) void a.rename(naming.id, naming.text.trim()); setNaming(null); };
    return (
        <div className="flex h-full min-h-0 flex-col gap-3 p-3">
            <div className="space-y-0.5">
                <button type="button" onClick={() => { a.fresh(); went(); }} className={cn(ROW, "font-semibold hover:bg-muted")}><span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground"><Plus className="h-4 w-4" /></span>محادثة جديدة</button>
                <button type="button" onClick={() => { openSettings(); went(); }} aria-current={settings || undefined} className={cn(ROW, settings ? "bg-muted font-semibold" : "hover:bg-muted")}><SlidersHorizontal className="mx-1 h-4 w-4 text-muted-foreground" />التعليمات والمصادر</button>
            </div>
            {(a.lines?.length || 0) > 6 && <div className="relative"><Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={e => setQ(e.target.value)} aria-label="دوّر في المحادثات" placeholder="دوّر في المحادثات" className="h-10 ps-9" /></div>}
            <nav aria-label="المحادثات" className="-mx-3 min-h-0 flex-1 overflow-y-auto px-3">
                {!w && x.lines.length > 0 && (
                    <section className="pb-3">
                        <h2 className="px-3 pb-1 pt-2 text-xs text-muted-foreground">منتجات بتتطلق</h2>
                        <ul>{x.lines.map(p => { const at = STAGES.findIndex(s => s.key === p.stage), on = x.l?.id === p.id; return <li key={p.id}><button type="button" aria-current={on || undefined} onClick={() => { void x.show(p.id); went(); }} className={cn(ROW, "min-h-12", on ? "bg-muted font-semibold" : "hover:bg-muted/60")}><Picture src={p.picture} alt="" className="h-8 w-8 shrink-0 rounded-md border bg-white" /><span className="min-w-0 flex-1 text-start"><span className="block truncate">{p.name}</span><span className="block truncate text-xs font-normal text-muted-foreground">{p.stage === "live" ? "الكامبين شغال" : `${at + 1} من ${STAGES.length}: ${STAGES[at]?.name}`}</span></span></button></li>; })}</ul>
                    </section>
                )}
                {a.lines === null && !a.problem && <Loader2 className="mx-3 mt-3 h-4 w-4 animate-spin text-muted-foreground" />}
                {a.lines?.length === 0 && <p className="px-3 pt-2 text-sm leading-6 text-muted-foreground">أول سؤال تسأله هيتحفظ هنا.</p>}
                {!!w && !left.length && <p className="px-3 pt-2 text-sm text-muted-foreground">مفيش محادثة فيها «{q}».</p>}
                {groups.map(g => (
                    <section key={g.name} className="pb-3">
                        <h2 className="px-3 pb-1 pt-2 text-xs text-muted-foreground">{g.name}</h2>
                        <ul>{g.list.map(l => {
                            const on = !settings && (a.chat?.id === l.id || a.opening === l.id);
                            return naming?.id === l.id ? <li key={l.id}><Input autoFocus value={naming.text} maxLength={80} aria-label="اسم المحادثة" onChange={e => setNaming({ id: l.id, text: e.target.value })} onBlur={name} onKeyDown={e => { if (e.key === "Enter") name(); if (e.key === "Escape") setNaming(null); }} className="h-10" /></li> : (
                                <li key={l.id} className={cn("group flex items-center rounded-lg", on ? "bg-muted" : "hover:bg-muted/60")}>
                                    <button type="button" title={l.title} aria-current={on || undefined} onClick={() => { void a.show(l.id); went(); }} className={cn(ROW, "min-w-0 flex-1", on && "font-semibold")}><span dir="auto" className="truncate">{l.title}</span></button>
                                    <DropdownMenu dir="rtl">
                                        <DropdownMenuTrigger aria-label={`خيارات «${l.title}»`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:opacity-100 xl:opacity-0 xl:group-hover:opacity-100"><Ellipsis className="h-4 w-4" /></DropdownMenuTrigger>
                                        <DropdownMenuContent align="end">
                                            <DropdownMenuItem onSelect={() => void a.pin(l.id, !l.pinned)}>{l.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}{l.pinned ? "شيل التثبيت" : "ثبّتها فوق"}</DropdownMenuItem>
                                            <DropdownMenuItem onSelect={() => setTimeout(() => setNaming({ id: l.id, text: l.title }), 60)}><Pencil className="h-4 w-4" />غيّر الاسم</DropdownMenuItem>
                                            <DropdownMenuItem variant="destructive" onSelect={() => setTimeout(() => setGone(l), 60)}><Trash2 className="h-4 w-4" />امسحها</DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </li>
                            );
                        })}</ul>
                    </section>
                ))}
            </nav>
            <AlertDialog open={!!gone} onOpenChange={o => { if (!o) setGone(null); }}>
                <AlertDialogContent dir="rtl">
                    <AlertDialogHeader className="text-start"><AlertDialogTitle>تمسح المحادثة دي؟</AlertDialogTitle><AlertDialogDescription>«{gone?.title}» هتتمسح ومش هترجع. المنتجات اللي حطيتها في «بنجرّبها» هتفضل مكانها.</AlertDialogDescription></AlertDialogHeader>
                    <AlertDialogFooter><AlertDialogCancel>لأ</AlertDialogCancel><AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => { if (gone) void a.remove(gone.id); setGone(null); }}>امسحها</AlertDialogAction></AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
