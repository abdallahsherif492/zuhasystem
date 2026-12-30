"use client";

import { useState } from "react";
import { Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { backToWaiting, whyNotBack, type Backable } from "@/lib/orders/back-to-waiting";

const WHYS = ["المنتج خلصان", "العميل عايز يستنى", "محتاج يتأكد تاني"];
const say = (n: number) => n === 1 ? "أوردر واحد" : n === 2 ? "أوردرين" : n <= 10 ? `${n} أوردرات` : `${n} أوردر`;

/** «رجّعهم ويتينج»: how many go back and which stay, and why they go, which whoever calls the customer reads on the confirmations page. Null `orders`: closed. */
export function BackToWaiting({ businessId, by, orders, onClose, onDone }: { businessId: string; by: string | null; orders: Backable[] | null; onClose: () => void; onDone: (moved: string[]) => void }) {
    const [note, setNote] = useState(""), [busy, setBusy] = useState(false);
    const list = orders || [], can = list.filter(o => !whyNotBack(o)), stay = new Map<string, number>();
    for (const o of list) { const why = whyNotBack(o); if (why) stay.set(why, (stay.get(why) || 0) + 1); }
    const go = async () => {
        setBusy(true);
        try {
            const moved = await backToWaiting(businessId, can.map(o => o.id), note.trim(), by), left = can.length - moved.length;
            if (moved.length) { toast.success(`${say(moved.length)} في Waiting دلوقتي${left ? `. ${say(left)} حالتهم اتغيرت قبلها فماتلمسوش` : ""}`); setNote(""); }
            else toast.info("مفيش حاجة رجعت: حالتهم اتغيرت قبلها. حدّث الصفحة.");
            onDone(moved); onClose();
        } catch (e) { console.error("back to waiting", e); toast.error("مارجعوش. جرّب تاني."); }
        setBusy(false);
    };
    return (
        <Dialog open={!!orders} onOpenChange={o => { if (!o && !busy) onClose(); }}>
            <DialogContent dir="rtl" className="max-w-md [&>button]:left-4 [&>button]:right-auto">
                <DialogHeader className="text-start">
                    <DialogTitle>{can.length ? `ترجّع ${say(can.length)} ويتينج؟` : "مفيش حاجة ترجع"}</DialogTitle>
                    <DialogDescription>{can.length ? "هيظهروا في صفحة التأكيدات عشان يتأكدوا تاني، ومفيش رسالة هتتبعت للعميل." : "الأوردرات دي مابترجعش ويتينج من هنا."}</DialogDescription>
                </DialogHeader>
                {stay.size > 0 && <ul className="space-y-1 rounded-lg bg-muted/60 px-3 py-2 text-sm">{[...stay].map(([why, n]) => <li key={why}>{say(n)} هيفضلوا مكانهم: {why}</li>)}</ul>}
                {can.length > 0 && <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">{WHYS.map(w => <button key={w} type="button" onClick={() => setNote(n => n === w ? "" : w)} className={cn("rounded-full border px-3 py-1.5 text-sm transition-colors", note === w ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>{w}</button>)}</div>
                    <Input value={note} onChange={e => setNote(e.target.value)} maxLength={200} placeholder="السبب، بيبان للي هيكلم العميل (اختياري)" />
                </div>}
                <div className="flex gap-2">
                    {can.length > 0 && <Button onClick={() => void go()} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Undo2 />}رجّعهم ويتينج</Button>}
                    <Button variant="outline" onClick={onClose} disabled={busy}>{can.length ? "لأ" : "تمام"}</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
