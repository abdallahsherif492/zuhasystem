import { graphGet, graphPost, type MetaAccount } from "@/lib/ads/meta-api";
import { admin } from "@/lib/whatsapp/server";
import { GOVERNS, governOf, OUT, placesOf, type Place } from "./governs";
import { normalizeGovernorate } from "@/lib/governorates";
import type { AdPlan, Audience, Like, Spots } from "./types";

/**
 * Who a campaign is shown to, as Meta takes it. Every kind of audience here was measured alone on Meta's own estimates (28 and 30 Dec
 * 2026), because the obvious signs say nothing in Egypt: «Frequent travellers» holds 85% of the country, «Interior design» 46%,
 * «Luxury goods» 54%, and any of them in a list opens it to everyone.
 */

const J = (v: unknown) => JSON.stringify(v), act = (a: MetaAccount) => `act_${a.ad_account_id.replace(/\D/g, "")}`;
type Mark = { id: string; name: string };
type Layer = Partial<Record<"interests" | "behaviors" | "life_events" | "family_statuses", Mark[]>>;
const SHOP: Layer = { behaviors: [{ id: "6071631541183", name: "Engaged shoppers" }] };
const marks = (t: string): Mark[] => t.split(";").map(x => { const [id, ...n] = x.trim().split(" "); return { id, name: n.join(" ") }; });
/** One layer after the other: a person must fit one mark of each. */
const LAYERS: Partial<Record<Audience, Layer[]>> = {
    class: [SHOP, { interests: marks("6003427723137 IKEA; 6007925187168 Zara Home; 6003075578915 Home interior design; 6003077334693 Gated community; 6003324279606 International school; 6003243462342 Private school"), behaviors: marks("6004384041172 Apple (iOS) devices") }],
    shoppers: [SHOP],
    home: [SHOP, { interests: marks("6003077174939 Kitchenware; 6003342331987 Kitchen cabinet; 6003253467911 Modern furniture") }],
    brides: [SHOP, { life_events: marks("6002714398172 Newlywed (1 year); 6003050226972 Newlywed (6 months); 6013133420583 Newlywed (3 months); 6002714398772 Newly-engaged (6 months); 6003050210972 Newly engaged (1 year); 6012631862383 Newly engaged (3 months)"), interests: marks("6003028599807 Bride; 6003174968634 Newlywed") }],
    mothers: [SHOP, { interests: marks("6002991239659 Motherhood"), family_statuses: marks("6023005372383 Parents (up to 12 months); 6023005458383 Parents with toddlers; 6023005529383 Parents with preschoolers; 6023005570783 Parents with early school-age children; 6023080302983 Parents with preteens") }],
};
const PLACES: Record<Exclude<Spots, "auto">, Record<string, string[]>> = {
    reels: { publisher_platforms: ["facebook", "instagram"], facebook_positions: ["facebook_reels", "story"], instagram_positions: ["reels", "story"] },
    facebook: { publisher_platforms: ["facebook"] }, instagram: { publisher_platforms: ["instagram"] },
};
/** The account's own audiences, by what they hold (crowdsFor). */
export interface Crowds { buyers?: string; alike?: string; again?: string }
export type Plan = Omit<AdPlan, "daily" | "start" | "texts">;

/** Where: the cities, or all of the land, without the governorates the owner took out. */
export function groundOf(p: Pick<Plan, "no" | "land">) {
    const no = (p.no || []).filter(k => governOf(k)), left = GOVERNS.filter(g => !no.includes(g.key)), out = [...no, ...(p.land ? [OUT.key] : [])];
    return {
        geo_locations: { ...(p.land ? { countries: ["EG"] } : { regions: left.filter(g => !g.towns.length).map(g => ({ key: g.key })), cities: left.flatMap(g => g.towns).map(key => ({ key })) }), location_types: ["home", "recent"] },
        ...(out.length ? { excluded_geo_locations: { regions: out.map(key => ({ key })) } } : {}),
    };
}
export function audienceOf(p: Plan, crowds: Crowds = {}) {
    const from = Math.max(18, p.ages[0]), to = Math.min(65, p.ages[1]), auto = p.audience === "auto", women = p.gender === "she" || p.audience === "mothers", layers = p.audience === "own" ? [SHOP, { interests: (p.likes || []).map(x => ({ id: x.id, name: x.name })) }] : LAYERS[p.audience];
    const inside = p.audience === "alike" ? crowds.alike : p.audience === "again" ? crowds.again : undefined;
    return {
        ...groundOf(p),
        // To «ميتا الذكي» the ages are a wish: Meta refuses them as a wall there.
        ...(auto ? { age_min: 18, age_max: 65, age_range: [from, to] } : { age_min: from, age_max: to }), ...(women ? { genders: [2] } : p.gender === "he" ? { genders: [1] } : {}),
        ...(layers ? { flexible_spec: layers } : {}), ...(inside ? { custom_audiences: [{ id: inside }] } : {}), ...((p.fresh || p.audience === "alike") && crowds.buyers ? { excluded_custom_audiences: [{ id: crowds.buyers }] } : {}),
        ...(p.spots && p.spots !== "auto" ? PLACES[p.spots] : {}), ...(p.ios ? { user_os: ["iOS"] } : {}), targeting_automation: { advantage_audience: auto ? 1 : 0 },
    };
}
type Aimed = ReturnType<typeof audienceOf>;
type Read = { [K in keyof Aimed]?: unknown } & Record<string, unknown>;
const ids = (v: unknown) => (Array.isArray(v) ? v : []).map(x => typeof x === "object" && x ? String((x as { id?: unknown; key?: unknown }).id ?? (x as { key?: unknown }).key) : String(x)).sort().join();
/** Whether the people Meta says it will show it to are the ones meant. */
export function sameAim(there: Read | undefined, aim: Aimed): boolean {
    if (!there) return false;
    const a = aim as Read, one = (k: string) => ids(there[k]) === ids(a[k]);
    return there.age_min === aim.age_min && there.age_max === aim.age_max && one("genders") && one("custom_audiences") && one("excluded_custom_audiences") && one("publisher_platforms") && one("user_os") && ((there.flexible_spec as unknown[] | undefined)?.length || 0) === ((a.flexible_spec as unknown[] | undefined)?.length || 0)
        && !!(there.targeting_automation as { advantage_audience?: number } | undefined)?.advantage_audience === !!aim.targeting_automation.advantage_audience;
}
/** The same for the places; Meta may join a few towns into one. */
export function sameGround(there: Read | undefined, aim: Aimed): boolean {
    type Ground = { regions?: unknown[]; cities?: unknown[]; countries?: unknown[] };
    const g = there?.geo_locations as Ground | undefined, w = aim.geo_locations as Ground, x = there?.excluded_geo_locations as Ground | undefined, y = aim.excluded_geo_locations as Ground | undefined;
    return !!g && ids(g.regions) === ids(w.regions) && (g.countries?.length || 0) === (w.countries?.length || 0) && Math.abs((g.cities?.length || 0) - (w.cities?.length || 0)) <= 3 && ids(x?.regions) === ids(y?.regions);
}
/** «مدن مصر من غير أسوان وقنا», for the owner. */
export function groundSay(p: Pick<Plan, "no" | "land">): string {
    const no = (p.no || []).map(k => governOf(k)?.name).filter(Boolean), all = p.land ? "مصر كلها بالقرى" : no.length ? "مدن مصر" : `القاهرة والجيزة والإسكندرية كلها، و${GOVERNS.reduce((a, g) => a + g.towns.length, 0)} مدينة في باقي المحافظات`;
    return no.length ? `${all} من غير ${no.length > 6 ? `${no.slice(0, 5).join(" و")} و${no.length - 5} كمان` : no.join(" و")}` : all;
}

// ---------------------------------------------------------------------------
// The account's own audiences: who bought, who is like them, who looked and left.

const NAMES = { buyers: "eCommerx | اشتروا آخر 180 يوم", alike: "eCommerx | شبه اللي اشتروا 1%", again: "eCommerx | فتحوا منتج آخر 30 يوم ومشتروش" };
const seen = (pixel: string, event: string, days: number) => ({ event_sources: [{ type: "pixel", id: pixel }], retention_seconds: days * 86_400, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: event }] } });
interface Crowd { id: string; name: string; subtype?: string; rule?: string; lookalike_spec?: { ratio?: number; origin?: { id: string }[] }; operation_status?: { code?: number } }
const isBuyers = (c: Crowd) => { try { const r = JSON.parse(c.rule || "") as { inclusions?: { rules?: { filter?: { filters?: { field: string; value: string }[] } }[] }; exclusions?: unknown }, l = r.inclusions?.rules || []; return !r.exclusions && l.length === 1 && l[0].filter?.filters?.length === 1 && l[0].filter.filters[0].field === "event" && l[0].filter.filters[0].value === "Purchase"; } catch { return false; } };
/** What this plan needs, found in the account or made there once. Making one spends nothing. */
export async function crowdsFor(acc: MetaAccount, p: Plan, pixel: string): Promise<Crowds | { error: string }> {
    const alike = p.audience === "alike", again = p.audience === "again", buyers = alike || !!p.fresh;
    if (!alike && !again && !buyers) return {};
    const r = await graphGet(`${act(acc)}/customaudiences`, acc.token, { fields: "id,name,subtype,rule,lookalike_spec,operation_status", limit: "200" }, true, 600);
    if (!r.ok) return { error: r.error || "ميتا مردتش." };
    const all = (r.data as unknown as Crowd[]).filter(c => !c.operation_status?.code || c.operation_status.code < 400), out: Crowds = {};
    const make = async (body: Record<string, string>): Promise<string | { error: string }> => {
        const m = await graphPost(`${act(acc)}/customaudiences`, acc.token, body), e = m.body.error as { error_user_msg?: string } | undefined;
        return m.ok && m.body.id ? String(m.body.id) : { error: `الجمهور ماتعملش على ميتا: ${e?.error_user_msg || m.error || "رفضت"}` };
    };
    if (buyers) {
        const had = all.find(isBuyers)?.id || all.find(c => c.name === NAMES.buyers)?.id || await make({ name: NAMES.buyers, prefill: "true", rule: J({ inclusions: { operator: "or", rules: [seen(pixel, "Purchase", 180)] } }) });
        if (typeof had !== "string") return had;
        out.buyers = had;
    }
    if (alike) {
        const had = all.find(c => c.subtype === "LOOKALIKE" && c.lookalike_spec?.origin?.some(o => o.id === out.buyers))?.id || await make({ name: NAMES.alike, subtype: "LOOKALIKE", origin_audience_id: out.buyers!, lookalike_spec: J({ type: "custom_ratio", ratio: 0.01, country: "EG" }) });
        if (typeof had !== "string") return had;
        out.alike = had;
    }
    if (again) {
        const had = all.find(c => c.name === NAMES.again)?.id || await make({ name: NAMES.again, prefill: "true", rule: J({ inclusions: { operator: "or", rules: [seen(pixel, "ViewContent", 30), seen(pixel, "AddToCart", 30), seen(pixel, "InitiateCheckout", 30)] }, exclusions: { operator: "or", rules: [seen(pixel, "Purchase", 30)] } }) });
        if (typeof had !== "string") return had;
        out.again = had;
    }
    return out;
}

// ---------------------------------------------------------------------------
// What the owner sees while choosing

const kept = new Map<string, { at: number; v: unknown }>();
async function once<T>(key: string, hours: number, ask: () => Promise<T | null>): Promise<T | null> {
    const had = kept.get(key);
    if (had && Date.now() - had.at < hours * 3_600_000) return had.v as T;
    const v = await ask();
    if (v !== null) { if (kept.size > 300) kept.clear(); kept.set(key, { at: Date.now(), v }); }
    return v;
}
export interface Size { from: number; to: number }
/** How many people it reaches in a month, by Meta's own estimate. The account's own audiences are counted when they are there; one that is still to be made is not. */
export async function sizeOf(acc: MetaAccount, p: Plan): Promise<Size | { error: string }> {
    const crowds: Crowds = p.audience === "alike" || p.audience === "again" || p.fresh ? await once(`c${acc.ad_account_id}${p.audience}${!!p.fresh}`, 1, async () => { const r = await graphGet(`${act(acc)}/customaudiences`, acc.token, { fields: "id,name,subtype,rule,lookalike_spec", limit: "200" }); if (!r.ok) return null; const all = r.data as unknown as Crowd[], buyers = all.find(isBuyers)?.id; return { buyers, alike: all.find(c => c.subtype === "LOOKALIKE" && c.lookalike_spec?.origin?.some(o => o.id === buyers))?.id, again: all.find(c => c.name === NAMES.again)?.id }; }) || {} : {};
    if (p.audience === "alike" && !crowds.alike || p.audience === "again" && !crowds.again) return { error: "الجمهور ده هيتعمل على ميتا مع الكامبين، وحجمه بيبان بعدها." };
    const spec = J(audienceOf(p, crowds)), r = await once(`s${acc.ad_account_id}${p.goal}${spec}`, 12, async () => {
        const e = await graphGet(`${act(acc)}/delivery_estimate`, acc.token, { optimization_goal: p.goal === "chat" ? "CONVERSATIONS" : "OFFSITE_CONVERSIONS", targeting_spec: spec }), d = e.data[0] as { estimate_mau_lower_bound?: number; estimate_mau_upper_bound?: number } | undefined;
        return e.ok && d?.estimate_mau_lower_bound !== undefined ? { from: d.estimate_mau_lower_bound, to: d.estimate_mau_upper_bound || d.estimate_mau_lower_bound } : null;
    });
    return r || { error: "ميتا ماقالتش الحجم دلوقتي." };
}
/** Meta's interests for a word, Arabic or English. */
export async function likesOf(acc: MetaAccount, q: string): Promise<Like[]> {
    const word = q.trim().slice(0, 60);
    if (word.length < 2) return [];
    return await once(`l${word}`, 24, async () => { const r = await graphGet("search", acc.token, { type: "adinterest", q: word, limit: "12", locale: /[ء-ي]/.test(word) ? "ar_AR" : "en_US" }); return r.ok ? (r.data as unknown as Like[]).map(x => ({ id: String(x.id), name: String(x.name).slice(0, 80) })) : null; }) || [];
}

/** Who bought in three months, from the shop's own ads: each age and gender, with what an order cost there. */
export interface Buyers { groups: { ages: string; who: "she" | "he"; spend: number; buys: number; chats: number }[]; spots: { name: string; spend: number; buys: number }[] }
type Row = { age?: string; gender?: string; publisher_platform?: string; platform_position?: string; spend?: string; actions?: { action_type: string; value: string }[] };
const acts = (d: Row, ...t: string[]) => Number(t.map(x => d.actions?.find(a => a.action_type === x)?.value).find(Boolean)) || 0;
const SPOT: Record<string, string> = { "facebook feed": "فيسبوك، الصفحة الرئيسية", "facebook facebook_reels": "ريلز فيسبوك", "facebook facebook_stories": "ستوري فيسبوك", "instagram feed": "إنستجرام، الصفحة الرئيسية", "instagram instagram_reels": "ريلز إنستجرام", "instagram instagram_stories": "ستوري إنستجرام" };
export async function buyersOf(acc: MetaAccount): Promise<Buyers | null> {
    return once(`b${acc.ad_account_id}`, 12, async () => {
        const ask = (breakdowns: string) => graphGet(`${act(acc)}/insights`, acc.token, { breakdowns, fields: "spend,actions", date_preset: "last_90d", limit: "200" }), [g, s] = await Promise.all([ask("age,gender"), ask("publisher_platform,platform_position")]);
        if (!g.ok) return null;
        const buys = (d: Row) => acts(d, "omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase");
        return {
            groups: (g.data as unknown as Row[]).filter(d => /^\d/.test(d.age || "") && (d.gender === "male" || d.gender === "female")).map(d => ({ ages: d.age!, who: d.gender === "female" ? "she" as const : "he" as const, spend: Math.round(Number(d.spend) || 0), buys: buys(d), chats: acts(d, "onsite_conversion.messaging_conversation_started_7d") })),
            spots: s.ok ? (s.data as unknown as Row[]).map(d => ({ name: SPOT[`${d.publisher_platform} ${d.platform_position}`] || "", spend: Math.round(Number(d.spend) || 0), buys: buys(d) })).filter(x => x.name).sort((a, b) => b.buys - a.buys) : [],
        };
    });
}
/** Our own orders by governorate, four months back. */
export async function placesFor(b: string): Promise<Place[]> {
    return await once(`p${b}`, 6, async () => {
        const { data, error } = await admin.rpc("launch_places", { p_business_id: b });
        if (error) { console.error("launch places", error.message); return null; }
        const by = new Map<string, { ours: string; orders: number; delivered: number; returned: number; ship: number | null }>();
        for (const r of (data || []) as { governorate: string | null; orders: number; delivered: number; returned: number; ship: number | null }[]) {
            const ours = normalizeGovernorate(r.governorate);
            if (!ours) continue;
            const had = by.get(ours);
            if (!had) by.set(ours, { ours, orders: r.orders, delivered: r.delivered, returned: r.returned, ship: r.ship === null ? null : Number(r.ship) });
            else { had.orders += r.orders; had.delivered += r.delivered; had.returned += r.returned; }
        }
        return placesOf([...by.values()]);
    }) || [];
}
