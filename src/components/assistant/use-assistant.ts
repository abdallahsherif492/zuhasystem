"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { ClaudeChange, ClaudeState } from "@/lib/ai/claude";
import type { AskSettings, Places } from "@/lib/finder/ask-settings";
import type { Chat, ChatLine } from "@/lib/finder/talk";

/** The chats and the settings of «مساعد البحث», through /api/new-products/ask. A question is answered in steps: the page asks for the next until it is done. */

type Reply = { chat?: Chat; chats?: ChatLine[]; settings?: AskSettings; claude?: ClaudeState | null; places?: Places; today?: AdsToday | null; note?: string; ok?: boolean; error?: string };
export interface AdsToday { day: string; old: boolean; lines: { of: string; say: string; tone: "good" | "warn" | "bad" }[]; more: number }
const LOST = "النت قطع قبل ما الطلب يخلص. جرّب تاني.";
const reach = (path: string, init?: RequestInit): Promise<Reply> => fetch(path, init).then(r => r.json()).catch(() => ({ error: LOST }));
const PATH = "/api/new-products/ask", wait = (ms: number) => new Promise(ok => setTimeout(ok, ms));
const address = (id: string | null) => { const u = new URL(window.location.href); if (id) u.searchParams.set("c", id); else u.searchParams.delete("c"); window.history.replaceState(null, "", u); };

export function useAssistant(businessId: string) {
    const [chat, setChat] = useState<Chat | null>(null), [lines, setLines] = useState<ChatLine[] | null>(null), [settings, setSettings] = useState<AskSettings | null>(null), [claude, setClaude] = useState<ClaudeState | null>(null), [problem, setProblem] = useState<string | null>(null);
    /** What was just sent, on the page before the server has it. */
    const [sending, setSending] = useState<{ text: string; picture: string | null } | null>(null), [opening, setOpening] = useState<string | null>(null);
    const open = useRef<string | null>(null);
    const post = useCallback((body: Record<string, unknown>) => reach(PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, ...body }) }), [businessId]);
    const show = useCallback(async (id: string) => {
        open.current = id; setOpening(id);
        const r = await reach(`${PATH}?business_id=${businessId}&id=${id}`);
        if (open.current !== id) return;
        setOpening(null);
        if (r.chat) { setChat(r.chat); address(id); } else { open.current = null; setChat(null); address(null); toast.error(r.error || LOST); }
    }, [businessId]);
    const list = useCallback(async () => {
        const r = await reach(`${PATH}?business_id=${businessId}`);
        if (r.chats) { setLines(r.chats); if (r.settings) setSettings(r.settings); setClaude(r.claude ?? null); setProblem(null); } else setProblem(r.error || LOST);
    }, [businessId]);
    useEffect(() => {
        const id = new URLSearchParams(window.location.search).get("c");
        void (async () => { await list(); if (id) await show(id); })();
        return () => { open.current = null; };
    }, [list, show]);

    // While it works: one step after the other. Another tab at it, or every free model busy: again in a moment.
    const working = chat?.working ? chat.id : null;
    useEffect(() => {
        if (!working) return;
        let gone = false, last = "", busy = 0, lost = 0;
        void (async () => {
            while (!gone) {
                const r = await post({ action: "go", id: working });
                if (gone || open.current !== working) return;
                if (r.chat) { lost = 0; setChat(r.chat); if (!r.chat.working) { void list(); return; } }
                else if (r.error !== LOST || ++lost > 4) { toast.error(r.error || LOST); setChat(c => c && { ...c, working: false }); return; }
                const waits = r.chat?.turns.at(-1)?.waits || 0;
                if (waits > busy) await wait(7000); else if (!r.chat || r.chat.at === last) await wait(2500);
                busy = waits; last = r.chat?.at || last;
            }
        })();
        return () => { gone = true; };
    }, [working, post, list]);

    const begin = async (text: string, picture: string | null, body: Record<string, unknown>): Promise<boolean> => {
        setSending({ text, picture });
        const r = await post(body);
        setSending(null);
        if (!r.chat) { toast.error(r.error || LOST); return false; }
        const fresh = open.current !== r.chat.id;
        open.current = r.chat.id; setChat(r.chat); address(r.chat.id);
        if (fresh) void list();
        return true;
    };
    const on = async (body: Record<string, unknown>): Promise<boolean> => { if (!chat) return false; const r = await post({ id: chat.id, ...body }); if (!r.chat) { toast.error(r.error || LOST); return false; } if (open.current === r.chat.id) setChat(r.chat); return true; };
    const line = async (id: string, change: (l: ChatLine[]) => ChatLine[], body: Record<string, unknown>) => { setLines(l => l && change(l)); const r = await post({ id, ...body }); if (r.error) { toast.error(r.error); void list(); } };
    const fresh = () => { open.current = null; setChat(null); setOpening(null); address(null); };
    return {
        chat, lines, settings, claude, sending, opening, problem, show, fresh, again: list,
        send: (text: string, picture: string | null) => begin(text, picture, { action: "ask", text, ...(picture ? { picture } : {}), ...(chat ? { id: chat.id } : {}) }),
        /** The last question once more, as it was or written better. */
        retry: async (text?: string) => { if (!chat) return false; const t = chat.turns.at(-1)!; setChat({ ...chat, turns: chat.turns.slice(0, -1) }); const ok = await begin(text || t.ask, t.picture || null, { action: "again", id: chat.id, ...(text ? { text } : {}) }); if (!ok) setChat(chat); return ok; },
        stop: () => on({ action: "stop" }), media: (item: string) => on({ action: "media", item }), /** Saves a supplier's post as a product being tried. */ take: (item: string) => on({ action: "try", item }),
        /** A press on a card of the ads: one change, all of them, or one put back. */
        ads: (at: string, item: string) => on({ action: "ads", at, item }),
        /** The ads' first things today, for the empty chat. */
        today: async (): Promise<AdsToday | null> => (await reach(`${PATH}?business_id=${businessId}&today=1`)).today || null,
        /** Meta's numbers read again, and the day's report made of them. */
        numbers: async (): Promise<boolean> => { const r = await reach("/api/meta-ads/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId }) }); if (r.error) toast.error(r.error); return !r.error; },
        rename: (id: string, text: string) => { if (chat?.id === id) setChat({ ...chat, title: text }); return line(id, l => l.map(x => x.id === id ? { ...x, title: text } : x), { action: "name", text }); },
        pin: (id: string, up: boolean) => line(id, l => l.map(x => x.id === id ? { ...x, pinned: up } : x), { action: "pin", on: up }),
        remove: (id: string) => { if (open.current === id) fresh(); return line(id, l => l.filter(x => x.id !== id), { action: "remove" }); },
        save: async (next: AskSettings): Promise<boolean> => { const was = settings; setSettings(next); const r = await post({ action: "settings", settings: next }); if (!r.settings) { setSettings(was); toast.error(r.error || LOST); return false; } setSettings(r.settings); return true; },
        /** Claude on the owner's key: what was changed is saved at once. */
        setClaude: async (change: ClaudeChange): Promise<ClaudeState | null> => { const r = await post({ action: "claude", claude: change }); if (!r.claude) { toast.error(r.error || LOST); return null; } setClaude(r.claude); return r.claude; },
        places: async (): Promise<Places | null> => { const r = await reach(`${PATH}?business_id=${businessId}&places=1`); if (!r.places) toast.error(r.error || LOST); return r.places || null; },
        shop: async (site: string, remove = false): Promise<Places | null> => { const r = await post({ action: "shop", site, remove }); if (!r.places) toast.error(r.error || LOST); else if (r.note) toast.message(r.note); return r.places || null; },
        channel: async (body: { username: string; vendor?: string; enabled?: boolean; remove?: boolean }): Promise<boolean> => { const r = await reach("/api/new-products", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business_id: businessId, action: "channel", ...body }) }); if (r.error) toast.error(r.error); return !r.error; },
    };
}
export type AssistantState = ReturnType<typeof useAssistant>;
