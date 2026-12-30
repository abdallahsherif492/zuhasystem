"use client";

import { activeCatalog } from "@/lib/products";
import { keptBundles, loadCatalog } from "@/lib/catalog";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatCurrency } from "@/lib/utils";
import { depositDue } from "@/lib/accounting/order-deposits";
import { STOCK_OUT_STATUSES, validateStock } from "@/lib/inventory";
import { BundlePicker, BundleTag } from "@/components/bundles/bundle-picker";
import { bundleLabel, bundleVariantIndex, expandBundle, type Bundle, type BundleVariant } from "@/lib/bundles";
import { syncStatusToEasyOrders } from "@/lib/easyorders";
import { processOrderForVrobo } from "@/lib/vrobo/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2, ArrowLeft, Printer, Save, Edit, PlusCircle, Trash2, Check, ChevronsUpDown, Search, RotateCcw, Undo2 } from "lucide-react";
import { BackToWaiting } from "@/components/orders/back-to-waiting";
import { whyNotBack } from "@/lib/orders/back-to-waiting";
import { RequestForm } from "@/components/requests/request-form";
import { DepositGate, type GatedOrder } from "@/components/orders/deposit-gate";
import { refusedForDeposit } from "@/lib/orders/deposit-gate";
import { RETURNABLE_STATUSES, SHIPPED_STATUSES } from "@/lib/requests/shared";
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
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

const ORDER_STATUSES = ["Pending", "Processing", "Prepared", "Hold To redeliver", "Shipped", "Delivered", "Returning", "Cancelled", "Returned", "Unavailable"];
const GOVERNORATES = [
    "Cairo", "New Cairo", "Giza", "Alexandria", "Dakahlia", "Red Sea", "Beheira", "Fayoum",
    "Gharbiya", "Ismailia", "Monufia", "Minya", "Qaliubiya", "New Valley", "Suez",
    "Aswan", "Assiut", "Beni Suef", "Port Said", "Damietta", "Sharkia", "South Sinai",
    "Kafr Al Sheikh", "Matrouh", "Luxor", "Qena", "North Sinai", "Sohag"
];

const CHANNELS = ["Facebook", "Instagram", "Tiktok", "Tiktok Website", "Website", "Whatsapp"];

import { useBusiness } from "@/contexts/BusinessContext";
import { ClosedBySelect } from "@/components/orders/closed-by-select";
import { logBusinessAction, ActionDiff } from "@/lib/logs/actions-logger";
import { orderLogName } from "@/lib/logs/order-log-name";

export default function OrderDetailsPage() {
    const { activeBusiness, currentUser } = useBusiness();
    const [requestOpen, setRequestOpen] = useState(false);
    const [goingBack, setGoingBack] = useState(false);
    // «محتاج ديبوزت قبل ما يتأكد» (Settings → WhatsApp): the database refused the new status without it.
    const [gated, setGated] = useState<GatedOrder | null>(null);

    const params = useParams();
    const router = useRouter();
    const orderId = params.id as string;

    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    // ?edit=1 (the chats page's «عدّل الأوردر») opens it ready to edit. Read
    // on the client only; the first render is the loading spinner either way.
    const [isEditing, setIsEditing] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("edit") === "1");
    const [order, setOrder] = useState<any>(null);

    // Product Data for Selector
    const [products, setProducts] = useState<any[]>([]);
    const [bundles, setBundles] = useState<Bundle[]>([]);
    const bundleNames = bundleVariantIndex(bundles);
    const [shippingCompanies, setShippingCompanies] = useState<any[]>([]);
    const [selectedProduct, setSelectedProduct] = useState("");
    const [selectedVariant, setSelectedVariant] = useState("");

    // Edit State
    const [editForm, setEditForm] = useState({
        customerName: "",
        customerPhone: "",
        customerPhone2: "",
        customerAddress: "",
        customerGov: "",
        status: "",
        shippingCost: 0,
        discount: 0,
        channel: "",
        closedBy: null as string | null,
        shippingCompanyId: "",
        tags: "",
        notes: "",

        createdAt: "",
        paymentStatus: "",
        paidAmount: 0,
    });

    // Items Editing State
    // We map existing items to this structure and allow adding new ones.
    const [editItems, setEditItems] = useState<any[]>([]);

    // Transaction UI State
    const [showTransactionDialog, setShowTransactionDialog] = useState(false);
    const [completedOrder, setCompletedOrder] = useState<{ id: string, amount: number, cName: string, cPhone: string } | null>(null);
    const [transactionAccount, setTransactionAccount] = useState<string>("");
    const [transactionLoading, setTransactionLoading] = useState(false);
    const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);

    useEffect(() => {
        if (activeBusiness) {
            fetchOrderDetails();
            fetchProducts();
            keptBundles(activeBusiness.id).then(setBundles);
            fetchAccounts();
            fetchShippingCompanies();
        }
    }, [orderId, activeBusiness]);

    // Helpers for Product Selection
    const activeProduct = products.find((p) => p.id === selectedProduct);
    const activeVariant = activeProduct?.variants.find((v: any) => v.id === selectedVariant);

    async function fetchProducts() {
        if (!activeBusiness) return;
        setProducts(activeCatalog(await loadCatalog(activeBusiness.id)));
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


    async function fetchShippingCompanies() {
        if (!activeBusiness) return;
        const { data } = await supabase
            .from("shipping_companies")
            .select("*")
            .eq("business_id", activeBusiness.id)
            .eq("active", true)
            .order("name");
        setShippingCompanies(data || []);
    }

    async function fetchOrderDetails() {
        if (!activeBusiness) return;
        try {
            const { data, error } = await supabase
                .from("orders")
                .select(`
                    *,
                    items:order_items (
                        *,
                        variant:variants (
                            title,
                            cost_price,
                            stock_qty,
                            track_inventory,
                            product:products (name)
                        )
                    )
                `)
                .eq("business_id", activeBusiness!.id)
                .eq("id", orderId)
                .single();

            if (error) throw error;
            setOrder(data);

            // Initialize Edit Form
            setEditForm({
                customerName: data.customer_info?.name || "",
                customerPhone: data.customer_info?.phone || "",
                customerPhone2: data.customer_info?.phone2 || "",
                customerAddress: data.customer_info?.address || "",
                customerGov: data.customer_info?.governorate || "",
                status: data.status,
                shippingCost: data.shipping_cost || 0,
                discount: data.discount || 0,
                channel: data.channel || "",
                closedBy: data.closed_by || null,
                shippingCompanyId: data.shipping_company_id || "",
                tags: (data.tags || []).join(", "),
                notes: data.notes || "",

                createdAt: data.created_at ? new Date(data.created_at).toISOString().slice(0, 16) : "",
                paymentStatus: data.payment_status || "Not Paid",
                paidAmount: data.paid_amount || 0
            });

            // Initialize Edit Items
            // We ensure we carry over necessary fields for display and logic
            setEditItems(data.items.map((item: any) => ({
                id: item.id, // Keep ID for updates
                variantId: item.variant_id,
                productName: item.variant?.product?.name,
                variantTitle: item.variant?.title,
                quantity: item.quantity,
                sale_price: item.price_at_sale,
                cost_price: item.cost_at_sale || item.variant?.cost_price || 0, // Fallback
                stock_qty: item.variant?.stock_qty, // For reference
                track_inventory: item.variant?.track_inventory,
                bundleVariantId: item.bundle_variant_id || undefined,
            })));

        } catch (error) {
            console.error("Error fetching order:", error);
            toast.error("Failed to load order");
        } finally {
            setLoading(false);
        }
    }

    // --- Item Handlers ---

    const handleAddItem = () => {
        if (!activeProduct || !activeVariant) return;

        // check if already exists
        const existingIdx = editItems.findIndex(i => i.variantId === activeVariant.id && !i.bundleVariantId);
        if (existingIdx >= 0) {
            const newItems = [...editItems];
            newItems[existingIdx].quantity += 1;
            setEditItems(newItems);
        } else {
            setEditItems([...editItems, {
                // No ID implies new item
                variantId: activeVariant.id,
                productName: activeProduct.name,
                variantTitle: activeVariant.title,
                quantity: 1,
                sale_price: activeVariant.sale_price,
                cost_price: activeVariant.cost_price,
                stock_qty: activeVariant.stock_qty,
                track_inventory: activeVariant.track_inventory
            }]);
        }
        setSelectedVariant("");
    };

    /** A bundle goes in as its products, each at the bundle's price for it. */
    const handleAddBundle = (bundle: Bundle, variant: BundleVariant) => {
        const next = [...editItems];
        for (const l of expandBundle(variant, 1)) {
            const at = next.findIndex(i => i.variantId === l.variant_id && i.bundleVariantId === variant.id);
            if (at >= 0) {
                next[at] = { ...next[at], quantity: next[at].quantity + l.quantity };
                continue;
            }
            next.push({
                // Its id is chosen here, so the bundle can be noted on the
                // line once the save has written it.
                clientId: crypto.randomUUID(),
                variantId: l.variant_id,
                productName: l.productName,
                variantTitle: l.variantTitle,
                quantity: l.quantity,
                sale_price: l.price_at_sale,
                cost_price: l.cost_at_sale,
                stock_qty: l.stock_qty,
                track_inventory: l.track_inventory,
                bundleVariantId: variant.id,
            });
        }
        setEditItems(next);
        toast.success(`اتضاف ${bundleLabel(bundle, variant)}`);
    };

    const handleRemoveItem = (index: number) => {
        const newItems = [...editItems];
        newItems.splice(index, 1);
        setEditItems(newItems);
    };

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...editItems];
        newItems[index] = { ...newItems[index], [field]: value };
        setEditItems(newItems);
    };

    // --- Save Logic ---

    /** `over`: what was just settled elsewhere (the deposit's window), before the form shows it. */
    async function handleSave(over: Partial<typeof editForm> = {}) {
        const form = { ...editForm, ...over };
        setSaving(true);
        try {
            // Validate Shipping Company if Status is 'Shipped'
            if (form.status === 'Shipped' && !form.shippingCompanyId) {
                toast.error("Please select a Shipping Company for shipped orders.");
                setSaving(false);
                return;
            }

            // 1. Calculations
            const newSubtotal = editItems.reduce((acc, i) => acc + (i.sale_price * i.quantity), 0);
            const newTotalCost = editItems.reduce((acc, i) => acc + (i.cost_price * i.quantity), 0);
            const newTotal = Math.max(0, newSubtotal + form.shippingCost - form.discount);

            // 2. Oversell guard only — the DATABASE owns stock movement (see the
            //    inventory ledger migration), so nothing here mutates stock.
            //    It refuses pieces ADDED to a manual order when the product's
            //    switch is on and the shelf is short, as the new-order form
            //    does. The store's own orders and status changes pass.
            const originalItems = order.items;
            const isStoreOrder = !!(order.easyorders_id || order.shopify_id);
            if (!isStoreOrder) {
                const wasOut = STOCK_OUT_STATUSES.includes((order.status || "").toLowerCase().trim());
                const had = new Map<string, number>();
                (originalItems || []).forEach((i: any) => had.set(i.variant_id, (had.get(i.variant_id) || 0) + i.quantity));
                const want = new Map<string, number>();
                editItems.forEach((i: any) => want.set(i.variantId, (want.get(i.variantId) || 0) + i.quantity));
                const more = [...want].filter(([vid, qty]) => vid && qty > 0 && qty > (had.get(vid) || 0)).map(([vid]) => vid);
                if (more.length) {
                    const { data: fresh } = await supabase.from("variants").select("id, stock_qty, track_inventory")
                        .eq("business_id", activeBusiness!.id).in("id", more);
                    await validateStock((fresh || []).map(v => ({
                        variant_id: v.id,
                        name: editItems.find((i: any) => i.variantId === v.id)?.productName,
                        // Already off the shelf for this order: only what is new has to be there.
                        qty: (want.get(v.id) || 0) - (wasOut ? Math.max(0, had.get(v.id) || 0) : 0),
                        track_inventory: !!v.track_inventory,
                        current_stock: Number(v.stock_qty) || 0,
                    })));
                }
            }

            // 5 & 6. Transactional Update via RPC
            const upsertItemsPayload = editItems.map(item => ({
                id: item.id || item.clientId || null, // null for new items
                variant_id: item.variantId,
                quantity: item.quantity,
                price_at_sale: item.sale_price,
                cost_at_sale: item.cost_price
            }));

            const keptIds = editItems.map(i => i.id).filter(Boolean);
            const deleteIds = originalItems
                .filter((i: any) => !keptIds.includes(i.id))
                .map((i: any) => i.id);


            // --- Actual Shipping Cost Calculation ---
            let actual_shipping_cost = 0;
            try {
                let companyToUse = null;
                if (form.shippingCompanyId) {
                    const { data } = await supabase.from('shipping_companies').select('rates').eq('id', form.shippingCompanyId).single();
                    companyToUse = data;
                } else {
                    const { data } = await supabase.from('shipping_companies').select('rates').eq('business_id', activeBusiness!.id).eq('is_default', true).single();
                    companyToUse = data;
                }

                if (companyToUse && companyToUse.rates && companyToUse.rates[form.customerGov]) {
                    actual_shipping_cost = Number(companyToUse.rates[form.customerGov]);
                } else {
                    const isCairoGiza = form.customerGov === 'Cairo' || form.customerGov === 'Giza' || form.customerGov === 'New Cairo' || form.customerGov === 'القاهرة' || form.customerGov === 'الجيزة';
                    actual_shipping_cost = isCairoGiza ? 65 : 75;
                }
            } catch(e) {
                const isCairoGiza = form.customerGov === 'Cairo' || form.customerGov === 'Giza' || form.customerGov === 'New Cairo' || form.customerGov === 'القاهرة' || form.customerGov === 'الجيزة';
                actual_shipping_cost = isCairoGiza ? 65 : 75;
            }

            const newProfit = newTotal - newTotalCost - actual_shipping_cost;
            // --- End Actual Shipping Cost Calculation ---

            const orderUpdatePayload = {
                created_at: new Date(form.createdAt).toISOString(),
                status: form.status,
                customer_info: {
                    // Keeps what the form does not edit, such as the store's
                    // delivery rating.
                    ...(order?.customer_info || {}),
                    name: form.customerName,
                    phone: form.customerPhone,
                    phone2: form.customerPhone2,
                    address: form.customerAddress,
                    governorate: form.customerGov
                },
                shipping_cost: form.shippingCost,
                discount: form.discount,
                total_amount: newTotal,
                subtotal: newSubtotal,
                total_cost: newTotalCost,
                channel: form.channel,
                // A product added by hand with no one credited: the order is theirs (commission).
                closed_by: form.closedBy || (editItems.some(i => !i.id) && currentUser?.email ? currentUser.email : form.closedBy),
                shipping_company_id: form.shippingCompanyId || null,
                actual_shipping_cost: actual_shipping_cost,
                

                notes: form.notes,
                tags: form.tags.split(",").map(t => t.trim()).filter(Boolean),
                payment_status: form.paymentStatus,
                paid_amount: form.paymentStatus === "Not Paid" ? 0 : form.paymentStatus === "Paid" ? newTotal : form.paidAmount,
            };

            const { error: rpcError } = await supabase.rpc('update_order_and_items', {
                p_order_id: orderId,
                p_order_update: orderUpdatePayload,
                p_upsert_items: upsertItemsPayload,
                p_delete_item_ids: deleteIds
            });

            if (rpcError) throw rpcError;

            // update_order_and_items does not know about bundles: the lines a
            // bundle was just written as are marked here. A failure only loses
            // the "from bundle" tag, never the lines.
            const fromBundle = editItems.filter(i => i.clientId && i.bundleVariantId);
            for (const bvId of [...new Set(fromBundle.map(i => i.bundleVariantId as string))]) {
                const { error: tagError } = await supabase.from("order_items")
                    .update({ bundle_variant_id: bvId })
                    .eq("order_id", orderId)
                    .in("id", fromBundle.filter(i => i.bundleVariantId === bvId).map(i => i.clientId));
                if (tagError) console.error("bundle tag", tagError);
            }

            const auditChanges: ActionDiff[] = [];
            if (order?.status !== form.status) {
                auditChanges.push({ field: "Status", old_value: order?.status, new_value: form.status });
            }
            if (order?.total_amount !== newTotal) {
                auditChanges.push({ field: "Total Amount", old_value: `${order?.total_amount} EGP`, new_value: `${newTotal} EGP` });
            }
            if (order?.customer_info?.phone !== form.customerPhone) {
                auditChanges.push({ field: "Customer Phone", old_value: order?.customer_info?.phone, new_value: form.customerPhone });
            }
            if (order?.shipping_cost !== form.shippingCost) {
                auditChanges.push({ field: "Shipping Cost", old_value: `${order?.shipping_cost} EGP`, new_value: `${form.shippingCost} EGP` });
            }
            if (auditChanges.length === 0) {
                auditChanges.push({ field: "Order Details", old_value: "Previous Info", new_value: "Updated Order Info" });
            }

            logBusinessAction({
                businessId: activeBusiness!.id,
                userEmail: currentUser?.email || "Staff",
                actionType: order?.status !== form.status ? "update_status" : "edit",
                entityType: "order",
                entityId: orderId,
                entityName: orderLogName(orderId, { name: form.customerName, phone: form.customerPhone }),
                changes: auditChanges
            });


            // 7. Status-driven stock (including Returned → restock) is applied
            //    by the database trigger on orders.status inside the RPC above,
            //    so no stock handling is needed here.

            const paymentStatusChanged = form.paymentStatus !== order.payment_status;
            const paidAmountChanged = form.paidAmount !== order.paid_amount;
            const isPaidNow = form.paymentStatus === "Paid" || form.paymentStatus === "Partially Paid";

            // Being confirmed with money that was typed on another page and is in no treasury yet: asked for now, or never.
            const confirming = String(order.status || "").toLowerCase() === "waiting" && !["waiting", "cancelled", "canceled"].includes(String(form.status).toLowerCase());
            if (isPaidNow && (paymentStatusChanged || paidAmountChanged || confirming)) {
                const pAmount = form.paymentStatus === "Paid" ? newTotal : form.paidAmount;
                // Only the part the treasury does not hold yet: a 50 deposit
                // raised to the full price used to book 50 + the full price.
                const due = await depositDue(activeBusiness!.id, orderId, Number(pAmount) || 0);
                if (due > 0) {
                    setCompletedOrder({
                        id: orderId,
                        amount: due,
                        cName: form.customerName,
                        cPhone: form.customerPhone
                    });
                    setShowTransactionDialog(true);
                }
            }

            if (activeBusiness && order.status !== form.status) {
                syncStatusToEasyOrders(orderId, form.status, activeBusiness.id).catch(err => {
                    console.error("Failed to sync status to EasyOrders:", err);
                });
                
                // VROBO Integration for manual status change
                if (form.status === "Returning" || form.status === "Hold To redeliver") {
                    console.log(`[VROBO] Initiating sync for order ${orderId}...`);
                    processOrderForVrobo(orderId).then(res => {
                        console.log(`[VROBO] Result for ${orderId}:`, res);
                    }).catch(err => {
                        console.error("[VROBO] Failed to process VROBO sync for manual update:", err);
                    });
                }
            }

            toast.success("Order updated successfully");
            setIsEditing(false);
            fetchOrderDetails();
        } catch (error: any) {
            console.error("Error updating order:", error);
            const need = refusedForDeposit(error);
            if (need) setGated({ id: orderId, name: form.customerName, phone: form.customerPhone, need, paid: Number(order?.paid_amount) || 0 });
            else toast.error(error.message || "Failed to update order");
        } finally {
            setSaving(false);
        }
    }

    const calculateCurrentTotal = () => {
        const sub = editItems.reduce((acc, i) => acc + (i.sale_price * i.quantity), 0);
        return Math.max(0, sub + editForm.shippingCost - editForm.discount);
    };

    if (loading) {
        return <div className="flex justify-center p-20"><Loader2 className="h-8 w-8 animate-spin" /></div>;
    }

    if (!order) {
        return <div>Order not found</div>;
    }

    return (
        <div className="space-y-6 max-w-5xl mx-auto">
            {activeBusiness && <BackToWaiting businessId={activeBusiness.id} by={currentUser?.email || null} orders={goingBack ? [order] : null} onClose={() => setGoingBack(false)} onDone={() => fetchOrderDetails()} />}
            {activeBusiness && <RequestForm businessId={activeBusiness.id} orderId={order.id} open={requestOpen} onOpenChange={setRequestOpen} />}
            {activeBusiness && (
                <DepositGate businessId={activeBusiness.id} order={gated} onClose={() => setGated(null)}
                    onReady={paid => {
                        setGated(null);
                        setOrder((o: any) => (o ? { ...o, paid_amount: paid } : o));
                        const pay = { paidAmount: paid, paymentStatus: paid > 0 ? (paid + 1 >= calculateCurrentTotal() ? "Paid" : "Partially Paid") : editForm.paymentStatus };
                        setEditForm(f => ({ ...f, ...pay }));
                        // «سجّل الديبوزت وأكّد الأوردر»: the save that was stopped goes on by itself.
                        void handleSave(pay);
                    }} />
            )}
            {/* Header */}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="sm" onClick={() => router.back()}>
                        <ArrowLeft className="h-4 w-4 mr-2" /> Back
                    </Button>
                    <h1 className="text-2xl font-bold">Order #{(order as { ref_code?: string | null }).ref_code || order.id.slice(0, 8)}</h1>
                    <Badge variant={order.status === 'Delivered' ? 'default' : 'secondary'}>
                        {order.status}
                    </Badge>
                </div>
                <div className="flex items-center gap-2">
                    {isEditing ? (
                        <>
                            <Button variant="outline" onClick={() => { setIsEditing(false); fetchOrderDetails(); }} disabled={saving}>Cancel</Button>
                            <Button onClick={() => handleSave()} disabled={saving}>
                                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Save Changes
                            </Button>
                        </>
                    ) : (
                        <>
                            {SHIPPED_STATUSES.has(String(order.status || "").toLowerCase()) && (
                                <Button variant="outline" onClick={() => setRequestOpen(true)}>
                                    <RotateCcw className="mr-2 h-4 w-4" /> {RETURNABLE_STATUSES.has(String(order.status || "").toLowerCase()) ? "استرجاع / استبدال / تعويض" : "طلب تعويض"}
                                </Button>
                            )}
                            {!whyNotBack(order) && (
                                <Button variant="outline" onClick={() => setGoingBack(true)}>
                                    <Undo2 className="mr-2 h-4 w-4" /> رجّعه Waiting
                                </Button>
                            )}
                            <Button variant="outline" onClick={() => window.open(`/orders/${order.id}/invoice`, '_blank')}>
                                <Printer className="mr-2 h-4 w-4" /> Print
                            </Button>
                            <Button onClick={() => setIsEditing(true)}>
                                <Edit className="mr-2 h-4 w-4" /> Edit Order
                            </Button>
                        </>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">

                {/* 1. Customer Info */}
                <Card>
                    <CardHeader>
                        <CardTitle className="text-lg">Customer Information</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label>Name</Label>
                            {isEditing ? (
                                <Input value={editForm.customerName} onChange={e => setEditForm({ ...editForm, customerName: e.target.value })} />
                            ) : (
                                <div className="font-medium">{order.customer_info?.name}</div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Phone</Label>
                            {isEditing ? (
                                <Input value={editForm.customerPhone} onChange={e => setEditForm({ ...editForm, customerPhone: e.target.value })} />
                            ) : (
                                <div className="font-medium">{order.customer_info?.phone}</div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Phone 2</Label>
                            {isEditing ? (
                                <Input value={editForm.customerPhone2} onChange={e => setEditForm({ ...editForm, customerPhone2: e.target.value })} />
                            ) : (
                                <div className="font-medium">{order.customer_info?.phone2 || "-"}</div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Governorate</Label>
                            {isEditing ? (
                                <Select value={editForm.customerGov} onValueChange={v => setEditForm({ ...editForm, customerGov: v })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>{GOVERNORATES.map(g => <SelectItem key={g} value={g}>{g}</SelectItem>)}</SelectContent>
                                </Select>
                            ) : (
                                <div className="font-medium">{order.customer_info?.governorate}</div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Address</Label>
                            {isEditing ? (
                                <Input value={editForm.customerAddress} onChange={e => setEditForm({ ...editForm, customerAddress: e.target.value })} />
                            ) : (
                                <div className="text-sm text-muted-foreground">{order.customer_info?.address}</div>
                            )}
                        </div>
                    </CardContent>
                </Card>

                {/* 2. Order Settings */}
                <Card>
                    <CardHeader>
                        <CardTitle className="text-lg">Order Settings</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label>Status</Label>
                            {isEditing ? (
                                <Select value={editForm.status} onValueChange={v => setEditForm({ ...editForm, status: v })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {ORDER_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            ) : (
                                <div><Badge variant="outline">{order.status}</Badge></div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Channel</Label>
                            {isEditing ? (
                                <Input value={editForm.channel} onChange={e => setEditForm({ ...editForm, channel: e.target.value })} />
                            ) : (
                                <div>{order.channel}</div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Closed by</Label>
                            {isEditing ? (
                                <ClosedBySelect
                                    bare
                                    businessId={activeBusiness?.id}
                                    value={editForm.closedBy}
                                    onChange={v => setEditForm({ ...editForm, closedBy: v })}
                                />
                            ) : (
                                <div>{order.closed_by || <span className="text-muted-foreground">Not assigned</span>}</div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Shipping Company</Label>
                            {isEditing ? (
                                <Select
                                    value={editForm.shippingCompanyId}
                                    onValueChange={v => setEditForm({ ...editForm, shippingCompanyId: v })}
                                >
                                    <SelectTrigger><SelectValue placeholder="Select Courier" /></SelectTrigger>
                                    <SelectContent>
                                        {shippingCompanies.map(c => (
                                            <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            ) : (
                                <div>
                                    {order.shipping_company_id
                                        ? shippingCompanies.find(c => c.id === order.shipping_company_id)?.name
                                        : <span className="text-muted-foreground">-</span>
                                    }
                                    {/* The courier's number for this parcel, set when it is sent from Logistics. */}
                                    {order.courier_code && (
                                        <span className="ms-2 rounded border px-1.5 py-0.5 font-mono text-xs text-muted-foreground" title="رقم الأوردر عند شركة الشحن">
                                            #{order.courier_code}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Date Created</Label>
                            {isEditing ? (
                                <Input
                                    type="datetime-local"
                                    value={editForm.createdAt}
                                    onChange={e => setEditForm({ ...editForm, createdAt: e.target.value })}
                                />
                            ) : (
                                <div className="text-sm text-muted-foreground">
                                    {format(new Date(order.created_at), "PPP p")}
                                </div>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label>Notes</Label>
                            {isEditing ? (
                                <Textarea
                                    value={editForm.notes}
                                    onChange={e => setEditForm({ ...editForm, notes: e.target.value })}
                                    placeholder="Add notes..."
                                />
                            ) : (
                                <div className="text-sm whitespace-pre-wrap">{order.notes || "No notes"}</div>
                            )}

                        </div>
                        <div className="space-y-2">
                            <Label>Payment Status</Label>
                            {isEditing ? (
                                <Select value={editForm.paymentStatus} onValueChange={v => setEditForm({ ...editForm, paymentStatus: v })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="Not Paid">Not Paid</SelectItem>
                                        <SelectItem value="Partially Paid">Partially Paid</SelectItem>
                                        <SelectItem value="Paid">Paid</SelectItem>
                                    </SelectContent>
                                </Select>
                            ) : (
                                <div className="space-x-2">
                                    <Badge variant={order.payment_status === 'Paid' ? 'secondary' : 'outline'}>{order.payment_status || 'Not Paid'}</Badge>
                                    {order.payment_status === 'Partially Paid' && (
                                        <span className="text-sm text-muted-foreground">{formatCurrency(order.paid_amount)} paid</span>
                                    )}
                                </div>
                            )}
                        </div>

                        {editForm.paymentStatus === "Partially Paid" && isEditing && (
                            <div className="space-y-2">
                                <Label>Paid Amount (EGP)</Label>
                                <Input
                                    type="number"
                                    min="0"
                                    value={editForm.paidAmount}
                                    onChange={(e) => setEditForm({ ...editForm, paidAmount: parseFloat(e.target.value) || 0 })}
                                />
                            </div>
                        )}
                    </CardContent>
                </Card>

                {/* 3. Items & Financials */}
                <Card className="md:col-span-3">
                    <CardHeader>
                        <CardTitle>Order Items</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">

                        {/* Edit Mode: Product Selector */}
                        {isEditing && (
                            <div className="p-4 bg-muted/20 rounded-lg space-y-4 border mb-4">
                                <Label>Add Item to Order</Label>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div className="flex flex-col space-y-2">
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
                                                                    onSelect={() => setSelectedProduct(product.id === selectedProduct ? "" : product.id)}
                                                                >
                                                                    <Check className={cn("mr-2 h-4 w-4", selectedProduct === product.id ? "opacity-100" : "opacity-0")} />
                                                                    {product.name}
                                                                </CommandItem>
                                                            ))}
                                                        </CommandGroup>
                                                    </CommandList>
                                                </Command>
                                            </PopoverContent>
                                        </Popover>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Select value={selectedVariant} onValueChange={setSelectedVariant} disabled={!selectedProduct}>
                                            <SelectTrigger><SelectValue placeholder="Select Variant" /></SelectTrigger>
                                            <SelectContent>
                                                {activeProduct?.variants.map((v: any) => (
                                                    <SelectItem key={v.id} value={v.id}>
                                                        {v.title} - {formatCurrency(v.sale_price)} ({v.stock_qty})
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <Button onClick={handleAddItem} disabled={!selectedVariant} size="icon">
                                            <PlusCircle className="h-5 w-5" />
                                        </Button>
                                    </div>
                                </div>
                                <BundlePicker bundles={bundles} onPick={handleAddBundle} />
                            </div>
                        )}

                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Product</TableHead>
                                    <TableHead className="text-right">Price</TableHead>
                                    <TableHead className="text-right">Qty</TableHead>
                                    <TableHead className="text-right">Total</TableHead>
                                    {isEditing && <TableHead className="w-[50px]"></TableHead>}
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {(isEditing ? editItems : order.items).map((item: any, idx: number) => (
                                    <TableRow key={idx}>
                                        <TableCell>
                                            <div className="font-medium">{item.productName || item.variant?.product?.name}</div>
                                            <div className="text-xs text-muted-foreground">{item.variantTitle || item.variant?.title}</div>
                                            {(() => {
                                                const bv = item.bundleVariantId || item.bundle_variant_id;
                                                const name = bv ? bundleNames.get(bv)?.label : null;
                                                return name ? <BundleTag label={name} className="mt-1" /> : null;
                                            })()}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            {isEditing ? (
                                                <Input
                                                    type="number"
                                                    className="w-24 text-right ml-auto"
                                                    value={item.sale_price}
                                                    onChange={e => updateItem(idx, 'sale_price', parseFloat(e.target.value) || 0)}
                                                />
                                            ) : formatCurrency(item.sale_price || item.price_at_sale)}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            {isEditing ? (
                                                <Input
                                                    type="number"
                                                    min="1"
                                                    className="w-20 text-right ml-auto"
                                                    value={item.quantity}
                                                    onChange={e => updateItem(idx, 'quantity', parseInt(e.target.value) || 1)}
                                                />
                                            ) : item.quantity}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            {formatCurrency((item.sale_price || item.price_at_sale) * item.quantity)}
                                        </TableCell>
                                        {isEditing && (
                                            <TableCell>
                                                <Button variant="ghost" size="sm" onClick={() => handleRemoveItem(idx)}>
                                                    <Trash2 className="h-4 w-4 text-destructive" />
                                                </Button>
                                            </TableCell>
                                        )}
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </CardContent>

                    <CardFooter className="flex flex-col items-end space-y-2 border-t pt-4">
                        {isEditing ? (
                            <div className="w-full max-w-xs space-y-2">
                                <div className="flex justify-between items-center">
                                    <span className="text-sm text-muted-foreground">Subtotal</span>
                                    <span>{formatCurrency(editItems.reduce((acc, i) => acc + (i.sale_price * i.quantity), 0))}</span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-sm text-muted-foreground">Shipping</span>
                                    <Input
                                        type="number" className="w-24 h-8 text-right"
                                        value={editForm.shippingCost}
                                        onChange={e => setEditForm({ ...editForm, shippingCost: parseFloat(e.target.value) || 0 })}
                                    />
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-sm text-muted-foreground">Discount</span>
                                    <Input
                                        type="number" className="w-24 h-8 text-right"
                                        value={editForm.discount}
                                        onChange={e => setEditForm({ ...editForm, discount: parseFloat(e.target.value) || 0 })}
                                    />
                                </div>
                                <div className="flex justify-between items-center pt-2 border-t font-bold text-lg">
                                    <span>Total</span>
                                    <span>{formatCurrency(calculateCurrentTotal())}</span>
                                </div>
                            </div>
                        ) : (
                            <div className="w-full max-w-xs space-y-2 text-right">
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Subtotal</span>
                                    <span>{formatCurrency(order.subtotal)}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Shipping</span>
                                    <span>{formatCurrency(order.shipping_cost)}</span>
                                </div>
                                <div className="flex justify-between text-green-600">
                                    <span>Discount</span>
                                    <span>- {formatCurrency(order.discount)}</span>
                                </div>
                                <div className="flex justify-between font-bold text-lg border-t pt-2">
                                    <span>Total</span>
                                    <span>{formatCurrency(order.total_amount)}</span>
                                </div>
                            </div>
                        )}
                    </CardFooter>
                </Card>
            </div>

            {/* Deposit Dialog
                No Skip, no close X, Esc and click-outside blocked. The payment
                has already been collected; the only open question is which
                treasury it went into. Leaving that unanswered records the money
                on the order and nowhere in the books. */}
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

                                    // Checked, not fired and forgotten: a rejected
                                    // write used to close the dialog exactly like a
                                    // successful one.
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
                                    setShowTransactionDialog(false);
                                    setTransactionAccount("");
                                } catch (e: any) {
                                    console.error(e);
                                    toast.error(e.message || "فشل تسجيل الدفعة — التعديل اتحفظ، جرب تاني");
                                } finally {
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
        </div >
    );
}
