"use client";

import { NewProducts, Waiting } from "@/components/new-products/new-products";
import { useBusiness } from "@/contexts/BusinessContext";

/** «منتجات جديدة»: what the suppliers posted that is worth trying, found twice a day (lib/finder/run.ts). */
export default function NewProductsPage() {
    const { activeBusiness } = useBusiness();
    return activeBusiness ? <NewProducts key={activeBusiness.id} businessId={activeBusiness.id} /> : <Waiting />;
}
