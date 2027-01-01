"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { BoardProduct } from "@/lib/finder/board";
import { groupText, type GroupDraft } from "@/lib/finder/group";
import { cn } from "@/lib/utils";
import type { Ready } from "./use-board";

/** The product as it is sent to the team's group: the message, to change and copy, and the supplier's own pictures, to save. */

interface Shot { name: string; data: string }
const fileOf = (x: Shot) => new File([Uint8Array.from(atob(x.data), c => c.charCodeAt(0))], x.name, { type: "image/jpeg" });

export function GroupPost({ p, price, ready }: { p: BoardProduct; price: number | null; ready: Ready }) {
    const [at, setAt] = useState(0), [draft, setDraft] = useState<GroupDraft | null>(null), [shots, setShots] = useState<Shot[] | null>(null), [error, setError] = useState<string | null>(null), [blank, setBlank] = useState<string | null>(null);
    /** What the owner wrote over it; null while it is as it was made. */
    const [mine, setMine] = useState<string | null>(null), [done, setDone] = useState(false), [saving, setSaving] = useState(false), box = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
        let on = true;
        void ready.draft(p.id, at).then(r => { if (on) { if ("error" in r) setError(r.error); else setDraft(r); } });
        void ready.pictures(p.id, at).then(r => { if (on) { if ("error" in r) setBlank(r.error); else setShots(r.pictures); } });
        return () => { on = false; };
    }, [p.id, at, ready]);
    const pick = (i: number) => { setAt(i); setDraft(null); setShots(null); setError(null); setBlank(null); setMine(null); };
    const text = mine ?? (draft ? groupText(draft, price) : "");
    const copy = () => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }, () => { box.current?.select(); toast.error("المتصفح منع النسخ. الرسالة متحددة، انسخها بإيدك."); });
    const save = async () => {
        if (!shots) return;
        const files = shots.map(fileOf);
        // On a phone the system's own sheet puts them in the photos, or straight into a chat.
        if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files })) { try { await navigator.share({ files }); } catch (e) { if ((e as Error).name !== "AbortError") toast.error("الموبايل مافتحش قايمة الحفظ. دوس على الصورة واحفظها."); } return; }
        setSaving(true);
        for (const f of files) { const a = document.createElement("a"), url = URL.createObjectURL(f); a.href = url; a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 20_000); await new Promise(ok => setTimeout(ok, 350)); }
        setSaving(false);
    };
    if (error) return <p className="text-sm leading-6 text-muted-foreground">{error}</p>;
    return (
        <div className="space-y-4">
            {p.offers.length > 1 && (
                <div role="group" aria-label="من عند مين" className="flex flex-wrap gap-1">{p.offers.map((o, i) => <button key={o.url} type="button" aria-pressed={at === i} onClick={() => { if (at !== i) pick(i); }} className={cn("min-h-9 rounded-lg px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", at === i ? "bg-foreground font-semibold text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>{o.vendor}{o.cost ? <span className="tabular-nums opacity-70"> {o.cost}</span> : null}</button>)}</div>
            )}
            {draft ? <Textarea ref={box} value={text} onChange={e => setMine(e.target.value)} dir="auto" aria-label="رسالة الجروب" className="field-sizing-content max-h-[28rem] min-h-40 bg-muted/40 leading-7" />
                : <p role="status" className="flex min-h-40 items-center justify-center gap-2 rounded-xl border text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />بيفتح بوست المورد ويجهّز الرسالة</p>}
            {shots && (
                <ul className="flex flex-wrap gap-2">{shots.map((x, i) => (
                    <li key={x.name}><a href={`data:image/jpeg;base64,${x.data}`} download={x.name} title="احفظ الصورة دي لوحدها" className="block overflow-hidden rounded-lg border bg-white outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`data:image/jpeg;base64,${x.data}`} alt={`صورة ${i + 1}`} className="h-16 w-16 object-cover" />
                    </a></li>
                ))}</ul>
            )}
            {blank && <p className="text-sm leading-6 text-muted-foreground">{blank}</p>}
            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" disabled={!draft} onClick={copy}>{done ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{done ? "اتنسخت" : "انسخ الرسالة"}</Button>
                <Button type="button" variant="outline" disabled={!shots || saving} onClick={() => void save()}>{saving || (!shots && !blank) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{shots ? shots.length === 1 ? "حمّل الصورة" : shots.length === 2 ? "حمّل الصورتين" : `حمّل الـ ${shots.length} صور` : "حمّل الصور"}</Button>
                {mine !== null && <Button type="button" variant="ghost" onClick={() => setMine(null)}><RotateCcw className="h-4 w-4" />رجّعها زي ما كانت</Button>}
            </div>
            {draft && !draft.fresh && <p className="text-xs leading-5 text-muted-foreground">بوست المورد مش مفتوح دلوقتي، فالكلام والصور من اللي اتحفظ عندنا.</p>}
        </div>
    );
}
