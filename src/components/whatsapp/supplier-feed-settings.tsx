"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Store, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { WhatsAppSettings } from "@/lib/whatsapp/settings";

/**
 * Settings → WhatsApp → «الموردين» (lib/whatsapp/supplier-feed.ts): who gets
 * the new products from the suppliers' Telegram channels that pass Zuha's
 * rules, and every product the task judged, with why.
 */

type Feed = WhatsAppSettings["supplier_feed"];
type Row = {
    id: string; key: string; vendor: string | null; source_url: string | null; verdict: "winner" | "maybe" | "addon" | "reject"; score: number | null;
    name: string | null; sku: string | null; price: number | null; cost: number | null; status: string; sent_to: Record<string, string>;
    decision: { reasons?: string[] } | null; photo: string | null; created_at: string;
};

const VERDICT: Record<Row["verdict"], { label: string; cls: string }> = {
    winner: { label: "وينر محتمل", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
    maybe: { label: "محتاج تفكير", cls: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
    addon: { label: "إضافة أو باندل", cls: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
    reject: { label: "مش مناسب", cls: "bg-muted text-muted-foreground" },
};
const STATUS: Record<string, string> = { ready: "مستني يتبعت", sending: "بيتبعت", sent: "اتبعت", skipped: "مااتبعتش", failed: "فشل" };

export function SupplierFeedSettings({ businessId, value, onChange, onSave, saving, manager }: {
    businessId: string; value: Feed; onChange: (v: Feed) => void; onSave: () => void; saving: boolean; manager: boolean;
}) {
    const [rows, setRows] = useState<Row[] | null>(null);
    const [missing, setMissing] = useState(false);
    const [filter, setFilter] = useState<"sent" | "all">("sent");
    useEffect(() => {
        let gone = false;
        fetch(`/api/whatsapp/supplier-feed?business_id=${businessId}&limit=120`).then(r => r.json())
            .then(b => { if (!gone) { setRows(b.rows || []); setMissing(!!b.missing); } }).catch(() => { if (!gone) setRows([]); });
        return () => { gone = true; };
    }, [businessId]);

    const setMember = (i: number, patch: Partial<Feed["members"][number]>) => onChange({ ...value, members: value.members.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
    const shown = (rows || []).filter(r => filter === "all" || r.verdict === "winner" || r.verdict === "maybe");
    const counts = (rows || []).reduce((a, r) => ({ ...a, [r.verdict]: (a[r.verdict] || 0) + 1 }), {} as Record<string, number>);

    return (
        <section className="space-y-5 rounded-2xl border bg-card p-5">
            <label className="flex items-start justify-between gap-4">
                <span>
                    <span className="flex items-center gap-2 text-lg font-bold"><Store className="h-5 w-5 text-[#25d366]" />منتجات الموردين</span>
                    <span className="mt-1 block text-sm text-muted-foreground">
                        مرتين في اليوم، تشغيل على جهاز الأونر بيقرا قنوات الموردين على تيليجرام، ويحكم على كل منتج جديد بقواعد زُهى: مش بيتكسر، حجمه ينفع يتشحن، بيحل مشكلة، مكسب القطعة يغطي الإعلان، وسعره مش محروق على أمازون ونون.
                        اللي بيعدّي بيوصل للأرقام دي: الصور الأول، بعدها رسالة المنتج بفورمات زُهى، وبعدها ليه اتختار.
                    </span>
                </span>
                <Switch checked={value.enabled} onCheckedChange={v => onChange({ ...value, enabled: v })} disabled={!manager} />
            </label>

            <div className="space-y-2">
                <p className="text-sm font-semibold">مين يستلم؟</p>
                <div className="divide-y rounded-xl border">
                    {value.members.map((m, i) => (
                        <div key={i} className="flex flex-wrap items-center gap-2 p-3">
                            <Input className="h-10 w-36" placeholder="الاسم" value={m.name} disabled={!manager} onChange={e => setMember(i, { name: e.target.value })} />
                            <Input dir="ltr" inputMode="tel" className="h-10 w-44" placeholder="01xxxxxxxxx" value={m.phone} disabled={!manager} onChange={e => setMember(i, { phone: e.target.value.trim() })} />
                            {manager && <Button variant="ghost" size="icon" aria-label="شيل الرقم" onClick={() => onChange({ ...value, members: value.members.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>}
                        </div>
                    ))}
                    {!value.members.length && <p className="p-3 text-sm text-muted-foreground">مفيش أرقام لسه.</p>}
                </div>
                {manager && <Button variant="outline" size="sm" onClick={() => onChange({ ...value, members: [...value.members, { name: "", phone: "" }] })}><Plus className="me-1 h-4 w-4" />ضيف رقم</Button>}
                <p className="text-xs text-muted-foreground">
                    الصور والرسايل بتتبعت بسعر الرسالة العادية لو صاحب الرقم كتب لرقم الشركة في آخر 24 ساعة. غير كده بتوصله رسالة واحدة فيها زرار «ابعتهم» (قالب «supplier_feed_ready»، حوالي 0.2 جنيه، لازم يتقدّم من «القوالب»)، ولما يدوس عليه المنتجات بتوصل.
                </p>
            </div>

            <div className="flex justify-end">
                <Button onClick={onSave} disabled={!manager || saving}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}احفظ</Button>
            </div>

            <div className="space-y-3 border-t pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">
                        آخر المنتجات اللي اتحكم عليها
                        {rows && rows.length > 0 && <span className="font-normal text-muted-foreground"> · {counts.winner || 0} وينر · {counts.maybe || 0} محتاج تفكير · {counts.addon || 0} إضافة · {counts.reject || 0} مش مناسب</span>}
                    </p>
                    <div className="flex gap-1 rounded-lg border p-0.5 text-sm">
                        {(["sent", "all"] as const).map(f => (
                            <button key={f} type="button" onClick={() => setFilter(f)} className={cn("rounded-md px-3 py-1", filter === f ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                                {f === "sent" ? "اللي اتبعت" : "الكل وليه"}
                            </button>
                        ))}
                    </div>
                </div>
                {!rows ? <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
                    : missing ? <p className="text-sm text-muted-foreground">الجدول لسه مش متعمل في الداتابيز (migration 20261207).</p>
                    : !shown.length ? <p className="text-sm text-muted-foreground">لسه مفيش منتجات.</p>
                    : (
                        <ul className="divide-y rounded-xl border">
                            {shown.map(r => (
                                <li key={r.id} className="flex gap-3 p-3">
                                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border bg-muted/40">
                                        {r.photo && <img src={r.photo} alt="" loading="lazy" className="h-full w-full object-cover" />}
                                    </div>
                                    <div className="min-w-0 flex-1 space-y-1 text-sm">
                                        <p className="flex flex-wrap items-center gap-2">
                                            <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", VERDICT[r.verdict].cls)}>{VERDICT[r.verdict].label}{r.score != null ? ` ${r.score}` : ""}</span>
                                            <b className="truncate" dir="auto">{r.name ? `${r.name} ${r.sku || ""}` : r.key}</b>
                                        </p>
                                        <p className="text-xs text-muted-foreground">
                                            {r.vendor}{r.cost != null ? ` · تكلفة ${r.cost}` : ""}{r.price != null ? ` · سعر ${r.price}` : ""} · {STATUS[r.status] || r.status}
                                            {r.source_url && <> · <a href={r.source_url} target="_blank" rel="noreferrer" className="underline">البوست</a></>}
                                        </p>
                                        {(r.verdict === "reject" || r.verdict === "addon") && r.decision?.reasons?.length ? <p className="text-xs text-muted-foreground">{r.decision.reasons.join(" · ")}</p> : null}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
            </div>
        </section>
    );
}
