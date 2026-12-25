import { redirect } from "next/navigation";

/** Moved to «منتجات جديدة»; links in old WhatsApp messages still land here. */
export default function SupplierProductsPage() {
    redirect("/new-products");
}
