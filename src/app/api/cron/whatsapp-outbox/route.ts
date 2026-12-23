import { sendSupplierFeeds, type FeedResult } from "@/lib/whatsapp/supplier-feed";
import { NextResponse } from "next/server";
import { resolveCronCaller } from "../auto-sync/cron-auth";
import { admin } from "@/lib/whatsapp/server";
import { processOutbox } from "@/lib/whatsapp/outbox";
import { runTimedFlows } from "@/lib/whatsapp/flows";
import { runPrepayTimers } from "@/lib/whatsapp/prepay";
import { answerMissedTaps } from "@/lib/whatsapp/upsell";
import { cancelSilentLastChance } from "@/lib/whatsapp/silent-cancel";
import { sendDueShiftStarts } from "@/lib/whatsapp/team-alerts";
import { sendWorkloadAlerts, type WorkloadResult } from "@/lib/whatsapp/workload-alerts";
import { warmProductPictures } from "@/lib/whatsapp/media-cache";
import { runSalesReplies } from "@/lib/ai/sales-agent";
import { runCourierWatch } from "@/lib/shipping/courier-watch";

/**
 * Sends the queued WhatsApp messages (lib/whatsapp/outbox.ts).
 * GET: the hourly run (netlify/functions/whatsapp-outbox.mjs), which also
 * runs the «مردش بعد N ساعة» rules.
 * POST: the database, the moment a message is queued (20261126); it signs
 * with the key kept in app_hooks, which only the server can read.
 */

export const maxDuration = 60;

export async function GET(request: Request) {
    const caller = await resolveCronCaller(request);
    if (caller.kind !== "scheduler") return NextResponse.json({ error: "scheduler only" }, { status: 401 });
    const r = await processOutbox();
    // The rules «العميل مردش بعد N ساعة» (hourly is enough for hours).
    try { await runTimedFlows(); } catch (e) { console.error("whatsapp timed rules", e); }
    try { await runPrepayTimers(); } catch (e) { console.error("whatsapp prepay timers", e); }
    // Offer buttons tapped but not answered (lib/whatsapp/upsell.ts).
    let taps: string[] = [];
    try { taps = await answerMissedTaps(); } catch (e) { console.error("whatsapp missed taps", e); }
    // «آخر فرصة» orders that never answered on WhatsApp (lib/whatsapp/silent-cancel.ts).
    let silent: { business: string; cancelled: string[] }[] = [];
    try { silent = await cancelSilentLastChance(); } catch (e) { console.error("whatsapp silent cancel", e); }
    // The day's «جاهز» message to the shipping team whose shift just started.
    let starts: string[] = [];
    try { starts = await sendDueShiftStarts(); } catch (e) { console.error("whatsapp team starts", e); }
    // «تنبيهات ضغط الشغل»: late work, to the moderators on shift, a few times a day at most.
    let workload: WorkloadResult[] = [];
    try { workload = await sendWorkloadAlerts(); } catch (e) { console.error("whatsapp workload alerts", e); }
    // New products' pictures (and ones near Meta's 30 days) uploaded ahead, a few an hour.
    let warmed = 0;
    try { warmed = await warmProductPictures(8); } catch (e) { console.error("whatsapp media warm-up", e); }
    // «منتجات الموردين» left from a run (a closed window, or Meta refusing): sent when they can be.
    let feed: FeedResult[] = [];
    try { feed = await sendSupplierFeeds(); } catch (e) { console.error("whatsapp supplier feed", e); }
    return NextResponse.json({ ...r, taps, silent, starts, workload, warmed, feed }, { status: r.ok ? 200 : 500 });
}

let hookKey: { at: number; secret: string } | null = null;
/** The key the database signs with, kept 10 minutes on this server (a key that does not match is checked against a fresh read). */
async function hookKeyIs(key: string): Promise<boolean> {
    if (hookKey && Date.now() - hookKey.at < 600_000 && hookKey.secret === key) return true;
    const { data } = await admin.from("app_hooks").select("secret").eq("name", "whatsapp_outbox").maybeSingle();
    hookKey = data?.secret ? { at: Date.now(), secret: data.secret } : null;
    return !!data?.secret && data.secret === key;
}

export async function POST(request: Request) {
    const key = request.headers.get("x-hook-key");
    if (!key) return NextResponse.json({ error: "no key" }, { status: 401 });
    if (!(await hookKeyIs(key))) return NextResponse.json({ error: "bad key" }, { status: 401 });
    // The supplier products' task finished a run (supplier_feed insert, 20261207).
    const body = await request.json().catch(() => null) as { supplier_feed?: boolean; ai_sales?: boolean; courier_watch?: boolean } | null;
    if (body?.supplier_feed) return NextResponse.json({ feed: await sendSupplierFeeds() });
    // A chat nobody answered for the AI's delay (ai_sales_tick, 20261220): «البائع الذكي».
    if (body?.ai_sales) return NextResponse.json({ ai: await runSalesReplies() });
    // Telegraf's «لم يتم التسليم» / «مؤجل» / «مرتجع» lists, every 3 minutes (courier_watch_tick, 20261221).
    if (body?.courier_watch) return NextResponse.json({ courier: await runCourierWatch() });
    const r = await processOutbox();
    return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
