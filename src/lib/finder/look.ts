import { NICHES } from "./niches";

/**
 * What the model is asked about a product: only what can be SEEN in the post (what it is, what it is made of, how big,
 * does it solve something, would it film well), each on a scale with examples. It gives no rating: the rating is worked
 * out from these by rate.ts, whose weights come from how Zuha's own products really sold.
 */

const n = (...values: number[]) => ({ type: "integer", enum: values });
export const SEEN_SCHEMA = {
    type: "object", additionalProperties: false,
    required: ["product", "ar", "en", "niche", "cost", "was", "pack", "breaks", "size", "problem", "demo", "wow", "look", "electric", "choice", "ban", "season"],
    properties: {
        product: { type: "boolean" }, ar: { type: "string" }, en: { type: "string" }, niche: { type: "string", enum: Object.keys(NICHES) },
        cost: { type: ["number", "null"] }, was: { type: ["number", "null"] }, pack: { type: "string" }, breaks: n(0, 1, 2), size: n(1, 2, 3, 4), problem: n(0, 1, 2, 3), demo: n(0, 1, 2, 3), wow: n(0, 1, 2, 3), look: n(0, 1, 2, 3),
        electric: { type: "boolean" }, choice: { type: "boolean" }, ban: { type: "string", enum: ["none", "food", "cosmetics", "medical", "liquid", "weapon", "brand", "character"] },
        season: { type: "string", enum: ["none", "ramadan", "summer", "winter", "school", "bride", "gift"] },
    },
};

export const SEEN_PROMPT = `You look at ONE post of an Egyptian wholesale supplier (its text and a sheet of its pictures) for an online shop that sells home and everyday products through short Facebook video ads, cash on delivery. Report only what the post shows. Do not judge whether it would sell.

Fields:
- product: false when there is no single clear product: a greeting, a logo, a list of several unrelated products. One thing with its name or price printed on the picture IS a product, even when the words beside it say only «offers» or a price.
- ar: what it is, in the words an Egyptian shopper uses, 2 to 5 words, no brand, no marketing words. en: the same in English.
- niche: the closest one. kitchen_org = organising the kitchen or fridge, cook = tools for preparing food, cookware = pots and pans, serve = serving, cups, bottles, small_app = small electric home appliances, clean = cleaning and laundry, bath, clothes = organising clothes and wardrobes, beauty_org = organising make-up and jewellery, desk = desk and study, furniture = tables, shelves, light furniture, decor = decoration and lighting, bedding, kids, care = personal care tools, health = body comfort, car, travel = travel, bags, gadget = electronics and phone accessories, tools, sport, pets, ramadan = Ramadan lanterns and decorations, other.
- cost: the supplier's price in EGP for ONE piece or one set, from the text or printed on a picture (read its digits with care, ٠١٢٣٤٥٦٧٨٩ too). With several sizes: the first. A carton price is not the piece's price. null when there is none. was: the older, higher price crossed out or named beside it, else null.
- pack: what that price buys when it is not one piece ("طقم 3 قطع", "12 برطمان"), else "".
- breaks: 0 nothing breaks (plastic, acrylic, metal, wood, silicone, fabric); 1 a small part is glass; 2 it is glass, ceramic, porcelain, crystal or a mirror.
- size, as shipped: 1 fits a shoebox; 2 a carton up to about 40 cm; 3 larger but folds or ships flat; 4 longer than about 80 cm and neither folds, rolls nor comes in parts, or over 8 kg.
- problem: 0 only looks nice; 1 a small convenience; 2 ends an everyday annoyance (mess, lost space, wasted time); 3 a strong annoyance most homes have, understood from one picture.
- demo: could a 5-second video of it at work stop someone scrolling? 0 nothing to show; 1 it just sits there; 2 a clear use; 3 a movement, a transformation or a before and after that is a pleasure to watch.
- wow: how new it is to most Egyptian homes. 0 in every home; 1 common in the shops; 2 not seen often; 3 most people have never seen one.
- look: how it looks in the pictures. 0 plain or cheap; 1 ordinary; 2 pretty or stylish: people would be glad to have it on show; 3 striking: a design that makes people ask where it is from. 1 when there is no picture.
  In demo, wow and look use the whole scale: most things are 1, a few are 2, very few are 3.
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

/** The same for several of them in one question: a row of pictures each. */
export const ROWS_PROMPT = `Each picture is ONE row. The first tile of a row, in the red frame, is a product a supplier offers. Every tile after it, numbered 1, 2, 3 from left to right, is another product. The names tell you what is meant when a tile shows several things. For EVERY row, and EVERY numbered tile of it in order, say how the product in the red frame compares with it:
- match: 3 = the very same item: same shape, same parts, same way of working (another colour, another brand printed on it, or a different number of pieces in the set is still the same item). 2 = the same kind of product doing the same job, but visibly another design (another shape, other parts, another mechanism, another material). 1 = a different product for the same place or a related need. 0 = unrelated.
- sees: at most 8 words, in English: first the shape and the parts of the product itself in both, then what differs in them ("none" when nothing does). Look at the product, not at the photo: another angle, another background, things standing in it, a hand, writing on the photo and another shade of wood or metal are not differences.
3 means a shopper who ordered the tile and got the red one would not notice, except by colour, print or count. When the shape and every part agree, it is 3, not 2. A thing that only does the same job in another form (a board and a sheet that bends over the worktop's edge) is 2. Never compare tiles of different rows.
Answer with {"rows": [{"row": 1, "tiles": [{"tile": 1, "sees": "...", "match": 0}]}]}.`;
export const ROWS_SCHEMA = {
    type: "object", additionalProperties: false, required: ["rows"],
    properties: { rows: { type: "array", items: { type: "object", additionalProperties: false, required: ["row", "tiles"], properties: { row: { type: "integer" }, tiles: { type: "array", items: { type: "object", additionalProperties: false, required: ["tile", "sees", "match"], properties: { tile: { type: "integer" }, sees: { type: "string" }, match: { type: "integer", enum: [0, 1, 2, 3] } } } } } } } },
};
export interface ComparedRows { rows: { row: number; tiles: { tile: number; sees: string; match: 0 | 1 | 2 | 3 }[] }[] }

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
