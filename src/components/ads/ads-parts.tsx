"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { Sums } from "@/lib/ads/brain";
import { longDay, smallDay, type Say, type Tone } from "@/lib/ads/say";

export * from "@/lib/ads/say";

/**
 * The Ads page's shared pieces: numbers and dates as it writes them, the one
 * word it says about a campaign, and its two pictures: what an order costs in
 * ads against what it brings (OrderScale), and profit by day (ProfitBars).
 */

// ------------------------------------------------------------------ numbers and dates

const whole = (v: number) => Math.abs(Math.round(v)).toLocaleString("en");
/** Pounds, rounded the way a person would say an estimate. */
export const about = (v: number) => { const a = Math.abs(v), step = a >= 10000 ? 500 : a >= 1000 ? 100 : a >= 100 ? 10 : 1; return Math.round(v / step) * step; };

/** A number that keeps its sign on its own side inside Arabic text. */
export function Num({ v, sign, className }: { v: number; sign?: boolean; className?: string }) {
    const r = Math.round(v);
    return <bdi dir="ltr" className={cn("tabular-nums whitespace-nowrap", className)}>{r < 0 ? "−" : sign && r > 0 ? "+" : ""}{whole(r)}</bdi>;
}
export const Percent = ({ v, digits = 0 }: { v: number; digits?: number }) => <bdi dir="ltr" className="tabular-nums">{v.toFixed(digits)}%</bdi>;

const stamp = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
export const whenOf = (t: string) => stamp.format(Date.parse(t));

const DOT: Record<Tone, string> = { good: "bg-gain", warn: "bg-amber-500", bad: "bg-loss", quiet: "bg-spent" };
export function Word({ say, className }: { say: Pick<Say, "word" | "tone">; className?: string }) {
    return (
        <span className={cn("inline-flex items-center gap-1.5 font-semibold", className)}>
            <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", DOT[say.tone])} />{say.word}
        </span>
    );
}

// ------------------------------------------------------------------ an order's cost against what it brings

/**
 * Grey: what an order costs in ads. After it, in colour, what is left of what
 * the order brings (gain), or what it costs over that (loss).
 */
export function OrderScale({ cost, worth, max, className, thick }: { cost: number; worth: number; max: number; className?: string; thick?: boolean }) {
    const w = Math.max(0, worth), covered = Math.min(cost, w), rest = Math.abs(w - cost), at = (v: number) => `${Math.min(100, (v / Math.max(1, max)) * 100)}%`;
    return (
        <div role="img" aria-label={`الأوردر بيكلّف ${whole(cost)} جنيه إعلان وبيجيب ${whole(worth)} جنيه`}
            className={cn("flex w-full gap-0.5 rounded-full bg-muted", thick ? "h-3" : "h-2", className)}>
            {covered > 0 && <span className="h-full rounded-s-full bg-spent" style={{ width: at(covered) }} />}
            {rest >= 1 && <span className={cn("h-full rounded-e-full", covered <= 0 && "rounded-s-full", w > cost ? "bg-gain" : "bg-loss")} style={{ width: at(rest) }} />}
        </div>
    );
}
/** What an order cost in ads and brought over some days, in words and as a scale; with hardly an order, only what was spent. */
export function OrderCost({ sums, max }: { sums: Sums; max: number }) {
    if (sums.orders < 1.5) return <p className="text-sm text-muted-foreground">{sums.spend >= 1 ? sums.orders < 0.5 ? "صرف ومجابش أوردرات" : "جاب أوردر واحد بس" : ""}</p>;
    const { cost, worth } = perOrder(sums);
    return (
        <div className="min-w-0 space-y-1.5">
            <p className="text-sm">كلّف <Num v={cost} className="font-semibold" /> وجاب <Num v={worth} className="font-semibold" /></p>
            <OrderScale cost={cost} worth={worth} max={max} />
        </div>
    );
}
export const perOrder = (s: Sums) => ({ cost: s.orders ? s.spend / s.orders : 0, worth: s.orders ? s.value / s.orders : 0 });
/** The longest an order's scale may be, so one odd campaign does not flatten the rest. */
export const scaleOf = (list: Sums[]) => Math.max(1, ...list.filter(s => s.orders >= 1.5).map(s => { const p = perOrder(s); return Math.min(250, Math.max(p.cost, p.worth)); }));

// ------------------------------------------------------------------ profit by day

export interface DayBar { d: string; spend: number; value: number; orders: number; /** Orders still on the way. */ open?: number }

/** Profit after ads by day, oldest at the left. Pale: days with many orders still on the way. */
export function ProfitBars({ days, height = 150, marks }: { days: DayBar[]; height?: number; /** Days something was changed on. */ marks?: Set<string> }) {
    const [at, setAt] = useState<number | null>(null);
    const box = useRef<HTMLDivElement>(null);
    const vs = days.map(x => x.value - x.spend), top = Math.max(1, ...vs), low = Math.min(0, ...vs), span = top - low, zero = (top / span) * 100;
    const pale = (x: DayBar) => x.orders > 0 && (x.open || 0) / x.orders > 0.15;
    const x = at === null ? null : days[at];
    const move = (clientX: number) => { const r = box.current?.getBoundingClientRect(); if (r) setAt(Math.max(0, Math.min(days.length - 1, Math.floor(((clientX - r.left) / r.width) * days.length)))); };
    return (
        <div dir="ltr" className="relative select-none">
            <div ref={box} role="img" tabIndex={0} aria-label={`المكسب بعد الإعلانات يوم بيوم، من ${longDay(days[0].d)} لـ ${longDay(days[days.length - 1].d)}`}
                className="relative flex w-full rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" style={{ height }}
                onPointerMove={e => move(e.clientX)} onPointerDown={e => move(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
                onKeyDown={e => { const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (step) { e.preventDefault(); setAt(i => Math.max(0, Math.min(days.length - 1, (i ?? (step > 0 ? -1 : days.length)) + step))); } }}>
                <span aria-hidden className="absolute inset-x-0 h-px bg-border" style={{ top: `${zero}%` }} />
                {days.map((day, i) => {
                    const v = vs[i], h = (Math.abs(v) / span) * 100;
                    return (
                        <span key={day.d} className={cn("relative h-full flex-1", at === i && "bg-foreground/5")}>
                            <span className={cn("absolute inset-x-0 mx-auto w-[calc(100%-2px)] max-w-5", v >= 0 ? "rounded-t bg-gain" : "rounded-b bg-loss", pale(day) && "opacity-45")}
                                style={v >= 0 ? { bottom: `${100 - zero}%`, height: `${h}%` } : { top: `${zero}%`, height: `${h}%` }} />
                            {marks?.has(day.d) && <span aria-hidden className="absolute inset-x-0 -bottom-1.5 mx-auto h-1.5 w-1.5 rounded-full bg-primary" />}
                        </span>
                    );
                })}
            </div>
            <div className="mt-2 flex justify-between text-xs text-muted-foreground"><bdi dir="rtl">{smallDay(days[0].d)}</bdi><bdi dir="rtl">{smallDay(days[days.length - 1].d)}</bdi></div>
            {x && at !== null && (
                <div dir="rtl" role="status" className="pointer-events-none absolute bottom-full z-10 mb-1 w-52 rounded-lg border bg-popover p-3 text-xs shadow-md" style={{ left: `clamp(0px, calc(${((at + 0.5) / days.length) * 100}% - 6.5rem), calc(100% - 13rem))` }}>
                    <p className="mb-1.5 font-medium">{longDay(x.d)}</p>
                    <p className="flex justify-between"><span className="text-muted-foreground">{vs[at] >= 0 ? "كسب" : "خسر"}</span><span className="font-semibold"><Num v={vs[at]} sign /> ج</span></p>
                    <p className="flex justify-between"><span className="text-muted-foreground">صرف الإعلانات</span><span><Num v={x.spend} /> ج</span></p>
                    <p className="flex justify-between"><span className="text-muted-foreground">أوردرات</span><Num v={x.orders} /></p>
                    {!!x.open && <p className="flex justify-between"><span className="text-muted-foreground">منهم لسه في السكة</span><Num v={x.open} /></p>}
                </div>
            )}
            <table className="sr-only"><tbody>{days.map((day, i) => <tr key={day.d}><th>{longDay(day.d)}</th><td>{Math.round(vs[i])}</td></tr>)}</tbody></table>
        </div>
    );
}

/** A few small bars up or down, no numbers: the trend beside a row. */
export function Trend({ values, className }: { values: number[]; className?: string }) {
    const top = Math.max(1, ...values), low = Math.min(0, ...values), span = top - low, zero = (top / span) * 100;
    return (
        <span dir="ltr" aria-hidden className={cn("relative flex h-8 w-20 gap-0.5", className)}>
            <span className="absolute inset-x-0 h-px bg-border" style={{ top: `${zero}%` }} />
            {values.map((v, i) => (
                <span key={i} className="relative h-full flex-1">
                    <span className={cn("absolute inset-x-0", v >= 0 ? "rounded-t-sm bg-gain" : "rounded-b-sm bg-loss")} style={{ [v >= 0 ? "bottom" : "top"]: `${v >= 0 ? 100 - zero : zero}%`, height: `${(Math.abs(v) / span) * 100}%` }} />
                </span>
            ))}
        </span>
    );
}

/** Two or three choices side by side. */
export function Choice<T extends string>({ value, onChange, options, label, small }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string; small?: boolean }) {
    return (
        <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-muted p-0.5">
            {options.map(o => (
                <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
                    className={cn("rounded-md px-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", small ? "py-1 text-xs" : "py-1.5 text-sm",
                        o.value === value ? "bg-background font-semibold shadow-sm dark:bg-foreground/15" : "text-muted-foreground hover:text-foreground")}>
                    {o.label}
                </button>
            ))}
        </div>
    );
}
