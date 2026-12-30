"use client";

import { useCallback, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { TINTS } from "@/lib/launch/designs";
import { previewDoc } from "@/lib/launch/page";
import { LOOKS, THEMES, type LaunchView, type Look, type PageText, type Shot, type Theme } from "@/lib/launch/types";
import { cn } from "@/lib/utils";

/** Choosing how the sales page looks: each design is shown as it really is, with this product's own words and pictures. */

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring", W = 390, H = 760;

/** The page itself, made small. It is only looked at: nothing in it can be pressed. */
function Mini({ l, p, wide }: { l: Parameters<typeof previewDoc>[0]; p: PageText; wide: number }) {
    return <span aria-hidden dir="ltr" className="block overflow-hidden rounded-lg border bg-white" style={{ width: wide, height: wide * H / W }}><iframe tabIndex={-1} title="" loading="lazy" sandbox="" srcDoc={previewDoc(l, p, true)} className="pointer-events-none block border-0" style={{ width: W, height: H, transform: `scale(${wide / W})`, transformOrigin: "top left" }} /></span>;
}
export function DesignPicker({ l, p, theme, set }: { l: Parameters<typeof previewDoc>[0]; p: PageText; theme: Theme | ""; set: (t: Theme) => void }) {
    /** The chosen one in sight when the row opens. */
    const row = useCallback((el: HTMLDivElement | null) => { const on = el?.querySelector<HTMLElement>("[aria-checked=true]"); if (el && on) el.scrollLeft += on.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - on.offsetWidth) / 2; }, []);
    return (
        <div ref={row} role="radiogroup" aria-label="تصميم الصفحة" className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-3 pt-1">
            {(Object.keys(THEMES) as Theme[]).map(k => (
                <button key={k} type="button" role="radio" aria-checked={theme === k} title={THEMES[k].note} onClick={() => set(k)} className={cn("w-[6.75rem] shrink-0 snap-start rounded-xl p-1 text-center", FOCUS, theme === k && "ring-2 ring-foreground")}>
                    <Mini l={{ ...l, theme: k }} p={p} wide={100} />
                    <span className="mt-1.5 flex items-center justify-center gap-1 text-sm font-semibold">{theme === k && <Check className="h-3.5 w-3.5" />}{THEMES[k].name}</span>
                </button>
            ))}
        </div>
    );
}
export function ColourPicker({ look, set }: { look: Look | ""; set: (k: Look) => void }) {
    return (
        <div role="radiogroup" aria-label="ألوان الصفحة" className="flex flex-wrap gap-2.5">
            {(Object.keys(LOOKS) as Look[]).map(k => <button key={k} type="button" role="radio" aria-checked={look === k} aria-label={LOOKS[k]} title={LOOKS[k]} onClick={() => set(k)} className={cn("grid h-10 w-10 grid-cols-2 overflow-hidden rounded-full border ring-offset-2 ring-offset-background", look === k && "ring-2 ring-foreground", FOCUS)}><span style={{ background: TINTS[k].base }} /><span className="grid"><span style={{ background: TINTS[k].buy }} /><span style={{ background: TINTS[k].pop }} /></span></button>)}
        </div>
    );
}
/** Both, for a launch whose page is written. */
export function Dress({ l, p, set }: { l: LaunchView; p: PageText; set: (x: { theme?: Theme; look?: Look }) => void }) {
    const [open, setOpen] = useState(false), theme = l.theme || "calm";
    return (
        <div className="space-y-3 rounded-xl border p-3">
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn("flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-1 text-start", FOCUS)}>
                <span><span className="font-semibold">تصميم «{THEMES[theme].name}»، {LOOKS[l.look]}</span>{open && <span className="block text-sm leading-6 text-muted-foreground">{THEMES[theme].note}</span>}</span>
                <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-primary">{open ? "تمام" : "غيّره"}<ChevronDown className={cn("h-4 w-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} /></span>
            </button>
            {open && <><DesignPicker l={l} p={p} theme={theme} set={k => set({ theme: k })} /><ColourPicker look={l.look} set={k => set({ look: k })} /></>}
        </div>
    );
}

const block = (a: string, b: string, draw: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="${a}"/><g fill="${b}">${draw}</g></svg>`)}`;
const drawn = (id: string, src: string): Shot => ({ id, kind: "photo", src, thumb: null, from: "", on: true });
/** Something to dress in the settings, where there is no product yet. */
const SAMPLE = {
    code: "X", look: "cream", voice: "she", price: null, shots: [
        drawn("a", block("#ffffff", "#b98d62", '<rect x="90" y="70" width="14" height="270"/><rect x="296" y="70" width="14" height="270"/><rect x="80" y="120" width="240" height="14"/><rect x="80" y="220" width="240" height="14"/><rect x="80" y="320" width="240" height="14"/><circle cx="140" cy="94" r="26"/><rect x="190" y="66" width="40" height="54" rx="6"/><rect x="250" y="80" width="34" height="40" rx="6"/><rect x="124" y="166" width="48" height="54" rx="8"/><circle cx="220" cy="194" r="26"/><rect x="120" y="262" width="160" height="58" rx="8"/>')),
        drawn("b", block("#e9e1d6", "#8d7259", '<rect x="60" y="250" width="280" height="18"/><rect x="110" y="170" width="60" height="80" rx="10"/><rect x="190" y="140" width="50" height="110" rx="10"/><circle cx="285" cy="215" r="35"/>')), drawn("c", block("#dfe5da", "#6e7f66", '<circle cx="200" cy="200" r="90"/><rect x="190" y="60" width="20" height="60"/>')),
    ],
} as unknown as LaunchView;
const WORDS: PageText = {
    title: "رف منظم", label: "رف منظم للمطبخ", hook: "كل حاجة في مكانها، والرخامة فاضية.", lead: "التوابل والبرطمانات على الرف، وإنتي بتطبخي وكله قدام عينك.", cta: "شوفي السعر واطلبي الرف", facts: ["3 أدوار", "معدن", "سهل التركيب"],
    scene: { title: "جنب البوتاجاز", text: "اللي بتستخدميه كل يوم قريب من إيدك." }, demo: { title: "", text: "" }, steps: [], captions: [], faq: [], order: { title: "اطلبي الرف", text: "املي الفورم اللي تحت." }, meta: "", about: "",
};
export const Sample = ({ look, theme, set }: { look: Look | ""; theme: Theme | ""; set: (t: Theme) => void }) => <DesignPicker l={{ ...SAMPLE, look: look || "cream" }} p={WORDS} theme={theme} set={set} />;
