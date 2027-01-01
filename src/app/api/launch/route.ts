import { withClaude } from "@/lib/ai/claude";
import { NextResponse } from "next/server";
import { launchIt } from "@/lib/finder/ask-run";
import { allowed, no } from "@/lib/finder/gate";
import { begin, bring, close, door, frames, go, halt, launchesOf, launchOf, numbers, oldPage, pageLines, patch, power, rewordPage, put1, startLaunch, startOurs, type Do, type Patch } from "@/lib/launch/run";
import { settingsOf } from "@/lib/finder/ask-saved";
import { buyersOf, likesOf, placesFor, sizeOf } from "@/lib/launch/aim";
import { metaAccountOf, senderOf } from "@/lib/launch/campaign";
import { numberFault, numbersFor } from "@/lib/launch/chats";
import { phoneOf, planned } from "@/lib/launch/plan";
import type { LaunchView } from "@/lib/launch/types";

/**
 * «إطلاق منتج» (/assistant, lib/launch/run.ts): from the product to its test campaign. Owners and admins: it holds costs, puts
 * products in the store, and turns a campaign on.
 * GET  ?business_id=            the ones that are open     &id=   one of them
 * POST { business_id, action: "start", chat?, item? | product? | name?, en?, cost?, price? } | { action: "patch", id, patch }
 *      | { action: "do", id, what, wish? } | { action: "go" | "halt" | "numbers", id } | { action: "power", id, on }
 *      | { action: "door", id, type, size } | { action: "put", id, path, name, instead? } | { action: "close", id, on }
 *      | { action: "start", code? | system?, into?, old?, goal? }   new ads for what we sell already, in a campaign of ours or in one of their own
 *      | { action: "fetch", id, shot }      the file of a TikTok or Instagram video that was chosen | { action: "frames", id, shot, image }
 *      | { action: "start", page: true, code? | system? | store? }      the sales page a product of ours has in the store
 *      | { action: "lines" | "old", id } | { action: "reword", id, edits }      its lines, the page as it was before, and other words in their places
 * What the choosing needs, without a launch: { action: "likes", q } | "size", plan | "places" | "buyers" | "lines" | "number", number
 */
export const maxDuration = 60;

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams, b = q.get("business_id"), id = q.get("id"), who = await allowed(b);
    if (who instanceof NextResponse || !b) return who as NextResponse;
    if (!id) return NextResponse.json({ launches: await launchesOf(b) });
    const l = await launchOf(b, id);
    return "error" in l ? no(l.error, 404) : NextResponse.json({ launch: l });
}

interface Body { business_id?: string; action?: string; id?: string; chat?: string; item?: string; product?: string; name?: string; en?: string; cost?: number; price?: number; patch?: Patch; what?: string; wish?: string; on?: boolean; type?: string; size?: number; path?: string; instead?: string; code?: string; system?: string; into?: string; old?: string; goal?: string; shot?: string; image?: string; q?: string; plan?: Record<string, unknown>; number?: string; page?: boolean; store?: string; edits?: { at: string; was: string; text: string }[] }
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i, META_ID = /^\d{6,25}$/;
/** What the choosing of people, places and numbers asks for. Nothing here is saved, and nothing is made on Meta. */
async function tell(b: string, x: Body): Promise<NextResponse | null> {
    if (x.action === "places") return NextResponse.json({ places: await placesFor(b) });
    if (!["likes", "size", "buyers", "lines", "number"].includes(x.action || "")) return null;
    const acc = await metaAccountOf(b);
    if (!acc) return no("الحساب الإعلاني مش مربوط. اربطه من صفحة الإعلانات.", 409);
    if (x.action === "likes") return NextResponse.json({ likes: await likesOf(acc, String(x.q || "")) });
    if (x.action === "buyers") return NextResponse.json({ buyers: await buyersOf(acc) });
    const set = (await settingsOf(b)).launch;
    if (x.action === "size") { const s = await sizeOf(acc, planned({ ...set.aim, daily: set.daily, start: set.start, audience: set.audience, ages: set.ages, texts: [] }, x.plan || {})); return "error" in s ? no(s.error, 409) : NextResponse.json({ size: s }); }
    const from = await senderOf(acc, { page: set.page, instagram: set.instagram, pixel: set.pixel, site: set.site });
    if ("error" in from) return no(from.error, 409);
    if (x.action === "lines") return NextResponse.json({ lines: await numbersFor(b, acc, from.page, set.aim.number) });
    const number = phoneOf(x.number);
    if (!number) return no("اكتب الرقم كامل، زي 01012345678.");
    const fault = await numberFault(b, acc, from.page, number);
    return fault ? no(fault, 409) : NextResponse.json({ number });
}

export async function POST(request: Request) {
    const x = await request.json().catch(() => null) as Body | null, b = x?.business_id, who = await allowed(b);
    if (who instanceof NextResponse || !x || !b) return who as NextResponse;
    const told = await tell(b, x);
    if (told) return told;
    if (x.action === "start") {
        if (x.chat && !UUID.test(x.chat) || x.product && !UUID.test(x.product) || x.system && !UUID.test(x.system) || x.into && !META_ID.test(x.into) || x.old && !META_ID.test(x.old) || x.store && !UUID.test(x.store)) return no("بيانات ناقصة.");
        if (x.code || x.system || x.store) { const l = await startOurs(b, who.email, { code: x.code?.slice(0, 40), system: x.system, ...(x.page || x.store ? { page: true, store: x.store } : {}), into: x.into, old: x.old, goal: x.goal === "chat" ? "chat" : x.goal === "site" ? "site" : undefined }, x.chat || null); return "error" in l ? no(l.error, 409) : NextResponse.json({ launch: l }); }
        if (x.chat && x.item) { const r = await launchIt(b, x.chat, x.item, who.email); if ("error" in r) return no(r.error, 409); const l = await launchOf(b, r.launch); return "error" in l ? no(l.error, 404) : NextResponse.json({ launch: l }); }
        const l = await startLaunch(b, who.email, { productId: x.product, name: x.name, en: x.en, cost: Number(x.cost) || null, price: Number(x.price) || null, chatId: x.chat || null });
        return "error" in l ? no(l.error, 409) : NextResponse.json({ launch: l });
    }
    const id = String(x.id || "");
    if (!UUID.test(id)) return no("بيانات ناقصة.");
    if (x.action === "door") { const d = await door(b, id, String(x.type || ""), Number(x.size) || 0); return "error" in d ? no(d.error, 409) : NextResponse.json({ door: d }); }
    if (x.action === "lines" || x.action === "reword") { const p = x.action === "lines" ? await pageLines(b, id) : await rewordPage(b, id, Array.isArray(x.edits) ? x.edits : []); return "error" in p ? no(p.error, 409) : NextResponse.json({ launch: p.launch, page: p.lines }); }
    const DO: Do[] = ["look", "page", "ads", "store", "camp"], what = DO.find(d => d === x.what);
    const r: LaunchView | { error: string } = x.action === "patch" ? await patch(b, id, x.patch || {}) : x.action === "do" && what ? await begin(b, id, what, x.wish) : x.action === "go" ? await withClaude(b, "chat", () => go(b, id)) : x.action === "halt" ? await halt(b, id) : x.action === "power" ? await power(b, id, x.on === true)
        : x.action === "numbers" ? await numbers(b, id) : x.action === "put" ? await put1(b, id, String(x.path || ""), String(x.name || ""), x.instead) : x.action === "close" ? await close(b, id, x.on !== false) : x.action === "old" ? await oldPage(b, id) : x.action === "fetch" ? await bring(b, id, String(x.shot || "")) : x.action === "frames" ? await frames(b, id, String(x.shot || ""), String(x.image || "")) : { error: "طلب مش معروف." };
    return "error" in r ? no(r.error, 409) : NextResponse.json({ launch: r });
}
