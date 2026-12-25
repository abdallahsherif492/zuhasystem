import { accountOf, admin, graph, sendError, waNumber, businessOf } from "@/lib/whatsapp/server";
import { whatsappSettingsOf, type TeamMember, type WorkloadAlerts } from "@/lib/whatsapp/settings";
import { onShift } from "@/lib/whatsapp/team-alerts";
import { begins, WAITING_STATUSES } from "@/lib/orders/confirm-queue";

/**
 * «تنبيهات ضغط الشغل»: when work piles up, the moderators on shift get a
 * WhatsApp saying what is late and what to do:
 *
 *   📞 Waiting orders older than `late_hours` whose call is due: call them
 *   💬 customers who wrote last, unanswered for `unanswered_minutes`: answer them
 *
 * At most `max_per_day` times a day (5), `gap_hours` apart at least (2), so
 * they come at different times and never as a stream. Checked each hour by
 * the WhatsApp cron (api/cron/whatsapp-outbox); nothing is sent when nothing
 * is late, or when nobody is on shift.
 *
 * Who: the moderators on «فريق الشحن» (Settings → WhatsApp) with a number,
 * clocked in now, else whose shift is now. Free text when the moderator wrote
 * to the company number in the last 24 hours (their «جاهز» at the start of
 * the shift), else the team_workload_alert template (about 0.2 EGP).
 * Each one is kept in whatsapp_messages (payload.kind "team_workload").
 */

const KIND = "team_workload";
const TEMPLATE = "team_workload_alert";
const HOUR = 3_600_000;
const cairoDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
/** The instant Cairo's today began (Egypt keeps one offset per day, so the offset at noon is the day's). */
function cairoMidnight(now = new Date()): number {
    const day = cairoDay(now);
    const noonUtc = Date.parse(`${day}T12:00:00Z`);
    const hourThere = Number(new Date(noonUtc).toLocaleString("en-US", { timeZone: "Africa/Cairo", hour: "numeric", hour12: false }));
    return Date.parse(`${day}T00:00:00Z`) - (hourThere - 12) * HOUR;
}

export interface Workload {
    /** Waiting orders older than late_hours whose call is due, and the oldest one's age in hours. */
    late: number; oldestHours: number;
    /** Customers waiting for an answer, and the longest wait in minutes. */
    unanswered: number; longestMinutes: number;
}

const local = (phone: string) => { const to = waNumber(phone); return /^20(1\d{9})$/.test(to) ? `0${to.slice(2)}` : phone; };

export async function measureWorkload(businessId: string, s: WorkloadAlerts, teamPhones: string[], now = Date.now()): Promise<Workload> {
    // Late confirmations: Waiting, older than late_hours, and due a call (not waiting on an appointment).
    const { data: waiting } = await admin.from("orders").select("created_at, confirm_attempts, next_attempt_at")
        .eq("business_id", businessId).in("status", WAITING_STATUSES).lte("created_at", new Date(now - s.late_hours * HOUR).toISOString()).limit(2000);
    const due = (waiting || []).filter(o => !o.next_attempt_at || Date.parse(o.next_attempt_at) <= now);
    const oldest = due.reduce((m, o) => Math.max(m, now - begins(o)), 0);

    // Unanswered: the last message of the chat is the customer's, older than unanswered_minutes, in the last day («وصلنا كلامك», type ack, is no answer).
    const { data: msgs } = await admin.from("whatsapp_messages").select("customer_phone, direction, type, sent_at")
        .eq("business_id", businessId).gte("sent_at", new Date(now - 24 * HOUR).toISOString()).not("type", "in", "(reaction,ack)")
        .order("sent_at", { ascending: false }).limit(5000);
    const team = new Set(teamPhones.map(local));
    const last = new Map<string, { direction: string; at: number }>();
    for (const m of msgs || []) if (!last.has(m.customer_phone)) last.set(m.customer_phone, { direction: m.direction, at: Date.parse(m.sent_at) });
    let unanswered = 0, longest = 0;
    for (const [phone, m] of last) {
        if (m.direction !== "in" || team.has(phone)) continue;
        const waited = now - m.at;
        if (waited < s.unanswered_minutes * 60_000) continue;
        unanswered++; longest = Math.max(longest, waited);
    }
    return { late: due.length, oldestHours: oldest / HOUR, unanswered, longestMinutes: longest / 60_000 };
}

const hoursText = (h: number) => (h < 1.5 ? "ساعة" : h < 2.5 ? "ساعتين" : h < 11 ? `${Math.round(h)} ساعات` : h < 36 ? `${Math.round(h)} ساعة` : `${Math.round(h / 24)} أيام`);
const minutesText = (m: number) => (m < 60 ? `${Math.round(m)} دقيقة` : hoursText(m / 60));

/** The lines of the alert; none when nothing is past its threshold. */
export function workloadLines(w: Workload, s: WorkloadAlerts): string[] {
    const lines: string[] = [];
    if (w.late >= s.min_late) lines.push(`📞 ${w.late} أوردر مستنيين تأكيد من أكتر من ${hoursText(s.late_hours)}، أقدمهم من ${hoursText(w.oldestHours)}: محتاجين مكالمة دلوقتي`);
    if (w.unanswered >= s.min_unanswered) lines.push(`💬 ${w.unanswered} عميل كاتبين على الواتساب ومستنيين رد، أقدمهم من ${minutesText(w.longestMinutes)}: محتاجين رد`);
    return lines;
}

/** The moderators to tell: on the list with a number, clocked in now, else whose shift is now. */
async function onShiftNow(businessId: string, members: TeamMember[]): Promise<TeamMember[]> {
    const on = members.filter(m => m.on && m.phone.replace(/\D/g, "").length >= 10);
    if (!on.length) return [];
    const emails = on.map(m => m.email);
    const [{ data: present }, { data: shifts }] = await Promise.all([
        admin.from("attendance_logs").select("user_email").eq("business_id", businessId).eq("date", cairoDay()).is("clock_out_time", null).in("user_email", emails),
        admin.from("business_users").select("user_email, shift_start, shift_end, weekend_days").eq("business_id", businessId).in("user_email", emails),
    ]);
    const is = (list: { user_email: string }[] | null, m: TeamMember) => (list || []).some(p => p.user_email.toLowerCase() === m.email.toLowerCase());
    const clockedIn = on.filter(m => is(present, m));
    if (clockedIn.length) return clockedIn;
    return on.filter(m => (shifts || []).some(x => x.user_email.toLowerCase() === m.email.toLowerCase() && onShift(x.shift_start, x.shift_end, x.weekend_days)));
}

/** Today's rounds so far: when each went (payload.round). */
async function roundsToday(businessId: string): Promise<number[]> {
    const { data } = await admin.from("whatsapp_messages").select("payload").eq("business_id", businessId).eq("direction", "out")
        .gte("sent_at", new Date(cairoMidnight()).toISOString()).eq("payload->>kind", KIND).limit(200);
    return [...new Set((data || []).map(r => String((r.payload as { round?: string } | null)?.round || "")).filter(Boolean))].map(Date.parse).sort();
}

export type WorkloadResult = { business: string; sent: string[]; skipped?: string; lines?: string[] };

/** One business: measure, and send a round when it is due. `force`: the settings page's «جرّب دلوقتي» (still on shift only, still counted). */
export async function checkWorkload(businessId: string, themeConfig: unknown, opts: { force?: boolean } = {}): Promise<WorkloadResult> {
    const settings = whatsappSettingsOf(themeConfig as Parameters<typeof whatsappSettingsOf>[0]);
    const s = settings.workload_alerts;
    if (!s.enabled && !opts.force) return { business: businessId, sent: [], skipped: "off" };
    const rounds = await roundsToday(businessId);
    if (!opts.force) {
        if (rounds.length >= s.max_per_day) return { business: businessId, sent: [], skipped: "max" };
        if (rounds.length && Date.now() - rounds[rounds.length - 1] < s.gap_hours * HOUR - 5 * 60_000) return { business: businessId, sent: [], skipped: "gap" };
    }
    const members = await onShiftNow(businessId, settings.team_alerts.members);
    if (!members.length) return { business: businessId, sent: [], skipped: "nobody on shift" };
    const w = await measureWorkload(businessId, s, settings.team_alerts.members.map(m => m.phone));
    const lines = workloadLines(w, s);
    if (!lines.length) return { business: businessId, sent: [], skipped: "nothing late", lines };

    const account = await accountOf(businessId);
    if (!account) return { business: businessId, sent: [], skipped: "no WhatsApp account" };
    const biz = await businessOf(businessId);
    const names = ((biz?.theme_config as { team_names?: Record<string, string> } | null)?.team_names || {}) as Record<string, string>;
    const round = new Date().toISOString();
    const site = process.env.URL || "";
    const sent: string[] = [];
    for (const m of members) {
        const name = names[m.email.toLowerCase()] || m.email.split("@")[0];
        const to = waNumber(m.phone), phone = local(m.phone);
        const text = `🔔 *تنبيه شغل يا ${name}*\n\nفيه شغل متأخر محتاج يتعمل دلوقتي:\n${lines.join("\n")}${site ? `\n\n${site}/platform-orders` : ""}\n\nبرجاء البدء فيه على طول 🙏`;
        const { count: wrote } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true })
            .eq("business_id", businessId).eq("customer_phone", phone).eq("direction", "in").gte("sent_at", new Date(Date.now() - 23.5 * HOUR).toISOString());
        const params = [name, lines.join(" — ")].map(p => p.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim());
        const res = await graph(`${account.phone_number_id}/messages`, account.token, {
            method: "POST",
            body: JSON.stringify(wrote
                ? { messaging_product: "whatsapp", to, type: "text", text: { body: text } }
                : { messaging_product: "whatsapp", to, type: "template", template: { name: TEMPLATE, language: { code: "ar" }, components: [{ type: "body", parameters: params.map(p => ({ type: "text", text: p })) }] } }),
        });
        await admin.from("whatsapp_messages").insert({
            business_id: businessId, phone_number_id: account.phone_number_id, wa_message_id: res.ok ? res.body?.messages?.[0]?.id || null : null,
            direction: "out", customer_phone: phone, customer_wa_id: res.body?.contacts?.[0]?.wa_id || to,
            type: wrote ? "text" : "template", template_name: wrote ? null : TEMPLATE, body: text,
            status: res.ok ? "pending" : "failed", error: res.ok ? null : { message: sendError(res.body) }, sent_by: "system",
            payload: { kind: KIND, round, member: m.email, workload: w, ...(wrote ? {} : { params }) }, sent_at: new Date().toISOString(),
        });
        if (res.ok) sent.push(m.email);
    }
    return { business: businessId, sent, lines };
}

/** The hourly run, for every business that turned it on. */
export async function sendWorkloadAlerts(): Promise<WorkloadResult[]> {
    const { data: businesses } = await admin.from("businesses").select("id, theme_config").eq("theme_config->whatsapp->workload_alerts->>enabled", "true");
    const out: WorkloadResult[] = [];
    for (const b of businesses || []) {
        try { out.push(await checkWorkload(b.id, b.theme_config)); } catch (e) { out.push({ business: b.id, sent: [], skipped: String(e).slice(0, 200) }); }
    }
    return out;
}
