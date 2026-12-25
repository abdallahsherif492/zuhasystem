import { NICHES } from "./niches";

/**
 * What the model is asked about a product: only what can be SEEN in the post (what it is, what it is made of, how big,
 * does it solve something, would it film well), each on a scale with examples. It gives no rating: the rating is worked
 * out from these by rate.ts, whose weights come from how Zuha's own products really sold.
 */

const n = (...values: number[]) => ({ type: "integer", enum: values });
export const SEEN_SCHEMA = {
    type: "object", additionalProperties: false,
    required: ["product", "ar", "en", "niche", "cost", "was", "pack", "breaks", "size", "problem", "demo", "wow", "electric", "choice", "ban", "season"],
    properties: {
        product: { type: "boolean" }, ar: { type: "string" }, en: { type: "string" }, niche: { type: "string", enum: Object.keys(NICHES) },
        cost: { type: ["number", "null"] }, was: { type: ["number", "null"] }, pack: { type: "string" }, breaks: n(0, 1, 2), size: n(1, 2, 3, 4), problem: n(0, 1, 2, 3), demo: n(0, 1, 2, 3), wow: n(0, 1, 2, 3),
        electric: { type: "boolean" }, choice: { type: "boolean" }, ban: { type: "string", enum: ["none", "food", "cosmetics", "medical", "liquid", "weapon", "brand", "character"] },
        season: { type: "string", enum: ["none", "ramadan", "summer", "winter", "school", "bride", "gift"] },
    },
};

export const SEEN_PROMPT = `You look at ONE post of an Egyptian wholesale supplier (its text and a sheet of its pictures) for an online shop that sells home and everyday products through short Facebook video ads, cash on delivery. Report only what the post shows. Do not judge whether it would sell.

Fields:
- product: false when there is no single clear product: an offers poster, a greeting, a logo, several unrelated products.
- ar: what it is, in the words an Egyptian shopper uses, 2 to 5 words, no brand, no marketing words. en: the same in English.
- niche: the closest one. kitchen_org = organising the kitchen or fridge, cook = tools for preparing food, cookware = pots and pans, serve = serving, cups, bottles, small_app = small electric home appliances, clean = cleaning and laundry, bath, clothes = organising clothes and wardrobes, beauty_org = organising make-up and jewellery, desk = desk and study, furniture = tables, shelves, light furniture, decor = decoration and lighting, bedding, kids, care = personal care tools, health = body comfort, car, travel = travel, bags, gadget = electronics and phone accessories, tools, sport, pets, ramadan = Ramadan lanterns and decorations, other.
- cost: the supplier's price in EGP for ONE piece or one set, from the text or written on a picture. With several sizes: the first. A carton price is not the piece's price. null when there is none. was: the older, higher price crossed out or named beside it, else null.
- pack: what that price buys when it is not one piece ("طقم 3 قطع", "12 برطمان"), else "".
- breaks: 0 nothing breaks (plastic, acrylic, metal, wood, silicone, fabric); 1 a small part is glass; 2 it is glass, ceramic, porcelain, crystal or a mirror.
- size, as shipped: 1 fits a shoebox; 2 a carton up to about 40 cm; 3 larger but folds or ships flat; 4 longer than about 80 cm and neither folds, rolls nor comes in parts, or over 8 kg.
- problem: 0 only looks nice; 1 a small convenience; 2 ends an everyday annoyance (mess, lost space, wasted time); 3 a strong annoyance most homes have, understood from one picture.
- demo: could a 5-second video show it work? 0 nothing to show; 1 it just sits there; 2 a clear use; 3 a striking before/after or movement.
- wow: 0 in every corner shop; 1 common, nicer design; 2 not seen often; 3 most people have never seen it.
- electric: it has a motor, a heater, a battery or a plug. choice: the buyer must choose a size or colour.
- ban: none for almost everything. Only: food (the product itself is eaten or drunk; boxes and tools for food are none), cosmetics (creams, make-up, perfume), medical (medicine, or a device that claims to treat; a bathroom scale or a massager is none), liquid (sold as a liquid that could leak), weapon, brand (a copy carrying the logo of a world-famous brand such as Stanley, Starbucks, Nike, Apple, Dyson or Gucci; the maker's own unknown name, or IKEA and SHEIN said as a style, is none), character (cartoon or film characters on it).
- season: ramadan, summer, winter, school, bride (buying for a new home), gift, else none.`;

/** Is it something the shop already sells? The supplier's picture against the closest few of ours, each on its own. */
export const COMPARE_PROMPT = `Picture 1 is a product a supplier offers. Each other picture is a product our shop already sells. The names tell you what is meant when a picture shows several things. For EVERY one of our pictures, in order, answer:
- sees: at most 8 words, in English: the main difference in shape, parts, material or the way it works between it and picture 1 ("none" when there is no difference).
- match: 3 = the very same item: same shape, same parts, same way of working (another colour, another brand printed on it, or a different number of pieces in the set is still the same item). 2 = the same kind of product doing the same job, but visibly another design (another shape, other parts, another mechanism, another material). 1 = a different product for the same place or a related need. 0 = unrelated.
Be strict with 3: put side by side, a shopper must be unable to tell them apart except by colour, print or count. A pan is not a pot, a flat mop is not a round mop, a rack for the sink is not a pull-out drawer for a cupboard.`;
export const COMPARE_SCHEMA = {
    type: "object", additionalProperties: false, required: ["ours"],
    properties: { ours: { type: "array", items: { type: "object", additionalProperties: false, required: ["picture", "sees", "match"], properties: { picture: { type: "integer" }, sees: { type: "string" }, match: { type: "integer", enum: [0, 1, 2, 3] } } } } },
};
export interface Compared { ours: { picture: number; sees: string; match: 0 | 1 | 2 | 3 }[] }

/** The words to sell it with, for a product worth a decision. */
export interface Kit { en: string; code: string; line: string; about: string; points: string[]; uses: string; hooks: string[]; pair: string; pair_why: string }
export const KIT_SCHEMA = {
    type: "object", additionalProperties: false, required: ["en", "letters", "line", "about", "points", "uses", "hooks", "pair", "pair_why"],
    properties: {
        en: { type: "string" }, letters: { type: "string" }, line: { type: "string" }, about: { type: "string" }, points: { type: "array", items: { type: "string" } }, uses: { type: "string" },
        hooks: { type: "array", items: { type: "string" } }, pair: { type: "string" }, pair_why: { type: "string" },
    },
};
export const KIT_PROMPT = `You write for «زُهى», an Egyptian online shop for home and everyday products. Warm, simple Egyptian colloquial Arabic, the way a friend recommends something; never classical Arabic, never exaggerated. Use only what the supplier's text and the pictures say: no invented measures, materials, warranties or health claims. Never mention the supplier, the wholesale price, or that the parcel can be opened before paying.
Fields:
- en: a clear English name, 2 to 4 words. letters: one or two capital letters from it, for the product code.
- line: one opening line with one emoji: the annoyance it ends, or the feeling it gives.
- about: one sentence: what it is.
- points: 4 or 5 benefits, each 3 to 9 words, no emoji, no numbering.
- uses: where or when it is used, with the colours or sizes if the text gives them; one line.
- hooks: 3 openings for a short video ad, each at most 12 words, each from a different angle (the annoyance, a surprise, a direct question). They must be sayable out loud.
- pair: the code of the ONE product of the shop's list below that people would really put in the same order, because the two are used together or in the same corner of the home. "" when you are not sure. pair_why: at most 10 words, why.`;
