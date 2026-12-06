"use client";

import { useEffect, useMemo, useState } from "react";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useBusiness } from "@/contexts/BusinessContext";

/**
 * «منتجات الموردين»: what the twice-a-day task picked from the suppliers'
 * Telegram channels (and the competitors' ads worth a look), with every
 * picture, the message in Zuha's format ready to copy, and why it was picked.
 * The owners get one WhatsApp message a run linking here, instead of a
 * picture and a message per product (each WhatsApp message is charged).
 * Owners and admins (the API checks).
 */

type Row = {
    id: string; key: string; vendor: string | null; source_url: string | null; verdict: "winner" | "maybe" | "addon"; score: number | null;
    name: string | null; sku: string | null; price: number | null; cost: number | null; status: string;
    photos: string[]; message: string | null; evaluation: string | null; created_at: string;
};

const VERDICT: Record<Row["verdict"], { label: string; cls: string }> = {
    winner: { label: "⭐ وينر محتمل", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
    maybe: { label: "🟡 محتاج تفكير", cls: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
    addon: { label: "🧩 إضافة أو باندل", cls: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
};
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Cairo" });

export default function SupplierProductsPage() {
    const { activeBusiness } = useBusiness();
    const businessId = activeBusiness?.id;
    const [rows, setRows] = useState<Row[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<"picked" | "all">("picked");

    useEffect(() => {
        if (!businessId) return;
        let gone = false;
        (async () => {
            const res = await fetch(`/api/whatsapp/supplier-feed?business_id=${businessId}&limit=200&full=1`).catch(() => null);
            const j = await res?.json().catch(() => ({}));
            if (gone) return;
            if (!res?.ok) { setError(j?.error || "ماقدرناش نجيب المنتجات."); setRows([]); return; }
            setRows(Array.isArray(j.rows) ? j.rows : []);
        })();
        return () => { gone = true; };
    }, [businessId]);

    // Picked: the ones sent to the owners (or about to be); all: every product with a message.
    const shown = useMemo(() => (rows || []).filter(r => filter === "all" || ["ready", "sending", "sent"].includes(r.status)), [rows, filter]);
    const days = useMemo(() => {
        const out = new Map<string, Row[]>();
        for (const r of shown) { const d = dayOf(r.created_at); out.set(d, [...(out.get(d) || []), r]); }
        return [...out.entries()];
    }, [shown]);

    return (
        <div dir="rtl" className="mx-auto max-w-5xl space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold">منتجات الموردين</h1>
                    <p className="text-sm text-muted-foreground">اللي اختارها التشغيل من قنوات الموردين، بالصور والرسالة الجاهزة للنسخ وليه اتختار.</p>
                </div>
                <div className="grid grid-cols-2 rounded-lg bg-muted p-0.5 text-sm">
                    {([["picked", "اللي اتختار"], ["all", "الكل"]] as const).map(([k, label]) => (
                        <button key={k} type="button" onClick={() => setFilter(k)}
                            className={cn("rounded-md px-3 py-1.5", filter === k ? "bg-background font-semibold shadow-sm" : "text-muted-foreground")}>{label}</button>
                    ))}
                </div>
            </div>

            {!rows ? <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                : error ? <p className="rounded-lg border p-4 text-sm">{error}</p>
                : !shown.length ? <p className="rounded-lg border p-4 text-sm text-muted-foreground">مفيش منتجات لسه.</p>
                : days.map(([day, list]) => (
                    <section key={day} className="space-y-3">
                        <h2 className="text-sm font-semibold text-muted-foreground">{day} · {list.length}</h2>
                        <div className="grid gap-3 md:grid-cols-2">
                            {list.map(r => <Card key={r.id} row={r} />)}
                        </div>
                    </section>
                ))}
        </div>
    );
}

function Card({ row: r }: { row: Row }) {
    const [more, setMore] = useState(false);
    const copy = async (text: string) => {
        try { await navigator.clipboard.writeText(text); toast.success("اتنسخت"); } catch { toast.error("ماتنسختش، انسخها بإيدك."); }
    };
    const v = VERDICT[r.verdict];
    return (
        <article className="space-y-2 rounded-xl border p-3">
            {r.photos.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto">
                    {r.photos.slice(0, 4).map(p => (
                        <a key={p} href={p} target="_blank" rel="noreferrer" className="shrink-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p} alt="" loading="lazy" className="h-32 w-32 rounded-lg border object-cover" />
                        </a>
                    ))}
                </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{r.name || (r.key.startsWith("ads/") ? `إعلان ${r.vendor || "منافس"}` : "منتج")}</span>
                {r.sku && <span className="font-mono text-xs text-muted-foreground" dir="ltr">{r.sku}</span>}
                {v && <span className={cn("rounded px-1.5 py-0.5 text-xs", v.cls)}>{v.label}{r.score != null ? ` · ${r.score}` : ""}</span>}
            </div>
            <div className="text-xs text-muted-foreground">
                {r.vendor && <span>{r.vendor}</span>}
                {r.price != null && <span> · بيع {Math.round(r.price)} ج</span>}
                {r.cost != null && <span> · تكلفة {Math.round(r.cost)} ج</span>}
            </div>
            {r.message && <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-2 font-sans text-sm">{r.message}</pre>}
            {r.evaluation && more && <pre className="whitespace-pre-wrap rounded-lg bg-muted/30 p-2 font-sans text-xs">{r.evaluation}</pre>}
            <div className="flex flex-wrap gap-2">
                {r.message && <Button size="sm" onClick={() => copy(r.message!)}><Copy className="me-1 h-3.5 w-3.5" />انسخ الرسالة</Button>}
                {r.evaluation && <Button size="sm" variant="outline" onClick={() => setMore(m => !m)}>{more ? "اخفي التقييم" : "ليه اتختار"}</Button>}
                {r.source_url && <Button size="sm" variant="ghost" asChild><a href={r.source_url} target="_blank" rel="noreferrer"><ExternalLink className="me-1 h-3.5 w-3.5" />البوست</a></Button>}
            </div>
        </article>
    );
}
