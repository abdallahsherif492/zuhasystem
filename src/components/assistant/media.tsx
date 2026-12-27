"use client";

import { useState } from "react";
import { ArrowUpLeft, Check, Copy, Eye, Loader2, Play } from "lucide-react";
import { Picture } from "@/components/new-products/parts";
import { lookYourself, type Found, type Photo, type Video } from "@/lib/finder/talk";
import { cn } from "@/lib/utils";

/** The videos and pictures found of a product, each opening where it was found, and all their links in one press. */

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const long = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const SITES: { key: Video["site"]; name: string }[] = [{ key: "tiktok", name: "تيك توك" }, { key: "instagram", name: "إنستجرام" }];
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
export const LINK = "inline-flex min-h-9 items-center gap-1 text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

export function CopyLinks({ links, children, quiet }: { links: string[]; children?: string; quiet?: boolean }) {
    const [done, setDone] = useState(false), copy = () => void navigator.clipboard.writeText(links.join("\n")).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); });
    if (quiet) return <button type="button" onClick={copy} aria-label="انسخ اللينك" title="انسخ اللينك" className={cn("flex h-8 w-8 items-center justify-center rounded-lg bg-black/55 text-white hover:bg-black/75", FOCUS)}>{done ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}</button>;
    return <button type="button" onClick={copy} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium hover:bg-muted", FOCUS)}>{done ? <Check className="h-4 w-4 text-gain" /> : <Copy className="h-4 w-4 text-muted-foreground" />}{done ? "اتنسخت" : children}</button>;
}

function Clip({ v }: { v: Video }) {
    return (
        <li className="min-w-0">
            <div className="group relative overflow-hidden rounded-xl bg-muted">
                <a href={v.url} target="_blank" rel="noreferrer" aria-label={`افتح الفيديو: ${v.title}`} className={cn("block rounded-xl", FOCUS)}>
                    <Picture src={v.thumb} alt="" className="aspect-[3/4] w-full" />
                    <span className="absolute inset-0 flex items-center justify-center"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white transition-colors group-hover:bg-black/70"><Play className="h-4 w-4 fill-current" /></span></span>
                    <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/75 to-transparent px-2.5 pb-2 pt-8 text-xs font-semibold tabular-nums text-white" dir="ltr">
                        <span>{v.secs ? long(v.secs) : ""}</span>{v.views ? <span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" />{compact.format(v.views)}</span> : null}
                    </span>
                </a>
                <span className="absolute end-1.5 top-1.5"><CopyLinks quiet links={[v.url]} /></span>
            </div>
            {v.title && <p dir="auto" className="mt-1.5 line-clamp-2 text-xs leading-5 text-muted-foreground">{v.title}</p>}
        </li>
    );
}
function Shot({ p }: { p: Photo }) {
    return (
        <li className="min-w-0">
            <div className="relative overflow-hidden rounded-xl border bg-white">
                <a href={p.url} target="_blank" rel="noreferrer" aria-label={`افتح الصورة: ${p.title}`} className={cn("block rounded-xl", FOCUS)}><Picture src={p.url} alt="" className="aspect-square w-full" /></a>
                <span className="absolute end-1.5 top-1.5"><CopyLinks quiet links={[p.url]} /></span>
            </div>
            <a href={p.page} target="_blank" rel="noreferrer" title={p.title} className={cn("mt-1 inline-flex min-h-7 max-w-full items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground", FOCUS)}><span className="truncate">{p.site}{p.film ? " وفيه فيديو" : ""}</span><ArrowUpLeft className="h-3 w-3 shrink-0" /></a>
        </li>
    );
}

export function Media({ i, busy, narrow }: { i: Pick<Found, "name" | "en" | "picture" | "videos" | "photos">; /** Still being looked for. */ busy?: boolean; narrow?: boolean }) {
    const [all, setAll] = useState<Record<string, boolean>>({}), videos = (i.videos || []).filter(v => SITES.some(s => s.key === v.site)), photos = i.photos || [];
    const grid = narrow ? "grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3" : "grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 lg:grid-cols-6", few = 6;
    const more = (key: string, n: number, cap: number) => n > cap && !all[key] && <button type="button" onClick={() => setAll({ ...all, [key]: true })} className={cn("mt-3 min-h-10 rounded-lg border px-4 text-sm font-medium hover:bg-muted", FOCUS)}>اعرض الباقي ({n - cap})</button>;
    return (
        <div className="space-y-7">
            {SITES.map(s => {
                const l = videos.filter(v => v.site === s.key);
                return l.length > 0 && (
                    <section key={s.key} aria-label={`فيديوهات ${s.name}`}>
                        <header className="mb-2 flex items-center justify-between gap-3"><h4 className="font-semibold">{s.name} <span className="font-normal text-muted-foreground">{l.length}</span></h4><CopyLinks links={l.map(v => v.url)}>انسخ اللينكات</CopyLinks></header>
                        <ul className={grid}>{l.slice(0, all[s.key] ? 99 : few).map(v => <Clip key={v.url} v={v} />)}</ul>
                        {more(s.key, l.length, few)}
                    </section>
                );
            })}
            {photos.length > 0 && (
                <section aria-label="صور">
                    <header className="mb-2 flex items-center justify-between gap-3"><h4 className="font-semibold">صور <span className="font-normal text-muted-foreground">{photos.length}</span></h4><CopyLinks links={photos.map(p => p.url)}>انسخ اللينكات</CopyLinks></header>
                    <ul className={grid}>{photos.slice(0, all.photos ? 99 : few * 2).map(p => <Shot key={p.url} p={p} />)}</ul>
                    {more("photos", photos.length, few * 2)}
                </section>
            )}
            {busy && <p role="status" className="flex items-center gap-2.5 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />بيدوّر على فيديوهات وصور، حوالي نص دقيقة</p>}
            {!busy && !videos.length && !photos.length && <p className="text-muted-foreground">مالقاش فيديوهات ولا صور ليه.</p>}
            {!busy && <p className="flex flex-wrap items-center gap-x-4 text-sm"><span className="text-muted-foreground">دوّر بنفسك</span>{lookYourself(i).map(l => <a key={l.say} href={l.url} target="_blank" rel="noreferrer" className={LINK}>{l.say}</a>)}</p>}
        </div>
    );
}
