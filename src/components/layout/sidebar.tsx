"use client";

import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { usePathname } from "next/navigation";
import { useBusiness } from "@/contexts/BusinessContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { canOpenPage } from "@/lib/navigation-access";
import { useStarterMode, STARTER_PAGES } from "@/hooks/use-starter-mode";
import { Button } from "@/components/ui/button";
import { LayoutDashboard, AlertTriangle, Package, ShoppingCart, Settings, Users, Truck, Banknote, LineChart, ShoppingBag, Megaphone, Box, DollarSign, ShieldCheck, FileText, Ticket, CreditCard, Clock, Inbox, Calendar, LogOut, Globe, ChevronDown, ChevronRight, BarChart3, PieChart, History, BookOpen, Wallet, Upload, LifeBuoy, XCircle, Layers, Target, MessageCircle, RotateCcw } from "lucide-react";

import Image from "next/image";
import { useState, useEffect } from "react";
import { MISSED_ORDERS_IN_QUEUE } from "@/components/orders/missed-order";
import { useWhatsAppWaiting } from "@/hooks/use-whatsapp-waiting";
import { WAITING_STATUSES } from "@/lib/orders/confirm-queue";

interface SidebarProps extends React.HTMLAttributes<HTMLDivElement> { }

export function Sidebar({ className }: SidebarProps) {
    const { t } = useLanguage();
    const { currentUser, userRole, activeBusiness } = useBusiness();
    const handleLogout = async () => {
        await supabase.auth.signOut();
        window.location.href = "/login";
    };

    return (
        <div className={cn("pb-12 h-screen border-r flex flex-col bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60", className)}>
            <div className="space-y-4 py-4 flex-1 overflow-auto custom-scrollbar">
                <div className="px-3 py-2">
                    <div className="flex items-center justify-center mb-8 px-2 flex-col gap-2">
                        <div className="relative h-20 w-40 transition-transform hover:scale-105 duration-300">
                            <Image
                                src={activeBusiness?.logo_url || "/logo.png"}
                                alt={activeBusiness?.name || "eCommerx Logo"}
                                fill sizes="160px"
                                className="object-contain"
                                priority
                            />
                        </div>
                        {activeBusiness?.name && (
                            <h2 className="text-lg font-bold text-center leading-tight tracking-tight text-foreground/90">
                                {activeBusiness.name}
                            </h2>
                        )}
                    </div>
                    <SidebarContent />
                </div>
            </div>

            <div className="p-4 mt-auto border-t flex flex-col gap-2 bg-muted/20">
                {currentUser && (
                    <div className="px-3 py-2 text-xs text-muted-foreground break-all">
                        {t("Logged in as")}:<br />
                        <span className="font-medium text-foreground truncate block mt-0.5">{currentUser.email}</span>
                        {userRole && <div className="mt-1 capitalize text-primary font-medium">{userRole.replace('_', ' ')}</div>}
                    </div>
                )}
                <Button
                    variant="ghost"
                    className="w-full justify-start h-10 text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50 transition-colors"
                    onClick={handleLogout}
                >
                    <LogOut className="mr-2 h-4 w-4" />
                    {t("Log Out")}
                </Button>
            </div>
        </div>
    );
}

type NavItem = {
    title: string;
    href: string;
    icon: React.ElementType;
    exactMatch?: boolean;
    adminOnly?: boolean;
    systemAdminOnly?: boolean;
    /** Key for a live counter rendered beside the label, e.g. "platform-orders". */
    badge?: string;
    subItems?: Omit<NavItem, 'subItems'>[];
};

type NavGroup = {
    title: string;
    items: NavItem[];
};

export function SidebarContent({ onLinkClick }: { onLinkClick?: () => void }) {
    const pathname = usePathname();
    const { userRole, allowedPages, isSystemAdmin, loading, activeBusiness } = useBusiness();
    const { t } = useLanguage();
    const { simpleMenu, isStarter, setShowAll } = useStarterMode();

    // Orders waiting to be confirmed. Shown beside "New from stores" so the
    // queue is visible without opening it — previously the only way to know
    // work had arrived was to go and look.
    const [waitingCount, setWaitingCount] = useState(0);
    const [requestsUnread, setRequestsUnread] = useState(0);
    const waChats = useWhatsAppWaiting(activeBusiness?.id);
    useEffect(() => {
        if (!activeBusiness) return;
        let cancelled = false;
        const load = async () => {
            // A hidden tab does not need a live counter.
            if (document.visibilityState === "hidden") return;
            // Missed orders join the queue as Waiting orders; whoever has the
            // system open moves them in (20261101_missed_orders_in_queue.sql).
            // While they are switched off they are not counted either.
            if (MISSED_ORDERS_IN_QUEUE) {
                await supabase.rpc("missed_leads_promote", { p_business_id: activeBusiness.id });
            }
            let query = supabase
                .from("orders")
                .select("id", { count: "exact", head: true })
                .eq("business_id", activeBusiness.id)
                .in("status", WAITING_STATUSES);
            if (!MISSED_ORDERS_IN_QUEUE) query = query.or("order_type.is.null,order_type.neq.missed");
            const [{ count }, unread] = await Promise.all([
                query,
                // Requests with something I have not read (20261213_order_requests.sql).
                supabase.rpc("order_requests_unread", { p_business_id: activeBusiness.id }),
            ]);
            if (!cancelled) {
                setWaitingCount(count ?? 0);
                setRequestsUnread(unread.error ? 0 : Number(unread.data) || 0);
            }
        };
        load();
        // Refresh periodically: platform orders arrive by webhook, not by
        // anything the user did in this tab. Every 5 minutes, and as soon as
        // the tab is back in front: every read is a request Supabase logs, and
        // its free plan counts the log volume. Not on every page change any
        // more: that was most of its 2,200 reads a day.
        const timer = setInterval(load, 300_000);
        const onVisible = () => { if (document.visibilityState === "visible") load(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => { cancelled = true; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
    }, [activeBusiness]);
    // Route keys survive language changes. Open the everyday groups first.
    const [expandedGroups, setExpandedGroups] = useState<string[]>(["/dashboard", "/orders"]);
    
    const role = (userRole || "").toLowerCase().trim().replace(/_/g, " ");
    const isAdminRole = ["owner", "admin", "platform admin", "super admin"].includes(role);

    const canAccess = (path: string) => {
        return canOpenPage(path, userRole, allowedPages, isSystemAdmin);
    };

    // Define the menu structure
    const menuGroups: NavGroup[] = [
        {
            title: t("Overview"),
            items: [
                { title: t("Dashboard"), href: "/dashboard", icon: LayoutDashboard, exactMatch: true },
                { title: t("Start here"), href: "/getting-started", icon: BookOpen },
                { title: t("System Guide"), href: "/guide", icon: BookOpen },
                { title: t("My day"), href: "/my-hr/today", icon: Target },
                { title: t("My HR"), href: "/my-hr", icon: Calendar },
            ]
        },
        {
            title: t("Sales & Orders"),
            items: [
                // One destination with the lifecycle underneath it. These used
                // to be three sibling entries, which read as three unrelated
                // places rather than stages of the same thing — the single most
                // common "where do I go?" confusion in the app.
                {
                    title: t("Orders"),
                    href: "/orders",
                    icon: ShoppingCart,
                    exactMatch: true,
                    subItems: [
                        { title: t("New from stores"), href: "/platform-orders", icon: Globe, badge: "platform-orders", exactMatch: true },
                        { title: t("Fulfilment & shipping"), href: "/logistics", icon: Truck },
                        { title: t("Shipping problems"), href: "/logistics/issues", icon: LifeBuoy },
                    ]
                },
                { title: t("WhatsApp"), href: "/whatsapp", icon: MessageCircle },
                { title: "طلبات الاسترجاع والتعويض", href: "/requests", icon: RotateCcw },
                { title: t("Customers"), href: "/customers", icon: Users },
                { title: t("Support"), href: "/support", icon: Ticket },
            ]
        },
        {
            title: t("Catalog & Inventory"),
            items: [
                {
                    title: t("Products"),
                    href: "/products",
                    icon: Package,
                    exactMatch: true,
                    subItems: [
                        { title: t("Bundles"), href: "/products/bundles", icon: Layers }
                    ]
                },
                { 
                    title: t("Inventory"), 
                    href: "/inventory", 
                    icon: Box,
                    exactMatch: true,
                    subItems: [
                        { title: t("Damages"), href: "/inventory/damages", icon: AlertTriangle }
                    ]
                },
            ]
        },
        {
            title: t("Supply Chain"),
            items: [
                { title: t("Purchases"), href: "/purchases", icon: ShoppingBag },
                { title: t("Accounts Payable"), href: "/payable", icon: FileText },
                {
                    // Settlements and bulk update were reachable only by landing
                    // on Shipping first and noticing a button — invisible unless
                    // you already knew they existed.
                    title: t("Shipping"),
                    href: "/shipping",
                    icon: Truck,
                    exactMatch: true,
                    subItems: [
                        { title: t("Courier Settlements"), href: "/shipping/settlements", icon: Wallet },
                        { title: t("Bulk Status Update"), href: "/shipping/update", icon: Upload },
                    ]
                },
            ]
        },
        {
            title: t("Finance & Growth"),
            items: [
                { title: t("Accounting"), href: "/accounting", icon: Banknote },
                { title: t("Ads Spent"), href: "/ads", icon: Megaphone },
                { 
                    title: t("Insights"), 
                    href: "/insights", 
                    icon: LineChart,
                    exactMatch: true,
                    subItems: [
                        { title: t("Platform Orders"), href: "/insights/platform-orders", icon: Globe },
                        { title: t("Revenues"), href: "/insights/revenues", icon: DollarSign },
                        { title: t("Actual Returns"), href: "/insights/actual-returns", icon: DollarSign },
                        { title: t("Monthly Plan"), href: "/insights/planner", icon: Target },
                        { title: t("Cancellations"), href: "/insights/cancellations", icon: XCircle },
                        { title: t("Expenses"), href: "/insights/expenses", icon: Banknote },
                        { title: t("Channels"), href: "/insights/channel-analytics", icon: PieChart },
                        { title: t("Products"), href: "/insights/products-analysis", icon: BarChart3 },
                    ]
                },
            ]
        },

        {
            title: t("Administration"),
            items: [
                { 
                    title: t("Team"), 
                    href: "/team", 
                    icon: Users,
                    exactMatch: true,
                    adminOnly: true,
                    subItems: [
                        { title: t("Attendance"), href: "/team/attendance", icon: Clock },
                        { title: t("Leave Requests"), href: "/team/requests", icon: Inbox },
                        { title: t("Payroll"), href: "/team/payroll", icon: Wallet },
                        { title: t("Daily targets"), href: "/team/targets", icon: Target },
                    ]
                },
                { title: t("Actions Log"), href: "/actions-log", icon: History, adminOnly: true },
                { title: t("WhatsApp settings"), href: "/settings/whatsapp", icon: MessageCircle },
                { title: t("Settings"), href: "/settings", icon: Settings, exactMatch: true },
            ]
        }

    ];

    // Filter accessible groups and items
    const accessibleGroups = menuGroups.map(group => {
        const filteredItems = group.items.filter(item => {
            if (item.systemAdminOnly && !isSystemAdmin) return false;
            if (item.adminOnly && !isAdminRole && !isSystemAdmin) {
                // Team is a special case, users might have access to /team/something via allowedPages
                if (item.href === "/team" && (canAccess("/team/attendance") || canAccess("/team/requests"))) {
                    return true; 
                }
                return false;
            }
            return canAccess(item.href) || !!item.subItems?.some(sub => canAccess(sub.href));
        }).map(item => {
            if (item.subItems) {
                const filteredSubItems = item.subItems.filter(subItem => canAccess(subItem.href));
                if (!canAccess(item.href) && filteredSubItems.length) {
                    return { ...filteredSubItems[0], subItems: filteredSubItems.slice(1) };
                }
                return { ...item, subItems: filteredSubItems };
            }
            return item;
        });
        
        return { ...group, items: filteredItems };
    }).filter(group => group.items.length > 0);

    // A store still setting up sees the pages its first week needs, "Start
    // here" first. Nothing is disabled: every page stays reachable by link and
    // through "all pages" below.
    const visibleGroups = !simpleMenu ? accessibleGroups : accessibleGroups.map(group => ({
        ...group,
        items: group.items
            .filter(item => STARTER_PAGES.has(item.href))
            .map(item => item.subItems ? { ...item, subItems: item.subItems.filter(sub => STARTER_PAGES.has(sub.href)) } : item)
            .sort((a, b) => Number(b.href === "/getting-started") - Number(a.href === "/getting-started")),
    })).filter(group => group.items.length > 0);

    // Auto-expand groups based on active path
    useEffect(() => {
        const activeGroups: string[] = [];
        visibleGroups.forEach(group => {
            const hasActiveItem = group.items.some(item => {
                const isItemActive = item.exactMatch ? pathname === item.href : pathname.startsWith(item.href);
                const hasActiveSubItem = item.subItems?.some(sub => sub.exactMatch ? pathname === sub.href : pathname.startsWith(sub.href));
                return isItemActive || hasActiveSubItem;
            });
            if (hasActiveItem) activeGroups.push(group.items[0].href);
        });
        // Prevent closing manually expanded groups, just add the active ones
        setExpandedGroups(prev => Array.from(new Set([...prev, ...activeGroups])));
    }, [pathname, loading, simpleMenu]); // Added loading to deps to re-evaluate once loaded

    const toggleGroup = (title: string) => {
        setExpandedGroups(prev => 
            prev.includes(title) ? prev.filter(g => g !== title) : [...prev, title]
        );
    };

    if (loading) {
        return (
            <div className="space-y-4 p-4">
                {[1,2,3,4,5].map(i => (
                    <div key={i} className="space-y-2">
                        <div className="h-4 bg-muted/60 rounded w-1/3 animate-pulse mb-3"></div>
                        <div className="h-8 bg-muted rounded w-full animate-pulse"></div>
                        <div className="h-8 bg-muted rounded w-full animate-pulse"></div>
                    </div>
                ))}
            </div>
        );
    }

    return (
        <div className="space-y-6 select-none">
            {visibleGroups.map((group, groupIndex) => {
                const groupKey = group.items[0].href;
                // The short menu is short enough to show whole; collapsed groups there only hid the next step.
                const isExpanded = simpleMenu || expandedGroups.includes(groupKey);
                
                return (
                    <div key={groupIndex} className="space-y-1">
                        <button
                            onClick={() => toggleGroup(groupKey)}
                            aria-expanded={isExpanded}
                            className="w-full min-h-11 flex items-center justify-between px-3 py-2 text-xs font-bold text-foreground/80 hover:text-foreground hover:bg-muted/50 rounded-md transition-colors group"
                        >
                            <span className="uppercase tracking-widest">{group.title}</span>
                            {isExpanded ? (
                                <ChevronDown className="h-4 w-4 opacity-70 group-hover:opacity-100 transition-all" />
                            ) : (
                                <ChevronRight className="h-4 w-4 opacity-70 group-hover:opacity-100 transition-all" />
                            )}
                        </button>
                        
                        <div inert={!isExpanded} className={cn(
                            "grid transition-all duration-200 ease-in-out",
                            isExpanded ? "grid-rows-[1fr] opacity-100 mt-1" : "grid-rows-[0fr] opacity-0"
                        )}>
                            <div className="overflow-hidden space-y-1">
                                {group.items.map((item, itemIndex) => {
                                    const isActive = item.exactMatch ? pathname === item.href : pathname.startsWith(item.href) && !item.subItems?.some(s => pathname.startsWith(s.href));
                                    
                                    return (
                                        <div key={itemIndex} className="space-y-1">
                                            <Link href={item.href} onClick={onLinkClick} prefetch={false}>
                                                <Button
                                                    variant={isActive ? "secondary" : "ghost"}
                                                    className={cn(
                                                        "w-full justify-start min-h-11 transition-all duration-200",
                                                        isActive ? "bg-primary text-primary-foreground font-medium hover:bg-primary/90 shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                                                    )}
                                                >
                                                    <item.icon className={cn("mr-3 h-4 w-4", isActive ? "text-primary-foreground" : "opacity-70")} />
                                                    <span className="flex-1 text-start">{item.title}</span>
                                                    {item.href === "/whatsapp" && waChats > 0 && (
                                                        <span className="ms-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#25d366] px-1.5 text-[11px] font-bold tabular-nums text-white">{waChats}</span>
                                                    )}
                                                    {item.href === "/requests" && requestsUnread > 0 && (
                                                        <span className="ms-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold tabular-nums text-white" title="طلبات فيها رسايل جديدة">{requestsUnread}</span>
                                                    )}
                                                </Button>
                                            </Link>
                                            
                                            {/* Sub Items */}
                                            {item.subItems && item.subItems.length > 0 && (
                                                <div className="ml-9 border-l-2 border-muted pl-2 space-y-1 my-1">
                                                    {item.subItems.map((subItem, subIndex) => {
                                                        const isSubActive = subItem.exactMatch ? pathname === subItem.href : pathname.startsWith(subItem.href);
                                                        return (
                                                            <Link key={subIndex} href={subItem.href} onClick={onLinkClick} prefetch={false}>
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    className={cn(
                                                                        "w-full justify-start min-h-11 text-sm transition-colors",
                                                                        isSubActive 
                                                                            ? "bg-muted/50 text-foreground font-medium" 
                                                                            : "text-muted-foreground hover:text-foreground hover:bg-muted/30"
                                                                    )}
                                                                >
                                                                    <subItem.icon className={cn("mr-2 h-3.5 w-3.5", isSubActive ? "text-foreground" : "opacity-50")} />
                                                                    <span className="flex-1 text-start">{subItem.title}</span>
                                                                    {subItem.badge === "platform-orders" && waitingCount > 0 && (
                                                                        <span className="ms-2 inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold tabular-nums">
                                                                            {waitingCount}
                                                                        </span>
                                                                    )}
                                                                </Button>
                                                            </Link>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                );
            })}
            {isStarter && (
                <div className="px-3">
                    <Button
                        variant="outline"
                        size="sm"
                        className="w-full min-h-11 text-xs"
                        onClick={() => setShowAll(simpleMenu)}
                    >
                        {simpleMenu ? t("Show all pages") : t("Show the essentials only")}
                    </Button>
                </div>
            )}
            <style jsx global>{`
                .custom-scrollbar::-webkit-scrollbar {
                    width: 4px;
                }
                .custom-scrollbar::-webkit-scrollbar-track {
                    background: transparent;
                }
                .custom-scrollbar::-webkit-scrollbar-thumb {
                    background: hsl(var(--muted));
                    border-radius: 4px;
                }
                .custom-scrollbar:hover::-webkit-scrollbar-thumb {
                    background: hsl(var(--muted-foreground) / 0.3);
                }
            `}</style>
        </div>
    );
}
