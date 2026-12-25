"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CloudDownload, Link2, Loader2, Plug, Unplug, Waypoints } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface MetaStatus {
    connected: boolean; missing?: boolean; manager?: boolean;
    ad_account_id?: string; account_name?: string | null; currency?: string | null; connected_at?: string; last_synced_at?: string | null;
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const when = (v: string | null | undefined) => (v ? new Date(v).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" }) : "لسه");

/**
 * The Meta ad account, on the Ads page and its tools: connect it (owners and admins; the
 * token stays on the server), pull its numbers for the chosen period, and
 * fetch where older store orders came from (their utm tags) from EasyOrders.
 * Everything runs only when pressed.
 */
export function MetaConnection({ businessId, from, to, onSynced, onStatus }: { businessId: string; from: string; to: string; onSynced: () => void; onStatus?: (s: MetaStatus) => void }) {
    const [status, setStatus] = useState<MetaStatus | null>(null);
    const [form, setForm] = useState({ id: "", token: "" });
    const [busy, setBusy] = useState<null | "connect" | "sync" | "backfill" | "disconnect">(null);
    const [progress, setProgress] = useState("");

    const load = useCallback(async () => {
        const r = await fetch(`/api/meta-ads?business_id=${businessId}`).then(x => x.json()).catch(() => null);
        setStatus(r || { connected: false });
        onStatus?.(r || { connected: false });
    }, [businessId, onStatus]);
    useEffect(() => { load(); }, [load]);

    const connect = async () => {
        setBusy("connect");
        const r = await fetch("/api/meta-ads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, ad_account_id: form.id, token: form.token }) })
            .then(x => x.json()).catch(() => ({ error: "النت فصل، جرّب تاني." }));
        setBusy(null);
        if (r.error) { toast.error(r.error); return; }
        toast.success(`اتربط: ${r.account_name || form.id}`);
        setForm({ id: "", token: "" });
        load();
    };

    const disconnect = async () => {
        if (!confirm("تفصل الحساب الإعلاني؟ الأرقام اللي اتسحبت هتفضل.")) return;
        setBusy("disconnect");
        await fetch(`/api/meta-ads?business_id=${businessId}`, { method: "DELETE" }).catch(() => null);
        setBusy(null);
        load();
    };

    // Meta's numbers for the period, a month per call (each call has a minute).
    const sync = async () => {
        setBusy("sync");
        let rows = 0;
        try {
            for (let start = Date.parse(`${from}T12:00:00Z`); start <= Date.parse(`${to}T12:00:00Z`); start += 30 * 86_400_000) {
                const until = iso(Math.min(start + 29 * 86_400_000, Date.parse(`${to}T12:00:00Z`)));
                setProgress(`بسحب ${iso(start)} → ${until}`);
                const r = await fetch("/api/meta-ads/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, since: iso(start), until }) })
                    .then(x => x.json()).catch(() => ({ error: "الطلب وقف (ممكن الفترة كبيرة): جرّب فترة أصغر." }));
                if (r.error) { toast.error(r.error); return; }
                rows += r.rows || 0;
            }
            toast.success(`اتسحب ${rows.toLocaleString("en")} صف من ميتا`);
            load();
            onSynced();
        } finally { setBusy(null); setProgress(""); }
    };

    // Older orders' utm tags from EasyOrders, in batches until none are left.
    const backfill = async () => {
        setBusy("backfill");
        let total = 0;
        try {
            for (let i = 0; i < 200; i++) {
                const r = await fetch("/api/meta-ads/attribution", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, since: from }) })
                    .then(x => x.json()).catch(() => ({ error: "النت فصل، اضغط تاني يكمّل من مكانه." }));
                if (r.error) { toast.error(r.error); return; }
                total += r.done || 0;
                setProgress(`اتجاب ${total} أوردر، فاضل ${r.left}`);
                if (!r.left || !r.done) break;
            }
            toast.success(`اتجاب مصدر ${total} أوردر`);
        } finally { setBusy(null); setProgress(""); }
    };

    if (!status) return <div className="h-16 rounded-lg border bg-muted/30 animate-pulse" />;

    if (status.missing) return (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            شغّل <code className="font-mono" dir="ltr">supabase/migrations/20261204_meta_ads_engine.sql</code> على Supabase الأول، بعدها تقدر تربط الحساب الإعلاني.
        </div>
    );

    if (!status.connected) return (
        <div className="rounded-lg border p-4 space-y-3">
            <div className="flex items-start gap-3">
                <Plug className="h-5 w-5 mt-0.5 text-muted-foreground shrink-0" />
                <div className="text-sm">
                    <p className="font-medium">اربط الحساب الإعلاني عشان الأرقام تتسحب لوحدها</p>
                    <p className="text-muted-foreground">تقرير الإعلانات والتعديلات بيتعملوا من أرقام ميتا نفسها، فمش هيشتغلوا من غير ربط.</p>
                </div>
            </div>
            {status.manager ? (
                <div className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
                    <div className="space-y-1.5">
                        <Label htmlFor="act">رقم الحساب الإعلاني</Label>
                        <Input id="act" dir="ltr" placeholder="act_1234567890" value={form.id} onChange={e => setForm(f => ({ ...f, id: e.target.value }))} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="tok">توكن System User (ads_read، وكمان ads_management عشان يقدر يعدّل)</Label>
                        <Input id="tok" dir="ltr" type="password" autoComplete="off" value={form.token} onChange={e => setForm(f => ({ ...f, token: e.target.value }))} />
                    </div>
                    <Button onClick={connect} disabled={busy !== null || !form.id || form.token.length < 20}>
                        {busy === "connect" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} اربط
                    </Button>
                </div>
            ) : <p className="text-sm text-muted-foreground">الأونر أو الأدمن بس يقدر يربط الحساب.</p>}
        </div>
    );

    return (
        <div className="rounded-lg border p-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2 min-w-0">
                <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                <span className="font-medium truncate">{status.account_name || `act_${status.ad_account_id}`}</span>
                <span className="text-xs text-muted-foreground">آخر سحب: {when(status.last_synced_at)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 ms-auto">
                {progress && <span className="text-xs text-muted-foreground">{progress}</span>}
                <Button size="sm" onClick={sync} disabled={busy !== null}>
                    {busy === "sync" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />} اسحب من ميتا
                </Button>
                {status.manager && (
                    <Button size="sm" variant="outline" onClick={backfill} disabled={busy !== null} title="بيجيب من ايزي اوردرز الإعلان اللي جاب كل أوردر قديم">
                        {busy === "backfill" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Waypoints className="h-4 w-4" />} هات مصدر الأوردرات القديمة
                    </Button>
                )}
                {status.manager && (
                    <Button size="sm" variant="ghost" onClick={disconnect} disabled={busy !== null} title="افصل الحساب">
                        <Unplug className="h-4 w-4" />
                    </Button>
                )}
            </div>
        </div>
    );
}
