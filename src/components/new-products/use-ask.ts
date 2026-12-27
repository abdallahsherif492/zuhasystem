"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Chat, ChatLine } from "@/lib/finder/talk";

/** The chats of «اسأل», through /api/new-products/ask. A question is answered in steps: the page asks for the next until it is done. */

type Reply = { chat?: Chat; chats?: ChatLine[]; error?: string };
const reach = (path: string, init?: RequestInit): Promise<Reply> => fetch(path, init).then(r => r.json()).catch(() => ({ error: "" }));
const PATH = "/api/new-products/ask";

export function useAsk(businessId: string) {
    const [chat, setChat] = useState<Chat | null>(null), [lines, setLines] = useState<ChatLine[]>([]), [sending, setSending] = useState(false);
    const open = useRef<string | null>(null);
    const post = useCallback((body: Record<string, unknown>) => reach(PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, ...body }) }), [businessId]);
    const list = useCallback(() => reach(`${PATH}?business_id=${businessId}`).then(r => { if (r.chats) setLines(r.chats); }), [businessId]);
    useEffect(() => { reach(`${PATH}?business_id=${businessId}`).then(r => { if (r.chats) setLines(r.chats); }); return () => { open.current = null; }; }, [businessId]);

    // While it works: one step after the other. A line that drops, or another tab at it: again in a moment.
    const working = chat?.working ? chat.id : null;
    useEffect(() => {
        if (!working) return;
        let gone = false, last = "";
        (async () => {
            while (!gone) {
                const r = await post({ action: "go", id: working });
                if (gone || open.current !== working) return;
                if (r.chat) { setChat(r.chat); if (!r.chat.working) { void list(); return; } }
                else if (r.error) { toast.error(r.error); setChat(c => c && { ...c, working: false }); return; }
                if (!r.chat || r.chat.at === last) await new Promise(ok => setTimeout(ok, 2500));
                last = r.chat?.at || last;
            }
        })();
        return () => { gone = true; };
    }, [working, post, list]);

    const send = async (text: string): Promise<boolean> => {
        setSending(true);
        const r = await post({ action: "ask", text, ...(chat ? { id: chat.id } : {}) });
        setSending(false);
        if (!r.chat) { toast.error(r.error || "النت قطع قبل ما السؤال يوصل. جرّب تاني."); return false; }
        open.current = r.chat.id; setChat(r.chat);
        return true;
    };
    const show = async (id: string) => {
        const r = await reach(`${PATH}?business_id=${businessId}&id=${id}`);
        if (r.chat) { open.current = id; setChat(r.chat); } else toast.error(r.error || "ماتفتحتش، جرّب تاني.");
    };
    return {
        chat, lines, sending, send, show,
        fresh: () => { open.current = null; setChat(null); void list(); },
        stop: async () => { if (!chat) return; const r = await post({ action: "stop", id: chat.id }); if (r.chat) setChat(r.chat); },
        remove: async (id: string) => { setLines(l => l.filter(x => x.id !== id)); const r = await post({ action: "remove", id }); if (r.error !== undefined) { toast.error(r.error || "ماتمسحتش، جرّب تاني."); void list(); } },
        /** Saves a supplier's post as a product being tried. */
        take: async (item: string): Promise<boolean> => { if (!chat) return false; const r = await post({ action: "try", id: chat.id, item }); if (!r.chat) { toast.error(r.error || "ماتحفظش، جرّب تاني."); return false; } setChat(r.chat); return true; },
    };
}
