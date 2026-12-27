"use client";

import { Assistant } from "@/components/assistant/assistant";
import { Waiting } from "@/components/new-products/new-products";
import { useBusiness } from "@/contexts/BusinessContext";

/** «مساعد البحث»: products, competitors, videos and pictures, asked for in words (lib/finder/ask-run.ts). */
export default function AssistantPage() {
    const { activeBusiness } = useBusiness();
    return activeBusiness ? <Assistant key={activeBusiness.id} businessId={activeBusiness.id} /> : <Waiting />;
}
