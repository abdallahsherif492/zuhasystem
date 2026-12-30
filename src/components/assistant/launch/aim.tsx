"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Check, ChevronDown, Loader2, Search, X } from "lucide-react";
import { Choice, Num } from "@/components/ads/ads-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { Buyers, Size } from "@/lib/launch/aim";
import type { Line } from "@/lib/launch/chats";
import { GOVERNS, PARTS, type Part, type Place } from "@/lib/launch/governs";
import { KINDS, phoneOf, phoneSay, type Aimed } from "@/lib/launch/plan";
import { AUDIENCES, SPOTS, VIAS, type Like, type Spots, type Via } from "@/lib/launch/types";
import { cn } from "@/lib/utils";
import type { Reply } from "./use-launch";

/** Who sees the ad and where it takes them: a line for each choice, opened to change it. The same for a launch and for the shop's own beginning. */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring";
export type Asking = (body: Record<string, unknown>) => Promise<Reply>;
interface Props { v: Aimed; set: (p: Partial<Aimed>) => void; ask: Asking; /** The campaign is made already with these: only shown. */ still?: boolean }
const million = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")} مليون` : `${Math.round(n / 1000)} ألف`;

function Row({ name, value, open, flip, children }: { name: string; value: ReactNode; open: boolean; flip: () => void; children: ReactNode }) {
    const id = useId();
    return (
        <div className="border-t first:border-t-0">
            <button type="button" aria-expanded={open} aria-controls={id} onClick={flip} className={cn("flex min-h-12 w-full items-center gap-3 rounded-lg py-2 text-start", FOCUS)}>
                <span className="w-24 shrink-0 text-sm text-muted-foreground">{name}</span><span className="min-w-0 flex-1 text-sm font-semibold leading-6">{value}</span><ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
            </button>
            {open && <div id={id} className="space-y-4 pb-5 pt-1">{children}</div>}
        </div>
    );
}
const Toggle = ({ say, note, on, set }: { say: string; note?: string; on: boolean; set: (v: boolean) => void }) => <label className="flex items-start justify-between gap-4"><span className="text-sm leading-6">{say}{note && <span className="block text-muted-foreground">{note}</span>}</span><Switch checked={on} onCheckedChange={set} aria-label={say} className="mt-1" /></label>;

export function AimPicker({ v, set, ask }: Props) {
    const [open, setOpen] = useState<string | null>(null), row = (k: string) => ({ open: open === k, flip: () => setOpen(open === k ? null : k) });
    const [places, setPlaces] = useState<Place[] | null>(null), [buyers, setBuyers] = useState<Buyers | null>(null), [size, setSize] = useState<{ of: string; is?: Size; no?: string } | null>(null), no = v.no || [], key = JSON.stringify(v);
    // How many it reaches, a moment after the last change.
    useEffect(() => {
        let gone = false;
        const t = setTimeout(async () => { const r = await ask({ action: "size", plan: JSON.parse(key) }); if (!gone) setSize({ of: key, ...(r.size ? { is: r.size } : { no: r.error }) }); }, 900);
        return () => { gone = true; clearTimeout(t); };
    }, [key, ask]);
    const wants = open === "where" && !places ? "places" : open === "ages" && !buyers ? "buyers" : null;
    useEffect(() => { if (wants) void ask({ action: wants }).then(r => { if (r.places) setPlaces(r.places); if (r.buyers) setBuyers(r.buyers); }); }, [wants, ask]);
    const weak = (places || []).filter(p => p.weak && !no.includes(p.key)).map(p => p.key), flip = (k: string) => set({ no: no.includes(k) ? no.filter(x => x !== k) : [...no, k] }), left = GOVERNS.length - no.length;
    const narrow = [v.fresh && "من غير اللي اشتروا", v.ios && "آيفون بس", v.land && "القرى كمان"].filter(Boolean) as string[], fresh = size?.of === key;
    return (
        <div>
            <div className="rounded-xl border px-4">
                <Row name="الجمهور" value={AUDIENCES[v.audience].name} {...row("who")}>
                    <div role="radiogroup" aria-label="الجمهور" className="space-y-1">{KINDS.map(k => (
                        <button key={k} type="button" role="radio" aria-checked={v.audience === k} onClick={() => set({ audience: k })} className={cn("flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-start hover:bg-muted", v.audience === k && "bg-muted", FOCUS)}>
                            <span aria-hidden className={cn("mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", v.audience === k && "border-primary bg-primary text-primary-foreground")}>{v.audience === k && <Check className="h-3 w-3" />}</span>
                            <span className="text-sm leading-6"><span className="font-semibold">{AUDIENCES[k].name}</span><span className="block text-muted-foreground">{AUDIENCES[k].note}</span></span>
                        </button>
                    ))}</div>
                    {v.audience === "own" && <Likes v={v.likes || []} set={likes => set({ likes })} ask={ask} />}
                </Row>
                <Row name="السن والنوع" value={`${v.ages[0]} لـ ${v.ages[1]}${v.gender === "she" ? "، ستات بس" : v.gender === "he" ? "، رجالة بس" : ""}`} {...row("ages")}>
                    <div className="flex flex-wrap items-center gap-4">
                        <span className="flex items-center gap-2 text-sm">من<Age name="من سن" value={v.ages[0]} from={18} to={v.ages[1] - 2} set={a => set({ ages: [a, v.ages[1]] })} />لـ<Age name="لسن" value={v.ages[1]} from={v.ages[0] + 2} to={65} set={a => set({ ages: [v.ages[0], a] })} /></span>
                        <Choice label="النوع" value={v.gender || "all"} onChange={gender => set({ gender })} options={[{ value: "all", label: "الكل" }, { value: "she", label: "ستات" }, { value: "he", label: "رجالة" }]} />
                    </div>
                    {buyers && <WhoBuys b={buyers} />}
                </Row>
                <Row name="المحافظات" value={no.length ? left <= 5 ? GOVERNS.filter(g => !no.includes(g.key)).map(g => g.name).join("، ") : `كلها ما عدا ${no.length <= 3 ? GOVERNS.filter(g => no.includes(g.key)).map(g => g.name).join("، ") : no.length}` : "كلها"} {...row("where")}>
                    <p className="text-sm leading-6 text-muted-foreground">دوس على المحافظة عشان الإعلان مايظهرش فيها. الرقم: من كل 100 أوردر منها، كام اتسلّم عندك.</p>
                    <div className="flex flex-wrap gap-2">
                        {weak.length > 0 && <Button size="sm" variant="outline" onClick={() => set({ no: [...no, ...weak] })}>شيل الأضعف: {GOVERNS.filter(g => weak.includes(g.key)).map(g => g.name).slice(0, 4).join("، ")}{weak.length > 4 && ` و${weak.length - 4} كمان`}</Button>}
                        {no.length > 0 && <Button size="sm" variant="ghost" onClick={() => set({ no: [] })}>رجّعهم كلهم</Button>}
                    </div>
                    {(Object.keys(PARTS) as Part[]).map(part => { const list = GOVERNS.filter(g => g.part === part), out = list.every(g => no.includes(g.key)); return (
                        <div key={part} className="space-y-2">
                            <div className="flex items-center justify-between gap-3"><h5 className="text-sm font-semibold">{PARTS[part]}</h5><button type="button" onClick={() => set({ no: out ? no.filter(k => !list.some(g => g.key === k)) : [...new Set([...no, ...list.map(g => g.key)])] })} className={cn("min-h-8 rounded text-sm text-primary hover:underline", FOCUS)}>{out ? "رجّعهم" : "شيلهم كلهم"}</button></div>
                            <ul className="flex flex-wrap gap-2">{list.map(g => { const off = no.includes(g.key), p = places?.find(x => x.key === g.key); return <li key={g.key}><button type="button" aria-pressed={!off} onClick={() => flip(g.key)} className={cn("flex min-h-9 items-center gap-2 rounded-lg border px-3 text-sm", off ? "border-dashed text-muted-foreground line-through" : "bg-muted/60 font-medium", FOCUS)}>{g.name}{p && p.orders >= 10 && <span className={cn("text-xs tabular-nums no-underline", p.weak ? "text-loss" : "text-muted-foreground")}>{p.good}</span>}</button></li>; })}</ul>
                        </div>
                    ); })}
                    <Toggle say="القرى كمان" note="من غيرها بيظهر في المدن بس" on={!!v.land} set={land => set({ land })} />
                </Row>
                <Row name="أماكن الظهور" value={SPOTS[v.spots || "auto"]} {...row("spots")}>
                    <Choice small label="أماكن الظهور" value={v.spots || "auto"} onChange={(spots: Spots) => set({ spots })} options={(Object.keys(SPOTS) as Spots[]).map(k => ({ value: k, label: SPOTS[k].replace(/ بس$/, "") }))} />
                    <p className="text-sm leading-6 text-muted-foreground">«كل الأماكن» أرخص في الغالب: ميتا بتروح للمكان اللي بيبيع.</p>
                </Row>
                <Row name="تضييق" value={[...narrow, ...(v.audience !== "own" && v.likes?.length ? [`${v.likes.length} اهتمام`] : [])].join("، ") || "مفيش"} {...row("more")}>
                    <Toggle say="من غير اللي اشتروا منك" note="آخر 6 شهور" on={!!v.fresh || v.audience === "alike"} set={x => set({ fresh: x })} />
                    <Toggle say="آيفون بس" on={!!v.ios} set={ios => set({ ios })} />
                </Row>
            </div>
            <p role="status" className="mt-2 flex min-h-6 items-center gap-2 text-sm text-muted-foreground">{!fresh ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />بيحسب الحجم</> : size?.is ? <span className={cn(size.is.to < 800_000 && "text-amber-700 dark:text-amber-400")}>حوالي {million(size.is.from)} لـ {million(size.is.to)} شخص{size.is.to < 800_000 ? "، صغير: الإعلان هيتكرر عليهم بسرعة" : ""}</span> : size?.no}</p>
        </div>
    );
}
function Age({ name, value, from, to, set }: { name: string; value: number; from: number; to: number; set: (v: number) => void }) {
    return <select aria-label={name} value={value} onChange={e => set(Number(e.target.value))} className={cn("h-10 rounded-lg border bg-background px-2 text-base font-semibold tabular-nums", FOCUS)}>{Array.from({ length: Math.max(1, to - from + 1) }, (_, i) => from + i).map(a => <option key={a} value={a}>{a === 65 ? "65+" : a}</option>)}</select>;
}
/** Who bought in three months from the shop's own ads. */
function WhoBuys({ b }: { b: Buyers }) {
    const buys = b.groups.reduce((s, g) => s + g.buys, 0), she = b.groups.filter(g => g.who === "she").reduce((s, g) => s + g.buys, 0), ages = [...new Set(b.groups.map(g => g.ages))].sort().map(a => { const l = b.groups.filter(g => g.ages === a), n = l.reduce((s, g) => s + g.buys, 0), spend = l.reduce((s, g) => s + g.spend, 0); return { a, n, each: n >= 10 ? spend / n : null }; }).filter(x => x.n >= 5), top = Math.max(1, ...ages.map(x => x.n));
    if (buys < 60) return null;
    return (
        <div className="space-y-2">
            <p className="text-sm leading-6">اللي اشتروا من إعلاناتك آخر 3 شهور: <b>{Math.round(100 * she / buys)}% ستات</b></p>
            <table className="w-full text-sm"><thead><tr className="text-muted-foreground"><th className="w-16 py-1 text-start font-normal">السن</th><th className="text-start font-normal">الأوردرات</th><th className="w-28 text-end font-normal">تكلفة الأوردر</th></tr></thead><tbody>{ages.map(x => <tr key={x.a}><td className="py-1 tabular-nums"><bdi dir="ltr">{x.a}</bdi></td><td><span className="flex items-center gap-2"><span aria-hidden className="h-2 rounded-full bg-primary/70" style={{ width: `${Math.max(3, 60 * x.n / top)}%` }} /><Num v={x.n} /></span></td><td className="text-end">{x.each ? <><Num v={x.each} /> ج</> : "–"}</td></tr>)}</tbody></table>
        </div>
    );
}
/** Interests, looked up in Meta's own list. */
function Likes({ v, set, ask }: { v: Like[]; set: (l: Like[]) => void; ask: Asking }) {
    const [q, setQ] = useState(""), [found, setFound] = useState<Like[] | null>(null), [busy, setBusy] = useState(false);
    return (
        <div className="space-y-3">
            {v.length > 0 && <ul className="flex flex-wrap gap-2">{v.map(x => <li key={x.id} className="flex min-h-9 items-center gap-1 rounded-lg bg-muted ps-3 text-sm font-medium">{x.name}<button type="button" aria-label={`شيل ${x.name}`} onClick={() => set(v.filter(o => o.id !== x.id))} className={cn("flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground", FOCUS)}><X className="h-4 w-4" /></button></li>)}</ul>}
            <form className="flex gap-2" onSubmit={async e => { e.preventDefault(); if (q.trim().length < 2) return; setBusy(true); const r = await ask({ action: "likes", q }); setBusy(false); setFound(r.likes || []); }}><Input value={q} onChange={e => setQ(e.target.value)} aria-label="دوّر على اهتمام" placeholder="مثلاً: ديكور، أو Home decor" className="h-10" /><Button type="submit" variant="outline" className="h-10" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}دوّر</Button></form>
            {found && (found.length ? <ul className="flex flex-wrap gap-2">{found.filter(f => !v.some(x => x.id === f.id)).map(f => <li key={f.id}><button type="button" onClick={() => set([...v, f])} className={cn("min-h-9 rounded-lg border px-3 text-sm hover:bg-muted", FOCUS)}>{f.name}</button></li>)}</ul> : <p className="text-sm text-muted-foreground">ميتا ماعندهاش اهتمام بالاسم ده. جرّبه بالإنجليزي.</p>)}
        </div>
    );
}

/** Where the ad takes them: the page, or a chat, and to which number. */
export function DoorPicker({ v, set, ask, page = true }: { v: Aimed; set: (p: Partial<Aimed>) => void; ask: Asking; /** There is a page to send them to. */ page?: boolean }) {
    const chat = v.goal === "chat" || !page, wa = chat && v.via !== "meta", [lines, setLines] = useState<Line[] | null>(null), [typed, setTyped] = useState(""), [other, setOther] = useState(false), [state, setState] = useState<{ number: string; busy?: boolean; no?: string } | null>(null);
    useEffect(() => { if (wa && !lines) void ask({ action: "lines" }).then(r => setLines(r.lines || [])); }, [wa, lines, ask]);
    /** Asked of Meta at once: better than when the campaign is being made. */
    const choose = async (number: string) => { set({ number }); setState({ number, busy: true }); const r = await ask({ action: "number", number }); setState({ number, ...(r.number ? {} : { no: r.error || "ماقدرتش أتأكد من الرقم دلوقتي." }) }); };
    const list = [...(lines || []), ...(v.number && lines && !lines.some(x => x.number === v.number) ? [{ number: v.number, name: "اللي كتبته" }] : [])];
    return (
        <div className="space-y-4">
            <div className="space-y-1.5"><p className="text-sm">الإعلان يفتح</p>{page ? <Choice label="الإعلان يفتح" value={chat ? "chat" : "site"} onChange={goal => set({ goal })} options={[{ value: "site", label: "صفحة المنتج" }, { value: "chat", label: "شات" }]} /> : <p className="font-semibold">شات</p>}</div>
            {chat && <div className="space-y-1.5"><p className="text-sm">الشات يبقى على</p><Choice label="الشات يبقى على" value={v.via || "all"} onChange={(via: Via) => set({ via })} options={(Object.keys(VIAS) as Via[]).map(k => ({ value: k, label: VIAS[k].name }))} /><p className="text-sm leading-6 text-muted-foreground">{VIAS[v.via || "all"].note}. السعر وطريقة الطلب والمواصفات بيترد عليهم لوحدهم أول ما الشات يفتح.</p></div>}
            {wa && <fieldset className="space-y-2">
                <legend className="mb-1.5 text-sm">رقم الواتساب</legend>
                {!lines && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />بيجيب أرقامك</p>}
                {list.map(x => <label key={x.number} className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", v.number === x.number && "border-primary bg-muted")}><input type="radio" name="wa-number" checked={v.number === x.number} onChange={() => void choose(x.number)} className="h-4 w-4 accent-primary" /><bdi dir="ltr" className="font-semibold tabular-nums">{phoneSay(x.number)}</bdi><span className="truncate text-sm text-muted-foreground">{x.name}</span></label>)}
                {lines && (other ? <form className="flex gap-2" onSubmit={e => { e.preventDefault(); const n = phoneOf(typed); if (!n) return setState({ number: "", no: "اكتب الرقم كامل، زي 01012345678." }); setOther(false); setTyped(""); void choose(n); }}><Input autoFocus dir="ltr" inputMode="tel" value={typed} onChange={e => setTyped(e.target.value)} aria-label="رقم الواتساب" placeholder="01012345678" className="h-10 text-start tabular-nums" /><Button type="submit" variant="outline" className="h-10">استخدمه</Button></form>
                    : <Button type="button" variant="ghost" size="sm" onClick={() => setOther(true)}>رقم تاني</Button>)}
                {state && (state.busy ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />بيتأكد إن ميتا موافقة على الرقم</p> : state.no ? <p role="alert" className="text-sm leading-6 text-amber-700 dark:text-amber-400">{state.no}</p> : <p role="status" className="flex items-center gap-1.5 text-sm text-gain"><Check className="h-4 w-4" />ميتا قابلة الرقم ده</p>)}
            </fieldset>}
        </div>
    );
}
