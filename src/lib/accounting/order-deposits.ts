import { supabase } from "@/lib/supabase";

/**
 * The categories a deposit on an order is booked under in the treasury
 * (20260827_deposit_reconciliation.sql counts all of them): «orders_collection»
 * from the store queue and the chats, «Deposits» from the order page.
 */
export const DEPOSIT_CATEGORIES = ["orders_collection", "Deposits", "Deposit", "deposits", "deposit"];

/**
 * What the treasury already holds for this order's deposits, or null when it
 * cannot be read (then the caller asks, and the moderator decides).
 */
export async function bookedDeposits(businessId: string, orderId: string): Promise<number | null> {
    const { data, error } = await supabase.from("transactions").select("amount")
        .eq("business_id", businessId).eq("order_id", orderId).eq("type", "revenue").in("category", DEPOSIT_CATEGORIES);
    if (error) return null;
    return (data || []).reduce((s, t) => s + (Number(t.amount) || 0), 0);
}

/**
 * What of an order's paid amount is not in the treasury yet: the deposit
 * screens asked for the whole paid amount every time, so raising a deposit
 * (50 → the full price) or confirming an order again booked money twice.
 * When the treasury cannot be read, the whole amount (the moderator decides).
 */
export async function depositDue(businessId: string, orderId: string, paid: number): Promise<number> {
    const booked = await bookedDeposits(businessId, orderId);
    if (booked === null) return paid;
    return Math.max(0, Math.round((paid - booked) * 100) / 100);
}

/** The treasuries to choose from; the default one when none were set up. */
export async function treasuries(businessId: string): Promise<{ id: string; name: string }[]> {
    const { data } = await supabase.from("financial_accounts").select("id, name").eq("business_id", businessId).order("name");
    return data?.length ? data : [{ id: "default", name: "الخزينة الرئيسية" }];
}
