import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";
import { graphGet, graphPost, isAdsManager, metaAccountOf } from "@/lib/ads/meta-api";

/**
 * «وافق ونفّذ»: carries out one budget to-do on Meta after an owner or admin
 * approved it on the Ads page: a new daily budget (scale, reduce, revert),
 * a pause, or half of one ad set's budget moved to another (shift). Reads the
 * budget Meta has now first, so the change starts from the truth, then marks
 * the to-do done with what changed (ads_todos.applied, 20261205) for the
 * engine to follow up. Needs a token with ads_management.
 * Body: { business_id, todo_id }.
 */

export const maxDuration = 30;

const BUDGET_ACTIONS = ["scale", "reduce", "revert"];
type Obj = { id: string; name?: string; daily_budget?: string; lifetime_budget?: string; effective_status?: string };

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; todo_id?: string } | null;
    const businessId = body?.business_id || "";
    if (!businessId || !body?.todo_id) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    if (!(await isAdsManager(businessId, who.email))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });

    const { data: todo } = await admin.from("ads_todos").select("*").eq("id", body.todo_id).eq("business_id", businessId).maybeSingle();
    if (!todo) return NextResponse.json({ error: "المهمة دي مش موجودة." }, { status: 404 });
    if (todo.status !== "open") return NextResponse.json({ error: "المهمة دي اتقفلت بالفعل." }, { status: 409 });
    if (![...BUDGET_ACTIONS, "pause", "shift"].includes(todo.action)) return NextResponse.json({ error: "المهمة دي بتتعمل يدوي." }, { status: 400 });
    const acc = await metaAccountOf(businessId);
    if (!acc) return NextResponse.json({ error: "الحساب الإعلاني مش متربط." }, { status: 400 });

    const read = async (id: string) => {
        const r = await graphGet(id, acc.token, { fields: "id,name,daily_budget,lifetime_budget,effective_status" });
        return r.ok ? (r.data[0] as Obj) : null;
    };
    const egp = (v: string | undefined) => (v ? Number(v) / 100 : null);
    const setBudget = (id: string, value: number) => graphPost(id, acc.token, { daily_budget: String(Math.round(value * 100)) });

    let applied: { from: number | null; to: number | null; moved?: number; to_id?: string; to_from?: number | null; to_to?: number | null };
    let note: string;

    if (BUDGET_ACTIONS.includes(todo.action)) {
        const to = Number(todo.value);
        if (!(to > 0)) return NextResponse.json({ error: "مفيش رقم ميزانية في المهمة دي." }, { status: 400 });
        const obj = await read(todo.target_id);
        if (!obj) return NextResponse.json({ error: "مش لاقي الكامبين/الـ Ad set ده على ميتا." }, { status: 404 });
        const from = egp(obj.daily_budget);
        if (from === null) return NextResponse.json({ error: "ميزانيته مش يومية على المستوى ده (lifetime أو على الكامبين): غيّرها يدوي." }, { status: 400 });
        const r = await setBudget(todo.target_id, to);
        if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 });
        applied = { from, to };
        note = `اتنفذ على ميتا: الميزانية من ${from} لـ ${to} ج`;
        await admin.from("meta_ad_objects").update({ daily_budget: to }).eq("business_id", businessId).eq("id", todo.target_id);
    } else if (todo.action === "pause") {
        const obj = await read(todo.target_id);
        const r = await graphPost(todo.target_id, acc.token, { status: "PAUSED" });
        if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 });
        applied = { from: egp(obj?.daily_budget), to: 0 };
        note = "اتنفذ على ميتا: اتوقف";
        await admin.from("meta_ad_objects").update({ status: "PAUSED", effective_status: "PAUSED" }).eq("business_id", businessId).eq("id", todo.target_id);
    } else {
        // shift:<level>:<loser>:<winner>: half the loser's budget goes to the winner.
        const winId = String(todo.key).split(":")[3];
        const [lose, win] = await Promise.all([read(todo.target_id), winId ? read(winId) : null]);
        const lf = egp(lose?.daily_budget), wf = egp(win?.daily_budget);
        if (lf === null || wf === null || !winId) return NextResponse.json({ error: "واحد منهم ميزانيته مش يومية: انقلها يدوي." }, { status: 400 });
        const moved = Math.max(1, Math.round(lf / 2));
        const r1 = await setBudget(todo.target_id, lf - moved);
        if (!r1.ok) return NextResponse.json({ error: r1.error }, { status: 502 });
        const r2 = await setBudget(winId, wf + moved);
        if (!r2.ok) {
            await setBudget(todo.target_id, lf); // put the first one back
            return NextResponse.json({ error: r2.error }, { status: 502 });
        }
        applied = { from: lf, to: lf - moved, moved, to_id: winId, to_from: wf, to_to: wf + moved };
        note = `اتنفذ على ميتا: اتنقل ${moved} ج (من ${lf} لـ ${lf - moved}، والتاني من ${wf} لـ ${wf + moved})`;
        await Promise.all([
            admin.from("meta_ad_objects").update({ daily_budget: lf - moved }).eq("business_id", businessId).eq("id", todo.target_id),
            admin.from("meta_ad_objects").update({ daily_budget: wf + moved }).eq("business_id", businessId).eq("id", winId),
        ]);
    }

    const now = new Date().toISOString();
    const done = { status: "done", done_by: who.email, done_at: now, updated_at: now, note };
    const { error } = await admin.from("ads_todos").update({ ...done, applied: { ...applied, at: now, by: who.email, on_meta: true } }).eq("id", todo.id);
    // 20261205 not run yet: still marked done, without the follow-up details.
    if (error) await admin.from("ads_todos").update(done).eq("id", todo.id);
    return NextResponse.json({ ok: true, note, applied });
}
