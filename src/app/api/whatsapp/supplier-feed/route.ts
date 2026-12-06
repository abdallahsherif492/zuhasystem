import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";

/**
 * Settings → WhatsApp → «الموردين»: the last products the twice-a-day task
 * judged (scripts/supplier-feed), sent or not, with why. Owners and admins.
 * GET ?business_id=&limit=
 */
export async function GET(request: Request) {
    const url = new URL(request.url);
    const businessId = url.searchParams.get("business_id");
    if (!businessId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    const { data: me } = await admin.from("business_users").select("role").eq("business_id", businessId).ilike("user_email", who.email).maybeSingle();
    if (!["owner", "admin", "super admin"].includes(String(me?.role || "").toLowerCase().replace(/_/g, " "))) return NextResponse.json({ error: "الأونر أو الأدمن بس." }, { status: 403 });
    const limit = Math.min(200, Number(url.searchParams.get("limit")) || 60);
    // full=1: «منتجات الموردين» (whatsapp/supplier-products): the products picked, with every picture and their texts.
    const full = url.searchParams.get("full") === "1";
    let q = admin.from("supplier_feed")
        .select(`id, key, vendor, source_url, verdict, score, name, sku, price, cost, status, sent_to, decision, photos, created_at${full ? ", message, evaluation" : ""}`)
        .eq("business_id", businessId).order("created_at", { ascending: false }).limit(limit);
    if (full) q = q.neq("verdict", "reject").not("message", "is", null);
    const { data, error } = await q;
    // Before 20261207 the table is not there: nothing to show yet.
    if (error) return NextResponse.json({ rows: [], missing: /supplier_feed|does not exist|schema cache/i.test(error.message) });
    const rows = (data || []) as unknown as { photos: string[] | null }[];
    return NextResponse.json({ rows: rows.map(r => ({ ...r, photo: (r.photos || [])[0] || null, photos: full ? r.photos || [] : undefined })) });
}
