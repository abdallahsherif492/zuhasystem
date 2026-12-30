import { admin, businessOf, isOutage } from "@/lib/whatsapp/server";
import { sendOrderMessage } from "@/lib/whatsapp/order-messages";
import { tellMember } from "@/lib/whatsapp/team-alerts";
import { note } from "@/lib/whatsapp/confirm-core";
import { SAY, BUTTONS, LISTS } from "@/lib/whatsapp/confirm-texts";
import type { Step } from "@/lib/whatsapp/confirm-map";
import { advance, askTime } from "@/lib/whatsapp/confirm-flow";
import { askFee, tellWarehouse } from "@/lib/whatsapp/cancel-flow";
import { ADDRESS_REMINDER_TEMPLATE, ADDRESS_TEMPLATE, RESUME_TEMPLATE, stepsOn, TWIN_OUT_TEMPLATE, TWIN_TEMPLATE, whatsappSettingsOf } from "@/lib/whatsapp/settings";
import { cairoHour, DAY, due, editable, HOUR, load, MIN, move, now, send, since, TABLE, toPerson, waiting, windowOpen, type StepRow, type X } from "@/lib/whatsapp/confirm-row";

/**
 * The hourly run of the confirmation (api/cron/whatsapp-outbox): whoever stopped in the middle gets one reminder, and it
 * is the open question itself, never another message beside it.
 *
 *  - Never answered the first message: one template about what was asked (`remind_hours`), then the moderators call.
 *  - Answered, then stopped: the open question once more (`nudge_hours`), while it is free to write to them.
 *  - Put off, and the day has come: back to the question they were at.
 *  - Their deposit was written on the order by hand, and nobody confirmed it: on with the next question.
 *  - The warehouse did not tap: reminded every hour, twice; then a moderator is told.
 *  - «تحب نلغي الطلب؟» left without an answer: a person calls. The shipping of a refused parcel: asked once more, then a person.
 *
 * Customers are written to from 10:00 to 21:00 only. Whoever wrote last is waiting for the team, and a chat a moderator
 * is in is theirs: neither is reminded.
 */

/** The open questions a reminder repeats. The deposit's own reminder is in prepay.ts, with its transfer. */
const REPEAT: Step[] = ["twin", "twin_pick", "order", "address", "contact", "time"];
const WAITS: Step[] = [...REPEAT, "edit", "after", "later", "cancel", "fee"];
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

export async function runConfirmTimers(): Promise<{ first: number; again: number; back: number; pull: number }> {
    const out = { first: 0, again: 0, back: 0, pull: 0 }, hour = cairoHour();
    if (hour < 9 || hour >= 22) return out;
    const { data: pulls, error } = await admin.from(TABLE).select("*").eq("step", "pull").lt("reminders", 3).lte("asked_at", ago(50 * 60_000)).limit(50);
    if (error) return out; // before 20270102
    for (const row of (pulls || []) as StepRow[]) if (await quietly(() => pullAgain(row))) out.pull++;
    if (hour < 10 || hour >= 21) return out;

    const { data: back } = await admin.from(TABLE).select("*").eq("step", "later").lte("resume_at", now()).limit(100);
    for (const row of (back || []) as StepRow[]) if (await quietly(() => comeBack(row))) out.back++;

    const { data: paid } = await admin.from(TABLE).select("*").eq("step", "deposit").eq("deposit_state", "paid").gte("asked_at", ago(3 * DAY)).limit(50);
    for (const row of (paid || []) as StepRow[]) if (await quietly(() => afterMoney(row))) out.back++;

    const { data } = await admin.from(TABLE).select("*").is("nudged_at", null).in("step", WAITS).is("resume_at", null)
        .gte("asked_at", ago(3 * DAY)).lte("asked_at", ago(50 * 60_000)).order("asked_at", { ascending: false }).limit(600);
    const rows = (data || []) as StepRow[];
    if (!rows.length) return out;
    // Who wrote since: only theirs, so the many who never answered cost nothing to look up.
    const wrote = new Map<string, number>(), phones = [...new Set(rows.map(r => r.customer_phone))];
    for (let i = 0; i < phones.length; i += 40) {
        const { data: ms } = await admin.from("whatsapp_messages").select("business_id, customer_phone, sent_at").in("customer_phone", phones.slice(i, i + 40)).eq("direction", "in")
            .gte("sent_at", ago(3 * DAY)).order("sent_at", { ascending: false }).limit(1000);
        for (const m of ms || []) { const k = `${m.business_id} ${m.customer_phone}`; if (!wrote.has(k)) wrote.set(k, Date.parse(m.sent_at)); }
    }
    // The run has other work in its minute, and the host drops an answer that takes longer than some 40 seconds; the rest wait for
    // the next hour. Three customers at a time; one customer's own orders stay one after the other.
    const end = Date.now() + 22_000, lane = (phone: string) => Number(String(phone).slice(-2)) % 3 || 0;
    await Promise.all([0, 1, 2].map(async n => {
        for (const row of rows.filter(x => lane(x.customer_phone) === n)) {
            if (Date.now() > end) break;
            const last = wrote.get(`${row.business_id} ${row.customer_phone}`) || 0;
            // A row their own message opened is a moment younger than the message.
            if (last < Date.parse(row.created_at) - 5 * MIN) { if (row.reminders === 0 && await quietly(() => firstAgain(row))) out.first++; }
            else if (await quietly(() => nudge(row, last))) out.again++;
        }
    }));
    return out;
}

async function quietly(run: () => Promise<boolean>): Promise<boolean> {
    try { return await run(); } catch (e) { console.error("whatsapp confirm timers", e); return false; }
}
async function at(row: StepRow): Promise<X | null> {
    const s = whatsappSettingsOf((await businessOf(row.business_id))?.theme_config);
    if (!stepsOn(s)) return null;
    const it = await load(row.business_id, row.order_id);
    return it?.row && it.row.updated_at === row.updated_at ? { businessId: row.business_id, s, phone: row.customer_phone, row: it.row, o: it.o } : null;
}

/** The money of the question they stand at was written on the order from its page: thanked for it, and asked what is left. */
async function afterMoney(row: StepRow): Promise<boolean> {
    const x = await at(row);
    if (!x || !waiting(x.o) || !(await free(x)) || !(await windowOpen(x.businessId, x.phone))) return false;
    await advance(x, { lead: SAY.depositIn({ left: due(x.o) }) });
    return true;
}

/** They never answered: one template about the very question that is open. */
async function firstAgain(row: StepRow): Promise<boolean> {
    const s = whatsappSettingsOf((await businessOf(row.business_id))?.theme_config), hours = s.confirm_steps.remind_hours;
    if (!stepsOn(s) || !hours || since(row.asked_at) < hours * HOUR || !["order", "address", "twin"].includes(row.step)) return false;
    const x = await at(row);
    if (!x || !waiting(x.o) || !(await free(x))) return false;
    const first = row.step === "address" ? [ADDRESS_REMINDER_TEMPLATE, ADDRESS_TEMPLATE] : row.step === "twin" ? [row.first_message === TWIN_OUT_TEMPLATE ? TWIN_OUT_TEMPLATE : TWIN_TEMPLATE] : [];
    if (!(await move(x, { reminders: 1 }))) return false;
    const r = await sendOrderMessage(x.businessId, x.o.id, "reminder", "system", undefined, first);
    // Meta is refusing everything: the next hour tries again.
    if (!r.ok && isOutage(r.error)) await move(x, { reminders: 0 });
    return r.ok;
}

/** They answered, and stopped half way. */
async function nudge(row: StepRow, last: number): Promise<boolean> {
    const s = whatsappSettingsOf((await businessOf(row.business_id))?.theme_config), hours = Math.max(1, s.confirm_steps.nudge_hours);
    if (!stepsOn(s) || since(row.asked_at) < hours * HOUR || Date.now() - last > 23.5 * HOUR) return false;
    const x = await at(row);
    if (!x || !(await free(x))) return false;
    switch (row.step) {
        case "cancel":
            // Something about cancelling, and then silence: not cancelled, not confirmed.
            await toPerson(x, "العميل كتب كلام عن الإلغاء، وسألناه «تحب نلغي الطلب؟» وماردش: كلّمه.", null, { nudged_at: now() });
            return false;
        case "fee":
            if (x.row.fee_way === "transfer") {
                if (await move(x, { nudged_at: now() })) await tellMember(x.businessId, x.o.id, "💸 العميل مش عايز الشحنة وقال هيحوّل مصاريف الشحن، ولسه ماحوّلش: كلّموه.");
                return false;
            }
            return askFee(x, true);
        case "after":
            if (!editable(x.o) || !(await move(x, { nudged_at: now() }))) return false;
            return askTime(x, "after", SAY.remindTime());
        case "edit":
            if (!waiting(x.o) || !(await move(x, { nudged_at: now() }))) return false;
            await advance(x, { lead: SAY.remindMore() });
            return true;
        case "later":
            if (!waiting(x.o) || !(await move(x, { nudged_at: now() }))) return false;
            return send(x, "later", `${SAY.remindMore()}\n\n${SAY.laterAsk()}`, BUTTONS.later, LISTS.later);
        default:
            if (!REPEAT.includes(row.step) || !waiting(x.o)) return false;
            await advance(x, { lead: SAY.remind(), nudge: true });
            return true;
    }
}

/** Nobody is waiting for us, and none of the team is in the chat: the last word is the system's. A number with no WhatsApp has none. */
async function free(x: X): Promise<boolean> {
    const { data } = await admin.from("whatsapp_messages").select("direction, type, sent_by, template_name, status, sent_at").eq("business_id", x.businessId).eq("customer_phone", x.phone).neq("type", "note")
        .order("sent_at", { ascending: false }).limit(1);
    const m = data?.[0];
    if (!m || m.direction !== "out" || m.type === "ack" || m.status === "failed") return false;
    return !(m.sent_by?.includes("@") && !m.template_name);
}

/** The day they put it off to is near: on from where they were, in free words when they wrote today, else the template made for it. */
async function comeBack(row: StepRow): Promise<boolean> {
    const x = await at(row);
    if (!x) return false;
    if (!waiting(x.o)) { await move(x, { step: "done", done_at: now() }); return false; }
    if (!(await move(x, { step: "order", resume_at: null, asked_at: now(), nudged_at: null, reminders: 1 }))) return false;
    await note(x.o.id, "جه الميعاد اللي العميل أجّل له: اتبعتله على الواتساب يكمّل التأكيد. لو ماردش النهارده كلّمه.");
    if (await windowOpen(x.businessId, x.phone)) { await advance(x, { lead: SAY.resume() }); return true; }
    const r = await sendOrderMessage(x.businessId, x.o.id, "reminder", "system", undefined, [RESUME_TEMPLATE]);
    if (!r.ok && isOutage(r.error)) await move(x, { step: "later", resume_at: now() });
    return r.ok;
}

/** The paper has not come out: the warehouse again, twice; then one of the team. */
async function pullAgain(row: StepRow): Promise<boolean> {
    if (since(row.asked_at) < (row.reminders + 1) * HOUR - 10 * 60_000) return false;
    const x = await at(row);
    if (!x || !(await move(x, { reminders: row.reminders + 1 }))) return false;
    if (row.reminders < 2 && await tellWarehouse(x, true)) return true;
    await move(x, { reminders: 3 });
    await tellMember(x.businessId, x.o.id, "⛔ العميل لغى الأوردر من بدري، والمخزن لسه ماردش إنه طلّعه من الورق: كلّموه، وبعدها الغوا الأوردر.");
    return true;
}
