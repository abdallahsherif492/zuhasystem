import { STEP_EDIT_BUTTON, STEP_YES_BUTTON } from "@/lib/whatsapp/templates";
import type { DepositNeed, WhatsAppSettings } from "@/lib/whatsapp/settings";

/**
 * Every word a customer reads from the confirmation, in one place. The engine (confirm-flow.ts, cancel-flow.ts) sends
 * these, and the page «خريطة التأكيد» shows the very same ones on each step. Pure.
 *
 * Buttons: 20 characters at most. A list's rows: 24.
 */

export interface Option { id: string; title: string; description?: string }
export const egp = (n: number) => `${Math.round(n).toLocaleString("en-US")} جنيه`;
/** Where to send money to us. */
export const payTo = (s: Pick<WhatsAppSettings, "deposit_instapay" | "deposit_wallet">) => [
    s.deposit_instapay ? `💳 انستا باي: ${s.deposit_instapay}` : "", s.deposit_wallet ? `📱 محفظة (فودافون كاش أو أي محفظة): ${s.deposit_wallet}` : "",
].filter(Boolean).join("\n");
/** What was said before it, in the same message. */
export const lead = (first: string | undefined, rest: string) => (first ? `${first}\n\n${rest}` : rest);

export const BUTTONS = {
    order: [{ id: "yes", title: STEP_YES_BUTTON }, { id: "edit", title: STEP_EDIT_BUTTON }],
    contact: [{ id: "yes", title: "العنوان والرقم مظبوط" }, { id: "edit", title: STEP_EDIT_BUTTON }],
    cancel: [{ id: "yes", title: "أيوه الغيه" }, { id: "no", title: "لأ خليه" }],
    /** They are away for a while: putting it off may do. */
    cancelAway: [{ id: "later", title: "أجّلوه شوية" }, { id: "yes", title: "أيوه الغيه" }, { id: "no", title: "لأ خليه" }],
    fee: [{ id: "transfer", title: "هحوّلها دلوقتي" }, { id: "courier", title: "هدفعها للمندوب" }, { id: "take", title: "خلاص هستلمه" }],
    deposit: [{ id: "ok", title: "تمام هحوّله" }, { id: "person", title: "عايز أكلّم حد" }, { id: "no", title: "الغي الطلب" }],
    later: [{ id: "d1", title: "بكرة" }, { id: "d3", title: "بعد 3 أيام" }, { id: "d7", title: "بعد أسبوع" }, { id: "m1", title: "أول الشهر" }],
    /** To the warehouse: 25 characters at most in a template. */
    pull: [{ id: "done", title: "طلعته من الورق" }, { id: "left", title: "خرج مع المندوب" }],
} satisfies Record<string, Option[]>;
/** What opens a list, and the line above its rows. */
export const LISTS = { time: ["اختار الميعاد", "المواعيد"], later: ["اختار اليوم", "نأجّله لـ"], which: ["اختار الطلب", "طلباتك معانا"] } satisfies Record<string, [string, string]>;
/** The button on the list that follows a cancellation. */
export const UNDO: Option = { id: "cancel:undo", title: "رجّعوا الطلب" };

/** Why the shipping is asked for first, in words that do not accuse anyone. */
const DEPOSIT_WHY: Record<DepositNeed["reason"], (n: DepositNeed) => string> = {
    low_rate: () => "",
    moderate_rate: () => "",
    returned: () => "فيه طلب سابق باسم حضرتك رجع من غير استلام، ",
    returning: () => "فيه طلب باسم حضرتك راجع دلوقتي من غير استلام، ",
    on_road: () => "لسه عند حضرتك طلب مع شركة الشحن ما اتسلمش، ",
    total: n => `قيمة طلبك أكتر من ${egp(n.over ?? 1000)}، `,
};

export const SAY = {
    // -- the way -----------------------------------------------------------
    order: (v: { items: string; due: number }) => `*الخطوة 1 من 3*\n🛍️ طلبك: ${v.items}\n💵 هتدفع عند الاستلام: ${egp(v.due)}\n\nالأوردر كده تمام؟`,
    contact: (v: { address: string; phones: string }) => `*الخطوة 2 من 3*\n📍 عنوان حضرتك:\n"${v.address}"\n\n📞 ورقم الموبايل للاتصال:\n"${v.phones}"\n\nالعنوان والموبايل كده تمام؟`,
    time: () => "*الخطوة 3 من 3 والأخيرة*\n🕒 إيه موعد التوصيل المناسب مع حضرتك؟",
    address: (v: { address: string; missing: string }) => `فاضل حاجة واحدة عشان نأكد طلبك: *عنوانك الكامل*\n\n📍 العنوان اللي وصلنا:\n"${v.address}"\n⚠️ الناقص فيه: *${v.missing}*\n\n✍️ ابعتلنا العنوان بالتفصيل في رسالة هنا: المنطقة، الشارع، رقم العمارة، الدور ورقم الشقة، أو علامة مميزة جنبك. وأول ما يوصلنا هنأكد طلبك على طول ✅`,
    addressAgain: (v: { address: string; missing: string }) => `📍 العنوان دلوقتي:\n"${v.address}"\n\n⚠️ لسه ناقص: *${v.missing}*\nابعتهولنا هنا وهنأكد الطلب على طول.`,
    addressWait: (v: { missing: string }) => `تمام 🌸 مستنيين العنوان هنا بالتفصيل عشان المندوب يوصلك. الناقص: *${v.missing}*`,
    addressWritten: () => "معلش 🙏 محتاجين العنوان مكتوب في رسالة عشان يتسجل على الشحنة: المنطقة، الشارع، رقم العمارة، الدور ورقم الشقة، أو علامة مميزة جنبك.",
    addressSaved: (v: { address: string }) => `ضفنا العنوان لطلبك ✅\n📍 "${v.address}"`,
    addressPerson: () => "تمام 🌸 هنكلمك نكمل العنوان مع حضرتك ونأكد الطلب.",
    addressOdd: () => "تمام 🌸 هنراجع العنوان ونكلمك نأكد الطلب.",
    addressPlus: () => "تمام ✅ ضفنا العنوان لطلبك، وهنراجع باقي كلامك ونأكد مع حضرتك.",
    addressPiece: () => "تمام ✅ وصلنا.",
    addressAdded: (v: { address: string }) => `تمام ✅ عدّلنا العنوان:\n📍 "${v.address}"`,
    phoneSaved: (v: { phone: string }) => `تمام ✅ المندوب هيكلمك على ${v.phone}.`,
    fix: () => "أكيد 👌 ابعتلنا هنا العنوان الصح بالتفصيل، أو رقم الموبايل الصح، وهنعدّله ونكمل على طول.",
    askChange: () => "أكيد 👌 اكتبلنا هنا تحب تغيّر إيه (المنتج، العدد، العنوان أو رقم التليفون)، وهنعدّله ونأكدلك على طول.",
    changeTaken: () => "تمام 👌 وصلنا اللي حضرتك عايز تغيّره، وهنعدّله ونأكد معاك.",
    askChangeLate: () => "أكيد 👌 اكتبلنا هنا تحب تغيّر إيه، وهنشوف نقدر نعدّله قبل ما الطلب يتشحن.",
    changeLate: () => "وصلنا كلامك 👌 هنشوف نقدر نغيّره قبل ما الطلب يتشحن ونرد على حضرتك هنا.",

    pick: () => "اختار من الأزرار في الرسالة اللي فوق 👆 وهنكمّل على طول.",
    /** A moderator settled what had stopped it, and the steps go on. */
    goOn: () => "تمام 🌸 نكمّل تأكيد طلبك.",

    // -- two orders --------------------------------------------------------
    twinMany: () => "عندك أكتر من طلب معانا، فهنكلمك نرتّبهم مع حضرتك 🌸",
    twinPick: (v: { first: string; firstDue: string; second: string; secondDue: string }) => `تحب نلغي أنهي طلب فيهم؟\n\n1️⃣ *الأول:* ${v.first}\n💵 ${v.firstDue} جنيه\n\n2️⃣ *التاني:* ${v.second}\n💵 ${v.secondDue} جنيه`,
    twinBoth: () => "تمام 👌 هنبعتلك الطلبين.",
    twinMerged: () => "تمام ✅ جمعنا الطلبين في شحنة واحدة.",
    twinSum: (v: { text: string; items: string; due: number }) => `${v.text}\n🛍️ ${v.items}\n💵 المطلوب عند الاستلام: ${egp(v.due)}`,
    twinMergeLate: () => "تمام 🌸 هنجمع الطلبين في شحنة واحدة، وهنكلمك نأكد مع حضرتك.",
    twinTooLate: () => "الطلب الأول اتجهز وطالع مع شركة الشحن، فمش هينفع نجمعهم في شحنة واحدة 🙏",
    twinDropped: (v: { which: string }) => `تمام ✅ لغينا الطلب ${v.which}.`,
    twinDroppedNew: () => "تمام ✅ لغينا الطلب الجديد، والطلب الأول هيوصلك زي ما هو 🌸",
    twinDropLate: () => "تمام 🌸 هنلغي الطلب ده ونكلمك نأكد التاني.",
    twinOldOut: () => "تمام 👌 وصلنا إن حضرتك عايز الطلب الجديد بس. هنكلمك بخصوص الطلب اللي في الطريق ونأكد معاك.",
    twinNone: () => `تم إلغاء الطلبين ✅\n\nممكن تقولنا السبب؟ يهمنا نعرف 🌸\nولو كان بالغلط، اختار «${UNDO.title}» من نفس القايمة.`,
    twinChanged: () => "تمام 👌 وصلنا كلامك، وهنكلمك نظبط الطلبين مع حضرتك.",
    /** The second order of a customer who wants both. */
    other: (v: { items: string }) => `وبالنسبة لطلبك التاني: ${v.items}`,

    // -- the deposit -------------------------------------------------------
    deposit: (v: { need: DepositNeed; amount: number; before: number; payTo: string }) => [
        `${DEPOSIT_WHY[v.need.reason](v.need)}${DEPOSIT_WHY[v.need.reason](v.need) ? "فعلشان" : "علشان"} نأكد الطلب ونجهّزه محتاجين ديبوزت *${egp(v.amount)}*${v.need.reason === "total" || v.need.told ? "" : " بقيمة الشحن"}.`,
        `💵 وبيتخصم من حسابك: هتدفع للمندوب ${egp(v.before - v.amount)} بدل ${egp(v.before)}.`,
        "", v.payTo, "",
        "وابعتلنا صورة التحويل هنا، وهنكمّل تأكيد الطلب على طول ✅",
    ].join("\n"),
    depositWhy: (v: { amount: number; before: number }) => `فاهمين حضرتك 🌸 الديبوزت مش زيادة على الطلب: الـ *${egp(v.amount)}* بيتخصموا من حسابك، وهتدفع للمندوب ${egp(v.before - v.amount)} بس.\nبنطلبه لأن شركة الشحن بتحاسبنا على التوصيل حتى لو الطلب رجع من غير استلام.\n\nتحب نكمّل إزاي؟`,
    depositHow: (v: { amount: number; payTo: string }) => `حوّل *${egp(v.amount)}* على:\n${v.payTo}\n\nوابعتلنا صورة التحويل هنا، وهنكمّل تأكيد الطلب على طول ✅`,
    depositWait: () => "تمام 🌸 مستنيين صورة التحويل هنا، وأول ما توصل هنكمّل على طول.",
    depositSeen: () => "استلمنا صورة التحويل ✅ وبنراجعها.",
    depositIn: (v: { left: number }) => `تم تأكيد التحويل ✅ والباقي عند الاستلام ${egp(v.left)}.`,
    /** Outside the steps: a moderator does the rest. */
    depositSeenAlone: () => "استلمنا صورة التحويل ✅ شكراً! هنراجعها ونأكدلك الطلب في أقرب وقت 🌸",
    depositPerson: () => "تمام 🌸 هنكلم حضرتك نشوف الأنسب ونكمّل الطلب.",
    depositRemind: (v: { amount: number; payTo: string }) => `فاكرينك 🌸 طلبك لسه محجوز ومستني الديبوزت *${egp(v.amount)}* (وبيتخصم من اللي هتدفعه للمندوب):\n${v.payTo}\n\nوابعتلنا صورة التحويل هنا.`,

    // -- the end -----------------------------------------------------------
    confirmed: (v: { address: string; time: string | null; days: string; noOpening: string }) => [
        "طلبك اتأكد ✅", `📍 العنوان: "${v.address}"`, v.time ? `🕒 الميعاد المناسب ليك: *${v.time}*` : "",
        `🚚 التوصيل بياخد ${v.days}، وهنبعتلك رقم البوليصة أول ما يتشحن، والمندوب هيكلمك قبل ما يوصل.`, v.noOpening,
    ].filter(Boolean).join("\n"),
    /** Under «طلبك اتأكد», in the same message; the products follow it as cards (upsell.ts). */
    offer: (v: { name: string; percent: number }) => `🎁 عروض لطلبك بس${v.name ? ` يا ${v.name}` : ""}، بخصم ${v.percent}% وبتوصلك مع نفس الطلب من غير مصاريف شحن زيادة.`,
    review: () => "شكراً ليك 🌸 وصلنا كل التفاصيل. فيه حاجة صغيرة بنراجعها في الطلب، وهنأكده مع حضرتك في أقرب وقت.",
    money: () => "وصلنا كل حاجة ✅ بنراجع التحويل دلوقتي، وأول ما يتأكد هنأكدلك الطلب على طول 🌸",
    askTimeAfter: () => "🕒 فاضل سؤال أخير: إيه موعد التوصيل المناسب مع حضرتك؟",
    timeSaved: (v: { time: string }) => `تمام ✅ سجلنا الميعاد المناسب ليك: *${v.time}*، والمندوب هيكلمك قبل ما يوصل.\nهنبعتلك رقم البوليصة أول ما يتشحن 🌸`,
    timeChanged: (v: { time: string }) => `تمام ✅ غيّرنا الميعاد لـ *${v.time}*.`,
    timeNoted: (v: { time: string }) => `تمام ✅ سجلنا الميعاد: *${v.time}*.`,
    standing: (v: { address: string; time: string | null }) => `طلبك متأكد ✅\n📍 العنوان: "${v.address}"${v.time ? `\n🕒 الميعاد: ${v.time}` : ""}`,
    standingReview: () => "وصلنا موافقتك ✅ والطلب عند الفريق بيراجعه، وهيتأكد مع حضرتك في أقرب وقت 🌸",
    confirmedByUs: () => "طلبك اتأكد ✅ وهيتجهز للشحن.",

    // -- what they ask -----------------------------------------------------
    when: (v: { days: string }) => `🚚 التوصيل بياخد ${v.days} من تأكيد الطلب، والمندوب هيكلم حضرتك قبل ما يوصل.`,
    whenConfirmed: (v: { days: string; on: string }) => `طلبك اتأكد ${v.on} ✅ والتوصيل بياخد ${v.days} من التأكيد، والمندوب هيكلم حضرتك قبل ما يوصل 🚚`,
    cod: (v: { due: number }) => `أيوه، الدفع كاش للمندوب عند الاستلام 👌 المطلوب ${egp(v.due)}.`,
    codDeposit: (v: { due: number; amount: number }) => `أيوه، الدفع كاش للمندوب عند الاستلام 👌 وقبل التأكيد بنطلب بس ديبوزت *${egp(v.amount)}* وبيتخصم من الـ ${egp(v.due)}.`,
    teamGo: () => "وصلنا كلامك 🌸 وحد من الفريق هيرد على حضرتك هنا.\nولو كل حاجة تمام، دوس على الزرار ونكمّل على طول.",
    team: () => "وصلنا كلامك 🌸 وحد من الفريق هيرد على حضرتك هنا.",

    // -- cancelling --------------------------------------------------------
    cancelAsk: (v: { items: string }) => `تحب نلغي الطلب؟\n🛍️ ${v.items}`,
    cancelAskAway: (v: { items: string }) => `ولا يهمك 🌸 تحب نأجّله لحد ما يناسبك، ولا نلغيه؟\n🛍️ ${v.items}`,
    cancelled: (v: { items: string }) => `تم إلغاء طلبك ✅\n🛍️ ${v.items}\n\nممكن تقولنا السبب؟ يهمنا نعرف 🌸\nولو كان بالغلط، اختار «${UNDO.title}» من نفس القايمة.`,
    cancelledPulled: (v: { items: string }) => `تم إلغاء طلبك ✅ ووقّفناه قبل ما يخرج من المخزن.\n🛍️ ${v.items}\n\nممكن تقولنا السبب؟ يهمنا نعرف 🌸\nولو كان بالغلط، اختار «${UNDO.title}» من نفس القايمة.`,
    cancelledBefore: () => "طلبك ملغي خلاص ✅ ومفيش حاجة هتوصل لحضرتك.",
    cancelPerson: () => "تمام، وصلنا طلب الإلغاء 🌸 هنكلم حضرتك حالاً.",
    cancelPaid: () => "وصلنا طلب الإلغاء 🌸 وعشان فيه مبلغ مدفوع على الطلب، هنكلم حضرتك نرجّعه ونلغي الطلب.",
    kept: () => "تمام 🌸 طلبك زي ما هو.",
    undone: () => "رجّعنا طلبك ✅",
    undonePerson: () => "وصلنا إن حضرتك عايز الطلب 🌸 هنراجعه ونكلمك نأكده.",
    pull: () => "وصلنا طلب الإلغاء 🌸 طلبك دخل التجهيز في المخزن، بنوقّفه دلوقتي وهنأكد لحضرتك أول ما يتلغي.",
    pullWait: () => "بنوقّف الطلب في المخزن دلوقتي، وهنأكد لحضرتك هنا أول ما يتلغي 🌸",
    whichCancel: () => "عندك أكتر من طلب معانا، تحب نلغي أنهي واحد؟",

    // -- on its way --------------------------------------------------------
    fee: (v: { amount: number }) => `طلبك اتجهّز وخرج مع المندوب خلاص 🚚\n\nلو مش حابب تستلمه، شركة الشحن بتحاسبنا على التوصيل حتى لو الطلب رجع، فهنحتاج من حضرتك مصاريف الشحن بس: *${egp(v.amount)}*.\n\nتحب تدفعها إزاي؟`,
    feeBack: (v: { amount: number; payTo: string }) => `وصلنا إن حضرتك مش عايز الطلب 🌸 الشحنة كانت خرجت لحضرتك فعلاً، وشركة الشحن بتحاسبنا على التوصيل حتى لو الطلب رجع.\n\nبرجاء تحويل مصاريف الشحن *${egp(v.amount)}* على:\n${v.payTo}\n\nوابعتلنا صورة التحويل هنا. شكراً لتفهّمك 🙏`,
    feeTransfer: (v: { amount: number; payTo: string }) => `تمام 👌 حوّل مصاريف الشحن *${egp(v.amount)}* على:\n${v.payTo}\n\nوابعتلنا صورة التحويل هنا، وهنبلّغ المندوب يرجّع الشحنة.`,
    feeWait: () => "تمام 🌸 مستنيين صورة التحويل هنا، وأول ما توصل هنبلّغ المندوب يرجّع الشحنة.",
    feeProof: () => "استلمنا صورة التحويل ✅ هنراجعها ونبلّغ المندوب يرجّع الشحنة. شكراً لتفهّمك 🌸",
    feePaid: () => "تم تأكيد التحويل ✅ وبلّغنا شركة الشحن ترجّع الشحنة. شكراً لذوقك 🌸 وأي وقت تحتاجنا ابعتلنا هنا.",
    feeCourier: (v: { amount: number }) => `تمام 👌 هنبلّغ المندوب إن الطلب ملغي، وحضرتك هتدفعله مصاريف الشحن *${egp(v.amount)}* لما ييجي. شكراً لتفهّمك 🌸`,
    feeCovered: () => "تمام 🌸 مصاريف الشحن مدفوعة من الديبوزت، فمش هتدفع حاجة تانية. هنبلّغ المندوب يرجّع الشحنة.",
    feeTake: (v: { due: number }) => `تمام 🌸 المندوب هيكلم حضرتك قبل ما يوصل، والمطلوب عند الاستلام ${egp(v.due)}.`,
    feeRemind: (v: { amount: number }) => `لسه مستنيين رد حضرتك بخصوص الطلب اللي في الطريق 🚚 مصاريف الشحن *${egp(v.amount)}* لو مش هتستلمه. تحب تدفعها إزاي؟`,

    // -- putting it off ----------------------------------------------------
    laterAsk: () => "أكيد 🌸 تحب نأجّله لإمتى؟ اختار أو اكتبلنا اليوم.",
    later: (v: { day: string }) => `تمام 👌 هنستنى معاك لحد ${v.day}، وهنبعتلك قبلها نأكد الطلب ونشحنه في ميعاده.`,
    laterTeam: (v: { day: string }) => `تمام 👌 وصلنا إن حضرتك عايزه ${v.day}. هنظبط الميعاد ونرد عليك هنا.`,
    resume: () => "رجعنالك في الميعاد 🌸 نكمّل تأكيد طلبك؟",

    // -- reminders ---------------------------------------------------------
    remind: () => "فاكرينك 🌸 طلبك لسه محجوز، وفاضل خطوة بسيطة عشان نأكده.",
    remindMore: () => "فاكرينك 🌸 لسه مستنيين ردّك عشان نكمّل طلبك.",
    remindTime: () => "طلبك متأكد ✅ وفاضل بس الميعاد المناسب لحضرتك عشان المندوب يجيلك فيه 🕒",
};

/** What the warehouse reads after it taps, and when the customer changes their mind. */
export const WAREHOUSE = {
    done: (code: string) => `تمام ✅ الأوردر #${code} اتلغى على السيستم والعميل اتبلّغ. شكراً 🙏`,
    already: (code: string) => `الأوردر #${code} ملغي على السيستم خلاص ✅`,
    kept: (code: string) => `⚠️ العميل رجع في كلامه وعايز الأوردر #${code}: سيبه في الورق وكمّل تجهيزه عادي.`,
    left: (code: string) => `تمام 👌 هنكلم العميل على مصاريف شحن الأوردر #${code}.`,
    shipped: (code: string) => `الأوردر #${code} متسجل إنه اتشحن، فماقدرتش ألغيه من هنا. هنكلم العميل، ولو هو لسه عندك بلّغ المودريتور.`,
    /** After the name, so the template can carry it too. */
    again: " ⏰ تذكير",
};
