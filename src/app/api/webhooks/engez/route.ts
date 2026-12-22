import { NextResponse } from "next/server";
import { timingSafeEqual, createHash } from "crypto";
import { admin } from "@/lib/whatsapp/server";
import { ENGEZ_WEBHOOK_HEADER, engezOf } from "@/lib/shipping/engez";
import { applyEngezEvent, type EngezEvent } from "@/lib/shipping/engez-webhook";

/**
 * Engez posts here every time a shipment changes status, with the key set in
 * its webhook settings. 503 when the database does not answer, so a status is
 * not taken as received and lost.
 */
export const maxDuration = 30;

const hash = (s: string) => createHash("sha256").update(s).digest();

export async function GET() {
    return NextResponse.json({ ok: true });
}

export async function POST(req: Request) {
    const businessId = new URL(req.url).searchParams.get("business") || "";
    if (!/^[0-9a-f-]{36}$/i.test(businessId)) return NextResponse.json({ error: "business missing" }, { status: 400 });

    const { data: biz, error } = await admin.from("businesses").select("theme_config").eq("id", businessId).maybeSingle();
    if (error) return NextResponse.json({ error: "database unavailable, send again" }, { status: 503 });
    const config = engezOf(biz?.theme_config);
    const key = req.headers.get(ENGEZ_WEBHOOK_HEADER) || "";
    if (!config?.enabled || !config.webhookKey || !timingSafeEqual(hash(key), hash(config.webhookKey))) {
        return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    let body: EngezEvent;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "invalid JSON" }, { status: 400 }); }
    // Their settings page may try the address with an empty call.
    if (!body || typeof body !== "object" || (!body.waybill && !body.order_id)) return NextResponse.json({ ok: true, ignored: true });

    try {
        return NextResponse.json({ ok: true, ...(await applyEngezEvent(businessId, config, body)) });
    } catch (e) {
        console.error("engez webhook", e);
        return NextResponse.json({ error: "not saved, send again" }, { status: 503 });
    }
}
