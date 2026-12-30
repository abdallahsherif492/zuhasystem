import { graphGet, graphPost, type MetaAccount } from "@/lib/ads/meta-api";
import { admin } from "@/lib/whatsapp/server";
import { phoneOf } from "./plan";
import type { Launch, Via } from "./types";

/**
 * Ads that open a chat with the shop: which chats, which WhatsApp number, and what the customer finds when the chat opens. The three
 * questions there answer by themselves, with the price, how to order and what is known of the product; nothing in them is a promise
 * the shop does not keep.
 */

const J = (v: unknown) => JSON.stringify(v), act = (a: MetaAccount) => `act_${a.ad_account_id.replace(/\D/g, "")}`;
/** Meta's word for where a chat opens. Without an Instagram account there is only Messenger. */
export const destinationOf = (via: Via, instagram: boolean) => via === "whatsapp" ? "WHATSAPP" : via === "meta" ? instagram ? "MESSAGING_INSTAGRAM_DIRECT_MESSENGER" : "MESSENGER" : instagram ? "MESSAGING_INSTAGRAM_DIRECT_MESSENGER_WHATSAPP" : "MESSAGING_MESSENGER_WHATSAPP";
const DOORS = {
    MESSENGER: { type: "MESSAGE_PAGE", value: { app_destination: "MESSENGER", link: "https://fb.com/messenger_doc/" } },
    WHATSAPP: { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP", link: "https://api.whatsapp.com/send" } },
    INSTAGRAM: { type: "INSTAGRAM_MESSAGE", value: { app_destination: "INSTAGRAM_DIRECT", link: "https://www.instagram.com/" } },
};
/** The button, and the choice between chats when there is more than one. */
export function doorsOf(destination: string): { button: (typeof DOORS)[keyof typeof DOORS]; more: Record<string, unknown>; link: string } {
    const all = [/MESSENGER/.test(destination) && DOORS.MESSENGER, /WHATSAPP/.test(destination) && DOORS.WHATSAPP, /INSTAGRAM/.test(destination) && DOORS.INSTAGRAM].filter(Boolean) as (typeof DOORS)[keyof typeof DOORS][];
    return { button: all[0], link: all[0].value.link, more: all.length > 1 ? { asset_feed_spec: { optimization_type: "DOF_MESSAGING_DESTINATION", call_to_actions: all } } : {} };
}
const cut = (s: string, most: number) => s.length <= most ? s : `${s.slice(0, most - 1).replace(/\s+\S*$/, "")}…`;
export interface Greeting { text: string; asks: { title: string; response: string }[]; /** What a WhatsApp chat is begun with, written for the customer: it names the product, so whoever answers knows which. */ first: string }
export function greetingOf(l: Pick<Launch, "name" | "code" | "price" | "facts" | "voice">, shop: string): Greeting {
    const she = l.voice === "she", facts = l.facts.split("\n").map(x => x.trim()).filter(Boolean).slice(0, 7).join("\n"), name = cut(l.name, 60);
    return {
        text: cut(`${she ? "أهلاً بيكي" : "أهلاً بيك"} في ${shop} 👋\n${she ? "تحبي تعرفي" : "تحب تعرف"} إيه عن ${name}؟`, 300), first: cut(`${she ? "عايزة" : "عايز"} أطلب ${name} (${l.code})`, 300),
        asks: [
            { title: "السعر كام؟", response: cut(`${name} بـ ${l.price} جنيه. الشحن بيتحسب حسب المحافظة، والدفع عند الاستلام.`, 300) },
            { title: "أطلبه إزاي؟", response: cut(`${she ? "ابعتيلنا" : "ابعتلنا"} الاسم والموبايل والعنوان بالتفصيل (المحافظة والمنطقة والشارع)، وهنأكد ${she ? "معاكي" : "معاك"} الأوردر.`, 300) },
            ...(facts ? [{ title: "مواصفاته إيه؟", response: cut(facts, 300) }] : []),
        ],
    };
}
/** The same in the shape Meta keeps it in. */
export const welcomeOf = (g: Greeting, destination: string) => J({
    type: "VISUAL_EDITOR", version: 2, landing_screen_type: "welcome_message", media_type: "text", user_edit: true, surface: "visual_editor_new",
    text_format: destination === "WHATSAPP" ? { customer_action_type: "autofill_message", message: { autofill_message: { content: g.first }, text: g.text } } : { customer_action_type: "ice_breakers", message: { ice_breakers: g.asks, quick_replies: [], text: g.text } },
});

export interface Line { number: string; /** Whose it is. */ name: string }
/** The numbers the shop is known to have: the one that sends our messages, the page's own, and what running ads use. */
export async function numbersFor(b: string, acc: MetaAccount, page: string, saved?: string): Promise<Line[]> {
    const [{ data: ours }, p, s] = await Promise.all([admin.from("whatsapp_accounts").select("display_phone, verified_name").eq("business_id", b), graphGet(page, acc.token, { fields: "name,phone" }), graphGet(`${act(acc)}/adsets`, acc.token, { fields: "promoted_object", effective_status: J(["ACTIVE", "PAUSED", "CAMPAIGN_PAUSED"]), limit: "100" })]);
    const out: Line[] = [], add = (v: unknown, name: string) => { const number = phoneOf(v); if (number && !out.some(x => x.number === number)) out.push({ number, name }); };
    if (saved) add(saved, "اللي حددته في الإعدادات");
    for (const w of ours || []) add(w.display_phone, "رقم رسايل السيستم");
    if (p.ok) add(p.data[0]?.phone, "رقم صفحة الفيسبوك");
    if (s.ok) for (const x of s.data) add((x.promoted_object as { whatsapp_phone_number?: string } | undefined)?.whatsapp_phone_number, "شغال في إعلان عندك");
    return out;
}
/** Whether Meta lets this page's ads open a chat on that number: asked of Meta without making anything. Null: yes, or it can only be known when the campaign is made. */
export async function numberFault(b: string, acc: MetaAccount, page: string, number: string): Promise<string | null> {
    const { data } = await admin.from("meta_ad_objects").select("id").eq("business_id", b).eq("level", "campaign").eq("objective", "OUTCOME_ENGAGEMENT").not("effective_status", "in", '("DELETED","ARCHIVED")').order("created_time", { ascending: false }).limit(1).maybeSingle();
    if (!data) return null;
    const r = await graphPost(`${act(acc)}/adsets`, acc.token, {
        name: "check", campaign_id: String(data.id), status: "PAUSED", billing_event: "IMPRESSIONS", optimization_goal: "CONVERSATIONS", destination_type: "WHATSAPP", promoted_object: J({ page_id: page, whatsapp_phone_number: number }),
        targeting: J({ geo_locations: { countries: ["EG"] }, targeting_automation: { advantage_audience: 0 } }), execution_options: J(["validate_only"]),
    });
    if (r.ok) return null;
    // Only what it says of the number: anything else is not about it.
    return r.sub === 1487246 || /whatsapp/i.test(JSON.stringify(r.body)) ? "الرقم ده مش مربوط بصفحة الفيسبوك على ميتا. اربطه من إعدادات الصفحة ← الحسابات المربوطة ← واتساب، أو اختار رقم تاني." : null;
}
