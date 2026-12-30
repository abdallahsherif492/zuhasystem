import { GOVERNS, governOf } from "./governs";
import type { AdPlan, Aim, Audience, Goal, Like, Spots, Via } from "./types";

/** What was chosen for a campaign, made whole: whatever a browser, a chat or an old copy sent. Pure. */
export const KINDS: Audience[] = ["class", "broad", "auto", "shoppers", "home", "brides", "mothers", "alike", "again", "own"];
export const audienceIn = (v: unknown, or: Audience): Audience => KINDS.find(k => k === v) || or;
/** 20 100 035 4568, however it was typed; empty when it is no number. */
export function phoneOf(v: unknown): string {
    const d = String(v ?? "").replace(/[٠-٩]/g, x => String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).replace(/\D/g, "").replace(/^00/, ""), n = /^01[0125]\d{8}$/.test(d) ? `2${d}` : /^1[0125]\d{8}$/.test(d) ? `20${d}` : d;
    return n.length >= 10 && n.length <= 15 ? n : "";
}
export const phoneSay = (n: string) => n.replace(/^20(?=1[0125]\d{8}$)/, "0");
/** What the choosing of people works on: a launch's plan, or the shop's own beginning. */
export type Aimed = Pick<AdPlan, "audience" | "ages"> & Choices;
export type Choices = Aim & { goal?: Goal; via?: Via; number?: string };
const LIKE = (v: unknown): Like[] => (Array.isArray(v) ? v : []).flatMap((x): Like[] => /^\d{6,20}$/.test(String((x as Like)?.id)) ? [{ id: String((x as Like).id), name: String((x as Like).name || "").trim().slice(0, 80) }] : []).filter((x, i, all) => all.findIndex(y => y.id === x.id) === i).slice(0, 12);
/** Only what was sent is changed; what says nothing new is left out, so an old plan stays as it was. */
export function chosen(now: Choices, p: Record<string, unknown>): Choices {
    const o: Choices = { gender: now.gender, no: now.no, land: now.land, likes: now.likes, fresh: now.fresh, spots: now.spots, ios: now.ios, goal: now.goal, via: now.via, number: now.number };
    if (p.gender === "all" || p.gender === "she" || p.gender === "he") o.gender = p.gender;
    if (Array.isArray(p.no)) { const k = [...new Set(p.no.map(String))].filter(x => governOf(x)); o.no = k.length < GOVERNS.length ? k : o.no; }
    if (typeof p.land === "boolean") o.land = p.land; if (typeof p.fresh === "boolean") o.fresh = p.fresh; if (typeof p.ios === "boolean") o.ios = p.ios;
    if (Array.isArray(p.likes)) o.likes = LIKE(p.likes);
    if ((["auto", "reels", "facebook", "instagram"] as Spots[]).includes(p.spots as Spots)) o.spots = p.spots as Spots;
    if (p.goal === "site" || p.goal === "chat") o.goal = p.goal;
    if ((["all", "meta", "whatsapp"] as Via[]).includes(p.via as Via)) o.via = p.via as Via;
    if (p.number !== undefined) o.number = phoneOf(p.number);
    return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && v !== false && v !== "" && !(Array.isArray(v) && !v.length) && !(k === "gender" && v === "all") && !(k === "spots" && v === "auto") && !(k === "goal" && v === "site"))) as Choices;
}
const whole = (v: unknown, least: number, most: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= least && n <= most ? n : null; };
export function planned(now: AdPlan, p: Partial<Record<keyof AdPlan, unknown>>): AdPlan {
    const a = p.ages as number[] | undefined, from = whole(a?.[0], 18, 63), to = whole(a?.[1], 20, 65);
    return {
        ...chosen(now, p), texts: now.texts, ...(now.wrote ? { wrote: now.wrote } : {}), daily: Math.max(60, whole(p.daily, 1, 5000) ?? now.daily), start: p.start === "now" || p.start === "morning" ? p.start : now.start,
        audience: audienceIn(p.audience, now.audience), ages: from && to && to - from >= 2 ? [from, to] : now.ages,
    };
}
