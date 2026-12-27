import { NextResponse } from "next/server";
import { askIt, chatOf, goOn, stopIt, tryIt } from "@/lib/finder/ask-run";
import { allowed, no } from "@/lib/finder/gate";
import type { ChatLine } from "@/lib/finder/talk";
import { admin } from "@/lib/whatsapp/server";

/**
 * «اسأل», in «منتجات جديدة»: the owner writes, the system searches and answers (lib/finder/ask-run.ts). Owners and admins.
 * GET  ?business_id=            the last chats    &id=  one of them
 * POST { business_id, action: "ask", text, id? } | { action: "go" | "stop" | "remove", id } | { action: "try", id, item }
 */
export const maxDuration = 60;

export async function GET(request: Request) {
    const q = new URL(request.url).searchParams, b = q.get("business_id"), id = q.get("id"), who = await allowed(b);
    if (who instanceof NextResponse || !b) return who as NextResponse;
    if (id) {
        const { data } = await admin.from("finder_chats").select("id, title, updated_at, state, turns").eq("business_id", b).eq("id", id).maybeSingle();
        return data ? NextResponse.json({ chat: chatOf(data as Parameters<typeof chatOf>[0]) }) : no("المحادثة دي مش موجودة.", 404);
    }
    const { data, error } = await admin.from("finder_chats").select("id, title, updated_at").eq("business_id", b).order("updated_at", { ascending: false }).limit(30);
    // Before 20270110 there are none.
    return NextResponse.json({ chats: error ? [] : data.map((c): ChatLine => ({ id: c.id, title: c.title, at: c.updated_at })) });
}

export async function POST(request: Request) {
    const x = await request.json().catch(() => null) as { business_id?: string; action?: string; id?: string; text?: string; item?: string } | null, b = x?.business_id, who = await allowed(b);
    if (who instanceof NextResponse || !x || !b) return who as NextResponse;
    if (x.action === "remove") {
        if (!x.id) return no("بيانات ناقصة.");
        const { error } = await admin.from("finder_chats").delete().eq("business_id", b).eq("id", x.id);
        return error ? no(error.message, 500) : NextResponse.json({ ok: true });
    }
    const text = String(x.text || "").trim().slice(0, 1000);
    if (x.action === "ask" ? text.length < 2 : !x.id) return no("اكتب اللي عايزه الأول.");
    const r = x.action === "ask" ? await askIt(b, who.email, text, x.id) : x.action === "go" ? await goOn(b, x.id!) : x.action === "stop" ? await stopIt(b, x.id!) : x.action === "try" ? await tryIt(b, x.id!, String(x.item || ""), who.email) : { error: "طلب مش معروف." };
    return "error" in r ? no(r.error, 409) : NextResponse.json({ chat: r });
}
