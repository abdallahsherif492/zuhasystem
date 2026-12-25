/**
 * The lines the confirmation writes at the top of an order's notes (the courier's label and sheet print them): the time
 * that suits the customer, and the number the courier should call. Written by the steps on WhatsApp
 * (lib/whatsapp/confirm-row.ts) and by a moderator who asks on the phone (components/orders/confirm-dialog.tsx). Pure.
 */
export const TIME_LINE = "موعد التوصيل المناسب للعميل:", PHONE_LINE = "الرقم المناسب لمكالمة المندوب:";

/** One line of its own at the top of the notes, written again when they change their mind; an empty value takes it out. */
export const withLine = (notes: string | null | undefined, line: string, value: string) =>
    [value ? `${line} ${value}` : "", ...String(notes || "").split("\n").filter(l => !l.startsWith(line))].filter((l, i) => i > 0 || l).join("\n").trim();

/** The time they asked for, as it stands on the order. */
export const timeSaid = (o: { notes?: string | null }) =>
    String(o.notes || "").split("\n").find(l => l.startsWith(TIME_LINE))?.slice(TIME_LINE.length).trim() || null;

/** An address typed by one of the team: who and when, so the chat can say it (lib/orders/order-events.ts). */
export const addressByHand = (address: string, by: string | null | undefined) => ({ address, address_by: by || "", address_at: new Date().toISOString() });
