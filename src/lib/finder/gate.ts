import { NextResponse } from "next/server";
import { isAdsManager } from "@/lib/ads/meta-api";
import { memberOf } from "@/lib/whatsapp/server";

/** Who may open «منتجات جديدة»: owners and admins, it holds costs and margins. */

export const no = (error: string, status = 400) => NextResponse.json({ error }, { status });
export async function allowed(businessId: string | null | undefined): Promise<{ email: string } | NextResponse> {
    if (!businessId) return no("بيانات ناقصة.");
    const who = await memberOf(businessId);
    if ("error" in who) return no(who.error, who.status);
    return await isAdsManager(businessId, who.email) ? who : no("الأونر أو الأدمن بس.", 403);
}
