/**
 * «منتجات الموردين»: what Zuha already sells, to catch a supplier product we
 * have already (rules.md, stage 1, rule 5). The first trial run sent 5 products
 * of 10 that were already in the store, because the task read 238 names by eye.
 *
 * Two lists, read once a run:
 * - our products (English name, Arabic description, SKUs, cost, stock, picture);
 * - the EasyOrders store: the Arabic titles customers see, and their pictures.
 *   Its key is read from the business settings and never printed. If the store
 *   cannot be read (its rate limit), the copy from the last run is used.
 *
 * Each new product gets the closest few by words (Arabic and English, with
 * synonyms: «مطبقية» is a dish rack), and a picture sheet: the supplier's
 * picture beside theirs, for Claude to judge «the same product» by eye.
 */

import crypto from "crypto";
import { execSync } from "child_process";
import os from "os";
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const EO_API = "https://api.easy-orders.net/api/v1/external-apps/products";
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Words
const DIGITS = "٠١٢٣٤٥٦٧٨٩";
export function normalize(s) {
    return String(s || "").toLowerCase()
        .replace(/[ً-ٰٟـ]/g, "")
        .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
        .replace(/[٠-٩]/g, d => String(DIGITS.indexOf(d)))
        .replace(/([ء-ي])(\d)/g, "$1 $2").replace(/(\d)([ء-ي])/g, "$1 $2") // «ترولي3» is «ترولي 3»
        .replace(/[^a-z0-9ء-ي]+/g, " ").trim();
}
function stem(t) {
    if (/^[a-z0-9]+$/.test(t)) {
        if (t.length > 4 && /(?:sh|ch|x|ss)es$/.test(t)) return t.slice(0, -2);
        if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
        return t;
    }
    for (const p of ["وال", "بال", "فال", "كال", "لل", "ال"]) if (t.startsWith(p) && t.length - p.length >= 3) { t = t.slice(p.length); break; }
    if (t.length >= 5 && t.endsWith("ات")) t = t.slice(0, -2);
    if (t.length >= 4 && t.endsWith("ه")) t = t.slice(0, -1);
    return t;
}

// The same thing in the suppliers' words, ours, and English.
const CONCEPTS = {
    dishrack: "مطبقيه مطبقيات تصفيه_اطباق drying dish dishe",
    shoe: "جزامه جزامات احذيه حذاء شوز كوتشي shoe sneaker",
    jewelry: "اكسسوار اكسسوارات مجوهرات حلي jewelry jewellery accessory accessorie",
    drawer: "درج ادراج drawer",
    cutlery: "معالق معلقه شوك سكاكين cutlery spoon utensil flatware",
    fridge: "تلاجه ثلاجه fridge refrigerator",
    router: "راوتر router wifi",
    basket: "سله سلات سبت باسكت basket",
    trash: "زباله قمامه trash garbage waste",
    rattan: "رتان راتان خوص rattan wicker woven",
    salad: "سلطه salad",
    spinner: "مجفف تجفيف spinner dryer",
    acrylic: "اكريليك اكريلك acrylic",
    bamboo: "بامبو bamboo",
    wood: "خشب خشبي wooden wood",
    spice: "توابل بهارات spice",
    water: "مياه مايه ميه water",
    dispenser: "حنفيه موزع ديسبنسر dispenser pump",
    bottle: "قاروره زجاجه جركن bottle gallon",
    makeup: "ميكب ميكاب مكياج makeup cosmetic",
    watch: "ساعات watch",
    glasses: "نظارات نضارات نظاره نضاره glasse sunglasse eyewear",
    hanger: "شماعه شماعات hanger",
    mat: "دواسه سجاده mat rug",
    mug: "مج مجات كوب اكواب mug cup",
    towel: "فوط فوطه منشفه towel",
    iron: "مكواه iron ironing",
    table: "ترابيزه طاوله table",
    fan: "مروحه fan",
    lamp: "اباجوره لمبه اضاءه lamp",
    tray: "صينيه صواني tray",
    kettle: "كاتيل غلايه kettle",
    vacuum: "مكنسه vacuum blower",
    bag: "شنطه حقيبه bag",
    holder: "حامل استاند stand holder",
    sink: "حوض sink",
    bread: "عيش مخبوزات عياشه bread",
    oil: "زيت oil",
    ice: "تلج ثلج ice",
    coffee: "قهوه اسبريسو coffee",
    clothes: "هدوم ملابس clothe laundry",
    bathroom: "حمام bathroom",
    kitchen: "مطبخ kitchen",
    box: "بوكس صندوق علبه box",
    cabinet: "دولاب خزانه cabinet wardrobe closet",
    shelf: "رف ارفف shelf shelve",
    pot: "حله حلل pot",
    knife: "سكينه سكين knife knive",
    cable: "سلك اسلاك كابل cable wire",
    popcorn: "فشار popcorn",
    toaster: "توستر toaster",
    charcoal: "فحم charcoal",
    egg: "بيض egg",
    fruit: "فاكهه فواكه fruit",
    vegetable: "خضار خضروات vegetable",
    layer: "دور ادوار طبقات layer tier",
    organizer: "منظم منظمات اورجانيزر organizer organiser",
    storage: "تخزين حفظ storage",
    lid: "غطا غطاء lid",
    plant: "زرع نبات plant",
    pet: "قطط قطه كلاب pet cat",
    car: "عربيه سياره car",
    trolley: "ترولي تروللي تربو trolley cart",
    baby: "اطفال طفل baby kid",
};
const STOP = new Set(("من في على علي مع و او أو ل عن ده دي دا اللي الي كل جدا جداً هتجيب شيك جديد جديده تريند التريند مستورد خامه ممتاز ممتازه سعر بسعر جنيه ج ج.م " +
    "لون الوان مقاس مقاسات حجم قطعه قطع عرض عروض يا لو بس كمان مش هو هي انتي انت ليكي ليك عشان علشان لكل بكل ف ب " +
    "the with for set pcs pc and of in by to a an zuha store متجر زهي زهى piece pieces new").split(" ").map(w => stem(normalize(w))).filter(Boolean));
const CONCEPT_OF = new Map();
for (const [c, words] of Object.entries(CONCEPTS)) for (const w of words.split(" ")) CONCEPT_OF.set(stem(normalize(w.replace(/_/g, " "))), `#${c}`);

/** A text's words: Arabic and English apart (our names carry both), each with its concepts. */
function words(text) {
    const ar = new Set(), en = new Set();
    for (const raw of normalize(text).split(/\s+/)) {
        if (!raw || raw.length < 2 || /^\d+$/.test(raw)) continue;
        if (/[a-z]/.test(raw) && /\d/.test(raw)) continue; // a code (DR3, sku-123): not a word
        const t = stem(raw);
        if (!t || STOP.has(t)) continue;
        const side = /^[a-z0-9]+$/.test(t) ? en : ar;
        side.add(t);
        const c = CONCEPT_OF.get(t);
        if (c) side.add(c);
    }
    return { ar, en };
}

// ---------------------------------------------------------------------------
// The two lists

async function easyOrdersProducts(key) {
    const out = [];
    for (let page = 1; page <= 40; page++) {
        let res;
        for (let attempt = 0; attempt < 4; attempt++) {
            res = await fetch(`${EO_API}?page=${page}&limit=50`, { headers: { "Api-Key": key }, signal: AbortSignal.timeout(20000) });
            if (res.status !== 429) break;
            await sleep(4000 * (attempt + 1));
        }
        if (!res.ok) throw new Error(`EasyOrders ${res.status}`);
        const j = await res.json();
        out.push(...(j.data || []));
        if (page >= (j.totalPages || 1)) break;
        await sleep(1500);
    }
    return out.map(p => ({ id: p.id, name: p.name, price: p.price, slug: p.slug, thumb: p.thumb, hidden: !!p.hidden }));
}

/**
 * Our products and the EasyOrders store, as one list of candidates. A store
 * product whose title or link carries one of our SKUs (DR3, MO9) is the same
 * product: one candidate with both names.
 */
export async function loadCatalog({ db, ZUHA, cacheFile }) {
    const errors = [];
    const [products, variants, biz] = await Promise.all([
        db(`products?select=id,name,description,image_url&business_id=eq.${ZUHA}&archived=eq.false&order=id`),
        db(`variants?select=sku,product_id,cost_price,sale_price,stock_qty&business_id=eq.${ZUHA}&archived=eq.false&order=id`),
        db(`businesses?select=theme_config&id=eq.${ZUHA}`),
    ]);
    let store = null;
    const tc = biz[0]?.theme_config || {};
    const key = tc?.integrations?.platforms?.easyorders?.apiKey || tc?.easyorders_api_key;
    if (key) {
        try { store = await easyOrdersProducts(key); fs.writeFileSync(cacheFile, JSON.stringify(store)); }
        catch (e) { errors.push(`EasyOrders: ${String(e.message || e).slice(0, 80)}`); }
    } else errors.push("EasyOrders: no key in the settings");
    if (!store && fs.existsSync(cacheFile)) { store = JSON.parse(fs.readFileSync(cacheFile, "utf8")); errors.push("EasyOrders: used the last run's copy"); }
    store = (store || []).filter(p => !p.hidden);

    const bySku = new Map();
    const items = [];
    for (const p of products) {
        const vs = variants.filter(v => v.product_id === p.id);
        const skus = [...new Set(vs.map(v => String(v.sku || "").trim()).filter(Boolean))];
        const cost = vs.map(v => Number(v.cost_price)).find(n => n > 0) || null;
        const price = vs.map(v => Number(v.sale_price)).find(n => n > 0) || null;
        // The description's first clause is the Arabic name («بخاخة زيت»); the rest is selling words.
        const arName = String(p.description || "").split(/[\n.،,–—:|-]/)[0].replace(/\s+/g, " ").trim().slice(0, 60);
        const item = {
            source: "zuha", sku: skus[0] || null, skus, name: p.name, name_ar: arName, cost, price,
            stock: vs.reduce((s, v) => s + (Number(v.stock_qty) || 0), 0), image: p.image_url || null, text: `${p.name} ${arName}`,
        };
        items.push(item);
        for (const s of skus) bySku.set(s.toLowerCase(), item);
    }
    for (const e of store) {
        const codes = `${e.name} ${e.slug}`.match(/[A-Za-z]{1,4}\d{1,3}/g) || [];
        const ours = codes.map(c => bySku.get(c.toLowerCase())).find(Boolean);
        if (ours) {
            ours.source = "both"; ours.name_ar = e.name.slice(0, 70); ours.store_price = e.price; ours.slug = e.slug;
            ours.store_image = e.thumb || null; ours.text += ` ${e.name}`;
        } else items.push({ source: "easyorders", sku: null, skus: [], name: e.name, name_ar: e.name.slice(0, 70), cost: null, price: e.price, slug: e.slug, image: e.thumb || null, text: e.name });
    }

    // How rare each word is in the catalog's names: a shared rare word means more.
    for (const it of items) it.words = words(it.text);
    const df = new Map();
    for (const it of items) for (const t of new Set([...it.words.ar, ...it.words.en])) df.set(t, (df.get(t) || 0) + 1);
    const idf = t => Math.log((items.length + 1) / ((df.get(t) || 0) + 1)) + 1;

    return {
        items, idf, errors,
        skus: [...new Set(items.flatMap(i => i.skus))],
        counts: { zuha: products.length, store: store.length, linked: items.filter(i => i.source === "both").length },
    };
}

/**
 * The catalog products closest to a supplier post, best first: how many of a
 * product name's words (Arabic, or English: whichever side shares more) the
 * post uses, each counted by how rare it is in the catalog, and half again
 * when it is in the post's first two lines (its title). A cost within 25% of
 * ours adds a little. About 1 is a strong match; tried on the first run's
 * duplicates (DR3, PH5, F34, SW23, W09), each came in the first three.
 * Words never decide: Claude compares the pictures (rules.md).
 */
export function matchCatalog(catalog, text, cost, { limit = 5, min = 0.4 } = {}) {
    const lines = String(text || "").split("\n").map(l => l.trim()).filter(Boolean);
    const all = words(lines.join(" ").slice(0, 500));
    const title = words(lines.slice(0, 2).join(" "));
    const inAll = new Set([...all.ar, ...all.en]), inTitle = new Set([...title.ar, ...title.en]);
    const out = [];
    for (const it of catalog.items) {
        let best = 0;
        for (const side of ["ar", "en"]) {
            let mass = 0;
            for (const t of it.words[side]) if (inAll.has(t)) mass += catalog.idf(t) * (inTitle.has(t) ? 1.5 : 1);
            best = Math.max(best, mass);
        }
        if (best && cost && it.cost && Math.abs(it.cost - cost) / it.cost <= 0.25) best += 2;
        best = Math.round(best / 20 * 100) / 100;
        if (best >= min) out.push({ it, score: best });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit).map(({ it, score }) => ({
        source: it.source, sku: it.sku, name: it.name, name_ar: it.name_ar, cost: it.cost, price: it.store_price || it.price,
        stock: it.stock ?? null, slug: it.slug || null, image_url: it.store_image || it.image, score,
    }));
}

// ---------------------------------------------------------------------------
// Pictures

const hash = s => crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);

/** A catalog picture, kept between runs (the same pictures come back every run). */
export async function catalogPicture(url, dir) {
    if (!url) return null;
    const file = path.join(dir, `${hash(url)}.jpg`);
    if (fs.existsSync(file)) return file;
    try {
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) return null;
        fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        return file;
    } catch { return null; }
}

// The project's sharp (the laptop), or one installed on its own beside the runs:
// a cloud run starts from a bare checkout, without node_modules.
let sharp;
const OWN_SHARP = path.join(os.homedir(), ".zuha-sharp");
function getSharp() {
    if (sharp !== undefined) return sharp;
    for (const base of [path.join(path.dirname(fileURLToPath(import.meta.url)), "../../package.json"), path.join(OWN_SHARP, "package.json")]) {
        try { sharp = createRequire(base)("sharp"); return sharp; } catch { /* the next */ }
    }
    try {
        fs.mkdirSync(OWN_SHARP, { recursive: true });
        execSync("npm install sharp --no-audit --no-fund --loglevel=error", { cwd: OWN_SHARP, stdio: "ignore", timeout: 180_000 });
        sharp = createRequire(path.join(OWN_SHARP, "package.json"))("sharp");
    } catch { sharp = null; }
    return sharp;
}

/**
 * One picture to look at: the supplier's first picture, then the closest
 * catalog products' (#1, #2, #3: their place in catalog_matches). Null when
 * the pictures cannot be put together; Claude then reads them one by one.
 */
export async function compareSheet(supplierPhoto, matches, out) {
    const s = getSharp();
    if (!s || !supplierPhoto) return null;
    const T = 320, H = 30;
    const tiles = [{ file: supplierPhoto, label: "SUPPLIER" }, ...matches.filter(m => m.image_local).slice(0, 3)
        .map(m => ({ file: m.image_local, label: `#${m.n} ${m.sku || "store"} ${m.score}` }))];
    if (tiles.length < 2) return null;
    try {
        const parts = await Promise.all(tiles.map(async (t, i) => {
            const img = await s(t.file).resize(T, T, { fit: "contain", background: "#ffffff" }).jpeg().toBuffer();
            const label = Buffer.from(`<svg width="${T}" height="${H}"><rect width="100%" height="100%" fill="${i ? "#eeeeee" : "#ffe08a"}"/>` +
                `<text x="8" y="21" font-family="Helvetica, Arial" font-size="17" fill="#000">${t.label.replace(/[<&>]/g, "")}</text></svg>`);
            return [{ input: label, left: i * (T + 6), top: 0 }, { input: img, left: i * (T + 6), top: H }];
        }));
        await s({ create: { width: tiles.length * (T + 6) - 6, height: T + H, channels: 3, background: "#ffffff" } })
            .composite(parts.flat()).jpeg({ quality: 80 }).toFile(out);
        return out;
    } catch { return null; }
}
