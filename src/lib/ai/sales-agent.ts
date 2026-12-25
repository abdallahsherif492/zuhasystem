import { accountOf, admin, businessOf, noInspectionLine } from "@/lib/whatsapp/server";
import { reply } from "@/lib/whatsapp/system-text";
import { cachedImageId } from "@/lib/whatsapp/media-cache";
import { pickProducts } from "@/lib/whatsapp/upsell";
import { whatsappSettingsOf, type DepositNeed } from "@/lib/whatsapp/settings";
import { onlyDeposit } from "@/lib/whatsapp/confirm-flow";
import { readAddress } from "@/lib/orders/address";
import { missingText } from "@/lib/orders/address-message";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";
import { customerShippingFee, customerShippingOf } from "@/lib/orders/customer-shipping";
import { aiConfigured, chat, logRun, type ChatMessage, type ToolDef } from "@/lib/ai/openrouter";
import { aiSettingsOf, isFreeModel, type SalesSettings } from "@/lib/ai/settings";

/**
 * «البائع الذكي»: answers WhatsApp chats nobody answered (Settings →
 * «الذكاء الاصطناعي»). The database lists the chats due (ai_sales_due_chats,
 * 20261220): the customer wrote last, no one replied for the business's
 * delay, and the AI has not dealt with that message yet. For each one:
 *  - it stays out when a moderator wrote in the chat lately, when the number
 *    is the team's, when the chat is paused, or past the day's limit;
 *  - it reads the chat, the customer's orders and the catalogue, and answers
 *    as a salesperson: finds what they want, sends photos, offers one thing
 *    that goes with it, and creates the order once the customer agrees to the
 *    summary (Pending, confirmed in the chat; Waiting when a deposit is due);
 *  - anything it should not handle (a complaint, a change, a return, anger)
 *    goes to a person: the chat is paused for the AI and left unanswered.
 * Its messages are stored as sent by «ai». Every run is in ai_runs.
 */

const MAX_TURNS = 6;
const digits = (p: string) => String(p || "").replace(/\D/g, "").slice(-10);
const fold = (s: string) => String(s || "").toLowerCase()
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ًٌٍَُِّْـ]/g, "");
const stripHtml = (s: string | null) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const cairoDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

interface Variant { id: string; sku: string | null; title: string | null; sale_price: number; cost_price: number | null; track_inventory: boolean | null; stock_qty: number | null; archived: boolean | null }
interface Product { id: string; name: string; description: string | null; image_url: string | null; archived: boolean | null; variants: Variant[] }

const inStock = (v: Variant) => !v.archived && Number(v.sale_price) > 0 && (!v.track_inventory || Number(v.stock_qty) > 0);

async function catalogue(businessId: string): Promise<Product[]> {
    const { data } = await admin.from("products")
        .select("id, name, description, image_url, archived, variants(id, sku, title, sale_price, cost_price, track_inventory, stock_qty, archived)")
        .eq("business_id", businessId);
    return ((data || []) as unknown as Product[]).filter(p => !p.archived && p.variants?.some(inStock));
}

function findVariant(products: Product[], sku: string): { p: Product; v: Variant } | null {
    const k = fold(sku).replace(/[^a-z0-9]/g, "");
    for (const p of products) for (const v of p.variants || []) {
        if (fold(v.sku || "").replace(/[^a-z0-9]/g, "") === k) return { p, v };
    }
    return null;
}

/** One line per product for the prompt: the SKU to use, the name, the price, and a low stock. */
function catalogueLines(products: Product[]): string {
    return products.map(p => {
        const vs = p.variants.filter(inStock);
        const opts = vs.map(v => {
            const low = v.track_inventory && Number(v.stock_qty) <= 3 ? ` (فاضل ${v.stock_qty})` : "";
            return `${v.sku}${vs.length > 1 && v.title ? ` [${v.title}]` : ""} ${Math.round(Number(v.sale_price))}ج${low}`;
        }).join(" ، ");
        return `- ${p.name}${p.image_url ? " 📷" : ""}: ${opts}`;
    }).join("\n");
}

function systemPrompt(storeName: string, s: SalesSettings, products: Product[], themeConfig: unknown, canOrder: boolean, noInspectionText: string): string {
    const rates = customerShippingOf(themeConfig);
    const shipping = Object.entries(rates).map(([g, p]) => `${governorateArabic(g) || g} ${p}ج`).join("، ");
    return `انتِ «مساعدة المبيعات» بتاعة متجر ${storeName} على واتساب. بتردي على العملاء اللي محدش رد عليهم، بالعامية المصرية.

أسلوبك:
- رسايل قصيرة زي الواتساب (سطر لـ 4 سطور)، دافية ومحترمة، إيموجي قليل. سؤال واحد في المرة.
- اسمعي العميل الأول: عايز إيه، لمين، ميزانيته. رشحي منتج أو اتنين بالظبط مش ليستة طويلة.
- اتكلمي عن الفايدة للعميل، مش مواصفات بس. لو سأل عن السعر قوليه على طول مع الشحن.
- الاعتراضات: السعر → الجودة والدفع عند الاستلام. ماتوعديش بمعاينة قبل الاستلام. التردد → طمّنيه من غير ضغط.
- بعد ما يختار المنتج وقبل الملخص: اعرضي حاجة واحدة بس تكمّل طلبه (من cross_sell_ideas) مع صورتها لو ليها، ولو قال لأ متكرريش. بعد ما الأوردر يتسجل ماتعرضيش حاجة تانية.
- ماتخترعيش منتجات ولا أسعار ولا خصومات ولا مواعيد. كل المعلومات من الكتالوج والتعليمات تحت بس.
- "فاضل كام قطعة" قوليها بس لو الكتالوج بيقول كده فعلاً.
- لو العميل سأل إذا كان بيكلم بوت أو إنسان: ابدئي بـ«أيوه» وقولي بصراحة إنك مساعدة ذكية (AI) للمتجر، وإن فريق خدمة العملاء موجود لو حب يكلم حد منهم. عمرك ما تقولي إنك إنسانة.
- لما العميل يهتم بمنتج ليه 📷 ابعتي صورته (send_product_photo). منتج من غير 📷 مالوش صورة: قولي كده ببساطة واوصفيه.
- العميل بعت صورة أو فويس (هيظهر [صورة] أو [فويس]): مش بتقدري تشوفيها/تسمعيها، اطلبي منه يكتب اللي عايزه، أو حوّلي لزميلة لو مهم.

سياسات المتجر:
- الدفع كاش عند الاستلام. ${noInspectionText}
- الطلب بيتجهز ويتشحن خلال يومين عمل بعد التأكيد.
- الشحن على العميل حسب المحافظة: ${shipping || "حسب المحافظة"}.

${canOrder ? `عمل الأوردر:
- محتاجة: الاسم، المحافظة، العنوان كامل (المنطقة + رقم العمارة/البيت + الدور، أو علامة مميزة جنبه لو مفيش رقم)، المنتج والعدد. رقم التليفون هو رقم الواتساب ده إلا لو قال غير كده.
- قبل ما تعملي الأوردر: ابعتي ملخص (المنتجات وسعرها + الشحن + الإجمالي + العنوان) واسأليه «أأكد الطلب؟». اعملي create_order بس بعد ما يقول أيوه صريحة.
- بعد create_order: لو اتأكد، قوليله إن طلبه اتأكد وهيتشحن خلال يومين عمل. لو الرد قال محتاج أو مستني ديبوزت: اعملي اللي مكتوب في الرد بالظبط، وماتقوليش إنه اتأكد.` : `الأوردرات: ماتعمليش أوردر بنفسك. لما العميل يقرر يشتري، خدي الاسم والعنوان والمحافظة والمنتج، وبعدين حوّلي لزميلة (handoff_to_human) عشان تسجله.`}

حوّلي لزميلة (handoff_to_human) فوراً لو: شكوى، مشكلة في أوردر، تعديل أو إلغاء أو استرجاع أو استبدال، العميل متضايق، طلب يكلم حد، أو سؤال مش عارفة إجابته. وقوليله إن زميلتك هتكلمه في أقرب وقت.

${s.instructions.trim() ? `تعليمات صاحب المتجر (ليها الأولوية):\n${s.instructions.trim()}\n` : ""}${s.knowledge.trim() ? `معلومات لازم تعرفيها:\n${s.knowledge.trim()}\n` : ""}
الكتالوج المتاح دلوقتي (الكود، السعر بالجنيه، 📷 = ليه صورة):
${catalogueLines(products)}

ردك الأخير هو الرسالة اللي هتتبعت للعميل كما هي: من غير عناوين ولا markdown (مسموح *كلمة* للتقيل بتاع واتساب).`;
}

const TOOLS = (canOrder: boolean): ToolDef[] => [
    { type: "function", function: { name: "product_details", description: "وصف المنتج واختياراته (المقاسات/الألوان) وأسعارها والمتاح منها.", parameters: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"] } } },
    { type: "function", function: { name: "send_product_photo", description: "يبعت صورة المنتج للعميل دلوقتي مع سطر قصير. استخدميها لما العميل يهتم بمنتج أو يطلب يشوفه.", parameters: { type: "object", properties: { sku: { type: "string" }, caption: { type: "string", description: "سطر قصير: الاسم والسعر" } }, required: ["sku"] } } },
    { type: "function", function: { name: "cross_sell_ideas", description: "منتجات الناس بتشتريها مع المنتجات دي، عشان تعرضي حاجة واحدة تكمّل الطلب.", parameters: { type: "object", properties: { skus: { type: "array", items: { type: "string" } } }, required: ["skus"] } } },
    ...(canOrder ? [{ type: "function" as const, function: { name: "create_order", description: "يسجل الأوردر. بس بعد ما العميل وافق صراحة على الملخص.", parameters: { type: "object", properties: {
        customer_name: { type: "string" }, governorate: { type: "string", description: "اسم المحافظة" }, address: { type: "string", description: "العنوان كامل" },
        phone: { type: "string", description: "لو غير رقم الواتساب" }, notes: { type: "string" },
        items: { type: "array", items: { type: "object", properties: { sku: { type: "string" }, quantity: { type: "integer" } }, required: ["sku", "quantity"] } },
    }, required: ["customer_name", "governorate", "address", "items"] } } }] : []),
    { type: "function", function: { name: "handoff_to_human", description: "يحوّل الشات لزميلة من خدمة العملاء ويوقف ردودك فيه.", parameters: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] } } },
];

interface Ctx { dryRun?: boolean; fallback?: string; businessId: string; phone: string; products: Product[]; themeConfig: unknown; settings: SalesSettings; sentAny: boolean; handoff: string | null; orderId: string | null; actions: string[] }

async function runTool(ctx: Ctx, name: string, args: Record<string, unknown>): Promise<string> {
    if (name === "product_details") {
        const hit = findVariant(ctx.products, String(args.sku || ""));
        if (!hit) return "الكود ده مش في الكتالوج المتاح.";
        return JSON.stringify({
            name: hit.p.name, description: stripHtml(hit.p.description).slice(0, 700), has_photo: !!hit.p.image_url,
            options: hit.p.variants.filter(inStock).map(v => ({ sku: v.sku, option: v.title, price: Math.round(Number(v.sale_price)), stock: v.track_inventory ? v.stock_qty : "متاح" })),
        });
    }
    if (name === "send_product_photo") {
        const hit = findVariant(ctx.products, String(args.sku || ""));
        if (!hit?.p.image_url) return "مفيش صورة للمنتج ده.";
        if (ctx.dryRun) { ctx.actions.push(`📷 صورة ${hit.p.name}`); return "اتبعتت."; }
        const account = await accountOf(ctx.businessId);
        const mediaId = account ? await cachedImageId(account, hit.p.image_url) : null;
        if (!mediaId) return "الصورة ماتبعتتش.";
        const caption = String(args.caption || `${hit.p.name} — ${Math.round(Number(hit.v.sale_price))} جنيه`).slice(0, 300);
        const ok = await reply(ctx.businessId, ctx.phone, { type: "image", image: { id: mediaId, caption } }, caption, null, { kind: "ai_photo", header_image: hit.p.image_url }, "ai");
        if (ok) { ctx.sentAny = true; ctx.actions.push(`صورة ${hit.v.sku}`); }
        return ok ? "اتبعتت." : "الصورة ماتبعتتش.";
    }
    if (name === "cross_sell_ideas") {
        const ids = [...new Set((Array.isArray(args.skus) ? args.skus : []).map(s => findVariant(ctx.products, String(s))?.p.id).filter(Boolean) as string[])];
        const picks = await pickProducts(ctx.businessId, ids, 3);
        return picks.length ? JSON.stringify(picks.map(p => {
            const v = ctx.products.find(x => x.id === p.productId)?.variants.find(x => x.id === p.variantId);
            return { name: p.name, sku: v?.sku, price: Math.round(p.price) };
        })) : "مفيش اقتراحات مناسبة.";
    }
    if (name === "handoff_to_human") {
        ctx.handoff = String(args.reason || "محتاج حد من الفريق").slice(0, 300);
        return "تمام، الشات اتحوّل لزميلة. قولي للعميل إن حد من الفريق هيرد عليه في أقرب وقت.";
    }
    if (name === "create_order") return createOrder(ctx, args);
    return "أداة مش معروفة.";
}

/** The customer's history with the store: delivered vs returned, by the phone's last 10 digits. */
async function history(businessId: string, phone: string) {
    const { data } = await admin.from("orders").select("status").eq("business_id", businessId).ilike("customer_info->>phone", `%${digits(phone)}%`).limit(50);
    const st = (data || []).map(o => String(o.status).toLowerCase());
    return { delivered: st.filter(s => s === "delivered" || s === "collected").length, returned: st.filter(s => s === "returned" || s === "returning").length };
}

async function createOrder(ctx: Ctx, args: Record<string, unknown>): Promise<string> {
    if (ctx.orderId) return `الأوردر اتسجل خلاص (#${ctx.orderId.slice(0, 8)}).`;
    const gov = normalizeGovernorate(String(args.governorate || ""));
    if (!gov) return "المحافظة مش واضحة: اسألي العميل عن المحافظة.";
    const address = String(args.address || "").trim();
    const wa = whatsappSettingsOf(ctx.themeConfig as never), read = readAddress(address, { rule: wa.address_check, governorate: gov });
    if (wa.address_check.enabled && !read.complete) return `العنوان ناقص: اسألي العميل عن ${missingText(read)}.`;
    if (address.split(/\s+/).filter(w => /\p{L}{2,}/u.test(w)).length < 3) return "العنوان ناقص: اطلبي المنطقة ورقم العمارة والدور أو علامة مميزة.";
    const fee = customerShippingFee(ctx.themeConfig, gov);
    if (fee === null) return `مش بنشحن لـ ${governorateArabic(gov) || gov} حالياً. اعتذري للعميل.`;
    const items = (Array.isArray(args.items) ? args.items : []) as { sku?: string; quantity?: number }[];
    const lines: { v: Variant; p: Product; qty: number }[] = [];
    for (const it of items) {
        const hit = findVariant(ctx.products, String(it.sku || ""));
        const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
        if (!hit) return `الكود ${it.sku} مش متاح. راجعي الكتالوج.`;
        if (hit.v.track_inventory && Number(hit.v.stock_qty) < qty) return `${hit.p.name}: المتاح ${hit.v.stock_qty} بس.`;
        lines.push({ ...hit, qty });
    }
    if (!lines.length) return "مفيش منتجات في الأوردر.";

    if (ctx.dryRun) {
        const subtotal = lines.reduce((a, l) => a + Number(l.v.sale_price) * l.qty, 0);
        ctx.actions.push(`🧾 أوردر تجريبي: ${lines.map(l => `${l.v.sku}×${l.qty}`).join("، ")} + شحن ${fee} = ${subtotal + fee}ج (${governorateArabic(gov) || gov})`);
        return JSON.stringify({ ok: true, order: "TEST0000", total: subtotal + fee, status: "اتأكد" });
    }
    const phone = String(args.phone || "").replace(/\D/g, "").length >= 10 ? String(args.phone).replace(/\D/g, "") : ctx.phone;
    // The same customer within the hour: not a second order by mistake.
    const { data: recent } = await admin.from("orders").select("id").eq("business_id", ctx.businessId).contains("tags", ["ai-sales"])
        .ilike("customer_info->>phone", `%${digits(phone)}%`).gte("created_at", new Date(Date.now() - 3_600_000).toISOString()).limit(1);
    if (recent?.length) { ctx.orderId = recent[0].id; return `فيه أوردر اتسجل من شوية (#${recent[0].id.slice(0, 8)}): متعمليش واحد تاني.`; }

    const h = await history(ctx.businessId, phone), name = String(args.customer_name || "").trim().slice(0, 120);
    const info = { name, phone, address, governorate: gov, source: "ai-sales" };
    // The owner's rule about who pays the shipping ahead (deposit_need, 20261229); before it is on, whoever returns more than they take.
    const { data: rule } = wa.deposit_rule.enabled ? await admin.rpc("deposit_need", { p_business: ctx.businessId, p_order: null, p_info: info, p_type: "new", p_shipping: fee }) : { data: null };
    const need = rule as DepositNeed | null;
    const needsDeposit = !!need || (h.returned >= 2 && h.returned > h.delivered);
    const subtotal = lines.reduce((a, l) => a + Number(l.v.sale_price) * l.qty, 0);
    const totalCost = lines.reduce((a, l) => a + (Number(l.v.cost_price) || 0) * l.qty, 0);
    const { data: courier } = await admin.from("shipping_companies").select("rates").eq("business_id", ctx.businessId).eq("is_default", true).maybeSingle();
    const rate = Number((courier?.rates as Record<string, unknown> | null)?.[gov]) || 0;

    let customerId: string | null = null;
    const { data: existing } = await admin.from("customers").select("id").eq("business_id", ctx.businessId).eq("phone", phone).limit(1);
    if (existing?.length) customerId = existing[0].id;
    else {
        const { data: created } = await admin.from("customers").insert({ business_id: ctx.businessId, name, phone, address, governorate: gov }).select("id").single();
        customerId = created?.id ?? null;
    }

    const now = new Date().toISOString();
    const { data: order, error } = await admin.from("orders").insert({
        business_id: ctx.businessId, customer_id: customerId,
        customer_info: info,
        status: needsDeposit ? "Waiting" : "Pending", channel: "WhatsApp", tags: ["ai-sales", ...(needsDeposit ? ["needs-deposit"] : [])],
        ...(needsDeposit ? { last_attempt_note: `الـ AI عمل الأوردر من الشات وطلب ديبوزت (العميل ليه ${h.returned} مرتجع و${h.delivered} مستلم). استنى صورة التحويل.` } : { confirmed_by: "ai-sales", confirmed_at: now }),
        discount: 0, subtotal, shipping_cost: fee, actual_shipping_cost: rate, total_amount: subtotal + fee, total_cost: totalCost,
        payment_status: "Not Paid", paid_amount: 0, notes: args.notes ? String(args.notes).slice(0, 500) : null,
    }).select("id").single();
    if (error || !order) return `الأوردر ماتسجلش (${error?.message || "خطأ"}). حوّلي لزميلة.`;
    const { error: itemsError } = await admin.from("order_items").insert(lines.map(l => ({
        business_id: ctx.businessId, order_id: order.id, variant_id: l.v.id, quantity: l.qty, price_at_sale: Number(l.v.sale_price), cost_at_sale: Number(l.v.cost_price) || 0,
    })));
    if (itemsError) console.error("ai order items", itemsError.message);
    await admin.from("actions_log").insert({
        business_id: ctx.businessId, user_email: "ai-sales", action_type: "create", entity_type: "order", entity_id: order.id,
        entity_name: `Order #${order.id.slice(0, 8)}`, changes: [{ field: "Status", old_value: null, new_value: needsDeposit ? "Waiting (ديبوزت)" : "Pending (اتأكد في الشات)" }],
        metadata: { source: "whatsapp", ai: true },
    });
    ctx.orderId = order.id;
    ctx.actions.push(`أوردر ${order.id.slice(0, 8)} ${subtotal + fee}ج`);
    if (need) await onlyDeposit(ctx.businessId, order.id, ctx.phone, need);
    return JSON.stringify({
        ok: true, order: order.id.slice(0, 8), total: subtotal + fee,
        status: need ? `مستني ديبوزت ${need.amount} جنيه: السيستم بعت للعميل المبلغ وأرقام التحويل. قوليله بس يبعت صورة التحويل هنا، وماتكرريش الأرقام`
            : needsDeposit ? `محتاج ديبوزت قبل الشحن: اطلبي ${wa.deposit_amount} جنيه على انستا باي ${wa.deposit_instapay} أو محفظة ${wa.deposit_wallet} وصورة التحويل` : "اتأكد",
    });
}

async function converse(ctx: Ctx, messages: ChatMessage[]) {
    const s = ctx.settings;
    let input = 0, output = 0, cost = 0, model = s.model, final = "", error: string | null = null;
    let current = s.model;
    // The chosen model failing (free ones are often busy) or saying nothing: the fallback takes over for the rest of the reply.
    const switchToFallback = () => {
        if (!ctx.fallback || current === ctx.fallback) return false;
        current = ctx.fallback;
        for (const m of messages) delete m.reasoning_details;
        return true;
    };
    for (let turn = 0; turn < MAX_TURNS; turn++) {
        const r = await chat({ model: current, messages, tools: TOOLS(s.can_create_orders), maxTokens: 3000, temperature: 0.5, timeoutMs: isFreeModel(current) ? 40_000 : 30_000 });
        if ("error" in r) {
            if (switchToFallback()) { turn--; continue; }
            error = r.error; break;
        }
        input += r.inputTokens; output += r.outputTokens; cost += r.cost; model = r.model;
        const msg = r.message;
        if (msg.tool_calls?.length) {
            messages.push({ role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls, ...(msg.reasoning_details ? { reasoning_details: msg.reasoning_details } : {}) });
            for (const call of msg.tool_calls) {
                let args: Record<string, unknown> = {};
                try { args = JSON.parse(call.function.arguments || "{}"); } catch { /* empty */ }
                let out: string;
                try { out = await runTool(ctx, call.function.name, args); } catch (e) { out = `حصل خطأ: ${e instanceof Error ? e.message : String(e)}`; }
                messages.push({ role: "tool", tool_call_id: call.id, content: out });
            }
            continue;
        }
        if (!(msg.content || "").trim() && switchToFallback()) { turn--; continue; }
        // WhatsApp bolds with one star; models write Markdown's two, and headings.
        final = (msg.content || "").replace(/\*\*(.+?)\*\*/g, "*$1*").replace(/^#+\s*/gm, "").trim();
        break;
    }

    return { input, output, cost, model, final, error };
}

/** The chat as the model reads it: the customer as «user», the store (anyone) as «assistant». */
async function transcript(businessId: string, phone: string): Promise<ChatMessage[]> {
    const { data } = await admin.from("whatsapp_messages").select("direction, type, body, sent_by, template_name, sent_at")
        .eq("business_id", businessId).eq("customer_phone", phone).gte("sent_at", new Date(Date.now() - 4 * 86_400_000).toISOString())
        .order("sent_at", { ascending: false }).limit(30);
    const rows = (data || []).reverse();
    const out: ChatMessage[] = [];
    for (const r of rows) {
        const role = r.direction === "in" ? "user" : "assistant";
        const kind: Record<string, string> = { image: "[صورة]", audio: "[فويس]", voice: "[فويس]", video: "[فيديو]", document: "[ملف]", sticker: "[ستيكر]", location: "[لوكيشن]" };
        let text = (r.body || "").trim();
        if (kind[r.type]) text = `${kind[r.type]}${text ? ` ${text}` : ""}`;
        if (!text) continue;
        if (role === "assistant" && r.sent_by && r.sent_by.includes("@")) text = `(زميلة من الفريق) ${text}`;
        const last = out[out.length - 1];
        if (last && last.role === role) last.content = `${last.content}\n${text}`;
        else out.push({ role, content: text });
    }
    // The model expects the conversation to start with the customer.
    while (out.length && out[0].role !== "user") out.shift();
    return out;
}

async function ordersNote(businessId: string, phone: string): Promise<string> {
    const { data } = await admin.from("orders").select("id, status, created_at, total_amount, order_items(quantity, unmapped_name, variants(sku, products(name)))")
        .eq("business_id", businessId).ilike("customer_info->>phone", `%${digits(phone)}%`).order("created_at", { ascending: false }).limit(4);
    if (!data?.length) return "العميل ده مالوش أوردرات قبل كده.";
    return "أوردرات العميل (الأحدث الأول):\n" + data.map(o => {
        const items = ((o.order_items || []) as unknown as { quantity: number; unmapped_name: string | null; variants: { sku: string; products: { name: string } | null } | null }[])
            .map(i => `${i.variants?.products?.name || i.unmapped_name || "منتج"} ×${i.quantity}`).join("، ");
        return `- #${o.id.slice(0, 8)} ${String(o.created_at).slice(0, 10)} ${o.status} ${o.total_amount}ج: ${items}`;
    }).join("\n");
}

async function markChat(businessId: string, phone: string, patch: Record<string, unknown>) {
    await admin.from("ai_chats").upsert({ business_id: businessId, customer_phone: phone, updated_at: new Date().toISOString(), ...patch }, { onConflict: "business_id,customer_phone" });
}

/** Claims the chat's message so two runs never answer it twice. False: already taken. */
async function claim(businessId: string, phone: string, messageId: string): Promise<{ replies: number } | null> {
    await admin.from("ai_chats").upsert({ business_id: businessId, customer_phone: phone }, { onConflict: "business_id,customer_phone", ignoreDuplicates: true });
    const { data } = await admin.from("ai_chats").update({ handled_message_id: messageId, updated_at: new Date().toISOString() })
        .eq("business_id", businessId).eq("customer_phone", phone)
        .or(`handled_message_id.is.null,handled_message_id.neq."${messageId.replace(/"/g, "")}"`)
        .select("replies_day, replies_count");
    if (!data?.length) return null;
    return { replies: data[0].replies_day === cairoDay() ? data[0].replies_count || 0 : 0 };
}

export async function answerChat(businessId: string, phone: string, messageId: string): Promise<string> {
    const claimed = await claim(businessId, phone, messageId);
    if (!claimed) return "taken";
    const biz = await businessOf(businessId);
    const ai = aiSettingsOf(biz?.theme_config);
    const s = ai.sales;
    if (!s.enabled || !aiConfigured()) return "off";

    // The team's own numbers are not customers.
    const wa = whatsappSettingsOf(biz?.theme_config as never);
    const team = [...wa.team_alerts.members.map(m => m.phone), ...wa.supplier_feed.members.map(m => m.phone)].map(digits).filter(Boolean);
    if (team.includes(digits(phone))) return "team";

    if (claimed.replies >= s.max_replies_per_day) {
        await markChat(businessId, phone, { paused_until: new Date(Date.now() + 12 * 3_600_000).toISOString(), pause_reason: `وصل لحد ${s.max_replies_per_day} رد في اليوم` });
        return "limit";
    }
    if (s.moderator_pause_hours > 0) {
        const { count } = await admin.from("whatsapp_messages").select("id", { count: "exact", head: true })
            .eq("business_id", businessId).eq("customer_phone", phone).eq("direction", "out").like("sent_by", "%@%")
            .gte("sent_at", new Date(Date.now() - s.moderator_pause_hours * 3_600_000).toISOString());
        if (count) return "moderator";
    }

    const [products, history, orders] = await Promise.all([catalogue(businessId), transcript(businessId, phone), ordersNote(businessId, phone)]);
    if (!history.length) return "empty";
    const ctx: Ctx = { fallback: ai.fallback_model, businessId, phone, products, themeConfig: biz?.theme_config, settings: s, sentAny: false, handoff: null, orderId: null, actions: [] };
    const messages: ChatMessage[] = [{ role: "system", content: await fullPrompt(businessId, biz, s, products, orders) }, ...history];

    const { input, output, cost, model, final: said, error } = await converse(ctx, messages);
    let final = said;
    if (!final && ctx.handoff) final = "تمام 🌸 هحوّل حضرتك لزميلتي وهترد عليك في أقرب وقت.";
    let sent = false;
    if (final) sent = await reply(businessId, phone, { type: "text", text: { body: final.slice(0, 4000) } }, final, ctx.orderId, { kind: "ai_sales" }, "ai");
    await markChat(businessId, phone, {
        replies_day: cairoDay(), replies_count: claimed.replies + (sent || ctx.sentAny ? 1 : 0),
        ...(ctx.handoff ? { paused_until: new Date(Date.now() + 24 * 3_600_000).toISOString(), pause_reason: `اتحوّل لزميلة: ${ctx.handoff}` } : {}),
    });
    await logRun({
        businessId, kind: "sales", phone, orderId: ctx.orderId, model, inputTokens: input, outputTokens: output, cost,
        ok: !error && (sent || ctx.sentAny || !!ctx.handoff), error,
        summary: [ctx.handoff ? `حوّل لزميلة: ${ctx.handoff}` : "", ...ctx.actions, final ? `ردّ: ${final.slice(0, 160)}` : ""].filter(Boolean).join(" · "),
    });
    return error ? `error: ${error}` : ctx.handoff ? "handoff" : sent ? "answered" : "silent";
}

async function fullPrompt(businessId: string, biz: { name?: string | null; theme_config?: unknown } | null, s: SalesSettings, products: Product[], orders: string) {
    const today = new Date().toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Cairo" });
    return `${systemPrompt(biz?.name || "زُهى", s, products, biz?.theme_config, s.can_create_orders, await noInspectionLine(businessId))}\n\n${orders}\nالنهارده: ${today}.`;
}

/**
 * Settings → «جرّب البائع»: the owner plays the customer. Same prompt and
 * tools, with the settings as typed (saved or not); nothing is sent and no
 * order is made. The run's cost is logged like any other.
 */
export async function testReply(businessId: string, conversation: { role: "user" | "assistant"; content: string }[], settings: Partial<SalesSettings>) {
    const biz = await businessOf(businessId);
    const ai = aiSettingsOf(biz?.theme_config);
    const s = { ...ai.sales, ...settings };
    if (!aiConfigured()) return { error: "مفتاح OpenRouter مش متسجل على السيرفر (OPENROUTER_API_KEY)." };
    const products = await catalogue(businessId);
    const ctx: Ctx = { dryRun: true, fallback: ai.fallback_model, businessId, phone: "test", products, themeConfig: biz?.theme_config, settings: s, sentAny: false, handoff: null, orderId: null, actions: [] };
    const history = conversation.filter(m => m.content.trim()).map(m => ({ role: m.role, content: m.content.trim() }) as ChatMessage);
    const r = await converse(ctx, [{ role: "system", content: await fullPrompt(businessId, biz, s, products, "ده عميل تجريبي، مالوش أوردرات.") }, ...history]);
    await logRun({ businessId, kind: "sales", phone: "test", model: r.model, inputTokens: r.input, outputTokens: r.output, cost: r.cost, ok: !r.error, error: r.error, summary: `تجربة من الإعدادات · ${r.final.slice(0, 120)}` });
    return { reply: r.final || (ctx.handoff ? "تمام 🌸 هحوّل حضرتك لزميلتي وهترد عليك في أقرب وقت." : ""), actions: ctx.actions, handoff: ctx.handoff, cost: r.cost, error: r.error };
}

/** The chats due now, answered one by one within the function's time. */
export async function runSalesReplies(budgetMs = 50_000): Promise<{ phone: string; result: string }[]> {
    const started = Date.now();
    const { data, error } = await admin.rpc("ai_sales_due_chats", { p_limit: 8 });
    if (error) { console.error("ai due chats", error.message); return []; }
    const out: { phone: string; result: string }[] = [];
    for (const row of (data || []) as { business_id: string; customer_phone: string; wa_message_id: string }[]) {
        if (Date.now() - started > budgetMs - 25_000) break;
        try { out.push({ phone: row.customer_phone, result: await answerChat(row.business_id, row.customer_phone, row.wa_message_id) }); }
        catch (e) { console.error("ai sales", e); out.push({ phone: row.customer_phone, result: "error" }); }
    }
    return out;
}
