import { supabase } from "@/lib/supabase";

/**
 * The business's settings as they are now, read just before they are written back. They are one JSON column shared by
 * every settings page (integrations, WhatsApp, the waybill…): written from the copy a page was opened with, they would
 * bring back what somebody has changed since. A read that fails throws: writing over nothing would lose all of them.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- as untyped as the column itself
export async function themeConfigNow(businessId: string): Promise<Record<string, any>> {
    const { data, error } = await supabase.from("businesses").select("theme_config").eq("id", businessId).single();
    if (error) throw error;
    return data.theme_config || {};
}
