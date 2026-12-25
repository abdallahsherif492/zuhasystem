/**
 * The message templates the system sends, as submitted to Meta (all Utility,
 * Arabic). Settings → WhatsApp submits the ones Meta does not have yet and
 * shows each one's review status.
 */
export interface TemplateDef {
    name: string;
    purpose: string;
    body: string;
    example: string[];
    buttons?: string[];
    /** A product photo above the text. */
    imageHeader?: boolean;
    /** The same picture every time above the text, instead of the product's (a path on the site, or a full link). */
    fixedImage?: string;
    /** Buttons that open a link (after the reply buttons). */
    urlButtons?: { text: string; url: string }[];
}

/**
 * Whose name a template carries. The texts are written for Zuha ("Zuha
 * Store", its site, its picture); another business (Layla Home, on its own
 * WhatsApp account) gets its own name, its own site or no link, and the
 * product's picture instead of Zuha's.
 */
export interface Brand { name: string; site: string | null }
const ZUHA_NAME = "Zuha Store";
const ZUHA_SITE = "https://www.zuhastore.com";
export const isZuha = (b: Brand | null | undefined) => !b || /zuha|زُهى|زهى/i.test(b.name);
export const brandOf = (name: string | null | undefined, themeConfig?: { store_url?: string; whatsapp?: { site?: string } } | null): Brand => {
    const n = name || ZUHA_NAME;
    const site = themeConfig?.whatsapp?.site || themeConfig?.store_url || null;
    return { name: n, site: isZuha({ name: n, site: null }) ? site || ZUHA_SITE : site };
};
const brandText = (text: string, b: Brand) => (isZuha(b) ? text : text.split(ZUHA_NAME).join(b.name));
/** The template as this business submits and sends it. */
export function templateFor(t: TemplateDef, b?: Brand | null): TemplateDef {
    if (!b || isZuha(b)) return t;
    return {
        ...t,
        body: brandText(t.body, b),
        example: t.example.map(x => brandText(x, b)),
        urlButtons: t.urlButtons?.flatMap(u => (u.url.startsWith(ZUHA_SITE) ? (b.site ? [{ ...u, url: b.site }] : []) : [u])),
        // Zuha's own picture is Zuha's: another business shows the product.
        fixedImage: t.fixedImage && /zuha/i.test(t.fixedImage) ? undefined : t.fixedImage,
    };
}

/** Where the site's own pictures are served (public/whatsapp/…). */
export const SITE_URL = "https://www.e-commerx.com";
export const imageLink = (path: string) => (/^https?:\/\//.test(path) ? path : `${SITE_URL}${path}`);

const CONFIRM_BODY = "أهلاً {{1}}\nشكراً إنك طلبت من Zuha Store.\n\nبرجاء تأكيد طلبك:\n{{2}}\n\nالمطلوب عند الاستلام: {{3}} جنيه\n\nالرجاء الرد بكلمة «تأكيد» لتأكيد الأوردر.";

/**
 * The confirmation a new order gets (the first message the customer reads
 * from us): who it is from, exactly what was ordered and what it costs, where
 * it goes, and one clear thing to do. The products' pictures sit above it
 * (all of them, lib/whatsapp/collage.ts). «تعديل الطلب» keeps a customer who
 * wants something changed from cancelling. The confirm button keeps the word
 * «تأكيد»: the automation rules (the deposit ones) look for it.
 */
const CONFIRM_V2_BODY = [
    "أهلاً {{1}} 👋",
    "طلبك من *Zuha Store* وصلنا، وفاضل خطوة واحدة بس عشان نبدأ نجهّزه: *تأكيدك*.",
    "",
    "🛍️ *طلبك:* {{2}}",
    "💵 *هتدفع عند الاستلام:* {{3}} جنيه",
    "📍 *العنوان:* {{4}}",
    "🗺️ *المحافظة:* {{5}}",
    "",
    "✅ لو كل حاجة مظبوطة دوس «تأكيد الطلب» وهنبدأ نجهّزه على طول.",
    "✏️ لو عايز تغيّر حاجة (منتج، عدد، عنوان، رقم) دوس «تعديل الطلب».",
    "",
    "⏳ الطلب مش هيتشحن غير بعد تأكيدك.",
].join("\n");

/**
 * The confirmation with two ways to confirm (6 Dec 2026, to bring cash in
 * sooner): cash on delivery as before, or pay now by InstaPay or a wallet for
 * 5% off (lib/whatsapp/prepay.ts). {{6}} is what they would transfer. The
 * buttons' words are what the replies are recognized by (25 characters at most).
 */
const CONFIRM_V3_BODY = [
    "أهلاً {{1}} 👋",
    "طلبك من *Zuha Store* وصلنا، وفاضل خطوة واحدة بس عشان نبدأ نجهّزه: *تأكيدك*.",
    "",
    "🛍️ *طلبك:* {{2}}",
    "💵 *هتدفع عند الاستلام:* {{3}} جنيه",
    "📍 *العنوان:* {{4}}",
    "🗺️ *المحافظة:* {{5}}",
    "",
    "💳 *وفّر 5٪:* لو دفعت دلوقتي انستا باي أو محفظة هتدفع {{6}} جنيه بس.",
    "",
    "✅ دوس «تأكيد (كاش عند الاستلام)» لو هتدفع للمندوب.",
    "💳 دوس «تأكيد (انستا/محفظة -5%)» وهنبعتلك بيانات التحويل.",
    "",
    "⏳ الطلب مش هيتشحن غير بعد تأكيدك.",
].join("\n");
export const CONFIRM_COD_BUTTON = "تأكيد (كاش عند الاستلام)";
export const CONFIRM_PREPAY_BUTTON = "تأكيد (انستا/محفظة -5%)";

/**
 * «التأكيد على 3 مراحل» (lib/whatsapp/confirm-flow.ts, December 2026): confirming in one tap was too easy, so an
 * order goes out only after three answers. This is the first: the products with their pictures and the price. It
 * says there are three, so nobody stops after one thinking the order is confirmed.
 */
const CONFIRM_V5_BODY = [
    "أهلاً {{1}} 👋",
    "طلبك من *Zuha Store* وصلنا، وهنأكده مع حضرتك في 3 خطوات سريعة.",
    "",
    "🛍️ *طلبك:* {{2}}",
    "💵 *هتدفع عند الاستلام:* {{3}} جنيه",
    "",
    "*الخطوة 1 من 3:* الأوردر كده تمام؟",
    "",
    "⏳ الطلب مش هيتجهز ولا هيتشحن غير لما الخطوات تخلص.",
].join("\n");
export const STEP_YES_BUTTON = "أيوه تمام";
export const STEP_EDIT_BUTTON = "محتاج تعديل";

/**
 * The first message to a customer whose address is not good enough to deliver to (lib/orders/address.ts): it asks for
 * the address instead of asking to confirm and then for the address. No buttons: the answer is the address itself, and
 * it confirms the order.
 */
const CONFIRM_ADDRESS_BODY = [
    "أهلاً {{1}} 👋",
    "طلبك من *Zuha Store* وصلنا، وفاضل حاجة واحدة بس عشان نأكده: *عنوانك الكامل*.",
    "",
    "🛍️ *طلبك:* {{2}}",
    "💵 *هتدفع عند الاستلام:* {{3}} جنيه",
    "",
    "📍 *العنوان اللي وصلنا:* {{4}}",
    "⚠️ *الناقص فيه:* {{5}}",
    "",
    "✍️ ابعتلنا العنوان بالتفصيل في رسالة هنا: المنطقة، الشارع، رقم العمارة، الدور ورقم الشقة، أو علامة مميزة جنبك.",
    "✅ أول ما يوصلنا هنأكد طلبك على طول.",
].join("\n");

/**
 * The first message to a customer who has two orders with us (lib/whatsapp/twins.ts): both, side by side, and what to
 * do with them. With one shipping fee instead of two, merging is the good offer; it says so.
 */
const TWIN_BODY = [
    "أهلاً {{1}} 👋",
    "لقينا عندنا طلبين باسم حضرتك من *Zuha Store*، فحبينا نتأكد قبل ما نجهّزهم:",
    "",
    "1️⃣ *الطلب الأول*",
    "🛍️ {{2}}",
    "💵 {{3}} جنيه",
    "📌 {{4}}",
    "",
    "2️⃣ *الطلب التاني*",
    "🛍️ {{5}}",
    "💵 {{6}} جنيه",
    "📌 {{7}}",
    "",
    "📦 لو جمعناهم في شحنة واحدة هيوصلوك مع بعض، والمطلوب يبقى {{8}} جنيه بدل {{9}}.",
    "",
    "تحب نعمل إيه؟",
].join("\n");
/** The other order is packed or out already: only the new one can still change. */
const TWIN_OUT_BODY = [
    "أهلاً {{1}} 👋",
    "وصلنا طلب جديد من حضرتك على *Zuha Store*، ولسه عندك طلب تاني ما اتسلمش:",
    "",
    "🚚 *الطلب اللي في الطريق*",
    "🛍️ {{2}}",
    "💵 {{3}} جنيه",
    "📌 {{4}}",
    "",
    "🆕 *الطلب الجديد*",
    "🛍️ {{5}}",
    "💵 {{6}} جنيه",
    "",
    "الطلب الجديد ده زيادة على الأول، ولا اتبعت بالغلط؟",
].join("\n");
export const TWIN_MERGE_BUTTON = "ادمجهم في شحنة واحدة";
export const TWIN_ONE_BUTTON = "الغي واحد منهم";
export const TWIN_NONE_BUTTON = "الغي الاتنين";
export const TWIN_KEEP_BUTTON = "عايز الاتنين";
export const TWIN_DROP_NEW_BUTTON = "الغي الجديد";

/**
 * The reminder to a customer who has not confirmed: the same order details
 * and pictures as the confirmation, and plainly what happens otherwise (an
 * unconfirmed order is cancelled, by hand or on its own).
 */
const REMINDER_V2_BODY = [
    "يا {{1}}، طلبك لسه مستني تأكيدك ⏳",
    "",
    "🛍️ *طلبك:* {{2}}",
    "💵 *هتدفع عند الاستلام:* {{3}} جنيه",
    "",
    "مش هنقدر نجهّز الطلب ولا نشحنه غير بعد تأكيدك.",
    "✅ دوس «تأكيد الطلب» وهنبدأ نجهّزه على طول.",
    "✏️ عايز تغيّر حاجة؟ دوس «تعديل الطلب».",
    "",
    "⚠️ لو الطلب ماتأكدش، هيتلغي تلقائي.",
].join("\n");

/** …to one whose address is what is missing: the reminder asks for that, not for «تأكيد» (lib/whatsapp/confirm-flow.ts). */
const ADDRESS_REMINDER_BODY = [
    "يا {{1}}، طلبك لسه محجوز ومستني *عنوانك الكامل* عشان نأكده ⏳",
    "",
    "🛍️ *طلبك:* {{2}}",
    "💵 *هتدفع عند الاستلام:* {{3}} جنيه",
    "",
    "📍 *العنوان اللي عندنا:* {{4}}",
    "⚠️ *الناقص فيه:* {{5}}",
    "",
    "✍️ ابعتلنا الناقص في رسالة هنا، وأول ما يوصلنا هنأكد طلبك على طول.",
    "",
    "⚠️ لو الطلب ماتأكدش، هيتلغي تلقائي.",
].join("\n");
/** …and to one who asked to put it off, a few days before the day they named. */
const RESUME_BODY = [
    "يا {{1}}، رجعنالك في الميعاد اللي اتفقنا عليه 🌸",
    "",
    "🛍️ *طلبك:* {{2}}",
    "💵 *هتدفع عند الاستلام:* {{3}} جنيه",
    "",
    "✅ لو تمام دوس «أيوه ابعتوه»، ونأكده ونشحنه على طول.",
    "🕒 لو لسه مش مناسب دوس «أجّلوه شوية».",
].join("\n");
export const RESUME_YES_BUTTON = "أيوه ابعتوه";
export const RESUME_LATER_BUTTON = "أجّلوه شوية";
/** To the warehouse, when a customer cancels an order whose paper is already there (lib/whatsapp/cancel-flow.ts). */
const PULL_BODY = [
    "⛔ *أوردر اتلغى: طلّعه من الورق*",
    "",
    "يا {{1}}، العميل لغى الأوردر ده وهو في المخزن:",
    "📦 كود الأوردر: {{2}}",
    "👤 العميل: {{3}}",
    "🛍️ المنتجات: {{4}}",
    "",
    "طلّعه من الورق أو من الأوردرات اللي معاك، وبعدها دوس «طلعته من الورق» عشان يتلغي على السيستم.",
    "لو خرج مع المندوب خلاص، دوس «خرج مع المندوب».",
].join("\n");
export const PULL_DONE_BUTTON = "طلعته من الورق";
/** Under the parcels to call about: opens the moderator's 24 hours, and the whole list follows (lib/shipping/loss-alerts.ts). */
export const CALLS_BUTTON = "تمام هكلمهم";
export const PULL_LEFT_BUTTON = "خرج مع المندوب";

export const TEMPLATES: TemplateDef[] = [
    {
        // To the warehouse, never to a customer (lib/whatsapp/cancel-flow.ts).
        name: "team_pull_order", purpose: "للمخزن: العميل لغى أوردر وهو Processing، يطلّعه من الورق ويدوس الزرار فيتلغي",
        body: PULL_BODY,
        example: ["يوسف", "24B4EF7B", "ساره، الجيزة", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)"],
        buttons: [PULL_DONE_BUTTON, PULL_LEFT_BUTTON],
    },
    {
        // To a moderator once a day as their shift starts: their «جاهز» opens the 24-hour window,
        // so the shipping answers sent to them that day are free text (lib/whatsapp/team-alerts.ts).
        name: "team_shift_start", purpose: "للمودريتور أول الشيفت: «جاهز» عشان رسايل متابعة الشحن توصله ببلاش طول اليوم",
        body: "صباح الخير يا {{1}} 👋\nشيفتك بدأ، والنهارده هتوصلك هنا ردود العملاء على رسايل متابعة الشحن عشان تحوّلها لجروب شركة الشحن.\nدوس «جاهز» عشان الرسايل توصلك طول اليوم.",
        example: ["مريم"],
        buttons: ["جاهز"],
    },
    {
        // To a moderator, not a customer: forwarded by them to the courier's group (lib/whatsapp/team-alerts.ts).
        name: "team_shipping_update", purpose: "للمودريتور: رد العميل على متابعة الشحن، جاهز يتبعت لجروب شركة الشحن",
        body: "📦 *متابعة شحنة: {{1}}*\nالبوليصة: {{2}}\nكود الأوردر: {{3}}\nالعميل: {{4}}\n\n{{5}}\n\n💬 ردود العميل: {{6}}\n\nبرجاء التنفيذ في أسرع وقت 🙏",
        example: ["تيليغراف", "123456789", "24B4EF7B", "ساره — 01012345678 — الجيزة", "⛔ العميل مش عايز الشحنة: برجاء إيقاف أي محاولات عليها ورجوعها مرتجع بسرعة.", "«مش عايزه» ← «مش هكون موجودة الأسبوع ده»"],
    },
    {
        // To a moderator on shift when work piles up, at most a few times a day (lib/whatsapp/workload-alerts.ts).
        name: "team_workload_alert", purpose: "للمودريتور: الشغل متأخر (أوردرات مستنية تأكيد، رسايل مستنية رد)، بحد أقصى كام مرة في اليوم",
        body: "🔔 *تنبيه شغل يا {{1}}*\n\nفيه شغل متأخر محتاج يتعمل دلوقتي:\n{{2}}\n\nبرجاء البدء فيه على طول 🙏",
        example: ["مريم", "📞 18 أوردر مستنيين تأكيد من أكتر من ساعتين، أقدمهم من 7 ساعات — 💬 9 عملاء كاتبين على الواتساب ومستنيين رد"],
    },
    {
        // To the moderators and the owners, the moment a courier says the customer dodged it or nobody paid the shipping (lib/shipping/loss-alerts.ts).
        name: "team_delivery_alert", purpose: "للمودريتورز والأونرز: عميل اتهرّب، أو شحنة راجعة من غير ما الشحن يتحصّل، لحظة بلحظة من شركات الشحن",
        body: "🚨 *تنبيه شحن يا {{1}}*\n\n{{2}}\n\nبرجاء التواصل مع العميل على طول، والتفاصيل على السيستم في صفحة متابعة الشحن.",
        example: ["مريم", "تهرّب: 24B4EF7B ساره 01012345678 (تليغراف) — رفض يستلم والشحن ما اتدفعش (85 ج): 7C1A90DE محمد 01112345678 (كنجارو)"],
    },
    {
        // To the moderator on shift: parcels that were not delivered, to call now (lib/shipping/loss-alerts.ts). The button opens their 24 hours: every case follows in full, and the next ones are free.
        name: "team_call_customer", purpose: "للمودريتور اللي في الشيفت: شحنات ما اتسلمتش ولازم حد يكلم أصحابها دلوقتي",
        body: "📞 *مطلوب مكالمة دلوقتي يا {{1}}*\n\n{{2}}\n\nكلّم العميل واتفق معاه على ميعاد، وبلّغ شركة الشحن، وسجّل النتيجة على السيستم.",
        example: ["مريم", "ما بيردش أو مش موجود (محاولة 2): 7C1A90DE محمد أحمد 01112345678 (تليغراف) — طلب ميعاد تاني: 24B4EF7B سارة علي 01012345678 (كنجارو)"],
        buttons: [CALLS_BUTTON],
    },
    {
        // To the owners after a search that found something, when their 24-hour window is closed (lib/finder/tell.ts).
        name: "team_new_products", purpose: "لأصحاب المتجر: نتيجة البحث عن منتجات جديدة، أحسن 3 بتقييمهم وسعرهم",
        body: "📋 *نتيجة البحث النهارده يا {{1}}*\n\nالبحث اللي شغّلته في السيستم خلص، ودي نتيجته:\n{{2}}\n\nالقرار والتفاصيل على السيستم في صفحة «منتجات جديدة».",
        example: ["عبدالله", "طقم أدوات مطبخ 43 قطعة (تقييم 75، بـ 449 ج) — رف فوق الميكروويف (تقييم 74، بـ 460 ج)"],
    },
    {
        // To the owners when products from the suppliers' channels passed Zuha's rules and the 24-hour window
        // is closed: «ابعتهم» opens it, and the products' pictures and messages follow free (lib/whatsapp/supplier-feed.ts).
        name: "supplier_feed_ready", purpose: "لأصحاب المتجر: منتجات جديدة من قنوات الموردين عدّت على قواعد زُهى، «ابعتهم» عشان توصل بالصور",
        body: "أهلاً يا {{1}} 👋\nفيه {{2}} منتج جديد من قنوات الموردين عدّوا على قواعد زُهى.\nدوس «ابعتهم» علشان يوصلوك هنا بالصور والتسعير.",
        example: ["عبدالله", "4"],
        buttons: ["ابعتهم"],
    },
    {
        // The answer to a return/exchange request (lib/requests/server.ts) when the customer has not
        // written in the last 24 hours; inside the window the owner's own text goes instead.
        name: "order_request_update", purpose: "رد على طلب استرجاع أو استبدال أو قطعة ناقصة (اتقبل، اترفض، الفلوس اتحولت)",
        body: "أهلاً {{1}} 🌸\nبخصوص طلب {{2}} على أوردرك رقم {{3}}:\n{{4}}\n\nلو عندك أي سؤال ابعتلنا هنا.",
        example: ["ساره", "استرجاع", "6D8BA1B2", "تم قبول طلب الاسترجاع ✅ المندوب هيجيلك خلال 2–4 أيام عمل يستلم طقم بلانشات خشب، وهيسلمك 830 جنيه."],
    },
    {
        name: "order_confirm_v5", purpose: "أوردر جديد، الخطوة 1 من 3: الأوردر بصور المنتجات والسعر، «كده تمام؟»",
        body: CONFIRM_V5_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655"],
        buttons: [STEP_YES_BUTTON, STEP_EDIT_BUTTON],
        imageHeader: true,
    },
    {
        name: "order_confirm_address", purpose: "أوردر جديد عنوانه ناقص: بيطلب العنوان الكامل بدل التأكيد",
        body: CONFIRM_ADDRESS_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655", "مدينة نصر، شارع عباس العقاد", "رقم العمارة، الدور ورقم الشقة (أو علامة مميزة جنبك)"],
        imageHeader: true,
    },
    {
        name: "order_duplicate", purpose: "العميل عنده أوردرين عندنا: الاتنين جنب بعض بحالتهم، يدمجهم ولا يلغي واحد ولا الاتنين",
        body: TWIN_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)", "655", "متأكد ولسه ما اتشحنش (اتطلب امبارح 9:20 م)", "طقم بلانشات خشب (عدد 2)", "480", "لسه ما اتأكدش (اتطلب النهارده 10:05 ص)", "1070", "1135"],
        buttons: [TWIN_MERGE_BUTTON, TWIN_ONE_BUTTON, TWIN_NONE_BUTTON],
        imageHeader: true,
    },
    {
        name: "order_duplicate_shipped", purpose: "العميل طلب تاني وأوردره الأول اتجهز أو اتشحن: عايز الاتنين ولا الجديد يتلغي",
        body: TWIN_OUT_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)", "655", "مع شركة الشحن من يوم الأربع", "طقم بلانشات خشب (عدد 2)", "480"],
        buttons: [TWIN_KEEP_BUTTON, TWIN_DROP_NEW_BUTTON],
        imageHeader: true,
    },
    {
        name: "order_confirm_v3", purpose: "أوردر جديد: تأكيد كاش عند الاستلام أو دفع انستا/محفظة بخصم 5٪، بصور المنتجات",
        body: CONFIRM_V3_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655", "مدينة نصر، شارع عباس العقاد، عمارة 12", "القاهرة", "622"],
        buttons: [CONFIRM_COD_BUTTON, CONFIRM_PREPAY_BUTTON, "إلغاء الطلب"],
        imageHeader: true,
    },
    {
        name: "confirmation_reminder_v2", purpose: "تذكير بالتأكيد: بصور المنتجات والمبلغ، وإن الطلب هيتلغي لو ماتأكدش",
        body: REMINDER_V2_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655"],
        buttons: ["تأكيد الطلب", "تعديل الطلب", "إلغاء الطلب"],
        imageHeader: true,
    },
    {
        name: "order_address_reminder", purpose: "تذكير بالعنوان الناقص: للي ماردش على رسالة العنوان",
        body: ADDRESS_REMINDER_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655", "مدينة نصر، شارع عباس العقاد", "رقم العمارة، الدور ورقم الشقة (أو علامة مميزة جنبك)"],
        imageHeader: true,
    },
    {
        name: "order_resume", purpose: "العميل كان أجّل الطلب ليوم بعيد، وجه وقته: نكمّل ولا نأجّل تاني",
        body: RESUME_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655"],
        buttons: [RESUME_YES_BUTTON, RESUME_LATER_BUTTON, "إلغاء الطلب"],
        imageHeader: true,
    },
    {
        // v2 without «إلغاء الطلب»: a customer who no longer wants it says so to
        // the moderator, who can still cancel; the button made cancelling the easy answer.
        name: "order_confirm_v4", purpose: "أوردر جديد: تأكيد بصور المنتجات والعنوان، من غير زرار إلغاء",
        body: CONFIRM_V2_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655", "مدينة نصر، شارع عباس العقاد، عمارة 12", "القاهرة"],
        buttons: ["تأكيد الطلب", "تعديل الطلب"],
        imageHeader: true,
    },
    {
        name: "order_confirm_v2", purpose: "أوردر جديد: تأكيد واضح بصور كل المنتجات والعنوان، وزرار تعديل",
        body: CONFIRM_V2_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655", "مدينة نصر، شارع عباس العقاد، عمارة 12", "القاهرة"],
        buttons: ["تأكيد الطلب", "تعديل الطلب", "إلغاء الطلب"],
        imageHeader: true,
    },
    {
        name: "order_confirm_photo", purpose: "أوردر جديد بصورة المنتج: برجاء التأكيد",
        body: CONFIRM_BODY,
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655"],
        buttons: ["تأكيد", "إلغاء الطلب"],
        imageHeader: true,
    },
    {
        name: "order_confirm", purpose: "أوردر جديد: برجاء التأكيد",
        body: "أهلاً {{1}}\nشكراً إنك طلبت من Zuha Store.\n\nبرجاء تأكيد طلبك:\n{{2}}\n\nالمطلوب عند الاستلام: {{3}} جنيه\n\nالرجاء الرد بكلمة «تأكيد» لتأكيد الأوردر.",
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)، طقم بلانشات خشب (عدد 2)", "655"],
        buttons: ["تأكيد", "إلغاء الطلب"],
    },
    {
        // The number is each store's own WhatsApp ({{4}}); the rule is the one in settings.ts (noInspection).
        name: "order_confirmed_v2", purpose: "الأوردر اتأكد من المكالمة: ومعاه إن الشحنة ماتتفتحش قبل الاستلام، ورقم التواصل",
        body: "تم تأكيد طلبك يا {{1}} ✅\nرقم الطلب: {{2}}\nهيتجهز ويتشحن خلال يومين عمل، وهنبعتلك رقم البوليصة أول ما يتشحن.\nالمطلوب عند الاستلام: {{3}} جنيه.\n\n📦 غير مسموح بفتح الشحنة قبل الاستلام، حفاظًا على المنتج من التلف وعلى التغليف.\nوفي حالة وجود أي مشكلة برجاء التواصل معنا واتساب على رقم {{4}} وهنساعدك على طول.",
        example: ["ساره", "24B4EF7B", "655", "01100354568"],
    },
    {
        name: "order_confirmed", purpose: "الأوردر اتأكد من المكالمة",
        body: "تم تأكيد طلبك يا {{1}} ✅\nرقم الطلب: {{2}}\nهيتجهز ويتشحن خلال يومين عمل، وهنبعتلك رقم البوليصة أول ما يتشحن.\nالمطلوب عند الاستلام: {{3}} جنيه.",
        example: ["ساره", "24B4EF7B", "655"],
    },
    {
        name: "order_shipped", purpose: "الأوردر اتشحن",
        body: "طلبك اتشحن يا {{1}} 🚚\nشركة الشحن: {{2}}\nرقم البوليصة: {{3}}\nالمندوب هيكلمك خلال 1 لـ 3 أيام. جهّز {{4}} جنيه عند الاستلام، ولو مش هتكون موجود ابعتلنا هنا.",
        example: ["ساره", "تيليغراف", "24B4EF7B", "655"],
    },
    {
        name: "delivery_failed", purpose: "المندوب ماقدرش يوصله",
        body: "يا {{1}}، المندوب حاول يوصلك طلبك رقم {{2}} النهارده بس ماقدرش.\nتحب نبعته تاني إمتى؟",
        example: ["ساره", "24B4EF7B"],
        buttons: ["بكرة", "بعد بكرة", "كلّموني"],
    },
    {
        name: "delivery_failed_photo", purpose: "المندوب ماقدرش يوصله (بصورة المنتج)",
        body: "يا {{1}}، المندوب حاول يوصلك طلبك النهارده بس ماقدرش:\n{{2}}\nرقم الطلب: {{3}}\n\nتحب نبعته تاني إمتى؟",
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)", "24B4EF7B"],
        buttons: ["بكرة", "بعد بكرة", "كلّموني"],
        imageHeader: true,
    },
    {
        name: "order_returning_photo", purpose: "الشحنة راجعة (بصورة المنتج)",
        body: "يا {{1}}، طلبك راجع لنا من شركة الشحن عشان ماقدرناش نوصلك:\n{{2}}\nرقم الطلب: {{3}}\n\nلو لسه عايزه، دوس «ابعتوه تاني» وهنرتب ميعاد جديد.",
        example: ["ساره", "مطحنة بن وتوابل (عدد 1)", "24B4EF7B"],
        buttons: ["ابعتوه تاني", "مش عايزه"],
        imageHeader: true,
    },
    {
        name: "order_returning", purpose: "الشحنة راجعة",
        body: "يا {{1}}، طلبك رقم {{2}} راجع لنا من شركة الشحن عشان ماقدرناش نوصلك.\nلو لسه عايزه، دوس «ابعتوه تاني» وهنرتب ميعاد جديد.",
        example: ["ساره", "24B4EF7B"],
        buttons: ["ابعتوه تاني", "مش عايزه"],
    },
    {
        name: "order_delivered_photo", purpose: "الأوردر اتسلم (بصورة زُهى وزرار تصفح المنتجات)",
        body: "طلبك وصل يا {{1}} ✅\nشكراً إنك اخترت {{2}}، ونتمنى المنتجات تعجبك.\nلو فيه أي حاجة في الطلب مش مظبوطة، دوس «فيه مشكلة» وهنحلها على طول.",
        example: ["ساره", "Zuha Store"],
        buttons: ["فيه مشكلة"],
        urlButtons: [{ text: "تصفح المنتجات", url: "https://www.zuhastore.com" }],
        imageHeader: true,
        fixedImage: "/whatsapp/zuha-order-delivered.jpg",
    },
    {
        name: "order_delivered", purpose: "الأوردر اتسلم",
        body: "طلبك وصل يا {{1}} ✅ شكراً إنك اخترت {{2}}.\nلو فيه أي حاجة في الطلب مش مظبوطة، دوس «فيه مشكلة» وهنحلها على طول.",
        example: ["ساره", "Zuha Store"],
        buttons: ["كله تمام", "فيه مشكلة"],
    },
    {
        name: "confirmation_reminder", purpose: "ما ردش على التأكيد",
        body: "يا {{1}}، لسه مستنيين تأكيدك على طلبك ({{2}}) عشان نشحنه.\nلو تمام دوس «تأكيد»، ولو مش عايزه دوس «إلغاء».",
        example: ["ساره", "مطحنة بن وتوابل"],
        buttons: ["تأكيد", "إلغاء"],
    },
];

export const templateDef = (name: string | null | undefined) => TEMPLATES.find(t => t.name === name) ||
    (name === "order_confirmation" ? { ...TEMPLATES.find(t => t.name === "order_confirm")!, name, buttons: ["تأكيد"] } : undefined);

/** The text the customer reads: the template with its values filled in. */
export function renderTemplate(name: string, params: string[], brand?: Brand | null): string | null {
    const d = templateDef(name);
    const t = d ? templateFor(d, brand) : null;
    return t ? t.body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? "") : null;
}

/** The body Meta's API expects for creating a template; a photo header needs an uploaded sample. */
export function templatePayload(def: TemplateDef, headerHandle?: string, brand?: Brand | null) {
    const t = templateFor(def, brand);
    const components: Record<string, unknown>[] = [];
    if (t.imageHeader && headerHandle) components.push({ type: "HEADER", format: "IMAGE", example: { header_handle: [headerHandle] } });
    components.push({ type: "BODY", text: t.body, example: { body_text: [t.example] } });
    const buttons = [
        ...(t.buttons || []).map(text => ({ type: "QUICK_REPLY", text })),
        ...(t.urlButtons || []).map(b => ({ type: "URL", text: b.text, url: b.url })),
    ];
    if (buttons.length) components.push({ type: "BUTTONS", buttons });
    return { name: t.name, language: "ar", category: "UTILITY", components };
}
