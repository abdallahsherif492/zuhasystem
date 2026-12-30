"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import type { Brain } from "@/lib/ads/brain";
import { autopilotOf, type Autopilot, type MoveKind } from "@/lib/ads/moves";
import type { MetaStatus } from "@/components/ads/meta-connection";

/**
 * What the Ads page shows and does: the latest report (ads_reports), the
 * autopilot's settings and the changes made (20261228), read as the signed-in
 * member; every change goes through /api/meta-ads/*, where the server checks
 * who is asking and what the report really says.
 */

export interface Action {
    id: string; at: string; campaign_id: string; campaign_name: string | null;
    kind: MoveKind | "start" | "ad_off" | "ad_on" | "undo" | "outside"; /** The one ad that was stopped or started. */ ad?: string | null; mode: "auto" | "approved" | "outside"; by_email: string | null;
    from_budget: number | null; to_budget: number | null; undone_at: string | null;
}
export interface AdsData {
    report: Brain;
    /** The day the report was made on. */
    day: string; madeAt: string;
    settings: Autopilot;
    /** Why the autopilot changed nothing on its last run (autopilot.ts, State.held). */
    held: string | null;
    /** It has changed something by itself since the report. */
    acted: boolean;
    actions: Action[];
    couriers: { id: string; name: string }[];
    /** May change budgets and settings. */
    manager: boolean;
}
export type Busy = null | "refresh" | "all" | "settings" | `move:${string}` | `undo:${string}` | `aside:${string}`;
export interface AdsActs {
    busy: Busy;
    refresh: () => Promise<void>;
    apply: (campaigns: string[]) => Promise<void>;
    undo: (action: string) => Promise<void>;
    aside: (campaign: string, until: "week" | "always" | "back") => Promise<void>;
    save: (settings: Partial<Autopilot>) => Promise<boolean>;
}

const post = async (path: string, body: unknown): Promise<Record<string, unknown> & { error?: string }> =>
    fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(r => r.json()).catch(() => ({ error: "الطلب وقف قبل ما يخلص. جرّب تاني." }));

export function useAds(businessId: string) {
    const [status, setStatus] = useState<MetaStatus | null>(null);
    const [data, setData] = useState<Omit<AdsData, "manager"> | null>(null);
    const [phase, setPhase] = useState<"loading" | "ready" | "failed" | "missing">("loading");
    const [busy, setBusy] = useState<Busy>(null);
    /** When the page was last read: what "today" and "put aside until" are judged by. */
    const [now, setNow] = useState(() => Date.now());

    const load = useCallback(async () => {
        const [report, auto, actions, couriers] = await Promise.all([
            supabase.from("ads_reports").select("day, made_at, report").eq("business_id", businessId).order("day", { ascending: false }).limit(1).maybeSingle(),
            supabase.from("ads_autopilot").select("settings, held").eq("business_id", businessId).maybeSingle(),
            supabase.from("ads_actions").select("id, at, campaign_id, campaign_name, kind, mode, by_email, from_budget, to_budget, undone_at, ad:why->>ad").eq("business_id", businessId).order("at", { ascending: false }).limit(120),
            supabase.from("shipping_companies").select("id, name").eq("business_id", businessId).order("name"),
        ]);
        const error = report.error || auto.error || actions.error;
        if (error) { console.error("ads page", error); setPhase(/schema cache|does not exist/i.test(error.message) ? "missing" : "failed"); return; }
        setNow(Date.now());
        const done = (actions.data || []) as Action[], madeAt = report.data?.made_at as string | undefined;
        setData(report.data ? {
            report: report.data.report as Brain, day: report.data.day as string, madeAt: madeAt!,
            settings: autopilotOf(auto.data?.settings as Partial<Autopilot> | null), held: auto.data?.held ?? null,
            acted: done.some(a => a.mode === "auto" && a.at >= madeAt!), actions: done, couriers: (couriers.data || []) as AdsData["couriers"],
        } : null);
        setPhase("ready");
    }, [businessId]);

    const loadStatus = useCallback(async () => {
        const r = await fetch(`/api/meta-ads?business_id=${businessId}`).then(x => x.json()).catch(() => null);
        setStatus(r || { connected: false });
    }, [businessId]);
    useEffect(() => { load(); loadStatus(); }, [load, loadStatus]);

    /** Sends one thing at a time, says what happened, then reads the page again. */
    const act = useCallback(async (name: Exclude<Busy, null>, path: string, body: Record<string, unknown>, done: string | ((r: Record<string, unknown>) => void)) => {
        setBusy(name);
        try {
            const r = await post(path, { business_id: businessId, ...body });
            if (r.error) { toast.error(String(r.error)); return false; }
            if (typeof done === "string") toast.success(done); else done(r);
            await load();
            return true;
        } finally { setBusy(null); }
    }, [businessId, load]);

    const acts: AdsActs = {
        busy,
        refresh: async () => { if (await act("refresh", "/api/meta-ads/report", {}, "الأرقام اتحدّثت")) loadStatus(); },
        apply: async campaigns => {
            await act(campaigns.length === 1 ? `move:${campaigns[0]}` : "all", "/api/meta-ads/moves", { apply: campaigns }, r => {
                const list = (r.done || []) as { ok: boolean; error?: string }[], ok = list.filter(x => x.ok).length, bad = list.filter(x => !x.ok);
                if (ok) toast.success(ok === 1 ? "التعديل اتنفّذ على ميتا" : `${ok} تعديل اتنفّذوا على ميتا`);
                if (bad.length) toast.error(bad.length === 1 ? bad[0].error || "ميتا رفضت التعديل." : `${bad.length} تعديل ما اتنفّذوش: ${[...new Set(bad.map(x => x.error))].join(" ")}`, { duration: 10000 });
            });
        },
        undo: async action => { await act(`undo:${action}`, "/api/meta-ads/moves", { undo: action }, "رجع زي ما كان، ومحدش هيلمسه أسبوع"); },
        aside: async (campaign, until) => { await act(`aside:${campaign}`, "/api/meta-ads/moves", { aside: campaign, until }, until === "week" ? "تمام، متساب أسبوع" : until === "always" ? "تمام، محدش هيلمسه" : "رجع تحت المتابعة"); },
        save: settings => act("settings", "/api/meta-ads/autopilot", { settings }, "الإعدادات اتحفظت"),
    };
    return { status, data: data ? { ...data, manager: !!status?.manager } : null, phase, acts, now, reload: () => { load(); loadStatus(); } };
}
