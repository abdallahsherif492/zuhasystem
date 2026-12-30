import { cairoDayOf } from "@/lib/ads/brain";
import { graphGet, graphPost, metaAccountOf, type MetaAccount } from "@/lib/ads/meta-api";
import { audienceOf, groundSay, sameAim, sameGround, type Crowds } from "./aim";
import { destinationOf, doorsOf, greetingOf, welcomeOf } from "./chats";
import { phoneSay } from "./plan";
import { flat } from "./rules";
import { adShots, aimSign, AUDIENCES, isChat, SPOTS, type AdPlan, type Camp, type Check, type Launch, type Shot } from "./types";

/**
 * The test campaign on Meta. Everything is made with the campaign itself stopped: nothing can be spent while it is being put
 * together, and only the owner's press on «شغّل» turns it on. Each piece's id is kept as soon as it exists, so a step that broke
 * goes on from there and never makes a second one.
 */

export interface Sender { page: string; instagram: string | null; pixel: string; site: string; /** The page's name, as a customer knows the shop. */ name?: string }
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

/** The next 6:00 in Cairo: a first day that is a whole day. */
export function morning(now = Date.now()): Date {
    for (let h = 1; h <= 49; h++) { const d = new Date(Math.ceil(now / 3_600_000) * 3_600_000 + (h - 1) * 3_600_000), hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" }).format(d)); if (hour === 6 && d.getTime() - now > 30 * 60_000) return d; }
    return new Date(now + 3_600_000);
}
/** What the campaign is made of: the same again is the same campaign. */
export const madeOf = (l: Launch) => J([l.ad?.daily, l.ad?.audience, l.ad?.ages, l.ad?.texts.map(t => [t.text, t.title]), adShots(l).map(s => s.id), l.made?.store?.url, ...aimSign(l.ad), ...(l.into ? [l.into.set] : [])]);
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
    const chat = isChat(l), r = await graphPost(`${act(acc)}/campaigns`, acc.token, { name: `${l.code} | ${chat ? "Messages" : "Website Sales"} | Test | ${dayOf()}`, objective: chat ? "OUTCOME_ENGAGEMENT" : "OUTCOME_SALES", status: "PAUSED", special_ad_categories: "[]", bid_strategy: "LOWEST_COST_WITHOUT_CAP", daily_budget: String(Math.round(p.daily * 100)) });
    return r.ok && r.body.id ? { id: String(r.body.id), ads: [], of: madeOf(l), checks: [], ready: false, on: false } : { error: said(r) };
}
export async function makeSet(acc: MetaAccount, l: Launch, p: AdPlan, c: Camp, from: Sender, crowds: Crowds): Promise<{ id: string; startAt: string | null } | { error: string }> {
    const chat = isChat(l), via = p.via || "all", at = p.start === "morning" ? morning() : null, r = await graphPost(`${act(acc)}/adsets`, acc.token, {
        name: `${l.code} | ${p.land ? "مصر كلها" : "مدن مصر"}${p.no?.length ? ` عدا ${p.no.length}` : ""} | ${AUDIENCES[p.audience].name} | ${chat ? "Messages" : "Purchase"}`, campaign_id: c.id, status: "ACTIVE", billing_event: "IMPRESSIONS",
        ...(chat ? { optimization_goal: "CONVERSATIONS", destination_type: destinationOf(via, !!from.instagram), promoted_object: J({ page_id: from.page, ...(via !== "meta" && p.number ? { whatsapp_phone_number: p.number } : {}) }), attribution_spec: J([{ event_type: "CLICK_THROUGH", window_days: 7 }]) }
            : { optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: J({ pixel_id: from.pixel, custom_event_type: "PURCHASE" }), attribution_spec: J([{ event_type: "CLICK_THROUGH", window_days: 7 }, { event_type: "VIEW_THROUGH", window_days: 1 }, { event_type: "ENGAGED_VIDEO_VIEW", window_days: 1 }]) }),
        targeting: J(audienceOf(p, crowds)), ...(at ? { start_time: at.toISOString() } : {}),
    });
    return r.ok && r.body.id ? { id: String(r.body.id), startAt: at?.toISOString() || null } : { error: said(r) };
}
/** The campaign of ours that new ads go into: it is there and what it was. Its set says where a chat opens. */
export async function setNow(acc: MetaAccount, set: string): Promise<{ destination: string; campaign: string } | { error: string }> {
    const r = await graphGet(set, acc.token, { fields: "destination_type,campaign_id,effective_status" }), d = r.data[0] as { destination_type?: string; campaign_id?: string; effective_status?: string } | undefined;
    return !r.ok || !d ? { error: r.error || "ميتا مردتش." } : /DELETED|ARCHIVED/.test(d.effective_status || "") ? { error: "الكامبين ده اتمسح من ميتا." } : { destination: d.destination_type || "", campaign: d.campaign_id || "" };
}
/** What Meta may not do to the ad by itself: write other words, take the price off the page and show it, or put other products beside it. */
const AS_WRITTEN = Object.fromEntries(["description_automation", "text_optimizations", "show_summary", "show_destination_blurbs", "text_extraction_for_headline", "product_extensions", "site_extensions", "ads_with_benefits"].map(k => [k, { enroll_status: "OPT_OUT" }]));
const COD = "الدفع عند الاستلام";
export async function makeAd(acc: MetaAccount, l: Launch, p: AdPlan, c: Camp, from: Sender, i: number, m: Media, video: { id: string; cover: string | null } | null, /** Where its set opens a chat; empty: the product's page. */ destination = ""): Promise<{ id: string } | { error: string }> {
    const t = p.texts[i] || p.texts[0], chat = isChat(l), door = chat ? doorsOf(destination) : null, link = door ? door.link : pageOf(l), call_to_action = door ? door.button : { type: "ORDER_NOW", value: { link } }, who = { page_id: from.page, ...(from.instagram ? { instagram_user_id: from.instagram } : {}) };
    const hello = chat ? { page_welcome_message: welcomeOf(greetingOf(l, from.name || "المتجر"), destination) } : {};
    const object_story_spec = video ? { ...who, video_data: { video_id: video.id, title: t.title, message: t.text, ...(chat ? {} : { link_description: COD }), image_url: video.cover || l.shots.find(s => s.on && s.kind === "photo")?.hosted, call_to_action, ...hello } } : { ...who, link_data: { link, name: t.title, message: t.text, ...(chat ? {} : { description: COD }), picture: m.src, call_to_action, ...hello } };
    // Beside ads that are running, a new one waits stopped for the owner's press.
    const put = (more: Json) => graphPost(`${act(acc)}/ads`, acc.token, { name: `${l.code} | ${t.angle || `نص ${i + 1}`} | ${video ? `Video ${i + 1}` : "Image"}${c.into ? ` | ${dayOf()}` : ""}`, adset_id: c.set!, status: c.into ? "PAUSED" : "ACTIVE", creative: J({ name: `${l.code} | ${i + 1}`, object_story_spec, ...(door ? door.more : { url_tags: TAGS }), ...more }) });
    let r = await put({ degrees_of_freedom_spec: { creative_features_spec: AS_WRITTEN } });
    // Meta renames these switches now and then: a name it no longer knows must not stop the ad.
    if (!r.ok && /creative_features_spec|degrees_of_freedom/i.test(JSON.stringify(r.body))) r = await put({});
    return r.ok && r.body.id ? { id: String(r.body.id) } : { error: said(r) };
}

type Spec = { message?: string; link?: string; page_welcome_message?: string; call_to_action?: { type?: string; value?: { link?: string } } };
type AdRead = { id: string; name: string; status?: string; issues_info?: { error_summary?: string }[]; creative?: { url_tags?: string; object_story_spec?: { video_data?: Spec; link_data?: Spec } } };
type SetRead = { promoted_object?: { pixel_id?: string; custom_event_type?: string; page_id?: string; whatsapp_phone_number?: string }; targeting?: Json; destination_type?: string; optimization_goal?: string };
const priced = (s: Spec | undefined) => /\d+\s*(?:جنيه|ج\.?م|egp|le\b)|جنيه/i.test(flat(s?.message || ""));
/** Read back from Meta, as it stands there and not as we meant it. When Meta does not answer, that is said: it is not a campaign that is wrong. */
export async function checkCampaign(acc: MetaAccount, l: Launch, p: AdPlan, c: Camp, from: Sender, crowds: Crowds): Promise<Check[] | { error: string }> {
    const chat = isChat(l), link = pageOf(l), via = p.via || "all", aim = audienceOf(p, crowds), goal = chat ? "CONVERSATIONS" : "OFFSITE_CONVERSIONS", [camp, set, ads, page, size] = await Promise.all([
        graphGet(c.id, acc.token, { fields: "status,effective_status,daily_budget,objective" }), graphGet(c.set!, acc.token, { fields: "status,promoted_object,targeting,start_time,optimization_goal,destination_type" }), graphGet(c.into ? "" : `${c.id}/ads`, acc.token, { ...(c.into ? { ids: c.ads.join(",") } : { limit: "20" }), fields: "id,name,status,effective_status,issues_info,creative{object_story_spec,url_tags}" }),
        chat ? null : fetch(link, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15_000) }).then(r => r.ok).catch(() => false), c.into ? null : graphGet(`${act(acc)}/delivery_estimate`, acc.token, { optimization_goal: goal, targeting_spec: J(aim) }),
    ]);
    const mute = [camp, set, ads].find(r => !r.ok);
    if (mute) return { error: `الكامبين معمول وواقف، بس ميتا مردتش على المراجعة (${mute.error || "مفيش رد"}). دوس تاني بعد شوية، وهيراجعه من غير ما يعمله من جديد.` };
    const cd = camp.data[0] || {}, sd = set.data[0] as SetRead | undefined, list = (c.into ? Object.values(ads.data[0] || {}) : ads.data) as AdRead[], est = size?.data[0] as { estimate_mau_lower_bound?: number; estimate_mau_upper_bound?: number } | undefined;
    const specs = list.map(a => a.creative?.object_story_spec?.video_data || a.creative?.object_story_spec?.link_data), issue = list.flatMap(a => a.issues_info || []).map(x => x.error_summary).filter(Boolean)[0], want = Math.min(3, adShots(l).length), m = (n?: number) => n ? n < 1e6 ? `${Math.round(n / 1000)} ألف` : `${(n / 1e6).toFixed(1)} مليون` : "?";
    const film = adShots(l)[0]?.kind !== "photo", count = want === 1 ? `إعلان واحد: ${film ? "الفيديو ونصه" : "الصورة ونصها"}` : `${want === 2 ? "إعلانين" : `${want} إعلانات`}، كل فيديو بنصه`;
    const where = chat ? [{ say: "كل إعلان بيفتح شات، وفيه رد جاهز على السعر وطريقة الطلب", ok: specs.length > 0 && specs.every(s => !!s?.page_welcome_message) }]
        : [{ say: "اللينك بيفتح صفحة المنتج", ok: !!page && specs.length > 0 && specs.every(s => (s?.call_to_action?.value?.link || s?.link) === link), note: page ? undefined : "الصفحة مابتفتحش للعملاء" }, { say: "كل أوردر هيتكتب عليه جه من أنهي إعلان", ok: list.length > 0 && list.every(a => a.creative?.url_tags === TAGS) }];
    const last = { say: "مفيش سعر في كلام الإعلان", ok: specs.every(s => !priced(s)) };
    if (c.into) return [{ say: `جوه كامبين «${c.into.name}»، والجديد واقف`, ok: list.length === want && list.every(a => a.status === "PAUSED") }, { say: count, ok: list.length === want && !issue, note: issue }, ...where, last];
    const number = sd?.promoted_object?.whatsapp_phone_number;
    return [
        { say: "الكامبين واقف، ومفيش جنيه اتصرف", ok: cd.status === "PAUSED" },
        { say: `الميزانية ${p.daily} جنيه في اليوم`, ok: Number(cd.daily_budget) === Math.round(p.daily * 100) },
        chat ? { say: `بيدوّر على ناس تبعت رسالة: ${via === "whatsapp" ? "واتساب" : via === "meta" ? "ماسنجر وإنستجرام" : "ماسنجر وإنستجرام وواتساب"}${via !== "meta" && (p.number || number) ? ` على ${phoneSay(p.number || number!)}` : ""}`, ok: sd?.optimization_goal === goal && sd?.promoted_object?.page_id === from.page && sd?.destination_type === destinationOf(via, !!from.instagram) && (via === "meta" || !p.number || number === p.number) }
            : { say: "بيدوّر على ناس تشتري، وبيقيس ببيكسل المتجر", ok: sd?.promoted_object?.pixel_id === from.pixel && sd?.promoted_object?.custom_event_type === "PURCHASE" },
        { say: `${AUDIENCES[p.audience].name}${p.gender === "she" ? "، ستات بس" : p.gender === "he" ? "، رجالة بس" : ""}، سن ${p.ages[0]} لـ ${p.ages[1]}${p.fresh || p.audience === "alike" ? "، من غير اللي اشتروا" : ""}${p.ios ? "، آيفون بس" : ""}${p.spots && p.spots !== "auto" ? `، ${SPOTS[p.spots]}` : ""}`, ok: sameAim(sd?.targeting, aim), note: est?.estimate_mau_lower_bound ? `حوالي ${m(est.estimate_mau_lower_bound)} لـ ${m(est.estimate_mau_upper_bound)} شخص` : undefined },
        { say: groundSay(p), ok: sameGround(sd?.targeting, aim) },
        { say: count, ok: list.length === want && !issue, note: issue },
        ...where, last,
    ];
}

/** New ads inside a campaign of ours: turned on together, and the one they replace stopped once they are. */
export async function turnAds(acc: MetaAccount, c: Camp, on: boolean): Promise<{ startAt: null } | { error: string }> {
    for (const id of c.ads) { const r = await graphPost(id, acc.token, { status: on ? "ACTIVE" : "PAUSED" }); if (!r.ok) return { error: said(r) }; }
    if (on && c.into?.old) { const r = await graphPost(c.into.old, acc.token, { status: "PAUSED" }); if (!r.ok) return { error: `الجديد اشتغل، بس الإعلان القديم ماتوقفش: ${said(r)}` }; }
    return { startAt: null };
}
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
    // In a campaign of ours that runs, only the ads that were just made go.
    if (c.into) { const gone = await Promise.all(c.ads.map(id => graphPost(id, acc.token, { status: "DELETED" }))); return gone.every(r => r.ok); }
    const r = await graphGet(`${c.id}/insights`, acc.token, { fields: "spend", date_preset: "maximum" });
    if (!r.ok || r.data.some(d => Number((d as { spend?: string }).spend) > 0)) return false;
    return (await graphPost(c.id, acc.token, { status: "DELETED" })).ok;
}
export async function numbersNow(acc: MetaAccount, c: Camp): Promise<NonNullable<Camp["now"]> | null> {
    type Sum = { spend?: string; inline_link_clicks?: string; impressions?: string; actions?: { action_type: string; value: string }[] };
    const fields = "spend,inline_link_clicks,impressions,actions", of = c.into ? c.ads : [c.id], [s, ...all] = await Promise.all([graphGet(c.into ? c.ads[0] : c.id, acc.token, { fields: "effective_status" }), ...of.map(id => graphGet(`${id}/insights`, acc.token, { fields, date_preset: "maximum" }))]);
    if (!s.ok || all.some(i => !i.ok)) return null;
    const rows = all.map(i => i.data[0] as Sum | undefined), sum = (f: (d: Sum) => unknown) => rows.reduce((a, d) => a + (d ? Number(f(d)) || 0 : 0), 0), did = (...t: string[]) => sum(d => t.map(x => d.actions?.find(a => a.action_type === x)?.value).find(Boolean)), clicks = sum(d => d.inline_link_clicks), shown = sum(d => d.impressions);
    return { spend: sum(d => d.spend), buys: did("omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"), chats: did("onsite_conversion.messaging_conversation_started_7d"), clicks, ctr: shown ? 100 * clicks / shown : 0, status: String(s.data[0]?.effective_status || ""), at: new Date().toISOString() };
}
export { metaAccountOf };
