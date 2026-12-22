"use client";

import { useState } from "react";
import { Bookmark, ChevronDown, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/**
 * Reserving a Prepared order for a courier. The reservation is the order's
 * own shipping_company_id, set before it ships: nothing is sent to anyone,
 * and the couriers' accounts count only what was delivered or came back.
 */

/** The filter value for orders with no shipping company. */
export const NO_COURIER = "none";

export interface Company { id: string; name: string }
/** A colour a company, the same one its send window has; grey when it has none. */
export type CompanyDots = Record<string, string>;

const Dot = ({ id, dots }: { id: string; dots: CompanyDots }) => <span className={cn("h-3 w-3 shrink-0 rounded-full", dots[id] || "bg-slate-400")} />;

/** The courier filter on top of the page: a button a courier with its number of orders, for the status picked. */
export function CourierBar({ ar, companies, dots, counts, selected, onSelect, preparedCount, preparedOnly, onPreparedOnly }: {
    ar: boolean; companies: Company[]; dots: CompanyDots;
    /** Orders per company id (and NO_COURIER) that pass every other filter. */
    counts: Map<string, number>;
    selected: string[]; onSelect: (ids: string[]) => void;
    preparedCount: number; preparedOnly: boolean; onPreparedOnly: () => void;
}) {
    const c = (a: string, e: string) => (ar ? a : e);
    // Couriers with orders here, and the ones we send to by API even at zero.
    const shown = companies.filter(x => counts.get(x.id) || dots[x.id] || selected.includes(x.id))
        .sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0));
    const total = [...counts.values()].reduce((s, n) => s + n, 0);
    const chip = (on: boolean) => cn("flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
        on ? "border-primary bg-primary text-primary-foreground" : "bg-white hover:bg-muted dark:bg-card");
    const only = (id: string) => selected.length === 1 && selected[0] === id;
    const pick = (id: string) => onSelect(only(id) ? [] : [id]);
    return (
        <div className="flex flex-wrap items-center gap-2" dir={ar ? "rtl" : "ltr"}>
            <span className="flex items-center gap-1.5 text-sm font-bold"><Truck className="h-4 w-4" />{c("شركة الشحن", "Courier")}</span>
            <button type="button" aria-pressed={preparedOnly} onClick={onPreparedOnly} className={cn(chip(preparedOnly), !preparedOnly && "border-dashed")}>
                <Bookmark className="h-4 w-4" />{c("الـ Prepared بس", "Prepared only")}<span className="tabular-nums opacity-80">{preparedCount}</span>
            </button>
            <span className="mx-1 h-6 w-px bg-border" aria-hidden />
            <button type="button" aria-pressed={!selected.length} onClick={() => onSelect([])} className={chip(!selected.length)}>{c("الكل", "All")}<span className="tabular-nums opacity-80">{total}</span></button>
            {shown.map(x => (
                <button key={x.id} type="button" aria-pressed={selected.includes(x.id)} onClick={() => pick(x.id)} className={chip(selected.includes(x.id))}>
                    <Dot id={x.id} dots={dots} />{x.name}<span className="tabular-nums opacity-80">{counts.get(x.id) || 0}</span>
                </button>
            ))}
            <button type="button" aria-pressed={selected.includes(NO_COURIER)} onClick={() => pick(NO_COURIER)} className={chip(selected.includes(NO_COURIER))}>
                {preparedOnly ? c("مش محجوز", "Not reserved") : c("من غير شركة", "No courier")}<span className="tabular-nums opacity-80">{counts.get(NO_COURIER) || 0}</span>
            </button>
        </div>
    );
}

/** The selected orders' reservation: set, moved to another courier, or taken off. */
export function ReserveMenu({ ar, companies, dots, onReserve }: { ar: boolean; companies: Company[]; dots: CompanyDots; onReserve: (companyId: string | null) => void }) {
    const c = (a: string, e: string) => (ar ? a : e);
    return (
        <DropdownMenu dir={ar ? "rtl" : "ltr"}>
            <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="h-8 gap-1.5 bg-white"><Bookmark className="h-3.5 w-3.5" />{c("احجز لشركة", "Reserve for")}<ChevronDown className="h-3.5 w-3.5" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-96 w-56 overflow-y-auto">
                <DropdownMenuLabel>{c("احجز الـ Prepared لأنهي شركة؟", "Reserve Prepared orders for?")}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {[...companies].sort((a, b) => Number(!!dots[b.id]) - Number(!!dots[a.id])).map(x => (
                    <DropdownMenuItem key={x.id} className="gap-2 py-2 font-semibold" onSelect={() => onReserve(x.id)}><Dot id={x.id} dots={dots} />{x.name}</DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem className="py-2" onSelect={() => onReserve(null)}>{c("شيل الحجز", "Remove the reservation")}</DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

/** Moving orders to Prepared: the courier is picked in the same step, and nothing is saved before it. */
export function PrepareDialog({ ar, count, stock, current, companies, dots, onClose, onConfirm }: {
    ar: boolean;
    /** How many orders; the dialog is open while there are any. */
    count: number;
    /** Some of them leave the shelf with this move. */
    stock: boolean;
    /** The courier they all have already, if it is one. */
    current: string | null;
    companies: Company[]; dots: CompanyDots;
    onClose: () => void;
    /** undefined: leave each order's courier as it is. */
    onConfirm: (companyId?: string) => void;
}) {
    return (
        <Dialog open={count > 0} onOpenChange={o => { if (!o) onClose(); }}>
            {count > 0 && <PrepareBody {...{ ar, count, stock, current, companies, dots, onClose, onConfirm }} />}
        </Dialog>
    );
}

const LATER = "later";

function PrepareBody({ ar, count, stock, current, companies, dots, onClose, onConfirm }: Parameters<typeof PrepareDialog>[0]) {
    const c = (a: string, e: string) => (ar ? a : e);
    const [pick, setPick] = useState<string | null>(current); // null: nothing picked yet, LATER: on purpose;
    const box = (on: boolean) => cn("flex items-center gap-2 rounded-lg border-2 px-3 py-2.5 text-start text-sm font-semibold transition-colors", on ? "border-primary bg-primary/10" : "hover:bg-muted");
    const name = companies.find(x => x.id === pick)?.name;
    return (
        <DialogContent dir={ar ? "rtl" : "ltr"}>
            <DialogHeader>
                <DialogTitle>{c(count === 1 ? "تحويل الأوردر لـ Prepared: لأنهي شركة شحن؟" : `تحويل ${count} أوردر لـ Prepared: لأنهي شركة شحن؟`, `Mark ${count} Prepared: for which courier?`)}</DialogTitle>
                <DialogDescription>
                    {stock && c("أول ما تأكد، الكمية هتتخصم من المخزون. ", "Confirming deducts the stock. ")}
                    {c("الحجز مش بيبعت حاجة للشركة، وتقدر تغيّره بعدين.", "Reserving sends nothing to the courier, and can be changed later.")}
                </DialogDescription>
            </DialogHeader>
            <div className="grid max-h-[50vh] grid-cols-2 gap-2 overflow-y-auto py-1">
                {[...companies].sort((a, b) => Number(!!dots[b.id]) - Number(!!dots[a.id])).map(x => (
                    <button key={x.id} type="button" aria-pressed={pick === x.id} onClick={() => setPick(x.id)} className={box(pick === x.id)}><Dot id={x.id} dots={dots} />{x.name}</button>
                ))}
                <button type="button" aria-pressed={pick === LATER} onClick={() => setPick(LATER)} className={cn(box(pick === LATER), "col-span-2")}>
                    {c("من غير ما أحدد شركة دلوقتي", "Not decided yet")}
                </button>
            </div>
            <DialogFooter className="gap-2">
                <Button variant="outline" onClick={onClose}>{c("إلغاء", "Cancel")}</Button>
                <Button disabled={!pick} onClick={() => onConfirm(pick && pick !== LATER ? pick : undefined)}>
                    {!pick ? c("اختار الشركة الأول", "Pick a courier first") : name ? c(`حوّل لـ Prepared واحجز لـ ${name}`, `Mark Prepared for ${name}`) : c("حوّل لـ Prepared من غير حجز", "Mark Prepared, no courier")}
                </Button>
            </DialogFooter>
        </DialogContent>
    );
}
