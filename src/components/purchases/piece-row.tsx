"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ShoppingCart } from "lucide-react";
import { cn } from "@/lib/utils";
import { loadSupplierPrices, postedWord, savingOn, type SupplierOffer, type SupplierPrices } from "@/lib/purchases/supplier-prices";

/** One product of the Purchases page's lists: its picture, what a piece costs us, who has it on Telegram and for how much, and what to buy. */

const money = (n: number) => `${Math.round(n).toLocaleString("en-US")} ج`;
const NONE: SupplierPrices = new Map();

/** Empty until they arrive, and when there are none. */
export function useSupplierPrices(businessId: string | undefined): SupplierPrices {
    const [read, setRead] = useState<{ of: string; prices: SupplierPrices } | null>(null);
    useEffect(() => {
        let gone = false;
        if (businessId) loadSupplierPrices(businessId).then(prices => { if (!gone) setRead({ of: businessId, prices }); });
        return () => { gone = true; };
    }, [businessId]);
    return read && read.of === businessId ? read.prices : NONE;
}

export function ProductPicture({ src, size = 56 }: { src: string | null; size?: number }) {
    const [failed, setFailed] = useState(false);
    return (
        <div className="shrink-0 overflow-hidden rounded-lg border bg-muted/40" style={{ width: size, height: size }}>
            {src && !failed
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={src} alt="" loading="lazy" className="h-full w-full object-contain" onError={() => setFailed(true)} />
                : <div className="flex h-full w-full items-center justify-center text-muted-foreground"><ShoppingCart className="h-5 w-5" /></div>}
        </div>
    );
}

/** Who we buy the product from (products.vendor), set on the product's page. */
export function VendorChip({ name }: { name: string }) {
    return <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800 dark:bg-violet-950 dark:text-violet-300" dir="auto">{name}</span>;
}

/** Who has it on Telegram, the lowest first; each opens its post. */
function Offers({ offers, cost, buy }: { offers: SupplierOffer[]; cost: number; buy: number }) {
    const each = buy > 0 ? savingOn(offers, cost) : 0;
    return (
        <div>
            <p className="mb-1 text-xs text-muted-foreground">
                الموردين على التليجرام
                {each > 0 && <span className="font-semibold text-emerald-700 dark:text-emerald-400">، أقل من سعرنا بـ {money(each)}{buy > 1 && ` (${money(each * buy)} في الـ ${buy})`}</span>}
            </p>
            <ul className="flex flex-wrap gap-1.5">
                {offers.map(o => (
                    <li key={o.vendor}>
                        <a href={o.url} target="_blank" rel="noreferrer" title="افتح البوست على التليجرام"
                            className="pointer-events-auto relative block rounded-lg border bg-background px-2.5 py-1 leading-tight outline-none hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring">
                            <span className="flex items-baseline gap-1.5"><b className={cn("tabular-nums", cost > 0 && o.cost < cost && "text-emerald-700 dark:text-emerald-400")}>{money(o.cost)}</b><span className="text-sm">{o.vendor}</span></span>
                            <span className="block text-[11px] text-muted-foreground">{postedWord(o.at)}{o.pack && ` (${o.pack})`}</span>
                        </a>
                    </li>
                ))}
            </ul>
        </div>
    );
}

export interface PieceRowProps {
    image: string | null; title: string; /** Code and colour. */ code: string; vendor?: string | null; note?: ReactNode;
    /** What a piece costs us; 0 when nobody wrote it. */ cost: number;
    needLabel: string; need: number; stock: number; /** Pieces to buy: 0 when the shelf has them. */ buy: number; action: ReactNode;
    offers: SupplierOffer[]; onOpen?: () => void; openLabel?: string;
}

export function PieceRow({ image, title, code, vendor, note, cost, needLabel, need, stock, buy, action, offers, onOpen, openLabel }: PieceRowProps) {
    return (
        // The whole row opens its orders; the suppliers' links stand over that button.
        <div className={cn("relative flex flex-wrap items-center gap-x-5 gap-y-3 p-3", onOpen && "hover:bg-muted/40", buy > 0 && "border-s-4 border-s-red-500")}>
            {onOpen && <button type="button" onClick={onOpen} aria-label={openLabel || title} className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" />}
            <div className={cn("pointer-events-none flex min-w-0 basis-64 items-center gap-3", offers.length ? "grow xl:max-w-sm" : "grow")}>
                <ProductPicture src={image} />
                <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold" title={title}>{title}</p>
                    <p className="truncate text-start text-xs text-muted-foreground"><bdi>{code}</bdi></p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">{note}{vendor && <VendorChip name={vendor} />}</p>
                </div>
            </div>
            {offers.length > 0 && <div className="pointer-events-none order-last min-w-0 basis-full xl:order-none xl:basis-0 xl:grow"><Offers offers={offers} cost={cost} buy={buy} /></div>}
            <div className="pointer-events-none ms-auto flex items-center gap-3 text-center text-sm tabular-nums sm:gap-4">
                <span className="min-w-16 whitespace-nowrap sm:min-w-20"><span className="block text-xs text-muted-foreground">سعر القطعة</span>{cost > 0 ? <b className="text-lg">{money(cost)}</b> : <span className="block py-1 text-xs font-semibold text-amber-700 dark:text-amber-400">مش متسجل</span>}</span>
                <span className="min-w-9 sm:min-w-12"><span className="block text-xs text-muted-foreground">{needLabel}</span><b className={cn("text-lg", need > stock && "text-red-600 dark:text-red-400")}>{need}</b></span>
                <span className="min-w-12 whitespace-nowrap"><span className="block text-xs text-muted-foreground">في المخزن</span><b className="text-lg">{stock}</b></span>
                {action}
            </div>
        </div>
    );
}

/** «اشتري 8», and what they cost at our price. */
export function BuyTag({ pieces, cost }: { pieces: number; cost: number }) {
    return (
        <span className="min-w-28 rounded-xl bg-red-600 px-3 py-1.5 text-white">
            <b className="block text-lg leading-tight">اشتري {pieces}</b>
            <span className="block text-xs opacity-90">{cost > 0 ? money(pieces * cost) : "من غير تكلفة"}</span>
        </span>
    );
}
