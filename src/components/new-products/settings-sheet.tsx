"use client";

import { useState, type ReactNode } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Num } from "@/components/ads/ads-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import type { Board } from "@/lib/finder/board";
import type { FinderSettings } from "@/lib/finder/settings";
import type { BoardActs } from "./use-board";

/** When it searches, who is told, and where it looks. */
export function SettingsSheet({ board, acts, open, setOpen }: { board: Board; acts: BoardActs; open: boolean; setOpen: (o: boolean) => void }) {
    return (
        <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent side="left" dir="rtl" className="w-full gap-0 overflow-y-auto sm:max-w-lg [&>button]:left-4 [&>button]:right-auto">
                <SheetHeader className="px-6 pt-6"><SheetTitle className="text-xl">إعدادات البحث</SheetTitle><SheetDescription>إمتى بيدوّر، ومين بيعرف، وبيدوّر فين.</SheetDescription></SheetHeader>
                {open && <><General value={board.settings} acts={acts} /><Channels board={board} acts={acts} /></>}
            </SheetContent>
        </Sheet>
    );
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="border-t px-6 py-6"><h3 className="mb-4 font-semibold">{title}</h3>{children}</section>;
const Row = ({ name, note, children }: { name: string; note?: ReactNode; children: ReactNode }) => <label className="flex items-start justify-between gap-6"><span><span className="block font-medium">{name}</span>{note && <span className="mt-0.5 block text-sm leading-6 text-muted-foreground">{note}</span>}</span><span className="shrink-0">{children}</span></label>;

function General({ value, acts }: { value: FinderSettings; acts: BoardActs }) {
    const [v, setV] = useState(value), [saving, setSaving] = useState(false), changed = JSON.stringify(v) !== JSON.stringify(value);
    const member = (i: number, patch: Partial<FinderSettings["members"][number]>) => setV(s => ({ ...s, members: s.members.map((m, j) => j === i ? { ...m, ...patch } : m) }));
    const save = async () => { setSaving(true); await acts.save({ ...v, members: v.members.filter(m => m.phone.trim()) }); setSaving(false); };
    return (
        <>
            <Part title="البحث">
                <div className="space-y-6">
                    <Row name="ابحث لوحدك مرتين في اليوم" note="الساعة 10 الصبح و6 بالليل. كل مرة بتاخد دقيقة أو اتنين."><Switch checked={v.enabled} onCheckedChange={enabled => setV(s => ({ ...s, enabled }))} /></Row>
                    <Row name="أقصى صرف في اليوم على الذكاء الاصطناعي" note="من رصيد OpenRouter. المرة الواحدة حوالي 4 سنت، ولو وصل للحد البحث بيقف باللي عنده.">
                        <span className="flex items-center gap-1.5" dir="ltr"><span className="text-muted-foreground">$</span><Input type="number" inputMode="decimal" min={0.02} max={1} step={0.05} value={v.daily_cap} onChange={e => setV(s => ({ ...s, daily_cap: Number(e.target.value) }))} className="h-10 w-20" /></span>
                    </Row>
                </div>
            </Part>
            <Part title="رسالة الواتساب">
                <div className="space-y-6">
                    <Row name="ابعت لما تلاقي حاجة تستاهل" note="رسالة واحدة فيها أحسن 3، ومفيش رسالة لو مفيش حاجة تستاهل."><Switch checked={v.tell} onCheckedChange={tell => setV(s => ({ ...s, tell }))} /></Row>
                    <Row name="أقل تقييم يستاهل رسالة"><Input type="number" inputMode="numeric" min={40} max={95} value={v.tell_from} disabled={!v.tell} onChange={e => setV(s => ({ ...s, tell_from: Number(e.target.value) }))} className="h-10 w-20" /></Row>
                    <div>
                        <p className="font-medium">بتوصل لمين</p>
                        <p className="mt-0.5 text-sm leading-6 text-muted-foreground">دي أرقام الأونرز، ونفسها اللي بتوصلها تنبيهات الشحن.</p>
                        <ul className="mt-2 space-y-2">
                            {v.members.map((m, i) => (
                                <li key={i} className="flex items-center gap-2">
                                    <Input aria-label="الاسم" placeholder="الاسم" value={m.name} onChange={e => member(i, { name: e.target.value })} className="h-10 min-w-0 flex-1" />
                                    <Input aria-label="رقم الواتساب" dir="ltr" inputMode="tel" placeholder="01xxxxxxxxx" value={m.phone} onChange={e => member(i, { phone: e.target.value })} className="h-10 w-36" />
                                    <Button variant="ghost" size="icon" aria-label={`شيل ${m.name || "الرقم"}`} onClick={() => setV(s => ({ ...s, members: s.members.filter((_, j) => j !== i) }))}><Trash2 className="h-4 w-4" /></Button>
                                </li>
                            ))}
                        </ul>
                        {v.members.length < 10 && <Button variant="outline" size="sm" className="mt-2" onClick={() => setV(s => ({ ...s, members: [...s.members, { name: "", phone: "" }] }))}><Plus className="h-4 w-4" />ضيف رقم</Button>}
                    </div>
                </div>
                {changed && <div className="mt-6 flex items-center gap-2"><Button onClick={() => void save()} disabled={saving}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}احفظ</Button><Button variant="ghost" onClick={() => setV(value)}>سيبها زي ما كانت</Button></div>}
            </Part>
        </>
    );
}

function Channels({ board, acts }: { board: Board; acts: BoardActs }) {
    const [name, setName] = useState(""), [link, setLink] = useState(""), [busy, setBusy] = useState(false);
    const add = async () => { setBusy(true); if (await acts.channel({ username: link, vendor: name || link })) { setName(""); setLink(""); } setBusy(false); };
    return (
        <Part title="قنوات الموردين على تيليجرام">
            <p className="-mt-2 mb-3 text-sm leading-6 text-muted-foreground">الأرقام عن آخر 3 أسابيع: نزّل كام بوست، وكام منتج منهم عدّى.</p>
            <ul className="divide-y">
                {board.channels.map(c => (
                    <li key={c.username} className="flex items-center gap-3 py-3">
                        <span className="min-w-0 flex-1">
                            <a href={`https://t.me/${c.username}`} target="_blank" rel="noreferrer" className="font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{c.vendor}</a>
                            <span className="block text-sm text-muted-foreground">{c.posts ? <><Num v={c.posts} /> بوست، عدّى <Num v={c.kept} />{c.taken > 0 && <>، وجرّبت <Num v={c.taken} /></>}</> : "لسه ماتقراش"}</span>
                        </span>
                        <Switch checked={c.enabled} aria-label={`اقرا ${c.vendor}`} onCheckedChange={enabled => void acts.channel({ username: c.username, enabled })} />
                    </li>
                ))}
            </ul>
            <form className="mt-4 flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void add(); }}>
                <Input aria-label="لينك القناة" dir="ltr" placeholder="t.me/اسم_القناة" value={link} onChange={e => setLink(e.target.value)} className="h-10 min-w-40 flex-1" />
                <Input aria-label="اسم المورد" placeholder="اسم المورد" value={name} onChange={e => setName(e.target.value)} className="h-10 w-32" />
                <Button type="submit" variant="outline" className="h-10" disabled={busy || !link.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}ضيف</Button>
            </form>
        </Part>
    );
}
