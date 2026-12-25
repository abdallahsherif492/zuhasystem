import { admin, businessOf } from "@/lib/whatsapp/server";
import { localPhone, tellTeam, type Reader } from "@/lib/whatsapp/tell-team";
import { whatsappSettingsOf, type WhatsAppSettings } from "@/lib/whatsapp/settings";
import { governorateArabic } from "@/lib/governorates";
import { LOSS_LABEL, lossOf, type Fee, type LossKind } from "@/lib/shipping/losses";

/**
 * «تهرّب / الشحن ما اتحصّلش» on WhatsApp (Settings → WhatsApp → «فريق الشحن»), the moment a courier says so:
 * the watchers (courier-watch.ts, courier-pull.ts, engez-webhook.ts) note each case here, and one message with the new
 * ones goes to every moderator on the list, whatever their shift, and to the owners. Free when they wrote to the
 * company's number in the last 24 hours, else a template (about 0.2 EGP).
 */
const HOUR = 3_600_000, KIND = "courier_loss";
/** News older than this is not news: a courier switched on, or back after a stop, tells its whole past at once. */
const FRESH = 36 * HOUR;
const MAX_CASES = 8;
/** Its own template once Meta approves it; the workload one says the same meanwhile. */
const TEMPLATES = ["team_delivery_alert", "team_workload_alert"];

export async function noteLoss(businessId: string, courier: string, orderId: string, w: { state: string | null; reason: string | null; fee: Fee; attempts?: number | null; agent?: string | null }): Promise<void> {
    const loss = lossOf(w);
    if (!loss) return;
    const s = whatsappSettingsOf((await businessOf(businessId))?.theme_config).courier_alerts;
    if (!s.enabled || !s.kinds[loss.kind]) return;
    const { error } = await admin.from("courier_alerts").upsert({
        business_id: businessId, order_id: orderId, courier, stage: loss.stage, kind: loss.kind, try: loss.stage === "back" ? 0 : w.attempts || 0,
        reason: w.reason, agent: w.agent ?? null, attempts: w.attempts ?? null,
    }, { onConflict: "order_id,stage,try", ignoreDuplicates: true });
    if (error) console.error("courier alert", error.message);
}

interface Case {
    id: string; courier: string; stage: "tried" | "back"; kind: LossKind; reason: string | null; agent: string | null; attempts: number | null; created_at: string;
    orders: { id: string; ref_code: string | null; status: string | null; total_amount: number | null; shipping_cost: number | null; paid_amount: number | null; customer_info: { name?: string; phone?: string; governorate?: string } | null } | null;
}
const egp = (n: unknown) => `${Math.round(Number(n) || 0).toLocaleString("en-US")} ج`;
const COURIER: Record<string, string> = { Telegraph: "تليغراف", Engez: "انجز", Kangaroo: "كنجارو" };
const refOf = (o: NonNullable<Case["orders"]>) => (o.ref_code || o.id.slice(0, 8)).toUpperCase();

/** What to do about it, now. */
export function todo(c: Pick<Case, "stage" | "kind">): string {
    if (c.stage === "tried") return "لسه مع المندوب: كلّموه دلوقتي قبل ما ترجع";
    if (c.kind === "evaded" || c.kind === "refused") return "كلّموه يدفع الشحن، ومايتأكدش ليه أوردر تاني غير بديبوزت";
    if (c.kind === "no_answer") return "كلّموه: لو لسه عايزها يدفع الشحن الأول وتتبعت تاني";
    if (c.kind === "sender") return "راجعة بطلبنا: راجعوا مين لغاها وليه";
    return "كلّموه واطلبوا قيمة الشحن";
}
export function caseText(c: Case, n: number, many: boolean): string {
    const o = c.orders!, i = o.customer_info || {};
    return [
        `${many ? `*${n})* ` : ""}${c.stage === "tried" ? "🏃" : "↩️"} *${LOSS_LABEL[c.kind]}*${c.reason ? `: ${c.reason}` : ""}`,
        `📦 ${refOf(o)} (${egp(o.total_amount)}) مع ${COURIER[c.courier] || c.courier}${c.agent ? `، المندوب ${c.agent}` : ""}${c.attempts ? `، محاولة ${c.attempts}` : ""}`,
        `👤 ${[i.name, i.phone, governorateArabic(i.governorate) || i.governorate].filter(Boolean).join("، ")}`,
        c.stage === "back" ? `💸 الشحن ${egp(o.shipping_cost)} ما اتدفعش` : c.kind === "refused" ? `💸 رفض يدفع الشحن (${egp(o.shipping_cost)})` : null,
        `👉 ${todo(c)}`,
    ].filter(Boolean).join("\n");
}
/** The same in one line: a template's detail may not break lines. */
const caseLine = (c: Case) => `${LOSS_LABEL[c.kind]}${c.stage === "back" ? ` والشحن ما اتدفعش (${egp(c.orders!.shipping_cost)})` : ""}: ${refOf(c.orders!)} ${c.orders!.customer_info?.name || ""} ${c.orders!.customer_info?.phone || ""} (${COURIER[c.courier] || c.courier})`.replace(/\s+/g, " ");

/** Everyone who gets it: the moderators on «فريق الشحن», and the owners. One message a number. */
export function readersOf(s: WhatsAppSettings, names: Record<string, string> = {}): Reader[] {
    const list = [
        ...s.team_alerts.members.map(m => ({ name: names[m.email.toLowerCase()] || m.email.split("@")[0], phone: m.phone })),
        ...(s.courier_alerts.owners ? s.supplier_feed.members : []),
    ].filter(m => String(m.phone || "").replace(/\D/g, "").length >= 10);
    return [...new Map(list.map(m => [localPhone(m.phone), m])).values()];
}

/** Sends what is waiting, one message a person with all the new cases. Returns how many cases went. */
export async function sendLossAlerts(businessId: string): Promise<number> {
    const biz = await businessOf(businessId), s = whatsappSettingsOf(biz?.theme_config);
    if (!s.courier_alerts.enabled) return 0;
    const { data: waiting, error } = await admin.from("courier_alerts").select("id, created_at").eq("business_id", businessId).eq("status", "queued").order("created_at").limit(60);
    if (error || !waiting?.length) return 0;
    const old = waiting.filter(w => Date.now() - Date.parse(w.created_at) > FRESH).map(w => w.id);
    if (old.length) await admin.from("courier_alerts").update({ status: "skipped" }).in("id", old);
    const fresh = waiting.filter(w => !old.includes(w.id)).map(w => w.id);
    if (!fresh.length) return 0;
    const names = ((biz?.theme_config as { team_names?: Record<string, string> } | null)?.team_names || {}) as Record<string, string>;
    const readers = readersOf(s, names);
    if (!readers.length) return 0;
    // Taken before sending, so two runs side by side never tell the same case twice.
    const { data } = await admin.from("courier_alerts").update({ status: "sending" }).in("id", fresh).eq("status", "queued")
        .select("id, courier, stage, kind, reason, agent, attempts, created_at, orders(id, ref_code, status, total_amount, shipping_cost, paid_amount, customer_info)");
    const cases = ((data || []) as unknown as Case[]).filter(c => c.orders);
    if (!cases.length) return 0;
    const shown = cases.slice(0, MAX_CASES), more = cases.length - shown.length;
    const site = process.env.URL || "https://www.e-commerx.com", page = `${site}/shipping-companies`;
    const head = cases.length === 1 ? "🚨 *تنبيه شحن*" : `🚨 *تنبيه شحن: ${cases.length === 2 ? "حالتين" : `${cases.length} ${cases.length <= 10 ? "حالات" : "حالة"}`}*`;
    const text = [head, ...shown.map((c, i) => caseText(c, i + 1, cases.length > 1)), more ? `و${more} كمان على السيستم.` : null, page].filter(Boolean).join("\n\n");
    const detail = `${shown.slice(0, 4).map(caseLine).join(" — ")}${cases.length > 4 ? ` — و${cases.length - 4} كمان على السيستم` : ""}`.slice(0, 700);
    const sent = await tellTeam(businessId, readers, { text, templates: TEMPLATES, params: r => [r.name, detail], kind: KIND, payload: { cases: cases.length } });
    // Nobody could be told (Meta is refusing everything): back in the queue for the next run.
    await admin.from("courier_alerts").update(sent.length ? { status: "sent", sent_at: new Date().toISOString(), sent_to: sent } : { status: "queued" }).in("id", cases.map(c => c.id));
    return sent.length ? cases.length : 0;
}
