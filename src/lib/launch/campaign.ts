import { cairoDayOf } from "@/lib/ads/brain";
import { graphGet, graphPost, metaAccountOf, type MetaAccount } from "@/lib/ads/meta-api";
import { CITIES, REGIONS } from "./cities";
import { flat } from "./rules";
import { adShots, type AdPlan, type Camp, type Check, type Launch, type Shot } from "./types";

/**
 * The test campaign on Meta. Everything is made with the campaign itself stopped: nothing can be spent while it is being put
 * together, and only the owner's press on «شغّل» turns it on. Each piece's id is kept as soon as it exists, so a step that broke
 * goes on from there and never makes a second one.
 */

export interface Sender { page: string; instagram: string | null; pixel: string; site: string }
type Json = Record<string, unknown>;
const J = (v: unknown) => JSON.stringify(v), act = (a: MetaAccount) => `act_${a.ad_account_id.replace(/\D/g, "")}`;
export const PAGE_HELP = `ميتا محتاجة صلاحية على صفحة الفيسبوك (مرة واحدة بس):
1. افتح إعدادات البيزنس في ميتا (business.facebook.com/settings) ← المستخدمين ← مستخدمو النظام (System users).
2. اختار اليوزر اللي التوكن بتاعه مربوط هنا، ودوس «تعيين أصول» (Assign assets).
3. من «الصفحات» اختار صفحة المتجر وفعّل «إنشاء إعلانات» (Ads)، ومن «حسابات إنستجرام» اختار حساب المتجر.
4. دوس «إنشاء رمز جديد» (Generate token) بالصلاحيات: ads_management و ads_read و pages_show_list و pages_read_engagement.
5. حطه في صفحة الإعلانات ← ربط ميتا، وارجع دوس «جهّز الكامبين» تاني.`;
/** Meta's own words, in ours. */
const said = (r: { error?: string; code?: number; sub?: number; body: Json }) => {
    const e = r.body.error as { error_user_msg?: string; message?: string } | undefined;
    if (r.sub === 3858749 || /page permission|pages_manage_ads|required_permission/i.test(`${e?.message} ${e?.error_user_msg}`)) return PAGE_HELP;
    if ([4, 17, 613, 80004].includes(r.code || 0)) return "ميتا وقفت الطلبات شوية عشان كتير في وقت قصير. استنى ربع ساعة ودوس تاني، وهيكمّل من مكانه.";
    return e?.error_user_msg || r.error || "ميتا رفضت.";
};

/** Whose page, pixel and shop the shop's own running ads use: a test goes out the same way. */
export async function senderOf(acc: MetaAccount, own: Partial<Sender>): Promise<Sender | { error: string }> {
    if (own.page && own.pixel && own.site) return { page: own.page, pixel: own.pixel, site: own.site, instagram: own.instagram || null };
    const r = await graphGet(`${act(acc)}/ads`, acc.token, { fields: "creative{object_story_spec},adset{promoted_object}", effective_status: J(["ACTIVE", "PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED"]), limit: "60" });
    if (!r.ok) return { error: r.error || "ميتا مردتش." };
    const votes = { page: {}, instagram: {}, pixel: {}, site: {} } as Record<keyof Sender, Record<string, number>>, vote = (k: keyof Sender, v: unknown) => { const s = String(v || ""); if (s) votes[k][s] = (votes[k][s] || 0) + 1; };
    for (const a of r.data) {
        const spec = (a.creative as { object_story_spec?: { page_id?: string; instagram_user_id?: string; video_data?: { call_to_action?: { value?: { link?: string } } }; link_data?: { link?: string } } })?.object_story_spec, link = spec?.video_data?.call_to_action?.value?.link || spec?.link_data?.link;
        vote("page", spec?.page_id); vote("instagram", spec?.instagram_user_id); vote("pixel", (a.adset as { promoted_object?: { pixel_id?: string } })?.promoted_object?.pixel_id);
        try { const u = new URL(link || ""); if (/\/products\//.test(u.pathname)) vote("site", u.origin); } catch { /* a message ad has none */ }
    }
    const top = (k: keyof Sender) => own[k] || Object.entries(votes[k]).sort((a, b) => b[1] - a[1])[0]?.[0] || null, page = top("page"), pixel = top("pixel"), site = top("site");
    return page && pixel && site ? { page, pixel, site, instagram: top("instagram") } : { error: `مالقيتش ${!page ? "صفحة الفيسبوك" : !pixel ? "البيكسل" : "عنوان المتجر"} في إعلاناتكم. اكتبه في إعدادات المساعد ← الإطلاق.` };
}
export const pageOf = (l: Pick<Launch, "made">) => l.made?.store?.url || "";
/** Our own marks on the link, so that every order says which ad brought it (the store fills `utm_campaign` into the order). */
export const TAGS = "utm_source={{site_source_name}}&utm_campaign={{ad.id}}";

/**
 * Who buys online AND shows a sign of means: about 8 of the 40 million (Meta's own estimates, 28 Dec 2026). Each sign was measured
 * alone, because the obvious ones say nothing here: «Frequent travellers» holds 85% of the country, «Interior design» 46%, «Luxury
 * goods» 54%, and any of them in the list opens it to everyone.
 */
const CLASS = [
    { behaviors: [{ id: "6071631541183", name: "Engaged shoppers" }] },
    { interests: [{ id: "6003427723137", name: "IKEA" }, { id: "6007925187168", name: "Zara Home" }, { id: "6003075578915", name: "Home interior design" }, { id: "6003077334693", name: "Gated community" }, { id: "6003324279606", name: "International school" }, { id: "6003243462342", name: "Private school" }], behaviors: [{ id: "6004384041172", name: "Apple (iOS) devices" }] },
];
export const audienceOf = (p: Pick<AdPlan, "audience" | "ages">) => ({
    geo_locations: { regions: REGIONS.map(key => ({ key })), cities: CITIES.map(key => ({ key })), location_types: ["home", "recent"] }, age_min: Math.max(18, p.ages[0]), age_max: Math.min(65, p.ages[1]), ...(p.audience === "class" ? { flexible_spec: CLASS } : {}), targeting_automation: { advantage_audience: 0 },
});
/** The next 6:00 in Cairo: a first day that is a whole day. */
export function morning(now = Date.now()): Date {
    for (let h = 1; h <= 49; h++) { const d = new Date(Math.ceil(now / 3_600_000) * 3_600_000 + (h - 1) * 3_600_000), hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" }).format(d)); if (hour === 6 && d.getTime() - now > 30 * 60_000) return d; }
    return new Date(now + 3_600_000);
}
/** What the campaign is made of: the same again is the same campaign. */
export const madeOf = (l: Launch) => J([l.ad?.daily, l.ad?.audience, l.ad?.ages, l.ad?.texts.map(t => [t.text, t.title]), adShots(l).map(s => s.id), l.made?.store?.url]);
const dayOf = () => cairoDayOf(Date.now()).split("-").reverse().join("-");

export type Media = { id: string; src: string; kind: Shot["kind"] };
/** One video at a time: Meta fetches it from its link by itself. */
export async function sendVideo(acc: MetaAccount, l: Launch, m: Media, i: number): Promise<{ id: string } | { error: string }> {
    const r = await graphPost(`${act(acc)}/advideos`, acc.token, { file_url: m.src, name: `${l.code} | Video ${i + 1}` });
    return r.ok && r.body.id ? { id: String(r.body.id) } : { error: said(r) };
}
/** Ready, still being worked on, or refused. */
export async function videoNow(acc: MetaAccount, id: string): Promise<{ ready: boolean; cover: string | null; error?: string }> {
    const r = await graphGet(id, acc.token, { fields: "status,picture,thumbnails{uri,is_preferred}" }), d = r.data[0] as { status?: { video_status?: string; processing_phase?: { errors?: { message?: string }[] } }; picture?: string; thumbnails?: { data?: { uri: string; is_preferred?: boolean }[] } } | undefined;
    if (!r.ok) return { ready: false, cover: null, error: r.error };
    const state = d?.status?.video_status, l = d?.thumbnails?.data || [];
    return { ready: state === "ready", cover: (l.find(t => t.is_preferred) || l[0])?.uri || d?.picture || null, ...(state === "error" ? { error: `ميتا ماعرفتش تقرا فيديو من اللي اخترتهم${d?.status?.processing_phase?.errors?.[0]?.message ? ` (${d.status.processing_phase.errors[0].message})` : ""}. شيله أو ارفعه MP4.` } : {}) };
}
export async function makeCampaign(acc: MetaAccount, l: Launch, p: AdPlan): Promise<Camp | { error: string }> {
    const r = await graphPost(`${act(acc)}/campaigns`, acc.token, { name: `${l.code} | Website Sales | Test | ${dayOf()}`, objective: "OUTCOME_SALES", status: "PAUSED", special_ad_categories: "[]", bid_strategy: "LOWEST_COST_WITHOUT_CAP", daily_budget: String(Math.round(p.daily * 100)) });
    return r.ok && r.body.id ? { id: String(r.body.id), ads: [], of: madeOf(l), checks: [], ready: false, on: false } : { error: said(r) };
}
export async function makeSet(acc: MetaAccount, l: Launch, p: AdPlan, c: Camp, from: Sender): Promise<{ id: string; startAt: string | null } | { error: string }> {
    const at = p.start === "morning" ? morning() : null, r = await graphPost(`${act(acc)}/adsets`, acc.token, {
        name: `${l.code} | مدن مصر | ${p.audience === "class" ? "متوسط وعالي" : "Broad"} | Purchase`, campaign_id: c.id, status: "ACTIVE", billing_event: "IMPRESSIONS", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: J({ pixel_id: from.pixel, custom_event_type: "PURCHASE" }),
        attribution_spec: J([{ event_type: "CLICK_THROUGH", window_days: 7 }, { event_type: "VIEW_THROUGH", window_days: 1 }, { event_type: "ENGAGED_VIDEO_VIEW", window_days: 1 }]), targeting: J(audienceOf(p)), ...(at ? { start_time: at.toISOString() } : {}),
    });
    return r.ok && r.body.id ? { id: String(r.body.id), startAt: at?.toISOString() || null } : { error: said(r) };
}
/** What Meta may not do to the ad by itself: write other words, take the price off the page and show it, or put other products beside it. */
const AS_WRITTEN = Object.fromEntries(["description_automation", "text_optimizations", "show_summary", "show_destination_blurbs", "text_extraction_for_headline", "product_extensions", "site_extensions", "ads_with_benefits"].map(k => [k, { enroll_status: "OPT_OUT" }]));
const COD = "الدفع عند الاستلام";
export async function makeAd(acc: MetaAccount, l: Launch, p: AdPlan, c: Camp, from: Sender, i: number, m: Media, video: { id: string; cover: string | null } | null): Promise<{ id: string } | { error: string }> {
    const t = p.texts[i] || p.texts[0], link = pageOf(l), call_to_action = { type: "ORDER_NOW", value: { link } }, who = { page_id: from.page, ...(from.instagram ? { instagram_user_id: from.instagram } : {}) };
    const object_story_spec = video ? { ...who, video_data: { video_id: video.id, title: t.title, message: t.text, link_description: COD, image_url: video.cover || l.shots.find(s => s.on && s.kind === "photo")?.hosted, call_to_action } } : { ...who, link_data: { link, name: t.title, message: t.text, description: COD, picture: m.src, call_to_action } };
    const put = (more: Json) => graphPost(`${act(acc)}/ads`, acc.token, { name: `${l.code} | ${t.angle || `نص ${i + 1}`} | ${video ? `Video ${i + 1}` : "Image"}`, adset_id: c.set!, status: "ACTIVE", creative: J({ name: `${l.code} | ${i + 1}`, object_story_spec, url_tags: TAGS, ...more }) });
    let r = await put({ degrees_of_freedom_spec: { creative_features_spec: AS_WRITTEN } });
    // Meta renames these switches now and then: a name it no longer knows must not stop the ad.
    if (!r.ok && /creative_features_spec|degrees_of_freedom/i.test(JSON.stringify(r.body))) r = await put({});
    return r.ok && r.body.id ? { id: String(r.body.id) } : { error: said(r) };
}

/** Read back from Meta, as it stands there and not as we meant it. When Meta does not answer, that is said: it is not a campaign that is wrong. */
export async function checkCampaign(acc: MetaAccount, l: Launch, p: AdPlan, c: Camp, from: Sender): Promise<Check[] | { error: string }> {
    const link = pageOf(l), [camp, set, ads, page, size] = await Promise.all([
        graphGet(c.id, acc.token, { fields: "status,effective_status,daily_budget,objective" }), graphGet(c.set!, acc.token, { fields: "status,promoted_object,targeting,start_time,optimization_goal" }), graphGet(`${c.id}/ads`, acc.token, { fields: "id,name,status,effective_status,issues_info,creative{object_story_spec,url_tags}", limit: "20" }),
        fetch(link, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15_000) }).then(async r => ({ ok: r.ok, html: await r.text() })).catch(() => ({ ok: false, html: "" })), graphGet(`${act(acc)}/delivery_estimate`, acc.token, { optimization_goal: "OFFSITE_CONVERSIONS", targeting_spec: J(audienceOf(p)) }),
    ]);
    const mute = [camp, set, ads].find(r => !r.ok);
    if (mute) return { error: `الكامبين معمول وواقف، بس ميتا مردتش على المراجعة (${mute.error || "مفيش رد"}). دوس تاني بعد شوية، وهيراجعه من غير ما يعمله من جديد.` };
    const cd = camp.data[0] || {}, sd = set.data[0] as { promoted_object?: { pixel_id?: string; custom_event_type?: string }; targeting?: { geo_locations?: { cities?: unknown[]; regions?: unknown[] }; age_min?: number; age_max?: number; flexible_spec?: unknown[]; targeting_automation?: { advantage_audience?: number } } } | undefined, list = ads.data as { name: string; issues_info?: { error_summary?: string }[]; creative?: { url_tags?: string; object_story_spec?: { video_data?: { message?: string; call_to_action?: { value?: { link?: string } } }; link_data?: { link?: string; message?: string } } } }[], est = (size.data[0] as { estimate_mau_lower_bound?: number; estimate_mau_upper_bound?: number } | undefined);
    const who = sd?.targeting, aim = audienceOf(p), specs = list.map(a => a.creative?.object_story_spec?.video_data || a.creative?.object_story_spec?.link_data), issue = list.flatMap(a => a.issues_info || []).map(x => x.error_summary).filter(Boolean)[0], want = Math.min(3, adShots(l).length), m = (n?: number) => n ? (n / 1e6).toFixed(1) : "?";
    return [
        { say: "الكامبين واقف، ومفيش جنيه اتصرف", ok: cd.status === "PAUSED" },
        { say: `الميزانية ${p.daily} جنيه في اليوم`, ok: Number(cd.daily_budget) === Math.round(p.daily * 100) },
        { say: "بيدوّر على ناس تشتري، وبيقيس ببيكسل المتجر", ok: sd?.promoted_object?.pixel_id === from.pixel && sd?.promoted_object?.custom_event_type === "PURCHASE" },
        { say: `${p.audience === "class" ? "الطبقة المتوسطة والعالية" : "كل الناس"}، سن ${p.ages[0]} لـ ${p.ages[1]}`, ok: !!who && who.age_min === aim.age_min && who.age_max === aim.age_max && (who.flexible_spec?.length || 0) === (p.audience === "class" ? CLASS.length : 0) && !who.targeting_automation?.advantage_audience, note: est?.estimate_mau_lower_bound ? `حوالي ${m(est.estimate_mau_lower_bound)} لـ ${m(est.estimate_mau_upper_bound)} مليون شخص` : undefined },
        { say: `القاهرة والجيزة والإسكندرية كلها، و${CITIES.length} مدينة في باقي المحافظات`, ok: who?.geo_locations?.regions?.length === REGIONS.length && (who.geo_locations.cities?.length || 0) >= CITIES.length - 3 },
        { say: want === 1 ? `إعلان واحد: ${picked1(l) ? "الفيديو ونصه" : "الصورة ونصها"}` : `${want === 2 ? "إعلانين" : `${want} إعلانات`}، كل فيديو بنصه`, ok: list.length === want && !issue, note: issue },
        { say: "اللينك بيفتح صفحة المنتج", ok: page.ok && specs.length > 0 && specs.every(s => ((s as { call_to_action?: { value?: { link?: string } } })?.call_to_action?.value?.link || (s as { link?: string })?.link) === link), note: page.ok ? undefined : "الصفحة مابتفتحش للعملاء" },
        { say: "كل أوردر هيتكتب عليه جه من أنهي إعلان", ok: list.length > 0 && list.every(a => a.creative?.url_tags === TAGS) },
        { say: "مفيش سعر في كلام الإعلان", ok: specs.every(s => !/\d+\s*(?:جنيه|ج\.?م|egp|le\b)|جنيه/i.test(flat((s as { message?: string })?.message || ""))) },
    ];
}
const picked1 = (l: Launch) => adShots(l)[0]?.kind === "video";

/** On, or stopped. Turned on for the morning when it was made for a morning that has passed. */
export async function turn(acc: MetaAccount, c: Camp, on: boolean, start: AdPlan["start"]): Promise<{ startAt: string | null; status: string } | { error: string }> {
    let startAt = c.startAt || null;
    if (on && start === "morning" && !c.onAt && startAt && Date.parse(startAt) < Date.now()) {
        const at = morning(), r = await graphPost(c.set!, acc.token, { start_time: at.toISOString() });
        startAt = r.ok ? at.toISOString() : null;
    }
    const r = await graphPost(c.id, acc.token, { status: on ? "ACTIVE" : "PAUSED" });
    if (!r.ok) return { error: said(r) };
    const now = await graphGet(c.id, acc.token, { fields: "status,effective_status" }), status = String(now.data[0]?.status || "");
    return status === (on ? "ACTIVE" : "PAUSED") ? { startAt, status } : { error: "ميتا قالت تمام، بس الكامبين مااتغيرش. راجعه من مدير الإعلانات." };
}
/** Made by us, never ran, and made again with other words: the old one goes. One that spent is never touched. */
export async function dropUnused(acc: MetaAccount, c: Camp): Promise<boolean> {
    if (c.onAt || c.on) return false;
    const r = await graphGet(`${c.id}/insights`, acc.token, { fields: "spend", date_preset: "maximum" });
    if (!r.ok || r.data.some(d => Number((d as { spend?: string }).spend) > 0)) return false;
    return (await graphPost(c.id, acc.token, { status: "DELETED" })).ok;
}
export async function numbersNow(acc: MetaAccount, c: Camp): Promise<NonNullable<Camp["now"]> | null> {
    const [i, s] = await Promise.all([graphGet(`${c.id}/insights`, acc.token, { fields: "spend,inline_link_clicks,inline_link_click_ctr,actions", date_preset: "maximum" }), graphGet(c.id, acc.token, { fields: "effective_status" })]), d = i.data[0] as { spend?: string; inline_link_clicks?: string; inline_link_click_ctr?: string; actions?: { action_type: string; value: string }[] } | undefined;
    if (!i.ok || !s.ok) return null;
    const buys = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"].map(t => d?.actions?.find(a => a.action_type === t)?.value).find(Boolean);
    return { spend: Number(d?.spend) || 0, buys: Number(buys) || 0, clicks: Number(d?.inline_link_clicks) || 0, ctr: Number(d?.inline_link_click_ctr) || 0, status: String(s.data[0]?.effective_status || ""), at: new Date().toISOString() };
}
export { metaAccountOf };
