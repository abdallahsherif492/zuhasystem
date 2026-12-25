import { plain } from "@/lib/whatsapp/confirm-core";

/**
 * What a customer with two orders typed instead of tapping: «عايزة الاتنين», «الجديد بس», «الغي الأول».
 *
 * Cancelling the wrong order, or sending both to someone who wants one, costs a parcel. So the words are read one by
 * one: which order each «عايز» or «الغي» is about. A text with a word this file does not know, a question, or two
 * readings («عايزه الجديد الاثنين»: two pieces of the new one, or both orders?) says nothing: a person answers it.
 */

/** merge: one shipment. one: cancel one, whichever. none: cancel both. keep: both. first / second: cancel that one. */
export type TwinSay = "merge" | "one" | "none" | "keep" | "first" | "second";

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
const FIRST = words("الاول الاولاني الاولانيه الاولي القديم القديمه");
const SECOND = words("التاني الثاني التانيه الثانيه الجديد الجديده الاخير الاخيره الاخراني");
const BOTH = words("الاتنين الاثنين اتنينهم الاتنينهم الاوردرين الطلبين اوردرين طلبين كلهم");
/** Both, but only when cancelling («الغي كله»): «كله كذب» wants nothing. */
const ALL = words("الكل كله كلها");
const ONE = words("واحد واحده");
const DROP = words("بلغي بلغيه هلغي هلغيه هنلغي الغي الغيه الغيها الغيهم الغيلي الغو الغوا الغوه الغوها الغوهم الغولي الغاء الغا نلغي تلغي تلغو تلغوا يتلغي اتلغي شيل شيلو شيلوا شيلي شيله شيلها شيلوه شيلهم كنسل كنسلو كنسلوا كنسله كنسلها كنسلي كنسلهم كانسل cancel امسح امسحو امسحوا امسحه بلاش بلاها ليس مش مو موش مبقتش مابقتش");
/** «مش عايز»: the wish after it is still a no. */
const NOT = words("ليس مش مو موش مبقتش مابقتش");
const WANT = words("عايز عايزه عايزاه عايزاها عايزاهم عايزها عايزهم عايزين طالبه طالباهم طلباهم طالبهم عاوز عاوزه عاوزاه عاوزاهم عاوزها عاوزهم عاوزين محتاج محتاجه محتاجاه محتاجاهم محتاجها محتاجهم اريد ابغي خلي خليه خليها خلينا خلو خلوا نخلي سيب سيبو سيبوا سيبه سيبها ابعت ابعتو ابعتوا ابعتولي ابعتلي ابعتيلي ابعتي هات هاتو هاتوا كمل كملو كملوا اكد اكدو اكدوا تاكيد كفايه هاخد اخد هستلم استلم اختار");
const FILL = words("انا احنا هو هي ده دي دا الطلب الاوردر اوردر طلب طلبي لو سمحت سمحتي سمحتو سمحتم من فضلك فضلكم بس فقط خلاص خالص ف في ع علي و يا فندم حضرتك حضراتكم شكرا متشكر متشكره تمام ايوه ايوا اه ماشي ممكن ياريت ريت رجاء برجاء ارجو معلش اللي بقا بقي كده كدا لا لاء منهم فيهم اوك ok بعد اذنك اذنكم");
/** «يوم الاتنين», «التاني فين», «سعر الاتنين»: about something else. */
const OTHER = words("يوم ساعه الساعه بكره بكرا امتي امته امتا فين بكام سعر سعرهم كام ليه ازاي هيوصل هيوصلو وصل وصلني استلمت جالي جالك لون لونه لونهم مقاس المندوب رقم الرقم عنوان العنوان الدور شقه عماره شارع");
const MISTAKE = words("مكرر متكرر مكرره اتكرر بالغلط بالخطا");

const MERGE = /(ادمج|(^| )دمج|اجمع|(^| )جمعو|(^| )ضم(هم|و|وهم)?( |$)|مع بعض|شحنه (واحده|وحده)|(في|ف) (طلب|اوردر) واحد|(خليهم|خلوهم|يبقو|يبقوا|يبقي|يكونو|يكونوا|اعملهم|اعملوهم) (طلب|اوردر) واحد|(شحن|توصيل) (مره )?(واحد|واحده|وحده)( |$)|(يجو|يجوا|ييجو|ييجوا|يوصلو|يوصلوا|ابعتهم|ابعتوهم) مره (واحده|وحده))/;
const APART = /(منفصل|كل (واحد|طلب|اوردر) لوحده|لوحدهم|شحنتين)/;

type Name = "first" | "second" | "both" | "one";
type Verb = "want" | "drop";

/** `picking`: the question was «تحب نلغي أنهي طلب فيهم؟», so a bare «الأول» or «1» is the one to cancel, not the one they want. */
export function twinSay(raw: string | null | undefined, picking = false): TwinSay | null {
    const t = plain(raw);
    if (!t) return null;
    const number = picking && /^(?:رقم )?([12١٢])$/.exec(t)?.[1];
    if (number) return number === "1" || number === "١" ? "first" : "second";
    // «والقديم», «ومش», «والغي»: the «و» goes when what is left is a word we know.
    const known = (w: string) => [FIRST, SECOND, BOTH, ONE, DROP, WANT, FILL, MISTAKE].some(s => s.has(w));
    const list = t.split(" ").map(w => (!known(w) && w.startsWith("و") && known(w.slice(1)) ? { w: w.slice(1), and: true } : { w, and: false }));
    const drops = list.some(x => DROP.has(x.w));
    // In a long message the words may be about anything: then the two orders must be in it too.
    if (MERGE.test(t) && !drops && (list.length <= 12 || list.some(x => BOTH.has(x.w)) || /(في|ف) (طلب|اوردر) واحد|شحنه واحده/.test(t))) return "merge";
    if (/[?؟]/.test(String(raw)) || list.some(x => OTHER.has(x.w))) return null;

    const named = (w: string) => FIRST.has(w) || SECOND.has(w) || BOTH.has(w);
    /** After the verb at i: one of the orders at once, further on past another verb, or none before the end or a «و». */
    const comes = (i: number): "near" | "far" | "none" => {
        for (let j = i + 1, far = false; j < list.length && !list[j].and; j++) {
            if (named(list[j].w)) return far ? "far" : "near";
            if (!FILL.has(list[j].w)) far = true;
        }
        return "none";
    };
    /** What was said of each: a verb, or only its name. */
    const said: Partial<Record<Name, Verb | "named">> = {};
    let mode: Verb | null = null, open = false, joined = false, last: Name | null = null, lastAt = -9, strange = 0, mistake = false;
    for (let i = 0; i < list.length; i++) {
        const { w, and } = list[i], before = list[i - 1]?.w ?? "", after = list[i + 1]?.w ?? "";
        const verb: Verb | null = DROP.has(w) ? "drop" : WANT.has(w) ? "want" : null;
        if (verb) {
            if (verb === "want" && NOT.has(before)) continue; // «مش عايز» is still a no
            // «القديم الغيه», «الجديد عايزه»: of the name just said, when nothing was said of it yet. «الجديد مش القديم»: of the next one.
            const next = last && lastAt === i - 1 && said[last] === "named" ? comes(i) : "near";
            // «القديم مش عايزه الجديد»: either one. «الجديد مش ده»: not a wish at all.
            if (next === "far" || (next === "none" && NOT.has(w) && !WANT.has(after))) strange++;
            if (next === "none") { said[last!] = verb; mode = null; open = false; }
            else { mode = verb; open = true; }
            continue;
        }
        if (w === "لا" || w === "لاء") {
            if (and) { if (mode !== "drop") strange++; } // «مش عايز الأول ولا التاني» goes on; «الجديد ولا القديم» asks
            else if (last && lastAt === i - 1) said[last] = "drop"; // «القديم لا»
            continue;
        }
        // «أول واحد», «تاني واحد», «آخر واحد».
        const pair = ONE.has(after);
        const name: Name | null = FIRST.has(w) || (w === "اول" && pair) ? "first" : SECOND.has(w) || ((w === "تاني" || w === "اخر") && pair) ? "second"
            : BOTH.has(w) || (ALL.has(w) && mode === "drop") ? "both" : ONE.has(w) && !["اول", "تاني", "اخر"].includes(before) ? "one" : null;
        if (name) {
            if (and && !i) strange++; // «والتاني»: the end of something said before
            const joins = and || before === "و" || (before === "لا" && list[i - 1].and);
            if (joins && last) joined = true;
            said[name] = mode && (open || joins) ? mode : "named";
            last = name; lastAt = i; open = false;
            continue;
        }
        if (MISTAKE.has(w)) { mistake = true; continue; }
        if (!FILL.has(w) && !ONE.has(w)) strange++;
    }
    if (open && mode && last) said[last] = mode; // «ابعت القديم والجديد الغيه»

    if (picking) {
        if (said.both === "named" || (said.first === "named" && said.second === "named")) return null; // cancel both, or keep both?
        if (said.first === "named" && !said.second) said.first = "drop";
        if (said.second === "named" && !said.first) said.second = "drop";
    }
    const { first: a, second: b, both } = said;
    const short = list.length <= 8 && (!strange || (strange === 1 && list.some(x => WANT.has(x.w))));
    if (APART.test(t) && !drops) return list.length <= 8 ? "keep" : null;
    if (both && both !== "drop" && !a && !b && !drops && !mistake) return short ? "keep" : null;
    // From here on something may be cancelled: every word must be known.
    if (strange || list.length > 12) return null;
    if (mistake) return a && !b ? "first" : b && !a ? "second" : a || b || both ? null : "one";
    if (a === "drop" && b === "drop") return "none";
    if (both === "drop") return a && a !== "drop" && !b ? "second" : b && b !== "drop" && !a ? "first" : a || b ? null : "none";
    if (a === "drop") return "first";
    if (b === "drop") return "second";
    if (both) return null; // with one of them named: «عايزه الجديد الاثنين»
    if (a && b) return joined && a === b ? "keep" : null;
    if (a) return "second"; // the one they want is the first
    if (b) return "first";
    return said.one ? "one" : null;
}
