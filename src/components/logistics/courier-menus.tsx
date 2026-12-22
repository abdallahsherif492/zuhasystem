"use client";

import { ChevronDown, FileSpreadsheet, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { SheetCourier } from "@/components/logistics/telegraph-sheet-dialog";

export type MenuCourier = SheetCourier | "turbo";
/** The colours are the ones on each courier's own window. */
const COURIERS: { key: MenuCourier; ar: string; en: string; dot: string }[] = [
    { key: "telegraph", ar: "تليغراف", en: "Telegraph", dot: "bg-sky-600" },
    { key: "engez", ar: "انجز", en: "Engez", dot: "bg-emerald-700" },
    { key: "kangaroo", ar: "كانجارو", en: "Kangaroo", dot: "bg-amber-700" },
    { key: "turbo", ar: "تربو", en: "Turbo", dot: "bg-orange-600" },
];

/** What the selected orders can do on the logistics page, in two menus: go to a courier by API, or into its upload sheet. */
export function CourierMenus({ ar, enabled, exporting, onSend, onSheet, onExport }: {
    ar: boolean;
    /** The couriers switched on in Settings: only these can be sent to. */
    enabled: Record<MenuCourier, boolean>;
    exporting: boolean;
    onSend: (courier: MenuCourier) => void;
    onSheet: (courier: SheetCourier) => void;
    /** The plain orders sheet, for no courier. */
    onExport: () => void;
}) {
    const c = (a: string, e: string) => (ar ? a : e);
    const dir = ar ? "rtl" : "ltr";
    const sendTo = COURIERS.filter(x => enabled[x.key]);
    return (
        <>
            {sendTo.length > 0 && (
                <DropdownMenu dir={dir}>
                    <DropdownMenuTrigger asChild>
                        <Button size="sm" className="h-8 gap-1.5"><Send className="h-3.5 w-3.5" />{c("ارسال لشركة الشحن", "Send to courier")}<ChevronDown className="h-3.5 w-3.5" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuLabel>{c("هتبعت لأنهي شركة؟", "Send to which courier?")}</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {sendTo.map(x => (
                            <DropdownMenuItem key={x.key} className="gap-2 py-2 font-semibold" onSelect={() => onSend(x.key)}>
                                <span className={`h-3 w-3 rounded-full ${x.dot}`} />{c(x.ar, x.en)}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
            <DropdownMenu dir={dir}>
                <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="h-8 gap-1.5 bg-white" disabled={exporting}>
                        {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}{c("سحب شيت", "Get sheet")}<ChevronDown className="h-3.5 w-3.5" />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuLabel>{c("شيت أنهي شركة؟", "Which courier's sheet?")}</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {COURIERS.filter(x => x.key !== "turbo").map(x => (
                        <DropdownMenuItem key={x.key} className="gap-2 py-2 font-semibold" onSelect={() => onSheet(x.key as SheetCourier)}>
                            <span className={`h-3 w-3 rounded-full ${x.dot}`} />{c(x.ar, x.en)}
                        </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="gap-2 py-2" onSelect={onExport}>
                        <FileSpreadsheet className="h-3.5 w-3.5" />{c("شيت الأوردرات العادي", "Plain orders sheet")}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </>
    );
}
