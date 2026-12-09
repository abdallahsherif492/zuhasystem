"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, Paperclip, SendHorizontal, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { teamName } from "@/lib/team-names";
import { fileProblem, uploadMedia } from "@/lib/requests/media";
import type { RequestMedia, RequestMessage } from "@/lib/requests/shared";
import { MediaStrip } from "@/components/requests/media-strip";

const when = (iso: string) => new Date(iso).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The conversation on a request between the team and the owner, with what happened in between. */
export function RequestThread({ businessId, requestId, me, owners, messages, signed, onSent }: {
    businessId: string; requestId: string; me: string; owners: Set<string>;
    messages: RequestMessage[]; signed: Map<string, string>; onSent: (m: RequestMessage) => void;
}) {
    const [text, setText] = useState("");
    const [files, setFiles] = useState<File[]>([]);
    const [busy, setBusy] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const box = useRef<HTMLDivElement>(null);
    // The newest at the bottom, inside the box (the page itself does not move).
    useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [messages.length]);

    const send = async () => {
        const body = text.trim();
        if (!body && !files.length) return;
        setBusy(true);
        try {
            const media: RequestMedia[] = [];
            for (const f of files) media.push(await uploadMedia(businessId, requestId, f));
            const { data, error } = await supabase.from("order_request_messages")
                .insert({ business_id: businessId, request_id: requestId, author: me, kind: "message", body: body || null, media })
                .select("*").single();
            if (error) throw new Error(error.message);
            onSent(data as RequestMessage);
            setText(""); setFiles([]);
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "الرسالة ماتبعتتش.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <section aria-label="المحادثة على الطلب" className="flex min-h-0 flex-col rounded-xl border bg-muted/20">
            <div ref={box} className="max-h-[48dvh] min-h-[160px] space-y-3 overflow-y-auto p-3">
                {!messages.length && <p className="py-6 text-center text-sm text-muted-foreground">مفيش رسايل لسه. اسأل أو وضّح أي حاجة هنا.</p>}
                {messages.map(m => {
                    if (m.kind === "event") {
                        return (
                            <div key={m.id} className="mx-auto max-w-md rounded-lg bg-background px-3 py-2 text-center text-xs text-muted-foreground shadow-sm">
                                <p className="whitespace-pre-line text-foreground">{m.body}</p>
                                <p className="mt-1">{teamName(m.author)} · {when(m.created_at)}</p>
                            </div>
                        );
                    }
                    const mine = m.author.toLowerCase() === me;
                    const owner = owners.has(m.author.toLowerCase());
                    return (
                        <div key={m.id} className={cn("flex", mine ? "justify-start" : "justify-end")}>
                            <div className={cn("max-w-[85%] space-y-1.5 rounded-2xl px-3 py-2 text-sm shadow-sm",
                                mine ? "rounded-ss-sm bg-primary text-primary-foreground" : "rounded-se-sm bg-background")}>
                                {!mine && <p className="text-xs font-semibold opacity-80">{teamName(m.author)}{owner ? " · الأونر" : ""}</p>}
                                {m.body && <p className="whitespace-pre-line">{m.body}</p>}
                                {!!m.media?.length && <MediaStrip media={m.media} businessId={businessId} signed={signed} size={64} />}
                                <p className={cn("text-[10px]", mine ? "opacity-75" : "text-muted-foreground")}>{when(m.created_at)}</p>
                            </div>
                        </div>
                    );
                })}
            </div>
            <div className="space-y-2 border-t bg-background p-2">
                {files.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                        {files.map((f, i) => (
                            <span key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
                                {f.type.startsWith("video/") ? "🎬" : "📷"} {f.name.slice(0, 18)}
                                <button type="button" onClick={() => setFiles(prev => prev.filter((_, j) => j !== i))} aria-label="شيل"><X className="h-3 w-3" /></button>
                            </span>
                        ))}
                    </div>
                )}
                <div className="flex items-end gap-2">
                    <Button type="button" size="icon" variant="ghost" onClick={() => input.current?.click()} aria-label="ضيف صورة أو فيديو" disabled={busy}>
                        <Paperclip className="h-4 w-4" />
                    </Button>
                    <input ref={input} type="file" accept="image/*,video/*" multiple hidden
                        onChange={e => {
                            const ok = Array.from(e.target.files || []).filter(f => { const p = fileProblem(f); if (p) toast.error(p); return !p; });
                            setFiles(prev => [...prev, ...ok].slice(0, 6));
                            e.target.value = "";
                        }} />
                    <Textarea value={text} onChange={e => setText(e.target.value)} rows={1} placeholder="اكتب رسالة…"
                        onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
                        className="max-h-40 min-h-10 flex-1 resize-none" />
                    <Button type="button" size="icon" onClick={send} disabled={busy || (!text.trim() && !files.length)} aria-label="ابعت">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <SendHorizontal className="h-4 w-4 rtl:rotate-180" />}
                    </Button>
                </div>
            </div>
        </section>
    );
}
