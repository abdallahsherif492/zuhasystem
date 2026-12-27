import { NextResponse } from "next/server";
import { launchIt } from "@/lib/finder/ask-run";
import { allowed, no } from "@/lib/finder/gate";
import { begin, close, door, go, halt, launchesOf, launchOf, numbers, patch, power, put1, startLaunch, type Do, type Patch } from "@/lib/launch/run";
import type { LaunchView } from "@/lib/launch/types";

/**
 * «إطلاق منتج» (/assistant, lib/launch/run.ts): from the product to its test campaign. Owners and admins: it holds costs, puts
 * products in the store, and turns a campaign on.
 * GET  ?business_id=            the ones that are open     &id=   one of them
 * POST { business_id, action: "start", chat?, item? | product? | name?, en?, cost?, price? } | { action: "patch", id, patch }
 *      | { action: "do", id, what, wish? } | { action: "go" | "halt" | "numbers", id } | { action: "power", id, on }
 *      | { action: "door", id, type, size } | { action: "put", id, path, name, instead? } | { action: "close", id, on }
 */
export const maxDuration = 60;

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams, b = q.get("business_id"), id = q.get("id"), who = await allowed(b);
    if (who instanceof NextResponse || !b) return who as NextResponse;
    if (!id) return NextResponse.json({ launches: await launchesOf(b) });
    const l = await launchOf(b, id);
    return "error" in l ? no(l.error, 404) : NextResponse.json({ launch: l });
}

interface Body { business_id?: string; action?: string; id?: string; chat?: string; item?: string; product?: string; name?: string; en?: string; cost?: number; price?: number; patch?: Patch; what?: string; wish?: string; on?: boolean; type?: string; size?: number; path?: string; instead?: string }
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function POST(request: Request) {
    const x = await request.json().catch(() => null) as Body | null, b = x?.business_id, who = await allowed(b);
    if (who instanceof NextResponse || !x || !b) return who as NextResponse;
    if (x.action === "start") {
        if (x.chat && !UUID.test(x.chat) || x.product && !UUID.test(x.product)) return no("بيانات ناقصة.");
        if (x.chat && x.item) { const r = await launchIt(b, x.chat, x.item, who.email); if ("error" in r) return no(r.error, 409); const l = await launchOf(b, r.launch); return "error" in l ? no(l.error, 404) : NextResponse.json({ launch: l }); }
        const l = await startLaunch(b, who.email, { productId: x.product, name: x.name, en: x.en, cost: Number(x.cost) || null, price: Number(x.price) || null, chatId: x.chat || null });
        return "error" in l ? no(l.error, 409) : NextResponse.json({ launch: l });
    }
    const id = String(x.id || "");
    if (!UUID.test(id)) return no("بيانات ناقصة.");
    if (x.action === "door") { const d = await door(b, id, String(x.type || ""), Number(x.size) || 0); return "error" in d ? no(d.error, 409) : NextResponse.json({ door: d }); }
    const DO: Do[] = ["look", "page", "ads", "store", "camp"], what = DO.find(d => d === x.what);
    const r: LaunchView | { error: string } = x.action === "patch" ? await patch(b, id, x.patch || {}) : x.action === "do" && what ? await begin(b, id, what, x.wish) : x.action === "go" ? await go(b, id) : x.action === "halt" ? await halt(b, id) : x.action === "power" ? await power(b, id, x.on === true)
        : x.action === "numbers" ? await numbers(b, id) : x.action === "put" ? await put1(b, id, String(x.path || ""), String(x.name || ""), x.instead) : x.action === "close" ? await close(b, id, x.on !== false) : { error: "طلب مش معروف." };
    return "error" in r ? no(r.error, 409) : NextResponse.json({ launch: r });
}
