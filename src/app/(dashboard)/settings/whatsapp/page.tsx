"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { useBusiness } from "@/contexts/BusinessContext";
import { Button } from "@/components/ui/button";
import { WHATSAPP_MIGRATION } from "@/lib/whatsapp/config";
import { WhatsAppTemplatesAndRules } from "@/components/whatsapp/whatsapp-settings";
import { isOwnerRole } from "@/lib/whatsapp/roles";

/**
 * Settings → WhatsApp: connect the business's WhatsApp number to the system.
 * The number is on the WhatsApp Cloud API (moved off the phone and added in
 * WhatsApp Manager on XZino_Store); the server finds it from the permanent
 * token in Netlify, subscribes to its messages and keeps it
 * (/api/whatsapp/connect). Keeping the number on the phone too (Embedded
 * Signup, coexistence) is only open to Meta's verified partners.
 */

interface Account {
    waba_id: string; phone_number_id: string; display_phone: string | null; verified_name: string | null;
    mode: string; token_expires_at: string | null; connected_by: string | null; connected_at: string;
}

export default function WhatsAppSettingsPage() {
    const { activeBusiness, userRole } = useBusiness();
    const businessId = activeBusiness?.id;
    const [accounts, setAccounts] = useState<Account[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [connecting, setConnecting] = useState(false);
    const [reload, setReload] = useState(0);
    const load = useCallback(() => setReload(n => n + 1), []);
    const manager = ["owner", "admin", "super admin", "super_admin"].includes(String(userRole || "").toLowerCase());

    useEffect(() => {
        if (!businessId) return;
        let gone = false;
        (async () => {
            const res = await fetch(`/api/whatsapp/connect?business_id=${businessId}`);
            const body = await res.json().catch(() => ({}));
            if (gone) return;
            if (!res.ok) { setProblem(body.error === "migration" ? `شغّل ملف ${WHATSAPP_MIGRATION} في Supabase الأول.` : body.error || "مش قادر أقرا حالة الواتساب."); setAccounts([]); return; }
            setProblem(!body.secretSet ? "WHATSAPP_APP_SECRET مش متحط في Netlify لسه." : !body.tokenSet ? "WHATSAPP_TOKEN مش متحط في Netlify لسه." : null);
            setAccounts(body.accounts);
        })();
        return () => { gone = true; };
    }, [businessId, reload]);

    const [choices, setChoices] = useState<{ waba_id: string; phone_number_id: string; display_phone: string; name: string }[] | null>(null);
    const connect = async (pick?: { waba_id: string; phone_number_id: string }) => {
        if (!businessId) return;
        setConnecting(true);
        const res = await fetch("/api/whatsapp/connect", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ business_id: businessId, mode: "token", ...(pick || {}) }),
        });
        const body = await res.json().catch(() => ({}));
        setConnecting(false);
        if (res.status === 409 && Array.isArray(body.choose)) { setChoices(body.choose); return; }
        if (!res.ok) { toast.error(body.error || "الربط ما كملش."); return; }
        setChoices(null);
        toast.success(`اتربط ${body.display_phone || "الرقم"} بالسيستم.`);
        load();
    };

    return (
        <div dir="rtl" className="mx-auto w-full min-w-0 max-w-6xl space-y-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <h1 className="flex items-center gap-2 text-2xl font-bold"><MessageCircle className="h-6 w-6 text-emerald-600" />واتساب السيستم</h1>
                    <p className="text-sm text-muted-foreground">رسايل التأكيد والشحن بتتبعت من رقم الشركة، والمودريتورز بيردوا على العملاء من صفحة المحادثات.</p>
                </div>
                {accounts && accounts.length > 0 && accounts.map(a => (
                    <span key={a.phone_number_id} className="inline-flex items-center gap-2 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                        <CheckCircle2 className="h-4 w-4" /><span dir="ltr">{a.display_phone || a.phone_number_id}</span> متربط{a.verified_name ? ` · ${a.verified_name}` : ""}
                    </span>
                ))}
            </div>

            {problem && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">{problem}</p>}

            {accounts === null ? (
                <div className="flex h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : accounts.length > 0 ? null : (
                <section className="space-y-4 rounded-2xl border bg-card p-5">
                    <h2 className="text-lg font-bold">قبل ما تربط</h2>
                    <ol className="list-decimal space-y-2 ps-5 text-[15px] leading-relaxed">
                        <li>الرقم يكون اتشال من تطبيق الواتساب على الموبايل، واتضاف في WhatsApp Manager على بيزنس XZino_Store (ولو رقم لبيزنس تاني زي ليلى: في حساب واتساب خاص بيه هناك، والـ System User واخد صلاحية عليه).</li>
                        <li>التوكن الدائم متحط في Netlify باسم <span dir="ltr" className="font-mono">WHATSAPP_TOKEN</span>، والـ App Secret باسم <span dir="ltr" className="font-mono">WHATSAPP_APP_SECRET</span>.</li>
                    </ol>
                    <p className="text-sm text-muted-foreground">السيستم هيلاقي الرقم من التوكن ويربطه، ورسايل العملاء تبدأ توصل هنا.</p>
                    {choices && (
                        <div className="space-y-2">
                            <p className="text-sm font-medium">فيه أكتر من رقم مش متربط: اختار رقم البيزنس ده</p>
                            <div className="flex flex-wrap gap-2">
                                {choices.map(c => (
                                    <Button key={c.phone_number_id} variant="outline" disabled={connecting} onClick={() => connect(c)}>
                                        <span dir="ltr">{c.display_phone}</span>{c.name ? ` · ${c.name}` : ""}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}
                    <Button onClick={() => connect()} disabled={!manager || connecting} className="h-12 w-full gap-2 bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 sm:w-auto sm:px-8">
                        {connecting ? <Loader2 className="h-5 w-5 animate-spin" /> : <MessageCircle className="h-5 w-5" />}
                        اربط رقم الواتساب
                    </Button>
                    {!manager && <p className="text-sm text-destructive">الأونر أو الأدمن بس اللي يقدر يربط الرقم.</p>}
                </section>
            )}
            {accounts && accounts.length > 0 && businessId && <WhatsAppTemplatesAndRules businessId={businessId} manager={manager} owner={isOwnerRole(userRole)} />}
        </div>
    );
}
