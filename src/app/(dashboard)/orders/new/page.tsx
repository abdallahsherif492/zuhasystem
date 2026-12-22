"use client";

import { customerShippingFee } from "@/lib/orders/customer-shipping";
import { activeCatalog } from "@/lib/products";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatCurrency } from "@/lib/utils";
import { validateStock } from "@/lib/inventory";
import { ProductWithVariants, Variant } from "@/types";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardFooter,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";

import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from "@/components/ui/command";
import { Check, ChevronsUpDown, Loader2, Trash2, ShoppingCart, Search, PlusCircle, UserPlus, Calculator, Calendar as CalendarIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { toast } from "sonner";
import { Calendar } from "@/components/ui/calendar";

interface CartItem {
    variantId: string;
    productName: string;
    variantTitle: string;
    sale_price: number;
    cost_price: number;
    quantity: number;
    maxStock: number;
    trackInventory: boolean;
    /** Set on the lines a bundle was written as (lib/bundles.ts). */
    bundleVariantId?: string;
    bundleLabel?: string;
}

const GOVERNORATES = [
    "Cairo", "New Cairo", "Giza", "Alexandria", "Dakahlia", "Red Sea", "Beheira", "Fayoum",
    "Gharbiya", "Ismailia", "Monufia", "Minya", "Qaliubiya", "New Valley", "Suez",
    "Aswan", "Assiut", "Beni Suef", "Port Said", "Damietta", "Sharkia", "South Sinai",
    "Kafr Al Sheikh", "Matrouh", "Luxor", "Qena", "North Sinai", "Sohag"
];

const CHANNELS = ["Facebook", "Instagram", "Tiktok", "Tiktok Website", "Website", "Whatsapp"];

import { useBusiness } from "@/contexts/BusinessContext";
import { ClosedBySelect } from "@/components/orders/closed-by-select";
import { logBusinessAction } from "@/lib/logs/actions-logger";
import { orderLogName } from "@/lib/logs/order-log-name";
import { BundlePicker, BundleTag } from "@/components/bundles/bundle-picker";
import { bundleLabel, expandBundle, loadBundles, type Bundle, type BundleVariant } from "@/lib/bundles";

export default function NewOrderPage() {
    const { activeBusiness, currentUser } = useBusiness();

    const router = useRouter();
    const [products, setProducts] = useState<ProductWithVariants[]>([]);
    const [bundles, setBundles] = useState<Bundle[]>([]);
    const [loading, setLoading] = useState(true);
    const [cart, setCart] = useState<CartItem[]>([]);
    const [submitting, setSubmitting] = useState(false);

    // Customer State
    const [customerName, setCustomerName] = useState("");
    const [customerPhone, setCustomerPhone] = useState("");
    const [customerPhone2, setCustomerPhone2] = useState("");
    const [customerAddress, setCustomerAddress] = useState("");
    const [customerGov, setCustomerGov] = useState("");
    const [isNewCustomer, setIsNewCustomer] = useState(true);
    const [existingCustomers, setExistingCustomers] = useState<any[]>([]);
    const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);

    // Transaction Integration
    const [showTransactionDialog, setShowTransactionDialog] = useState(false);
    const [completedOrder, setCompletedOrder] = useState<{ id: string, amount: number, cName: string, cPhone: string } | null>(null);
    const [transactionAccount, setTransactionAccount] = useState<string>("");
    const [transactionLoading, setTransactionLoading] = useState(false);

    // Order Details State
    const [orderType, setOrderType] = useState<"new" | "replacement" | "return">("new");
    const [shippingPayer, setShippingPayer] = useState<"customer" | "store">("customer");
    const [channel, setChannel] = useState("Facebook");
    // Whoever is keying the order in is nearly always the one who closed it, so
    // default to them. Left changeable for the case where someone enters an
    // order on a colleague's behalf — an empty default would have meant most
    // orders going unattributed and the league sitting near-empty.
    const [closedBy, setClosedBy] = useState<string | null>(null);
    const [shippingCost, setShippingCost] = useState(0);
    const [discount, setDiscount] = useState(0);
    const [tags, setTags] = useState("");
    const [notes, setNotes] = useState("");
    const [orderDate, setOrderDate] = useState<Date>(new Date());
    const [paymentStatus, setPaymentStatus] = useState("Not Paid");
    const [paidAmount, setPaidAmount] = useState(0);

    // Cart Selection State
    const [selectedProduct, setSelectedProduct] = useState<string>("");
    const [selectedVariant, setSelectedVariant] = useState<string>("");
    const [quantity, setQuantity] = useState<number>(1);
    const [customPrice, setCustomPrice] = useState<number>(0);
    const [itemDirection, setItemDirection] = useState<"send" | "receive">("send");

    const activeProduct = products.find((p) => p.id === selectedProduct);
    const activeVariant = activeProduct?.variants.find(
        (v) => v.id === selectedVariant
    );

    const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);

    useEffect(() => {
        if (activeVariant) {
            setCustomPrice(activeVariant.sale_price);
        }
    }, [activeVariant]);

    useEffect(() => {
        if (activeBusiness) {
            fetchProducts();
            loadBundles(supabase, activeBusiness.id).then(r => setBundles(r.bundles));
            searchCustomers("");
            fetchAccounts();
        }
    }, [activeBusiness]);

    useEffect(() => {
        if (currentUser?.email) setClosedBy(prev => prev ?? currentUser.email!);
    }, [currentUser]);

    // Arriving from a missed order (/platform-orders/missed): the customer's
    // details are in the link, and the lead is closed once the order is saved.
    const [fromLead, setFromLead] = useState<string | null>(null);
    useEffect(() => {
        try {
            const q = new URLSearchParams(window.location.search);
            if (!q.get("phone")) return;
            setCustomerName(q.get("name") || "");
            setCustomerPhone(q.get("phone") || "");
            setCustomerPhone2(q.get("phone2") || "");
            setCustomerAddress(q.get("address") || "");
            if (q.get("gov")) setCustomerGov(q.get("gov")!);
            setFromLead(q.get("lead"));
        } catch { /* no prefill */ }
    }, []);

    // Update Shipping when Gov changes
    useEffect(() => {
        if (!customerGov) {
            setShippingCost(0);
            return;
        }
        // Settings → Shipping → «أسعار الشحن على العميل» (the store's EasyOrders prices).
        const fee = customerShippingFee(activeBusiness?.theme_config, customerGov);
        if (fee !== null) setShippingCost(fee);
    }, [customerGov, activeBusiness?.theme_config]);

    async function fetchProducts() {
        if (!activeBusiness) return;
        try {
            const { data, error } = await supabase
                .from("products")
                .select(`*, variants (*)`)
                .eq("business_id", activeBusiness.id)
                .order("name");
            if (error) throw error;
            // Archived products are not offered for new orders.
            setProducts(activeCatalog(data || []));
        } catch (error) {
            console.error("Error fetching products:", error);
        } finally {
            setLoading(false);
        }
    }

    async function fetchAccounts() {
        if (!activeBusiness) return;
        try {
            const { data } = await supabase
                .from("financial_accounts")
                .select("id, name")
                .eq("business_id", activeBusiness.id)
                .order("name");
            if (data && data.length > 0) {
                setAccounts(data);
            } else {
                setAccounts([{ id: "default", name: "الخزينة الرئيسية" }]);
            }
        } catch (e) {
            console.error("Error fetching treasuries:", e);
        }
    }

    async function searchCustomers(query: string) {
        if (!activeBusiness) return;
        let req = supabase
            .from("customers")
            .select("id, name, phone, phone2, address, governorate")
            .eq("business_id", activeBusiness.id)
            .limit(10);

        if (query) {
            req = req.or(`name.ilike.%${query}%,phone.ilike.%${query}%`);
        }

        const { data } = await req;
        setExistingCustomers(data || []);
    }


    function handleCustomerSelect(customerId: string) {
        if (customerId === "new") {
            setIsNewCustomer(true);
            setSelectedCustomerId(null);
            setCustomerName("");
            setCustomerPhone("");
            setCustomerPhone2("");
            setCustomerAddress("");
            setCustomerGov("");
            return;
        }
        const cust = existingCustomers.find(c => c.id === customerId);
        if (cust) {
            setIsNewCustomer(false);
            setSelectedCustomerId(cust.id);
            setCustomerName(cust.name);
            setCustomerPhone(cust.phone || "");
            setCustomerPhone2(cust.phone2 || "");
            setCustomerAddress(cust.address || "");
            setCustomerGov(cust.governorate || "");
        }
    }



    const addItemToCart = () => {
        if (!activeProduct || !activeVariant) return;

        let finalQuantity = quantity;
        if (orderType === "return" || (orderType === "replacement" && itemDirection === "receive")) {
            finalQuantity = -Math.abs(quantity);
        } else {
            finalQuantity = Math.abs(quantity);
        }

        if (activeVariant.track_inventory && activeVariant.stock_qty < finalQuantity && finalQuantity > 0) {
            alert(`مفيش مخزون كفاية من ${activeProduct.name}. المتاح ${activeVariant.stock_qty}.`);
            return;
        }

        const existingItemIndex = cart.findIndex(
            (item) => item.variantId === activeVariant.id && !item.bundleVariantId && Math.sign(item.quantity) === Math.sign(finalQuantity)
        );

        if (existingItemIndex >= 0) {
            const newCart = [...cart];
            const newQuantity = newCart[existingItemIndex].quantity + finalQuantity;

            if (activeVariant.track_inventory && activeVariant.stock_qty < newQuantity && newQuantity > 0) {
                alert(`مفيش مخزون كفاية من ${activeProduct.name}. المتاح ${activeVariant.stock_qty}.`);
                return;
            }
            newCart[existingItemIndex].quantity = newQuantity;
            setCart(newCart);
        } else {
            setCart([
                ...cart,
                {
                    variantId: activeVariant.id,
                    productName: activeProduct.name,
                    variantTitle: activeVariant.title,
                    sale_price: customPrice,
                    cost_price: activeVariant.cost_price,
                    quantity: finalQuantity,
                    maxStock: activeVariant.stock_qty,
                    trackInventory: activeVariant.track_inventory,
                },
            ]);
        }
        setQuantity(1);
        setSelectedVariant("");
    };

    /**
     * A bundle goes in as its products, each at the bundle's price for it,
     * `quantity` times over (negative when it is coming back).
     */
    const addBundleToCart = (bundle: Bundle, variant: BundleVariant) => {
        const count = Math.max(1, Math.abs(quantity));
        const sign = orderType === "return" || (orderType === "replacement" && itemDirection === "receive") ? -1 : 1;
        const label = bundleLabel(bundle, variant);
        const lines = expandBundle(variant, count);

        if (sign > 0) {
            // Everything this order would take of each product, bundle or not.
            const want = new Map<string, number>();
            for (const c of cart) if (c.quantity > 0) want.set(c.variantId, (want.get(c.variantId) || 0) + c.quantity);
            for (const l of lines) want.set(l.variant_id, (want.get(l.variant_id) || 0) + l.quantity);
            const short = lines.find(l => l.track_inventory && l.stock_qty < (want.get(l.variant_id) || 0));
            if (short) {
                alert(`مفيش مخزون كفاية من ${short.productName}${short.variantTitle !== "Default" ? ` (${short.variantTitle})` : ""}. المتاح ${short.stock_qty}.`);
                return;
            }
        }

        const next = [...cart];
        for (const l of lines) {
            const qty = l.quantity * sign;
            const at = next.findIndex(c => c.variantId === l.variant_id && c.bundleVariantId === variant.id && Math.sign(c.quantity) === sign);
            if (at >= 0) {
                next[at] = { ...next[at], quantity: next[at].quantity + qty };
            } else {
                next.push({
                    variantId: l.variant_id,
                    productName: l.productName,
                    variantTitle: l.variantTitle,
                    sale_price: l.price_at_sale,
                    cost_price: l.cost_at_sale,
                    quantity: qty,
                    maxStock: l.stock_qty,
                    trackInventory: l.track_inventory,
                    bundleVariantId: variant.id,
                    bundleLabel: label,
                });
            }
        }
        setCart(next);
        setQuantity(1);
    };

    const removeFromCart = (index: number) => {
        const newCart = [...cart];
        newCart.splice(index, 1);
        setCart(newCart);
    };

    const calculateSubtotal = () => {
        return cart.reduce((acc, item) => acc + item.sale_price * item.quantity, 0);
    };

    const calculateTotalCost = () => {
        return cart.reduce((acc, item) => acc + item.cost_price * item.quantity, 0);
    };

    const calculateTotal = () => {
        let sub = calculateSubtotal() - discount;
        if (shippingPayer === "customer") {
            sub += shippingCost;
        }
        if (orderType === "new") {
            return Math.max(0, sub);
        }
        return sub; // Return and Replacement can be negative
    };

    // ... existing imports

    // ... existing imports

    const handleSubmitOrder = async () => {
        if (cart.length === 0) return;
        if (!customerName || !customerPhone) {
            alert("Please enter customer name and phone.");
            return;
        }

        // Validate Phone Format (11 digits, starts with 01, english numbers)
        const phoneRegex = /^01[0125][0-9]{8}$/;
        if (!phoneRegex.test(customerPhone)) {
            alert("Phone number must be exactly 11 English digits and start with 01 (e.g. 01012345678).");
            return;
        }
        if (customerPhone2 && !phoneRegex.test(customerPhone2)) {
            alert("Second phone number must be exactly 11 English digits and start with 01 (e.g. 01012345678).");
            return;
        }

        setSubmitting(true);

        try {
            // 0. Validate Stock Server-Side (Safety Check)
            // Fetch latest variant info to ensure we aren't using stale UI data
            const variantIds = cart.map(c => c.variantId);
            const { data: latestVariants } = await supabase.from('variants').select('id, stock_qty, track_inventory').in('id', variantIds);

            if (latestVariants) {
                const inventoryItems = cart.map(item => {
                    const v = latestVariants.find(lv => lv.id === item.variantId);
                    return {
                        variant_id: item.variantId,
                        name: item.variantTitle && item.variantTitle !== "Default" ? `${item.productName} (${item.variantTitle})` : item.productName,
                        qty: item.quantity,
                        track_inventory: v?.track_inventory ?? false,
                        current_stock: v?.stock_qty ?? 0
                    };
                });
                await validateStock(inventoryItems);
            }

            // 0.5. Determine Initial Status
            // Always set to Pending as per user request (stock is deducted regardless).
            let initialStatus = "Pending";

            // 1. Create or Update Customer
            let custId = selectedCustomerId;
            if (isNewCustomer || !custId) {
                const { data: newCust, error: custError } = await supabase
                    .from("customers")
                    .insert({
                        business_id: activeBusiness!.id,
                        name: customerName,
                        phone: customerPhone,
                        phone2: customerPhone2,
                        address: customerAddress,
                        governorate: customerGov
                    })
                    .select()
                    .single();

                if (custError) throw custError;
                custId = newCust.id;
            } else {
                await supabase.from("customers").update({
                    address: customerAddress,
                    governorate: customerGov,
                    phone2: customerPhone2 // Update phone2 if needed
                }).eq("id", custId);
            }

            
            // 1.5 Calculate Actual Shipping Cost based on Default Company
            let actual_shipping_cost = 0;
            try {
                const { data: defaultCompany } = await supabase
                    .from('shipping_companies')
                    .select('rates')
                    .eq('business_id', activeBusiness!.id)
                    .eq('is_default', true)
                    .single();

                if (defaultCompany && defaultCompany.rates && defaultCompany.rates[customerGov]) {
                    actual_shipping_cost = Number(defaultCompany.rates[customerGov]);
                } else {
                    const isCairoGiza = customerGov === 'Cairo' || customerGov === 'Giza' || customerGov === 'New Cairo' || customerGov === 'القاهرة' || customerGov === 'الجيزة';
                    actual_shipping_cost = isCairoGiza ? 65 : 75;
                }
            } catch(e) {
                const isCairoGiza = customerGov === 'Cairo' || customerGov === 'Giza' || customerGov === 'New Cairo' || customerGov === 'القاهرة' || customerGov === 'الجيزة';
                actual_shipping_cost = isCairoGiza ? 65 : 75;
            }

            // 2. Create Order
            const subtotal = calculateSubtotal();
            
            // If store pays shipping, add to DB cost
            const totalCost = calculateTotalCost() + (shippingPayer === "store" ? actual_shipping_cost : 0);
            
            // Calculate profit (Total amount charged to customer - total cost)
            const profit = calculateTotal() - totalCost;


            const { data: orderData, error: orderError } = await supabase
                .from("orders")
                .insert({
                    business_id: activeBusiness!.id,
                    customer_id: custId,
                    customer_info: { name: customerName, phone: customerPhone, phone2: customerPhone2, address: customerAddress, governorate: customerGov },
                    total_amount: calculateTotal(),
                    total_cost: totalCost,
                    subtotal: subtotal,
                    discount: discount,
                    order_type: orderType,
                    shipping_cost: shippingCost,
                    actual_shipping_cost: actual_shipping_cost,
                    status: initialStatus,
                    channel: channel,
                    closed_by: closedBy,
                    tags: tags.split(",").map(t => t.trim()).filter(Boolean),
                    notes: notes,
                    created_at: orderDate.toISOString(),
                    payment_status: paymentStatus,
                    paid_amount: paymentStatus === "Not Paid" ? 0 : paymentStatus === "Paid" ? calculateTotal() : paidAmount,
                })
                .select()
                .single();

            if (orderError) throw orderError;

            if (fromLead) {
                supabase.from("missed_leads").update({
                    status: "converted", order_id: orderData.id, outcome: "will_order",
                    handled_by: currentUser?.email ?? null, handled_at: new Date().toISOString(),
                }).eq("id", fromLead).then(({ error }) => { if (error) console.error("Missed lead not linked:", error.message); });
            }

            logBusinessAction({
                businessId: activeBusiness!.id,
                userEmail: currentUser?.email || "Staff",
                actionType: "create",
                entityType: "order",
                entityId: orderData.id,
                entityName: orderLogName(orderData.id, { name: customerName, phone: customerPhone }),
                changes: [
                    { field: "Total Amount", old_value: null, new_value: `${calculateTotal()} EGP` },
                    { field: "Status", old_value: null, new_value: initialStatus },
                    { field: "Channel", old_value: null, new_value: channel },
                    { field: "Customer", old_value: null, new_value: `${customerName} (${customerPhone})` }
                ]
            });

            // 3. Create Order Items

            const itemsData = cart.map(item => ({
                business_id: activeBusiness!.id,
                order_id: orderData.id,
                variant_id: item.variantId,
                quantity: item.quantity,
                price_at_sale: item.sale_price,
                cost_at_sale: item.cost_price,
                // Only when there is one, so this insert does not need the
                // bundles migration until bundles are in use.
                ...(item.bundleVariantId ? { bundle_variant_id: item.bundleVariantId } : {}),
            }));

            const { error: itemsError } = await supabase.from("order_items").insert(itemsData);
            if (itemsError) throw itemsError;

            // 4. Stock Deduction is now handled when status changes to 'Prepared', not on creation.

            if (paymentStatus === "Paid" || paymentStatus === "Partially Paid") {
                const pAmount = paymentStatus === "Paid" ? calculateTotal() : paidAmount;
                setCompletedOrder({
                    id: orderData.id,
                    amount: pAmount,
                    cName: customerName,
                    cPhone: customerPhone
                });
                setSubmitting(false); // Stop submitting spinner
                setShowTransactionDialog(true);
            } else {
                router.push("/orders");
                router.refresh();
            }
        } catch (error: any) {
            console.error("Error processing order:", error);
            alert("Failed to place order: " + error.message);
            setSubmitting(false);
        }
    };

    return (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">

                {/* Order Type Selection */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <ShoppingCart className="h-5 w-5" />
                            Order Type
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label>Type</Label>
                                <Select value={orderType} onValueChange={(val: any) => setOrderType(val)}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select Type" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="new">New Order</SelectItem>
                                        <SelectItem value="replacement">Replacement (استبدال)</SelectItem>
                                        <SelectItem value="return">Return (استرجاع)</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            {orderType !== "new" && (
                                <div className="space-y-2">
                                    <Label>Shipping Paid By</Label>
                                    <Select value={shippingPayer} onValueChange={(val: any) => setShippingPayer(val)}>
                                        <SelectTrigger>
                                            <SelectValue placeholder="Select Payer" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="customer">Customer</SelectItem>
                                            <SelectItem value="store">Store</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                            )}
                        </div>
                    </CardContent>
                </Card>

                {/* Customer Details */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <UserPlus className="h-5 w-5" />
                            Customer Details
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="flex gap-4 items-end">
                            <div className="flex-1 flex flex-col space-y-2">
                                <Label>Search Existing Customer</Label>
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <Button
                                            variant="outline"
                                            role="combobox"
                                            className={cn(
                                                "w-full justify-between",
                                                !selectedCustomerId && !isNewCustomer ? "text-muted-foreground" : ""
                                            )}
                                        >
                                            {isNewCustomer
                                                ? "Create New Customer"
                                                : selectedCustomerId
                                                    ? existingCustomers.find((c) => c.id === selectedCustomerId)?.name
                                                    : "Search customer..."}
                                            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-[400px] p-0">
                                        <Command>
                                            <CommandInput placeholder="Search name or phone..." onValueChange={searchCustomers} />
                                            <CommandList>
                                                <CommandEmpty>No customer found.</CommandEmpty>
                                                <CommandGroup>
                                                    <CommandItem
                                                        onSelect={() => handleCustomerSelect("new")}
                                                        className="text-primary font-bold"
                                                    >
                                                        <PlusCircle className="mr-2 h-4 w-4" />
                                                        Create New Customer
                                                    </CommandItem>
                                                    {existingCustomers.map((customer) => (
                                                        <CommandItem
                                                            key={customer.id}
                                                            value={`${customer.name} ${customer.phone}`}
                                                            onSelect={() => handleCustomerSelect(customer.id)}
                                                        >
                                                            <Check
                                                                className={cn(
                                                                    "mr-2 h-4 w-4",
                                                                    selectedCustomerId === customer.id
                                                                        ? "opacity-100"
                                                                        : "opacity-0"
                                                                )}
                                                            />
                                                            {customer.name} - {customer.phone}
                                                        </CommandItem>
                                                    ))}
                                                </CommandGroup>
                                            </CommandList>
                                        </Command>
                                    </PopoverContent>
                                </Popover>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label>Full Name</Label>
                                <Input
                                    value={customerName}
                                    onChange={(e) => setCustomerName(e.target.value)}
                                    placeholder="Enter customer name"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Phone Number</Label>
                                <Input
                                    value={customerPhone}
                                    onChange={(e) => setCustomerPhone(e.target.value)}
                                    placeholder="01xxxxxxxxx"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Phone 2 (Optional)</Label>
                                <Input
                                    value={customerPhone2}
                                    onChange={(e) => setCustomerPhone2(e.target.value)}
                                    placeholder="01xxxxxxxxx"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Governorate</Label>
                                <Select value={customerGov} onValueChange={setCustomerGov}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select Governorate" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {GOVERNORATES.map(g => (
                                            <SelectItem key={g} value={g}>{g}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label>Address</Label>
                                <Input
                                    value={customerAddress}
                                    onChange={(e) => setCustomerAddress(e.target.value)}
                                    placeholder="Full street address"
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* Product Selection */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <ShoppingCart className="h-5 w-5" />
                            Add Products
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="flex flex-col space-y-2">
                                <Label>Product</Label>
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <Button
                                            variant="outline"
                                            role="combobox"
                                            className={cn(
                                                "w-full justify-between",
                                                !selectedProduct ? "text-muted-foreground" : ""
                                            )}
                                        >
                                            {selectedProduct
                                                ? products.find((p) => p.id === selectedProduct)?.name
                                                : "Select product..."}
                                            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-[300px] p-0">
                                        <Command>
                                            <CommandInput placeholder="Search product..." />
                                            <CommandList>
                                                <CommandEmpty>No product found.</CommandEmpty>
                                                <CommandGroup>
                                                    {products.map((product) => (
                                                        <CommandItem
                                                            key={product.id}
                                                            value={product.name}
                                                            onSelect={(currentValue) => {
                                                                setSelectedProduct(product.id === selectedProduct ? "" : product.id)
                                                            }}
                                                        >
                                                            <Check
                                                                className={cn(
                                                                    "mr-2 h-4 w-4",
                                                                    selectedProduct === product.id
                                                                        ? "opacity-100"
                                                                        : "opacity-0"
                                                                )}
                                                            />
                                                            {product.name}
                                                        </CommandItem>
                                                    ))}
                                                </CommandGroup>
                                            </CommandList>
                                        </Command>
                                    </PopoverContent>
                                </Popover>
                            </div>

                            <div className="flex flex-col space-y-2">
                                <Label>Variant</Label>
                                <Select
                                    onValueChange={setSelectedVariant}
                                    value={selectedVariant}
                                    disabled={!selectedProduct}
                                >
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select Variant" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {activeProduct?.variants.map((v) => (
                                            <SelectItem key={v.id} value={v.id}>
                                                {v.title} - {formatCurrency(v.sale_price)}
                                                {` (${v.stock_qty})`}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                        <div className="flex items-end gap-4">
                            {orderType === "replacement" && (
                                <div className="space-y-2">
                                    <Label className="text-xs">Direction</Label>
                                    <Select value={itemDirection} onValueChange={(val: any) => setItemDirection(val)}>
                                        <SelectTrigger className="w-[140px]">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="send">Sending (New)</SelectItem>
                                            <SelectItem value="receive">Receiving (Return)</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                            )}
                            <div className="w-32">
                                <Label className="text-xs">Qty</Label>
                                <Input
                                    type="number"
                                    min="1"
                                    value={quantity}
                                    onChange={(e) => setQuantity(parseInt(e.target.value) || 1)}
                                    placeholder="Qty"
                                />
                            </div>
                            <div className="w-32">
                                <Label className="text-xs">Price (Unit)</Label>
                                <Input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={customPrice}
                                    onChange={(e) => setCustomPrice(parseFloat(e.target.value) || 0)}
                                    placeholder="Price"
                                />
                            </div>
                            <Button onClick={addItemToCart} disabled={!selectedVariant}>
                                Add Item
                            </Button>
                            <BundlePicker bundles={bundles} onPick={addBundleToCart} size="default" />
                        </div>
                        {bundles.some(b => b.active) && (
                            <p className="text-xs text-muted-foreground" dir="rtl">
                                الباندل بيتضاف بمنتجاته وبسعر كل منتج فيه، وبعدد الـ Qty اللي فوق.
                            </p>
                        )}
                    </CardContent>
                </Card>

                {/* Cart Table */}
                <Card>
                    <CardContent className="pt-6">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Product</TableHead>
                                    <TableHead>Price</TableHead>
                                    <TableHead>Qty</TableHead>
                                    <TableHead>Total</TableHead>
                                    <TableHead></TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {cart.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={5} className="text-center h-24 text-muted-foreground">
                                            No items selected.
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    cart.map((item, index) => (
                                        <TableRow key={`${item.variantId}-${index}`}>
                                            <TableCell>
                                                <div className="font-medium">{item.productName}</div>
                                                <div className="text-xs text-muted-foreground">{item.variantTitle}</div>
                                                {item.bundleLabel && <BundleTag label={item.bundleLabel} className="mt-1" />}
                                                {item.quantity < 0 && (
                                                    <Badge variant="destructive" className="mt-1 text-[10px]">Returned Product</Badge>
                                                )}
                                                {item.quantity > 0 && orderType === "replacement" && (
                                                    <Badge variant="secondary" className="mt-1 text-[10px] bg-green-100 text-green-800 hover:bg-green-100">Replacement</Badge>
                                                )}
                                            </TableCell>
                                            <TableCell>{formatCurrency(item.sale_price)}</TableCell>
                                            <TableCell className={item.quantity < 0 ? "text-red-500 font-bold" : ""}>
                                                {item.quantity}
                                            </TableCell>
                                            <TableCell className={item.quantity < 0 ? "text-red-500 font-bold" : ""}>
                                                {formatCurrency(item.sale_price * item.quantity)}
                                            </TableCell>
                                            <TableCell>
                                                <Button variant="ghost" size="sm" onClick={() => removeFromCart(index)}>
                                                    <Trash2 className="h-4 w-4 text-destructive" />
                                                </Button>
                                            </TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </CardContent>
                </Card>
            </div>

            {/* Order Settings & Summary (Sidebar) */}
            <div className="space-y-6">
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Calculator className="h-5 w-5" />
                            Order Settings
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label>Channel</Label>
                            <Select value={channel} onValueChange={setChannel}>
                                <SelectTrigger>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {CHANNELS.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>

                        <ClosedBySelect
                            businessId={activeBusiness?.id}
                            value={closedBy}
                            onChange={setClosedBy}
                        />

                        <div className="space-y-2">
                            <Label>Order Date</Label>
                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button
                                        variant={"outline"}
                                        className={cn(
                                            "w-full justify-start text-left font-normal",
                                            !orderDate && "text-muted-foreground"
                                        )}
                                    >
                                        <CalendarIcon className="mr-2 h-4 w-4" />
                                        {orderDate ? format(orderDate, "PPP") : <span>Pick a date</span>}
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0">
                                    <Calendar
                                        mode="single"
                                        selected={orderDate}
                                        onSelect={(d) => {
                                            if (d) {
                                                // Set to noon to avoid timezone issues shifting it to previous day
                                                const newDate = new Date(d);
                                                newDate.setHours(12, 0, 0, 0);
                                                setOrderDate(newDate);
                                            }
                                        }}
                                        initialFocus
                                    />
                                </PopoverContent>
                            </Popover>
                        </div>

                        <div className="space-y-2">
                            <Label>Notes</Label>
                            <Textarea
                                placeholder="Add any special instructions or notes about this order..."
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                            />
                        </div>

                        <div className="space-y-2">
                            <Label>Tags (comma separated)</Label>
                            <Input
                                placeholder="e.g. vip, urgent"
                                value={tags}
                                onChange={(e) => setTags(e.target.value)}
                            />
                        </div>

                        <div className="space-y-2">
                            <Label>Discount amount (EGP)</Label>
                            <Input
                                type="number"
                                min="0"
                                value={discount}
                                onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                            />
                        </div>

                        <div className="space-y-2">
                            <Label>Shipping Fees (EGP)</Label>
                            <Input
                                type="number"
                                min="0"
                                value={shippingCost}
                                onChange={(e) => setShippingCost(parseFloat(e.target.value) || 0)}
                            />
                            <p className="text-xs text-muted-foreground">
                                Auto-set: {customerGov === "Cairo" || customerGov === "Giza" ? "45" : "80"} if valid gov.
                            </p>
                        </div>

                        <div className="space-y-2">
                            <Label>Payment Status</Label>
                            <Select value={paymentStatus} onValueChange={setPaymentStatus}>
                                <SelectTrigger>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="Not Paid">Not Paid</SelectItem>
                                    <SelectItem value="Partially Paid">Partially Paid</SelectItem>
                                    <SelectItem value="Paid">Paid</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        {paymentStatus === "Partially Paid" && (
                            <div className="space-y-2">
                                <Label>Paid Amount (EGP)</Label>
                                <Input
                                    type="number"
                                    min="0"
                                    value={paidAmount}
                                    onChange={(e) => setPaidAmount(parseFloat(e.target.value) || 0)}
                                />
                            </div>
                        )}
                    </CardContent>
                </Card>

                <Card className="bg-muted/20">
                    <CardHeader>
                        <CardTitle>Order Summary</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm">
                        <div className="flex justify-between">
                            <span>Subtotal</span>
                            <span>{formatCurrency(calculateSubtotal())}</span>
                        </div>
                        <div className="flex justify-between text-muted-foreground">
                            <span>Shipping {shippingPayer === "store" ? "(Paid by Store)" : ""}</span>
                            <span>{shippingPayer === "store" ? 0 : formatCurrency(shippingCost)}</span>
                        </div>
                        <div className="flex justify-between text-green-600">
                            <span>Discount</span>
                            <span>- {formatCurrency(discount)}</span>
                        </div>
                        <div className="border-t pt-2 mt-2 flex justify-between text-lg font-bold">
                            <span>Total</span>
                            <span>{formatCurrency(calculateTotal())}</span>
                        </div>
                    </CardContent>
                    <CardFooter>
                        <Button
                            className="w-full"
                            size="lg"
                            onClick={handleSubmitOrder}
                            disabled={cart.length === 0 || submitting}
                        >
                            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Create Order
                        </Button>
                    </CardFooter>
                </Card>
            </div>

            {/* Deposit Dialog
                Deliberately impossible to dismiss: no Skip, no close X, and Esc
                and click-outside are both blocked. The money has already been
                taken from the customer by this point — the only question left is
                which treasury it landed in, and leaving that unanswered is how
                a payment ends up recorded on the order but missing from the
                books. */}
            <Dialog open={showTransactionDialog}>
                <DialogContent
                    showCloseButton={false}
                    onEscapeKeyDown={(e) => e.preventDefault()}
                    onPointerDownOutside={(e) => e.preventDefault()}
                    onInteractOutside={(e) => e.preventDefault()}
                >
                    <DialogHeader>
                        <DialogTitle>تسجيل الدفعة في الخزينة</DialogTitle>
                        <DialogDescription>
                            الأوردر ده اتدفع فيه {formatCurrency(completedOrder?.amount || 0)}.
                            اختار الخزينة اللي الفلوس دخلت فيها عشان تتسجل في الحسابات.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label>الخزينة / الحساب</Label>
                            <Select value={transactionAccount} onValueChange={setTransactionAccount}>
                                <SelectTrigger className="w-full"><SelectValue placeholder="اختر الخزينة" /></SelectTrigger>
                                <SelectContent>
                                    {accounts.map((acc) => (
                                        <SelectItem key={acc.id} value={acc.name}>
                                            {acc.name}
                                        </SelectItem>
                                    ))}
                                    {/* Splitting needs two real treasuries to split between. */}
                                    {accounts.length >= 2 && (
                                        <SelectItem value="Split">
                                            تقسيم 50/50 بين {accounts[0].name} و {accounts[1].name}
                                        </SelectItem>
                                    )}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button
                            className="w-full"
                            disabled={!transactionAccount || transactionLoading}
                            onClick={async () => {
                                setTransactionLoading(true);
                                try {
                                    const payload = {
                                        business_id: activeBusiness!.id,
                                        transaction_date: new Date().toISOString(),
                                        type: "revenue",
                                        category: "Deposits",
                                        // The link the reconciliation reads. Without it
                                        // the only tie between an order and its deposit
                                        // is a sentence in the description.
                                        order_id: completedOrder?.id,
                                        description: `Order #${completedOrder?.id?.slice(0, 8)} - ${completedOrder?.cName} - ${completedOrder?.cPhone}`,
                                    };

                                    // The insert is checked. It used to be fired and
                                    // forgotten, so a rejected write navigated away
                                    // exactly like a successful one and the deposit
                                    // silently never reached the books.
                                    const rows = transactionAccount === "Split"
                                        ? [
                                            { ...payload, amount: (completedOrder?.amount || 0) / 2, account_name: accounts[0].name },
                                            { ...payload, amount: (completedOrder?.amount || 0) / 2, account_name: accounts[1].name },
                                          ]
                                        : [{ ...payload, amount: completedOrder?.amount || 0, account_name: transactionAccount }];

                                    const { data, error } = await supabase
                                        .from("transactions").insert(rows).select("id");
                                    if (error) throw error;
                                    if (!data || data.length !== rows.length) {
                                        throw new Error("الدفعة متسجلتش في الخزينة. حاول تاني.");
                                    }

                                    toast.success("تم تسجيل الدفعة في الخزينة");
                                    router.push("/orders");
                                    router.refresh();
                                } catch (e: any) {
                                    console.error(e);
                                    // Stay on the dialog. Navigating away on a failure
                                    // is what loses the payment in the first place.
                                    toast.error(e.message || "فشل تسجيل الدفعة — الأوردر اتحفظ، جرب تاني");
                                    setTransactionLoading(false);
                                }
                            }}
                        >
                            {transactionLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            سجّل الدفعة
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
