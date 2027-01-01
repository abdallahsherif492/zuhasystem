import { whatsappSettingsOf } from "@/lib/whatsapp/settings";

/** «منتجات جديدة» in businesses.theme_config.finder. Off until switched on. */
export interface FinderSettings {
    enabled: boolean;
    /** A WhatsApp message to the owners after a run that found something. */
    tell: boolean;
    /** The least rating worth a message. */
    tell_from: number;
    /** 2: after the ratings were set anew (1 January 2027). The 60 from before is 50 now. */
    scale: 2;
    /** Who gets it: the owners' numbers, one list with the couriers' alerts (whatsapp.supplier_feed.members). */
    members: { name: string; phone: string }[];
    /** The most the models may cost a day, in dollars: past it a run ends with what it has. */
    daily_cap: number;
}

export function finderSettingsOf(themeConfig: unknown): FinderSettings {
    const s = ((themeConfig as { finder?: Partial<FinderSettings> } | null | undefined)?.finder || {}) as Partial<FinderSettings>;
    const num = (v: unknown, fallback: number, min: number, max: number) => v !== null && v !== undefined && Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : fallback;
    return {
        enabled: !!s.enabled, tell: s.tell ?? true, tell_from: s.scale !== 2 && Number(s.tell_from) === 60 ? 50 : num(s.tell_from, 50, 30, 95), scale: 2, daily_cap: num(s.daily_cap, 0.15, 0.02, 1),
        members: cleanMembers(whatsappSettingsOf(themeConfig as Parameters<typeof whatsappSettingsOf>[0]).supplier_feed.members),
    };
}
export const cleanMembers = (list: unknown): FinderSettings["members"] => (Array.isArray(list) ? list : []).slice(0, 10).map(m => ({ name: String(m?.name || "").trim().slice(0, 40), phone: String(m?.phone || "").replace(/[^\d+]/g, "").slice(0, 16) })).filter(m => m.phone);
