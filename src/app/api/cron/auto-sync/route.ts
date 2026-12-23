import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { previewShippingSyncAction, previewBostaShippingSyncAction, applyShippingUpdatesAction, previewGenericShippingSyncAction, previewTurboShippingSyncAction } from '@/app/(dashboard)/orders/sync-actions';
import { processOrderForVrobo } from '@/lib/vrobo/api';
import { logIntegrationActivity } from '@/lib/logs/integration-logger';
import { resolveCronCaller } from './cron-auth';
import { purgeOldRequestMedia } from '@/lib/requests/server';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://telkkknuygjejmqcvyev.supabase.co";
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const supabase = createClient(supabaseUrl, supabaseKey);

export const maxDuration = 300; // Allow Vercel functions to run up to 5 minutes

// Scheduling note: vercel.json runs this once a day, because the Hobby plan
// rejects any cron more frequent than daily — and rejects the whole deployment
// with it, not just the cron. For a real interval, drive this endpoint from an
// off-platform scheduler with `Authorization: Bearer $CRON_SECRET`, or upgrade
// the plan and shorten the schedule. AutoSyncProvider still triggers it from
// the browser while someone has the dashboard open.

/**
 * Minutes between two syncs of one integration: what the business set, but
 * never under 30. A sync takes seconds of paid function time, and set to 1
 * or 2 minutes every ping from an open dashboard ran a full one (about a
 * quarter of the site's compute, Nov 2026); courier statuses move in hours.
 */
const MIN_SYNC_MINUTES = 30;
const syncEvery = (set: unknown, fallback: number) => Math.max(MIN_SYNC_MINUTES, Number(set) || fallback);

/** Businesses processed per run, kept low so the function cannot time out. */
const MAX_BUSINESSES_PER_RUN = 2;

/**
 * The oldest lastSyncAt across a business's integrations, used to process the
 * most neglected tenant first. Without this the per-run cap always consumed
 * the same arbitrary first businesses and the rest were never synced at all.
 */
function stalenessOf(themeConfig: any): number {
    const integrations = themeConfig?.integrations || {};
    const stamps: number[] = [];

    const collect = (cfg: any) => {
        if (!cfg?.enabled || !cfg?.autoSync) return;
        stamps.push(cfg.lastSyncAt ? new Date(cfg.lastSyncAt).getTime() : 0);
    };

    ["telegraph", "bosta", "jt", "aramex", "filtareeq", "turbo"].forEach((k) => collect(integrations.shipping?.[k]));
    collect(integrations.tools?.vrobo);

    // No auto-sync enabled: sort last, there is nothing to do.
    return stamps.length === 0 ? Number.MAX_SAFE_INTEGER : Math.min(...stamps);
}

/**
 * Only the time of the sync is written. It was the whole settings, as they
 * were read before the sync, over anything saved while it ran.
 */
async function stampSynced(businessId: string, synced: [group: string, key: string][], at: Date) {
    for (const [group, key] of synced) {
        const { error } = await supabase.rpc("integration_synced", { p_business: businessId, p_group: group, p_key: key, p_at: at.toISOString() });
        if (!error) continue;
        if (error.code !== "PGRST202") { console.error("[Auto-Sync] sync time not saved", businessId, key, error.message); continue; }
        // Before 20261226: onto the settings as they are now.
        const { data } = await supabase.from("businesses").select("theme_config").eq("id", businessId).single();
        const t = data?.theme_config as any;
        if (!t?.integrations?.[group]?.[key]) continue;
        t.integrations[group][key].lastSyncAt = at.toISOString();
        await supabase.from("businesses").update({ theme_config: t }).eq("id", businessId);
    }
}

export async function GET(request: Request) {
    try {
        // This endpoint spends tenants' courier credentials, so it is never
        // open. The scheduler may sweep everyone; a signed-in user may only
        // trigger their own businesses.
        const caller = await resolveCronCaller(request);
        if (caller.kind === "denied") {
            return NextResponse.json({ success: false, error: caller.reason }, { status: 401 });
        }

        // Only the integrations, and only of businesses with an auto-sync on:
        // every one's whole settings were read on every ping.
        const on = (path: string) => `theme_config->integrations->${path}->>autoSync.eq.true`;
        let query = supabase.from('businesses')
            .select('id, shipping:theme_config->integrations->shipping, tools:theme_config->integrations->tools')
            .or([...["telegraph", "bosta", "jt", "aramex", "filtareeq", "turbo"].map(k => on(`shipping->${k}`)), on("tools->vrobo")].join(","));
        if (caller.kind === "user") {
            query = query.in('id', caller.businessIds);
        }

        const { data: rows, error } = await query;

        if (error) throw error;
        const allBusinesses = rows?.map(b => ({ id: b.id as string, theme_config: { integrations: { shipping: b.shipping as any, tools: b.tools as any } } }));
        if (!allBusinesses) return NextResponse.json({ success: true, message: "No businesses found." });

        // Most-neglected first, so the per-run cap rotates fairly.
        const businesses = [...allBusinesses].sort(
            (a, b) => stalenessOf(a.theme_config) - stalenessOf(b.theme_config)
        );

        let syncedBusinessesCount = 0;
        const now = new Date();

        for (const business of businesses) {
            const synced: [group: string, key: string][] = [];
            const integrations: any = business.theme_config.integrations;

            // 1. Telegraph Auto-Sync
            const telegraphConfig = integrations.shipping?.telegraph;
            if (telegraphConfig?.enabled && telegraphConfig?.autoSync) {
                const lastSyncStr = telegraphConfig.lastSyncAt;
                const lastSync = lastSyncStr ? new Date(lastSyncStr) : new Date(0);
                const intervalMinutes = syncEvery(telegraphConfig.autoSyncIntervalMinutes, 15);
                
                const minutesSinceLastSync = (now.getTime() - lastSync.getTime()) / (1000 * 60);

                if (minutesSinceLastSync >= intervalMinutes) {
                    console.log(`[Auto-Sync] Running Telegraph sync for business: ${business.id}`);
                    try {
                        const { updates, error: syncError } = await previewShippingSyncAction(business.id);
                        if (!syncError && updates && updates.length > 0) {
                            await applyShippingUpdatesAction(updates, business.id, telegraphConfig.shippingCompanyId);
                            logIntegrationActivity(business.id, "Auto-Sync", "info", `Auto-Synced Telegraph: Found ${updates.length} updates.`, { results: updates });
                        }
                    } catch (e: any) {
                        console.error(`[Auto-Sync] Error in Telegraph sync for ${business.id}:`, e);
                        logIntegrationActivity(business.id, "Auto-Sync", "error", `Telegraph Auto-Sync Error: ${e.message}`);
                    }

                    synced.push(["shipping", "telegraph"]);
                }
            }

            // 2. Bosta Auto-Sync
            const bostaConfig = integrations.shipping?.bosta;
            if (bostaConfig?.enabled && bostaConfig?.autoSync) {
                const lastSyncStr = bostaConfig.lastSyncAt;
                const lastSync = lastSyncStr ? new Date(lastSyncStr) : new Date(0);
                const intervalMinutes = syncEvery(bostaConfig.autoSyncIntervalMinutes, 15);
                
                const minutesSinceLastSync = (now.getTime() - lastSync.getTime()) / (1000 * 60);

                if (minutesSinceLastSync >= intervalMinutes) {
                    console.log(`[Auto-Sync] Running Bosta sync for business: ${business.id}`);
                    try {
                        const { updates, error: syncError } = await previewBostaShippingSyncAction(business.id);
                        if (!syncError && updates && updates.length > 0) {
                            await applyShippingUpdatesAction(updates, business.id, bostaConfig.shippingCompanyId);
                            logIntegrationActivity(business.id, "Auto-Sync", "info", `Auto-Synced Bosta: Found ${updates.length} updates.`, { results: updates });
                        }
                    } catch (e: any) {
                        console.error(`[Auto-Sync] Error in Bosta sync for ${business.id}:`, e);
                        logIntegrationActivity(business.id, "Auto-Sync", "error", `Bosta Auto-Sync Error: ${e.message}`);
                    }

                    synced.push(["shipping", "bosta"]);
                }
            }

            const runGenericSync = async (providerKey: "jt" | "aramex" | "filtareeq", providerName: string) => {
                const config = integrations.shipping?.[providerKey];
                if (config?.enabled && config?.autoSync) {
                    const lastSyncStr = config.lastSyncAt;
                    const lastSync = lastSyncStr ? new Date(lastSyncStr) : new Date(0);
                    const intervalMinutes = syncEvery(config.autoSyncIntervalMinutes, 15);
                    
                    const minutesSinceLastSync = (now.getTime() - lastSync.getTime()) / (1000 * 60);

                    if (minutesSinceLastSync >= intervalMinutes) {
                        console.log(`[Auto-Sync] Running ${providerName} sync for business: ${business.id}`);
                        try {
                            const { updates, error: syncError } = await previewGenericShippingSyncAction(business.id, providerKey);
                            if (!syncError && updates && updates.length > 0) {
                                await applyShippingUpdatesAction(updates, business.id, config.shippingCompanyId);
                                logIntegrationActivity(business.id, "Auto-Sync", "info", `Auto-Synced ${providerName}: Found ${updates.length} updates.`, { results: updates });
                            }
                        } catch (e: any) {
                            console.error(`[Auto-Sync] Error in ${providerName} sync for ${business.id}:`, e);
                            logIntegrationActivity(business.id, "Auto-Sync", "error", `${providerName} Auto-Sync Error: ${e.message}`);
                        }

                        synced.push(["shipping", providerKey]);
                    }
                }
            };

            await runGenericSync("jt", "J&T");
            await runGenericSync("aramex", "Aramex");
            await runGenericSync("filtareeq", "Filtareeq");

            // Turbo: the shipments sent to it from here, by its shipment code.
            const turboConfig = integrations.shipping?.turbo;
            if (turboConfig?.enabled && turboConfig?.autoSync) {
                const lastSync = turboConfig.lastSyncAt ? new Date(turboConfig.lastSyncAt) : new Date(0);
                if ((now.getTime() - lastSync.getTime()) / 60000 >= syncEvery(turboConfig.autoSyncIntervalMinutes, 15)) {
                    try {
                        const { updates, error: syncError } = await previewTurboShippingSyncAction(business.id);
                        if (!syncError && updates && updates.length > 0) {
                            await applyShippingUpdatesAction(updates, business.id, turboConfig.shippingCompanyId);
                            logIntegrationActivity(business.id, "Auto-Sync", "info", `Auto-Synced Turbo: Found ${updates.length} updates.`, { results: updates });
                        }
                    } catch (e: any) {
                        console.error(`[Auto-Sync] Error in Turbo sync for ${business.id}:`, e);
                        logIntegrationActivity(business.id, "Auto-Sync", "error", `Turbo Auto-Sync Error: ${e.message}`);
                    }
                    synced.push(["shipping", "turbo"]);
                }
            }


            // 3. VROBO Auto-Sync (retry logic for problematic orders)
            const vroboConfig = integrations.tools?.vrobo;
            if (vroboConfig?.enabled && vroboConfig?.autoSync) {
                const lastSyncStr = vroboConfig.lastSyncAt;
                const lastSync = lastSyncStr ? new Date(lastSyncStr) : new Date(0);
                const intervalMinutes = syncEvery(vroboConfig.autoSyncIntervalMinutes, 60);
                
                const minutesSinceLastSync = (now.getTime() - lastSync.getTime()) / (1000 * 60);

                if (minutesSinceLastSync >= intervalMinutes) {
                    console.log(`[Auto-Sync] Running VROBO sync for business: ${business.id}`);
                    try {
                        // Find orders that are Returning or Hold To redeliver but not yet synced to VROBO
                        const { data: problematicOrders } = await supabase
                            .from('orders')
                            .select('id')
                            .eq('business_id', business.id)
                            .in('status', ['Returning', 'Hold To redeliver'])
                            .eq('vrobo_synced', false)
                            .limit(50); // process batches

                        if (problematicOrders && problematicOrders.length > 0) {
                            for (const o of problematicOrders) {
                                await processOrderForVrobo(o.id);
                            }
                            logIntegrationActivity(business.id, "Auto-Sync", "info", `Auto-Synced VROBO: Processed ${problematicOrders.length} problematic orders.`);
                        }
                    } catch (e: any) {
                        console.error(`[Auto-Sync] Error in VROBO sync for ${business.id}:`, e);
                        logIntegrationActivity(business.id, "Auto-Sync", "error", `VROBO Auto-Sync Error: ${e.message}`);
                    }

                    synced.push(["tools", "vrobo"]);
                }
            }

            // When each sync ran, written alone (integration_synced, 20261226).
            if (synced.length) {
                await stampSynced(business.id, synced, now);
                syncedBusinessesCount++;

                // Bounded per run so the function cannot time out. Safe to cut
                // short because the list is ordered most-neglected first, so
                // whoever is skipped now leads the next run.
                if (syncedBusinessesCount >= MAX_BUSINESSES_PER_RUN) {
                    console.log(`[Auto-Sync] Hit the ${MAX_BUSINESSES_PER_RUN}-business cap for this run.`);
                    break;
                }
            }
        }

        // Once a day (the scheduler's run): pictures and videos of return/exchange
        // requests closed more than 60 days ago leave storage (1 GB on the free plan).
        if (caller.kind === "scheduler") {
            await purgeOldRequestMedia().catch(e => console.error("[Auto-Sync] request media purge:", e));
        }

        return NextResponse.json({
            success: true,
            scope: caller.kind === "scheduler" ? "all" : "own",
            message: `Auto-sync completed. Processed ${syncedBusinessesCount} businesses.`
        });

    } catch (err: any) {
        console.error("Auto-sync error:", err);
        return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
}
