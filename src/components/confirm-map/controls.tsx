"use client";

import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Switch } from "@/components/ui/switch";
import { ConditionsEditor } from "@/components/whatsapp/flows-editor";
import { readAddress } from "@/lib/orders/address";
import { missingText } from "@/lib/orders/address-message";
import type { Control } from "@/lib/whatsapp/confirm-map";
import {
    ADDRESS_REMINDER_TEMPLATE, ADDRESS_TEMPLATE, PULL_TEMPLATE, RESUME_TEMPLATE, STEPS_TEMPLATE, TWIN_OUT_TEMPLATE, TWIN_TEMPLATE, type OrderRule, type WhatsAppSettings,
} from "@/lib/whatsapp/settings";
import { nodeOf } from "./flow-map";
import css from "./map.module.css";

/**
 * What runs each box of «خريطة التأكيد»: its switches and numbers, changed where they act and shown at once in the
 * messages under them. The page saves them (app/(dashboard)/confirm-map).
 */
export interface Ctx {
    s: WhatsAppSettings; set: (p: Partial<WhatsAppSettings>) => void; can: boolean;
    /** A template's state at Meta; undefined: not sent to Meta yet, null: not known here. */
    statusOf: (name: string) => string | undefined | null;
}

export function NodeControls({ id, ...ctx }: { id: string } & Ctx) {
    const list = nodeOf(id).controls || [];
    return list.length ? <div className={css.controls}>{list.map(c => <Fragment key={c}>{CONTROLS[c](ctx)}</Fragment>)}</div> : null;
}

const Group = ({ children }: { children: ReactNode }) => <div className={css.ctl}>{children}</div>;

function Toggle({ title, text, on, can, onChange }: { title: string; text?: string; on: boolean; can: boolean; onChange: (v: boolean) => void }) {
    return (
        <label className={css.toggle}>
            <span><b>{title}</b>{text && <small>{text}</small>}</span>
            <Switch checked={on} disabled={!can} onCheckedChange={onChange} />
        </label>
    );
}

const Tick = ({ on, can, onChange, children }: { on: boolean; can: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
    <label className={css.tick}><input type="checkbox" checked={on} disabled={!can} onChange={e => onChange(e.target.checked)} /><span>{children}</span></label>
);

/** A number in the middle of a sentence. Written freely, and put inside its limits on leaving it. */
function Num({ value, min, max, can, onChange, label }: { value: number; min: number; max: number; can: boolean; onChange: (n: number) => void; label: string }) {
    const [text, setText] = useState<string | null>(null);
    const fit = (t: string) => Math.min(max, Math.max(min, Math.round(Number(t) || 0)));
    return (
        <input type="number" inputMode="numeric" className={css.num} aria-label={label} min={min} max={max} disabled={!can} value={text ?? value}
            onChange={e => { setText(e.target.value); if (Number(e.target.value) >= min && Number(e.target.value) <= max) onChange(fit(e.target.value)); }}
            onBlur={() => { if (text !== null) onChange(fit(text)); setText(null); }} />
    );
}
const Line = ({ children }: { children: ReactNode }) => <p className={css.line}>{children}</p>;

function Field({ label, value, can, onChange, ltr, max }: { label: string; value: string; can: boolean; onChange: (v: string) => void; ltr?: boolean; max?: number }) {
    const id = useId();
    return <div className={css.field}><label htmlFor={id}>{label}</label><input id={id} dir={ltr ? "ltr" : undefined} inputMode={ltr ? "tel" : undefined} maxLength={max} value={value} disabled={!can} onChange={e => onChange(e.target.value)} /></div>;
}

/** Meta still reviews what goes out here. */
function Approval({ names, statusOf, meanwhile }: { names: string[]; statusOf: Ctx["statusOf"]; meanwhile: string }) {
    const states = names.map(statusOf);
    if (states.some(s => s === null) || states.every(s => s === "APPROVED")) return null;
    return <p className={css.note}>{states.some(s => s === undefined) ? "فيه قالب هنا لسه ما اتبعتش لـ Meta" : states.some(s => s === "REJECTED") ? "Meta رفضت قالب من هنا" : "قالب من هنا لسه مستني موافقة Meta"} (<Link href="/settings/whatsapp">القوالب</Link>). {meanwhile}</p>;
}

const OLDER = "لحد ما توافق بتتبعت الرسالة الأقدم بدالها، والخطوات بتكمّل عادي.";

function Exceptions({ title, empty, rule, can, onChange }: { title: string; empty: string; rule: OrderRule; can: boolean; onChange: (r: OrderRule) => void }) {
    return <div className={css.rules}><ConditionsEditor title={title} empty={empty} match={rule.match} conditions={rule.conditions} disabled={!can} onChange={p => onChange({ ...rule, ...p })} /></div>;
}

function Times({ s, set, can }: Ctx) {
    const times = s.confirm_steps.times, put = (list: string[]) => set({ confirm_steps: { ...s.confirm_steps, times: list } }), max = times.length <= 3 ? 20 : 24;
    return (
        <Group>
            <b>المواعيد اللي العميل يختار منها</b>
            {times.map((t, i) => (
                <div key={i} className={css.item}>
                    <input value={t} maxLength={max} disabled={!can} aria-label={`الميعاد ${i + 1}`} onChange={e => put(times.map((x, j) => (j === i ? e.target.value : x)))} />
                    {can && times.length > 2 && <button type="button" onClick={() => put(times.filter((_, j) => j !== i))}>شيله</button>}
                </div>
            ))}
            {can && times.length < 10 && <button type="button" className={css.add} onClick={() => put([...times, ""])}>ضيف ميعاد</button>}
            <small>لحد 3 مواعيد بيبقوا زراير تحت السؤال، وأكتر من كده بيبقوا قايمة.</small>
        </Group>
    );
}

function Address({ s, set, can }: Ctx) {
    const rule = s.address_check, put = (p: Partial<typeof rule>) => set({ address_check: { ...rule, ...p } });
    const [text, setText] = useState(""), id = useId();
    const read = useMemo(() => (text.trim() ? readAddress(text, { rule }) : null), [text, rule]);
    return (
        <Group>
            <Toggle title="العنوان لازم يبقى كامل" text="المنطقة، ورقم البيت أو علامة مميزة، دول لازم في كل الأحوال." on={rule.enabled} can={can} onChange={enabled => put({ enabled })} />
            {rule.enabled && (
                <>
                    <div className={css.ticks}>
                        {([["street", "واسم الشارع"], ["floor", "ورقم الدور"], ["apartment", "ورقم الشقة"]] as const).map(([k, label]) => <Tick key={k} on={rule[k]} can={can} onChange={v => put({ [k]: v })}>{label}</Tick>)}
                    </div>
                    <div className={css.field}>
                        <label htmlFor={id}>جرّب عنوان وشوف هيعدّي ولا لأ</label>
                        <textarea id={id} rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="فيصل، شارع العشرين، عمارة 12 الدور التالت" />
                        {read && <p className={css.verdict} data-tone={read.complete ? "good" : "wait"}>{read.complete ? "كامل: هيكمّل على طول." : `ناقص: ${missingText(read)}`}</p>}
                    </div>
                </>
            )}
        </Group>
    );
}

function Deposit({ s, set, can }: Ctx) {
    const d = s.deposit_rule, put = (p: Partial<typeof d>) => set({ deposit_rule: { ...d, ...p } });
    return (
        <>
            <Group>
                <Toggle title="ديبوزت قبل التأكيد" text="من غير أي تحويل محدش يقدر يأكد الأوردر، لا السيستم ولا المودريتورز. الأونر والأدمن بس، وبيتسجل باسمهم. وأي مبلغ وصل واتسجل كفاية." on={d.enabled} can={can} onChange={enabled => put({ enabled })} />
                {d.enabled && (
                    <>
                        <small>بيتطلب بقيمة الشحن من العميل اللي:</small>
                        <div className={css.ticks}>
                            <Tick on={d.low_rate} can={can} onChange={low_rate => put({ low_rate })}>استلامه ضعيف على ايزي أوردر</Tick>
                            <Tick on={d.moderate_rate} can={can} onChange={moderate_rate => put({ moderate_rate })}>استلامه متوسط على ايزي أوردر</Tick>
                            <Tick on={d.returned} can={can} onChange={returned => put({ returned })}>رجّع أوردر قبل كده</Tick>
                            <Tick on={d.returning} can={can} onChange={returning => put({ returning })}>عنده أوردر راجع دلوقتي</Tick>
                            <Tick on={d.road_days > 0} can={can} onChange={v => put({ road_days: v ? 5 : 0 })}>عنده أوردر مشحون ولسه ما استلموش بقاله {d.road_days > 0 ? <Num label="أيام" value={d.road_days} min={1} max={30} can={can} onChange={road_days => put({ road_days })} /> : "كام"} أيام</Tick>
                        </div>
                    </>
                )}
            </Group>
            {d.enabled && (
                <Group>
                    <Tick on={d.total_over > 0} can={can} onChange={v => put({ total_over: v ? 1000 : 0 })}><b>وكل أوردر كبير</b></Tick>
                    {d.total_over > 0 && <Line>أكتر من <Num label="قيمة الأوردر" value={d.total_over} min={100} max={100000} can={can} onChange={total_over => put({ total_over })} /> جنيه، يدفع <Num label="الديبوزت" value={d.total_amount} min={10} max={5000} can={can} onChange={total_amount => put({ total_amount })} /> جنيه مقدم</Line>}
                    <Line>نستنى صورة التحويل <Num label="ساعات" value={d.window_hours} min={2} max={72} can={can} onChange={window_hours => put({ window_hours })} /> ساعة</Line>
                    <Line>لو سعر الشحن مش معروف نطلب <Num label="جنيه" value={s.deposit_amount} min={10} max={1000} can={can} onChange={deposit_amount => set({ deposit_amount })} /> جنيه</Line>
                </Group>
            )}
            <Group>
                <b>العميل يحوّل على</b>
                <Field label="انستا باي" value={s.deposit_instapay} can={can} ltr onChange={deposit_instapay => set({ deposit_instapay })} />
                <Field label="محفظة كاش" value={s.deposit_wallet} can={can} ltr onChange={deposit_wallet => set({ deposit_wallet })} />
            </Group>
        </>
    );
}

const CONTROLS: Record<Control, (x: Ctx) => ReactNode> = {
    confirm: ({ s, set, can }) => (
        <Group>
            <Toggle title="التأكيد ماشي بالخريطة دي" on={s.auto_confirm && s.confirm_steps.enabled} can={can} onChange={enabled => set({ confirm_steps: { ...s.confirm_steps, enabled }, ...(enabled ? { auto_confirm: true } : {}) })}
                text="لو قفلتها، «تأكيد» من العميل هتأكد الأوردر بضغطة واحدة زي زمان، من غير خطوات." />
        </Group>
    ),
    first: ({ s, set, can, statusOf }) => (
        <Group>
            <Toggle title="أول رسالة بتتبعت لوحدها" text="أول ما الأوردر ينزل من المتجر." on={s.events.new_order} can={can} onChange={new_order => set({ events: { ...s.events, new_order } })} />
            <Approval names={[STEPS_TEMPLATE, ADDRESS_TEMPLATE]} statusOf={statusOf} meanwhile={OLDER} />
        </Group>
    ),
    twins: ({ s, set, can, statusOf }) => (
        <Group>
            <Toggle title="نسأله عن الأوردرين الأول" text="لو مقفولة، كل أوردر بيتأكد لوحده كأن التاني مش موجود." on={s.duplicates.enabled} can={can} onChange={enabled => set({ duplicates: { enabled } })} />
            {s.duplicates.enabled && <Approval names={[TWIN_TEMPLATE, TWIN_OUT_TEMPLATE]} statusOf={statusOf} meanwhile="لحد ما توافق بنسأله بعد أول رد منه." />}
        </Group>
    ),
    address: x => <Address {...x} />,
    deposit: x => <Deposit {...x} />,
    times: x => <Times {...x} />,
    gate: ({ s, set, can }) => (
        <Group>
            <Exceptions title="ماعدا الأوردرات اللي" empty="مفيش استثناءات: اللي يخلّص الخطوات بيتأكد لوحده." rule={s.auto_confirm_rule} can={can} onChange={auto_confirm_rule => set({ auto_confirm_rule })} />
            <small>دول بيمشوا في نفس الخطوات، وفي الآخر بيستنوا مودريتور يأكدهم. اللي دفع ديبوزت ما بيتوقفش عشان قيمة الأوردر أو نسبة استلامه.</small>
        </Group>
    ),
    offer: ({ s, set, can }) => (
        <Group>
            <Toggle title="رسالة العروض" text="كاروسيل منتجات بصورها، تحت رسالة التأكيد." on={s.upsell.enabled} can={can} onChange={enabled => set({ upsell: { ...s.upsell, enabled } })} />
            {s.upsell.enabled && <Line>خصم <Num label="نسبة الخصم" value={s.upsell.discount_percent} min={0} max={50} can={can} onChange={discount_percent => set({ upsell: { ...s.upsell, discount_percent } })} />% على <Num label="عدد المنتجات" value={s.upsell.count} min={1} max={10} can={can} onChange={count => set({ upsell: { ...s.upsell, count } })} /> منتجات</Line>}
            <small>نتايج العروض وباقي إعداداتها في <Link href="/settings/whatsapp">إعدادات الواتساب</Link>.</small>
        </Group>
    ),
    cancel: ({ s, set, can }) => (
        <Group>
            <Toggle title="اللي يطلب الإلغاء بيتلغي لوحده" text="لو مقفولة، الأوردر بيفضل ومكتوب عليه إنه عايز يلغي، والمودريتور يكلمه." on={s.auto_cancel} can={can} onChange={auto_cancel => set({ auto_cancel })} />
            {s.auto_cancel && (
                <>
                    <Toggle title="نسأله «تحب نلغي الطلب؟» حتى لو قالها صريحة" text="لو مقفولة، بيتلغي على طول، وتحت الرسالة «رجّعوا الطلب» لو كانت بالغلط." on={s.cancel_flow.ask_first} can={can} onChange={ask_first => set({ cancel_flow: { ...s.cancel_flow, ask_first } })} />
                    <Exceptions title="ماعدا الأوردرات اللي" empty="مفيش استثناءات." rule={s.auto_cancel_rule} can={can} onChange={auto_cancel_rule => set({ auto_cancel_rule })} />
                </>
            )}
        </Group>
    ),
    warehouse: ({ s, set, can, statusOf }) => {
        const w = s.cancel_flow.warehouse, put = (p: Partial<typeof w>) => set({ cancel_flow: { ...s.cancel_flow, warehouse: { ...w, ...p } } });
        return (
            <Group>
                <b>الرسالة بتروح لمين؟</b>
                <Field label="الاسم" value={w.name} can={can} max={30} onChange={name => put({ name })} />
                <Field label="رقم الواتساب" value={w.phone} can={can} ltr max={16} onChange={phone => put({ phone: phone.replace(/[^\d+]/g, "") })} />
                {!w.phone && <p className={css.note}>من غير رقم، الرسالة بتروح لمودريتور يبلّغ المخزن بنفسه.</p>}
                {w.phone && <Approval names={[PULL_TEMPLATE]} statusOf={statusOf} meanwhile="لحد ما توافق، الرسالة بتوصله بس لو كان كاتب لرقم الشركة في آخر 24 ساعة. غير كده بتروح لمودريتور." />}
                <small>ونفس الزرارين موجودين فوق في صفحة الشحن، لو ما داسش من الواتساب.</small>
            </Group>
        );
    },
    reminders: ({ s, set, can, statusOf }) => (
        <Group>
            <b>تذكير واحد بالسؤال المفتوح</b>
            <Line>ماردش على أول رسالة: بعد <Num label="ساعات" value={s.confirm_steps.remind_hours} min={1} max={24} can={can} onChange={remind_hours => set({ confirm_steps: { ...s.confirm_steps, remind_hours } })} /> ساعات</Line>
            <Line>رد ووقف في النص: بعد <Num label="ساعات" value={s.confirm_steps.nudge_hours} min={1} max={20} can={can} onChange={nudge_hours => set({ confirm_steps: { ...s.confirm_steps, nudge_hours } })} /> ساعات</Line>
            <Approval names={[ADDRESS_REMINDER_TEMPLATE, RESUME_TEMPLATE]} statusOf={statusOf} meanwhile={OLDER} />
        </Group>
    ),
    days: ({ s, set, can }) => {
        const put = (p: Partial<typeof s.confirm_steps.days>) => set({ confirm_steps: { ...s.confirm_steps, days: { ...s.confirm_steps.days, ...p } } });
        return (
            <Group>
                <b>لما يسأل «هيوصل إمتى؟» نقوله</b>
                <Field label="القاهرة والجيزة" value={s.confirm_steps.days.near} can={can} max={40} onChange={near => put({ near })} />
                <Field label="باقي المحافظات" value={s.confirm_steps.days.far} can={can} max={40} onChange={far => put({ far })} />
            </Group>
        );
    },
    silent: ({ s, set, can }) => (
        <Group>
            <Toggle title="«آخر فرصة» من غير أي رد بيتلغي لوحده" text="بس لو رسايلنا وصلتله. اللي رقمه مش عليه واتساب بيروح «للاتصال»." on={s.auto_cancel_silent} can={can} onChange={auto_cancel_silent => set({ auto_cancel_silent })} />
            {s.auto_cancel_silent && <Line>بعد <Num label="ساعات" value={s.auto_cancel_silent_hours} min={1} max={72} can={can} onChange={auto_cancel_silent_hours => set({ auto_cancel_silent_hours })} /> ساعة من آخر رسالة بعتناها</Line>}
        </Group>
    ),
};
