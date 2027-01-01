"use client";

import { useState } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { ClaudeChange, ClaudeState } from "@/lib/ai/claude";
import { CLAUDE_MODELS, claudeCost, claudeModel } from "@/lib/ai/models";
import { cn } from "@/lib/utils";

const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n < 10 ? n.toFixed(2) : Math.round(n)}`;
/** Claude on the owner's own key: the key, which model, where it works and the most it may spend. Everything here is saved as it is pressed. */
export function ClaudeBox({ claude: c, change }: { claude: ClaudeState; change: (x: ClaudeChange) => Promise<ClaudeState | null> }) {
    const [key, setKey] = useState(""), [cap, setCap] = useState(String(c.cap)), [busy, setBusy] = useState<string | null>(null), [swap, setSwap] = useState(false);
    const put = async (what: string, x: ClaudeChange) => { setBusy(what); const r = await change(x); setBusy(null); return r; };
    const start = async () => {
        const r = await put("key", { key, on: true });
        if (!r) return;
        setKey(""); setSwap(false);
        if (r.on) toast.success(`اشتغل. من دلوقتي ${claudeModel(r.model)?.label} هو اللي بيرد الأول.`); else if (r.problem) toast.error(`المفتاح اتحفظ، بس ${r.problem}`);
    };
    const wait = <Loader2 className="h-4 w-4 animate-spin" />, row = "flex min-h-14 items-center gap-3 px-4 py-2.5";
    return (
        <div className="space-y-4">
            {c.key && !swap ? (
                <div className="divide-y rounded-xl border">
                    <div className={row}>
                        <label htmlFor="claude-on" className="min-w-0 flex-1 cursor-pointer"><span className="block font-medium">{c.on ? "كلود شغال" : "كلود مقفول"}</span><span className="block text-sm leading-6 text-muted-foreground">المفتاح المحفوظ بينتهي بـ <bdi dir="ltr">{c.key}</bdi></span></label>
                        {busy === "on" && wait}<Switch id="claude-on" checked={c.on} disabled={!!busy} onCheckedChange={on => void put("on", { on })} />
                    </div>
                    {([["chat", "مساعد البحث وإطلاق المنتجات"], ["finder", "«منتجات جديدة»، مرتين في اليوم"]] as const).map(([k, name]) => <div key={k} className={cn(row, !c.on && "opacity-60")}><label htmlFor={`claude-${k}`} className="min-w-0 flex-1 cursor-pointer">{name}</label>{busy === k && wait}<Switch id={`claude-${k}`} checked={c[k]} disabled={!!busy || !c.on} onCheckedChange={v => void put(k, { [k]: v })} /></div>)}
                </div>
            ) : (
                <form className="space-y-2" onSubmit={e => { e.preventDefault(); if (key.trim()) void start(); }}>
                    <label htmlFor="claude-key" className="block text-sm">مفتاح الـ API بتاع كلود</label>
                    <div className="flex flex-wrap gap-2">
                        <Input id="claude-key" type="password" dir="ltr" autoComplete="off" spellCheck={false} placeholder="sk-ant-..." value={key} onChange={e => setKey(e.target.value)} className="h-10 min-w-56 flex-1" />
                        <Button type="submit" className="h-10" disabled={!key.trim() || !!busy}>{busy === "key" && wait}احفظ وشغّل</Button>
                        {swap && <Button type="button" variant="ghost" className="h-10" onClick={() => { setSwap(false); setKey(""); }}>إلغاء</Button>}
                    </div>
                    <p className="text-sm leading-6 text-muted-foreground">بتعمله من <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer" className="underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">حسابك على كلود</a>. بيتحفظ متشفّر ومابيظهرش تاني. لحد ما تحطه مفيش حاجة بتتبعت لكلود ولا بتتحسب عليك.</p>
                </form>
            )}
            {c.problem && <p role="status" className="flex items-start gap-2 text-sm leading-6 text-red-700 dark:text-red-400"><TriangleAlert className="mt-1 h-4 w-4 shrink-0" />{c.problem} الموديلات المجانية بترد مكانه.</p>}
            {c.key && c.on && c.spent >= c.cap && <p role="status" className="text-sm leading-6 text-amber-700 dark:text-amber-400">وصل للحد الشهري، والموديلات المجانية بترد مكانه. زوّد الحد تحت لو عايزه يكمّل.</p>}
            <div role="radiogroup" aria-label="موديل كلود" className="divide-y overflow-hidden rounded-xl border">
                {CLAUDE_MODELS.map(m => { const mine = m.id === c.model; return (
                    <button key={m.id} type="button" role="radio" aria-checked={mine} disabled={!!busy} onClick={() => { if (!mine) void put(m.id, { model: m.id }); }} className={cn("flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-start outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", mine && "bg-muted/60")}>
                        <span aria-hidden className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", mine && "border-primary")}>{mine && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
                        <span className="min-w-0 flex-1"><bdi className="font-medium">{m.label}</bdi><span className="text-sm text-muted-foreground"> {m.note}</span><span className="block text-sm leading-6 text-muted-foreground">حوالي <bdi dir="ltr">{usd(claudeCost(m).question)}</bdi> للسؤال، و<bdi dir="ltr">{usd(claudeCost(m).month)}</bdi> في الشهر لـ«منتجات جديدة»</span></span>{busy === m.id && wait}
                    </button>); })}
            </div>
            <form className="flex flex-wrap items-end gap-x-4 gap-y-2" onSubmit={e => { e.preventDefault(); void put("cap", { cap: Number(cap) }); }}>
                <label className="space-y-1.5"><span className="block text-sm">أقصى صرف في الشهر (دولار)</span><Input inputMode="numeric" className="h-10 w-28" value={cap} onChange={e => setCap(e.target.value)} /></label>
                {Number(cap) !== c.cap && <Button type="submit" variant="outline" className="h-10" disabled={!!busy}>{busy === "cap" && wait}احفظ الحد</Button>}
                {c.key && <p className="pb-2 text-sm text-muted-foreground">اتصرف الشهر ده <bdi dir="ltr" className="font-medium text-foreground">${c.spent.toFixed(2)}</bdi></p>}
            </form>
            <p className="text-sm leading-6 text-muted-foreground">لما يوصل للحد أو الرصيد يخلص، الموديلات المجانية بتكمّل لوحدها ومفيش حاجة بتقف.</p>
            {c.key && !swap && <div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={() => setSwap(true)}>غيّر المفتاح</Button><Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => { if (window.confirm("تمسح مفتاح كلود من السيستم؟ الموديلات المجانية هترجع ترد لوحدها.")) void put("forget", { forget: true }); }}>امسح المفتاح</Button></div>}
        </div>
    );
}
