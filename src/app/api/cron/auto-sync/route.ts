import { NextResponse } from 'next/server';
import { resolveCronCaller } from './cron-auth';
import { runAutoSync } from '@/lib/shipping/auto-sync';

export const maxDuration = 60;

/**
 * The couriers' sync by hand: with CRON_SECRET for every business, or by a
 * signed-in member for their own. The database starts it by itself every half
 * hour (lib/shipping/auto-sync.ts), through the whatsapp-outbox hook.
 */
export async function GET(request: Request) {
    // It spends tenants' courier credentials, so it is never open.
    const caller = await resolveCronCaller(request);
    if (caller.kind === "denied") return NextResponse.json({ success: false, error: caller.reason }, { status: 401 });
    try {
        const synced = await runAutoSync(caller.kind === "user" ? caller.businessIds : null);
        return NextResponse.json({ success: true, scope: caller.kind === "scheduler" ? "all" : "own", message: `Auto-sync completed. Processed ${synced} businesses.` });
    } catch (err) {
        console.error("Auto-sync error:", err);
        return NextResponse.json({ success: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
    }
}
