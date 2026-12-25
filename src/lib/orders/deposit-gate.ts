import { supabase } from "@/lib/supabase";
import type { DepositNeed } from "@/lib/whatsapp/settings";

/**
 * The deposit some orders need before anyone confirms them (Settings → WhatsApp → «لازم ديبوزت»). The database works
 * it out (deposit_needs, 20261229) and refuses the confirmation of an order nothing was paid on
 * (trg_block_unpaid_deposit, 20270105: whatever they sent is enough); this is how the pages know beforehand, and how
 * they read the refusal.
 */
export interface OrderDeposit extends DepositNeed { paid?: number; waived_by?: string | null }

/** The orders that need one, of those asked about. Empty when the rule is off, or before the migration. */
export async function depositNeeds(businessId: string, orderIds: string[]): Promise<Map<string, OrderDeposit>> {
    const out = new Map<string, OrderDeposit>();
    for (let i = 0; i < orderIds.length; i += 200) {
        const { data } = await supabase.rpc("deposit_needs", { p_business: businessId, p_orders: orderIds.slice(i, i + 200) });
        for (const [id, need] of Object.entries((data || {}) as Record<string, OrderDeposit>)) out.set(id, need);
    }
    return out;
}

/** What is to be paid before the order can be confirmed; 0: nothing in the way. Money on the order, less than was asked for too, is the deposit. */
export function depositMissing(need: OrderDeposit | null | undefined, paidNow?: number | null): number {
    if (!need || need.waived_by || Math.max(Number(need.paid) || 0, Number(paidNow) || 0) > 0) return 0;
    return Math.round(need.amount);
}

/** The need, out of the database's refusal to confirm; null for any other error. */
export function refusedForDeposit(error: unknown): OrderDeposit | null {
    const e = error as { hint?: string; details?: string } | null;
    if (e?.hint !== "deposit_needed") return null;
    try { return JSON.parse(e.details || "") as OrderDeposit; } catch { return null; }
}

const code = (ref: string | null) => (ref ? ` (#${ref})` : "");
/** Why, for the team. */
export function depositWhy(n: DepositNeed): string {
    if (n.reason === "low_rate") return "استلامه ضعيف على ايزي أوردر";
    if (n.reason === "moderate_rate") return "استلامه متوسط على ايزي أوردر";
    if (n.reason === "total") return n.over ? `الأوردر أكتر من ${n.over} جنيه` : "قيمة الأوردر كبيرة";
    if (n.reason === "returned") return `رجّع أوردر قبل كده${code(n.ref)}`;
    if (n.reason === "returning") return `عنده أوردر راجع دلوقتي${code(n.ref)}`;
    return `عنده أوردر${code(n.ref)} في الشحن${n.days ? ` من ${n.days} أيام` : " بقاله كام يوم"} ولسه ما استلمهوش`;
}

/** An owner or admin takes it on themselves: the order can be confirmed without the deposit. */
export async function waiveDeposit(orderId: string): Promise<string | null> {
    const { error } = await supabase.rpc("waive_deposit", { p_order: orderId });
    return error ? error.message || "ماتسجلش، جرّب تاني." : null;
}
export const mayWaive = (role: string | null | undefined) => ["owner", "admin", "platform admin", "super admin"].includes(String(role || "").trim().toLowerCase().replace(/_/g, " "));
