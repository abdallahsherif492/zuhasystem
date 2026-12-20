/**
 * The AI's settings, kept in businesses.theme_config.ai and set from
 * Settings → «الذكاء الاصطناعي». Both parts start off: nothing calls the
 * model until the owner switches it on.
 */
export interface AiSettings {
    /** When a customer confirms on WhatsApp, the address and governorate are read by the AI (lib/ai/address-check.ts). */
    address_check: boolean;
    /** The model for the address check: short, cheap calls. */
    check_model: string;
    /** When the chosen model fails or is too slow (free ones often are): this one answers instead; "" = none (the moderator takes it). */
    fallback_model: string;
    sales: SalesSettings;
}

export interface SalesSettings {
    /** The WhatsApp salesperson (lib/ai/sales-agent.ts). */
    enabled: boolean;
    model: string;
    /** The owner's instructions: tone, what to push, what never to say. */
    instructions: string;
    /** What it should know beyond the catalogue: policies, delivery times, answers to common questions. */
    knowledge: string;
    /** It answers a chat only when nobody answered the customer for this many minutes. */
    delay_minutes: number;
    /** After a moderator writes in a chat, the AI stays out of it this many hours. */
    moderator_pause_hours: number;
    /** At most this many AI replies a chat a day; past it the chat waits for a moderator. */
    max_replies_per_day: number;
    /** It may create orders (confirmed in the chat) by itself. */
    can_create_orders: boolean;
}

export const AI_MODELS: { id: string; label: string; free?: boolean }[] = [
    // Free: 1,000 requests a day on this account, slower, sometimes down, and
    // its providers may train on what is sent. Tested 20 Dec 2026: GLM sold and
    // read addresses as well as Haiku; Nemotron and Gemma failed or looped.
    { id: "z-ai/glm-5.3:free", label: "GLM 5.3: مجاني (أبطأ، وساعات بيقع)", free: true },
    { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5: سريع ورخيص جداً" },
    { id: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5: أذكى في البيع والكلام (أغلى ~20 مرة)" },
    { id: "google/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite: رخيص" },
    { id: "openai/gpt-5-mini", label: "GPT-5 mini: رخيص" },
];

export const AI_DEFAULTS: AiSettings = {
    address_check: false,
    check_model: "anthropic/claude-haiku-5.5",
    fallback_model: "anthropic/claude-haiku-5.5",
    sales: {
        enabled: false,
        model: "z-ai/glm-5.3:free",
        instructions: "",
        knowledge: "",
        delay_minutes: 10,
        moderator_pause_hours: 3,
        max_replies_per_day: 25,
        can_create_orders: true,
    },
};

/** Only the models offered in the settings: a typo or a costly model never runs. */
const allowed = (m: unknown, fallback: string) => AI_MODELS.some(x => x.id === m) ? String(m) : fallback;

export function aiSettingsOf(themeConfig: unknown): AiSettings {
    const saved = ((themeConfig as { ai?: Partial<AiSettings> } | null | undefined)?.ai || {}) as Partial<AiSettings>;
    const sales = { ...AI_DEFAULTS.sales, ...(saved.sales || {}) };
    return {
        ...AI_DEFAULTS,
        ...saved,
        check_model: allowed(saved.check_model, AI_DEFAULTS.check_model),
        fallback_model: saved.fallback_model === "" ? "" : allowed(saved.fallback_model, AI_DEFAULTS.fallback_model),
        sales: {
            ...sales,
            model: allowed(sales.model, AI_DEFAULTS.sales.model),
            delay_minutes: Math.max(1, Number(sales.delay_minutes) || AI_DEFAULTS.sales.delay_minutes),
            moderator_pause_hours: Math.max(0, Number(sales.moderator_pause_hours) || 0),
            max_replies_per_day: Math.max(1, Number(sales.max_replies_per_day) || AI_DEFAULTS.sales.max_replies_per_day),
        },
    };
}

export const isFreeModel = (id: string) => !!AI_MODELS.find(m => m.id === id)?.free;
