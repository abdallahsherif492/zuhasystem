import { admin } from "@/lib/whatsapp/server";
import { askClaude, claudeNow, restClaude } from "./claude";
import { isFree, modelOf } from "./models";

/**
 * Calls to the AI through OpenRouter (an OpenAI-style chat API in front of
 * many models). The key is OPENROUTER_API_KEY, on the server only. Free models
 * only (models.ts): a paid one, or anything else that costs, is never called.
 *
 * A failure never throws into the caller's work: chat() returns null and the
 * caller carries on the way it did before the AI (the moderator takes it).
 */

export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export interface ChatMessage {
    role: "system" | "user" | "assistant" | "tool";
    content: string | null;
    tool_calls?: ToolCall[];
    tool_call_id?: string;
    /** The model's reasoning, given back with its tool calls (OpenRouter keeps the thread). */
    reasoning_details?: unknown;
}
export interface ToolDef { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }

export interface ChatResult { message: ChatMessage; inputTokens: number; outputTokens: number; cost: number; model: string }

export const aiConfigured = () => !!process.env.OPENROUTER_API_KEY;

export async function chat(opts: {
    model: string; messages: ChatMessage[]; tools?: ToolDef[]; json?: boolean; maxTokens?: number; timeoutMs?: number; temperature?: number;
    /** Pictures (links or data: URLs) the last message is about. */
    images?: string[];
    /** The exact shape of the answer (a JSON schema); the model cannot answer otherwise. */
    schema?: Record<string, unknown>;
    /** How long it may think before answering; "none" for the ones that answer at once. */
    reasoning?: "none" | "minimal" | "low" | "medium" | "high" | /** At most so many words of it. */ number;
    /** It has to use one of the tools, not talk beside them. */
    must?: boolean;
}): Promise<ChatResult | { error: string }> {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) return { error: "OPENROUTER_API_KEY مش متسجل على السيرفر" };
    if (!isFree(opts.model)) return { error: `${opts.model}: موديل بفلوس، والسيستم بيستخدم المجاني بس` };
    try {
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${key}`,
                "Content-Type": "application/json",
                "HTTP-Referer": "https://www.e-commerx.com",
                "X-Title": "e-commerx",
            },
            body: JSON.stringify({
                model: opts.model,
                messages: opts.images?.length ? opts.messages.map((m, i) => i < opts.messages.length - 1 ? m
                    : { ...m, content: [{ type: "text", text: m.content || "" }, ...opts.images!.map(url => ({ type: "image_url", image_url: { url } }))] }) : opts.messages,
                ...(opts.tools?.length ? { tools: opts.tools, ...(opts.must ? { tool_choice: "required" } : {}) } : {}),
                ...(opts.schema ? { response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: opts.schema } } }
                    : opts.json ? { response_format: { type: "json_object" } } : {}),
                ...(opts.reasoning ? { reasoning: typeof opts.reasoning === "number" ? { max_tokens: opts.reasoning } : opts.reasoning !== "none" ? { effort: opts.reasoning } : modelOf(opts.model)?.thinks ? { effort: "low" } : { enabled: false } } : {}),
                max_tokens: opts.maxTokens ?? 800,
                temperature: opts.temperature ?? 0.3,
                usage: { include: true },
            }),
            signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
        });
        const body = await res.json().catch(() => null) as {
            choices?: { message?: ChatMessage }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number }; model?: string; error?: { message?: string; code?: number; metadata?: { raw?: string } };
        } | null;
        if (!res.ok || !body?.choices?.[0]?.message) return { error: [body?.error?.code || res.status, body?.error?.message, String(body?.error?.metadata?.raw || "").slice(0, 160)].filter(Boolean).join(" ") };
        return {
            message: body.choices[0].message,
            inputTokens: body.usage?.prompt_tokens || 0,
            outputTokens: body.usage?.completion_tokens || 0,
            cost: Number(body.usage?.cost) || 0,
            model: body.model || opts.model,
        };
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

/** The day's free requests are used up; they come back at midnight UTC. */
export const DAY_DONE = /free-models-per-day|\b402\b|insufficient|afford/i;
/** Which models did not answer a moment ago, and until when they are left alone: one that is gone (404) for longer than one that is busy. With pictures apart: one can be blind for a day and still talk. */
const resting = new Map<string, number>();
/** How many times in a row a model was too busy to look at pictures. The one free model that mostly can turns many away for a few seconds and answers the next: each refusal doubles its rest, from eight seconds. */
const refused = new Map<string, number>();
/** All free models together get 20 questions a minute, and one that failed counts too. What talks with the owner goes first, then what reads words, then what looks at pictures. */
const A_MINUTE = { talk: 19, read: 15, see: 9, /** The two searches a day, with nobody waiting. */ calm: 14 };
let sent: number[] = [], hold = 0, seeing = 0;
/** How long until one of these models can be asked about pictures again: 0 when now. */
export const blindFor = (models: string[]) => {
    if (claudeNow()) return 0;
    const now = Date.now(), lately = sent.filter(t => t > now - 60_000);
    return Math.max(0, hold - now, Math.min(...models.map(m => resting.get(`${m}+`) || 0)) - now, lately.length < A_MINUTE.calm ? 0 : lately[lately.length - A_MINUTE.calm] + 60_000 - now);
};
const pause = (ms: number) => new Promise(ok => setTimeout(ok, ms));
async function turn(share: number, end: number): Promise<boolean> {
    for (;;) {
        const now = Date.now();
        sent = sent.filter(t => t > now - 60_000);
        const wait = Math.max(hold - now, sent.length < share ? 0 : sent[sent.length - share] + 60_000 - now);
        if (wait <= 0) { sent.push(now); return true; }
        if (now + wait > end - 3000) return false;
        await pause(Math.min(wait, 1500) + Math.random() * 200);
    }
}
/**
 * Asks Claude where its owner switched it on (claude.ts), then the first of these models that answers. `good` says whether an answer will do; the next one is asked when it does
 * not. Not beyond `within` milliseconds in all, so that a step on the server ends in time.
 */
export async function chatFree(models: string[], opts: Omit<Parameters<typeof chat>[0], "model">, o: { within: number; good?: (r: ChatResult) => boolean; /** Nobody is waiting for it. */ calm?: boolean }): Promise<ChatResult | { error: string }> {
    const end = Date.now() + o.within, eyes = !!opts.images?.length, key = (m: string) => eyes ? `${m}+` : m, rests = (m: string) => (resting.get(key(m)) || 0) > Date.now(), share = o.calm ? A_MINUTE.calm : eyes ? A_MINUTE.see : opts.tools?.length ? A_MINUTE.talk : A_MINUTE.read;
    let last = "الموديلات المجانية كلها زحمة", poor: ChatResult | null = null, cut = 0;
    const claude = claudeNow();
    if (claude) {
        const r = await askClaude(claude, { ...opts, timeoutMs: o.within - 4000 });
        if ("error" in r) { last = r.error; restClaude(claude, r.error); } else if (!o.good || o.good(r)) return r; else if (r.message.content || r.message.tool_calls?.length) poor = r;
        // No time left for anybody else.
        if (Date.now() > end - 6000) return poor ?? { error: last };
    }
    // Pictures by twos, or one by one where nobody waits: when nothing sees now, the first ones find out and the rest do not ask.
    while (eyes && seeing >= (o.calm ? 1 : 2) && (o.calm || !models.every(rests))) { if (Date.now() > end - 3000) return { error: last }; await pause(150); }
    if (eyes) seeing++;
    try {
        // Where nobody waits, a short rest is sat out.
        const wake = eyes && o.calm && models.every(rests) ? Math.min(...models.map(m => resting.get(key(m))!)) - Date.now() : 0;
        if (wake > 0 && Date.now() + wake < end - 9000) await pause(wake + 50);
        // All of them resting: words are asked of the ones that rest the shortest; pictures are not asked.
        const line = !models.every(rests) ? models : eyes ? [] : [...models].sort((a, b) => resting.get(a)! - resting.get(b)!).slice(0, 2), again = line !== models;
        for (let i = 0; i < line.length; i++) {
            const model = line[i];
            if (!again && rests(model)) continue;
            if (!await turn(share, end)) break;
            const left = end - Date.now(), at = Date.now(), r = await chat({ ...opts, model, timeoutMs: Math.min(opts.timeoutMs ?? left, left) });
            if (!("error" in r)) { resting.delete(key(model)); refused.delete(model); if (!o.good || o.good(r)) return r; poor ??= r; continue; }
            last = r.error;
            // The line itself broke, before anybody was asked: the same one again.
            if (/fetch failed|ECONNRESET|socket/i.test(r.error) && ++cut < 5) { await pause(900); i--; continue; }
            if (/free-models-per-min/i.test(r.error)) { hold = Date.now() + 12_000; i--; continue; }
            if (DAY_DONE.test(r.error)) break;
            // One that was only given a few seconds is not to blame.
            if (/abort|timeout/i.test(r.error) && Date.now() - at < 12_000) continue;
            if (eyes && /^429/.test(r.error)) {
                const n = refused.get(model) || 0, rest = Math.min(8000 * 2 ** n, 10 * 60_000);
                refused.set(model, n + 1); resting.set(key(model), Date.now() + rest);
                // Nobody waits: asked again after its rest, twice.
                if (o.calm && n < 2 && Date.now() + rest < end - 9000) { await pause(rest + 50); i--; }
                continue;
            }
            resting.set(key(model), Date.now() + (/^40[0134]|screening/.test(r.error) ? 10 * 60_000 : /^(?:429|5\d\d)/.test(r.error) || eyes ? 45_000 : 12_000));
        }
    } finally { if (eyes) seeing--; }
    return poor ?? { error: last };
}

/** The first JSON object in a reply (models sometimes wrap it in ```json). */
export function parseJson<T>(text: string | null | undefined): T | null {
    if (!text) return null;
    const start = text.indexOf("{"), end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try { return JSON.parse(text.slice(start, end + 1)) as T; } catch { return null; }
}

export interface RunLog {
    businessId: string; kind: "sales" | "product_finder";
    orderId?: string | null; phone?: string | null; model?: string;
    inputTokens?: number; outputTokens?: number; cost?: number;
    ok: boolean; error?: string | null; summary?: string | null;
}

export async function logRun(r: RunLog) {
    const { error } = await admin.from("ai_runs").insert({
        business_id: r.businessId, kind: r.kind, order_id: r.orderId ?? null, customer_phone: r.phone ?? null, model: r.model ?? null,
        input_tokens: r.inputTokens ?? 0, output_tokens: r.outputTokens ?? 0, cost: r.cost ?? 0,
        ok: r.ok, error: r.error ? r.error.slice(0, 500) : null, summary: r.summary ? r.summary.slice(0, 500) : null,
    });
    if (error) console.error("ai run log", error.message);
}
