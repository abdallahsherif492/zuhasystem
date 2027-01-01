import { claudeState, saveClaude, withClaude, type ClaudeChange } from "@/lib/ai/claude";
import { NextResponse } from "next/server";
import { adsReady } from "@/lib/finder/adlib";
import { adsToday } from "@/lib/ads/chat";
import { adsIt, againIt, askIt, chatOf, goOn, mediaIt, settingsOf, stopIt, tryIt } from "@/lib/finder/ask-run";
import { askSettingsOf, type Places } from "@/lib/finder/ask-settings";
import { publicHost } from "@/lib/finder/ask-tools";
import { allowed, no } from "@/lib/finder/gate";
import { CLOSED, hostOf, shopOf } from "@/lib/finder/stores";
import { sound, type ChatLine } from "@/lib/finder/talk";
import { admin } from "@/lib/whatsapp/server";

/**
 * «مساعد البحث» (/assistant): the owner writes, the system searches and answers (lib/finder/ask-run.ts). Owners and admins.
 * GET  ?business_id=                the chats and the settings    &id=  one chat    &places=1  where it looks    &today=1  the ads' first things
 * POST { business_id, action: "ask", text, picture?, id? } | { action: "go" | "stop" | "remove", id } | { action: "again", id, text? }
 *      | { action: "try" | "media", id, item } | { action: "name", id, text } | { action: "pin", id, on } | { action: "settings", settings }
 *      | { action: "claude", claude: { key?, forget?, on?, model?, chat?, finder?, cap? } } (the key goes in and never comes out)
 *      | { action: "shop", site, remove? } | { action: "ads", id, at, item }
 */
export const maxDuration = 60;

async function placesOf(b: string): Promise<Places> {
    const [{ data: channels }, { data: shops }] = await Promise.all([
        admin.from("finder_channels").select("username, vendor, enabled").eq("business_id", b).order("vendor").limit(60),
        admin.from("finder_shops").select("site, items, read_at").eq("business_id", b).eq("named", true).order("created_at").limit(30),
    ]);
    return { channels: channels || [], shops: (shops || []).map(s => ({ site: s.site, products: Array.isArray(s.items) ? s.items.length : null, readAt: s.read_at })), ads: adsReady() };
}

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams, b = q.get("business_id"), id = q.get("id"), who = await allowed(b);
    if (who instanceof NextResponse || !b) return who as NextResponse;
    if (id) {
        const { data } = await admin.from("finder_chats").select("id, title, updated_at, state, turns").eq("business_id", b).eq("id", id).maybeSingle();
        return data ? NextResponse.json({ chat: chatOf(data as Parameters<typeof chatOf>[0]) }) : no("المحادثة دي مش موجودة.", 404);
    }
    if (q.get("today")) return NextResponse.json({ today: await adsToday(b).catch(() => null) });
    if (q.get("places")) return NextResponse.json({ places: await placesOf(b) });
    const list = (cols: string) => admin.from("finder_chats").select(cols).eq("business_id", b).order("updated_at", { ascending: false }).limit(150);
    // Before 20270112 nothing is pinned; before 20270110 there are no chats.
    const [first, settings, claude] = await Promise.all([list("id, title, updated_at, pinned"), settingsOf(b), claudeState(b).catch(() => null)]), { data } = first.error ? await list("id, title, updated_at") : first;
    return NextResponse.json({ settings, claude, chats: ((data || []) as unknown as { id: string; title: string; updated_at: string; pinned?: boolean }[]).map((c): ChatLine => ({ id: c.id, title: c.title, at: c.updated_at, ...(c.pinned ? { pinned: true } : {}) })) });
}

interface Body { business_id?: string; action?: string; id?: string; text?: string; item?: string; picture?: string; on?: boolean; settings?: unknown; claude?: ClaudeChange; site?: string; remove?: boolean; at?: string }
const NEW = "شغّل supabase/migrations/20270112_assistant.sql الأول.";

export async function POST(request: Request) {
    const x = await request.json().catch(() => null) as Body | null, b = x?.business_id, who = await allowed(b);
    if (who instanceof NextResponse || !x || !b) return who as NextResponse;
    const text = sound(String(x.text || "").trim().slice(0, 2000)), one = () => admin.from("finder_chats").update(x.action === "pin" ? { pinned: !!x.on } : { title: sound(text.slice(0, 80)) }).eq("business_id", b).eq("id", x.id!);

    if (x.action === "settings") {
        // What else is kept in the row (claude.ts) stays.
        const { data: was } = await admin.from("assistant_settings").select("settings").eq("business_id", b).maybeSingle();
        const settings = askSettingsOf(x.settings), { error } = await admin.from("assistant_settings").upsert({ business_id: b, settings: { ...(was?.settings as object | null), ...settings }, updated_by: who.email, updated_at: new Date().toISOString() });
        return error ? no(/assistant_settings|schema cache/i.test(error.message) ? NEW : error.message, 500) : NextResponse.json({ settings });
    }
    if (x.action === "claude") {
        const claude = await saveClaude(b, x.claude && typeof x.claude === "object" ? x.claude : {}, who.email);
        return "error" in claude ? no(/assistant_settings|schema cache/i.test(claude.error) ? NEW : claude.error, 409) : NextResponse.json({ claude });
    }
    if (x.action === "shop") {
        const site = String(x.site || "");
        try {
            const host = (x.remove ? hostOf(site) : await publicHost(site)).replace(/^www\./, ""), open = x.remove ? null : await shopOf(host).catch(() => null);
            const { error } = await admin.from("finder_shops").upsert({ business_id: b, site: host, named: !x.remove }, { onConflict: "business_id,site" });
            return error ? no(error.message, 500) : NextResponse.json({ places: await placesOf(b), ...(x.remove || open ? {} : { note: `${CLOSED}.` }) });
        } catch (e) { return no(e instanceof Error ? `${e.message}.` : "ده مش عنوان متجر."); }
    }
    if (x.action === "ask" ? text.length < 2 && !x.picture : !x.id) return no("اكتب اللي عايزه الأول.");
    if (x.action === "remove") {
        const { error } = await admin.from("finder_chats").delete().eq("business_id", b).eq("id", x.id);
        return error ? no(error.message, 500) : NextResponse.json({ ok: true });
    }
    if (x.action === "name" || x.action === "pin") {
        if (x.action === "name" && !text) return no("اكتب اسم للمحادثة.");
        const { error } = await one();
        return error ? no(/pinned/.test(error.message) ? NEW : error.message, 500) : NextResponse.json({ ok: true });
    }
    const r = x.action === "ask" ? await askIt(b, who.email, text, x.id, x.picture) : x.action === "again" ? await againIt(b, x.id!, text) : x.action === "go" ? await withClaude(b, "chat", () => goOn(b, x.id!)) : x.action === "stop" ? await stopIt(b, x.id!)
        : x.action === "try" ? await tryIt(b, x.id!, String(x.item || ""), who.email) : x.action === "ads" ? await adsIt(b, x.id!, String(x.at || ""), String(x.item || ""), who.email) : x.action === "media" ? await withClaude(b, "chat", () => mediaIt(b, x.id!, String(x.item || ""))) : { error: "طلب مش معروف." };
    return "error" in r ? no(r.error, 409) : NextResponse.json({ chat: r });
}
