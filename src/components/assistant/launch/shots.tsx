"use client";

import { useRef, useState } from "react";
import { ArrowUpLeft, Check, Expand, Loader2, Play, RotateCcw, Search, Trash2, TriangleAlert, Upload } from "lucide-react";
import { counted } from "@/components/ads/ads-parts";
import { Picture } from "@/components/new-products/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { picked, type LaunchView, type Shot } from "@/lib/launch/types";
import { cn } from "@/lib/utils";
import type { LaunchState } from "./use-launch";

/** The pictures and videos to choose from: one press chooses, the number is its place. The first picture is the page's main one. */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const KINDS = "video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp", ICON = "flex h-8 w-8 items-center justify-center rounded-lg bg-black/55 text-white hover:bg-black/75";
const siteOf = (s: Shot) => /tiktok/.test(s.page || "") ? "تيك توك" : "إنستجرام";

function Tile({ s, n, x, see }: { s: Shot; /** Its place among the chosen ones. */ n: number; x: LaunchState; see: () => void }) {
    const file = useRef<HTMLInputElement>(null), film = s.kind !== "photo", l = x.l!, chosen = picked(l).map(o => o.id);
    const flip = () => void x.patch({ on: s.on ? chosen.filter(i => i !== s.id) : [...chosen, s.id] });
    return (
        <li className="min-w-0">
            <div className={cn("relative overflow-hidden rounded-xl bg-muted", s.on && "ring-3 ring-primary")}>
                <button type="button" aria-pressed={s.on} aria-label={`${s.on ? "شيل اختيار" : "اختار"} ${film ? "الفيديو" : "الصورة"}${s.title ? `: ${s.title}` : ""}`} onClick={flip} className={cn("block w-full rounded-xl", FOCUS)}>
                    {s.kind === "video" && !s.thumb && s.src ? <video src={`${s.src}#t=0.6`} preload="metadata" muted playsInline className="aspect-[3/4] w-full bg-black object-cover" /> : s.kind === "link" && !s.thumb ? <span dir="auto" className="flex aspect-[3/4] w-full items-end p-2.5 text-start text-xs leading-5 text-muted-foreground"><span className="line-clamp-6">{s.title || siteOf(s)}</span></span> : <Picture src={s.thumb || (film ? null : s.src)} alt="" className={cn("w-full", film ? "aspect-[3/4]" : "aspect-square bg-white")} />}
                </button>
                <span aria-hidden className={cn("pointer-events-none absolute start-1.5 top-1.5 flex h-7 min-w-7 items-center justify-center rounded-full border-2 px-1.5 text-xs font-bold tabular-nums", s.on ? "border-primary bg-primary text-primary-foreground" : "border-white bg-black/30")}>{s.on ? n || <Check className="h-4 w-4" /> : ""}</span>
                {s.kind === "link" ? <a href={s.page} target="_blank" rel="noreferrer" aria-label={`افتحه على ${siteOf(s)}`} title={`افتحه على ${siteOf(s)}`} className={cn(ICON, FOCUS, "absolute end-1.5 top-1.5")}><ArrowUpLeft className="h-4 w-4" /></a>
                    : <button type="button" onClick={see} aria-label={film ? "شغّل الفيديو" : "كبّر الصورة"} className={cn(ICON, FOCUS, "absolute end-1.5 top-1.5")}>{film ? <Play className="h-4 w-4 fill-current" /> : <Expand className="h-4 w-4" />}</button>}
            </div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">
                {s.on && s.kind === "photo" && (n === 1 ? <p className="font-semibold text-foreground">الصورة الرئيسية</p> : <button type="button" onClick={() => void x.patch({ on: [s.id, ...chosen.filter(i => i !== s.id)] })} className={cn("min-h-7 rounded text-primary hover:underline", FOCUS)}>خليها الرئيسية</button>)}
                {s.on && s.kind === "link" && !s.pull?.no && <p role="status" className="flex min-h-7 items-center gap-1.5 text-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />بيتسحب، حوالي نص دقيقة</p>}
                {s.on && s.kind === "link" && s.pull?.no && <><p className="text-amber-700 dark:text-amber-400">{s.pull.no}</p><button type="button" onClick={() => x.again(s.id)} className={cn("me-3 inline-flex min-h-8 items-center gap-1 rounded font-semibold text-primary hover:underline", FOCUS)}><RotateCcw className="h-3.5 w-3.5" />جرّب تاني</button><button type="button" onClick={() => file.current?.click()} className={cn("inline-flex min-h-8 items-center gap-1 rounded font-semibold text-primary hover:underline", FOCUS)}><Upload className="h-3.5 w-3.5" />ارفع ملفه</button><input ref={file} type="file" accept="video/mp4,video/quicktime,video/webm" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void x.upload([f], s); e.target.value = ""; }} /></>}
                {s.mark && <p className="flex items-start gap-1 text-amber-700 dark:text-amber-400"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />{s.mark === "tongue" ? "عليه كلام بلغة تانية" : "عليه اسم أو رقم حد تاني"}</p>}
                {!s.on && <p className="truncate">{s.from}</p>}
            </div>
        </li>
    );
}

/** One of them, large, or playing. */
function Seen({ s, close, drop }: { s: Shot; close: () => void; drop: () => void }) {
    return (
        <Dialog open onOpenChange={o => { if (!o) close(); }}>
            <DialogContent dir="rtl" className="max-h-[94dvh] max-w-2xl gap-3 p-4">
                <DialogTitle className="truncate pe-8 text-base">{s.title || s.from}</DialogTitle>
                {s.kind === "video" ? <video src={s.src} controls autoPlay playsInline className="max-h-[74dvh] w-full rounded-lg bg-black" /> : <Picture src={s.src} alt={s.title || ""} className="max-h-[74dvh] w-full rounded-lg bg-white object-contain" />}
                <div className="flex justify-between gap-2"><Button variant="ghost" onClick={drop}><Trash2 className="h-4 w-4" />{s.kind === "video" ? "شيل الفيديو من هنا" : "شيل الصورة من هنا"}</Button>{s.page && <Button variant="ghost" asChild><a href={s.page} target="_blank" rel="noreferrer">مصدرها<ArrowUpLeft className="h-4 w-4" /></a></Button>}</div>
            </DialogContent>
        </Dialog>
    );
}

export function Shots({ x, l }: { x: LaunchState; l: LaunchView }) {
    const [seen, setSeen] = useState<Shot | null>(null), [all, setAll] = useState<Record<string, boolean>>({}), file = useRef<HTMLInputElement>(null), looking = l.job?.kind === "look";
    const films = picked(l, "video"), photos = picked(l, "photo"), waiting = picked(l, "link"), stuck = waiting.filter(s => s.pull?.no).length, coming = waiting.length - stuck;
    const groups = [{ key: "video", name: "فيديوهات جاهزة", note: l.looked && l.shots.some(s => s.kind === "video" && !s.path && !s.hosted && !s.says) ? "من المورد ومن جهازك. فيه فيديوهات ماتقراش الكلام اللي عليها: افتحها وبص عليها قبل ما تختارها." : "من المورد ومن جهازك.", few: 6 }, { key: "photo", name: "صور", note: "اللي مش من المورد اتأكد إنها نفس المنتج بالظبط: ده اللي العميل هيستناه.", few: 9 }, { key: "link", name: "تيك توك وإنستجرام", note: "اختار اللي يعجبك وهو يتسحب لوحده. الفيديو ملك صاحبه: الأضمن فيديو من غير وشوش ولا اسم متجر تاني، عشان ميتبلّغش عن الإعلان.", few: 6 }].map(g => ({ ...g, list: l.shots.filter(s => s.kind === g.key) })).filter(g => g.list.length);
    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={() => file.current?.click()}><Upload className="h-4 w-4" />ارفع من جهازك</Button>
                <Button variant="outline" disabled={!!l.job || !!x.busy} onClick={() => void x.run("look")}>{looking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{l.looked ? "دوّر تاني" : "دوّر على فيديوهات وصور"}</Button>
                <input ref={file} type="file" multiple accept={KINDS} className="hidden" onChange={e => { const f = [...(e.target.files || [])]; if (f.length) void x.upload(f); e.target.value = ""; }} />
            </div>
            {x.files.length > 0 && <ul className="space-y-2">{x.files.map(f => <li key={f.key} className="space-y-1 text-sm"><div className="flex justify-between gap-3"><span className="truncate" dir="auto">{f.name}</span><span className="tabular-nums text-muted-foreground">{Math.round(f.part * 100)}%</span></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-[width]" style={{ width: `${f.part * 100}%` }} /></div></li>)}</ul>}
            {l.shots.length > 0 && <p className="leading-7">{films.length + photos.length + waiting.length ? <>اخترت {[films.length && counted(films.length, "فيديو", "فيديوهين", "فيديوهات"), photos.length && counted(photos.length, "صورة", "صورتين", "صور")].filter(Boolean).join(" و")}{coming > 0 && <>{films.length + photos.length ? "، و" : ""}{counted(coming, "فيديو بيتسحب", "فيديوهين بيتسحبوا", "فيديوهات بتتسحب")}</>}{stuck > 0 && <span className="text-amber-700 dark:text-amber-400">{films.length + photos.length + coming ? "، و" : ""}{counted(stuck, "فيديو ماتسحبش", "فيديوهين ماتسحبوش", "فيديوهات ماتسحبتش")}</span>}.</> : "دوس على اللي يعجبك. أول صورة هي الرئيسية، وكل فيديو بيبقى إعلان."}</p>}
            {!l.shots.length && !looking && <p className="text-muted-foreground">لسه مفيش صور ولا فيديوهات.</p>}
            {groups.map(g => (
                <section key={g.key} aria-label={g.name} className="space-y-2.5">
                    <h4 className="font-semibold">{g.name} <span className="font-normal text-muted-foreground">{g.list.length}</span></h4>
                    {g.note && <p className="text-sm leading-6 text-muted-foreground">{g.note}</p>}
                    <ul className="grid grid-cols-3 gap-x-2.5 gap-y-3">{(all[g.key] ? g.list : g.list.filter((s, i) => i < g.few || s.on)).map(s => <Tile key={s.id} s={s} n={(s.kind === "photo" ? photos : s.kind === "video" ? films : []).findIndex(o => o.id === s.id) + 1} x={x} see={() => setSeen(s)} />)}</ul>
                    {g.list.length > g.few && !all[g.key] && <Button variant="outline" onClick={() => setAll({ ...all, [g.key]: true })}>اعرض الكل ({g.list.length})</Button>}
                </section>
            ))}
            {seen && <Seen s={seen} close={() => setSeen(null)} drop={() => { void x.patch({ drop: seen.id }); setSeen(null); }} />}
        </div>
    );
}
