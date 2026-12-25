import { PLACE_NAMES, foldPlace } from "@/lib/egypt-places";
import { KANGAROO_CITIES } from "@/lib/shipping/kangaroo-cities";

/**
 * Reads an Egyptian address the way a courier does, with plain rules and no AI:
 * the area, the street, the building, the floor, the apartment and the landmark
 * it names. It decides, before the confirmation goes out, whether an address is
 * good enough to deliver to, and it recognises an address in a WhatsApp message
 * (lib/whatsapp/confirm-flow.ts).
 *
 * The owner's rule (December 2026): an address needs
 *   an area  +  a street  +  (building, floor and apartment  OR  a landmark).
 *
 * What stands for a street where there are none:
 *  - planned cities and compounds: مجموعة، مجاورة، الحي ٨، بلوك، كمبوند…;
 *  - villages: the village itself (its streets have no names);
 *  - a plot numbered inside its district («١٦٢ج حدائق الأهرام»);
 *  - a building with its landmark, or with its floor and apartment: these are
 *    delivered as often as the ones with a street (84-87% of 414 parcels).
 * A villa, or a house known by its owner's name, needs no floor or apartment.
 *
 * It was written against 12,000 of the store's real addresses. It works on
 * folded text (one alef, one ya, no ta marbuta, Latin digits), so spelling
 * differences do not matter; every word list below is written folded.
 */

export type AddressPart = "area" | "street" | "building" | "floor" | "apartment" | "landmark";

export interface AddressReading {
    /** Each part as it was found in the (folded) text; null when it is not there. */
    area: string | null;
    street: string | null;
    /** What stands for the street in a planned city: «مجموعة ٥٤»، «الحي السابع»، «كمبوند…». */
    block: string | null;
    building: string | null;
    floor: string | null;
    apartment: string | null;
    landmark: string | null;
    /** The area is one we know, or was called one («منطقة…»، «قرية…»), not a guess from the words left over. */
    known: boolean;
    /** A villa, or a house with its owner's name: no floor or apartment needed. */
    house: boolean;
    /** A village: its streets have no names. */
    village: boolean;
    /** The building is only a number on its own («٣٣»), so it may be anything. */
    loose: boolean;
    /** Good enough to deliver to, by the rule. */
    complete: boolean;
    /** What to ask the customer for, in the order they would write it. */
    missing: AddressPart[];
    /** A location link was sent (Google Maps). */
    link: boolean;
    /** How many different parts were said with their own words («شارع…»، «الدور…»، a known area…), not guessed from what was left. */
    marks: number;
    /** The street is only a name after a number («٤٧ سليم الأول»): fine in an address, not proof that a message is one. */
    implicit: boolean;
    /** Words that belong to no part («ممكن أعرف السعر»): how much of the text is not an address. */
    other: number;
}

/** Which parts the owner insists on (Settings → WhatsApp). The area and a way to the door always are. */
export interface AddressRule {
    street: boolean;
    floor: boolean;
    apartment: boolean;
}
export const ADDRESS_RULE: AddressRule = { street: true, floor: true, apartment: true };

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

const STREET = set(`شارع الشارع شارعه بشارع لشارع وشارع شار شاع شارغ شاراع شارعع شاررع شراع شرع سارع شارح ش طريق الطريق كورنيش الكورنيش حاره الحاره حارت زقاق عطفه العطفه
    درب الدرب سكه السكه ممر الممر محور المحور ميدان الميدان امتداد تقاطع street st str road rd corniche square`);
/** «متفرع من شارع…»: what follows is a street. */
const BRANCH = set("متفرع المتفرع متفرعه المتفرعه متفرغ متفرعمن موازي الموازي موازيه يتفرع تفرع");
const BUILDING = set("عماره العماره عمارع عمارت عمارا عماير عقار العقار مبني المبني مبنا برج البرج بلوك البلوك بلك block building bldg bld blg tower");
const HOME = set("بيت البيت منزل المنزل بمنزل ببيت house home");
const VILLA = set("فيلا الفيلا فلا فله فيله غيلا فيلل فيلات villa vila دوبلكس duplex townhouse twinhouse");
const FLOOR = set("الدور دور الدوز الدزر الضور الدرو الطابق طابق بالدور والدور لدور floor flr fl");
/** A floor said without «الدور». */
const FLOOR_WORD = set("الارضي ارضي الروف روف رووف البدروم بدروم");
const APARTMENT = set("شقه الشقه شقت سقه شفه الشفه وشقه بشقه شقا apt apartment appartment flat");
/** Units that count as the apartment only with a number after them. */
const UNIT = set("وحده الوحده مكتب غرفه استوديو استديو عياده محل unit office");
const PREP = set(`بجوار بجوا بجور يجوار لجوار جوار بجوارر بجانب جانب جنب جمب بجنب بجمب جنبه جمبه امام امم قدام قدامه قصاد مقابل المقابل بمقابل خلف وخلف ورا وراه
    عند فوق تحت اعلي باعلي اعلا واعلي اسفل باسفل واسفل بالقرب قرب قريب قريبه ناصيه ناصيته الناصيه مواجه مواجهه بمواجهه بين مابين بعد وبعد قبل وقبل وش
    نهايه بدايه اتجاه ضهر بضهر ظهر بظهر ملاصق وامام وبجوار وجنب وقدام وعند ناحيه near beside behind opposite next above under infront`);
/** Said of a place along a street, not a landmark by itself: «اول الشارع»، «اخر شارع كذا». */
const ALONG = set("اول اخر تاني ثاني تالت ثالث رابع نص منتصف وسط علي ع عل");
const POI = set(`مسجد المسجد مسجدد جامع الجامع زاويه مصلي كنيسه الكنيسه كنيست مطرانيه دير مدرسه المدرسه مدارس المدارس حضانه الحضانه صيدليه الصيدليه صيداليه
    الصيداليه صيدليات صيدلي مستشفي المستشفي مستشفا مستوصف عياده عيادات معمل معامل بنك البنك مصرف مول المول سنتر السنتر مجمع المجمع ماركت سوبر سوبرماركت
    السوبر هايبر هايبرماركت الهايبر اسواق بقاله بقال جزاره جزار الجزار كازيون كارفور قهوه القهوه مقهي كافيه كافيتريا كافتريا كوفي مطعم المطعم كشري حلواني الحلواني حلوني الحلوني حلويات
    فرن الفرن مخبز المخبز مخابز افران بنزينه البنزينه بنزين البنزين محطه المحطه موقف الموقف مزلقان المزلقان كوبري الكوبري كبري الكبري نفق النفق مطلع
    قسم القسم نقطه مطافي المطافي نادي النادي جامعه الجامعه كليه الكليه معهد المعهد محكمه المحكمه نيابه سنترال السنترال بريد البريد بوسته البوسته بوسطه البوسطه
    مكتبه المكتبه مصنع المصنع شركه الشركه مخزن المخزن ورشه الورشه معرض المعرض محل المحل محلات توكيل سينما مسرح فندق الفندق قاعه القاعه استاد الاستاد
    ملعب ملاعب حديقه الحديقه جنينه مقابر المقابر مدافن المدافن سور مجلس المجلس ديوان مديريه اداره الاداره نقابه جمعيه الجمعيه هييه مصلحه
    السجل المرور مترو المترو ترعه الترعه خزان الخزان كشك جراج مغسله ترزي كوافير صالون حلاق الحلاق مزرعه مزرعت مضرب مطبعه المطبعه مطحن طاحونه الطاحونه مكنه
    سوق السوق ساحه الساحه دوار الدوار رست الرست استراحه الاستراحه عصير فودافون اورانج اتصالات كنتاكي ماكدونالدز بيتزا جيم مطار المطار مينا المينا مشتل المشتل ثلاجه مقله مقام المقام
    اكاديميه الاكاديميه ساقيه مكتب المكتب الحزب مقر معصره موبيليات موبليات مجوهرات
    mosque masjid church school pharmacy hospital clinic bank mall market supermarket hypermarket cafe restaurant station club university academy hotel gym`);
/** Where people have things delivered: named by itself, it is the building and the landmark at once. */
const WORKPLACE = /^(ال)?(مول|مستشفي|جامعه|كليه|مصنع|شركه|فندق|مدرسه|معهد|نادي|بنك|مجمع|مكتب|محكمه|سنترال|مديريه|اداره|نقابه|محل|معرض|صيدليه|صيداليه|مطعم|كافيه|كافيتريا|كافتريا|عياده|معمل|ورشه|مخزن|سنتر|توكيل|مكتبه|مزرعه|هييه|جمعيه|اكاديميه|مجوهرات|mall|hospital|university|hotel|bank|school|pharmacy|restaurant|cafe|clinic|academy)$/;
/** «مركز شباب» is a landmark; «مركز طنطا» is where the village is. */
const CENTRE = set("شباب الشباب شرطه الشرطه طبي الطبي تجاري التجاري صيانه صيانت اشعه الاشعه تدريب التدريب بحوث البحوث صحي الصحي خدمه خدمات ثقافي اسلامي الاسلامي قلب هندسي الهندسي اعلام الاعلام تاهيل التاهيل");

/** Planned cities: with a number or an ordinal after them, they stand for the street. */
const BLOCK = set(`الحي حي بالحي مجاوره المجاوره مجاورت مجوره مجاورره مجموعه المجموعه المنطقه منطقه المرحله مرحله قطعه القطعه الشطر شطر البوابه بوابه نموذج النموذج
    قطاع القطاع كيلو الكيلو السياحيه المربع مربع بارسل group phase zone gate district hay`);
/** Named groups of buildings: they are the area and the street at once. */
const COMPLEX = set(`كمبوند الكمبوند كومباوند كمباوند كومبوند كمبونت كومبونت كومبند كومبوندد كمبوندد compound عمارات العمارات مساكن المساكن اسكان الاسكان مشروع المشروع ابراج الابراج
    تعاونيات التعاونيات منتجع قريهسياحيه`);
/** «ميراج سيتي»، «جاردينيا هايتس»: a compound named without the word. */
const COMPLEX_NAME = set(`سيتي هايتس ريزيدنس ريزيدنسي ريزندنس ريزدنس ريزدينس بلازا تاون هيلز جاردنز بارك فيو ليك ليكس ريزورت فيلدج فاليو كورت
    city heights residence residences plaza town hills gardens park view lake lakes resort`);
/** Numbered phases of planned districts: «الياسمين ٦»، «سكن مصر ٢»، «ابني بيتك الرابعة». */
const PHASED = set(`الياسمين ياسمين البنفسج بنفسج النرجس نرجس اللوتس الاندلس القرنفل الاكاديميه الجولف جاردينيا جاردينيز السلام سلام الشروق الرحاب مبارك بيتك مصر جنه الوطن المستقبل الفردوس`);
const VILLAGE = set("قريه القريه قريت قريهه قربه بقريه عزبه العزبه عزبت عذبه غزبه كفر الكفر نجع النجع ميت منشاه المنشاه منشات نزله نزلت كوم محله نواحي بلده village");
const AREA = set("مدينه المدينه مدنيه مدينت بمدينه منشيه المنشيه حدايق الحدايق خدايق زهرا ضاحيه تقسيم ارض مركز مركزز مزكر بندر جزيره عرب شبرا");
/** Part of the building: the number after it is not the building's. */
const ENTRANCE = set("مدخل المدخل باب entrance");
const LIFT = /^(السلم|سلم|الاسانسير|اسانسير|الاصانصير|الاسنسير|الاسانسيز|اسنسير)$/;
const NUMBER_WORD = set("رقم رفم نمره رقمها رقمه no number num");
/** Never a name: grammar, and what customers add about the delivery. */
const STOP = set(`من في ف الي ال و او ثم مع علي ع عل عن هو هي هنا هناك ده دي دا اللي التي الذي اسمه اسمها يوجد فيه فيها بها به منه منها كده كدا بس لو سمحت سمحتم ممكن ياريت يا ريت داخل بداخل جوا
    العنوان عنوان عنواني عنوانى بالتفصيل محافظه المحافظه محافظت مصر العربيه جمهوريه egypt governorate the of and in at el al wa
    رقم تليفون التليفون تلفون موبايل الموبايل محمول ت تيليفون فون خط ارقام واتس واتساب الواتس الواتساب
    شكرا وشكرا متشكر ملحوظه ملاحظه ملاحظات هام مهم هامه جدا رجا برجا الاتصال اتصال اتصل يتصل يتصلو يكلمني كلمني الرد يرد قبلها
    المندوب مندوب معاينه المعاينه التسليم تسليم التوصيل توصيل الاستلام استلام الدفع دفع الاوردر اوردر الطلب طلب المنتج منتج ساعه الساعه يوم ايام بكره بكرا النهارده ميعاد الميعاد
    صباحا مسا مساا ظهرا عصرا ص العصر الظهر المغرب العشا الصبح بليل مباشره مباشرا مباشرتا
    رييسي الرييسي الرييسيه رييسيه عمومي العمومي العام الجديد الجديده القديم القديمه الكبير الكبيره الصغير يمين شمال اليمين الشمال الشرقيه الغربيه البحريه القبليه بحري قبلي`);
const TITLE = set("استاذ الاستاذ ا د م دكتور الدكتور دكتوره الدكتوره مهندس المهندس الحاج الحج حاج حج الحاجه حاجه مدام مستر المستر المستشار مستشار لوا اللوا عميد العميد كابتن الكابتن باسم اسم باسمي صاحب صاحبه ملك عايله عيله العيله ام ابو");
const ORDINAL = /^(ال)?(اول|اولي|تاني|تانيه|ثاني|ثانيه|تالت|تالته|ثالث|ثالثه|ثالت|رابع|رابعه|خامس|خامسه|سادس|سادسه|ساتت|سابع|سابعه|تامن|تامنه|ثامن|ثامنه|تاسع|تاسعه|عاشر|عاشره|حادي|حداشر|اتناشر|تلتاشر|اربعتاشر|خمستاشر|ستاشر|سبعتاشر|تمنتاشر|تسعتاشر|عشرين|اخير)$/;
const COUNT = /^(واحد|واحده|اتنين|اثنين|اتنان|اثنان|تلاته|ثلاثه|تلات|اربعه|اربع|خمسه|خمس|سته|ست|سبعه|سبع|تمانيه|ثمانيه|تمنيه|تمن|تسعه|تسع|عشره|عشر|حداشر|اتناشر|تلتاشر|اربعتاشر|خمستاشر|ستاشر|سبعتاشر|تمنتاشر|تسعتاشر|عشرين|تلاتين|ثلاثين|اربعين|خمسين|ستين|one|two|three|four|five|six)$/;
const SIDE = set("يمين اليمين اليمن شمال الشمال يسار اليسار وسط الوسط ناحيه الجمب right left");
/** Months inside a name: «٦ أكتوبر»، «شارع ٢٦ يوليو»، «١٥ مايو». */
const DATE = set("اكتوبر مايو يوليو يناير رمضان ابريل يونيو فبراير مارس سبتمبر نوفمبر ديسمبر اغسطس october may");
/** What comes after «بعد» or «قبل» when the customer means a time, not a place. */
const ABOUT_TIME = /^(حضرتك|حضرتكم|حضراتكم|الطلب|الاوردر|البضاعه|المنتج|الحاجه|اللزوم|اد|قد|ايه|كام|شويه|اذنك|اذنكم|الضهر|الشحن|الساعه|ساعه|الاستلام|التسليم|الظهر|العصر|المغرب|العشا|الدفع|المعاينه|معاينه|الاتصال|ميعاد|يوم|كده|كدا|بكره|بكرا|الشغل|وصول|الوصول|التوصيل|الدخول|ما|ميجي|الجمعه|السبت|رمضان|العيد|دلوقتي)$/;

/** Addresses typed in Latin letters, English or Franco. */
const LATIN: [RegExp, string][] = [
    [/\b(share3|shar3|shara3|sharea|shera3|shari3|shar3a)\b/g, "شارع"], [/\b(3omara|3mara|3emara|omara|emara|amara|3omaret|omaret)\b/g, "عماره"],
    [/\b(sha2a|sha2et|sha2a|shaqa|sh2a|shaka|shakka)\b/g, "شقه"], [/\b(el ?dor|al ?dor|dor|eldoor|el ?door)\b/g, "الدور"],
    [/\b(gamb|ganb)\b/g, "جمب"], [/\b(odam|2odam|oudam|amam)\b/g, "امام"], [/\b(khalf|5alf)\b/g, "خلف"], [/\bfo2\b/g, "فوق"], [/\b(ta7t|taht)\b/g, "تحت"],
    [/\b(7ay|7ai)\b/g, "الحي"], [/\bborg\b/g, "برج"], [/\b(kafr el|kafr al|kafr)\b/g, "كفر"], [/\b(ezbet|ezbat|ezba)\b/g, "عزبه"], [/\b(masged|masgid|gama3|game3)\b/g, "مسجد"], [/\b(madrasa|madraset|madrset)\b/g, "مدرسه"],
    [/\bin front of\b/g, "امام"], [/\bnext to\b/g, "بجوار"], [/\btown ?house\b/g, "townhouse"], [/\btwin ?house\b/g, "twinhouse"],
    [/(تاون|توين) ?(هاوس|هوس)/g, "فيلا"],
];

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

/** A governorate's name alone does not say which area. */
const GOV_ONLY = set("القاهره الجيزه الاسكندريه اسكندريه القليوبيه الدقهليه دقهليه الشرقيه الغربيه المنوفيه منوفيه البحيره مصر جيزه قاهره قليوبيه بحيره cairo giza alexandria alex");
/** Names that are streets, squares or plain words far more often than areas. */
const NOT_A_PLACE = set("ناصر التحرير الفتح الشهدا الطور الساعه بحري الحريه الرياض");
/** Places the couriers' lists do not have, from the store's own orders: Cairo, Giza and Alexandria first. */
const MORE_METRO = `دير الملاك|غمره|الفجاله|رمسيس|العتبه|الحسين|الازهر|السيده عايشه|السيده نفيسه|فم الخليج|المغربلين|الدراسه
|الحلميه|حلميه الزيتون|سراي القبه|حمامات القبه|منشيه البكري|منشيه التحرير|النعام|الالف مسكن|الف مسكن|جسر السويس|النزهه الجديده|النزهه|هليوبوليس|هليوبليس|شيراتون|مساكن شيراتون|الماظه|ارض الجولف|روكسي|تريومف|سانت فاتيما|صلاح سالم
|عباس العقاد|مكرم عبيد|مصطفي النحاس|الحي السابع|الحي الثامن|الحي التامن|الحي العاشر|زهرا مدينه نصر|عزبه الهجانه|الواحه|التبه|المثلث|عباسيه
|دجله|دجله المعادي|سرايات المعادي|المعادي الجديده|ثكنات المعادي|صقر قريش|زهرا حلوان|عين حلوان|وادي حوف|اطلس|المشروع الامريكي|عرب غنيم|دار السلام|الملك الصالح|المنيل|الروضه|وراق الحضر|وراق العرب|جزيره الوراق
|الاسمرات|الهضبه الوسطي|الهضبه العليا|الخلفاوي|دوران شبرا|سانت تريزا|المظلات|السبتيه|السواح|الاميريه|عزبه النخل الغربيه|عزبه النخل الشرقيه|عين شمس الغربيه|عين شمس الشرقيه|النهضه|اسبيكو|المستقبل|مدينه المستقبل|العاصمه الاداريه|دار مصر|سكن مصر|القرنفل|البنفسج|الياسمين|اللوتس|النرجس|الاندلس|جنوب الاكاديميه|غرب الجولف|غرب ارابيلا|الشويفات|القطاميه|التجمع|الاخا|مدينه تبارك|امتداد رمسيس|مايو|15 مايو
|الكيت كات|ميت عقبه|ارض اللوا|البراجيل|المعتمديه|كفر حكيم|بشتيل|برك الخيام|ام بيومي|معادي العرب|نزله السمان|نزله البطران|الرمايه|حدايق الاهرام|هضبه الاهرام|المنصوريه|الطوابق|التعاون|المريوطيه|مريوطيه|العريش فيصل|ترسا|الكونيسه|المنيب|ابو قتاده|بين السرايات|سوق السيارات|دريم لاند|بالم هيلز|الحصري|حي الاشجار|غرب سوميد|ابني بيتك|دهشور|حدايق اكتوبر|حدايق زايد|جاردينيا|زايد|بيفرلي هيلز|بفرلي هيلز|الخمايل|نيو جيزه|زهرا اكتوبر|المنوات|شبرامنت|طموه|ذات الكوم|برقاش|ام المصريين|الكوم الاخضر|كفر الجبل|ناهيا
|كامب شيزار|كليوباترا|الابراهيميه|الازاريطه|الشاطبي|سابا باشا|زيزينيا|بولكلي|فلمنج|جناكليس|شدس|المنشيه|راس التين|كوم الدكه|سبورتنج|مصطفي كامل|جرين بلازا|السيوف شماعه|سيدي بشر قبلي|سيدي بشر بحري|شاطي النخيل|ابو يوسف|الكيلو 21|الكيلو 26|ابيس|مرغم|الناصريه|سيدي كرير|الراس السودا|الفلكي|عزبه سعد|المندره قبلي|المندره بحري|محطه مصر|محطه الرمل|طوسون
|nasr city|maadi|zahraa el maadi|zahraa elmaadi|new maadi|heliopolis|masr el gedida|new cairo|tagamoa|tagamo|fifth settlement|5 settlement|first settlement|october|6 october|sheikh zayed|shiekh zayed|zayed|haram|faisal|fisal|dokki|mohandessin|mohandeseen|mohandessen|zamalek|agouza|imbaba|shubra|shobra|ain shams|mokattam|moqattam|rehab|madinaty|madinty|shorouk|el shorouk|obour|badr city|helwan|smouha|smoha|sidi bishr|sidi beshr|sidi gaber|miami|gleem|louran|loran|stanley|roushdy|rushdy|agami|mandara|montaza|asafra|sporting|cleopatra|kafr abdou|bolkly|bolkli|mustafa kamel|المطريه|الصف|بدر|الجماليه|العبور|العبور الجديده|محور المشير|مدينه السلام|ard el lewa|ard el lewaa|manial|nozha|abbassia|zeitoun|marg|festival city|gardenia|dreamland|downtown|garden city`;
/** The same, everywhere else: quarters and villages, where a landmark is enough. */
const MORE_OTHER = `المشايه|توريل|حي الجامعه|ميت خميس|جديله|سندوب
|حي الزهور|حي المناخ|حي العرب|حي الافرنج|الافرنج|حي الشرق|حي الضواحي|حي الجنوب|التلاتيني|الحكر|ارض الجمعيات|نفيشه|حي السلام|الشيخ زايد|المحطه الجديده|ابو سلطان|سرابيوم|السلام|فيصل|الصباح|حوض الدرس|الملاحه|مدينه الفردوس|القوميه|حي مبارك|فلل الجامعه|شيبه النكاريه|كفر المحمديه|المنتزه|سبرباي|محله مرحوم|سيجر|كفر عصام|قحافه|ستوته|البر الشرقي|البر الغربي|ميت خاقان|شنوان|كمشيش|دسونس|شبرا دمنهور|قرطسا|ابو الريش|لوران|دملاش|برشوم|جمصه|النعنعيه|راس البر|السياله|السنانيه|باب الحرس|شطا|الاعصر|دماريس|الياقوت
|المحاريق|الدهار|السقاله|الممشي|الاحيا|الكوثر|الهضبه|نبق|هضبه ام السيد|حدبه|الرويسات|الشيخ عمر`;
const ENGLISH_TOWNS = "mansoura|tanta|zagazig|damanhour|hurghada|sharm|sharm el sheikh|luxor|aswan|assiut|sohag|qena|minya|new minya|fayoum|beni suef|port said|ismailia|suez|damietta|banha";

/** Streets everyone names without «شارع»; the ones that are also places above are the area and the street at once. */
const FAMOUS_STREETS = set(`عباس_العقاد مكرم_عبيد مصطفي_النحاس مصطفي_النحاص يوسف_عباس ذاكر_حسين احمد_فخري حسنين_هيكل صلاح_سالم جسر_السويس احمد_عصمت التسعين التسعين_الجنوبي التسعين_الشمالي
    جامعه_الدول جامعه_الدول_العربيه خاتم_المرسلين عثمان_محرم عز_الدين_عمر ترعه_المريوطيه المريوطيه مريوطيه اللبيني العشرين التلاتيني الثلاثيني الخمسين جمال_عبد_الناصر خالد_بن_الوليد
    ملك_حفني سيف_اليزل حافظ_بدوي احمد_عرابي احمد_حلمي رمسيس البحر_الاعظم الملك_فيصل الترعه_البولاقيه الترعه_البولاقيه سليم_الاول الهرم فيصل الاتوستراد faisal haram`);

/** Cities that streets are named after: «ش بورسعيد» in Cairo does not say Port Said. */
const STREET_CITIES = set("بورسعيد بور_سعيد السويس الاسماعيليه دمياط المنصوره طنطا اسيوط سوهاج قنا اسوان الاقصر الفيوم المنيا بنها الزقازيق دمنهور السودان بني_سويف");
/** Planned districts and compounds: the plot or the building number is enough there, streets are rarely used. */
const PLANNED = /(الياسمين|البنفسج|النرجس|اللوتس|القرنفل|النخيل|الاندلس|بيت الوطن|غرب الجولف|جنوب الاكاديميه|غرب ارابيلا|الشويفات|المعراج|مدينتي|الرحاب|دار مصر|سكن مصر|جاردينيا|حي الاشجار|ابني بيتك|دريم لاند|مدينه المستقبل|اسكان المستقبل|نيو جيزه|بيفرلي هيلز|بفرلي هيلز|madina?ty|rehab|gardenia|dreamland)/;

/** Streets that say their area by themselves. */
const STREET_AREA: [RegExp, string][] = [
    [/الترع[هت] البولاقيه|البولاقيه/, "شبرا"], [/اللبيني/, "الهرم وفيصل"], [/المرغني|شارع الحجاز|ش الحجاز|شارع الثوره|ش الثوره/, "مصر الجديده"],
    [/البطل احمد|جامع[هت] الدول|شارع شهاب|ش شهاب|ميدان لبنان/, "المهندسين"], [/التسعين/, "التجمع الخامس"], [/شارع المعز|ش المعز|الغوريه|خان الخليلي/, "الجماليه"],
    [/خاتم المرسلين/, "العمرانيه"], [/القصر العيني|قصر العيني/, "السيده زينب"],
];

/** Built-up places where «عزبة» or «كفر» is a district with named streets, not a village. */
const URBAN_GIZA = set(`الهرم فيصل الدقي المهندسين العجوزه امبابه بولاق_الدكرور الوراق العمرانيه الطالبيه المنيب الكيت_كات ارض_اللوا ساقيه_مكي المريوطيه صفط_اللبن ترسا كفر_طهرمس المنيره_الغربيه
    6_اكتوبر السادس_من_اكتوبر اكتوبر حدايق_اكتوبر الشيخ_زايد زايد حدايق_الاهرام شبرا_الخيمه بهتيم مسطرد الخصوص العبور مدينه_العبور`);

/** `urban`: Cairo, Giza and Alexandria. `small`: elsewhere, and not a town: a village or a quarter. */
interface Known { words: string[]; name: string; gov: boolean; urban: boolean; small: boolean }
/** First word → the names that start with it, longest first. */
const PLACE_INDEX: Map<string, Known[]> = (() => {
    type Kind = "urban" | "town" | "small";
    const names = new Map<string, Kind>();
    const add = (raw: string, kind: Kind) => {
        const n = foldAddress(raw).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        if (n.length < 3 || NOT_A_PLACE.has(n)) return;
        const k = names.get(n) ?? (URBAN_GIZA.has(n.replace(/ /g, "_")) ? "urban" : kind);
        names.set(n, k);
        // «المنصورة» is also written «منصورة».
        if (n.startsWith("ال") && !n.includes(" ") && n.length >= 7 && !NOT_A_PLACE.has(n.slice(2)) && !names.has(n.slice(2))) names.set(n.slice(2), k);
    };
    PLACE_NAMES.forEach(p => add(p.name, ["Cairo", "New Cairo", "Alexandria"].includes(p.gov) ? "urban" : "town"));
    ENGLISH_TOWNS.split("|").forEach(n => add(n, "town"));
    MORE_METRO.split("|").forEach(n => add(n, "urban"));
    MORE_OTHER.split("|").forEach(n => add(n, "small"));
    Object.entries(KANGAROO_CITIES).forEach(([g, list]) => list.forEach(([, n]) => add(n.replace(/\s*[(-].*$/, ""), g === "القاهرة" || g === "الاسكندرية" ? "urban" : /الجيزة|القليوبية/.test(g) ? "town" : "small")));
    const index = new Map<string, Known[]>();
    for (const [name, kind] of names) {
        const words = name.split(" ");
        index.set(words[0], [...(index.get(words[0]) || []), { words, name, gov: GOV_ONLY.has(name), urban: kind === "urban", small: kind === "small" }]);
    }
    for (const list of index.values()) list.sort((a, b) => b.words.length - a.words.length);
    return index;
})();
/** Long names, for the ones written a letter off («النجمع الخامس»). */
const LONG_PLACES: Known[] = [...PLACE_INDEX.values()].flat().filter(k => !k.gov && k.name.length >= 7);

/** A word without its dots: «المطربه» and «المطريه» have the same shape. */
const shape = (w: string) => w.replace(/[بتثني](?!$)/g, "ب").replace(/[جحخ]/g, "ح").replace(/ذ/g, "د").replace(/ز/g, "ر").replace(/ش/g, "س").replace(/ض/g, "ص").replace(/ظ/g, "ط").replace(/غ/g, "ع").replace(/ق/g, "ف");
const BY_SHAPE: Map<string, string> = new Map([...PLACE_INDEX.values()].flat().filter(k => !k.gov && !k.small && k.words.length === 1 && k.name.length >= 6 && /^ال/.test(k.name)).map(k => [shape(k.name), k.name]));

// ---------------------------------------------------------------------------
// Text → tokens
// ---------------------------------------------------------------------------

/** One spelling for every letter people mix up, Latin digits, no diacritics or direction marks. */
export function foldAddress(s: string): string {
    return foldPlace(String(s || "")
        .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
        .replace(/[ھہە]/g, "ه").replace(/ک/g, "ك").replace(/ی/g, "ي").replace(/ڤ/g, "ف").replace(/ء/g, "")
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0)))
        .toLowerCase();
}

type Role = AddressPart | "block" | "skip";
interface Tok { w: string; num: boolean; sep: boolean; soft: boolean; suffix?: string; role?: Role; code?: boolean; glued?: boolean; unit?: boolean }

const PHONE = /(?:(?:\+|00)?2[\s-]?)?0?1[0125](?:[\s-]?\d){8}(?!\d)/g;
/** A map link, or a place in Egypt by its coordinates. */
const LINK = /https?:\/\/\S+|maps\.app\.goo\.gl\S*|goo\.gl\/maps\S*|(?<![\d.])(?:2[2-9]|3[01])\.\d{4,}\s*,\s*(?:2[4-9]|3[0-6])\.\d{4,}/gi;
/** Markers people mistype by a letter («عناره»، «مجوره»), trusted only with a number after them. */
const NEAR_MARKERS = ["عماره", "العماره", "الدور", "الطابق", "مجاوره", "المجاوره", "مجموعه", "المجموعه", "الشقه", "بلوك"];

function within1(a: string, b: string): boolean {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++edits > 1) return false;
        if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
}

const isMarker = (w: string) => STREET.has(w) || BUILDING.has(w) || FLOOR.has(w) || APARTMENT.has(w) || HOME.has(w) || VILLA.has(w) || PREP.has(w) || POI.has(w)
    || BLOCK.has(w) || COMPLEX.has(w) || VILLAGE.has(w) || AREA.has(w) || BRANCH.has(w) || ENTRANCE.has(w) || STOP.has(w) || UNIT.has(w);

function tokenize(text: string): Tok[] {
    let t = foldAddress(String(text || "").replace(/\\n/g, "\n").replace(LINK, " ، ")
        // «شرقيةقرية الطيبة»: a ta marbuta ends its word.
        .replace(/ة(?=[\u0621-\u064a])/g, "ة ")).replace(PHONE, " ، ")
        // «برج (٢) الدور السابع»: brackets are only spaces. «الكيلو ٤.٥» is one number.
        .replace(/[()[\]{}"'«»]/g, " ").replace(/(كيلو|الكيلو)\s*(\d+)\s*[.,،/]\s*(\d)\b/g, "$1 $2");
    if (/[a-z]/.test(t) || /تاون|توين/.test(t)) for (const [re, to] of LATIN) t = t.replace(re, to);
    const out: Tok[] = [];
    const word = (w: string) => out.push({ w, num: false, sep: false, soft: false });
    const re = /(\d+)|([a-z]+)|([\u0621-\u064a\u066e-\u06d3]+)|(\n+)|([^\s])/gu;
    let m: RegExpExecArray | null;
    let prevEnd = -1;
    while ((m = re.exec(t))) {
        const joined = m.index === prevEnd;
        prevEnd = m.index + m[0].length;
        const last = out[out.length - 1];
        if (m[1]) {
            // «B56»، «C2»: one code, as written on the building.
            if (joined && last && !last.num && !last.sep && /^[a-z]{1,2}$/.test(last.w)) {
                last.w += m[1]; last.code = true;
                // «31B02»، «A223»: the code of a unit, building and apartment at once.
                const before = out[out.length - 2];
                if (before?.num && last.glued) { last.w = before.w + last.w; out.splice(out.length - 2, 1); last.unit = true; }
                else if (m[1].length >= 3) last.unit = true;
                continue;
            }
            out.push({ w: m[1], num: true, sep: false, soft: false });
        } else if (m[2] || m[3]) {
            const w = m[2] || m[3];
            // «185د»، «12ج»، «10D»: the letter belongs to the number («5ش» and «3مج4» do not).
            const next = t[prevEnd];
            if (joined && last?.num && !last.suffix && (/^(th|st|nd|rd)$/.test(w) || (w.length <= 2 && !/^(ش|شق|مج|م|ع)$/.test(w) && !(next && /\d/.test(next))))) { last.suffix = w; continue; }
            // «شارعالنصر»، «شارمحسن»: the marker written onto the name.
            const glued = /^(شارع|شار|عماره|الدور|شقه|بجوار|قريه)([\u0621-\u064a]{3,})$/.exec(w);
            if (glued && !isMarker(w)) { word(glued[1]); word(glued[2]); continue; }
            // «شالشيخ محفوظ»
            const sh = /^ش(ال[\u0621-\u064a]{3,})$/.exec(w);
            if (sh && !/^شالي/.test(w)) { word("ش"); word(sh[1]); continue; }
            word(w);
            if (joined && last?.num) out[out.length - 1].glued = true;
        } else if (m[4]) out.push({ w: "\n", num: false, sep: true, soft: false });
        // A dot or a dash is often just a space («56. ش. مصدق. الدقي»).
        else out.push({ w: m[0], num: false, sep: true, soft: /[.\-_:/\\#*=~]/.test(m[0]) });
    }
    out.forEach((k, i) => {
        const next = out[i + 1];
        if (k.num || k.sep || k.code || k.w.length < 4 || !next || !(next.num || ORDINAL.test(next.w)) || isMarker(k.w) || PLACE_INDEX.has(k.w)) return;
        const near = NEAR_MARKERS.find(x => within1(k.w, x));
        if (near) k.w = near;
    });
    return out;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const isName = (t: Tok | undefined) => !!t && !t.sep && !t.num && !t.code && t.w.length >= 2;
const joinWords = (ts: Tok[]) => ts.filter(t => !t.sep).map(t => t.w + (t.suffix || "")).join(" ");
const isOrdinalSuffix = (t: Tok) => t.num && /^(th|st|nd|rd)$/.test(t.suffix || "");

interface Place { n: number; gov: boolean; urban: boolean; small: boolean; name: string }

/** The known place starting at `i`, and how many tokens it takes. */
function placeAt(ts: Tok[], i: number): Place | null {
    const first = ts[i];
    // «عبد السلام»: a person, not the district.
    if (!first || first.sep || ts[i - 1]?.w === "عبد") return null;
    for (const lead of [0, 1, 2]) {
        // «بالمعادي»، «والمنيل»، «بطنطا»
        if (lead === 1 && !/^[بو]./.test(first.w)) continue;
        if (lead === 2 && !/^لل/.test(first.w)) continue;
        const w0 = lead === 0 ? first.w : lead === 1 ? first.w.slice(1) : `ال${first.w.slice(2)}`;
        for (const k of PLACE_INDEX.get(w0) || []) {
            let ok = true;
            for (let j = 1; j < k.words.length; j++) if (!ts[i + j] || ts[i + j].sep || ts[i + j].w !== k.words[j]) { ok = false; break; }
            if (ok) return { n: k.words.length, gov: k.gov, urban: k.urban, small: k.small, name: k.name };
        }
    }
    return null;
}

/** A long name one letter off, when the words are nothing else. */
function placeNear(ts: Tok[], i: number): Place | null {
    for (const n of [3, 2, 1]) {
        const part = ts.slice(i, i + n);
        if (part.length < n || part.some(t => t.sep || t.role || t.num || t.code) || isMarker(part[0].w)) continue;
        const said = part.map(t => t.w).join(" ");
        if (said.length < 7) continue;
        const k = LONG_PLACES.find(p => p.words.length === n && within1(said, p.name));
        if (k) return { n, gov: false, urban: k.urban, small: k.small, name: k.name };
    }
    return null;
}

/** `governorate`: the order's own, as we store it («Sharkia»): outside the big cities a village and its landmark are enough. */
export function readAddress(text: string | null | undefined, opts: { rule?: AddressRule; governorate?: string | null } = {}): AddressReading {
    const rule = opts.rule ?? ADDRESS_RULE;
    const raw = String(text || "");
    const ts = tokenize(raw);
    const n = ts.length;
    const got: Record<Exclude<Role, "skip">, string[]> = { area: [], street: [], building: [], floor: [], apartment: [], landmark: [], block: [] };
    let house = false, villageWord = false, town = false, urban = false, plainTown = false, small = false, unit = false, implicit = false;
    let weakArea: string | null = null;
    /** Told, by the order or by the text, that this is not Cairo, Giza or Alexandria. */
    let country = !!opts.governorate && !/^(cairo|new cairo|giza|alexandria|qaliubiya|القاهرة|القاهرة الجديدة|الجيزة|الاسكندرية|الإسكندرية)$/i.test(opts.governorate.trim());

    const claim = (role: Role, from: number, to: number) => { for (let k = from; k < to; k++) if (ts[k]) ts[k].role = role; };
    const take = (role: Exclude<Role, "skip">, from: number, to: number) => {
        claim(role, from, to);
        const s = joinWords(ts.slice(from, to));
        if (s) got[role].push(s);
    };
    const free = (i: number) => !!ts[i] && !ts[i].role;
    const isValue = (t: Tok | undefined) => !!t && !t.sep && (t.num || !!t.code || ORDINAL.test(t.w) || COUNT.test(t.w) || /^[a-z]$/.test(t.w));
    const seePlace = (p: Place) => { if (p.urban) urban = true; else if (!p.gov) { plainTown = true; if (p.small) small = true; } };
    const takePlace = (i: number, p: Place) => {
        // «162ج حدائق الأهرام»، «٤١٥ ط حدائق الأهرام»، «290 النرجس»: a plot in its district.
        const prev = ts[i - 1], letter = !!prev && !prev.sep && !prev.role && !prev.num && prev.w.length === 1 ? 1 : 0;
        const plot = ts[i - 1 - letter], before = ts[i - 2 - letter];
        if (plot?.num && !plot.role && plot.w.length <= 4 && !(before && !before.sep && (NUMBER_WORD.has(before.w) || /^(ال|شارع|ش|من|الي)$/.test(before.w)))) { take("building", i - 1 - letter, i); got.block.push(`${plot.w}${plot.suffix || ""} ${p.name}`); }
        take("area", i, i + p.n);
        seePlace(p);
    };

    /** The value after a numbered word («شقة رقم ٥»، «الدور: ٣»): its index, or -1. */
    const valueAfter = (i: number): number => {
        for (let j = i + 1, hops = 0; j < n && hops < 3; j++, hops++) {
            const t = ts[j];
            if (t.role) return -1;
            if ((t.sep && t.w !== "\n") || NUMBER_WORD.has(t.w) || t.w === "ال") continue;
            return j;
        }
        return -1;
    };
    /** Whether a word starts something else, so a name stops before it. */
    const starts = (i: number): boolean => {
        const t = ts[i];
        if (!t || t.sep || t.num || t.code) return true;
        const w = t.w;
        return STREET.has(w) || BRANCH.has(w) || FLOOR.has(w) || APARTMENT.has(w) || PREP.has(w) || ENTRANCE.has(w) || COMPLEX.has(w) || VILLAGE.has(w) || NUMBER_WORD.has(w)
            || BUILDING.has(w) || HOME.has(w) || VILLA.has(w) || BLOCK.has(w) || AREA.has(w)
            || /^(من|محافظه|اول|اخر)$/.test(w) || (/^[عقدش]$/.test(w) && !!ts[i + 1]?.num);
    };
    /** Words of a name from `i`, up to `max`, before anything else starts. `firstFree`: the first word is taken whatever it is. */
    const nameFrom = (i: number, max: number, opts: { firstFree?: boolean; places?: boolean; poi?: boolean } = {}): number => {
        let j = i;
        while (j < n && j - i < max) {
            if (!free(j) || ts[j].sep) break;
            const first = j === i;
            if (first && opts.firstFree) { j++; continue; }
            if (starts(j)) break;
            if (!first && opts.places !== false && (placeAt(ts, j) || placeNear(ts, j))) break;
            if (!first && opts.poi !== false && POI.has(ts[j].w) && !/^(ال)?(سوبر|هايبر|ميني)$/.test(ts[j - 1].w)) break;
            j++;
        }
        return j;
    };
    /** «مساكن بنك الاسكان»، «كمبوند مون ستي»: up to 4 words. */
    const complexEnd = (i: number): number => {
        let j = i;
        while (j < n && j - i < 4 && free(j) && !ts[j].sep && !ts[j].num && !ts[j].code) {
            const w = ts[j].w;
            if (!COMPLEX.has(w) && !POI.has(w) && !AREA.has(w) && starts(j)) break;
            if (j > i && !COMPLEX.has(w) && !COMPLEX_NAME.has(w) && placeAt(ts, j)) break;
            j++;
        }
        return j;
    };

    // --- one reader for each kind of word; each says whether it took anything ---

    const readFloor = (i: number): boolean => {
        const w = ts[i].w, prev = ts[i - 1];
        if (FLOOR.has(w)) {
            const v = valueAfter(i), vt = v > 0 ? ts[v] : undefined;
            if (vt && (vt.num || ORDINAL.test(vt.w) || COUNT.test(vt.w) || FLOOR_WORD.has(vt.w) || vt.w === "ارض" || (isName(vt) && /^ال../.test(vt.w) && !starts(v) && !POI.has(vt.w)))) {
                let end = v + 1;
                if (ts[end] && !ts[end].sep && /^(علوي|العلوي|عشر|عشره|مكرر|ميزان)$/.test(ts[end].w)) end++;
                take("floor", i, end);
            }
            // «تالت دور»، «3 دور»
            else if (prev && !prev.role && isValue(prev)) take("floor", i - 1, i + 1);
            else claim("skip", i, i + 1);
            return true;
        }
        if (FLOOR_WORD.has(w) && !(prev && /^(خط|تليفون|رقم|تلفون|التليفون)$/.test(prev.w))) { take("floor", i, i + 1); return true; }
        if (/^(ال)?اول$/.test(w) && ts[i + 1] && /^(ال)?علوي$/.test(ts[i + 1].w)) { take("floor", i, i + 2); return true; }
        // «12, 4th, apt 404»
        if (isOrdinalSuffix(ts[i]) && !/^(settlement|district|neighborhood|neighbourhood|street|st|zone)$/.test(ts[i + 1]?.w || "")) { take("floor", i, i + 1); return true; }
        // «عماره 5 د 3»: short for الدور, once the building is known.
        if (w === "د" && ts[i + 1]?.num && free(i + 1) && (got.building.length || got.block.length || got.street.length)) { take("floor", i, i + 2); return true; }
        return false;
    };

    const readApartment = (i: number): boolean => {
        const w = ts[i].w, prev = ts[i - 1];
        if (APARTMENT.has(w)) {
            const v = valueAfter(i), vt = v > 0 ? ts[v] : undefined;
            if (vt && (vt.num || vt.code || COUNT.test(vt.w) || ORDINAL.test(vt.w) || SIDE.has(vt.w) || /^[a-z\u0621-\u064a]$/.test(vt.w))) {
                let end = v + 1;
                while (ts[end] && !ts[end].sep && free(end) && (SIDE.has(ts[end].w) || LIFT.test(ts[end].w))) end++;
                take("apartment", i, end);
                return true;
            }
            // «هي شقة في الدور»، «شقة بالدور»: the only one on its floor.
            const only = ts[i + 1] && /^(في|ف|بالدور|واحده)$/.test(ts[i + 1].w) ? (ts[i + 1].w === "بالدور" ? i + 2 : FLOOR.has(ts[i + 2]?.w || "") ? i + 3 : ts[i + 1].w === "واحده" ? i + 2 : -1) : -1;
            if (only > 0 && !isValue(ts[only])) { take("apartment", i, only); return true; }
            // «شقه علي اليمين»، «شقه امام الاسانسير»
            const tail = ts.slice(i + 1, i + 5);
            const at = tail.findIndex(x => SIDE.has(x.w) || LIFT.test(x.w));
            if (at >= 0 && !tail.slice(0, at).some(x => x.sep || STREET.has(x.w) || FLOOR.has(x.w))) take("apartment", i, i + 2 + at);
            else if (prev?.num && !prev.role) take("apartment", i - 1, i + 1);
            else claim("skip", i, i + 1);
            return true;
        }
        // «يمين الاسانسير»، «وش السلم»
        if (LIFT.test(w)) {
            let from = i;
            while (from > 0 && free(from - 1) && !ts[from - 1].sep && (SIDE.has(ts[from - 1].w) || PREP.has(ts[from - 1].w) || ALONG.has(ts[from - 1].w))) from--;
            if (from < i) take("apartment", from, i + 1); else claim("skip", i, i + 1);
            return true;
        }
        if (UNIT.has(w)) {
            const v = valueAfter(i);
            if (v > 0 && (ts[v].num || ts[v].code)) { take("apartment", i, v + 1); return true; }
        }
        // «ش 5»، «ش علي الشمال» right after the floor or the building is the apartment, not a street.
        const side = w === "ش" ? (SIDE.has(ts[i + 1]?.w || "") ? i + 1 : /^(علي|ع|عل)$/.test(ts[i + 1]?.w || "") && SIDE.has(ts[i + 2]?.w || "") ? i + 2 : -1) : -1;
        if (side > 0 && (got.floor.length || got.building.length)) { take("apartment", i, side + 1); return true; }
        if (w === "ش" && ts[i + 1]?.num && free(i + 1)) {
            let b = i - 1;
            while (b >= 0 && ts[b].sep && ts[b].w !== "\n") b--;
            const before = b >= 0 ? ts[b].role : undefined;
            if ((before === "floor" || (before === "building" && got.street.length + got.block.length > 0)) && !isName(ts[i + 2])) { take("apartment", i, i + 2); return true; }
        }
        return false;
    };

    const readLandmark = (i: number): boolean => {
        const w = ts[i].w;
        if (!PREP.has(w)) return false;
        let j = i + 1;
        // «بالقرب من»، «في ضهر»، «بجوار : »
        while (j < n && free(j) && (ts[j].soft || /^(من|ل|الي|علي|ناحيه|في|ف|مباشره|مباشرا|مباشرتا|اتجاه)$/.test(ts[j].w))) j++;
        const head = ts[j];
        // «ناصية شارع كذا»: a corner is a landmark by itself; the street is read next.
        if (/ناصيه|ناصيته/.test(w)) { take("landmark", i, i + 1); return true; }
        if (!head || head.sep || head.role) { claim("skip", i, i + 1); return true; }
        if (STREET.has(head.w) || BRANCH.has(head.w)) {
            // «عند ميدان الجيزة»، «امام كورنيش النيل»: a square is a landmark; a street is read as a street.
            if (/^(ال)?(ميدان|محور|كورنيش)$/.test(head.w)) { const e = nameFrom(j, 4, { firstFree: true }); take("landmark", i, e); if (!/ميدان/.test(head.w)) got.street.push(joinWords(ts.slice(j, e))); }
            else claim("skip", i, i + 1);
            return true;
        }
        if (ABOUT_TIME.test(head.w) || (/بعد|قبل/.test(w) && head.num)) { claim("skip", i, j + 1); return true; }
        const door = head.w === "الباب" && !(ts[j + 1] && !ts[j + 1].sep && !starts(j + 1) && !STOP.has(ts[j + 1].w));
        if (LIFT.test(head.w) || door) { take("apartment", i, j + 1); return true; }
        // «اسفل العمارة كشك محفوظ»
        const e = /^(البيت|المنزل|العماره|البرج|المبني|الفيلا|العقار|البيتت|منه|بيتي|بيتنا|بيتنه)$/.test(head.w) ? j + 1 : j;
        const first = ts[e];
        if (!first || first.sep || FLOOR.has(first.w) || APARTMENT.has(first.w) || (STOP.has(first.w) && !POI.has(first.w))) { claim("skip", i, e); return true; }
        let end = nameFrom(e, 5, { firstFree: true });
        // «امام عماره 5»، «جنب كمبوند كذا»: another place as the landmark, with its name or number.
        if (end === e + 1 && (BUILDING.has(first.w) || HOME.has(first.w) || VILLA.has(first.w) || COMPLEX.has(first.w) || VILLAGE.has(first.w) || AREA.has(first.w) || first.w === "رقم")) end = Math.max(end, nameFrom(e + 1, 4, { firstFree: true, places: false }));
        else if (end === e + 1) { const p = placeAt(ts, e); if (p) end = e + p.n; }
        take("landmark", i, end);
        return true;
    };

    const readStreet = (i: number): boolean => {
        const w = ts[i].w, prev = ts[i - 1];
        if (BRANCH.has(w)) {
            let j = i + 1;
            while (j < n && free(j) && (ts[j].soft || /^(من|ل|علي|الي|عن)$/.test(ts[j].w) || STREET.has(ts[j].w))) j++;
            const at = placeAt(ts, j);
            const e = at && at.n > 1 ? j + at.n : nameFrom(j, 4, { firstFree: true });
            if (at && !at.gov && !STREET_CITIES.has(at.name.replace(/ /g, "_"))) { weakArea = weakArea || at.name; seePlace(at); }
            if (e > j) take("street", i, e); else claim("skip", i, i + 1);
            return true;
        }
        if (!STREET.has(w)) return false;
        let j = i + 1;
        while (j < n && free(j) && (ts[j].soft || ts[j].w === w || /^شارع$/.test(ts[j].w) || NUMBER_WORD.has(ts[j].w))) j++;
        const head = ts[j];
        // «الشارع القديم»، «ش رئيسي»: how the main street of a town is written.
        const main = head && !head.sep && !head.role && /^(ال)?(رييسي|عمومي|قديم|جديد|كبير)$/.test(head.w) && !(ts[j + 1] && !ts[j + 1].sep && !ts[j + 1].num && !starts(j + 1) && !STOP.has(ts[j + 1].w) && !POI.has(ts[j + 1].w) && !placeAt(ts, j + 1));
        /** The number written before «شارع» is the building's. */
        const no = prev && prev.num && !prev.role ? i - 1 : -1;
        const number = () => { if (no >= 0) take("building", no, no + 1); };
        if (main) { take("street", i, j + 1); number(); return true; }
        // «الشارع اللي أوله صيدلية بيوتي»: described by what is on it.
        if (/^ال/.test(w) && head && !head.sep && !head.role && (/^(اللي|الذي|الي)$/.test(head.w) || POI.has(head.w))) {
            claim("skip", i, j);
            if (!POI.has(head.w)) {
                let k = j + 1;
                while (k < n && k < j + 4 && free(k) && !ts[k].sep && !POI.has(ts[k].w) && !PREP.has(ts[k].w)) k++;
                if (ts[k] && !ts[k].sep && (POI.has(ts[k].w) || PREP.has(ts[k].w))) { claim("street", j, k); got.street.push(`الشارع ${joinWords(ts.slice(j, k + 1))}`); }
            }
            number();
            return true;
        }
        // «شارع بجوار…»، «الشارع» at the end: no name.
        if (!head || head.sep || head.role || PREP.has(head.w) || FLOOR.has(head.w) || APARTMENT.has(head.w) || BRANCH.has(head.w) || head.w === "من") { claim("skip", i, i + 1); number(); return true; }
        // «طريق مصر الإسكندرية الصحراوي»، «طريق المنصورة»: named after the places it joins.
        const at = placeAt(ts, j);
        if (/طريق|road|rd/.test(w) && at) {
            let k = j;
            for (let hops = 0; hops < 3; hops++) { const p = placeAt(ts, k); if (!p || (hops && p.urban)) break; k += p.n; }
            while (ts[k] && /^(الصحراوي|الزراعي|الدايري|السريع|القديم|الجديد)$/.test(ts[k].w)) k++;
            take("street", i, k);
            number();
            return true;
        }
        let e: number;
        if (head.num) {
            e = j + 1;
            if (ts[e] && !ts[e].sep && DATE.has(ts[e].w)) e++;
        } else if (at && at.n > 1) e = nameFrom(j + at.n - 1, 3, { firstFree: true }); // «شارع دار السلام»
        else {
            e = nameFrom(j, 5, { firstFree: true });
            // «شارع مسجد الرحمن»، «شارع كفر طهرمس»، «شارع السكة الجديدة»: the first word needs the next one.
            if (e === j + 1 && ts[e] && !ts[e].sep && !ts[e].num && (POI.has(head.w) || AREA.has(head.w) || VILLAGE.has(head.w) || STREET.has(head.w) || BUILDING.has(head.w) || COMPLEX.has(head.w)
                || /^(ابو|عبد|بن|ابن|ام|سيدي|بني|ال|عين|جسر|شهدا)$/.test(head.w)) && !placeAt(ts, e) && !PREP.has(ts[e].w) && !BRANCH.has(ts[e].w) && !FLOOR.has(ts[e].w) && !APARTMENT.has(ts[e].w)) e = nameFrom(j + 1, 2, { firstFree: true });
        }
        const name = joinWords(ts.slice(j, e));
        if (STOP.has(name)) claim("skip", i, e); // «شارع رئيسي»: no name
        else take("street", i, e);
        // «شارع فيصل»، «كورنيش المعادي»، «ميدان الجيزة»: the street names its area too.
        if (at && !at.gov && (/^(فيصل|الهرم|جسر السويس|faisal|haram)$/.test(at.name) || /كورنيش|ميدان/.test(w))) { weakArea = weakArea || at.name; seePlace(at); }
        if (no >= 0) number();
        else {
            // «شارع صقر قريش 24»
            let k = e;
            while (k < n && ts[k].soft) k++;
            const after = ts[k + 1];
            if (ts[k]?.num && free(k) && !head.num && ts[k].w.length <= 4 && !(after && !after.sep && (FLOOR.has(after.w) || APARTMENT.has(after.w) || DATE.has(after.w) || STREET.has(after.w)))) take("building", k, k + 1);
        }
        return true;
    };

    const readBuilding = (i: number): boolean => {
        const w = ts[i].w, prev = ts[i - 1], next = ts[i + 1];
        if (ENTRANCE.has(w)) {
            const v = valueAfter(i);
            claim("skip", i, v > 0 && (isValue(ts[v]) || ts[v].w.length <= 2) ? v + 1 : i + 1);
            return true;
        }
        if (/^(فلا|فله)$/.test(w) && !next?.num && !prev?.num) return false;
        if (VILLA.has(w)) {
            const v = valueAfter(i);
            house = true;
            if (v > 0 && (isValue(ts[v]) || ts[v].w.length === 1)) take("building", i, v + 1);
            else take("building", i, Math.max(nameFrom(i + 1, 4), i + 1));
            return true;
        }
        if (HOME.has(w)) {
            const place = placeAt(ts, i);
            if (place) { takePlace(i, place); return true; } // بيت الوطن
            const v = valueAfter(i);
            if (v > 0 && (ts[v].num || ts[v].code || (COUNT.test(ts[v].w) && NUMBER_WORD.has(ts[v - 1].w)))) { take("building", i, v + 1); return true; }
            if (prev && !prev.role && !prev.sep && (prev.num || ORDINAL.test(prev.w))) { take("building", i - 1, i + 1); return true; }
            // «منزل الكوبري»: where the bridge comes down.
            if (next && !next.sep && /^(ال)?(كوبري|كبري|نفق|محور|دايري)$/.test(next.w)) { take("landmark", i, Math.max(nameFrom(i + 1, 4, { firstFree: true }), i + 2)); return true; }
            // «منزل الحاج رأفت»، «بيت المستشار أحمد خلف»: a house known by its owner.
            const e = nameFrom(i + 1, 5, { places: false });
            if (ts.slice(i + 1, e).some(x => !STOP.has(x.w) || TITLE.has(x.w)) || (next && /^(مستقل|خاص|ملك|عايله|العيله|عيله)$/.test(next.w))) { take("building", i, Math.max(e, i + 2)); house = true; }
            else claim("skip", i, i + 1);
            return true;
        }
        if (BUILDING.has(w) || (w === "ع" && next?.num)) {
            const place = placeAt(ts, i);
            if (place && place.n > 1) { takePlace(i, place); return true; } // برج العرب
            const v = valueAfter(i);
            if (v > 0 && ((isValue(ts[v]) && !/^(ال)?اخير$/.test(ts[v].w)) || (ts[v].w.length === 1 && !ts[v].sep))) {
                let e = v + 1;
                // «برج 7 ب»، «عماره 12 الف»
                if (ts[e] && !ts[e].sep && !ts[e].num && ((ts[e].w.length === 1 && !/^[شدعوف]$/.test(ts[e].w)) || (ts[e].w === "الف" && ts[e + 1]?.w !== "مسكن"))) e++;
                take(/بلوك|بلك|block/.test(w) ? "block" : "building", i, e);
                return true;
            }
            if (prev?.num && !prev.role && !/^ال/.test(w)) { take("building", i - 1, i + 1); return true; }
            const e = nameFrom(i + 1, 4, { places: false, firstFree: !!next && POI.has(next.w) });
            const words = ts.slice(i + 1, e).filter(x => !STOP.has(x.w));
            // «عمارة كنتاكي»، «عمارة البنك الأهلي»: the shop under it is the landmark.
            if (words.some(x => POI.has(x.w))) got.landmark.push(joinWords(ts.slice(i, e)));
            if (words.length) take("building", i, e); else claim("skip", i, i + 1);
            return true;
        }
        return false;
    };

    const readArea = (i: number): boolean => {
        const w = ts[i].w, prev = ts[i - 1], next = ts[i + 1];
        if (BLOCK.has(w) || (/^(مج|ق|م|ك)$/.test(w) && !!next?.num && !(prev?.num && w === "م"))) {
            const place = placeAt(ts, i);
            const v = valueAfter(i);
            if (v > 0 && (isValue(ts[v]) || (ts[v].w.length === 1 && !ts[v].sep))) {
                let e = v + 1;
                if (ts[e] && !ts[e].sep && /^(عشر|عشره|والعشرين|والعشرون)$/.test(ts[e].w)) e++;
                take("block", i, e);
                if (place && place.n > 1) weakArea = weakArea || place.name;
                return true;
            }
            if (place && place.n > 1) { takePlace(i, place); return true; } // حي الجامعة
            if (/بوابه/.test(w)) { const e = nameFrom(i + 1, 3); if (e > i + 1) take("landmark", i, e); else claim("skip", i, i + 1); return true; }
            if (/^السياحيه$/.test(w)) { take("block", i, i + 1); return true; }
            const e = nameFrom(i + 1, 3, { places: false });
            if (e === i + 1 || /كيلو|نموذج|مربع|بارسل|gate|zone|phase|group/.test(w)) claim("skip", i, i + 1);
            // «مجموعة أطباق»، «قطعة شيك»: things, not places.
            else if (/قطعه|مجموعه/.test(w)) claim("skip", i, i + 1);
            else take(/مرحله|شطر|مجاور/.test(w) || (/^(ال)?حي$/.test(w) && got.area.length > 0 && !urban) ? "block" : "area", i, e);
            return true;
        }
        if (COMPLEX.has(w)) {
            const place = placeAt(ts, i);
            const e = place && place.n > 1 ? i + place.n : complexEnd(i + 1);
            if (e > i + 1) { take("block", i, e); weakArea = weakArea || joinWords(ts.slice(i, e)); } else claim("skip", i, i + 1);
            return true;
        }
        if (VILLAGE.has(w)) {
            const place = placeAt(ts, i);
            if (place && place.n > 1) { takePlace(i, place); return true; } // كفر الدوار، ميت غمر: towns
            const e = nameFrom(i + 1, 3, { firstFree: !!next && !PREP.has(next.w) && !next.num });
            if (e > i + 1) { take("area", i, e); villageWord = true; } else claim("skip", i, i + 1);
            return true;
        }
        if (AREA.has(w)) {
            const centre = /^(مركز|مزكر|مركزز)$/.test(w);
            if (centre && next && CENTRE.has(next.w)) { take("landmark", i, nameFrom(i + 1, 4, { firstFree: true })); return true; }
            const place = placeAt(ts, i);
            if (place && place.n > 1) { takePlace(i, place); return true; }
            const inner = placeAt(ts, i + 1);
            const e = inner ? i + 1 + inner.n : nameFrom(i + 1, 3, { firstFree: !!next && !next.sep && !next.num && !PREP.has(next.w) });
            if (e > i + 1) { take("area", i, e); if (inner) seePlace(inner); if (centre || w === "بندر") town = true; } else claim("skip", i, i + 1);
            return true;
        }
        return false;
    };

    const readNamed = (i: number): boolean => {
        const t = ts[i], w = t.w, prev = ts[i - 1], next = ts[i + 1];
        const exact = placeAt(ts, i);
        const place = exact ?? placeNear(ts, i);
        for (let k = 3; k >= 1; k--) {
            const part = ts.slice(i, i + k);
            if (part.length === k && part.every(x => !x.sep && !x.role) && FAMOUS_STREETS.has(part.map(x => x.w).join("_"))) {
                got.street.push(joinWords(part));
                if (prev?.num && !prev.role) take("building", i - 1, i);
                if (!(place && !place.gov)) { claim("street", i, i + k); return true; }
                break;
            }
        }
        if (POI.has(w) && !(place && place.n > 1)) {
            const e = nameFrom(i + 1, 4, { firstFree: !!next && !next.sep && !starts(i + 1), places: false });
            if (!WORKPLACE.test(w) && ts.slice(i + 1, e).some(x => COMPLEX_NAME.has(x.w))) { take("block", i, e); weakArea = weakArea || joinWords(ts.slice(i, e)); return true; }
            const says = e > i + 1 || /^ال/.test(w) || (!!prev && !prev.sep) || (!!next && !next.sep);
            if (says) {
                take("landmark", i, e);
                // «مصنع فارما كيور»، «صيدلية المحبة»: where they want it brought.
                if (e > i + 1 && WORKPLACE.test(w)) got.building.push(joinWords(ts.slice(i, e)));
            } else claim("skip", i, i + 1);
            return true;
        }
        if (place) {
            // «محافظة سوهاج»: the governorate, even when its city has the same name.
            if (place.gov || (prev && !prev.sep && /^(ال)?محافظ[هت]$/.test(prev.w))) {
                if (!/قاهره|جيزه|سكندريه|قليوبيه|^مصر$|cairo|giza|alex/.test(place.name)) country = true;
                claim("skip", i, i + place.n);
                return true;
            }
            takePlace(i, place);
            // «الياسمين ٦»، «سكن مصر ٢»، «ابني بيتك الرابعة»: a phase of the district.
            let at = i + place.n;
            if (ts[at] && /^(الجنوبيه|الشماليه|الشرقيه|الغربيه|جنوبيه|شماليه)$/.test(ts[at].w) && PHASED.has(place.name)) at++;
            const after = ts[at];
            if (after && !after.sep && !after.role && PHASED.has(place.name.split(" ").pop()!) && (ORDINAL.test(after.w) || COUNT.test(after.w) || (after.num && after.w.length <= 2)) && !(ts[at + 1] && DATE.has(ts[at + 1].w))) {
                claim("block", i + place.n, at + 1);
                got.block.push(`${place.name} ${after.w}${after.suffix || ""}`);
            }
            return true;
        }
        // «٤٧ سليم الأول»: a number then a name is a building on that street.
        if (t.num && Number(w) > 0 && w.length <= 4 && (!prev || prev.sep || prev.role) && next) {
            const e = nameFrom(i + 1, 5);
            const words = ts.slice(i + 1, e).filter(x => !STOP.has(x.w) && x.w.length >= 3);
            if (words.length && !DATE.has(next.w) && !COUNT.test(next.w) && !POI.has(next.w) && !placeAt(ts, i + 1)) { take("building", i, i + 1); take("street", i + 1, e); implicit = true; return true; }
        }
        // «من 9 الي 4»، «الساعه 5»، «٥.٣٠ مساءا»: a time.
        if (t.num && prev && /^(من|الي|الساعه|ساعه|يوم|موافق|حوالي)$/.test(prev.w)) { claim("skip", i, i + 1); return true; }
        if (NUMBER_WORD.has(w)) {
            const v = valueAfter(i);
            if (v > 0 && ts[v].num && ts[v].w.length <= 4 && !got.building.length) take("building", i, v + 1); else claim("skip", i, i + 1);
            return true;
        }
        if (t.code) {
            // «مدينتي B12 عمارة 54»: the letter is the block there.
            if (t.unit) { unit = true; take("building", i, i + 1); return true; }
            const planned = got.area.some(a => /مدينتي|الرحاب|madina?ty|rehab/.test(a));
            take(planned ? "block" : "building", i, i + 1);
            return true;
        }
        return false;
    };

    // «بعد ٥.٣٠ مساءا»، «٩ ص»: the hour of a delivery is not a building; nor are «١١٠ جنيه»، «٣ أيام»، «٢ علبة».
    for (let i = 0; i < n; i++) {
        if (!ts[i].num) continue;
        if (ts[i + 1] && /^(ج|جنيه|جنيهات|جنيها|جنبه|جم|le|egp|يوم|ايام|ساعه|ساعات|دقيقه|دقايق|شهر|شهور|اسبوع|مره|مرات|قطع|قطعه|علبه|علب|طقم|اطقم|كرتونه|سم|سنتي|لتر|كيس|زجاجه|درج|ادراج|رف|رفوف|لون|الوان)$/.test(ts[i + 1].w)) { claim("skip", i, i + 2); continue; }
        let j = i;
        while (ts[j + 1] && (/^[.:٫]$/.test(ts[j + 1].w) || (ts[j + 1].num && /^[.:٫]$/.test(ts[j].w)))) j++;
        if (/^(مساا|مسا|صباحا|ظهرا|عصرا|بليل|الصبح|الضهر|الظهر|العصر|المغرب|العشا|ص)$/.test(ts[j + 1]?.w || "") && !BUILDING.has(ts[i - 1]?.w || "") && !STREET.has(ts[i - 1]?.w || "")) { claim("skip", i, j + 2); i = j + 1; }
    }
    // Names written with a number in them («٦ أكتوبر»), before the numbers are read as anything else.
    for (let i = 0; i < n; i++) {
        const next = ts[i + 1];
        // «ال ٨٠٠ فدان»: a district of 6 October.
        if (free(i) && ts[i].num && next?.w === "فدان") { take("block", i, i + 2); continue; }
        if (!free(i) || !ts[i].num || !next || next.sep || next.role || !DATE.has(next.w)) continue;
        const before = ts[i - 1];
        if (before && (STREET.has(before.w) || PREP.has(before.w))) continue;
        if (/^(اكتوبر|october)$/.test(next.w)) urban = true;
        take("area", i, i + 2);
    }
    for (let i = 0; i < n; i++) {
        if (!free(i) || ts[i].sep) continue;
        if (readFloor(i) || readApartment(i) || readLandmark(i) || readStreet(i) || readBuilding(i) || readArea(i)) continue;
        readNamed(i);
    }

    // Numbers left on their own: «الرحاب ٩٤ ١٨ ١٢» is مجموعة، عمارة، شقة.
    // «الشطر السابع ٣٩/١٧»: building 39, apartment 17.
    for (let i = 0; i + 2 < n && !got.building.length && !got.apartment.length; i++) {
        if (ts[i].num && !ts[i].role && ts[i + 1].w === "/" && ts[i + 2].num && !ts[i + 2].role && ts[i + 3]?.w !== "/") { take("building", i, i + 1); take("apartment", i + 2, i + 3); }
    }
    const loose = ts.filter(t => t.num && !t.role && t.w.length <= 4);
    const looseBuilding = loose.length > 0 && !got.building.length;
    if (looseBuilding) {
        const said = loose.map(t => t.w + (t.suffix || ""));
        if (said.length >= 3 && !got.block.length) { got.block.push(said[0]); got.building.push(said[1]); if (!got.apartment.length) got.apartment.push(said[2]); }
        else got.building.push(said[0]);
        loose.forEach(t => { t.role = "building"; });
    }

    // A name nothing claimed: most often the area, or a village written without «قرية».
    const left: string[] = [];
    let other = 0;
    for (let i = 0; i < n; i++) {
        const t = ts[i];
        if (t.role || t.sep || t.num || t.code) continue;
        if (STOP.has(t.w)) { if (t.w.length > 3) other++; continue; }
        if (!isName(t) || t.w.length < 3 || ORDINAL.test(t.w) || COUNT.test(t.w) || SIDE.has(t.w)) continue;
        other++;
        // «ميراج سيتي»، «جاردينيا هايتس»: a compound.
        if (COMPLEX_NAME.has(t.w)) { got.block.push(t.w); continue; }
        // «د احمد»، «باسم محمد»: a person.
        const p = ts[i - 1];
        if (TITLE.has(t.w) || (p && !p.sep && (TITLE.has(p.w) || p.role === "skip" && TITLE.has(p.w)))) { t.w = "ا"; continue; }
        left.push(t.w);
    }

    let area: string | null = got.area[0] ?? weakArea ?? (left.length ? left.slice(0, 3).join(" ") : null);
    if (!area) {
        // «محافظة الإسماعيلية شارع شبين»: the city has its governorate's name.
        const i = ts.findIndex((t, k) => k > 0 && /^(ال)?محافظ[هت]$/.test(ts[k - 1].w) && !!placeAt(ts, k) && !placeAt(ts, k)!.gov);
        if (i > 0) area = placeAt(ts, i)!.name;
    }
    // «مستشفى الهرم»، «برج زهرة سيدي بشر»، «جامع الفتح مصر الجديدة»: the area named inside another part.
    if (!area) for (let i = 0; i < n && !area; i++) {
        const p = ts[i - 1] && STREET.has(ts[i - 1].w) && !/^امتداد$/.test(ts[i - 1].w) ? null : placeAt(ts, i);
        if (p && !p.gov && !STREET_CITIES.has(p.name.replace(/ /g, "_"))) { area = p.name; seePlace(p); }
    }
    if (!area) { area = STREET_AREA.find(([re]) => re.test(joinWords(ts)))?.[1] ?? null; }
    // «شارع سمير جوهر المطربة»: a name with its dots misplaced, at the end of a street's name.
    if (!area) for (let i = 0; i < n && !area; i++) if (isName(ts[i]) && ts[i].w.length >= 5 && !(ts[i - 1] && STREET.has(ts[i - 1].w))) area = BY_SHAPE.get(shape(ts[i].w)) ?? null;
    const planned = [...got.area, area || ""].find(a => PLANNED.test(a));
    const street = got.street.find(s => !got.area.some(a => a.includes(s) || s.includes(a))) ?? got.street[0] ?? got.block[0] ?? planned ?? null;
    const building = got.building[0] ?? got.block.find(b => /^(ال)?(بلوك|بلك|block|قطعه|ق) /.test(b)) ?? null;
    const said = joinWords(ts);
    // «البيت دور واحد»، «بيت مستقل»؛ «الدور كله شقة واحدة».
    if (/(بيت|منزل|فيلا) (من )?(دور واحد|مستقل|لوحده|ارضي)|مفيش (شقق|ادوار)/.test(said)) house = true;
    const floor = got.floor[0] ?? null, landmark = got.landmark[0] ?? null;
    if (ts.filter(t => t.code).length >= 2) unit = true; // «Q3 S6 B2»
    const apartment = got.apartment[0] ?? (/مدخل (خارجي|خاص|مستقل|منفصل)/.test(said) ? "مدخل خاص" : /(الدور|دور|الطابق) (كله|بالكامل|كامل)|شقه واحده|شقتين في الدور/.test(said) ? "الدور كله" : null);
    const link = new RegExp(LINK.source, "i").test(raw);
    /** Outside the big cities: «تفهنا الأشراف، ميت غمر», «علقام مركز كوم حمادة». */
    const village = !street && ((villageWord && (!urban || got.area.some(a => /^(ال)?قري[هت]/.test(a)))) || (small && !urban) || (left.length > 0 && !urban && (town || plainTown || country)));

    const door = !!landmark || link;
    const inside = unit || ((!!floor || !rule.floor) && (!!apartment || !rule.apartment));
    const missing: AddressPart[] = [];
    if (!area) missing.push("area");
    if (!street && !village && rule.street && !(building && (door || house || (floor && apartment)))) missing.push("street");
    if (!door) {
        if (!building) missing.push("building");
        if (!house && !(village && building) && !inside) {
            if (!floor && rule.floor) missing.push("floor");
            if (!apartment && rule.apartment) missing.push("apartment");
        }
    }
    const marks = [got.area.length || weakArea, got.street.length, got.block.length, got.building.length && !looseBuilding, floor, apartment, landmark].filter(Boolean).length;
    return { area, street, block: got.street.length ? null : got.block[0] ?? null, building, floor, apartment, landmark, known: got.area.length > 0 || !!weakArea, house, village, loose: looseBuilding, complete: !missing.length, missing, link, marks, implicit, other };
}
