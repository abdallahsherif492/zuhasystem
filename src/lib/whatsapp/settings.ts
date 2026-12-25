import type { LossKind } from "@/lib/shipping/losses";
import type { Flow, FlowCondition } from "@/lib/whatsapp/flow-types";
import type { MessageCase, SavedTemplate } from "@/lib/whatsapp/template-fields";
/**
 * WhatsApp settings, kept in businesses.theme_config.whatsapp and set from
 * Settings → WhatsApp. Defaults are what the owner asked for.
 */
export interface WhatsAppSettings {
    /** A customer's «تأكيد» confirms the order when nothing needs a person. */
    auto_confirm: boolean;
    /** …except the orders these describe (none: no exceptions).*/
    auto_confirm_rule: OrderRule;
    /** A customer's «إلغاء الطلب» cancels the order at once (else it waits for a moderator); except these. */
    auto_cancel: boolean;
    auto_cancel_rule: OrderRule;
    /** «آخر فرصة» orders that never answered the confirmation on WhatsApp are cancelled, this many hours after it (lib/whatsapp/silent-cancel.ts). */
    auto_cancel_silent: boolean;
    auto_cancel_silent_hours: number;
    deposit_amount: number;
    deposit_instapay: string;
    deposit_wallet: string;
    /** An address with fewer words than this is asked to be completed (only where «راجع العنوان» is off). */
    min_address_words: number;
    /**
     * «راجع العنوان»: read by rules, no AI (lib/orders/address.ts), before the first message goes out. One that is
     * not good enough to deliver to is asked for in that message. The area and a way to the door (a building with its
     * floor and apartment, or a landmark) are always needed; these say what else is.
     */
    address_check: { enabled: boolean; street: boolean; floor: boolean; apartment: boolean };
    /** «التأكيد على 3 مراحل» (lib/whatsapp/confirm-flow.ts): the order, then the address and number, then the delivery time. */
    confirm_steps: {
        enabled: boolean; times: string[];
        /** Never answered: one reminder of the open question after `remind_hours`. Stopped half way: after `nudge_hours`. */
        remind_hours: number; nudge_hours: number;
        /** «هيوصل إمتى؟»: Cairo and Giza, and everywhere else, as the customer is told. */
        days: { near: string; far: string };
    };
    /**
     * «العميل عايز يلغي» (lib/whatsapp/cancel-flow.ts). `ask_first`: «تحب نلغي الطلب؟» even when they said it plainly.
     * `warehouse`: who takes the paper of a Processing order out; no number: a moderator does.
     */
    cancel_flow: { ask_first: boolean; warehouse: { name: string; phone: string } };
    /** «الأوردرات المكررة» (lib/whatsapp/twins.ts): a customer with two orders is asked to merge, cancel one or both, before anything else. */
    duplicates: { enabled: boolean };
    /**
     * «لازم ديبوزت بقيمة الشحن» before confirming: customers EasyOrders rates low, or with an order that came back, is
     * coming back, or has been on the road for `road_days` or more (0: not asked). Worked out in the database
     * (deposit_need, 20261229), which also stops anyone confirming such an order before the deposit is on it.
     */
    deposit_rule: DepositRule;
    /** Sent on their own, per event (whatsapp_outbox, 20261125). */
    events: Record<OrderEvent, boolean>;
    /** «الأتمتة»: rules (lib/whatsapp/flow-types.ts). */
    flows: Flow[];
    /** After confirming: one product often bought with the order, with its photo, at a discount (lib/whatsapp/upsell.ts). */
    upsell: { enabled: boolean; discount_percent: number; count: number; cheap_max: number; offer_hours: number };
    /** Templates made or edited from the settings: their text and which detail each {{n}} is. */
    templates: Record<string, SavedTemplate>;
    /** The template chosen for each automatic case; none: the system's own. */
    case_templates: Partial<Record<MessageCase, string>>;
    /** «فريق الشحن»: a customer's answers to a shipping message go to a moderator on shift, ready to forward to the courier (lib/whatsapp/team-alerts.ts). */
    team_alerts: { enabled: boolean; members: TeamMember[] };
    /** «تنبيهات ضغط الشغل»: a few WhatsApp messages a day to the moderators on shift when work piles up (lib/whatsapp/workload-alerts.ts). */
    workload_alerts: WorkloadAlerts;
    /**
     * What the couriers report (lib/shipping/loss-alerts.ts), and which cases. Dodged, or back unpaid: every moderator, and
     * the owners. `calls`: any other parcel with a problem, to the one on shift, who calls the customer.
     */
    courier_alerts: { enabled: boolean; owners: boolean; calls: boolean; kinds: Record<LossKind, boolean> };
    /** «منتجات الموردين»: new products from the suppliers' Telegram channels that pass Zuha's rules, to these numbers (lib/whatsapp/supplier-feed.ts). */
    supplier_feed: { enabled: boolean; members: { name: string; phone: string }[] };
    /** «ادفع دلوقتي بخصم»: the confirmation's second button (lib/whatsapp/prepay.ts); the screenshot is awaited this many hours. */
    prepay: { enabled: boolean; window_hours: number };
}

/**
 * The discount for paying ahead (InstaPay or a wallet). Fixed: it is written in
 * the confirmation template (order_confirm_v3) and its button, which Meta
 * approved as they are.
 */
export const PREPAY_PERCENT = 5;
/** The owner's rule since 22 Dec 2026 (no courier lets a parcel be opened first), said in every «طلبك اتأكد» message (auto-confirm.ts, prepay.ts). */
export const noInspection = (storePhone: string | null) =>
    `📦 غير مسموح بفتح الشحنة قبل الاستلام، حفاظًا على المنتج من التلف وعلى التغليف.\nوفي حالة وجود أي مشكلة برجاء التواصل معنا واتساب${storePhone ? ` على رقم ${storePhone}` : " هنا"}.`;

export interface WorkloadAlerts {
    enabled: boolean;
    /** At most this many a day, and this many hours apart at least. */
    max_per_day: number;
    gap_hours: number;
    /** Waiting orders older than this many hours, due a call: late. Sent when at least `min_late` are. */
    late_hours: number;
    min_late: number;
    /** Customers who wrote last and got no answer for this many minutes. Sent when at least `min_unanswered` did. */
    unanswered_minutes: number;
    min_unanswered: number;
}

/** A moderator who forwards shipping answers to the courier: their WhatsApp number, and whether they get them. */
export interface TeamMember { email: string; phone: string; on: boolean }

export type OrderEvent = "new_order" | "confirmed" | "shipped" | "hold" | "returning" | "delivered";
export const ORDER_EVENTS: { key: OrderEvent; label: string; template: string }[] = [
    { key: "new_order", label: "أوردر جديد من المتجر: رسالة التأكيد (بصورة المنتج)", template: "order_confirm_photo" },
    { key: "confirmed", label: "المودريتور أكد الأوردر", template: "order_confirmed" },
    { key: "shipped", label: "الأوردر اتشحن", template: "order_shipped" },
    { key: "hold", label: "المندوب ماقدرش يوصله (Hold to redeliver)", template: "delivery_failed" },
    { key: "returning", label: "الشحنة راجعة", template: "order_returning" },
    { key: "delivered", label: "الأوردر اتسلم", template: "order_delivered" },
];

/**
 * When the customer would like it delivered: the answers offered at the last step. Up to 3 are buttons (20
 * characters each), more are a list (24). These two halves are how the couriers' day really splits (10,126 Telegraf
 * deliveries: 39% between 10 and 3, 44% between 3 and 9); customers' own notes mostly ask for «بعد الساعة 3/4/5».
 */
export const DELIVERY_TIMES = ["من 10 الصبح لـ 3", "من 3 العصر لـ 9", "أي وقت مناسب"];

export interface DepositRule {
    enabled: boolean; low_rate: boolean; returned: boolean; returning: boolean; road_days: number; window_hours: number;
    /** EasyOrders rates them «moderate»: 40% of their orders came back (off unless switched on). */
    moderate_rate: boolean;
    /** An order of more than `total_over` pays `total_amount` ahead (0: not asked). Asked by the steps only: a moderator may still confirm without it. */
    total_over: number; total_amount: number;
}
/** What deposit_need answers for an order that needs one; «total» is worked out in depositNeed (confirm-core.ts). */
export interface DepositNeed {
    reason: "low_rate" | "moderate_rate" | "returned" | "returning" | "on_road" | "total"; amount: number; ref: string | null; days: number | null; over?: number;
    /** The number they were already told, by the system or by hand (20270105): not the price of the shipping. */
    told?: boolean;
}

export interface OrderRule { match: "all" | "any"; conditions: FlowCondition[] }

export const WHATSAPP_DEFAULTS: WhatsAppSettings = {
    auto_confirm: true,
    auto_confirm_rule: { match: "all", conditions: [] },
    auto_cancel: true,
    auto_cancel_rule: { match: "all", conditions: [] },
    auto_cancel_silent: true,
    auto_cancel_silent_hours: 24,
    deposit_amount: 50,
    deposit_instapay: "01011690491",
    deposit_wallet: "01100354568",
    min_address_words: 4,
    address_check: { enabled: false, street: true, floor: true, apartment: true },
    confirm_steps: { enabled: false, times: DELIVERY_TIMES, remind_hours: 4, nudge_hours: 3, days: { near: "من 3 لـ 5 أيام", far: "من 4 لـ 7 أيام" } },
    cancel_flow: { ask_first: false, warehouse: { name: "", phone: "" } },
    duplicates: { enabled: false },
    deposit_rule: { enabled: false, low_rate: true, returned: true, returning: true, road_days: 5, window_hours: 24, moderate_rate: false, total_over: 0, total_amount: 50 },
    events: { new_order: true, confirmed: true, shipped: true, hold: true, returning: true, delivered: true },
    flows: [],
    upsell: { enabled: true, discount_percent: 10, count: 6, cheap_max: 150, offer_hours: 2 },
    templates: {},
    case_templates: {},
    team_alerts: { enabled: false, members: [] },
    workload_alerts: { enabled: false, max_per_day: 5, gap_hours: 2, late_hours: 2, min_late: 10, unanswered_minutes: 30, min_unanswered: 5 },
    courier_alerts: { enabled: false, owners: true, calls: true, kinds: { evaded: true, refused: true, cancelled: true, no_answer: true, postponed: true, address: true, sender: false, other: true } },
    supplier_feed: { enabled: false, members: [] },
    prepay: { enabled: true, window_hours: 6 },
};

export function whatsappSettingsOf(themeConfig: { whatsapp?: Partial<WhatsAppSettings> } | null | undefined): WhatsAppSettings {
    const saved = themeConfig?.whatsapp || {};
    return { ...WHATSAPP_DEFAULTS, ...saved, events: { ...WHATSAPP_DEFAULTS.events, ...(saved.events || {}) }, flows: Array.isArray(saved.flows) ? saved.flows : [], upsell: { ...WHATSAPP_DEFAULTS.upsell, ...(saved.upsell || {}) }, templates: saved.templates || {}, case_templates: saved.case_templates || {},
        team_alerts: { enabled: !!saved.team_alerts?.enabled, members: Array.isArray(saved.team_alerts?.members) ? saved.team_alerts!.members : [] },
        workload_alerts: { ...WHATSAPP_DEFAULTS.workload_alerts, ...(saved.workload_alerts || {}) },
        courier_alerts: { ...WHATSAPP_DEFAULTS.courier_alerts, ...(saved.courier_alerts || {}), kinds: { ...WHATSAPP_DEFAULTS.courier_alerts.kinds, ...(saved.courier_alerts?.kinds || {}) } },
        supplier_feed: { enabled: !!saved.supplier_feed?.enabled, members: Array.isArray(saved.supplier_feed?.members) ? saved.supplier_feed!.members : [] },
        prepay: { ...WHATSAPP_DEFAULTS.prepay, ...(saved.prepay || {}) },
        address_check: { ...WHATSAPP_DEFAULTS.address_check, ...(saved.address_check || {}) },
        confirm_steps: { ...WHATSAPP_DEFAULTS.confirm_steps, ...(saved.confirm_steps || {}), times: deliveryTimes(saved.confirm_steps?.times), days: { ...WHATSAPP_DEFAULTS.confirm_steps.days, ...(saved.confirm_steps?.days || {}) } },
        cancel_flow: { ...WHATSAPP_DEFAULTS.cancel_flow, ...(saved.cancel_flow || {}), warehouse: { ...WHATSAPP_DEFAULTS.cancel_flow.warehouse, ...(saved.cancel_flow?.warehouse || {}) } },
        duplicates: { ...WHATSAPP_DEFAULTS.duplicates, ...(saved.duplicates || {}) },
        deposit_rule: { ...WHATSAPP_DEFAULTS.deposit_rule, ...(saved.deposit_rule || {}) },
        auto_confirm_rule: { ...WHATSAPP_DEFAULTS.auto_confirm_rule, ...(saved.auto_confirm_rule || {}) },
        auto_cancel_rule: { ...WHATSAPP_DEFAULTS.auto_cancel_rule, ...(saved.auto_cancel_rule || {}) } };
}

/** «التأكيد على 3 مراحل» is on: then the steps say everything about confirming, and nothing else does (lib/whatsapp/confirm-map.ts). */
export const stepsOn = (s: WhatsAppSettings) => s.auto_confirm && s.confirm_steps.enabled;

/** The times as they can be sent: short enough for WhatsApp, none twice, 10 at most; none left: the usual ones. */
export function deliveryTimes(list: unknown): string[] {
    const clean = [...new Set((Array.isArray(list) ? list : []).map(t => String(t || "").replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 10);
    const max = clean.length <= 3 ? 20 : 24;
    const fit = clean.map(t => t.slice(0, max).trim());
    return fit.length >= 2 ? [...new Set(fit)] : DELIVERY_TIMES;
}

/** The first message when the order goes through the steps, and when its address is not good enough. */
export const STEPS_TEMPLATE = "order_confirm_v5";
export const ADDRESS_TEMPLATE = "order_confirm_address";
/** …and when the customer has another order: one still with us, or one already out. */
export const TWIN_TEMPLATE = "order_duplicate";
export const TWIN_OUT_TEMPLATE = "order_duplicate_shipped";
/** One reminder to whoever never answered, about the question that is open: the address; and to whoever put the order off, on the day. */
export const ADDRESS_REMINDER_TEMPLATE = "order_address_reminder";
export const RESUME_TEMPLATE = "order_resume";
/** To the warehouse: take this order's paper out. */
export const PULL_TEMPLATE = "team_pull_order";
/** The confirmation templates: every first message a new order may have got. */
export const CONFIRM_TEMPLATES = [STEPS_TEMPLATE, ADDRESS_TEMPLATE, TWIN_TEMPLATE, TWIN_OUT_TEMPLATE, "order_confirm_v4", "order_confirm_v3", "order_confirm_v2", "order_confirm", "order_confirm_photo", "order_confirmation"];

/** Why a customer cancels, offered as a list after «إلغاء الطلب». Titles: 24 characters at most. */
export const CANCEL_CHOICES: { id: string; reason: string; title: string }[] = [
    { id: "cancel:deposit_refused", reason: "deposit_refused", title: "مش عايز أدفع ديبوزت" },
    { id: "cancel:didnt_order", reason: "didnt_order", title: "مطلبتش حاجة" },
    { id: "cancel:changed_mind", reason: "changed_mind", title: "غيرت رأيي" },
    { id: "cancel:found_cheaper", reason: "found_cheaper", title: "لقيته أرخص" },
    { id: "cancel:other", reason: "other", title: "سبب تاني" },
];
