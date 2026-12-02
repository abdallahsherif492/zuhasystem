"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase, fetchAll } from "@/lib/supabase";
import { useBusiness } from "@/contexts/BusinessContext";
import { formatCurrency } from "@/lib/utils";
import { cairoDate, cairoDayStart, nextDay } from "@/lib/cairo-day";

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Loader2, DollarSign, ArrowDownRight, ArrowUpRight, Percent, Package, Wallet, TrendingDown, Truck, AlertTriangle } from "lucide-react";
import { MonthlyPerformance } from "@/components/insights/monthly-performance";
import { MonthForecastView, monthLabel } from "@/components/insights/month-forecast-view";
import { addMonths, monthBounds } from "@/lib/insights/month-forecast";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    Legend,
    ResponsiveContainer,
    PieChart,
    Pie,
    Cell
} from "recharts";

import { Suspense } from "react";

const COLORS = ['#10b981', '#ef4444', '#f59e0b', '#3b82f6', '#8b5cf6'];

/** The month in the address (?month=2026-11), else this month. */
function useMonth(): string {
    const m = useSearchParams().get("month");
    return m && /^\d{4}-\d{2}$/.test(m) ? m : cairoDate().slice(0, 7);
}

/** This month, last month, then each month back two years. */
function MonthPicker() {
    const router = useRouter();
    const params = useSearchParams();
    const month = useMonth();
    const now = cairoDate().slice(0, 7);
    const months = Array.from({ length: 24 }, (_, i) => addMonths(now, -i));
    return (
        <Select value={month} onValueChange={v => {
            const q = new URLSearchParams(params.toString());
            q.delete("from"); q.delete("to"); q.set("month", v);
            router.replace(`?${q.toString()}`, { scroll: false });
        }}>
            <SelectTrigger className="h-11 w-60" dir="rtl"><SelectValue /></SelectTrigger>
            <SelectContent dir="rtl">
                {months.map((m, i) => (
                    <SelectItem key={m} value={m}>{monthLabel(m)}{i === 0 ? " (الشهر ده)" : i === 1 ? " (اللي فات)" : ""}</SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

function ActualReturnsContent() {
    const { activeBusiness } = useBusiness();
    const month = useMonth();
    const [loading, setLoading] = useState(true);

    const [metrics, setMetrics] = useState({
        deliveredRevenue: 0,
        deliveredCogs: 0,
        operationalExpenses: 0,
        adsExpenses: 0,
        courierShippingCost: 0,
        returnsExpenses: 0,
        netProfit: 0,
        profitMargin: 0,
        totalShippingCost: 0,
        damagesLoss: 0
    });

    const [dailyData, setDailyData] = useState<any[]>([]);

    useEffect(() => {
        fetchActualReturns();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [month, activeBusiness]);

    async function fetchActualReturns() {
        setLoading(true);
        try {
            // The month in whole Cairo days, up to today when it is this month.
            const today = cairoDate();
            const { first, nextFirst } = monthBounds(month);
            const lastDay = new Date(Date.parse(`${nextFirst}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
            const fromDay = first;
            const toDay = lastDay < today ? lastDay : today;
            const start = cairoDayStart(fromDay);
            const endExclusive = cairoDayStart(nextDay(toDay));

            // 1. Fetch Collected Orders with fetchAll
            const orders = await fetchAll((from, to) => {
                let q = supabase
                    .from('orders')
                    .select('created_at, total_amount, total_cost, shipping_cost, actual_shipping_cost, status, customer_info')
                    .eq('status', 'Collected')
                    .gte('created_at', start)
                    .lt('created_at', endExclusive);
                if (activeBusiness?.id) {
                    q = q.eq('business_id', activeBusiness.id);
                }
                return q.range(from, to);
            });

            // 2. Fetch Operational Expenses with fetchAll
            const transactions = await fetchAll((from, to) => {
                let q = supabase
                    .from('transactions')
                    .select('transaction_date, amount, category, type')
                    .eq('type', 'expense')
                    .gte('transaction_date', fromDay)
                    .lte('transaction_date', toDay);
                if (activeBusiness?.id) {
                    q = q.eq('business_id', activeBusiness.id);
                }
                return q.range(from, to);
            });

            // 4. Damages, net of anything recovered from them.
            //
            // Units can now come back out of the damaged pile — repaired, or
            // credited by the supplier — so gross total_loss overstates what was
            // lost. The ledger view carries damages as positive loss and
            // recoveries as negative, each on its own date. Falls back to the
            // gross figure until migration 20260910 has created the view.
            const readDamages = (table: string, col: string) => fetchAll((from, to) => {
                let q = supabase
                    .from(table)
                    .select(col)
                    .gte('date', fromDay)
                    .lte('date', toDay);
                if (activeBusiness?.id) {
                    q = q.eq('business_id', activeBusiness.id);
                }
                return q.range(from, to);
            });

            let damages: any[];
            let lossCol = 'loss';
            try {
                damages = await readDamages('v_damage_ledger', 'id, loss');
            } catch {
                lossCol = 'total_loss';
                damages = await readDamages('inventory_damages', 'id, total_loss');
            }

            let damagesLoss = 0;
            (damages || []).forEach(d => {
                damagesLoss += Number(d[lossCol]) || 0;
            });


            // Aggregation
            let rev = 0;
            let cogs = 0;
            let ship = 0;
            let courierTotal = 0;

            const ordersByDate: Record<string, { rev: number, cogs: number, courier: number }> = {};

            // DD/MM/YYYY of the Cairo day, so orders and expenses meet on the same day.
            const dayKey = (ymd: string) => ymd.split('-').reverse().join('/');

            (orders || []).forEach(o => {
                const dateKey = dayKey(cairoDate(o.created_at));
                const r = Number(o.total_amount) || 0;
                const c = Number(o.total_cost) || 0;

                const courierRate = Number(o.actual_shipping_cost) || 0;

                rev += r;
                cogs += c;
                courierTotal += courierRate;
                ship += Number(o.shipping_cost) || 0;

                if (!ordersByDate[dateKey]) ordersByDate[dateKey] = { rev: 0, cogs: 0, courier: 0 };
                ordersByDate[dateKey].rev += r;
                ordersByDate[dateKey].cogs += c;
                ordersByDate[dateKey].courier += courierRate;
            });

            let opex = 0;
            const opexByDate: Record<string, number> = {};
            let adsSpent = 0;
            const adsByDate: Record<string, number> = {};
            // Returns are booked by hand, as expenses under "Returns": what the
            // courier charged for a returned parcel, deposits paid back. Kept
            // on a line of their own, and nothing is estimated for them.
            let returnsSpent = 0;

            (transactions || []).forEach(t => {
                const cat = t.category?.toLowerCase() || '';
                if (cat === 'purchases') return; // Exclude Purchases from opex
                const dateKey = dayKey(String(t.transaction_date).slice(0, 10));
                const amt = Math.abs(Number(t.amount)) || 0;

                if (cat === 'returns') {
                    returnsSpent += amt;
                    opexByDate[dateKey] = (opexByDate[dateKey] || 0) + amt;
                } else if (cat === 'ads') {
                    adsSpent += amt;
                    if (!adsByDate[dateKey]) adsByDate[dateKey] = 0;
                    adsByDate[dateKey] += amt;
                } else {
                    opex += amt;
                    if (!opexByDate[dateKey]) opexByDate[dateKey] = 0;
                    opexByDate[dateKey] += amt;
                }
            });

            const netProfit = rev - cogs - opex - returnsSpent - adsSpent - courierTotal;
            const profitMargin = rev > 0 ? (netProfit / rev) * 100 : 0;

            setMetrics({
                deliveredRevenue: rev,
                deliveredCogs: cogs,
                operationalExpenses: opex,
                adsExpenses: adsSpent,
                courierShippingCost: courierTotal,
                returnsExpenses: returnsSpent,
                netProfit,
                profitMargin,
                totalShippingCost: ship,
                damagesLoss
            });

            // Build Daily Chart Data
            const chartDataMap: Record<string, any> = {};

            // Collect all unique dates
            const allDates = new Set([
                ...Object.keys(ordersByDate),
                ...Object.keys(opexByDate),
                ...Object.keys(adsByDate)
            ]);

            allDates.forEach(date => {
                const r = ordersByDate[date]?.rev || 0;
                const c = ordersByDate[date]?.cogs || 0;
                const courierRate = ordersByDate[date]?.courier || 0;
                const o = opexByDate[date] || 0;
                const a = adsByDate[date] || 0;

                chartDataMap[date] = {
                    date,
                    Revenue: r,
                    COGS: c,
                    OpEx: o,
                    Ads: a,
                    CourierCost: courierRate,
                    NetProfit: r - c - o - a - courierRate
                };
            });

            // Sort dates
            const sortedData = Object.values(chartDataMap).sort((a, b) => {
                const [d1, m1, y1] = a.date.split('/');
                const [d2, m2, y2] = b.date.split('/');
                return new Date(`${y1}-${m1}-${d1}`).getTime() - new Date(`${y2}-${m2}-${d2}`).getTime();
            });

            setDailyData(sortedData);

        } catch (error) {
            console.error("Error calculating actual returns:", error);
        } finally {
            setLoading(false);
        }
    }

    if (loading) {
        return <div className="flex justify-center p-20"><Loader2 className="h-8 w-8 animate-spin" /></div>;
    }

    const pieData = [
        { name: 'Net Profit', value: Math.max(0, metrics.netProfit) }, // Hide if negative
        { name: 'COGS', value: metrics.deliveredCogs },
        { name: 'OpEx', value: metrics.operationalExpenses + metrics.returnsExpenses },
        { name: 'Ads', value: metrics.adsExpenses },
        { name: 'Courier', value: metrics.courierShippingCost }
    ];

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <CardTitle className="text-sm font-medium">Collected Revenue</CardTitle>
                        <DollarSign className="h-4 w-4 text-green-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-green-600">{formatCurrency(metrics.deliveredRevenue)}</div>
                        <p className="text-xs text-muted-foreground mt-1">From Collected orders only</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <CardTitle className="text-sm font-medium">Collected COGS</CardTitle>
                        <Package className="h-4 w-4 text-destructive" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-destructive">-{formatCurrency(metrics.deliveredCogs)}</div>
                        <p className="text-xs text-muted-foreground mt-1">Product costs</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <CardTitle className="text-sm font-medium">OpEx</CardTitle>
                        <Wallet className="h-4 w-4 text-orange-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-orange-500">-{formatCurrency(metrics.operationalExpenses + metrics.returnsExpenses)}</div>
                        <p className="text-xs text-muted-foreground mt-1">Salaries, Rent, Fulfilment{metrics.returnsExpenses > 0 && ` + Returns ${formatCurrency(metrics.returnsExpenses)}`}</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <CardTitle className="text-sm font-medium">Ads Expenses</CardTitle>
                        <TrendingDown className="h-4 w-4 text-primary" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-primary">-{formatCurrency(metrics.adsExpenses)}</div>
                        <p className="text-xs text-muted-foreground mt-1">Marketing spend</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <CardTitle className="text-sm font-medium">Courier Cost</CardTitle>
                        <Truck className="h-4 w-4 text-primary" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-primary">-{formatCurrency(metrics.courierShippingCost)}</div>
                        <p className="text-xs text-muted-foreground mt-1">Delivery fees on store</p>
                    </CardContent>
                </Card>
                
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <CardTitle className="text-sm font-medium">Inventory Damages</CardTitle>
                        <AlertTriangle className="h-4 w-4 text-red-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-red-500">{formatCurrency(metrics.damagesLoss)}</div>
                        <p className="text-xs text-muted-foreground mt-1">Loss from damaged products (Not deducted)</p>
                    </CardContent>
                </Card>
                <Card className="bg-primary/5 border-primary/20">
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <CardTitle className="text-sm font-medium text-primary">Actual Net Profit</CardTitle>
                        <DollarSign className="h-4 w-4 text-primary" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-primary">{formatCurrency(metrics.netProfit)}</div>
                        <p className="text-xs font-medium text-primary/80 mt-1 flex items-center">
                            Margin: {metrics.profitMargin.toFixed(1)}%
                        </p>
                    </CardContent>
                </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <Card className="lg:col-span-2">
                    <CardHeader>
                        <CardTitle>Daily Actual Returns Flow</CardTitle>
                        <CardDescription>Revenue vs Costs and Net Profit per day</CardDescription>
                    </CardHeader>
                    <CardContent className="h-[400px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={dailyData}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                                <XAxis dataKey="date" />
                                <YAxis yAxisId="left" tickFormatter={(value) => `EGP${value / 1000}k`} />
                                <Tooltip formatter={(value: any) => formatCurrency(Number(value))} />
                                <Legend />
                                <Bar yAxisId="left" dataKey="Revenue" fill="#10b981" radius={[4, 4, 0, 0]} />
                                <Bar yAxisId="left" dataKey="COGS" fill="#ef4444" stackId="costs" radius={[0, 0, 0, 0]} />
                                <Bar yAxisId="left" dataKey="OpEx" fill="#f59e0b" stackId="costs" radius={[0, 0, 0, 0]} />
                                <Bar yAxisId="left" dataKey="Ads" fill="#3b82f6" stackId="costs" radius={[0, 0, 0, 0]} />
                                <Bar yAxisId="left" dataKey="CourierCost" fill="#8b5cf6" stackId="costs" radius={[4, 4, 0, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Revenue Breakdown</CardTitle>
                        <CardDescription>Where your money went</CardDescription>
                    </CardHeader>
                    <CardContent className="h-[400px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie
                                    data={pieData}
                                    cx="50%"
                                    cy="50%"
                                    innerRadius={80}
                                    outerRadius={120}
                                    paddingAngle={5}
                                    dataKey="value"
                                >
                                    {pieData.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                    ))}
                                </Pie>
                                <Tooltip formatter={(value: any) => formatCurrency(Number(value))} />
                                <Legend verticalAlign="bottom" height={36} />
                            </PieChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>Calculation Summary</CardTitle>
                    <CardDescription>Detailed breakdown of the actual returns formula</CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="space-y-4 max-w-2xl mx-auto">
                        <div className="flex justify-between items-center py-2 border-b">
                            <span className="font-medium">Total Collected Revenue</span>
                            <span className="text-green-600 font-bold">{formatCurrency(metrics.deliveredRevenue)}</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b">
                            <span className="font-medium text-muted-foreground">- Collected COGS</span>
                            <span className="text-destructive font-semibold">-{formatCurrency(metrics.deliveredCogs)}</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b">
                            <span className="font-medium text-muted-foreground">- Operational Expenses (Salaries, Rent, etc)</span>
                            <span className="text-orange-500 font-semibold">-{formatCurrency(metrics.operationalExpenses)}</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b">
                            <span className="font-medium text-muted-foreground">- Returns (as booked in accounting)</span>
                            <span className="text-orange-500 font-semibold">-{formatCurrency(metrics.returnsExpenses)}</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b">
                            <span className="font-medium text-muted-foreground">- Ad Spends</span>
                            <span className="text-primary font-semibold">-{formatCurrency(metrics.adsExpenses)}</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b">
                            <span className="font-medium text-muted-foreground">- Courier Fees (Actual Cost)</span>
                            <span className="text-primary font-semibold">-{formatCurrency(metrics.courierShippingCost)}</span>
                        </div>
                        <div className="flex justify-between items-center py-4 bg-primary/5 rounded-lg px-4 mt-4">
                            <span className="font-bold text-lg text-primary">Actual Net Profit</span>
                            <span className="font-bold text-xl text-primary">{formatCurrency(metrics.netProfit)}</span>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}

function ForecastTab() {
    const { activeBusiness } = useBusiness();
    const month = useMonth();
    return activeBusiness ? <MonthForecastView key={`${activeBusiness.id}:${month}`} businessId={activeBusiness.id} month={month} /> : null;
}

export default function ActualReturnsPage() {
    return (
        <Suspense fallback={<div className="flex justify-center p-20"><Loader2 className="h-8 w-8 animate-spin" /></div>}>
            <div className="space-y-6">
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    <h1 className="text-3xl font-bold tracking-tight">Actual Returns</h1>
                    <MonthPicker />
                </div>
                <Tabs defaultValue="result" className="space-y-6">
                    <TabsList dir="rtl">
                        <TabsTrigger value="result">النتيجة</TabsTrigger>
                        <TabsTrigger value="forecast">التوقّع</TabsTrigger>
                    </TabsList>
                    <TabsContent value="result" className="space-y-8">
                        <ActualReturnsContent />
                        {/* Its own year, not the month picker's — see the component. */}
                        <MonthlyPerformance />
                    </TabsContent>
                    <TabsContent value="forecast">
                        <ForecastTab />
                    </TabsContent>
                </Tabs>
            </div>
        </Suspense>
    );
}
