"use client";

import { Fragment, type ReactNode } from "react";
import { ACT_LABEL, actOn, type Act, type Step } from "@/lib/whatsapp/confirm-map";
import { MEANINGS, samplesOf, type Sample } from "@/lib/whatsapp/confirm-samples";
import type { WhatsAppSettings } from "@/lib/whatsapp/settings";
import { nodeOf } from "./flow-map";
import css from "./map.module.css";

/** WhatsApp's own *bold*. */
const bold = (text: string) => text.split(/(\*[^*\n]+\*)/g).map((p, i) => (/^\*[^*\n]+\*$/.test(p) ? <b key={i}>{p.slice(1, -1)}</b> : <Fragment key={i}>{p}</Fragment>));

function Message({ m, warehouse }: { m: Sample; warehouse: string }) {
    return (
        <>
            <div className={css.when}>{m.when}</div>
            <div className={css.msg}>
                {m.to === "warehouse" && <span className={css.to}>رسالة لـ{warehouse}</span>}
                <div className={css.bubble}>{m.photo && <div className={css.photo}>صورة المنتجات</div>}{bold(m.text)}</div>
                {m.buttons && <div className={css.tapRow}>{m.buttons.map(b => <span key={b}>{b}</span>)}</div>}
                {m.list && <div className={css.listRows}><b>{m.list.open}</b>{m.list.rows.map(r => <div key={r}>{r}</div>)}</div>}
            </div>
        </>
    );
}

/** The chosen box: what goes out there, word for word, and what each answer does. `children`: its switches. */
export function NodePanel({ id, settings, storePhone, title, open, onClose, children }: {
    id: string; settings: WhatsAppSettings;
    /** The number problems are sent to, in «طلبك اتأكد». */
    storePhone: string | null; title?: string; open: boolean; onClose: () => void; children?: ReactNode;
}) {
    const n = nodeOf(id), step = n.steps?.[0] as Step | undefined, by = new Map<Act, string[]>();
    if (step && step !== "review") for (const m of MEANINGS) { const act = actOn(step, m.kind); by.set(act, [...(by.get(act) || []), m.kind === "media" ? "فويس أو صورة" : `«${m.says}»`]); }
    return (
        <aside className={css.panel} data-open={open} aria-label={title || n.title}>
            <header>
                <div><h3>{title || n.title}</h3><p>{n.about}</p></div>
                <button type="button" className={css.close} onClick={onClose} aria-label="اقفل">×</button>
            </header>
            {children}
            <div className={css.chat}>{samplesOf(id, settings, storePhone).map((m, i) => <Message key={i} m={m} warehouse={settings.cancel_flow.warehouse.name || "المخزن"} />)}</div>
            {by.size > 0 && (
                <div className={css.replies}>
                    <h4>لو العميل رد هنا بـ</h4>
                    <dl>{[...by].map(([act, says]) => <div key={act}><dt>{says.join("، ")}</dt><dd>{ACT_LABEL[act]}</dd></div>)}</dl>
                </div>
            )}
        </aside>
    );
}
