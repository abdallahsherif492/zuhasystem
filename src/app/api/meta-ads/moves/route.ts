import { NextResponse } from "next/server";
import { memberOf } from "@/lib/whatsapp/server";
import { isAdsManager, metaAccountOf } from "@/lib/ads/meta-api";
import { ASIDE_DAYS, aside, carryOutAll, reportOf, undo } from "@/lib/ads/autopilot";
import { cairoDayOf } from "@/lib/ads/brain";

/**
 * What an owner or admin does with a budget change on the Ads page.
 * { business_id, apply: [campaign ids] }: carries out what today's report asks
 *   for them on Meta. The numbers come from the saved report, never from the
 *   browser.
 * { business_id, undo: action id }: puts back what a change changed.
 * { business_id, aside: campaign id, until: "week" | "always" | "back" }:
 *   leaves a campaign alone, or stops doing so.
 */

export const maxDuration = 60;

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; apply?: string[]; undo?: string; aside?: string; until?: "week" | "always" | "back" } | null;
    const businessId = body?.business_id || "";
    if (!businessId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    if (!(await isAdsManager(businessId, who.email))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });

    if (body?.aside) {
        const until = body.until === "always" ? null : body.until === "back" ? undefined : new Date(Date.now() + ASIDE_DAYS * 86_400_000).toISOString();
        const error = await aside(businessId, body.aside, until, who.email);
        return error ? NextResponse.json({ error }, { status: 500 }) : NextResponse.json({ ok: true });
    }
    const acc = await metaAccountOf(businessId);
    if (!acc) return NextResponse.json({ error: "الحساب الإعلاني مش متربط." }, { status: 400 });
    if (body?.undo) {
        const error = await undo(acc, body.undo, who.email);
        return error ? NextResponse.json({ error }, { status: 409 }) : NextResponse.json({ ok: true });
    }
    const wanted = new Set(Array.isArray(body?.apply) ? body.apply.map(String) : []);
    if (!wanted.size) return NextResponse.json({ error: "مفيش تعديل متحدد." }, { status: 400 });
    const report = await reportOf(businessId);
    if (!report || report.day !== cairoDayOf(Date.now())) return NextResponse.json({ error: "التقرير ده قديم. حدّث الأرقام الأول." }, { status: 409 });
    const moves = report.brain.moves.filter(m => wanted.has(m.campaign));
    if (!moves.length) return NextResponse.json({ error: "التعديل ده مبقاش مطلوب. حدّث الأرقام." }, { status: 409 });
    return NextResponse.json({ ok: true, done: await carryOutAll(acc, moves, report.brain, "approved", who.email) });
}
