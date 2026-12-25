"use client";

import { useState } from "react";
import { ACT_LABEL, actOn, cancelWay, STEP_LABEL, type Step } from "@/lib/whatsapp/confirm-map";
import { meaningLabel } from "@/lib/whatsapp/confirm-samples";
import { understand } from "@/lib/whatsapp/confirm-words";
import css from "./map.module.css";

/** A customer's words, read by the very rules the engine reads them with. Nothing is sent. */
const STEPS: Step[] = ["order", "deposit", "address", "contact", "time", "twin", "done"];
const IDEAS = ["مش عايزه الغي", "لا خلاص خليه", "اجلوه لأول الشهر", "يوم الجمعة بعد العصر", "هدفع لما استلم", "غيرولي اللون لاسود", "الغي طقم البلانشات"];
const STATUS: [string, string][] = [["waiting", "Waiting"], ["pending", "Pending"], ["processing", "Processing"], ["shipped", "Shipped"]];
const CANCELS = { now: "بيتلغي لوحده ويتبلّغ العميل", refund: "بيتلغي بعد ما مودريتور يرجّع الفلوس", warehouse: "رسالة للمخزن يطلّعه من الورق، وبعدها بيتلغي", fee: "نبلّغه إن المندوب في الطريق ومصاريف الشحن عليه", back: "نطلب منه تحويل مصاريف الشحن", gone: "ملغي خلاص", person: "مودريتور" };

export function TryBox() {
    const [text, setText] = useState(""), [step, setStep] = useState<Step>("order"), [status, setStatus] = useState("waiting");
    const said = text.trim() ? understand(text, { step }) : null, act = said && actOn(step, said.kind);
    return (
        <section className={css.try}>
            <h3>جرّب بنفسك: اكتب كأنك العميل</h3>
            <p>بيتقري بنفس القواعد اللي السيستم بيقرا بيها رسايل العملاء، ومفيش حاجة بتتبعت.</p>
            <div className={css.fields}>
                <label htmlFor="map-say">كلام العميل<input id="map-say" value={text} onChange={e => setText(e.target.value)} placeholder="مثلاً: مش عايزه الأوردر" autoComplete="off" /></label>
                <label htmlFor="map-step">وهو واقف عند
                    <select id="map-step" value={step} onChange={e => { const s = e.target.value as Step; setStep(s); if (s === "done" && status === "waiting") setStatus("pending"); if (s !== "done") setStatus("waiting"); }}>
                        {STEPS.map(s => <option key={s} value={s}>{s === "done" ? "بعد ما الأوردر اتأكد" : STEP_LABEL[s]}</option>)}
                    </select>
                </label>
                {step === "done" && (
                    <label htmlFor="map-status">والأوردر حالته
                        <select id="map-status" value={status} onChange={e => setStatus(e.target.value)}>{STATUS.slice(1).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                    </label>
                )}
            </div>
            <div className={css.answer} aria-live="polite">
                {!said || !act ? "اكتب أي جملة وشوف السيستم هيفهمها إزاي." : (
                    <>
                        السيستم فهم: <b>{meaningLabel(said.kind)}</b>{said.kind === "cancel" && !said.sure ? " (كلامه مش واضح)" : ""}<br />
                        اللي هيحصل: <b>{act === "cancel" ? (said.sure ? CANCELS[cancelWay({ status, waybill: false, paid: 0 })] : "بنسأله «تحب نلغي الطلب؟» الأول") : ACT_LABEL[act]}</b>
                    </>
                )}
            </div>
            <div className={css.ideas}>{IDEAS.map(t => <button key={t} type="button" onClick={() => setText(t)}>{t}</button>)}</div>
        </section>
    );
}
