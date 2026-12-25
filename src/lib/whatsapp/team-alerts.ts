import { accountOf, admin, graph, sendError, waNumber, businessOf } from "@/lib/whatsapp/server";
import { whatsappSettingsOf, type TeamMember } from "@/lib/whatsapp/settings";
import { governorateArabic } from "@/lib/governorates";

/**
 * A customer answered a shipping message (المندوب ماقدرش يوصله / الشحنة
 * راجعة): the courier has to hear it. The API number cannot write in the
 * courier's WhatsApp group, so a moderator on shift gets a message ready to
 * forward there: the courier, the waybill, the order code, the customer, what
 * the courier should do (redeliver quickly / call the customer / stop and
 * return it), and every answer the customer gave since, buttons and words.
 *
 * Each later message from the customer sends the message again, complete
 * (marked as an update), to the same moderator.
 *
 * Who gets it (Settings → WhatsApp → «فريق الشحن»): a moderator turned on
 * there with a number, clocked in now (attendance_logs); else one whose shift
 * (business_users) is now; else any of them. Among those, whoever got the
 * fewest today. Free text when the moderator wrote to the company number in
 * the last 24 hours, else the team_shipping_update template.
 * Recorded in whatsapp_team_alerts (20261201).
 */

const SHIPPING_TEMPLATES = new Set(["delivery_failed", "delivery_failed_photo", "order_returning", "order_returning_photo"]);
const WINDOW_MS = 48 * 3_600_000;
const plain = (s: string) => s.replace(/[ّ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
const cairo = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleString("en-US", { timeZone: "Africa/Cairo", ...o });

interface Incoming { customer_phone: string; body: string | null; type?: string; payload?: unknown; sent_at?: string }

/** What the courier is asked to do, from the customer's last button. */
function requestFor(kind: "hold" | "returning", buttons: { text: string; at: number }[]): string {
    const last = buttons[buttons.length - 1];
    const said = last ? plain(last.text) : "";
    const day = (days: number) => {
        const at = new Date((last?.at || Date.now()) + days * 86_400_000);
        return `${days === 1 ? "بكرة" : "بعد بكرة"} (${at.toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "numeric", timeZone: "Africa/Cairo" })})`;
    };
    if (kind === "hold") {
        if (said === "بكره") return `✅ العميل عايز الشحنة: برجاء المحاولة تاني ${day(1)} والاستعجال في التوصيل.`;
        if (said === "بعد بكره") return `✅ العميل عايز الشحنة: برجاء المحاولة تاني ${day(2)} والاستعجال في التوصيل.`;
        if (said === "كلموني") return "📞 العميل طالب المندوب يكلّمه النهارده: برجاء المحاولة تاني والاستعجال في التوصيل.";
    } else {
        if (said === "ابعتوه تاني") return "✅ العميل لسه عايز الشحنة: برجاء وقف المرتجع والمحاولة تاني في أسرع وقت.";
        if (said === "مش عايزه") return "⛔ العميل مش عايز الشحنة: برجاء إيقاف أي محاولات عليها ورجوعها مرتجع بسرعة.";
    }
    return "💬 العميل ردّ على رسالة المتابعة (ردوده تحت): برجاء المتابعة معاه.";
}

export const minutesOf = (t: string | null | undefined) => {
    const [h, m] = String(t || "").split(":").map(Number);
    return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};
/** Whether now (Cairo) is inside the shift, which may run past midnight. */
export function onShift(start: string | null, end: string | null, weekend: string[] | null, now = new Date()): boolean {
    const s = minutesOf(start), e = minutesOf(end);
    if (s === null || e === null) return false;
    const minute = Number(cairo(now, { hour: "numeric", hour12: false })) % 24 * 60 + Number(cairo(now, { minute: "numeric" }));
    const today = cairo(now, { weekday: "long" });
    const yesterday = cairo(new Date(now.getTime() - 86_400_000), { weekday: "long" });
    const off = new Set(weekend || []);
    if (s <= e) return !off.has(today) && minute >= s && minute < e;
    // 18:00–02:00: tonight's part belongs to today, after midnight to yesterday's shift.
    return (minute >= s && !off.has(today)) || (minute < e && !off.has(yesterday));
}

/**
 * Who of the team hears about each of these orders: the one who already follows it, while they are still on the list,
 * else whoever is on shift with the fewest in the last day. `here`: it cannot wait for them to come back, so the one
 * who follows it only when they are on shift. Nobody on shift: any of them whose day off it is not.
 */
export async function shareOut(businessId: string, orderIds: string[], members: TeamMember[], here = false): Promise<Map<string, TeamMember>> {
    const on = members.filter(m => m.on && m.phone.replace(/\D/g, "").length >= 10), out = new Map<string, TeamMember>();
    if (!on.length || !orderIds.length) return out;
    const same = (a: unknown, b: unknown) => String(a).toLowerCase() === String(b).toLowerCase();
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }), weekday = cairo(new Date(), { weekday: "long" });
    const emails = on.map(m => m.email);
    const [{ data: before }, { data: present }, { data: shifts }, { data: sent }] = await Promise.all([
        admin.from("whatsapp_team_alerts").select("order_id, member_email").in("order_id", orderIds).order("created_at", { ascending: false }).limit(1000),
        admin.from("attendance_logs").select("user_email").eq("business_id", businessId).eq("date", today).is("clock_out_time", null).in("user_email", emails),
        admin.from("business_users").select("user_email, shift_start, shift_end, weekend_days").eq("business_id", businessId).in("user_email", emails),
        admin.from("whatsapp_team_alerts").select("member_email").eq("business_id", businessId).gte("created_at", new Date(Date.now() - 86_400_000).toISOString()).limit(1000),
    ]);
    const shiftOf = (m: TeamMember) => (shifts || []).find(s => same(s.user_email, m.email));
    const clockedIn = on.filter(m => (present || []).some(p => same(p.user_email, m.email)));
    const scheduled = on.filter(m => { const s = shiftOf(m); return !!s && onShift(s.shift_start, s.shift_end, s.weekend_days); });
    const working = on.filter(m => !((shiftOf(m)?.weekend_days || []) as string[]).includes(weekday));
    const pool = clockedIn.length ? clockedIn : scheduled.length ? scheduled : here && working.length ? working : on;
    const load = new Map(on.map(m => [m, (sent || []).filter(s => same(s.member_email, m.email)).length]));
    for (const id of orderIds) {
        const last = (before || []).find(b => b.order_id === id), follows = last && on.find(m => same(m.email, last.member_email));
        const member = follows && (!here || pool.includes(follows)) ? follows : pool.slice().sort((a, b) => load.get(a)! - load.get(b)!)[0];
        out.set(id, member);
        load.set(member, load.get(member)! + 1);
    }
    return out;
}
const pickMember = async (businessId: string, orderId: string, members: TeamMember[]) => (await shareOut(businessId, [orderId], members)).get(orderId) ?? null;

const label = (m: { type: string; body: string | null }) =>
    m.body?.trim() || ({ image: "[صورة]", audio: "[رسالة صوتية]", video: "[فيديو]", document: "[ملف]", sticker: "[ملصق]", location: "[موقع]" } as Record<string, string>)[m.type] || "";

/** `preview`: the message and who would get it, sending nothing (with these members when given). */
export async function notifyTeamOfShippingReply(businessId: string, m: Incoming, preview?: { members?: TeamMember[] }) {
    if (m.type === "reaction") return;
    const biz = await businessOf(businessId);
    const team = whatsappSettingsOf(biz?.theme_config).team_alerts;
    if (preview?.members) team.members = preview.members;
    if ((!team.enabled && !preview) || !team.members.some(x => x.on)) return;

    // The shipping message this answers: our latest one to the customer, in the last 48 hours.
    const { data: asked } = await admin.from("whatsapp_messages").select("order_id, template_name, sent_at, event:payload->>event")
        .eq("business_id", businessId).eq("customer_phone", m.customer_phone).eq("direction", "out").not("template_name", "is", null)
        .gte("sent_at", new Date(Date.now() - WINDOW_MS).toISOString()).order("sent_at", { ascending: false }).limit(1);
    const t = asked?.[0] as { order_id: string | null; template_name: string; sent_at: string; event?: string | null } | undefined;
    if (!t?.order_id) return;
    const ev = t.event || "";
    const kind: "hold" | "returning" | null = ev === "hold" || /^delivery_failed/.test(t.template_name) ? "hold"
        : ev === "returning" || /^order_returning/.test(t.template_name) ? "returning" : null;
    if (!kind || !(SHIPPING_TEMPLATES.has(t.template_name) || ev === "hold" || ev === "returning")) return;

    const { data: order } = await admin.from("orders").select("id, status, courier_code, customer_info, shipping_companies(name)")
        .eq("business_id", businessId).eq("id", t.order_id).maybeSingle();
    if (!order) return;
    const st = String(order.status).toLowerCase();
    if (!(st.startsWith("hold") || st === "returning")) return;

    // Everything the customer sent since: buttons and words, in order.
    const { data: said } = await admin.from("whatsapp_messages").select("type, body, payload, sent_at")
        .eq("business_id", businessId).eq("customer_phone", m.customer_phone).eq("direction", "in").neq("type", "reaction")
        .gte("sent_at", t.sent_at).order("sent_at", { ascending: true }).limit(30);
    const replies = (said || []).map(x => ({ text: label(x as { type: string; body: string | null }), at: Date.parse(x.sent_at), button: x.type === "button" || x.type === "interactive" }))
        .filter(x => x.text);
    if (!replies.length) return;
    const buttonWords = new Set(["بكره", "بعد بكره", "كلموني", "ابعتوه تاني", "مش عايزه"]);
    const buttons = replies.filter(r => r.button || buttonWords.has(plain(r.text)));

    const member = await pickMember(businessId, order.id, team.members);
    if (!member) return;

    const { count: earlier } = await admin.from("whatsapp_team_alerts").select("id", { count: "exact", head: true }).eq("order_id", order.id);
    const info = (order.customer_info || {}) as { name?: string; phone?: string; governorate?: string };
    const courier = (order.shipping_companies as { name?: string } | null)?.name || "شركة الشحن";
    const params = [
        courier,
        // Couriers without a waybill number (Telegraf) know the order by its code.
        order.courier_code || "بكود الأوردر",
        order.id.slice(0, 8).toUpperCase(),
        [info.name?.trim(), info.phone, governorateArabic(info.governorate) || info.governorate].filter(Boolean).join(" — ") || "-",
        `${earlier ? "🔄 تحديث: " : ""}${requestFor(kind, buttons)}`,
        replies.map(r => `«${r.text.replace(/\s+/g, " ").slice(0, 200)}»`).join(" ← ").slice(0, 700),
    ].map(p => p.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || "-");
    const text = teamShippingText(params);
    if (preview) return { member: member.email, text };
    const account = await accountOf(businessId);
    if (!account) return;

    // Free inside the moderator's 24 hours (they wrote to the company number), else the template.
    const to = waNumber(member.phone);
    const local = /^20(1\d{9})$/.test(to) ? `0${to.slice(2)}` : member.phone;
    const { count: wrote } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).eq("customer_phone", local).eq("direction", "in")
        .gte("sent_at", new Date(Date.now() - 23.5 * 3_600_000).toISOString());
    const res = await graph(`${account.phone_number_id}/messages`, account.token, {
        method: "POST",
        body: JSON.stringify(wrote
            ? { messaging_product: "whatsapp", to, type: "text", text: { body: text } }
            : { messaging_product: "whatsapp", to, type: "template", template: { name: "team_shipping_update", language: { code: "ar" }, components: [{ type: "body", parameters: params.map(p => ({ type: "text", text: p })) }] } }),
    });
    const { error } = await admin.from("whatsapp_team_alerts").insert({
        business_id: businessId, order_id: order.id, member_email: member.email, member_phone: member.phone,
        body: text, wa_message_id: res.ok ? res.body?.messages?.[0]?.id || null : null, error: res.ok ? null : sendError(res.body),
    });
    if (error) console.error("whatsapp team alert", error.message);
}

/**
 * Something about an order that a moderator has to do now, and cannot wait to be seen in the chat: a customer who
 * changes or cancels one that is already confirmed, being packed, or on its way (cancel-flow.ts, confirm-flow.ts).
 * To one of «فريق الشحن», on shift; the same request about the same order is not sent twice in 3 hours. False: nobody
 * to tell, or it did not go; the note on the order still says it.
 */
export async function tellMember(businessId: string, orderId: string, request: string, words?: string | null): Promise<boolean> {
    const biz = await businessOf(businessId), team = whatsappSettingsOf(biz?.theme_config).team_alerts;
    if (!team.enabled || !team.members.some(x => x.on)) return false;
    const { data: o } = await admin.from("orders").select("id, status, courier_code, customer_info, shipping_companies(name)").eq("business_id", businessId).eq("id", orderId).maybeSingle();
    if (!o) return false;
    const info = (o.customer_info || {}) as { name?: string; phone?: string; governorate?: string };
    const params = [
        (o.shipping_companies as { name?: string } | null)?.name || "لسه في المخزن", o.courier_code || "بكود الأوردر", o.id.slice(0, 8).toUpperCase(),
        [info.name?.trim(), info.phone, governorateArabic(info.governorate) || info.governorate].filter(Boolean).join(" — ") || "-",
        request, words ? `«${words.replace(/\s+/g, " ").slice(0, 500)}»` : "-",
    ].map(p => p.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || "-");
    const text = teamShippingText(params);
    const { count: told } = await admin.from("whatsapp_team_alerts").select("id", { count: "exact", head: true }).eq("order_id", o.id).eq("body", text).is("error", null)
        .gte("created_at", new Date(Date.now() - 3 * 3_600_000).toISOString());
    if (told) return true;
    const member = await pickMember(businessId, o.id, team.members);
    if (!member) return false;
    const { tellTeam } = await import("@/lib/whatsapp/tell-team");
    const sent = await tellTeam(businessId, [{ name: member.email, phone: member.phone }], { text, templates: ["team_shipping_update"], params: () => params, kind: "team_order", payload: { about: o.id } });
    const { error } = await admin.from("whatsapp_team_alerts").insert({ business_id: businessId, order_id: o.id, member_email: member.email, member_phone: member.phone, body: text, wa_message_id: null, error: sent.length ? null : "ما اتبعتتش" });
    if (error) console.error("whatsapp team alert", error.message);
    return !!sent.length;
}

/** The message as the moderator reads and forwards it (the template's text with its values). */
export function teamShippingText(p: string[]): string {
    return `📦 *متابعة شحنة: ${p[0]}*\nالبوليصة: ${p[1]}\nكود الأوردر: ${p[2]}\nالعميل: ${p[3]}\n\n${p[4]}\n\n💬 ردود العميل: ${p[5]}\n\nبرجاء التنفيذ في أسرع وقت 🙏`;
}

// ---------------------------------------------------------------------------
// The day's opening message
// ---------------------------------------------------------------------------

/**
 * Once a day, as a moderator's shift starts (they clock in, or the hour of
 * their scheduled start comes), the team_shift_start template with a «جاهز»
 * button. A template we send does not open WhatsApp's 24-hour window — only
 * a message from them does — so their «جاهز» is what makes every shipping
 * message after it that day free text instead of a paid template.
 * Recorded as an out message to their number (payload.kind "team_start").
 */
const START_TEMPLATE = "team_shift_start";

export async function sendShiftStart(businessId: string, email: string): Promise<"sent" | "skipped" | string> {
    const biz = await businessOf(businessId);
    const team = whatsappSettingsOf(biz?.theme_config).team_alerts;
    const member = team.enabled ? team.members.find(m => m.on && m.email.toLowerCase() === email.toLowerCase() && m.phone.replace(/\D/g, "").length >= 10) : null;
    if (!member) return "skipped";
    const to = waNumber(member.phone);
    const local = /^20(1\d{9})$/.test(to) ? `0${to.slice(2)}` : member.phone;
    // Once a day; and not when their window is already open (they wrote in the last 20 hours).
    const since = new Date(Date.now() - 20 * 3_600_000).toISOString();
    const [{ count: sentToday }, { count: wrote }] = await Promise.all([
        admin.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("customer_phone", local)
            .eq("direction", "out").eq("template_name", START_TEMPLATE).gte("sent_at", since),
        admin.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("customer_phone", local)
            .eq("direction", "in").gte("sent_at", since),
    ]);
    if (sentToday || wrote) return "skipped";
    const account = await accountOf(businessId);
    if (!account) return "skipped";
    const names = (biz?.theme_config?.team_names || {}) as Record<string, string>;
    const name = names[email.toLowerCase()] || email.split("@")[0];
    const res = await graph(`${account.phone_number_id}/messages`, account.token, {
        method: "POST",
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "template",
            template: { name: START_TEMPLATE, language: { code: "ar" }, components: [{ type: "body", parameters: [{ type: "text", text: name }] }] } }),
    });
    if (!res.ok) return sendError(res.body);
    await admin.from("whatsapp_messages").insert({
        business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.body?.messages?.[0]?.id || null,
        direction: "out", customer_phone: local, customer_wa_id: res.body?.contacts?.[0]?.wa_id || to, type: "template",
        template_name: START_TEMPLATE, body: `صباح الخير يا ${name} 👋 شيفتك بدأ…`, status: "pending", sent_by: "system",
        payload: { kind: "team_start", buttons: ["جاهز"], params: [name] }, sent_at: new Date().toISOString(),
    });
    return "sent";
}

/**
 * The hourly run: every moderator on the team list whose shift started in
 * the last hour (clocked in, or scheduled) and who has not had the day's
 * message. Clocking in sends it at once too (api/whatsapp/team-start).
 */
export async function sendDueShiftStarts(): Promise<string[]> {
    const done: string[] = [];
    const { data: businesses } = await admin.from("businesses").select("id, theme_config").not("theme_config->whatsapp->team_alerts", "is", null);
    const hourAgo = Date.now() - 3_600_000;
    for (const b of businesses || []) {
        const team = whatsappSettingsOf(b.theme_config).team_alerts;
        const on = team.enabled ? team.members.filter(m => m.on) : [];
        if (!on.length) continue;
        const emails = on.map(m => m.email);
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
        const [{ data: clocked }, { data: shifts }] = await Promise.all([
            admin.from("attendance_logs").select("user_email, clock_in_time").eq("business_id", b.id).eq("date", today).in("user_email", emails),
            admin.from("business_users").select("user_email, shift_start, weekend_days").eq("business_id", b.id).in("user_email", emails),
        ]);
        const now = new Date();
        const minute = Number(cairo(now, { hour: "numeric", hour12: false })) % 24 * 60 + Number(cairo(now, { minute: "numeric" }));
        const weekday = cairo(now, { weekday: "long" });
        for (const m of on) {
            const e = m.email.toLowerCase();
            const clockIn = (clocked || []).find(c => c.user_email.toLowerCase() === e && Date.parse(c.clock_in_time) >= hourAgo);
            const s = (shifts || []).find(x => x.user_email.toLowerCase() === e);
            const start = minutesOf(s?.shift_start);
            const startsNow = start !== null && !(s?.weekend_days || []).includes(weekday) && minute >= start && minute < start + 60;
            if (!clockIn && !startsNow) continue;
            const r = await sendShiftStart(b.id, e).catch(err => String(err));
            if (r === "sent") done.push(e);
        }
    }
    return done;
}

/** A moderator's «جاهز»: acknowledged (free inside the window it just opened), so their chat is not left waiting. */
export async function teamReady(businessId: string, m: Incoming): Promise<boolean> {
    if (plain(m.body || "") !== "جاهز") return false;
    const { data: last } = await admin.from("whatsapp_messages").select("template_name")
        .eq("business_id", businessId).eq("customer_phone", m.customer_phone).eq("direction", "out")
        .order("sent_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.template_name !== START_TEMPLATE) return false;
    const { say } = await import("@/lib/whatsapp/system-text");
    await say(businessId, m.customer_phone, "تمام 👌 ردود العملاء على متابعة الشحن هتوصلك هنا النهارده، حوّلها لجروب شركة الشحن ودوس «تم الإرسال لشركة الشحن» في شات العميل.", null);
    return true;
}
