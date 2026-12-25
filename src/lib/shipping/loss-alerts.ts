import { admin, businessOf } from "@/lib/whatsapp/server";
import { say } from "@/lib/whatsapp/system-text";
import { localPhone, pieces, tellTeam, type Reader } from "@/lib/whatsapp/tell-team";
import { shareOut } from "@/lib/whatsapp/team-alerts";
import { CALLS_BUTTON } from "@/lib/whatsapp/templates";
import { whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import { governorateArabic } from "@/lib/governorates";
import { LOSS_LABEL, lossOf, type Fee, type Loss, type LossKind } from "@/lib/shipping/losses";

/**
 * What the couriers report, on WhatsApp the moment they do (Settings → WhatsApp → «فريق الشحن»). Their watchers
 * (courier-watch.ts, courier-pull.ts, engez-webhook.ts) note each case here, and then:
 *  - dodged, or back with the shipping unpaid: one message with the new ones to every moderator on the list, whatever
 *    their shift, and to the owners;
 *  - any other parcel that was not delivered, or is going back: to one moderator, on shift, who calls the customer. One
 *    each, so a customer is not called three times and every case has a name on it. Not at night: what the evening
 *    leaves goes to the morning's shift, in one message.
 * Free when they wrote to the company's number in the last 24 hours, else a template (about 0.2 EGP).
 */
const HOUR = 3_600_000, KIND = "courier_loss", CALLS = "courier_calls";
/** Hours a customer may be called at, in Cairo. */
const CALL_FROM = 9.5, CALL_TO = 22;
/** News older than this is not news: a courier switched on, or back after a stop, tells its whole past at once. */
const FRESH = 36 * HOUR;
const MAX_CASES = 8, MAX_CALLS = 40;
/** Its own template once Meta approves it; the workload one says the same meanwhile. */
const TEMPLATES = ["team_delivery_alert", "team_workload_alert"], CALL_TEMPLATES = ["team_call_customer", ...TEMPLATES];

export async function noteLoss(businessId: string, courier: string, orderId: string, w: { state: string | null; reason: string | null; fee: Fee; attempts?: number | null; agent?: string | null }): Promise<void> {
    const loss = lossOf(w);
    if (!loss) return;
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config).courier_alerts;
    if (!s.enabled || !s.kinds[loss.kind] || (loss.stage === "call" && !s.calls)) return;
    // Once a try, and once more when it is sent back.
    const again = w.state !== "RTS" ? w.attempts || 0 : loss.stage === "call" ? -1 : 0;
    const { error } = await admin.from("courier_alerts").upsert({
        business_id: businessId, order_id: orderId, courier, stage: loss.stage, kind: loss.kind, try: again,
        reason: w.reason, agent: w.agent ?? null, attempts: w.attempts ?? null,
    }, { onConflict: "order_id,stage,try", ignoreDuplicates: true });
    if (error) console.error("courier alert", error.message);
}

interface Case {
    id: string; courier: string; stage: Loss["stage"]; kind: LossKind; reason: string | null; agent: string | null; attempts: number | null; created_at: string;
    orders: { id: string; ref_code: string | null; status: string | null; total_amount: number | null; shipping_cost: number | null; paid_amount: number | null; customer_info: { name?: string; phone?: string; governorate?: string } | null } | null;
}
const egp = (n: unknown) => `${Math.round(Number(n) || 0).toLocaleString("en-US")} ج`;
const COURIER: Record<string, string> = { Telegraph: "تليغراف", Engez: "انجز", Kangaroo: "كنجارو" };
const refOf = (o: NonNullable<Case["orders"]>) => (o.ref_code || o.id.slice(0, 8)).toUpperCase();

const goingBack = (c: Pick<Case, "orders">) => /^returning/i.test(c.orders?.status || "");
const CALL_TODO: Record<LossKind, string> = {
    no_answer: "كلّمه دلوقتي وخد منه ميعاد، وبلّغ شركة الشحن", postponed: "كلّمه وأكّد معاه اليوم والميعاد، وبلّغ شركة الشحن",
    refused: "كلّمه واعرف رفض ليه. لو مصمم، مصاريف الشحن عليه", cancelled: "كلّمه واعرف لغى ليه. لو مصمم، مصاريف الشحن عليه",
    address: "كلّمه وخد العنوان والمنطقة صح، وبلّغ شركة الشحن", evaded: "كلّمه دلوقتي قبل ما ترجع", sender: "راجعوا مين وقّفها وليه", other: "كلّمه واعرف إيه اللي حصل، وبلّغ شركة الشحن",
};
/** What to do about it, now. */
export function todo(c: Pick<Case, "stage" | "kind" | "attempts" | "orders">): string {
    if (c.stage === "call" && c.kind === "sender") return "راجعوا مين طلب رجوعها وليه، ولو محدش طلب بلّغ الشركة توقف المرتجع";
    if (c.stage === "call") return goingBack(c) ? "الشركة هترجّعها: كلّمه دلوقتي، ولو لسه عايزها بلّغ الشركة توقف المرتجع" : `${CALL_TODO[c.kind]}${(c.attempts || 0) >= 3 ? ". دي آخر محاولة قبل ما ترجع" : ""}`;
    if (c.stage === "tried") return "لسه مع المندوب: كلّموه دلوقتي قبل ما ترجع";
    if (c.kind === "evaded" || c.kind === "refused") return "كلّموه يدفع الشحن، ومايتأكدش ليه أوردر تاني غير بديبوزت";
    if (c.kind === "no_answer") return "كلّموه: لو لسه عايزها يدفع الشحن الأول وتتبعت تاني";
    if (c.kind === "sender") return "راجعة بطلبنا: راجعوا مين لغاها وليه";
    return "كلّموه واطلبوا قيمة الشحن";
}
export function caseText(c: Case, n: number, many: boolean): string {
    const o = c.orders!, i = o.customer_info || {};
    return [
        `${many ? `*${n})* ` : ""}${c.stage === "tried" ? "🏃" : c.stage === "back" || goingBack(c) ? "↩️" : "📵"} *${LOSS_LABEL[c.kind]}*${c.reason ? `: ${c.reason}` : ""}`,
        `📦 ${refOf(o)} (${egp(o.total_amount)}) مع ${COURIER[c.courier] || c.courier}${c.agent ? `، المندوب ${c.agent}` : ""}${c.attempts ? `، محاولة ${c.attempts}` : ""}`,
        `👤 ${[i.name, i.phone, governorateArabic(i.governorate) || i.governorate].filter(Boolean).join("، ")}`,
        c.stage === "back" ? `💸 الشحن ${egp(o.shipping_cost)} ما اتدفعش` : c.kind === "refused" ? `💸 رفض يدفع الشحن (${egp(o.shipping_cost)})` : null,
        `👉 ${todo(c)}`,
    ].filter(Boolean).join("\n");
}
/** The same in one line: a template's detail may not break lines. */
const caseLine = (c: Case) => `${LOSS_LABEL[c.kind]}${c.stage === "back" ? ` والشحن ما اتدفعش (${egp(c.orders!.shipping_cost)})` : c.stage === "call" ? (goingBack(c) ? " وهترجع" : c.attempts ? ` (محاولة ${c.attempts})` : "") : ""}: ${refOf(c.orders!)} ${c.orders!.customer_info?.name || ""} ${c.orders!.customer_info?.phone || ""} (${COURIER[c.courier] || c.courier})`.replace(/\s+/g, " ");

/** Everyone who gets it: the moderators on «فريق الشحن», and the owners. One message a number. */
export function readersOf(s: WhatsAppSettings, names: Record<string, string> = {}): Reader[] {
    const list = [
        ...s.team_alerts.members.map(m => ({ name: names[m.email.toLowerCase()] || m.email.split("@")[0], phone: m.phone })),
        ...(s.courier_alerts.owners ? s.supplier_feed.members : []),
    ].filter(m => String(m.phone || "").replace(/\D/g, "").length >= 10);
    return [...new Map(list.map(m => [localPhone(m.phone), m])).values()];
}

/** Taken before sending, so two runs side by side never tell the same case twice. */
async function take(ids: string[]): Promise<Case[]> {
    const { data } = await admin.from("courier_alerts").update({ status: "sending" }).in("id", ids).eq("status", "queued")
        .select("id, courier, stage, kind, reason, agent, attempts, created_at, orders(id, ref_code, status, total_amount, shipping_cost, paid_amount, customer_info)");
    return ((data || []) as unknown as Case[]).filter(c => c.orders);
}
const site = () => process.env.URL || "https://www.e-commerx.com";
const counted = (n: number, one: string, two: string, few: string) => (n === 1 ? one : n === 2 ? two : `${n} ${n <= 10 ? few : one}`);

/** Sends what is waiting, one message a person with all the new cases. Returns how many cases went. */
export async function sendLossAlerts(businessId: string): Promise<number> {
    const biz = await businessOf(businessId), s = whatsappSettingsOf(biz?.theme_config);
    if (!s.courier_alerts.enabled) return 0;
    const { data: waiting, error } = await admin.from("courier_alerts").select("id, stage, created_at").eq("business_id", businessId).eq("status", "queued").order("created_at").limit(120);
    if (error || !waiting?.length) return 0;
    const old = waiting.filter(w => Date.now() - Date.parse(w.created_at) > FRESH).map(w => w.id);
    if (old.length) await admin.from("courier_alerts").update({ status: "skipped" }).in("id", old);
    const fresh = waiting.filter(w => !old.includes(w.id)), ids = (call: boolean) => fresh.filter(w => (w.stage === "call") === call).map(w => w.id as string);
    const names = ((biz?.theme_config as { team_names?: Record<string, string> } | null)?.team_names || {}) as Record<string, string>;
    return await sendLosses(businessId, s, names, ids(false)) + await sendCalls(businessId, s, names, ids(true));
}

/** «كلّم العميل»: shared out between the moderators on shift. What was settled while it waited is left out. */
async function sendCalls(businessId: string, s: WhatsAppSettings, names: Record<string, string>, ids: string[]): Promise<number> {
    const [h, m] = new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" }).split(":").map(Number), hour = h + m / 60;
    if (!ids.length || hour < CALL_FROM || hour >= CALL_TO || !s.team_alerts.members.some(x => x.on && localPhone(x.phone).length >= 10)) return 0;
    const cases = await take(ids);
    if (!cases.length) return 0;
    // Delivered or out again since, or one of us has already followed it up: nothing to call about.
    const { data: done } = await admin.from("shipping_followups").select("order_id, created_at").in("order_id", cases.map(c => c.orders!.id)).neq("created_by", "whatsapp-auto");
    // Tried in the evening and sent back in the night: one call, about the last of it.
    const last = (c: Case) => !cases.some(x => x.orders!.id === c.orders!.id && (Date.parse(x.created_at) > Date.parse(c.created_at) || (x.created_at === c.created_at && x.id > c.id)));
    const open = cases.filter(c => last(c) && /^(hold|returning|shipped)/i.test(c.orders!.status || "") && !(done || []).some(f => f.order_id === c.orders!.id && Date.parse(f.created_at) > Date.parse(c.created_at)));
    const settled = cases.filter(c => !open.includes(c)).map(c => c.id);
    if (settled.length) await admin.from("courier_alerts").update({ status: "skipped" }).in("id", settled);
    // The ones about to be sent back first, then the rest as they came.
    open.sort((a, b) => Number(goingBack(b)) - Number(goingBack(a)) || (b.attempts || 0) - (a.attempts || 0));
    const whose = await shareOut(businessId, open.map(c => c.orders!.id), s.team_alerts.members, true);
    let sentCases = 0;
    for (const member of new Set(whose.values())) {
        const mine = open.filter(c => whose.get(c.orders!.id) === member), phone = localPhone(member.phone);
        const text = [
            `📞 *${mine.length === 1 ? "شحنة ما اتسلمتش، كلّم العميل دلوقتي" : `${counted(mine.length, "شحنة", "شحنتين", "شحنات")} ما اتسلمتش، كلّم العملاء دلوقتي`}*`,
            ...mine.slice(0, MAX_CALLS).map((c, i) => caseText(c, i + 1, mine.length > 1)), mine.length > MAX_CALLS ? `و${mine.length - MAX_CALLS} كمان على السيستم.` : null,
            `سجّل نتيجة كل مكالمة هنا: ${site()}/logistics/issues`,
        ].filter(Boolean).join("\n\n");
        const detail = `${mine.slice(0, 4).map(caseLine).join(" — ")}${mine.length > 4 ? ` — و${mine.length - 4} كمان` : ""}`.slice(0, 700);
        const sent = await tellTeam(businessId, [{ name: names[member.email.toLowerCase()] || member.email.split("@")[0], phone }], { text, templates: CALL_TEMPLATES, params: r => [r.name, detail], kind: CALLS, payload: { cases: mine.length } });
        await admin.from("courier_alerts").update(sent.length ? { status: "sent", sent_at: new Date().toISOString(), sent_to: sent } : { status: "queued" }).in("id", mine.map(c => c.id));
        if (!sent.length) continue;
        sentCases += mine.length;
        // Theirs from now on: what the customer answers on WhatsApp goes to the same one (team-alerts.ts).
        await admin.from("whatsapp_team_alerts").insert(mine.map(c => ({ business_id: businessId, order_id: c.orders!.id, member_email: member.email, member_phone: member.phone, body: caseText(c, 1, false), wa_message_id: null, error: null })));
    }
    return sentCases;
}

/** «تمام هكلمهم» under the template, which holds four cases at most: their 24 hours are open now, so the whole list follows. */
export async function callsTapped(businessId: string, m: { customer_phone: string; body: string | null; context_id: string | null }): Promise<boolean> {
    if (m.body?.trim() !== CALLS_BUTTON || !m.context_id) return false;
    const { data } = await admin.from("whatsapp_messages").select("body, kind:payload->>kind").eq("business_id", businessId).eq("wa_message_id", m.context_id).eq("direction", "out").maybeSingle();
    if (data?.kind !== CALLS || !data.body) return false;
    for (const part of pieces(data.body as string)) await say(businessId, m.customer_phone, part, null);
    return true;
}

/** Dodged, or back with nobody paying the shipping: to all of them. */
async function sendLosses(businessId: string, s: WhatsAppSettings, names: Record<string, string>, ids: string[]): Promise<number> {
    const readers = readersOf(s, names);
    if (!ids.length || !readers.length) return 0;
    const cases = await take(ids);
    if (!cases.length) return 0;
    const shown = cases.slice(0, MAX_CASES), more = cases.length - shown.length;
    const page = `${site()}/shipping-companies`;
    const head = cases.length === 1 ? "🚨 *تنبيه شحن*" : `🚨 *تنبيه شحن: ${counted(cases.length, "حالة", "حالتين", "حالات")}*`;
    const text = [head, ...shown.map((c, i) => caseText(c, i + 1, cases.length > 1)), more ? `و${more} كمان على السيستم.` : null, page].filter(Boolean).join("\n\n");
    const detail = `${shown.slice(0, 4).map(caseLine).join(" — ")}${cases.length > 4 ? ` — و${cases.length - 4} كمان على السيستم` : ""}`.slice(0, 700);
    const sent = await tellTeam(businessId, readers, { text, templates: TEMPLATES, params: r => [r.name, detail], kind: KIND, payload: { cases: cases.length } });
    // Nobody could be told (Meta is refusing everything): back in the queue for the next run.
    await admin.from("courier_alerts").update(sent.length ? { status: "sent", sent_at: new Date().toISOString(), sent_to: sent } : { status: "queued" }).in("id", cases.map(c => c.id));
    return sent.length ? cases.length : 0;
}
