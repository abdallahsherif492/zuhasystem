"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { GREATER_CAIRO } from "@/lib/egypt-places";
import { normalizeGovernorate } from "@/lib/governorates";
import { useBusiness } from "@/contexts/BusinessContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Users, Search, Loader2, Download } from "lucide-react";
import { MultiSelect, Option } from "@/components/ui/multi-select";
import { Checkbox } from "@/components/ui/checkbox";
import * as XLSX from "xlsx";

const GOVERNORATES = [
    "Cairo", "New Cairo", "Giza", "Alexandria", "Dakahlia", "Red Sea", "Beheira", "Fayoum",
    "Gharbiya", "Ismailia", "Monufia", "Minya", "Qaliubiya", "New Valley", "Suez",
    "Aswan", "Assiut", "Beni Suef", "Port Said", "Damietta", "Sharkia", "South Sinai",
    "Kafr Al Sheikh", "Matrouh", "Luxor", "Qena", "North Sinai", "Sohag"
].sort();

const GOV_OPTIONS: Option[] = [
    { label: "All Except Cairo & Giza", value: "ALL_EXCEPT_CAIRO_GIZA" },
    ...GOVERNORATES.map(g => ({ label: g, value: g }))
];

export default function CustomersPage() {
    const { activeBusiness } = useBusiness();
    const { t } = useLanguage();
    const [customers, setCustomers] = useState<any[]>([]);
    const [products, setProducts] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");

    // Filters
    const [selectedGovs, setSelectedGovs] = useState<string[]>([]);
    const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
    const [minOrders, setMinOrders] = useState<string>("");

    // Selection
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

    useEffect(() => {
        fetchData();
    }, [activeBusiness]);

    async function fetchData() {
        if (!activeBusiness) return;
        try {
            setLoading(true);

            // Fetch Products for the filter
            const { data: pData } = await supabase.from('products').select('id, name').eq('business_id', activeBusiness.id);
            if (pData) setProducts(pData);

            // Every customer, grouped by phone in the database
            // (20261116_customer_summary.sql), a thousand at a time.
            type Summary = { phone: string; name: string | null; governorate: string | null; first_order_at: string; total_orders: number; product_ids: string[] | null };
            const summary: Summary[] = [];
            let rpcMissing = false;
            for (let from = 0; ; from += 1000) {
                const { data, error: rpcError } = await supabase.rpc("get_customer_summary", { p_business_id: activeBusiness.id }).range(from, from + 999);
                if (rpcError) { rpcMissing = true; break; }
                summary.push(...((data || []) as Summary[]));
                if (!data || data.length < 1000) break;
            }
            if (!rpcMissing) {
                setCustomers(summary.map(c => ({
                    id: c.phone, created_at: c.first_order_at, name: c.name, phone: c.phone, email: "",
                    governorate: c.governorate, total_orders: c.total_orders, ordered_products: c.product_ids || [],
                })));
                return;
            }

            // Before that migration: from the orders (only the first thousand come back).
            const { data: orders, error } = await supabase
                .from('orders')
                .select(`
                    created_at,
                    customer_info,
                    items:order_items (
                        variant:variants (
                            product_id
                        )
                    )
                `)
                .eq('business_id', activeBusiness.id);

            if (error) throw error;

            // Aggregate customers
            const customerMap = new Map();

            (orders || []).forEach(order => {
                const info = order.customer_info || {};
                const phone = info.phone;
                if (!phone) return;

                if (!customerMap.has(phone)) {
                    customerMap.set(phone, {
                        id: phone, // using phone as ID since we don't have a real customer ID
                        created_at: order.created_at,
                        name: info.name,
                        phone: phone,
                        email: info.email || '',
                        governorate: info.governorate,
                        total_orders: 0,
                        ordered_products: []
                    });
                }

                const cust = customerMap.get(phone);
                cust.total_orders += 1;
                
                // Add product ids
                if (order.items) {
                    order.items.forEach((item: any) => {
                        if (item.variant?.product_id && !cust.ordered_products.includes(item.variant.product_id)) {
                            cust.ordered_products.push(item.variant.product_id);
                        }
                    });
                }
            });

            setCustomers(Array.from(customerMap.values()));
        } catch (error) {
            console.error("Error fetching customers:", error);
        } finally {
            setLoading(false);
        }
    }

    const filteredCustomers = customers.filter(
        (customer) => {
            // Search Text
            const matchesSearch = customer.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                customer.phone?.includes(searchTerm) ||
                customer.email?.toLowerCase().includes(searchTerm.toLowerCase());

            if (!matchesSearch) return false;

            // Governorate Filter
            let matchesGov = true;
            if (selectedGovs.length > 0) {
                if (selectedGovs.includes("ALL_EXCEPT_CAIRO_GIZA")) {
                    matchesGov = !GREATER_CAIRO.has(normalizeGovernorate(customer.governorate) || customer.governorate || ""); // New Cairo is Cairo here
                } else {
                    matchesGov = selectedGovs.includes(customer.governorate || "");
                }
            }
            if (!matchesGov) return false;

            // Product Filter
            if (selectedProducts.length > 0) {
                // ordered_products is an array of variant_ids or product_ids depending on the RPC
                // We modified the SQL script to return product_ids: `ARRAY_AGG(DISTINCT v.product_id)`
                const custProducts = customer.ordered_products || [];
                // Check if the customer has ordered ANY of the selected products
                const hasOrderedSelectedProduct = selectedProducts.some(pId => custProducts.includes(pId));
                if (!hasOrderedSelectedProduct) {
                    return false;
                }
            }

            // Min Orders Filter
            if (minOrders && parseInt(minOrders) > 0) {
                if ((customer.total_orders || 0) < parseInt(minOrders)) {
                    return false;
                }
            }

            return true;
        }
    );

    const handleSelectAll = (checked: boolean) => {
        if (checked) {
            setSelectedIds(new Set(filteredCustomers.map(c => c.id)));
        } else {
            setSelectedIds(new Set());
        }
    };

    const handleSelectRow = (id: string, checked: boolean) => {
        const newSelected = new Set(selectedIds);
        if (checked) {
            newSelected.add(id);
        } else {
            newSelected.delete(id);
        }
        setSelectedIds(newSelected);
    };

    const exportToExcel = () => {
        const idsToExport = selectedIds.size > 0 ? Array.from(selectedIds) : filteredCustomers.map(c => c.id);
        const customersToExport = customers.filter(c => idsToExport.includes(c.id));

        const exportData = customersToExport.map(c => ({
            "Name": c.name,
            "Phone": c.phone,
            "Email": c.email || "-",
            "Governorate": c.governorate || "-",
            "Total Orders": c.total_orders || 0,
            "Registration Date": new Date(c.created_at).toLocaleDateString()
        }));

        const worksheet = XLSX.utils.json_to_sheet(exportData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Customers");
        XLSX.writeFile(workbook, `customers_export_${selectedIds.size > 0 ? 'selected' : 'all'}_${new Date().toISOString().split('T')[0]}.xlsx`);
    };

    const productOptions: Option[] = products.map(p => ({ label: p.name, value: p.id }));

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between">
                <h1 className="text-3xl font-bold tracking-tight">{t("Customers")}</h1>
                <Button onClick={exportToExcel}>
                    <Download className="mr-2 h-4 w-4" />
                    {selectedIds.size > 0 ? t("Export Selected") : t("Export All")}
                </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="flex items-center gap-2">
                    <Search className="h-4 w-4 text-muted-foreground" />
                    <Input
                        placeholder={t("Search by name, phone, or email...")}
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full"
                    />
                </div>
                <div>
                    <MultiSelect
                        options={GOV_OPTIONS}
                        selected={selectedGovs}
                        onChange={setSelectedGovs}
                        placeholder={t("Filter by Governorate")}
                    />
                </div>
                <div>
                    <Input
                        type="number"
                        placeholder={t("Min Orders Count")}
                        value={minOrders}
                        onChange={(e) => setMinOrders(e.target.value)}
                        min="0"
                    />
                </div>
                <div>
                    <MultiSelect
                        options={productOptions}
                        selected={selectedProducts}
                        onChange={setSelectedProducts}
                        placeholder={t("Filter by Product")}
                    />
                </div>
            </div>

            <div className="rounded-md border">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead className="w-[40px]">
                                <Checkbox
                                    checked={filteredCustomers.length > 0 && selectedIds.size === filteredCustomers.length}
                                    onCheckedChange={handleSelectAll}
                                />
                            </TableHead>
                            <TableHead>{t("Registration Date")}</TableHead>
                            <TableHead>{t("Name")}</TableHead>
                            <TableHead>{t("Phone")}</TableHead>
                            <TableHead>{t("Governorate")}</TableHead>
                            <TableHead>{t("Total Orders")}</TableHead>
                            <TableHead className="text-right">{t("Actions")}</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow>
                                <TableCell colSpan={5} className="h-24 text-center">
                                    <div className="flex justify-center items-center">
                                        <Loader2 className="h-6 w-6 animate-spin mr-2" />
                                        {t("Loading...")}
                                    </div>
                                </TableCell>
                            </TableRow>
                        ) : filteredCustomers.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={5} className="h-24 text-center">
                                    {t("No customers found.")}
                                </TableCell>
                            </TableRow>
                        ) : (
                            filteredCustomers.map((customer) => (
                                <TableRow key={customer.id} data-state={selectedIds.has(customer.id) ? "selected" : ""}>
                                    <TableCell>
                                        <Checkbox
                                            checked={selectedIds.has(customer.id)}
                                            onCheckedChange={(c) => handleSelectRow(customer.id, c as boolean)}
                                        />
                                    </TableCell>
                                    <TableCell className="text-sm text-muted-foreground">
                                        {new Date(customer.created_at).toLocaleDateString()}
                                    </TableCell>
                                    <TableCell className="font-medium text-primary">
                                        <Link href={`/customers/${customer.id}`} className="hover:underline">
                                            {customer.name}
                                        </Link>
                                    </TableCell>
                                    <TableCell>{customer.phone}</TableCell>
                                    <TableCell>{customer.governorate || "-"}</TableCell>
                                    <TableCell>
                                        {customer.total_orders || 0}
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <Link href={`/customers/${customer.id}`}>
                                            <Button variant="ghost" size="sm">
                                                {t("View")}
                                            </Button>
                                        </Link>
                                    </TableCell>
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
}
