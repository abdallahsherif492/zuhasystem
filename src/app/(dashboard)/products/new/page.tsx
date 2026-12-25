"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ProductEditor } from "@/components/products/product-editor";

/** ?from=<id> of «منتجات جديدة» fills the form. */
function NewProduct() {
    return <ProductEditor from={useSearchParams().get("from")} />;
}
export default function NewProductPage() {
    return <Suspense><NewProduct /></Suspense>;
}
