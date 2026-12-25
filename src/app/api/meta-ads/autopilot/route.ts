import { NextResponse } from "next/server";
import { memberOf } from "@/lib/whatsapp/server";
import { isAdsManager } from "@/lib/ads/meta-api";
import { makeReport, reportOf, saveSettings, stateOf } from "@/lib/ads/autopilot";
import { cairoDayOf } from "@/lib/ads/brain";
import { STYLES, type StyleKey } from "@/lib/ads/judge";
import { AUTOPILOT, autopilotOf, type Autopilot, type Mode } from "@/lib/ads/moves";

/**
 * The autopilot's settings (ads_autopilot, 20261228), saved by an owner or
 * admin: on or off, how bold, what it may do alone, its limits and the costs
 * it counts. Only what is sent changes; the campaigns left alone are kept
 * through /api/meta-ads/moves.
 * Body: { business_id, settings }.
 */

export const maxDuration = 60;

const within = (v: unknown, from: number, to: number, otherwise: number) => { const n = Number(v); return Number.isFinite(n) && v !== null && v !== "" ? Math.min(to, Math.max(from, n)) : otherwise; };

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; settings?: Partial<Autopilot> } | null;
    const businessId = body?.business_id || "", s = body?.settings;
    if (!businessId || !s) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    if (!(await isAdsManager(businessId, who.email))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });

    const was = autopilotOf((await stateOf(businessId)).settings);
    const mode = (v: unknown, old: Mode): Mode => (v === "auto" || v === "ask" || v === "off" ? v : old);
    const free: Record<string, number> = {};
    for (const [id, v] of Object.entries(s.costs?.freeReturns || was.costs.freeReturns)) { const n = within(v, 0, 1, 0); if (n > 0) free[id] = n; }
    const next: Autopilot = {
        on: typeof s.on === "boolean" ? s.on : was.on,
        style: s.style && s.style in STYLES ? (s.style as StyleKey) : was.style,
        modes: { grow: mode(s.modes?.grow, was.modes.grow), cut: mode(s.modes?.cut, was.modes.cut), pause: mode(s.modes?.pause, was.modes.pause) },
        maxDaily: s.maxDaily === undefined ? was.maxDaily : s.maxDaily === null ? null : within(s.maxDaily, 0, 1_000_000, was.maxDaily ?? 0),
        maxChanges: Math.round(within(s.maxChanges, 1, 30, was.maxChanges || AUTOPILOT.maxChanges)),
        restDays: Math.round(within(s.restDays, 1, 14, was.restDays || AUTOPILOT.restDays)),
        keep: was.keep,
        costs: {
            vat: within(s.costs?.vat, 0, 0.5, was.costs.vat),
            packing: s.costs?.packing === undefined ? was.costs.packing : s.costs.packing === null ? null : within(s.costs.packing, 0, 500, 0),
            freeReturns: free,
        },
    };
    if (next.on && next.maxDaily === null) return NextResponse.json({ error: "حدد أقصى ميزانية في اليوم الأول." }, { status: 400 });
    const error = await saveSettings(businessId, next, who.email);
    if (error) return NextResponse.json({ error: /ads_autopilot|schema cache/i.test(error) ? "شغّل supabase/migrations/20261228_ads_autopilot.sql الأول." : error }, { status: 500 });
    // What today's report asks for goes by these: it is made again. (An older one waits: its last day may not be all in.)
    if (JSON.stringify({ ...next, on: 0 }) !== JSON.stringify({ ...was, on: 0 }) && (await reportOf(businessId))?.day === cairoDayOf(Date.now()))
        await makeReport(businessId, who.email).catch(e => console.error("ads report after settings", businessId, e));
    return NextResponse.json({ ok: true, settings: next });
}
