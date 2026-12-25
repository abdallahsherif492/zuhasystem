import { supabase } from "@/lib/supabase";
import { deliveryTimes, whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";

/** What differs between the settings as they were read and as they are now. */
const changesOf = (was: WhatsAppSettings, now: WhatsAppSettings) =>
    Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k as keyof WhatsAppSettings]))) as Partial<WhatsAppSettings>;
export const settingsMoved = (was: WhatsAppSettings, now: WhatsAppSettings) => Object.keys(changesOf(was, now)).length > 0;

/**
 * Saves the WhatsApp settings (Settings → WhatsApp, and «خريطة التأكيد»: the same ones). Only what was changed is
 * written, over the business's settings as they are now, so what somebody changed on the other page meanwhile stays. The
 * whole column is written back, so a read that fails stops here. Null: not saved (owners and admins only).
 */
export async function saveWhatsAppSettings(businessId: string, was: WhatsAppSettings, next: WhatsAppSettings): Promise<WhatsAppSettings | null> {
    const clean = { ...next, confirm_steps: { ...next.confirm_steps, times: deliveryTimes(next.confirm_steps.times) } }, changed = changesOf(was, clean);
    const { data: fresh, error: unread } = await supabase.from("businesses").select("theme_config").eq("id", businessId).single();
    if (unread) return null;
    const theme_config = { ...(fresh.theme_config || {}), whatsapp: { ...(fresh.theme_config?.whatsapp || {}), ...changed } };
    const { data, error } = await supabase.from("businesses").update({ theme_config }).eq("id", businessId).select("id");
    if (error || !data?.length) return null;
    return whatsappSettingsOf(theme_config);
}
export const NOT_SAVED = "ما اتحفظش. الأونر أو الأدمن بس اللي يقدر يغيّر الإعدادات.";
