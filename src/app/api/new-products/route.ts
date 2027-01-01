import { NextResponse } from "next/server";
import { admin, businessOf } from "@/lib/whatsapp/server";
import type { OutPost, Status } from "@/lib/finder/board";
import { allowed, no } from "@/lib/finder/gate";
import { LOW_BANDS, PAGE } from "@/lib/finder/board";
import { groupOf, picturesOf } from "@/lib/finder/group-post";
import { writeKit } from "@/lib/finder/kit";
import { withClaude } from "@/lib/ai/claude";
import { boardOf, COLS, factsOf, lastRun, runOf, shown } from "@/lib/finder/page-data";
import { moneyOf } from "@/lib/finder/rate";
import { cleanMembers, finderSettingsOf } from "@/lib/finder/settings";

/**
 * «منتجات جديدة» (/new-products): what the finder kept (lib/finder/run.ts) and what the owner says of it. Owners and
 * admins only: it holds costs and margins.
 * GET ?business_id=              the page
 *     &view=run                  only the last run, while one is going
 *     &view=later|no|rest|out    one of the lists behind it
 *     &id=                       one product (the product form fills itself from it)
 * POST { business_id, action, … }
 */
export const maxDuration = 60;

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams, b = q.get("business_id"), view = q.get("view"), id = q.get("id");
    const who = await allowed(b);
    if (who instanceof NextResponse || !b) return who as NextResponse;
    if (view === "run") return NextResponse.json({ run: runOf((await lastRun(b)).data) });
    if (id) {
        const { data } = await admin.from("finder_products").select(COLS).eq("business_id", b).eq("id", id).maybeSingle();
        return data ? NextResponse.json({ product: shown(data) }) : no("المنتج ده مش موجود.", 404);
    }
    // Its message for the team's group, and the supplier's own pictures.
    const at = Math.max(0, Math.min(5, Number(q.get("at")) || 0)), of = q.get("of");
    if ((view === "group" || view === "pictures") && of) {
        if (!/^[0-9a-f-]{36}$/i.test(of)) return no("بيانات ناقصة.");
        const r = view === "group" ? await groupOf(b, of, at) : await picturesOf(b, of, at);
        return "error" in r ? no(r.error, 404) : NextResponse.json(r);
    }
    if (view === "out") {
        const run = (await lastRun(b)).data;
        const { data } = run ? await admin.from("finder_posts").select("key, vendor, url, out, posted_at, seen->>ar").eq("run_id", run.id).not("out", "is", null).order("posted_at", { ascending: false }).limit(300) : { data: [] };
        return NextResponse.json({ out: (data || []).map((p): OutPost => ({ key: p.key, vendor: p.vendor, url: p.url, name: (p as unknown as { ar: string | null }).ar || "", why: p.out!, at: p.posted_at })) });
    }
    const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    if (view === "rest") {
        // The low rated, the best first, a page at a time; which ratings, when it was asked for some.
        const from = Math.max(0, Number(q.get("from")) || 0), band = q.get("band") ? LOW_BANDS[Number(q.get("band"))] : null, low = (cols: string, head = false) => admin.from("finder_products").select(cols, head ? { count: "exact", head } : undefined).eq("business_id", b).eq("status", "new").eq("section", "rest").neq("photos", "{}").gte("last_at", days(10));
        let list = low(COLS).order("rating", { ascending: false }).order("id").range(from, from + PAGE - 1);
        if (band) list = list.gte("rating", band[0]).lte("rating", band[1]);
        const [{ data, error }, ...counts] = await Promise.all([list, ...(from || band ? [] : LOW_BANDS.map(([lo, hi]) => low("id", true).gte("rating", lo).lte("rating", hi)))]);
        return error ? no(error.message, 500) : NextResponse.json({ products: (data || []).map(r => shown(r)), ...(counts.length ? { bands: counts.map(c => c.count || 0) } : {}) });
    }
    if (view === "later" || view === "no") {
        const { data, error } = await admin.from("finder_products").select(COLS).eq("business_id", b).limit(100).eq("status", view).order("status_at", { ascending: false });
        return error ? no(error.message, 500) : NextResponse.json({ products: (data || []).map(r => shown(r)) });
    }

    const board = await boardOf(b);
    return "error" in board ? no(board.error, 500) : NextResponse.json(board);
}

interface Body {
    business_id?: string; action?: "decide" | "kit" | "steps" | "made" | "ignore" | "channel" | "settings" | "run";
    id?: string; status?: Status; note?: string; days?: number | null; price?: number; steps?: string[]; product_id?: string; ref?: string; offer?: number;
    username?: string; vendor?: string; enabled?: boolean; remove?: boolean; settings?: Record<string, unknown>;
}

export async function POST(request: Request) {
    const x = await request.json().catch(() => null) as Body | null, b = x?.business_id;
    const who = await allowed(b);
    if (who instanceof NextResponse || !x || !b) return who as NextResponse;
    const now = new Date().toISOString(), of = () => admin.from("finder_products");

    if (x.action === "decide") {
        if (!x.id || !["new", "try", "later", "no"].includes(x.status || "")) return no("بيانات ناقصة.");
        const { data: p } = await of().select("detail, cost, price").eq("business_id", b).eq("id", x.id).maybeSingle();
        if (!p) return no("المنتج ده مش موجود.", 404);
        // Another price than the suggested one: the numbers follow it.
        const price = Number(x.price), own = x.status === "try" && Number.isFinite(price) && price > 0 && p.cost && price !== Number(p.price) ? { price, detail: { ...(p.detail as object), money: moneyOf(price, Number(p.cost), await factsOf(b)) } } : {};
        const { data, error } = await of().update({
            ...own, status: x.status, status_note: x.note?.trim().slice(0, 200) || null, status_by: x.status === "new" ? null : who.email, status_at: x.status === "new" ? null : now,
            later_until: x.status === "later" && x.days ? new Date(Date.now() + Math.min(180, x.days) * 86_400_000).toISOString() : null, updated_at: now,
        }).eq("business_id", b).eq("id", x.id).select(COLS).maybeSingle();
        return error || !data ? no(error?.message || "ماتحفظش.", 500) : NextResponse.json({ ok: true, product: shown(data) });
    }
    if (x.action === "kit") {
        if (!x.id) return no("بيانات ناقصة.");
        const kit = await withClaude(b, "finder", () => writeKit(b, x.id!));
        return "error" in kit ? no(kit.error, 502) : NextResponse.json({ kit });
    }
    if (x.action === "steps") {
        if (!x.id || !Array.isArray(x.steps)) return no("بيانات ناقصة.");
        const { error } = await of().update({ steps: x.steps.map(String).slice(0, 10), updated_at: now }).eq("business_id", b).eq("id", x.id);
        return error ? no(error.message, 500) : NextResponse.json({ ok: true });
    }
    if (x.action === "made") {
        if (!x.id || !x.product_id) return no("بيانات ناقصة.");
        const [{ data: made }, { data: p }] = await Promise.all([
            admin.from("products").select("id, image_url").eq("business_id", b).eq("id", x.product_id).maybeSingle(),
            of().select("photos, steps").eq("business_id", b).eq("id", x.id).maybeSingle(),
        ]);
        if (!made || !p) return no("المنتج ده مش موجود.", 404);
        if (!made.image_url && p.photos?.[0]) await admin.from("products").update({ image_url: p.photos[0] }).eq("id", made.id);
        const { error } = await of().update({ status: "made", made_product_id: made.id, status_by: who.email, status_at: now, updated_at: now }).eq("business_id", b).eq("id", x.id);
        return error ? no(error.message, 500) : NextResponse.json({ ok: true });
    }
    if (x.action === "ignore") {
        if (!x.ref || !Number(x.offer)) return no("بيانات ناقصة.");
        const { error } = await admin.from("finder_own").update({ ignored: Number(x.offer) }).eq("business_id", b).eq("ref", x.ref);
        return error ? no(error.message, 500) : NextResponse.json({ ok: true });
    }
    if (x.action === "channel") {
        const username = String(x.username || "").trim().replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?/i, "").replace(/^@/, "").split(/[/?#]/)[0];
        if (!/^[A-Za-z][A-Za-z0-9_]{3,40}$/.test(username)) return no("اكتب لينك القناة أو اسمها، زي t.me/dala3elbeiit");
        if (x.remove) { await admin.from("finder_channels").delete().eq("business_id", b).eq("username", username); return NextResponse.json({ ok: true }); }
        if (typeof x.enabled === "boolean" && !x.vendor) { await admin.from("finder_channels").update({ enabled: x.enabled }).eq("business_id", b).eq("username", username); return NextResponse.json({ ok: true }); }
        // A new one has to be a public channel with posts to read.
        const page = await fetch(`https://t.me/s/${username}`, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(12_000) }).then(r => r.ok ? r.text() : "").catch(() => "");
        if (!page.includes("tgme_widget_message")) return no("القناة دي مش مفتوحة للعرض العام، أو الاسم غلط.");
        const { error } = await admin.from("finder_channels").upsert({ business_id: b, username, vendor: String(x.vendor || "").trim().slice(0, 60) || username, enabled: true }, { onConflict: "business_id,username" });
        return error ? no(error.message, 500) : NextResponse.json({ ok: true });
    }
    if (x.action === "settings") {
        const biz = await businessOf(b), was = finderSettingsOf(biz?.theme_config), next = { ...finderSettingsOf({ finder: { ...was, ...(x.settings || {}) } }), members: Array.isArray(x.settings?.members) ? cleanMembers(x.settings.members) : was.members };
        const { error } = await admin.rpc("finder_save_settings", { p_business: b, p_settings: next });
        return error ? no(error.message, 500) : NextResponse.json({ ok: true, settings: next });
    }
    if (x.action === "run") {
        const { data: last } = await lastRun(b);
        if (last && !last.done_at && Date.now() - Date.parse(last.started_at) < 45 * 60_000) return NextResponse.json({ ok: true, run: runOf(last) });
        if (last && Date.now() - Date.parse(last.started_at) < 20 * 60_000) return no("لسه باحث من شوية. جرّب بعد 20 دقيقة: المورّدين بينزّلوا جديد على مهلهم.", 429);
        const { data, error } = await admin.from("finder_runs").insert({ business_id: b, slot: `hand ${now}` }).select("id, step, counts, errors, started_at, done_at").single();
        if (error) return no(error.message, 500);
        await admin.rpc("finder_next", { p_run: data.id });
        return NextResponse.json({ ok: true, run: runOf(data) });
    }
    return no("طلب مش معروف.");
}
