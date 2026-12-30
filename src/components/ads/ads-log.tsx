"use client";

import { useState, type ReactNode } from "react";
import { Loader2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { teamName } from "@/lib/team-names";
import { addDays, daysBetween } from "@/lib/ads/credit";
import { cairoDayOf, type Brain } from "@/lib/ads/brain";
import { CampaignName } from "@/components/ads/ads-autopilot";
import { MOVE_TONE, MOVE_WORD, Num, Word, toneOf, whenOf } from "@/components/ads/ads-parts";
import type { Action, AdsActs, AdsData } from "@/components/ads/use-ads";

/**
 * What was changed, by whom, and what came of it: the campaign's profit a day
 * over the week before the change against the days since. The last change of a
 * campaign can be put back.
 */

const DONE: Record<Action["kind"], string> = { grow: "زاد", cut: "قل", pause: "وقف", start: "اشتغل", ad_off: "إعلان وقف", ad_on: "إعلان اشتغل", undo: "رجع زي ما كان", outside: "اتغيّر من ميتا" };

function whatOf(a: Action): ReactNode {
    const from = a.from_budget, to = a.to_budget;
    if (a.kind === "ad_off" || a.kind === "ad_on") return a.ad || "إعلان واحد من الكامبين";
    if (a.kind === "start") return to ? <>بـ <Num v={to} /> ج في اليوم</> : null;
    if (a.kind === "undo" && !from && !to) return null;
    if (a.kind === "pause") return <>كان <Num v={from ?? 0} /> ج في اليوم</>;
    if (a.kind === "outside" && !to) return "وقف";
    if (a.kind === "outside" && !from) return <>رجع يشتغل بـ <Num v={to ?? 0} /> ج</>;
    if (a.kind === "undo" && !from) return <>رجع يشتغل بـ <Num v={to ?? 0} /> ج</>;
    return <>من <Num v={from ?? 0} /> لـ <Num v={to ?? 0} /> ج في اليوم</>;
}
const whoOf = (a: Action) => (a.mode === "auto" ? "لوحده" : a.mode === "outside" ? "من ميتا نفسها" : teamName(a.by_email, "بموافقة"));

/** Profit a day in the 7 full days before a change and in the full days since (at least 3). */
function resultOf(b: Brain, a: Action): { before: number; after: number; days: number } | null {
    const c = b.campaigns.find(x => x.id === a.campaign_id);
    if (!c) return null;
    const day = cairoDayOf(Date.parse(a.at)), first = addDays(b.to, -(c.series.length - 1)), at = daysBetween(first, day);
    const since = c.series.slice(Math.max(0, at + 1)), was = c.series.slice(Math.max(0, at - 7), Math.max(0, at));
    if (since.length < 3 || was.length < 3) return null;
    const mean = (s: Brain["campaigns"][number]["series"]) => s.reduce((t, [spend, value]) => t + value - spend, 0) / s.length;
    return { before: mean(was), after: mean(since), days: since.length };
}

export function ActionLine({ a, data, acts, last, onOpen }: { a: Action; data: AdsData; acts: AdsActs; /** The campaign's latest change: only that one can be put back. */ last: boolean; onOpen?: (campaign: string) => void }) {
    const back = ["grow", "cut", "pause", "start", "ad_off", "ad_on"].includes(a.kind), result = a.undone_at || a.kind === "ad_off" || a.kind === "ad_on" ? null : resultOf(data.report, a), move = a.kind === "grow" || a.kind === "cut" || a.kind === "pause" ? a.kind : null;
    return (
        <li className={cn("flex flex-wrap items-center gap-x-5 gap-y-2 border-t py-3.5 text-sm", a.undone_at && "opacity-60")}>
            <span className="w-28 shrink-0 text-xs text-muted-foreground">{whenOf(a.at)}</span>
            {onOpen && (
                <button type="button" onClick={() => onOpen(a.campaign_id)} className="min-w-0 flex-1 basis-60 rounded text-start outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                    {data.report.campaigns.some(c => c.id === a.campaign_id) ? <CampaignName b={data.report} id={a.campaign_id} /> : <span dir="ltr" className="block truncate text-right">{a.campaign_name || a.campaign_id}</span>}
                </button>
            )}
            <span className="min-w-0 flex-1 basis-44">
                <Word say={{ word: move ? (a.mode === "auto" ? DONE[a.kind] : MOVE_WORD[move]) : DONE[a.kind], tone: move ? MOVE_TONE[move] : "quiet" }} />
                <span className="ms-2 text-muted-foreground">{whatOf(a)}</span>
            </span>
            <span className="w-24 shrink-0 truncate text-muted-foreground" title={whoOf(a)}>{whoOf(a)}</span>
            <span className="min-w-0 flex-1 basis-52 text-xs leading-5 text-muted-foreground">
                {a.undone_at ? `اترجع ${whenOf(a.undone_at)}` : result ? <>قبلها <Num v={result.before} sign className={toneOf(result.before)} /> ج في اليوم، وبعدها <Num v={result.after} sign className={cn("font-semibold", toneOf(result.after))} /></> : "النتيجة بعد 3 أيام"}
            </span>
            {data.manager && last && back && a.mode !== "outside" && !a.undone_at
                ? <Button size="sm" variant="ghost" className="w-20" disabled={acts.busy !== null} onClick={() => acts.undo(a.id)}>{acts.busy === `undo:${a.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}رجّعه</Button>
                : <span className="hidden w-20 md:block" />}
        </li>
    );
}

export const isLast = (actions: Action[], a: Action) => !actions.some(x => x.campaign_id === a.campaign_id && x.at > a.at);

export function ChangeLog({ data, acts, onOpen }: { data: AdsData; acts: AdsActs; onOpen: (campaign: string) => void }) {
    const [all, setAll] = useState(false);
    const list = all ? data.actions : data.actions.slice(0, 6);
    return (
        <section aria-labelledby="ads-log">
            <h2 id="ads-log" className="text-xl font-semibold">آخر التعديلات</h2>
            <p className="mt-1 text-sm text-muted-foreground">كل تغيير حصل على الميزانيات، مين عمله، والكامبين بقى عامل إزاي بعده.</p>
            {!list.length ? <p className="mt-4 border-y py-8 text-center text-sm text-muted-foreground">لسه مفيش تعديلات. أول ما يتنفّذ تعديل، من هنا أو من ميتا، هيظهر هنا.</p>
                : <ul className="mt-4 border-b">{list.map(a => <ActionLine key={a.id} a={a} data={data} acts={acts} last={isLast(data.actions, a)} onOpen={onOpen} />)}</ul>}
            {data.actions.length > 6 && <button type="button" onClick={() => setAll(v => !v)} className="py-3 text-sm font-medium text-primary outline-none hover:underline focus-visible:underline">{all ? "ورّي آخر 6 بس" : `ورّي الأقدم (${data.actions.length - 6})`}</button>}
        </section>
    );
}
