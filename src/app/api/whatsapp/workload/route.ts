import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { whatsappSettingsOf, type WorkloadAlerts } from "@/lib/whatsapp/settings";
import { checkWorkload, measureWorkload, workloadLines } from "@/lib/whatsapp/workload-alerts";

/**
 * Settings → WhatsApp → «تنبيهات ضغط الشغل».
 * GET ?business_id=: how late the work is now, with these settings (or the
 * ones in ?settings=, unsaved), and what an alert would say. Sends nothing.
 * POST { business_id }: send one now to the moderators on shift (owner or
 * admin), counted in the day's alerts.
 */

async function settingsFor(businessId: string) {
    const { data } = await admin.from("businesses").select("theme_config").eq("id", businessId).maybeSingle();
    return { theme: data?.theme_config, settings: whatsappSettingsOf(data?.theme_config) };
}

export async function GET(request: Request) {
    const url = new URL(request.url);
    const businessId = url.searchParams.get("business_id");
    if (!businessId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const { settings } = await settingsFor(businessId);
    let s: WorkloadAlerts = settings.workload_alerts;
    try { const raw = url.searchParams.get("settings"); if (raw) s = { ...s, ...JSON.parse(raw) }; } catch { /* the saved ones */ }
    const [workload, { data: recent }] = await Promise.all([
        measureWorkload(businessId, s, settings.team_alerts.members.map(m => m.phone)),
        admin.from("whatsapp_messages").select("id, payload, status, error, sent_at").eq("business_id", businessId).eq("direction", "out")
            .eq("payload->>kind", "team_workload").gte("sent_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
            .order("sent_at", { ascending: false }).limit(30),
    ]);
    const sent = (recent || []).map(r => {
        const p = (r.payload || {}) as { member?: string; workload?: { late?: number; unanswered?: number } };
        return { id: r.id, at: r.sent_at, member: p.member || "", late: p.workload?.late ?? 0, unanswered: p.workload?.unanswered ?? 0, failed: r.status === "failed" };
    });
    return NextResponse.json({ workload, lines: workloadLines(workload, s), sent });
}

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string } | null;
    if (!body?.business_id) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(body.business_id);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const { data: me } = await admin.from("business_users").select("role").eq("business_id", body.business_id).ilike("user_email", who.email).maybeSingle();
    if (!["owner", "admin", "super admin"].includes(String(me?.role || "").toLowerCase().replace(/_/g, " "))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });
    const { theme } = await settingsFor(body.business_id);
    const result = await checkWorkload(body.business_id, theme, { force: true });
    return NextResponse.json(result);
}
