import { admin } from "@/lib/whatsapp/server";
import { askSettingsOf, type AskSettings } from "./ask-settings";

/** What this business wrote in the assistant's settings. Before 20270112 there is nothing: the defaults. */
export async function settingsOf(b: string): Promise<AskSettings> {
    const { data } = await admin.from("assistant_settings").select("settings").eq("business_id", b).maybeSingle();
    return askSettingsOf(data?.settings);
}
