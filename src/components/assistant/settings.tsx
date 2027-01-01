"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Choice, counted } from "@/components/ads/ads-parts";
import { ago } from "@/components/new-products/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { askSettingsOf, facebookPage, SOURCES, type AskSettings, type Places } from "@/lib/finder/ask-settings";
import { chosen, type Aimed } from "@/lib/launch/plan";
import { ClaudeBox } from "./claude";
import { ModelPick } from "./composer";
import { ColourPicker, Sample } from "./launch/designs";
import { AimPicker, DoorPicker, type Asking } from "./launch/aim";
import type { AssistantState } from "./use-assistant";

/** What makes the assistant this business's own: its instructions, where it looks, what it never brings. */

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
    return <section className="grid gap-x-10 gap-y-4 border-t py-8 first:border-t-0 first:pt-2 md:grid-cols-[13rem_minmax(0,1fr)]"><div><h2 className="font-bold">{title}</h2>{note && <p className="mt-1 text-sm leading-6 text-muted-foreground">{note}</p>}</div><div className="min-w-0 space-y-4">{children}</div></section>;
}
/** One line to add with, two when a name goes with it. */
function Add({ label, placeholder, second, add }: { label: string; placeholder: string; second?: string; add: (v: string, name: string) => Promise<boolean> | boolean }) {
    const [v, setV] = useState(""), [n, setN] = useState(""), [busy, setBusy] = useState(false);
    return (
        <form className="flex flex-wrap items-center gap-2" onSubmit={async e => { e.preventDefault(); if (!v.trim()) return; setBusy(true); if (await add(v.trim(), n.trim())) { setV(""); setN(""); } setBusy(false); }}>
            <Input aria-label={label} dir={second ? "ltr" : "auto"} placeholder={placeholder} value={v} onChange={e => setV(e.target.value)} className="h-10 min-w-44 flex-1" />
            {second && <Input aria-label={second} placeholder={second} value={n} onChange={e => setN(e.target.value)} className="h-10 w-36" />}
            <Button type="submit" variant="outline" className="h-10" disabled={busy || !v.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}ضيف</Button>
        </form>
    );
}
const Off = ({ say, onClick }: { say: string; onClick: () => void }) => <Button type="button" variant="ghost" size="icon" aria-label={say} title={say} onClick={onClick}><Trash2 className="h-4 w-4 text-muted-foreground" /></Button>;
const LIST = "divide-y rounded-xl border", ITEM = "flex min-h-14 items-center gap-3 py-2 pe-2 ps-4";

export function Settings({ a, first, ask }: { a: AssistantState; first: AskSettings; ask: Asking }) {
    const [s, setS] = useState(first), [saving, setSaving] = useState(false), [places, setPlaces] = useState<Places | null>(null), { places: read } = a;
    useEffect(() => { let on = true; void read().then(p => { if (on) setPlaces(p); }); return () => { on = false; }; /* once, when it opens */ // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const set = (more: Partial<AskSettings>) => setS(x => ({ ...x, ...more })), launch = (more: Partial<AskSettings["launch"]>) => setS(x => ({ ...x, launch: { ...x.launch, ...more } })), changed = JSON.stringify(s) !== JSON.stringify(a.settings);
    const aimed: Aimed = { audience: s.launch.audience, ages: s.launch.ages, ...s.launch.aim };
    const aim = ({ audience, ages, ...rest }: Partial<Aimed>) => setS(x => ({ ...x, launch: { ...x.launch, ...(audience ? { audience } : {}), ...(ages ? { ages } : {}), aim: chosen(x.launch.aim, rest) } }));
    const save = async () => { const clean = askSettingsOf(s); setS(clean); setSaving(true); if (await a.save(clean)) toast.success("اتحفظ، وبيمشي عليه من السؤال الجاي."); setSaving(false); };
    const channel = async (body: Parameters<typeof a.channel>[0]) => { if (!await a.channel(body)) return false; const p = await read(); if (p) setPlaces(p); return true; };
    const shop = async (site: string, remove = false) => { const p = await a.shop(site, remove); if (p) setPlaces(p); return !!p; };
    const number = (v: string) => { const n = Number(v); return v && Number.isFinite(n) && n > 0 ? Math.round(n) : null; };
    const loading = <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />;
    return (
        <div className="mx-auto w-full max-w-4xl px-4 pb-32 pt-6 sm:px-6">
            <h1 className="pb-6 text-2xl font-bold">التعليمات والمصادر</h1>
            <Part title="تعليماتك" note="بينفذها في كل رد، زي ما هي مكتوبة.">
                <Textarea value={s.instructions} maxLength={6000} onChange={e => set({ instructions: e.target.value })} aria-label="تعليماتك" className="field-sizing-content min-h-40 leading-7" placeholder={"مثلاً:\nركّز على حاجات المطبخ والحمام.\nأي منتج هامشه أقل من 100 جنيه قولي عليه بصراحة.\nمع كل منتج اكتبلي فكرة فيديو في سطر."} />
            </Part>
            <Part title="اللي فاكره عنك" note="بيحفظها من كلامك في الشات، زي «متجيبش قابل للكسر»، وبيمشي عليها في كل محادثة.">
                {s.notes.length > 0 ? <ul className={LIST}>{s.notes.map(q => <li key={q} className={ITEM}><span className="min-w-0 flex-1 leading-6">{q}</span><Off say={`انسى «${q.slice(0, 40)}»`} onClick={() => set({ notes: s.notes.filter(x => x !== q) })} /></li>)}</ul> : <p className="text-sm text-muted-foreground">لسه مفيش. قوله في الشات «افتكر إن…» أو ضيف هنا.</p>}
                {s.notes.length < 40 && <Add label="حاجة يفتكرها" placeholder="مثلاً: متجيبش حاجة قابلة للكسر" add={v => { if (!s.notes.includes(v)) set({ notes: [...s.notes, v.slice(0, 200)] }); return true; }} />}
            </Part>
            <Part title="عن البيزنيس" note="بتبيع إيه ولمين. بيختار على أساسه.">
                <Textarea value={s.about} maxLength={1500} onChange={e => set({ about: e.target.value })} aria-label="عن البيزنيس" className="field-sizing-content min-h-24 leading-7" placeholder="مثلاً: متجر أدوات منزلية ومنظمات، زباينا أغلبهم ستات في القاهرة والدلتا، ومتوسط الأوردر 400 جنيه." />
            </Part>
            <Part title="بيدوّر فين" note="اقفل أي مصدر مش عايزه يستخدمه.">
                <ul className={LIST}>{SOURCES.map(x => <li key={x.key} className={ITEM}><label htmlFor={`src-${x.key}`} className="min-w-0 flex-1 cursor-pointer"><span className="font-medium">{x.name}</span><span className="block text-sm leading-6 text-muted-foreground">{x.key === "ads" && places && !places.ads ? "محتاجة APIFY_TOKEN في Netlify" : x.note}</span></label><Switch id={`src-${x.key}`} className="me-2" checked={s.sources[x.key]} onCheckedChange={on => set({ sources: { ...s.sources, [x.key]: on } })} /></li>)}</ul>
            </Part>
            <Part title="قنوات الموردين" note="قنوات تيليجرام عامة. هي نفسها اللي «منتجات جديدة» بيقراها.">
                {!places ? loading : places.channels.length > 0 && <ul className={LIST}>{places.channels.map(c => (
                    <li key={c.username} className={ITEM}>
                        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{c.vendor}</span><a href={`https://t.me/${c.username}`} target="_blank" rel="noreferrer" dir="ltr" className="inline-block text-sm text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">t.me/{c.username}</a></span>
                        <Switch checked={c.enabled} aria-label={`اقرا ${c.vendor}`} onCheckedChange={enabled => { setPlaces({ ...places, channels: places.channels.map(x => x.username === c.username ? { ...x, enabled } : x) }); void channel({ username: c.username, enabled }); }} />
                        <Off say={`شيل ${c.vendor}`} onClick={() => { if (window.confirm(`تشيل قناة ${c.vendor}؟ «منتجات جديدة» كمان مش هيقراها.`)) void channel({ username: c.username, remove: true }); }} />
                    </li>
                ))}</ul>}
                <Add label="لينك القناة" placeholder="t.me/اسم_القناة" second="اسم المورد" add={(v, n) => channel({ username: v, vendor: n || v.replace(/^.*\//, "") })} />
            </Part>
            <Part title="متاجر المنافسين" note="بيقرا الأكتر مبيعًا عندهم وأسعارهم.">
                {!places ? loading : places.shops.length > 0 && <ul className={LIST}>{places.shops.map(x => <li key={x.site} className={ITEM}><span className="min-w-0 flex-1"><a href={`https://${x.site}`} target="_blank" rel="noreferrer" dir="ltr" className="inline-block font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{x.site}</a><span className="block text-sm text-muted-foreground">{x.products ? `${counted(x.products, "منتج", "منتجين", "منتجات")}${x.readAt ? `، اتقرا ${ago(x.readAt)}` : ""}` : "لسه ماتقراش"}</span></span><Off say={`شيل ${x.site}`} onClick={() => void shop(x.site, true)} /></li>)}</ul>}
                <Add label="عنوان المتجر" placeholder="عنوان المتجر، زي shop.com" add={v => shop(v)} />
            </Part>
            <Part title="صفحات المنافسين على فيسبوك" note="بيشوف إعلاناتهم الشغالة في مكتبة الإعلانات.">
                {s.pages.length > 0 && <ul className={LIST}>{s.pages.map(p => <li key={p.url} className={ITEM}><span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span><a href={p.url} target="_blank" rel="noreferrer" dir="ltr" className="inline-block max-w-full truncate text-sm text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{p.url.replace("https://www.", "")}</a></span><Off say={`شيل ${p.name}`} onClick={() => set({ pages: s.pages.filter(x => x.url !== p.url) })} /></li>)}</ul>}
                <Add label="لينك الصفحة" placeholder="facebook.com/اسم_الصفحة" second="اسم الصفحة" add={(v, n) => { const url = facebookPage(v); if (!url) { toast.error("ده مش لينك صفحة فيسبوك."); return false; } if (!s.pages.some(p => p.url === url)) set({ pages: [...s.pages, { url, name: n || url.split("/").pop()! }] }); return true; }} />
            </Part>
            <Part title="قواعد الاختيار" note="سيب الخانة فاضية لو مفيش حد.">
                <div className="flex flex-wrap gap-4">
                    <label className="space-y-1.5"><span className="block text-sm">أعلى سعر جملة (ج)</span><Input inputMode="numeric" className="h-10 w-36" value={s.max_cost ?? ""} onChange={e => set({ max_cost: number(e.target.value) })} /></label>
                    <label className="space-y-1.5"><span className="block text-sm">أقل تقييم يعرضه (من 100)</span><Input inputMode="numeric" className="h-10 w-36" value={s.min_rating ?? ""} onChange={e => set({ min_rating: number(e.target.value) })} /></label>
                </div>
                <div className="space-y-2.5">
                    <p className="text-sm">كلمات مايجيبش منتجاتها أبدًا</p>
                    {s.avoid.length > 0 && <ul className="flex flex-wrap gap-2">{s.avoid.map(w => <li key={w} className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-muted pe-1 ps-3 text-sm">{w}<button type="button" aria-label={`شيل «${w}»`} onClick={() => set({ avoid: s.avoid.filter(x => x !== w) })} className="flex h-7 w-7 items-center justify-center rounded-md outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"><X className="h-3.5 w-3.5" /></button></li>)}</ul>}
                    <Add label="كلمة" placeholder="مثلاً: ملابس" add={v => { if (!s.avoid.includes(v)) set({ avoid: [...s.avoid, v] }); return true; }} />
                </div>
            </Part>
            <Part title="إطلاق المنتجات" note="اللي بيبدأ بيه كل منتج جديد. بتغيّره في أي منتج لوحده.">
                <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
                    <label className="space-y-1.5"><span className="block text-sm">ميزانية الاختبار في اليوم (ج)</span><Input inputMode="numeric" className="h-10 w-36" value={s.launch.daily || ""} onChange={e => launch({ daily: number(e.target.value) || 0 })} /></label>
                    <div className="space-y-1.5"><span className="block text-sm">يبدأ</span><Choice label="يبدأ إمتى" value={s.launch.start} onChange={start => launch({ start })} options={[{ value: "morning", label: "6 الصبح" }, { value: "now", label: "أول ما أشغّله" }]} /></div>
                    <div className="space-y-1.5"><span className="block text-sm">بنكلّم مين</span><Choice label="بنكلّم مين" value={s.launch.voice} onChange={voice => launch({ voice })} options={[{ value: "she", label: "بنت أو ست" }, { value: "he", label: "الكل" }]} /></div>
                </div>
                <div className="space-y-2"><h3 className="text-sm">تصميم الصفحة</h3><Choice label="اختيار التصميم" value={s.launch.theme ? "own" : "auto"} onChange={v => launch({ theme: v === "auto" ? "" : "tiles" })} options={[{ value: "auto", label: "حسب المنتج" }, { value: "own", label: "تصميم ثابت" }]} />{s.launch.theme && <Sample look={s.launch.look} theme={s.launch.theme} set={theme => launch({ theme })} />}</div>
                <div className="space-y-2"><h3 className="text-sm">ألوان الصفحة</h3><Choice label="اختيار الألوان" value={s.launch.look ? "own" : "auto"} onChange={v => launch({ look: v === "auto" ? "" : "cream" })} options={[{ value: "auto", label: "حسب المنتج" }, { value: "own", label: "لون ثابت" }]} />{s.launch.look && <ColourPicker look={s.launch.look} set={look => launch({ look })} />}</div>
                <div className="space-y-2"><h3 className="text-sm">مين يشوف الإعلان</h3><AimPicker v={aimed} set={aim} ask={ask} /></div>
                <DoorPicker v={aimed} set={aim} ask={ask} />
                <label className="block space-y-1.5"><span className="block text-sm">أسلوب الكتابة في الصفحات والإعلانات</span><Textarea value={s.launch.tone} maxLength={1200} onChange={e => launch({ tone: e.target.value })} className="field-sizing-content min-h-20 leading-7" placeholder="مثلاً: جمل قصيرة، من غير إيموجي كتير، وابدأ دايمًا بموقف من البيت." /></label>
                <details className="group"><summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">أرقام ميتا والموقع<ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" /></summary>
                    <p className="pt-2 text-sm leading-6 text-muted-foreground">سيبها فاضية وهياخدها من إعلاناتك الشغالة.</p>
                    <div className="grid gap-4 pt-3 sm:grid-cols-2">{([["site", "عنوان الموقع", "https://www.example.com"], ["page", "رقم صفحة الفيسبوك", ""], ["instagram", "رقم حساب إنستجرام", ""], ["pixel", "رقم البيكسل", ""]] as const).map(([k, name, hint]) => <label key={k} className="space-y-1.5"><span className="block text-sm">{name}</span><Input dir="ltr" className="h-10" placeholder={hint} value={s.launch[k]} onChange={e => launch({ [k]: e.target.value })} /></label>)}</div>
                </details>
            </Part>
            <Part title="أسئلة جاهزة" note="بتظهر في أول محادثة جديدة.">
                {s.prompts.length > 0 && <ul className={LIST}>{s.prompts.map((p, k) => <li key={k} className="flex items-center gap-2 py-1.5 pe-2 ps-2"><Input aria-label={`سؤال ${k + 1}`} maxLength={200} value={p} onChange={e => set({ prompts: s.prompts.map((x, i) => i === k ? e.target.value : x) })} className="h-10 border-0 bg-transparent shadow-none" /><Off say="شيل السؤال" onClick={() => set({ prompts: s.prompts.filter((_, i) => i !== k) })} /></li>)}</ul>}
                {s.prompts.length < 8 && <Add label="سؤال جديد" placeholder="اكتب سؤال بتكرره كتير" add={v => { set({ prompts: [...s.prompts, v] }); return true; }} />}
            </Part>
            <Part title="الموديلات المجانية" note="دي اللي شغالة من غير أي فلوس. 1,000 طلب في اليوم بتتجدد لوحدها. الشركات اللي بتشغّلها ممكن تتدرّب على الكلام اللي بيتبعت، فماتكتبش بيانات عملاء.">
                <div className="w-fit rounded-xl border p-1"><ModelPick settings={s} save={async next => { set({ model: next.model, effort: next.effort }); return true; }} /></div>
            </Part>
            {a.claude && <Part title="كلود بمفتاحك" note="اختياري وبفلوس على حسابك إنت. بيرد الأول، ولو وقف المجاني بيكمّل.">
                <ClaudeBox claude={a.claude} change={a.setClaude} />
            </Part>}
            {changed && <div className="sticky bottom-4 z-10 mt-2 flex items-center justify-between gap-3 rounded-2xl border bg-card p-3 ps-5 shadow-lg dark:bg-muted"><p className="text-sm">فيه تعديلات لسه ماتحفظتش</p><span className="flex gap-2"><Button variant="ghost" onClick={() => a.settings && setS(a.settings)}>رجّعها</Button><Button onClick={() => void save()} disabled={saving}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}احفظ</Button></span></div>}
        </div>
    );
}
