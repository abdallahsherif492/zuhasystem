import { admin, graph, type accountOf } from "@/lib/whatsapp/server";
import { TEMPLATES, brandOf, imageLink, isZuha, templateFor, templatePayload } from "@/lib/whatsapp/templates";
import { GRAPH, WHATSAPP_APP_ID } from "@/lib/whatsapp/config";

/** The templates at Meta: their list with the review's state, and sending the system's own that are not there yet. */

export async function statuses(wabaId: string, token: string) {
    const res = await graph(`${wabaId}/message_templates?fields=id,name,status,category,language,rejected_reason,components&limit=200`, token);
    return (res.body?.data || []) as { id: string; name: string; status: string; category: string; language: string; rejected_reason?: string; components?: unknown[] }[];
}

/** A product photo uploaded to Meta as the sample a photo-header template needs. */
export async function sampleImageHandle(businessId: string, token: string, fixed?: string, appId: string = WHATSAPP_APP_ID): Promise<string | null> {
    const { data } = fixed ? { data: [{ image_url: fixed }] } : await admin.from("products").select("image_url").eq("business_id", businessId).not("image_url", "is", null).limit(1);
    const url = data?.[0]?.image_url as string | undefined;
    if (!url) return null;
    const img = await fetch(url, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!img?.ok) return null;
    const bytes = Buffer.from(await img.arrayBuffer());
    const type = img.headers.get("content-type")?.split(";")[0] || "image/jpeg";
    const start = await fetch(`${GRAPH}/${appId}/uploads?file_name=sample&file_length=${bytes.length}&file_type=${encodeURIComponent(type)}&access_token=${token}`, { method: "POST" })
        .then(r => r.json()).catch(() => null) as { id?: string } | null;
    if (!start?.id) return null;
    const done = await fetch(`${GRAPH}/${start.id}`, { method: "POST", headers: { Authorization: `OAuth ${token}`, file_offset: "0" }, body: bytes })
        .then(r => r.json()).catch(() => null) as { h?: string } | null;
    return done?.h || null;
}

type Account = NonNullable<Awaited<ReturnType<typeof accountOf>>>;
/** Submits the system's templates Meta does not have yet (with `only`, just those). */
export async function submitTemplates(businessId: string, account: Account, only?: string[]): Promise<{ name: string; ok: boolean; error?: string }[]> {
    // Each business's own name, site and picture in the texts (Layla Home is not Zuha Store).
    const { data: biz } = await admin.from("businesses").select("name, theme_config").eq("id", businessId).maybeSingle();
    const brand = brandOf(biz?.name, biz?.theme_config);
    const existing = await statuses(account.waba_id, account.token);
    const byName = new Map(existing.map(t => [t.name, t]));
    const results: { name: string; ok: boolean; error?: string }[] = [];
    for (const raw of TEMPLATES) {
        if (only?.length && !only.includes(raw.name)) continue;
        const t = templateFor(raw, brand);
        const there = byName.get(t.name);
        // Already at Meta: left alone, unless it carries another business's name (submitted
        // before the texts followed the business) and Meta lets it be edited (not while in review).
        if (there) {
            const bodyNow = ((there.components || []) as { type: string; text?: string }[]).find(c => c.type === "BODY")?.text || "";
            const wrong = !isZuha(brand) && (/Zuha Store|zuhastore\.com/i.test(JSON.stringify(there.components || [])));
            if (!wrong) continue;
            if (!["APPROVED", "REJECTED", "PAUSED"].includes(there.status)) { results.push({ name: t.name, ok: false, error: `فيه اسم زُهى، وMeta لسه بتراجعه: اضغط تاني بعد ما يتوافق عليه وهيتصلّح (${bodyNow ? "النص" : "الصورة"}).` }); continue; }
            let handle: string | undefined;
            if (t.imageHeader) handle = (await sampleImageHandle(businessId, account.token, t.fixedImage ? imageLink(t.fixedImage) : undefined, account.app_id || undefined)) || undefined;
            const { components } = templatePayload(raw, handle, brand);
            const res = await graph(`${there.id}`, account.token, { method: "POST", body: JSON.stringify({ components }) });
            results.push({ name: t.name, ok: res.ok, error: res.ok ? undefined : res.body?.error?.error_user_msg || res.body?.error?.message });
            continue;
        }
        let handle: string | undefined;
        if (t.imageHeader) {
            handle = (await sampleImageHandle(businessId, account.token, t.fixedImage ? imageLink(t.fixedImage) : undefined, account.app_id || undefined)) || undefined;
            if (!handle) { results.push({ name: t.name, ok: false, error: "مفيش صورة منتج لسه (بتتجاب مع أول أوردر من المتجر)" }); continue; }
        }
        const res = await graph(`${account.waba_id}/message_templates`, account.token, { method: "POST", body: JSON.stringify(templatePayload(raw, handle, brand)) });
        results.push({ name: t.name, ok: res.ok, error: res.ok ? undefined : res.body?.error?.error_user_msg || res.body?.error?.message });
    }
    return results;
}
