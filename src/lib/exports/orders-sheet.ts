import { supabase } from "@/lib/supabase";
import { governorateArabic, normalizeGovernorate } from "@/lib/governorates";

/**
 * The selected orders as an Excel sheet (logistics «سحب شيت»): one row an
 * order, with what a courier or the warehouse needs, in the order they were
 * picked on the page.
 */

type Row = {
    id: string; created_at: string; status: string; total_amount: number | null; paid_amount: number | null; payment_status: string | null;
    shipping_cost: number | null; notes: string | null; courier_code: string | null;
    customer_info: { name?: string; phone?: string; phone2?: string; governorate?: string; address?: string } | null;
    shipping_company: { name: string | null } | null;
    items: { quantity: number | null; price_at_sale: number | null; unmapped_name: string | null; variant: { sku: string | null; title: string | null; product: { name: string | null } | null } | null }[];
};

export async function downloadOrdersSheet(businessId: string, ids: string[]): Promise<number> {
    const rows: Row[] = [];
    for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("orders")
            .select("id, created_at, status, total_amount, paid_amount, payment_status, shipping_cost, notes, courier_code, customer_info, shipping_company:shipping_companies(name), items:order_items(quantity, price_at_sale, unmapped_name, variant:variants(sku, title, product:products(name)))")
            .eq("business_id", businessId).in("id", ids.slice(i, i + 200));
        if (error) throw error;
        rows.push(...((data || []) as unknown as Row[]));
    }
    const at = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));

    const sheet = rows.map(o => {
        const ci = o.customer_info || {};
        const total = Number(o.total_amount) || 0;
        const paid = o.payment_status === "Paid" ? total : Number(o.paid_amount) || 0;
        const items = (o.items || []).map(it => {
            const v = it.variant;
            const label = v?.sku || [v?.product?.name, v?.title && v.title !== "Default" ? v.title : null].filter(Boolean).join(" - ") || it.unmapped_name || "منتج";
            return `${label} × ${it.quantity || 1}`;
        });
        return {
            "رقم الأوردر": o.id.slice(0, 8).toUpperCase(),
            "التاريخ": new Date(o.created_at).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" }),
            "الحالة": o.status,
            "العميل": ci.name || "",
            "الموبايل": ci.phone || "",
            "موبايل 2": ci.phone2 || "",
            "المحافظة": governorateArabic(normalizeGovernorate(ci.governorate)) || ci.governorate || "",
            "العنوان": ci.address || "",
            "المنتجات": items.join("، "),
            "عدد القطع": (o.items || []).reduce((a, it) => a + Math.max(0, Number(it.quantity) || 0), 0),
            "الإجمالي": total,
            "الشحن": Number(o.shipping_cost) || 0,
            "المدفوع": paid,
            "المطلوب تحصيله": Math.max(0, total - paid),
            "شركة الشحن": o.shipping_company?.name || "",
            "رقم البوليصة": o.courier_code || "",
            "ملاحظات": o.notes || "",
        };
    });

    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(sheet);
    ws["!cols"] = [10, 11, 12, 18, 13, 13, 12, 40, 40, 9, 10, 8, 9, 12, 12, 14, 30].map(wch => ({ wch }));
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, "الأوردرات");
    XLSX.writeFile(wb, `orders_${rows.length}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    return rows.length;
}
