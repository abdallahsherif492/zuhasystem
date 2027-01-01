import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { admin } from "@/lib/whatsapp/server";
import { CLAUDE_MODELS, claudeModel } from "./models";
import type { ChatMessage, ChatResult, ToolDef } from "./openrouter";

/**
 * Claude on the owner's own key, beside the free models: off until the owner puts a key in the assistant's settings and
 * switches it on. Where it is on, every question goes to it first; when it cannot answer (the key, its credit, the month's
 * limit, a busy moment), the free models answer as they always did (openrouter.ts, chatFree).
 * Kept in assistant_settings.settings.claude, which only the server reads; the key is encrypted there and never sent out.
 */

export type Where = "chat" | "finder";
interface Saved { on?: boolean; model?: string; /** Encrypted. */ key?: string; last4?: string; chat?: boolean; finder?: boolean; /** Dollars a month. */ cap?: number; /** Why it stopped by itself, until it works again. */ problem?: string | null }
/** What the settings window may know of it. */
export interface ClaudeState { on: boolean; model: string; key: string | null; chat: boolean; finder: boolean; cap: number; spent: number; problem: string | null }

const secret = () => createHash("sha256").update(`claude key|${process.env.SUPABASE_SERVICE_ROLE_KEY || ""}`).digest();
export function lock(key: string): string {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", secret(), iv), body = Buffer.concat([c.update(key, "utf8"), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
/** Null when it was locked with another secret: the key has to be put in again. */
export function unlock(locked: string | undefined): string | null {
    try {
        const b = Buffer.from(locked || "", "base64"), d = createDecipheriv("aes-256-gcm", secret(), b.subarray(0, 12));
        d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8") || null;
    } catch { return null; }
}

const read = async (b: string) => { const { data } = await admin.from("assistant_settings").select("settings").eq("business_id", b).maybeSingle(); return (data?.settings || {}) as Record<string, unknown> & { claude?: Saved }; };
async function write(b: string, more: Saved, by?: string): Promise<string | null> {
    const all = await read(b), { error } = await admin.from("assistant_settings").upsert({ business_id: b, settings: { ...all, claude: { ...all.claude, ...more } }, ...(by ? { updated_by: by } : {}), updated_at: new Date().toISOString() });
    return error?.message ?? null;
}
/** What was paid this month: the free models cost nothing, so every cost in the log is Claude's. */
async function spentOf(b: string): Promise<number> {
    const now = new Date(), from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const { data } = await admin.from("ai_runs").select("cost").eq("business_id", b).like("model", "claude-%").gte("created_at", from).gt("cost", 0).limit(5000);
    return (data || []).reduce((n, r) => n + Number(r.cost), 0);
}
const CAP = 5;
const shape = (c: Saved | undefined, spent: number): ClaudeState => ({ on: !!c?.on && !!c.key, model: claudeModel(c?.model)?.id ?? CLAUDE_MODELS[0].id, key: c?.key ? c.last4 || "" : null, chat: c?.chat !== false, finder: c?.finder !== false, cap: c?.cap ?? CAP, spent: Math.round(spent * 100) / 100, problem: c?.problem || null });
export async function claudeState(b: string): Promise<ClaudeState> { const c = (await read(b)).claude; return shape(c, c?.key ? await spentOf(b) : 0); }

export interface ClaudeChange { key?: string; forget?: boolean; on?: boolean; model?: string; chat?: boolean; finder?: boolean; cap?: number }
/** A change from the settings window. A key is asked about before it is kept (that costs nothing); switching on sends one short question, so that an empty balance shows at once. */
export async function saveClaude(b: string, x: ClaudeChange, by: string): Promise<ClaudeState | { error: string }> {
    const was = (await read(b)).claude || {}, more: Saved = {};
    if (x.forget) Object.assign(more, { key: undefined, last4: undefined, on: false, problem: null });
    if (x.model !== undefined) { if (!claudeModel(x.model)) return { error: "الموديل ده مش في القايمة." }; more.model = x.model; }
    if (typeof x.chat === "boolean") more.chat = x.chat;
    if (typeof x.finder === "boolean") more.finder = x.finder;
    if (x.cap !== undefined) { const n = Number(x.cap); if (!Number.isFinite(n) || n < 1 || n > 500) return { error: "الحد الشهري من 1 لـ 500 دولار." }; more.cap = Math.round(n); }
    const model = claudeModel(more.model ?? was.model)?.id ?? CLAUDE_MODELS[0].id;
    let key = unlock(was.key);
    if (x.key !== undefined) {
        key = x.key.trim();
        if (!/^sk-ant-[\w-]{20,200}$/.test(key)) return { error: "ده مش شكل مفتاح كلود: بيبدأ بـ sk-ant-" };
        const bad = await knows(key, model);
        if (bad) return { error: bad };
        Object.assign(more, { key: lock(key), last4: key.slice(-4), problem: null });
    }
    if (x.on === false) more.on = false;
    if (x.on || (was.on && x.model !== undefined && !x.forget)) {
        if (!key) return { error: was.key ? "المفتاح المحفوظ مابقاش يتقري. حطه تاني." : "حط المفتاح الأول." };
        const r = await askClaude({ business: b, key, model, left: 1, used: none() }, { messages: [{ role: "user", content: "Answer with the word: ok" }], maxTokens: 10, reasoning: "low", timeoutMs: 25_000 });
        if ("error" in r) {
            const why = whyOf(r.error) ?? "كلود ماردّش دلوقتي. جرّب تاني بعد دقيقة.";
            // A key that is right is kept, so that it is not asked for again once its balance is there.
            if (!more.key) return { error: why };
            Object.assign(more, { on: false, problem: why });
        } else { Object.assign(more, { on: true, problem: null }); off.delete(b); }
    }
    const error = await write(b, more, by);
    return error ? { error } : claudeState(b);
}
/** Whether the key opens this model. Null when it does. */
async function knows(key: string, model: string): Promise<string | null> {
    try {
        const res = await fetch(`https://api.anthropic.com/v1/models/${model}`, { headers: { "x-api-key": key, "anthropic-version": VERSION }, signal: AbortSignal.timeout(15_000) });
        return res.ok ? null : whyOf(`${res.status} ${await res.text().catch(() => "")}`) ?? "كلود ماردّش دلوقتي. جرّب تاني بعد دقيقة.";
    } catch { return "ماعرفش يوصل لكلود دلوقتي. جرّب تاني بعد دقيقة."; }
}
/** What only the owner can put right. Null for what passes by itself. */
export const whyOf = (error: string): string | null => /credit balance|billing/i.test(error) ? "رصيد المفتاح خلص. اشحنه من حسابك على كلود." : /^401|authentication|invalid x-api-key/i.test(error) ? "كلود رفض المفتاح. اتأكد إنه متنسخ كامل ولسه شغال." : /^40[34]/.test(error) ? "المفتاح ده مش مسموحله بالموديل ده. اختار موديل تاني." : null;

// ---------------------------------------------------------------------------
// Where it is on

export interface ClaudeOn { business: string; key: string; model: string; /** Dollars left this month. */ left: number; used: Used }
/** What this step asked of it, logged once at its end. */
interface Used { calls: number; in: number; out: number; cost: number; error: string | null }
const none = (): Used => ({ calls: 0, in: 0, out: 0, cost: 0, error: null });
const here = new AsyncLocalStorage<ClaudeOn | null>(), off = new Map<string, number>();
/** Everything asked inside goes to Claude first, where its owner switched it on for this. */
export async function withClaude<T>(b: string, where: Where, work: () => Promise<T>): Promise<T> {
    const c = (await read(b).catch(() => null))?.claude, key = c?.on && c[where] !== false ? unlock(c.key) : null;
    if (!key) return work();
    const on: ClaudeOn = { business: b, key, model: shape(c, 0).model, left: (c!.cap ?? CAP) - await spentOf(b), used: none() }, { used } = on;
    try { return await here.run(on, work); } finally {
        if (used.calls) { const { error } = await admin.from("ai_runs").insert({ business_id: b, kind: "product_finder", model: on.model, input_tokens: used.in, output_tokens: used.out, cost: used.cost, ok: !used.error, error: used.error, summary: `claude: ${where}, ${used.calls}` }); if (error) console.error("claude log", error.message); }
    }
}
export function claudeNow(): ClaudeOn | null { const c = here.getStore(); return c && c.left > 0 && (off.get(c.business) || 0) < Date.now() ? c : null; }
/** It did not answer: left alone for a while, and the owner told when only they can put it right. */
export function restClaude(c: ClaudeOn, error: string) {
    c.used.error = error.slice(0, 200);
    const why = whyOf(error), wait = Number(error.match(/retry after (\d+)/)?.[1]) || 20;
    if (why) { off.set(c.business, Date.now() + 15 * 60_000); void write(c.business, { problem: why }).catch(() => null); }
    else if (/^(?:429|5\d\d)/.test(error)) off.set(c.business, Date.now() + Math.min(wait, 120) * 1000);
}

// ---------------------------------------------------------------------------
// One question

const VERSION = "2026-10-21";
type Block = Record<string, unknown> & { type: string };
type Said = { role: "user" | "assistant"; content: Block[] };
const text = (s: string): Block => ({ type: "text", text: s });
const picture = (url: string): Block => { const m = url.match(/^data:(image\/\w+);base64,(.+)$/); return { type: "image", source: m ? { type: "base64", media_type: m[1], data: m[2] } : { type: "url", url } }; };

/** The thread as Claude reads it: its rules apart, every call of a tool followed by its answer, and no two calls of one name. Exported for its test. */
export function threadOf(messages: ChatMessage[], images: string[] = []): { system: string; messages: Said[] } {
    const system: string[] = [], out: Said[] = [], waiting = new Map<string, string>();
    let n = 0;
    const put = (role: Said["role"], blocks: Block[]) => { if (!blocks.length) return; const last = out.at(-1); if (last?.role === role) last.content.push(...blocks); else out.push({ role, content: blocks }); };
    // A call left without an answer (a question that was stopped) is refused: it gets one.
    const close = () => { if (waiting.size) put("user", [...waiting.values()].map(id => ({ type: "tool_result", tool_use_id: id, content: "(stopped before it was done)" }))); waiting.clear(); };
    for (const m of messages) {
        const said = m.content?.trim() || "";
        if (m.role === "tool") {
            const id = waiting.get(m.tool_call_id || "");
            if (id) { put("user", [{ type: "tool_result", tool_use_id: id, content: said || "(nothing)" }]); waiting.delete(m.tool_call_id!); } else if (said) put("user", [text(said)]);
            continue;
        }
        close();
        if (m.role === "system" && !out.length) { system.push(said); continue; }
        if (m.role !== "assistant") { if (said) put("user", [text(said)]); continue; }
        put("assistant", [...(said ? [text(said)] : []), ...(m.tool_calls || []).map((c): Block => {
            const id = `call_${++n}`; waiting.set(c.id, id);
            let input: unknown = {}; try { input = JSON.parse(c.function.arguments || "{}"); } catch { /* as if it said nothing */ }
            return { type: "tool_use", id, name: c.function.name, input: input && typeof input === "object" && !Array.isArray(input) ? input : {} };
        })]);
    }
    close();
    if (images.length) put("user", images.map(picture));
    return { system: system.join("\n\n"), messages: out };
}
/** Only what its answers can be held to. */
function plainSchema(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(plainSchema);
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k, x]) => !(/^(?:min|max)(?:imum|Length|Items)$|^multipleOf$|^pattern$/.test(k) && typeof x !== "object")).map(([k, x]) => [k, plainSchema(x)])) : v;
}

export interface Question { messages: ChatMessage[]; tools?: ToolDef[]; json?: boolean; maxTokens?: number; timeoutMs?: number; images?: string[]; schema?: Record<string, unknown>; reasoning?: "none" | "minimal" | "low" | "medium" | "high" | number; must?: boolean }
export function bodyOf(model: string, q: Question) {
    const t = threadOf(q.messages, q.images), effort = q.reasoning === "medium" || q.reasoning === "high" ? q.reasoning : "low";
    // It cannot be forced to use a tool: it is told to.
    const system = [t.system, q.must && q.tools?.length ? "Always reply by calling one of the tools you were given, never with plain text: what the user should read goes into the tool's fields." : "", q.json && !q.schema ? "Answer with one JSON object and nothing else." : ""].filter(Boolean).join("\n\n");
    return {
        // Its thinking counts too.
        model, max_tokens: Math.min(16_000, (q.maxTokens ?? 800) * 2 + 3000), ...(system ? { system } : {}), messages: t.messages,
        ...(q.tools?.length ? { tools: q.tools.map(f => ({ name: f.function.name, description: f.function.description, input_schema: f.function.parameters })), cache_control: { type: "ephemeral" } } : {}),
        output_config: { effort, ...(q.schema ? { format: { type: "json_schema", schema: plainSchema(q.schema) } } : {}) },
    };
}
export async function askClaude(c: ClaudeOn, q: Question): Promise<ChatResult | { error: string }> {
    try {
        const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": c.key, "anthropic-version": VERSION }, body: JSON.stringify(bodyOf(c.model, q)), signal: AbortSignal.timeout(q.timeoutMs ?? 30_000) });
        const a = await res.json().catch(() => null) as { content?: Block[]; stop_reason?: string; model?: string; usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }; error?: { type?: string; message?: string } } | null;
        if (!res.ok || !a?.content) { const after = res.headers.get("retry-after"); return { error: `${res.status} ${a?.error?.type || ""} ${a?.error?.message || ""}${after ? ` retry after ${after}` : ""}`.trim().slice(0, 300) }; }
        const p = claudeModel(c.model)!, u = a.usage || {}, fresh = u.input_tokens || 0, kept = u.cache_creation_input_tokens || 0, again = u.cache_read_input_tokens || 0, out = u.output_tokens || 0;
        const cost = (fresh * p.in + kept * p.in * 1.25 + again * p.cached + out * p.out) / 1e6;
        c.left -= cost; c.used.calls++; c.used.in += fresh + kept + again; c.used.out += out; c.used.cost += cost;
        const calls = a.content.filter(x => x.type === "tool_use"), said = a.content.filter(x => x.type === "text").map(x => String(x.text || "")).join("");
        // Cut short, refused, or not in the shape it was given: nothing of it is used. It is paid for all the same.
        const whole = a.stop_reason === "end_turn" || a.stop_reason === "tool_use" || a.stop_reason === "stop_sequence" || (a.stop_reason === "max_tokens" && !calls.length && !q.schema && !!said);
        return {
            message: { role: "assistant", content: whole ? said || null : null, ...(whole && calls.length ? { tool_calls: calls.map(x => ({ id: String(x.id), type: "function" as const, function: { name: String(x.name), arguments: JSON.stringify(x.input ?? {}) } })) } : {}) },
            inputTokens: fresh + kept + again, outputTokens: out, /* logged by withClaude, so it is not counted twice */ cost: 0, model: c.model,
        };
    } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}
