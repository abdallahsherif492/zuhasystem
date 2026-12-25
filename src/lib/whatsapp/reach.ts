import { admin, graph, type WaAccount } from "@/lib/whatsapp/server";

/**
 * Meta lets a business write first to so many different people in any 24 hours, all its numbers together: 250 at the
 * start, 2,000 and up once it is verified or has written well to 2,000 people in a month. Past it messages fail, so a
 * bulk send looks here first and leaves room for the day's new orders and the couriers' messages.
 *
 * `used` counts everyone sent a template in the last 24 hours. Meta leaves out those who had written that day, so the
 * real number is a little lower.
 */
export interface Reach { tier: string | null; limit: number; used: number; error?: string }

/** «TIER_250», «TIER_2K», «TIER_UNLIMITED». An answer that cannot be read counts as the smallest. */
export function limitOf(tier: string | null): number {
    if (/UNLIMITED/i.test(tier || "")) return 1_000_000;
    const m = /TIER_(\d+)(K?)/i.exec(tier || "");
    return m ? Number(m[1]) * (m[2] ? 1_000 : 1) : 250;
}

/** The limit's name from the number, or else from its WhatsApp account; Meta's own words when neither says. */
async function tierOf(account: WaAccount): Promise<{ tier: string | null; error?: string }> {
    let error: string | undefined;
    for (const id of [account.phone_number_id, account.waba_id]) {
        const { body } = await graph(`${id}?fields=whatsapp_business_manager_messaging_limit`, account.token).catch(e => ({ body: { error: { message: String(e) } } }));
        if (typeof body?.whatsapp_business_manager_messaging_limit === "string") return { tier: body.whatsapp_business_manager_messaging_limit };
        error = body?.error?.message || "Meta did not say";
    }
    return { tier: null, error };
}

export async function reachOf(account: WaAccount): Promise<Reach> {
    const [meta, sent] = await Promise.all([
        tierOf(account),
        admin.from("whatsapp_messages").select("customer_phone").eq("business_id", account.business_id).eq("direction", "out").not("template_name", "is", null).neq("status", "failed")
            .gte("sent_at", new Date(Date.now() - 86_400_000).toISOString()).limit(1000),
    ]);
    const limit = limitOf(meta.tier);
    // Not read: as if everything were used, so nothing goes out on a guess.
    if (sent.error) return { ...meta, limit, used: limit, error: sent.error.message };
    return { ...meta, limit, used: new Set((sent.data || []).map(m => String(m.customer_phone).replace(/\D/g, "").slice(-10))).size };
}
