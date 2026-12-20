import { NextResponse } from "next/server";
import { memberOf } from "@/lib/whatsapp/server";
import { testReply } from "@/lib/ai/sales-agent";
import { AI_MODELS, type SalesSettings } from "@/lib/ai/settings";

export const maxDuration = 60;

/**
 * «جرّب البائع»: the owner plays the customer; the AI answers with the
 * settings as typed. Nothing is sent to anyone and no order is made.
 * POST { business_id, conversation: [{ role, content }], settings }.
 */
export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; conversation?: { role: "user" | "assistant"; content: string }[]; settings?: Partial<SalesSettings> } | null;
    if (!body?.business_id || !Array.isArray(body.conversation) || !body.conversation.length) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(body.business_id);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const conversation = body.conversation.slice(-30).map(m => ({ role: m.role === "assistant" ? "assistant" as const : "user" as const, content: String(m.content || "").slice(0, 2000) }));
    const s = body.settings || {};
    const settings: Partial<SalesSettings> = {
        ...(typeof s.instructions === "string" ? { instructions: s.instructions.slice(0, 8000) } : {}),
        ...(typeof s.knowledge === "string" ? { knowledge: s.knowledge.slice(0, 12000) } : {}),
        ...(AI_MODELS.some(m => m.id === s.model) ? { model: s.model } : {}),
        ...(typeof s.can_create_orders === "boolean" ? { can_create_orders: s.can_create_orders } : {}),
    };
    return NextResponse.json(await testReply(body.business_id, conversation, settings));
}
