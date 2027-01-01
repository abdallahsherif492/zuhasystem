"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ArrowUp, Check, ChevronDown, ImagePlus, Loader2, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ClaudeChange, ClaudeState } from "@/lib/ai/claude";
import { CLAUDE_MODELS, claudeModel, FREE_MODELS, TALKERS } from "@/lib/ai/models";
import type { AskSettings } from "@/lib/finder/ask-settings";
import { cn } from "@/lib/utils";

/** The picture as it is sent: at most 900 across, so that a phone's photo goes up in a moment. */
async function shrink(file: File): Promise<string | null> {
    try {
        const b = await createImageBitmap(file, { imageOrientation: "from-image" }), k = Math.min(1, 900 / Math.max(b.width, b.height)), c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
        const g = c.getContext("2d")!;
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height);
        return c.toDataURL("image/jpeg", 0.85);
    } catch { return null; }
}
const DEPTH: { key: AskSettings["effort"]; name: string; note: string }[] = [{ key: "high", name: "عميق", note: "الأدق، وأبطأ شوية" }, { key: "medium", name: "متوسط", note: "" }, { key: "low", name: "سريع", note: "للأسئلة البسيطة" }];
export const depthName = (k: AskSettings["effort"]) => DEPTH.find(d => d.key === k)!.name;

/** Claude in the same list, once its owner has put a key. */
export interface ByClaude { claude?: ClaudeState | null; setClaude?: (x: ClaudeChange) => Promise<ClaudeState | null> }
/** Which model goes first, and how long it thinks. */
export function ModelPick({ settings, save, claude, setClaude, className }: { settings: AskSettings; save: (s: AskSettings) => Promise<boolean>; className?: string } & ByClaude) {
    const paid = !!claude?.on && claude.chat && claude.spent < claude.cap ? claudeModel(claude.model) : undefined;
    const row = "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";
    return (
        <Popover>
            <PopoverTrigger className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", className)}>
                <bdi>{paid ? `Claude ${paid.label}` : FREE_MODELS.find(m => m.id === settings.model)?.label}</bdi><span className="hidden sm:inline">{depthName(settings.effort)}</span><ChevronDown className="h-3.5 w-3.5" />
            </PopoverTrigger>
            <PopoverContent dir="rtl" align="end" className="w-72 p-2">
                {claude?.key && setClaude && <>
                    <p className="px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">كلود، بمفتاحك</p>
                    {CLAUDE_MODELS.map(m => <button key={m.id} type="button" className={row} aria-pressed={m === paid} onClick={() => { if (m !== paid) void setClaude({ model: m.id, chat: true, on: true }); }}><bdi className="flex-1">{m.label}</bdi>{m === paid && <Check className="h-4 w-4 text-primary" />}</button>)}
                </>}
                <p className={cn("px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground", claude?.key && setClaude && "mt-1 border-t pt-2.5")}>{claude?.key && setClaude ? "المجاني" : "بيبدأ بمين. لو زحمة أو واقع، اللي بعده بيرد."}</p>
                {TALKERS.map(m => <button key={m.id} type="button" className={row} aria-pressed={!paid && m.id === settings.model} onClick={() => { if (paid && setClaude) void setClaude({ chat: false }); void save({ ...settings, model: m.id }); }}><bdi className="flex-1">{m.label}</bdi>{!paid && m.id === settings.model && <Check className="h-4 w-4 text-primary" />}</button>)}
                <p className="mt-1 border-t px-2.5 pb-1 pt-2.5 text-xs text-muted-foreground">التفكير</p>
                {DEPTH.map(d => <button key={d.key} type="button" className={row} aria-pressed={d.key === settings.effort} onClick={() => void save({ ...settings, effort: d.key })}><span className="flex-1">{d.name}{d.note && <span className="text-muted-foreground"> {d.note}</span>}</span>{d.key === settings.effort && <Check className="h-4 w-4 text-primary" />}</button>)}
            </PopoverContent>
        </Popover>
    );
}

export function Composer({ send, busy, working, stop, settings, save, claude, setClaude, autoFocus, placeholder, start = "" }: ByClaude & {
    send: (text: string, picture: string | null) => Promise<boolean>; busy: boolean; working?: boolean; stop?: () => Promise<boolean>; settings: AskSettings | null; save: (s: AskSettings) => Promise<boolean>; autoFocus?: boolean; placeholder: string; /** What the box begins with. */ start?: string;
}) {
    const [text, setText] = useState(start), [picture, setPicture] = useState<string | null>(null), [over, setOver] = useState(false), file = useRef<HTMLInputElement>(null), box = useRef<HTMLTextAreaElement>(null);
    const ready = (text.trim().length > 1 || !!picture) && !busy && !working;
    const add = async (f: File | undefined | null) => { if (!f) return; const p = f.type.startsWith("image/") ? await shrink(f) : null; if (p) { setPicture(p); box.current?.focus(); } else toast.error("الملف ده مش صورة. ابعت JPG أو PNG."); };
    const go = async () => { if (!ready) return; const t = text.trim(), p = picture; setText(""); setPicture(null); if (!await send(t, p)) { setText(t); setPicture(p); } };
    const paste = (e: ClipboardEvent) => { const f = [...e.clipboardData.files].find(x => x.type.startsWith("image/")); if (f) { e.preventDefault(); void add(f); } };
    const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files[0]); };
    const round = "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";
    return (
        <form onSubmit={e => { e.preventDefault(); void go(); }} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
            className={cn("rounded-3xl border bg-card shadow-[0_2px_16px_-6px_rgb(15_23_42/0.12)] transition-colors focus-within:border-foreground/25 dark:bg-muted", over && "border-primary bg-accent")}>
            {picture && (
                <div className="px-4 pt-4">
                    <span className="relative inline-block">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={picture} alt="الصورة اللي هتتبعت" className="h-20 w-20 rounded-xl border bg-white object-cover" />
                        <button type="button" aria-label="شيل الصورة" onClick={() => setPicture(null)} className="absolute -end-2.5 -top-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-foreground text-background outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-4 w-4" /></button>
                    </span>
                </div>
            )}
            <textarea ref={box} value={text} onChange={e => setText(e.target.value)} onPaste={paste} rows={1} maxLength={2000} autoFocus={autoFocus} aria-label="اكتب طلبك" placeholder={over ? "سيب الصورة هنا" : placeholder}
                onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }}
                className="field-sizing-content block max-h-64 min-h-14 w-full resize-none bg-transparent px-5 pb-1 pt-4 text-base leading-7 outline-none placeholder:text-muted-foreground" />
            <div className="flex items-center gap-1 px-2.5 pb-2.5">
                <input ref={file} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden onChange={e => { void add(e.target.files?.[0]); e.target.value = ""; }} />
                <button type="button" onClick={() => file.current?.click()} aria-label="ضيف صورة منتج" title="ضيف صورة منتج" className={cn(round, "text-muted-foreground hover:bg-muted hover:text-foreground dark:hover:bg-background/40")}><ImagePlus className="h-5 w-5" /></button>
                {settings && <ModelPick settings={settings} save={save} claude={claude} setClaude={setClaude} className="ms-auto" />}
                {working && stop ? <button type="button" onClick={() => void stop()} aria-label="وقّف" className={cn(round, "ms-1 bg-foreground text-background hover:bg-foreground/85")}><Square className="h-3.5 w-3.5 fill-current" /></button>
                    : <button type="submit" disabled={!ready} aria-label="ابعت" className={cn(round, "ms-1 bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground dark:disabled:bg-background/40", !settings && "ms-auto")}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowUp className="h-5 w-5" />}</button>}
            </div>
        </form>
    );
}
