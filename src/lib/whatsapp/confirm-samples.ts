import { renderTemplate, templateDef } from "@/lib/whatsapp/templates";
import { BUTTONS, LISTS, payTo, SAY, UNDO, WAREHOUSE, type Option } from "@/lib/whatsapp/confirm-texts";
import { ADDRESS_REMINDER_TEMPLATE, ADDRESS_TEMPLATE, CANCEL_CHOICES, noInspection, PULL_TEMPLATE, RESUME_TEMPLATE, STEPS_TEMPLATE, TWIN_OUT_TEMPLATE, TWIN_TEMPLATE, type DepositNeed, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import type { Meaning } from "@/lib/whatsapp/confirm-words";

/**
 * What each box of the map says, as the customer (or the warehouse) reads it: the engine's own texts (confirm-texts.ts)
 * and Meta's templates, filled with one made-up order and with the numbers of the settings as they are now. The page
 * «خريطة التأكيد» shows them; nothing here is sent. Pure.
 */

export interface Sample {
    to: "customer" | "warehouse";
    /** When it goes out. */
    when: string;
    text: string;
    buttons?: string[];
    list?: { open: string; rows: string[] };
    /** The product's photo above the text. */
    photo?: boolean;
}

const NAME = "ساره", ITEMS = "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 1)", DUE = 655, SHIP = 75;
const SHORT = "مدينة نصر، شارع عباس العقاد", FULL = "مدينة نصر، شارع عباس العقاد، عمارة 12، الدور 3، شقة 5", MISSING = "رقم العمارة، الدور ورقم الشقة (أو علامة مميزة جنبك)";
const titles = (o: readonly Option[]) => o.map(b => b.title);
const template = (name: string, params: string[]): Pick<Sample, "text" | "buttons" | "photo"> => {
    const t = templateDef(name);
    return { text: renderTemplate(name, params) || "", buttons: t?.buttons, photo: t?.imageHeader };
};

export function samplesOf(id: string, s: WhatsAppSettings, storePhone: string | null): Sample[] {
    const me = (when: string, text: string, more: Partial<Sample> = {}): Sample => ({ to: "customer", when, text, ...more });
    const pay = payTo(s), days = s.confirm_steps.days.near, time = s.confirm_steps.times[0], noOpening = noInspection(storePhone);
    const times: Partial<Sample> = s.confirm_steps.times.length <= 3 ? { buttons: s.confirm_steps.times } : { list: { open: LISTS.time[0], rows: s.confirm_steps.times } };
    const first = template(STEPS_TEMPLATE, [NAME, ITEMS, String(DUE)]), noAddress = template(ADDRESS_TEMPLATE, [NAME, ITEMS, String(DUE), SHORT, MISSING]);
    const confirmed = SAY.confirmed({ address: FULL, time, days, noOpening });
    const cancelRows = { list: { open: "اختار من هنا", rows: [...CANCEL_CHOICES.map(c => c.title), UNDO.title] } };
    switch (id) {
        case "new": return [{ to: "customer", when: "العنوان كامل", ...first }, { to: "customer", when: "العنوان ناقص", ...noAddress }];
        case "twin": return [
            { to: "customer", when: "الاتنين لسه عندنا", ...template(TWIN_TEMPLATE, templateDef(TWIN_TEMPLATE)?.example || []) },
            { to: "customer", when: "الأول خرج مع المندوب", ...template(TWIN_OUT_TEMPLATE, templateDef(TWIN_OUT_TEMPLATE)?.example || []) },
        ];
        case "order": return [{ to: "customer", when: "أول رسالة", ...first }];
        case "deposit": {
            const amount = s.deposit_rule.total_over > 0 ? s.deposit_rule.total_amount : SHIP, big = Math.max(DUE, s.deposit_rule.total_over + 200);
            const need = (reason: DepositNeed["reason"], n: number): DepositNeed => ({ reason, amount: n, ref: null, days: null, over: s.deposit_rule.total_over });
            return [
                ...(s.deposit_rule.total_over > 0 ? [me("الأوردر كبير", SAY.deposit({ need: need("total", amount), amount, before: big, payTo: pay }))] : []),
                me("رجّع أوردر قبل كده", SAY.deposit({ need: need("returned", SHIP), amount: SHIP, before: DUE, payTo: pay })),
                me("قال «ليه الديبوزت؟»", SAY.depositWhy({ amount: SHIP, before: DUE }), { buttons: titles(BUTTONS.deposit) }),
                me("مابعتش صورة التحويل", SAY.depositRemind({ amount: SHIP, payTo: pay })),
            ];
        }
        case "address": return [
            { to: "customer", when: "من أول رسالة", ...noAddress },
            me("بعت جزء منه", SAY.addressAgain({ address: `${SHORT}، عمارة 12`, missing: "الدور ورقم الشقة" })),
            me("بعته فويس", SAY.addressWritten()),
        ];
        case "contact": return [me("بعد «أيوه تمام»", SAY.contact({ address: FULL, phones: "01012345678" }), { buttons: titles(BUTTONS.contact) })];
        case "time": return [me("آخر سؤال", SAY.time(), times), me("اتأكد من غير ميعاد", `${SAY.confirmedByUs()}\n\n${SAY.askTimeAfter()}`, times)];
        case "gate": return [me("فيه سبب للمراجعة", SAY.review()), me("مستنيين مراجعة التحويل", SAY.money())];
        case "confirmed": return [me("اتأكد لوحده", confirmed)];
        case "offer": return [me("في نفس رسالة التأكيد، وتحتها المنتجات", `${confirmed}\n\n${SAY.offer({ name: NAME, percent: s.upsell.discount_percent })}`)];
        case "cancel": return [me("كلامه مش واضح", SAY.cancelAsk({ items: ITEMS }), { buttons: titles(BUTTONS.cancel) }), me("قال إنه مسافر", SAY.cancelAskAway({ items: ITEMS }), { buttons: titles(BUTTONS.cancelAway) })];
        case "cancel_now": return [me("اتلغى", SAY.cancelled({ items: ITEMS }), cancelRows), me("داس «رجّعوا الطلب»", SAY.undone()), me("كان دافع فلوس", SAY.cancelPaid())];
        case "cancel_pull": {
            const code = "24B4EF7B";
            return [
                me("أول ما يطلب", SAY.pull()),
                { to: "warehouse", when: "في نفس اللحظة", ...template(PULL_TEMPLATE, [s.cancel_flow.warehouse.name || "المخزن", code, "ساره، القاهرة", ITEMS]) },
                { to: "warehouse", when: "بعد ما يدوس «طلعته من الورق»", text: WAREHOUSE.done(code) },
                me("بعد ما المخزن يطلّعه", SAY.cancelledPulled({ items: ITEMS }), cancelRows),
            ];
        }
        case "cancel_fee": return [
            me("الأوردر متحضر أو اتشحن", SAY.fee({ amount: SHIP }), { buttons: titles(BUTTONS.fee) }),
            me("هحوّلها دلوقتي", SAY.feeTransfer({ amount: SHIP, payTo: pay })),
            me("هدفعها للمندوب", SAY.feeCourier({ amount: SHIP })),
            me("خلاص هستلمه", SAY.feeTake({ due: DUE })),
        ];
        case "later": return [
            me("قال «أجّلوه»", SAY.laterAsk(), { list: { open: LISTS.later[0], rows: titles(BUTTONS.later) } }),
            me("اختار يوم بعيد", SAY.later({ day: "الجمعة 1 يناير" })),
            { to: "customer", when: "قبل اليوم ده بـ 4 أيام", ...template(RESUME_TEMPLATE, [NAME, ITEMS, String(DUE)]) },
        ];
        case "asks": return [me("«هيوصل إمتى؟»", SAY.when({ days })), me("«ينفع أفتح الشحنة؟»", noOpening), me("«هدفع عند الاستلام؟»", SAY.cod({ due: DUE })), me("سؤال تاني خالص", SAY.teamGo(), { buttons: titles(BUTTONS.order) })];
        case "edit": return [me("داس «محتاج تعديل»", SAY.askChange()), me("كتب عايز إيه", SAY.changeTaken()), me("بعد ما الأوردر اتأكد", SAY.changeLate())];
        case "silent": return [
            { to: "customer", when: `ماردش على أول رسالة (بعد ${s.confirm_steps.remind_hours} ساعات)`, ...template("confirmation_reminder_v2", [NAME, ITEMS, String(DUE)]) },
            { to: "customer", when: "ماردش، وعنوانه ناقص", ...template(ADDRESS_REMINDER_TEMPLATE, [NAME, ITEMS, String(DUE), SHORT, MISSING]) },
            me(`رد ووقف في النص (بعد ${s.confirm_steps.nudge_hours} ساعات)`, `${SAY.remind()}\n\n${SAY.time()}`, times),
        ];
        case "person": return [me("محتاج رد من بني آدم", SAY.team()), me("خلّص كل الخطوات وفيه سبب", SAY.review()), me("المودريتور أكّده", `${SAY.confirmedByUs()}\n\n${SAY.askTimeAfter()}`, times)];
        default: return [];
    }
}

/** What customers say, in the words they use. */
export const MEANINGS: { kind: Meaning; label: string; says: string }[] = [
    { kind: "yes", label: "موافق", says: "تمام" },
    { kind: "edit", label: "عايز يغيّر", says: "عايزه اللون الأسود" },
    { kind: "drop", label: "يشيل منتج", says: "شيلوا البلانشات" },
    { kind: "cancel", label: "عايز يلغي", says: "الغي الأوردر" },
    { kind: "keep", label: "رجع في كلامه", says: "لا خلاص خليه" },
    { kind: "later", label: "عايز يأجّل", says: "أجّلوه لأول الشهر" },
    { kind: "time", label: "قال ميعاد", says: "يوم الخميس العصر" },
    { kind: "when", label: "بيسأل عن المدة", says: "هيوصل إمتى؟" },
    { kind: "inspect", label: "المعاينة", says: "ينفع أفتح الشحنة؟" },
    { kind: "cod", label: "الدفع عند الاستلام", says: "هدفع عند الاستلام" },
    { kind: "no_deposit", label: "معترض على الديبوزت", says: "مش هدفع ديبوزت" },
    { kind: "pay_how", label: "يحوّل فين", says: "أحوّل على رقم كام؟" },
    { kind: "paid", label: "بيقول حوّل", says: "حوّلت المبلغ" },
    { kind: "media", label: "فويس أو صورة", says: "🎤" },
    { kind: "thanks", label: "بيشكر", says: "شكراً جداً" },
    { kind: "other", label: "أي كلام تاني", says: "الماكينة كام فولت؟" },
];
export const meaningLabel = (kind: Meaning) => (kind === "auto" ? "رد أوتوماتيك من موبايله" : MEANINGS.find(m => m.kind === kind)?.label || kind);
