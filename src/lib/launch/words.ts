import { chatFree, DAY_DONE, logRun, parseJson } from "@/lib/ai/openrouter";
import { FREE_MODELS } from "@/lib/ai/models";
import { sound } from "@/lib/finder/talk";
import { adFaults, flat, LIMITS, pageFaults, piecesOf, saidThere, type Fault, type Known, wrongIn } from "./rules";
import { VOCAB } from "./vocab";
import { isChat, type AdText, type Launch, type PageText, type Shot } from "./types";

/**
 * The words of the page and of the ads, written by the free models. Three hands: one writes, the rules read (rules.ts) and what
 * is wrong goes back to be written again, then another model reads it as an Egyptian customer would and mends what sounds
 * odd. The examples are the shop's own: its short pages that sell, and the ads that brought orders for the least.
 */

/** Who writes, best Egyptian first (tried side by side, 27 Dec 2026: Particle and Intellect speak it, Nemotron slips into book Arabic). */
const GOOD = ["particle-ai/particle-1:free", "prime-intellect/intellect-4:free", "z-ai/glm-5.3:free"];
/** They are often busy, and free again seconds later: worth waiting for (`any`: they were waited for long enough). */
const writers = (tries: number, any?: boolean) => { const at = tries % GOOD.length, line = [...GOOD.slice(at), ...GOOD.slice(0, at)]; return any ? [...line, ...FREE_MODELS.map(m => m.id).filter(m => !line.includes(m))] : line; };
const isGood = (model?: string) => GOOD.some(g => model?.startsWith(g.split(":")[0]));

export const BUSY_WORDS = "الموديلات المجانية زحمة دلوقتي";
export const DONE_WORDS = "الموديلات المجانية وصلت لحد النهارده، وبترجع لوحدها بكرة";
const str = { type: "string" }, obj = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const PAGE_SCHEMA = obj({
    plan: str, title: str, label: str, hook: str, lead: str, cta: str, facts: { type: "array", items: str, minItems: 3, maxItems: 3 }, scene: obj({ title: str, text: str }), demo: obj({ title: str, text: str }),
    steps: { type: "array", items: obj({ b: str, text: str }), maxItems: 3 }, captions: { type: "array", items: str, maxItems: 2 }, faq: { type: "array", items: obj({ q: str, a: str }), minItems: 2, maxItems: 3 }, order: obj({ title: str, text: str }), meta: str, about: str,
});
const ADS_SCHEMA = obj({ ads: { type: "array", items: obj({ angle: str, plan: str, text: str, title: str }), minItems: 1, maxItems: 3 } });
const FIX_SCHEMA = obj({ asked: str, does: str, words: { type: "array", maxItems: 24, items: obj({ word: str, real: { type: "boolean" }, instead: str }) }, sense: { type: "array", maxItems: 12, items: obj({ at: str, objection: str, holds: { type: "boolean" } }) }, claims: { type: "array", maxItems: 8, items: obj({ at: str, claim: str }) }, fixes: { type: "array", maxItems: 12, items: obj({ at: str, wrong: str, better: str }) } });

/** The shop's own pages, in the shape the writer fills. */
const PAGES = [
    { known: "رف ركنة 3 أدوار، خشب لون جوز غامق وأعمدة معدن. محتاج تجميع. للتوابل أو ركن القهوة.", page: { title: "رف توابل ركنة 3 أدوار", label: "رف توابل ركنة", hook: "التوابل قدّامك، والرخامة أوسع.", lead: "استغلي ركنة الرخامة برف 3 أدوار، وخلي البرطمان اللي بتستخدميه كل يوم في متناول إيدك.", cta: "شوفي السعر واطلبي الرف", facts: ["3 أدوار", "تصميم ركنة", "جوز غامق ومعدن"], scene: { title: "للتوابل النهارده، ولركن القهوة كل صباح", text: "رتّبي بهارات الطبخ على الأدوار. ولو عايزة ركن قهوة، خلي البن والمجات وحاجات الفطار في مكان واحد." }, demo: { title: "شوفيه على الرخامة", text: "كل دور سايب مساحة تاخدي البرطمان من غير ما تحرّكي اللي جنبه." }, steps: [], captions: ["ركن قهوة كامل في الركنة", "ترتيب القطع وقت التركيب"], faq: [{ q: "الرف محتاج تركيب؟", a: "أيوه، الأدوار بتتجمع على الأعمدة." }, { q: "ينفع أستخدمه في إيه؟", a: "لبرطمانات التوابل والمجات وأدوات المطبخ الصغيرة. اختاري سطح مستوي وركنة تسيب مساحة للأدوار." }], order: { title: "اطلبي رف الركنة", text: "كمّلي بياناتك في الفورم اللي تحت." }, meta: "استغلي ركنة الرخامة برف توابل 3 أدوار خشب بلون جوز غامق وأعمدة معدن", about: "رف ركنة 3 أدوار خشب بلون جوز غامق وأعمدة معدن، ترتبي عليه برطمانات التوابل أو تعملي ركن قهوة صغير. الأكواب والبرطمانات في الصور للتوضيح." } },
    { known: "برطمان مخلل قلاب بمصفاة، حجرة 700 مل وحجرة 310 مل، ارتفاع 17.5 سم وقطر 10 سم، حلقة سيليكون للغطا.", page: { title: "برطمان المخلل القلّاب بمصفاة", label: "برطمان المخلل القلّاب", hook: "المخلل فوق، والمحلول تحت.", lead: "وقت الأكل اقلبي البرطمان وهو مقفول. المحلول ينزل تحت، والمخلل يبقى فوق جاهز للتقديم.", cta: "اطلبي برطمان المخلل", facts: ["مصفاة جوّه", "حجرة 700 مل", "حلقة سيليكون"], scene: { title: "من التلاجة لسفرة الفطار", text: "الزيتون والمخلل يطلعوا من غير ما تحطي إيدك في المحلول، ومن غير طبق ومعلقة زيادة على السفرة." }, demo: { title: "المصفاة جوّه البرطمان", text: "اتفرجي على المحلول وهو بينزل من حجرة للتانية والمخلل بيفضل فوق." }, steps: [{ b: "اقلبيه", text: "اقفلي الغطا كويس واقلبي البرطمان." }, { b: "قدّمي", text: "استني المحلول ينزل وخدي اللي محتاجاه." }, { b: "رجّعيه", text: "اعدليه عشان المخلل يرجع للمحلول في التلاجة." }], captions: [], faq: [{ q: "مقاسه وسعته قد إيه؟", a: "ارتفاعه حوالي 17.5 سم وقطره حوالي 10 سم. الحجرة الكبيرة 700 مل والصغيرة 310 مل." }, { q: "المحلول بيروح فين لما أقلبه؟", a: "بينزل من المصفاة للحجرة الصغيرة، والمخلل بيفضل في الكبيرة." }], order: { title: "اطلبي برطمان المخلل القلّاب", text: "كمّلي بيانات التوصيل في الفورم اللي تحت." }, meta: "برطمان مخلل قلّاب بمصفاة: اقلبيه والمحلول ينزل تحت والمخلل يفضل فوق", about: "برطمان بحجرتين ومصفاة: اقلبيه وهو مقفول، المحلول ينزل في الحجرة الصغيرة والمخلل يفضل فوق جاهز للتقديم. للزيتون والمخلل والهالبينو." } },
];
const OFF = "الجملة دي مش راكبة على المنتج: ";
const WHERE: [RegExp, string][] = [[/^hook/, "العنوان الكبير"], [/^lead/, "السطر اللي تحت العنوان"], [/^scene/, "فقرة الاستخدام"], [/^0\./, "الإعلان الأول"], [/^1\./, "الإعلان التاني"], [/^2\./, "الإعلان التالت"]];
/** What a reader still doubts at the end, for the owner's own eye: they know the product, the models do not. */
export const toLookAt = (d: Fault[]) => { const seen = d.flatMap(x => { const w = WHERE.find(([re]) => re.test(x.at)); return w ? [`${w[1]}: ${x.say.replace(OFF, "").replace(/ ?المنتج بيعمل: .*$/, "").replace(/^مش مكتوب في المواصفات/, "مش مكتوب في المواصفات").trim()}`] : []; }); return seen.length ? `بص بنفسك على:\n${[...new Set(seen)].slice(0, 4).join("\n")}` : ""; };
/** What a weak writer does with «two halves», and what is said instead. Shown to who writes and to who reads. */
const HOOKS = `Bad, and why:
- a washing machine cover: «الغسالة محمية، والترابيزة اللي جنبها أوسع.» The cover does nothing to the table. Better: «الغسالة متغطية، والتراب برّه.»
- a set of two racks: «الرف الكبير فوق، والصغير جنبه.» It only says where they stand; nothing gets better for her. Better: «البرطمانات على دورين، بدل ما تبقى ورا بعض.»
- a lamp: «النور أحلى، والحياة أسهل.» Says nothing you can see. Better: «النور على الكتاب، مش في عينيكي.»
Good: «الثوم يتهرس في ثانية، وإيدك نضيفة.» «المقرمش فوق، والزيت تحت.» «الريموت جنبك، مش تحت المخدة.»`;
/** Their ads that brought an order for the least (Oct to Dec 2026), without what the shop no longer promises. */
const WINNERS = [
    "مكتبك مليان… وحاجتك بتستخبّى وسط الكركبة؟ 🤍🖤\nمنظم لارا: ٣ أدوار ومنظمين على الجنب، للكشاكيل والأقلام وأدواتك اليومية.\nمتوفر أبيض وأسود.\nاطلبيه من الموقع، والدفع عند الاستلام.   [title: كل أدواتك قدامك… وفي مكانها]",
    "كل مرة بتدوّري على برطمان وهو مستخبي ورا الباقي؟\nاستغلي ركنة الرخامة مع رف زُهى الـ3 أدوار. خلي التوابل قدّامك أو اجمعي المجات والبن في ركن قهوة واحد. خشب بلون جوز غامق وأعمدة معدن.\nشوفيه في الفيديو واطلبيه بالدفع عند الاستلام.   [title: التوابل قدّامك، والرخامة أوسع]",
    "أكياس الشاي والقهوة والملاعق واخدين الرخامة؟ ☕\nرتّبي ركن مشروباتك بمنظم 3 أدوار للأكياس والعلب الصغيرة، ومنظّمين على الجنب للملاعق.\nارتفاعه 30 وعرضه 25 سم، قيسي مكانه الأول.\nاطلبيه من موقع زُهى، والدفع عند الاستلام.   [title: ركن الشاي والقهوة مترتّب ☕]",
    "الريموت كل مرة يختفي بين المخدات؟\nعلّقي منظم الكنبة على دراعها، وحطي فيه الريموت والموبايل ومجلتك في مكان واحد جنبك.\nشوفيه في الفيديو واطلبيه بالدفع عند الاستلام.   [title: الريموت جنبك مش تحت المخدة]",
    "وقت الساندوتشات، خلي الجبنة واللانشون في مكان واحد.\nمنظم شفاف وكل صنف له دور، والأدوار بتترص فوق بعض عشان فطارك يبقى في متناول إيدك.\nاطلبيه من الموقع، والدفع عند الاستلام.   [title: الجبنة واللانشون في مكان واحد]",
];

export const knownOf = (l: Launch): Known => ({ facts: l.facts, code: l.code, name: l.name, en: l.en, voice: l.voice });
const PRE = ["وال", "بال", "فال", "كال", "ولل", "لل", "ال", "و", "ب", "ف", "ل", "ك", "ه", "م"], SUF = ["هالك", "هولك", "يها", "وها", "تها", "هم", "ها", "كم", "نا", "ني", "كي", "لك", "لي", "له", "ين", "ات", "ون", "وا", "ه", "ك", "ي", "ا", "ش", "ت"];
const cut = (w: string, min: number) => [w, ...PRE.filter(p => w.startsWith(p) && w.length - p.length >= min).map(p => w.slice(p.length))].flatMap(x => [x, ...SUF.filter(e => x.endsWith(e) && x.length - e.length >= min).map(e => x.slice(0, -e.length))]);
let stems: Set<string> | null = null;
const stemsOf = (text: string) => { const words = flat(text).match(/[ء-ي]{3,}/g) || []; return new Set([...words, ...words.flatMap(w => cut(w, 4))]); };
/** The words in a text that neither the shop nor the product's own facts ever used: most are fine, one the model made up is among them. */
export function oddIn(text: string, l: Launch): string[] {
    stems ??= stemsOf(VOCAB);
    const own = stemsOf(`${l.facts} ${l.name}`), known = (f: string) => stems!.has(f) || own.has(f);
    return [...new Set((flat(text).match(/[ء-ي]{3,}/g) || []).filter(w => !cut(w, 3).some(known)))];
}
/** An ad is read in lines: the hook alone, what it is, then what to do. One written in a single block is cut at its sentences. */
export function lined(text: string): string {
    if (/\n/.test(text.trim())) return text.trim();
    const parts = text.trim().match(/[^.؟!…]+[.؟!…]+["»)\p{Extended_Pictographic}\uFE0F\s]*|[^.؟!…]+$/gu)?.map(t => t.trim()).filter(Boolean) || [];
    return parts.length < 3 ? parts.join("\n") : [parts[0], parts.slice(1, -1).join(" "), parts[parts.length - 1]].join("\n");
}
export const wordsOf = (v: PageText | AdText[]) => (Array.isArray(v) ? v.flatMap(a => [a.text, a.title]) : piecesOf(v).map(([, t]) => t)).join("\n");

const RULES = (l: Launch, shop: string, tone: string) => `You write for «${shop}», an Egyptian online shop for the home. The customer is ${l.voice === "she" ? "an Egyptian woman: speak to her in the feminine («اطلبي، شوفي، حطي»)" : "an Egyptian man: speak to him in the masculine («اطلب، شوف، حط»)"}, middle class or better, on a phone, scrolling.

The voice: everyday Egyptian Arabic exactly as people speak it at home, calm and sure of itself, short. Like a friend with taste showing something in their kitchen, not an advert. Every sentence is something you can see or do.${tone ? `\nThe owner's own notes on the voice, which win over the rest: ${tone}` : ""}

NEVER, in any field (each is checked by a program, and one of them throws the whole text away):
- a price, a discount, an offer, «مجاني», a guarantee, returning or exchanging
- opening or checking the parcel before paying («معاينة»)
- a number, measure, material, capacity, colour, feature or accessory that is NOT in WHAT IS KNOWN. When it is not known, write around it: say what the thing does. Do not guess from the kind of product or from a picture. Never say something comes with it unless it is listed there.
- «الأكثر مبيعاً», «تريند», «أفضل», «جودة عالية», «مثالي», «رائع», «سحري», «مذهل», any praise that says nothing; health claims; false hurry («الكمية محدودة»)
- book Arabic: هل، هذا، التي، سوف، يمكنك، لديك، احصلي، استمتعي، تتميز. ضعي، أحذية، منضدة، قومي بـ. Say: ده، اللي، هـ، تقدري، عندك، حطي، جزم، ترابيزة
- telling them to choose a colour, a size or a shape: the order form has no choice. When the supplier has several, speak of what they all share
- English words, stars, links, phone numbers, exclamation marks in a row. At most one emoji in an ad, none on a page.`;
const about = (l: Launch) => `PRODUCT: ${l.name} (${l.en}), code ${l.code}
WHAT IS KNOWN (the only source):
«««
${l.facts.trim().slice(0, 2500)}
»»»`;
/** What the chosen pictures show, when somebody looked. */
const pictures = (l: Launch, s: Shot[]) => s.length && s.every(x => x.says) ? `\nThe two pictures of the scene, in order: ${s.map((x, i) => `${i + 1}) ${x.says}`).join("  ")}\nCups, plates, food, plants, hands and furniture in them are only there for the picture: they do NOT come with the product, and nothing about it is learned from them.` : "";

const pagePrompt = (l: Launch, shop: string, tone: string) => `${RULES(l, shop, tone)}

You fill the words of the product's page in the store. It is short on purpose: who comes from the ad should see in ten seconds what it does for them, and order. The order form is right under it.
- plan: not shown to anyone. In one Arabic line, before the rest: what this thing really does, where in the house, and the ONE thing that is different once it is there. The hook, the lead and the scene all come out of this line and nothing else.
- title: the product's plain name in Arabic, with its most telling feature; at most ${LIMITS.title} letters, no code.
- label: the kind of thing, small above the hook; at most ${LIMITS.label}.
- hook: the big line. What changes in their day, in a few words you can picture; a plain statement. Two halves only when this thing itself brings about both of them, else one short sentence. Not the product's name, not an order to buy, not a question. At most ${LIMITS.hook}.
- lead: one or two sentences: the moment it is for, and what it does there. At most ${LIMITS.lead}.
- cta: the button; an action with the product's short name («شوفي السعر واطلبي الرف»). At most ${LIMITS.cta}.
- facts: exactly 3 plain facts out of WHAT IS KNOWN, each at most ${LIMITS.fact} letters: a count, a size, a material, what it does.
- scene: title (at most ${LIMITS.sceneTitle}) and text (2 or 3 short sentences, at most ${LIMITS.sceneText}): a real place and time in an Egyptian home where it earns its place, another use of it if there is one.
- demo: title (at most ${LIMITS.demoTitle}) and text (at most ${LIMITS.demoText}) beside its video: what to watch for while it works.
- steps: how it is used, 3 steps, ONLY when using it really goes in steps and they are clear from what is known (b: one or two words, at most ${LIMITS.stepB}; text: at most ${LIMITS.stepText}); else an empty list.
- captions: one short line for each of the two scene pictures, saying what is in it; an empty list when it is not told what they show.
- faq: 2 or 3 questions a careful buyer really asks before ordering this (its size, does it fit, how it is fixed or cleaned), each answered straight out of what is known (q at most ${LIMITS.q}, a at most ${LIMITS.a}). A question that what is known cannot answer is not asked; what comes in the box only when it is listed there. Nothing on payment or shipping: that one is added.
- order: title («اطلبي …», at most ${LIMITS.orderTitle}) and a line that sends them to the form under it (at most ${LIMITS.orderText}).
- meta: for Google, one sentence with the product and what it does, at most ${LIMITS.meta}. about: what it is and what it does, 2 sentences, at most ${LIMITS.about}.
${HOOKS}
Each part says something new: no idea twice. Each sentence must be true of THIS thing: a cover does not free the counter, a shelf does not clean.

Two pages of the shop that sell. Learn how they think and how long they are. They are other products: their counter, their jars and their mornings have no place in yours, nor have their sentences:
${PAGES.map(p => `KNOWN: ${p.known}\n${JSON.stringify(p.page)}`).join("\n\n")}`;

const adsPrompt = (l: Launch, shop: string, tone: string, count: number) => `${RULES(l, shop, tone)}

You write ${count === 1 ? "the text of ONE ad" : `the texts of ${count} ads, one for each video, each from a DIFFERENT angle,`} for Facebook and Instagram. ${isChat(l) ? "Its button opens a chat with the shop: there is no page and no link." : "It sends them to the product's page."} Each:
- plan: not shown to anyone. In one Arabic line: the annoying moment, and how this very thing ends it. If it does not end it, choose another moment.
- text: line 1 is the hook: the everyday moment that annoys them, as they would say it themselves, usually a question, at most ${LIMITS.adHook} letters. They must see their own kitchen, desk or bag in it. Never the product's name, never «جديد» or «اطلبي» first. Then a line or two: what the thing is and what it does about that very moment, with one or two real facts. Last line: ${isChat(l) ? `«${l.voice === "she" ? "ابعتيلنا" : "ابعتلنا"} رسالة» with what they get by writing (the order, or an answer to a question), and «الدفع عند الاستلام»; never «الموقع», «اللينك» or «واتساب»` : "a call to act and «الدفع عند الاستلام»"}. In all 120 to 330 letters, each part on a line of its own.
- title: under the video, at most ${LIMITS.adTitle} letters: the result they get, not the product's name.
- angle: two or three words naming the angle, in Arabic.
No price: ${isChat(l) ? "it is told in the chat" : "it is on the page"}.

Ads of this shop that brought orders for the least money. Learn the thinking; they are other products, so their moments and sentences are not yours:
${WINNERS.map((w, i) => `${i + 1})\n${w}`).join("\n")}`;

const faultsSaid = (f: Fault[]) => f.slice(0, 16).map(x => `- ${x.at}: ${x.say}`).join("\n");
/** These models let a letter of another alphabet slip in, and write «\n» as two letters. */
const tidy = <T>(v: T): T => sound(JSON.parse(JSON.stringify(v), (_, s) => typeof s === "string" ? s.replace(/\\n/g, "\n").replace(/[\u200b-\u200f\u202a-\u202e]/g, "").replace(/[ \t]{2,}/g, " ").replace(/ +([،.؟!:])/g, "$1")
    // «الغداء» is written, «الغدا» is said.
    .replace(/(?<![ء-ي])((?:و|ب|ف|ل)?(?:ال|لل)?(?:غدا|عشا|غطا|شتا|هوا))ء(?![ء-ي])/g, "$1").trim() : s));
type Made<T> = { value: T | null; faults: Fault[]; error?: string; model?: string };

async function ask<T>(b: string, what: string, messages: { role: "system" | "user" | "assistant"; content: string }[], schema: Record<string, unknown>, o: { line: string[]; within: number; maxTokens: number; temperature: number; good?: (v: T) => boolean }): Promise<{ value: T | null; error?: string; model?: string }> {
    const r = await chatFree(o.line, { messages, schema, maxTokens: o.maxTokens, temperature: o.temperature, reasoning: "none", timeoutMs: Math.min(38_000, o.within) }, { within: o.within, good: a => { const v = parseJson<T>(a.message.content); return !!v && (!o.good || o.good(v)); } });
    if ("error" in r) { void logRun({ businessId: b, kind: "product_finder", model: o.line[0], ok: false, error: r.error.slice(0, 160), summary: `launch: ${what}` }); return { value: null, error: DAY_DONE.test(r.error) ? DONE_WORDS : BUSY_WORDS }; }
    void logRun({ businessId: b, kind: "product_finder", model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens, cost: r.cost, ok: true, summary: `launch: ${what}`.slice(0, 80) });
    const v = parseJson<T>(r.message.content);
    return v ? { value: tidy(v), model: r.model } : { value: null, error: BUSY_WORDS };
}

/** From a model whose Egyptian is poor, words nobody uses are a mistake; from a good one they are only looked at again. */
const invented = (v: PageText | AdText[], l: Launch, model?: string): Fault[] => { const odd = isGood(model) ? [] : oddIn(wordsOf(v), l); return odd.length > 3 ? [{ at: "words", say: `كلمات غريبة، اكتبها بكلام المصريين العادي: ${odd.slice(0, 12).join("، ")}` }] : []; };

/** What comes back in the wrong shape is made whole, so that the rules can say what is missing. */
function pageShape(v: Partial<PageText> | null): PageText | null {
    if (!v || typeof v.hook !== "string") return null;
    const s = (x: unknown) => typeof x === "string" ? x : "", two = (x: unknown) => ({ title: s((x as PageText["scene"])?.title), text: s((x as PageText["scene"])?.text) }), l = <T>(x: unknown, f: (y: never) => T) => (Array.isArray(x) ? x : []).map(y => f(y as never));
    return { title: s(v.title), label: s(v.label), hook: s(v.hook), lead: s(v.lead), cta: s(v.cta), facts: l(v.facts, s).filter(Boolean).slice(0, 3), scene: two(v.scene), demo: two(v.demo), steps: l(v.steps, (x: PageText["steps"][number]) => ({ b: s(x?.b), text: s(x?.text) })).filter(x => x.b && x.text).slice(0, 3), captions: l(v.captions, s).slice(0, 2), faq: l(v.faq, (x: PageText["faq"][number]) => ({ q: s(x?.q), a: s(x?.a) })).filter(x => x.q && x.a).slice(0, 4), order: two(v.order), meta: s(v.meta), about: s(v.about) };
}

export interface Hand { business: string; shop: string; tone: string; /** Milliseconds left of the step on the server. */ within: number; /** The best writers were waited for: any that answers. */ any?: boolean }
/** The page's words: the first time, once more with what was wrong, or changed as the owner asked. */
/** The places of the page as people call them. Each word is read once, the exact ones first: «عنوان الفيديو» is not the headline. */
const PLACES: [RegExp, (keyof PageText)[]][] = [
    [/اسم المنتج|اسمه في الستور|اسم الستور/g, ["title"]], [/(?:عنوان|كلام|نص|وصف) ال?فيديو\S*/g, ["demo"]], [/(?:عنوان|كلام|نص) (?:ال)?(?:طلب|فورم|اوردر)\S*/g, ["order"]], [/(?:عنوان|كلام|نص|فقره|جزء) (?:ال)?(?:استخدام|مشهد)\S*/g, ["scene"]],
    [/وصف جوجل|الميتا/g, ["meta"]], [/وصف المنتج|الوصف/g, ["about"]], [/(?:الكلام|السطر|النص|اللي) (?:اللي )?(?:تحته|تحت العنوان)|المقدمه/g, ["lead"]], [/السطر اللي فوق(?: العنوان)?/g, ["label"]], [/(?:ال)?زرار\S*|الزر(?![ء-ي])/g, ["cta"]],
    [/(?:ال)?(?:اسئله|سؤال|اجابه|اجابات)/g, ["faq"]], [/(?:ال)?خطوات|(?:ال)?خطوه/g, ["steps"]], [/(?:تحت|علي) الصور\S*/g, ["captions"]], [/(?:ال)?(?:هوك|هيدلاين|عنوان)|hook|headline/g, ["hook"]],
];
/** Which parts of the page the owner's words speak of; null when they name none: then any part may change but the product's name. */
export function placesIn(wish: string): (keyof PageText)[] | null {
    let t = flat(wish); const out: (keyof PageText)[] = [];
    for (const [re, keys] of PLACES) { const next = t.replace(re, " "); if (next !== t) { out.push(...keys); t = next; } }
    return out.length ? out : null;
}
/** What the owner did not speak of stays as it is, whatever the model wrote. */
export function onlyThere(was: PageText, now: PageText, places: (keyof PageText)[] | null): PageText {
    return places ? Object.assign({ ...was }, Object.fromEntries(places.map(k => [k, now[k]]))) as PageText : { ...now, title: was.title };
}
/** «الإعلان التاني»: that one alone. */
const NTH: [RegExp, number][] = [[/الاول(?:ه|اني)?(?![ء-ي])|رقم 1(?!\d)/, 0], [/التاني|الثاني|رقم 2(?!\d)/, 1], [/التالت|الثالث|رقم 3(?!\d)/, 2], [/الرابع|رقم 4(?!\d)/, 3]];
export function onlyThat(was: AdText[], now: AdText[], wish: string): AdText[] {
    const t = flat(wish), n = NTH.filter(([re]) => re.test(t)).map(([, i]) => i).filter(i => i < was.length);
    return n.length && was.length === now.length ? was.map((a, i) => n.includes(i) ? now[i] : a) : now;
}

export async function writePage(l: Launch, h: Hand, o: { wish?: string; draft?: PageText | null; wrong?: Fault[]; scene: Shot[]; tries: number }): Promise<Made<PageText>> {
    const places = o.wish && l.page ? placesIn(o.wish) : null, now = o.draft || (o.wish ? l.page : null), messages = [{ role: "system" as const, content: pagePrompt(l, h.shop, h.tone) }, { role: "user" as const, content: `${about(l)}${pictures(l, o.scene)}${now ? `\n\nTHE PAGE NOW:\n${JSON.stringify(now)}` : ""}${o.wish ? `\n\nTHE OWNER ASKS: «${o.wish.slice(0, 600)}»\nDo exactly that${places ? ` in: ${places.join(", ")}` : ""}. Every field they did not speak of stays as it is, word for word.` : ""}${o.wrong?.length ? `\n\nTHE CHECK FOUND THESE MISTAKES. Rewrite only these fields and keep the rest word for word:\n${faultsSaid(o.wrong)}` : ""}` }];
    // Another model each time: what one cannot see, the next does.
    const r = await ask<PageText>(h.business, `page ${l.code}`, messages, PAGE_SCHEMA, { line: writers(o.tries, h.any), within: h.within, maxTokens: 2200, temperature: o.wrong?.length ? 0.2 : 0.55 });
    const made = pageShape(r.value), value = made && o.wish && l.page ? onlyThere(l.page, made, places) : made;
    if (!value) return { value: null, faults: [], error: r.error || BUSY_WORDS };
    if (!o.scene.length || !o.scene.every(x => x.says)) value.captions = [];
    const faults = [...pageFaults(value, knownOf(l)), ...invented(value, l, r.model)];
    // A change of one place is judged by that place: the rest was read before, or the owner wrote it.
    return { value, faults: places ? faults.filter(f => places.some(k => f.at.split(".")[0] === k)) : faults, model: r.model };
}
export async function writeAds(l: Launch, h: Hand, o: { count: number; wish?: string; draft?: AdText[] | null; wrong?: Fault[]; tries: number }): Promise<Made<AdText[]>> {
    const now = o.draft || (o.wish ? l.ad?.texts : null), said = l.page ? `\nIts page says: ${l.page.hook} ${l.page.lead}` : "";
    const messages = [{ role: "system" as const, content: adsPrompt(l, h.shop, h.tone, o.count) }, { role: "user" as const, content: `${about(l)}${said}\n\nWrite ${o.count}.${now?.length ? `\n\nTHE ADS NOW:\n${JSON.stringify(now)}` : ""}${o.wish ? `\n\nTHE OWNER ASKS: «${o.wish.slice(0, 600)}»\nDo exactly that; what they did not speak of stays word for word.` : ""}${o.wrong?.length ? `\n\nTHE CHECK FOUND THESE MISTAKES (the number is the ad's, from 0). Mend them and keep the rest:\n${faultsSaid(o.wrong)}` : ""}` }];
    const r = await ask<{ ads: AdText[] }>(h.business, `ads ${l.code}`, messages, ADS_SCHEMA, { line: writers(o.tries, h.any), within: h.within, maxTokens: 1400, temperature: o.wrong?.length ? 0.2 : 0.65 });
    const value = Array.isArray(r.value?.ads) ? r.value.ads.map(a => ({ angle: String(a?.angle || ""), text: String(a?.text || ""), title: String(a?.title || "").replace(/^\[?title:?\s*/i, "").replace(/\]$/, "") })).slice(0, o.count) : null;
    if (value && o.wish && l.ad?.texts.length) value.splice(0, value.length, ...onlyThat(l.ad.texts, value, o.wish));
    return value?.length ? { value, faults: [...adFaults(value, knownOf(l), o.count, isChat(l)), ...invented(value, l, r.model)], model: r.model } : { value: null, faults: [], error: r.error || BUSY_WORDS };
}

const LINES_SCHEMA = obj({ edits: { type: "array", maxItems: 40, items: obj({ n: { type: "integer" }, text: str }) } });
/** The page a product already has, line by line: the ones the owner's wish is about, written again. What nobody told us of the product is refused. */
export async function rewriteLines(l: Launch, h: Hand, lines: string[], o: { wish: string; wrong?: Fault[]; tries: number }): Promise<Made<{ n: number; text: string }[]>> {
    const system = `${RULES(l, h.shop, h.tone)}

You are given the lines of a sales page that is up now, numbered. The owner says what to change. Give back ONLY the lines that must change, each with its number and its whole new text; the rest stays as it is, so leave it out.
- About the same length as the line it replaces, and the same job: a heading stays a heading, a button stays a button.
- Speak to the customer as the page already does (feminine or masculine), and keep its emojis and its « • » between parts.
- When a line says nothing any more once the wish is done, give it an empty text and it is taken off; a question that goes takes its answer with it.
- Say nothing of the product that is neither on the page, in the facts, nor in the owner's words. Nothing is ever promised about opening or checking the parcel before paying, nor free shipping.
- When nothing on the page has to do with the wish, edits is empty.`;
    const r = await ask<{ edits: { n: number; text: string }[] }>(h.business, `lines ${l.code}`, [{ role: "system", content: system }, { role: "user", content: `${about(l)}\n\nTHE PAGE NOW:\n${lines.map((t, i) => `${i + 1}) ${t.replace(/\n/g, " / ")}`).join("\n").slice(0, 14_000)}\n\nTHE OWNER ASKS: «${o.wish.slice(0, 600)}»${o.wrong?.length ? `\n\nTHE CHECK FOUND THESE MISTAKES IN YOUR LAST TRY. Give the whole answer again without them:\n${faultsSaid(o.wrong)}` : ""}` }], LINES_SCHEMA, { line: writers(o.tries, h.any), within: h.within, maxTokens: 2600, temperature: o.wrong?.length ? 0.2 : 0.45 });
    if (!Array.isArray(r.value?.edits)) return { value: null, faults: [], error: r.error || BUSY_WORDS };
    const met = new Set<number>(), value = r.value.edits.flatMap(e => { const n = Math.round(Number(e?.n)) - 1, text = String(e?.text ?? "").replace(/\s+\/\s+/g, "\n").trim(); if (!lines[n] || met.has(n) || text === lines[n]) return []; met.add(n); return [{ n, text }]; });
    // What the page says already, and what the owner says now, is known.
    const known = { ...knownOf(l), facts: [l.facts, ...lines, o.wish].join("\n") }, old = new Set(lines.flatMap(t => wrongIn(t, known)));
    return { value, faults: value.flatMap(e => e.text ? wrongIn(e.text, known).filter(f => !old.has(f)).map(say => ({ at: `line ${e.n + 1}`, say })) : []), model: r.model };
}

/**
 * Another model reads it as the customer would. What it mends is taken only when the rules agree with the new words; what it
 * finds said of the product that nobody told us (`doubts`) goes back to be written again.
 */
export async function readOver<T extends PageText | AdText[]>(l: Launch, h: Hand, value: T, wrongNow: (v: T) => Fault[], /** What the owner asked to change, and where when they named it. */ wish?: string, places?: string[] | null): Promise<{ value: T; changed: number; read: boolean; doubts: Fault[]; /** What of the owner's wish is not there. */ missed?: Fault; error?: string }> {
    const odd = oddIn(wordsOf(value), l), ads = Array.isArray(value), pieces = ads ? value.flatMap((a, i): [string, string][] => [[`${i}.text`, a.text], [`${i}.title`, a.title]]) : piecesOf(value).filter(([, t]) => t).map(([at, t]): [string, string] => [at, t]);
    const judged = pieces.map(([at]) => at).filter(at => ads || /^(?:hook|lead|scene\.text|demo\.text|faq\.\d+\.a)$/.test(at));
    const r = await ask<{ asked?: string; does?: string; words?: { word: string; real: boolean; instead: string }[]; sense?: { at: string; objection: string; holds: boolean }[]; claims: { at: string; claim: string }[]; fixes: { at: string; wrong: string; better: string }[] }>(h.business, `reading ${l.code}`, [{ role: "system", content: `You are the last pair of eyes before the words of an Egyptian shop's ${ads ? "ads" : "page"} go up.${wish ? `

asked: the owner asked for this change: «${wish.slice(0, 400)}». Read ${places?.length ? places.join(", ") : "the words"} and see whether it is really there, in meaning, not only near it. "" when it is; otherwise what is missing, in a few Arabic words.` : `

asked: "".`}

does: in one short Arabic line, what this thing really does in the house, from WHAT IS KNOWN.

words: ${odd.length ? `one entry for EACH of these words, taken from the text: ${odd.slice(0, 24).join("، ")}. real: true when people in Cairo say it and it is the right word in its sentence (everyday verbs and their forms are). false when it is made up, misspelt, from another dialect or from books, or means something else. instead: when false, the everyday word that fits in its very place, in the same form; else "".` : "an empty list."}

sense: one entry for EACH of these: ${judged.join(", ")}. You are the customer, tired and hard to please.${ads ? "" : " (A video of it stands beside demo.text.)"} objection: the strongest thing you would say against this sentence, in a few Arabic words; about this sentence, not a copied one${ads ? "" : "; for an answer (faq), whether it answers its own question"}. Then holds: false when the objection is right: the thing in "does" does not bring this about, it speaks of something the thing never touches, its halves have nothing to do with each other or contradict, it only says where the thing stands and nothing gets better${ads ? "" : ", the answer speaks of something else"}, it can be heard as something rude, disgusting or laughable, or you do not understand it. true when the sentence is plain and true, whatever its style.
${HOOKS}

claims: go through it sentence by sentence, the answers of the questions first. List every sentence that states something about the PRODUCT which WHAT IS KNOWN does not say and which is not plain from what it is: that it needs or does not need assembling, how it is fixed, what it can carry or resist, how it is cleaned, what comes in the box, what else it works with or is good for, that it fits, does not scratch, does not fall. A buyer who gets something else returns it. Scenes from daily life, feelings and calls to order are not claims. Paying on delivery and ordering from the site are the shop's, not claims. claim: the words in question, copied.

fixes: only real mistakes of language: a sentence no Egyptian would say, a wrong or missing word, a wrong gender (the customer is ${l.voice === "she" ? "a woman" : "a man"}), a sentence that makes no sense. Good sentences stay untouched: do not polish, do not lengthen. Most texts need 0 to 3. wrong: what is wrong, in two or three words. better: the WHOLE field again in everyday Egyptian, as long or shorter, no price, no English, no new facts.

at: the field's name exactly as given. Empty lists when there is nothing.` }, { role: "user", content: `${about(l)}\n\nTHE WORDS:\n${pieces.map(([at, t]) => `${at}: ${t.replace(/\n/g, " / ")}`).join("\n")}` }], FIX_SCHEMA, { line: writers(1, h.any), within: h.within, maxTokens: 2600, temperature: 0.1 });
    if (!r.value) return { value, changed: 0, read: false, doubts: [], error: r.error };
    let now = value, changed = 0;
    const is = (at: unknown) => pieces.some(([a]) => a === at);
    for (const f of (r.value.fixes || []).slice(0, 8)) {
        if (!is(f?.at) || !f.better?.trim()) continue;
        const next = put(now, f.at, ads ? f.better.replace(/ ?\/ ?/g, "\n") : f.better);
        if (wrongNow(next).length <= wrongNow(now).length) { now = next; changed++; }
    }
    // A word nobody says: the right one in its very place, or its sentence is written again.
    const lost: Fault[] = [];
    for (const w of (r.value.words || []).slice(0, 24)) {
        const bad = flat(w?.word || ""), good = String(w?.instead || "").trim();
        if (w?.real !== false || !odd.includes(bad) || flat(good) === bad) continue;
        for (const [at] of pieces) {
            const t = String(pieceAt(now, at) ?? ""), next = t.replace(/[ء-ي\u064b-\u0652]+/g, x => flat(x) === bad ? good : x);
            if (next === t) continue;
            const v = put(now, at, next);
            if (/^[ء-ي\u064b-\u0652 ]{2,24}$/.test(good) && wrongNow(v).length <= wrongNow(now).length) { now = v; changed++; } else lost.push({ at, say: `كلمة مش من كلام المصريين هنا: «${w.word}»` });
        }
    }
    // Only what is really in the text now: a mended sentence, or words the reader made up, are no claim.
    const text = flat(wordsOf(now)), own = `${l.facts} ${l.name}`, doubts = (r.value.claims || []).filter(c => is(c?.at) && c.claim?.trim().length > 3 && !/عند الاستلام|من الموقع/.test(c.claim) && !saidThere(c.claim, own) && flat(c.claim).split(/\s+/).filter(w => text.includes(w)).length >= 2).slice(0, 6).map(c => ({ at: c.at, say: `مش مكتوب في المواصفات: «${c.claim.trim().slice(0, 90)}»` }));
    doubts.push(...lost.slice(0, 4));
    // A sentence that does not follow from the thing, unless it was mended just now.
    for (const x of (r.value.sense || []).slice(0, 12)) if (x?.holds === false && judged.includes(x.at) && !doubts.some(d => d.at === x.at) && pieceAt(now, x.at) === pieceAt(value, x.at)) doubts.push({ at: x.at, say: `${OFF}${String(x.objection || "").trim().slice(0, 120)}. المنتج بيعمل: ${String(r.value.does || "").trim().slice(0, 120)}` });
    const missed = wish && typeof r.value.asked === "string" && r.value.asked.trim().length > 2 && !/^(?:none|نعم|تمام|موجود|اه|ايوه)/i.test(flat(r.value.asked)) ? { at: places?.[0] || (ads ? "0.text" : "hook"), say: `صاحب المتجر طلب «${wish.slice(0, 200)}» ولسه مش موجود: ${r.value.asked.trim().slice(0, 120)}` } : undefined;
    return { value: now, changed, read: true, doubts, ...(missed ? { missed } : {}) };
}
const pieceAt = (v: PageText | AdText[], at: string) => at.split(".").reduce<unknown>((o, k) => o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined, v);
/** One piece changed, by its name («faq.1.a», «0.text»). */
export function put<T extends PageText | AdText[]>(value: T, at: string, text: string): T {
    const out = structuredClone(value) as unknown as Record<string, unknown>, way = at.split(".");
    let on: Record<string, unknown> = out;
    for (const k of way.slice(0, -1)) { if (!on || typeof on !== "object" || !(k in on)) return value; on = on[k] as Record<string, unknown>; }
    const last = way.at(-1)!;
    if (!on || typeof on !== "object" || typeof on[last] !== "string") return value;
    on[last] = text;
    return out as unknown as T;
}

/** A piece that no model could get right: said plainly by us, or left out. Better a plain line than a wrong one. */
export function plainPage(l: Launch, p: PageText, doubts: Fault[] = []): PageText {
    const she = l.voice === "she", k = knownOf(l), at = new Set([...pageFaults(p, k), ...doubts].map(f => f.at.split(".").slice(0, /^(?:faq|steps|facts|captions)/.test(f.at) ? 2 : 3).join("."))), short = l.name.split(/\s+/).slice(0, 4).join(" ");
    const q = structuredClone(p), is = (x: string) => at.has(x);
    if (is("title") || is("title.")) q.title = l.name.slice(0, LIMITS.title);
    if (is("label")) q.label = short.slice(0, LIMITS.label);
    if (is("cta")) q.cta = she ? "شوفي السعر واطلبي" : "شوف السعر واطلب";
    if (is("order.title")) q.order.title = `${she ? "اطلبي" : "اطلب"} ${short}`.slice(0, LIMITS.orderTitle);
    if (is("order.text")) q.order.text = she ? "كمّلي بياناتك في الفورم اللي تحت." : "كمّل بياناتك في الفورم اللي تحت.";
    if (is("demo.title")) q.demo.title = she ? "شوفيه وهو بيشتغل" : "شوفه وهو بيشتغل";
    if (is("demo.text")) q.demo.text = she ? "اتفرجي على الفيديو وشوفي حجمه وطريقة استخدامه." : "اتفرج على الفيديو وشوف حجمه وطريقة استخدامه.";
    q.captions = q.captions.map((c, i) => is(`captions.${i}`) ? "" : c);
    if ([...at].some(x => x.startsWith("steps"))) q.steps = [];
    const faq = q.faq.filter((_, i) => !is(`faq.${i}`));
    if (faq.length >= 1) q.faq = faq;
    if (is("meta")) q.meta = l.name.slice(0, LIMITS.meta);
    if (is("about")) q.about = l.name;
    return q;
}
