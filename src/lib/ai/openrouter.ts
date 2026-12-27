import { admin } from "@/lib/whatsapp/server";

/**
 * Calls to the AI through OpenRouter (an OpenAI-style chat API in front of
 * many models). The key is OPENROUTER_API_KEY, on the server only. Every call
 * is written to ai_runs with what it cost, so the owner sees the spend.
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
    /** The pages a search on the web brought (`web`). */
    annotations?: { type: string; url_citation?: { url: string; title?: string; content?: string } }[];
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
    reasoning?: "none" | "minimal" | "low" | "medium";
    /** Searches the web first, for so many pages (about $0.004 each); they come back in the message's annotations. */
    web?: number;
}): Promise<ChatResult | { error: string }> {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) return { error: "OPENROUTER_API_KEY مش متسجل على السيرفر" };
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
                ...(opts.tools?.length ? { tools: opts.tools } : {}),
                ...(opts.schema ? { response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: opts.schema } } }
                    : opts.json ? { response_format: { type: "json_object" } } : {}),
                ...(opts.web ? { plugins: [{ id: "web", engine: "exa", max_results: opts.web }] } : {}),
                ...(opts.reasoning ? { reasoning: opts.reasoning === "none" ? { enabled: false } : { effort: opts.reasoning } } : {}),
                max_tokens: opts.maxTokens ?? 800,
                temperature: opts.temperature ?? 0.3,
                usage: { include: true },
            }),
            signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
        });
        const body = await res.json().catch(() => null) as {
            choices?: { message?: ChatMessage }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number }; model?: string; error?: { message?: string };
        } | null;
        if (!res.ok || !body?.choices?.[0]?.message) return { error: body?.error?.message || `OpenRouter ${res.status}` };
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

/**
 * The chosen model, then the fallback when it fails (free models are often
 * busy or slow). The fallback gets a fresh, shorter wait.
 */
export async function chatWithFallback(opts: Parameters<typeof chat>[0], fallback: string | null | undefined): Promise<ChatResult | { error: string }> {
    const first = await chat(opts);
    if (!("error" in first) || !fallback || fallback === opts.model) return first;
    const second = await chat({ ...opts, model: fallback, timeoutMs: 20_000, messages: opts.messages.map(({ reasoning_details: _r, ...m }) => (void _r, m)) });
    return "error" in second ? { error: `${opts.model}: ${first.error} / ${fallback}: ${second.error}` } : second;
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
