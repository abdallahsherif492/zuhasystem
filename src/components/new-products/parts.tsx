"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy, ImageOff, Minus, Plus } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Num } from "@/components/ads/ads-parts";
import { cn } from "@/lib/utils";
import { splitOf, type Slice, type Verdict } from "@/lib/finder/board";
import type { Money, Section } from "@/lib/finder/rate";

/** The shared pieces of «منتجات جديدة». The one picture it is built on: where the price of a delivered order goes (MoneyBar). */

// ------------------------------------------------------------------ words and dates

const day = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "Africa/Cairo" });
const clock = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });
/** «النهارده 10:02 ص», «امبارح», «من 4 أيام», «12 ديسمبر». */
export function ago(iso: string, withTime = false): string {
    const t = Date.parse(iso), days = Math.round((Date.parse(dayKey.format(Date.now())) - Date.parse(dayKey.format(t))) / 86_400_000);
    const said = days <= 0 ? "النهارده" : days === 1 ? "امبارح" : days === 2 ? "من يومين" : days <= 10 ? `من ${days} أيام` : day.format(t);
    return withTime && days <= 1 ? `${said} ${clock.format(t)}` : said;
}
export const SECTION_WORD: Record<Section, string> = { win: "وينر محتمل", think: "يستاهل تفكير", extra: "إضافة للأوردر", rest: "تقييمه قليل" };

export function Rating({ value, section, size = "md" }: { value: number; section?: Section; size?: "sm" | "md" | "lg" }) {
    return (
        <span className={cn("font-bold leading-none tabular-nums", size === "lg" ? "text-6xl tracking-tight" : size === "md" ? "text-2xl" : "text-base", section === "win" ? "text-gain" : "text-foreground")}>
            <span className="sr-only">التقييم </span>{value}
        </span>
    );
}
const DOT: Record<Verdict["tone"], string> = { good: "bg-gain", warn: "bg-amber-500", bad: "bg-loss", quiet: "bg-spent" };
export const VerdictWord = ({ v }: { v: Verdict }) => <span className="inline-flex items-center gap-1.5 font-semibold"><span aria-hidden className={cn("h-2 w-2 rounded-full", DOT[v.tone])} />{v.word}</span>;

// ------------------------------------------------------------------ where the price goes

const FILL: Record<Slice["key"], string> = { cost: "bg-foreground/75 dark:bg-foreground/70", ship: "bg-foreground/45", ad: "bg-foreground/25", keep: "bg-gain" };

/** The price of a delivered order, cut into where it goes. When the costs run past the price, the part over it is red. */
export function MoneyBar({ money, addon, slim }: { money: Money; addon?: boolean; slim?: boolean }) {
    const all = splitOf(money, !!addon), keep = all[all.length - 1].v, costs = all.slice(0, -1), whole = Math.max(money.price, costs.reduce((s, x) => s + x.v, 0)) || 1;
    // The parts laid out from the start; whatever lies beyond the price is a loss.
    const laid = costs.map((x, i) => ({ ...x, v: Math.max(0, Math.min(x.v, money.price - costs.slice(0, i).reduce((s, y) => s + y.v, 0))) })).filter(x => x.v > 0);
    const label = `من أوردر متسلّم بـ ${money.price} جنيه: ${all.map(x => `${x.name} ${x.v}`).join("، ")}`;
    return (
        <div role="img" aria-label={label} className={cn("flex w-full gap-0.5 overflow-hidden", slim ? "h-1.5 rounded-full" : "h-9 rounded-lg")}>
            {laid.map(x => <span key={x.key} title={`${x.name}: ${x.v} ج`} className={cn("h-full transition-[width] duration-200 motion-reduce:transition-none", FILL[x.key])} style={{ width: `${x.v / whole * 100}%` }} />)}
            {keep !== 0 && <span title={`${keep > 0 ? "يفضلك" : "ناقص"}: ${Math.abs(keep)} ج`} className={cn("h-full transition-[width] duration-200 motion-reduce:transition-none", keep > 0 ? "bg-gain" : "bg-loss")} style={{ width: `${Math.abs(keep) / whole * 100}%` }} />}
        </div>
    );
}
/** The same bar with its amounts under it. */
export function MoneySplit({ money, addon }: { money: Money; addon?: boolean }) {
    const all = splitOf(money, !!addon);
    return (
        <div className="space-y-3">
            <MoneyBar money={money} addon={addon} />
            <dl className={cn("grid gap-x-3 gap-y-2", addon ? "grid-cols-2" : "grid-cols-4")}>
                {all.map(x => {
                    const last = x.key === "keep", lost = last && x.v < 0;
                    return (
                        <div key={x.key} className="flex flex-col">
                            <dt className="flex grow items-start gap-1.5 text-xs text-muted-foreground"><span aria-hidden className={cn("mt-1 h-2 w-2 shrink-0 rounded-[2px]", lost ? "bg-loss" : FILL[x.key])} />{lost ? "بتخسر" : x.name}</dt>
                            <dd className={cn("mt-1 flex h-7 items-end gap-1 font-bold", last ? cn("text-xl", lost ? "text-loss" : "text-gain") : "text-base")}><Num v={Math.abs(x.v)} /><span className="pb-0.5 text-xs font-normal text-muted-foreground">ج</span></dd>
                        </div>
                    );
                })}
            </dl>
        </div>
    );
}
/** The selling price, up and down by 25: the bar follows it. */
export function PriceStep({ value, onChange, least }: { value: number; onChange: (v: number) => void; least: number }) {
    const button = "flex h-10 w-10 items-center justify-center rounded-lg outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35";
    return (
        <span className="inline-flex items-center rounded-xl border bg-background">
            <button type="button" className={button} aria-label="قلّل السعر 25 جنيه" disabled={value - 25 < least} onClick={() => onChange(value - 25)}><Minus className="h-4 w-4" /></button>
            <span aria-live="polite" className="min-w-20 text-center text-lg font-bold tabular-nums">{value.toLocaleString("en-US")} <span className="text-xs font-normal text-muted-foreground">ج</span></span>
            <button type="button" className={button} aria-label="زوّد السعر 25 جنيه" onClick={() => onChange(value + 25)}><Plus className="h-4 w-4" /></button>
        </span>
    );
}

/** Of ten products like it, how many sold well here. */
export function Tens({ chance, base }: { chance: number; base: number }) {
    const n = Math.round(chance * 10), usual = Math.round(base * 10);
    return (
        <div className="space-y-1.5">
            <span aria-hidden className="flex gap-1">{Array.from({ length: 10 }, (_, i) => <span key={i} className={cn("h-2.5 w-2.5 rounded-full", i < n ? "bg-gain" : "bg-foreground/15")} />)}</span>
            <p className="text-sm">{n === 0 ? "نادر ما حاجة زيه بتبيع عندك" : <>{n === 1 ? "واحد" : n} من كل 10 زيه عندك باعوا كويس</>}<span className="text-muted-foreground"> (العادي {usual <= 1 ? "واحد" : usual})</span></p>
        </div>
    );
}

// ------------------------------------------------------------------ pictures

export function Picture({ src, alt, className }: { src: string | null | undefined; alt: string; className?: string }) {
    const [bad, setBad] = useState(false);
    if (!src || bad) return <span className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}><ImageOff className="h-5 w-5" /><span className="sr-only">{alt}: من غير صورة</span></span>;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} loading="lazy" className={cn("object-cover", className)} onError={() => setBad(true)} />;
}
/** The product's pictures: one large, the rest under it; the large one opens. */
export function Gallery({ photos, name }: { photos: string[]; name: string }) {
    const [at, setAt] = useState(0), [open, setOpen] = useState(false), src = photos[at] || photos[0];
    return (
        <div className="space-y-2">
            <button type="button" onClick={() => setOpen(true)} disabled={!src} aria-label={`كبّر صورة ${name}`} className="block w-full overflow-hidden rounded-2xl bg-white outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Picture src={src} alt={name} className="aspect-square w-full object-contain" />
            </button>
            {photos.length > 1 && (
                <div className="flex gap-2">
                    {photos.map((p, i) => (
                        <button key={p} type="button" onClick={() => setAt(i)} aria-label={`صورة ${i + 1}`} aria-pressed={i === at} className={cn("h-14 w-14 overflow-hidden rounded-lg bg-white outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring", i === at ? "ring-2 ring-foreground" : "opacity-70 hover:opacity-100")}>
                            <Picture src={p} alt="" className="h-full w-full" />
                        </button>
                    ))}
                </div>
            )}
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent dir="rtl" className="max-h-[92dvh] max-w-3xl border-0 bg-white p-2">
                    <DialogTitle className="sr-only">{name}</DialogTitle>
                    <Picture src={src} alt={name} className="max-h-[86dvh] w-full object-contain" />
                </DialogContent>
            </Dialog>
        </div>
    );
}

// ------------------------------------------------------------------ small things

export function CopyButton({ text, children }: { text: string; children: ReactNode }) {
    const [done, setDone] = useState(false);
    return (
        <button type="button" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }); }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            {done ? <Check className="h-4 w-4 text-gain" /> : <Copy className="h-4 w-4 text-muted-foreground" />}{done ? "اتنسخ" : children}
        </button>
    );
}
/** An empty place that says what comes next. */
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
    <div className="max-w-[60ch] py-10"><p className="text-lg font-semibold">{title}</p>{children && <div className="mt-2 leading-7 text-muted-foreground">{children}</div>}</div>
);
