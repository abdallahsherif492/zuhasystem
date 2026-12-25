"use client";

import { EasyOrdersImportButton } from "@/components/onboarding/easyorders-import-button";
import { TutorialVideoButton } from "@/components/onboarding/tutorials";
import { useStarterMode } from "@/hooks/use-starter-mode";
import { useState, useEffect } from "react";
import { useBusiness } from "@/contexts/BusinessContext";
import { useLanguage, DEFAULT_LANGUAGE, DEFAULT_DIRECTION } from "@/contexts/LanguageContext";
import { MyPreferences } from "@/components/settings/my-preferences";
import { CommissionSettings } from "@/components/settings/commission-settings";
import { DailyTargetsSettings } from "@/components/settings/daily-targets-settings";
import { supabase } from "@/lib/supabase";
import { themeConfigNow } from "@/lib/theme-config";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Loader2, Upload, Trash2, CheckCircle2, BookOpen } from "lucide-react";

import Image from "next/image";
import { IntegrationLogs } from "@/components/settings/integration-logs";
import { SubscriptionSettings } from "@/components/settings/subscription-settings";
import { EngezSettings } from "@/components/settings/engez-settings";
import { KangarooSettings } from "@/components/settings/kangaroo-settings";
import { IntegrationInstructions } from "@/components/settings/integration-instructions";
import { AiSettingsCard } from "@/components/settings/ai-settings";
import { CustomerShippingSettingsCard } from "@/components/settings/customer-shipping-settings";
import { WaybillSettingsCard } from "@/components/settings/waybill-settings";
import { CancellationReviewSettingsCard } from "@/components/settings/cancellation-review-settings";

/**
 * A logo at most 512px on its longest side, as WebP (keeps transparency).
 * Returns the original file when the browser cannot decode or encode it.
 */
async function shrinkLogo(file: File, max = 512): Promise<Blob> {
    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.9));
        return blob && blob.size < file.size ? blob : file;
    } catch {
        return file;
    }
}

export default function SettingsPage() {
    const { activeBusiness, userRole } = useBusiness();
    const { t } = useLanguage();
    // Setup help and catalogue import are for stores still getting started.
    const { isStarter: isStarterStore } = useStarterMode();
    
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [successMessage, setSuccessMessage] = useState("");
    const [activeTab, setActiveTab] = useState("theme");
    useEffect(() => {
        const tab = new URLSearchParams(window.location.search).get("tab");
        if (tab && ["theme", "shipping", "platforms", "tools", "inventory", "waybill", "cancellations", "commission", "targets", "billing"].includes(tab)) setActiveTab(tab);
    }, []);
    
    // Form state
    const [businessName, setBusinessName] = useState<string>("");
    const [language, setLanguage] = useState<string>(DEFAULT_LANGUAGE);
    const [direction, setDirection] = useState<string>(DEFAULT_DIRECTION);
    const [primaryColor, setPrimaryColor] = useState<string>("#0f172a");
    const [secondaryColor, setSecondaryColor] = useState<string>("#000000");
    const [darkMode, setDarkMode] = useState<string>("system");
    const [logoFile, setLogoFile] = useState<File | null>(null);
    const [logoPreview, setLogoPreview] = useState<string | null>(null);
    const [restockHistoryDays, setRestockHistoryDays] = useState<number>(14);
    const [restockCoverageDays, setRestockCoverageDays] = useState<number>(14);

    // Integrations State
    const [integrations, setIntegrations] = useState<any>({
        shipping: {
            telegraph: { enabled: false, username: "", password: "", autoSync: false, autoSyncIntervalMinutes: 15, shippingCompanyId: "" },
            bosta: { enabled: false, apiKey: "", autoSync: false, autoSyncIntervalMinutes: 15, shippingCompanyId: "" },
            jt: { enabled: false, apiKey: "", eccompanyid: "", apiUrl: "https://api.jet.co.id/api/order/track", autoSync: false, autoSyncIntervalMinutes: 15, shippingCompanyId: "" },
            aramex: { enabled: false, username: "", password: "", accountId: "", accountPin: "", accountEntity: "", accountCountryCode: "", apiUrl: "https://ws.aramex.net/ShippingAPI.V2/Tracking/Service_1_0.svc/json", autoSync: false, autoSyncIntervalMinutes: 15, shippingCompanyId: "" },
            filtareeq: { enabled: false, apiKey: "", autoSync: false, autoSyncIntervalMinutes: 15, shippingCompanyId: "" },
            turbo: { enabled: false, apiKey: "", accountId: "", followupPhone: "", autoSync: false, autoSyncIntervalMinutes: 15, shippingCompanyId: "" },
            engez: { enabled: false, username: "", password: "", shippingCompanyId: "", webhookKey: "" },
            kangaroo: { enabled: false, companyId: "", accessToken: "", shippingCompanyId: "", senderPhone: "", senderAddress: "" }
        },
        platforms: {
            easyorders: { enabled: false, apiKey: "", webhookToken: "", leadKey: "" }
        },
        tools: {
            vrobo: { enabled: false, apiKey: "", merchantId: "", reasonId: "2", autoSync: false, autoSyncIntervalMinutes: 60 }
        }
    });

    const [shippingCompanies, setShippingCompanies] = useState<any[]>([]);

    useEffect(() => {
        if (activeBusiness) {
            setBusinessName(activeBusiness.name || "");
            setLanguage(activeBusiness.theme_config?.language || DEFAULT_LANGUAGE);
            setDirection(activeBusiness.theme_config?.direction || DEFAULT_DIRECTION);
            setPrimaryColor(activeBusiness.theme_config?.primaryColor || "#0f172a");
            setSecondaryColor(activeBusiness.theme_config?.secondaryColor || "#000000");
            setDarkMode(activeBusiness.theme_config?.darkMode || "system");
            setLogoPreview(activeBusiness.logo_url);
            setRestockHistoryDays(activeBusiness.theme_config?.restock_history_days || 14);
            setRestockCoverageDays(activeBusiness.theme_config?.restock_coverage_days || 14);
            
            // Handle legacy EasyOrders settings
            const legacyWebhook = activeBusiness.theme_config?.easyorders_token || "";
            const legacyApiKey = activeBusiness.theme_config?.easyorders_api_key || "";
            
            // Merge existing integrations or setup defaults
            const savedIntegrations = activeBusiness.theme_config?.integrations || {};
            
            setIntegrations({
                shipping: {
                    telegraph: {
                        enabled: savedIntegrations.shipping?.telegraph?.enabled || false,
                        username: savedIntegrations.shipping?.telegraph?.username || "",
                        password: savedIntegrations.shipping?.telegraph?.password || "",
                        autoSync: savedIntegrations.shipping?.telegraph?.autoSync || false,
                        autoSyncIntervalMinutes: savedIntegrations.shipping?.telegraph?.autoSyncIntervalMinutes || 15,
                        shippingCompanyId: savedIntegrations.shipping?.telegraph?.shippingCompanyId || ""
                    },
                    bosta: {
                        enabled: savedIntegrations.shipping?.bosta?.enabled || false,
                        apiKey: savedIntegrations.shipping?.bosta?.apiKey || "",
                        autoSync: savedIntegrations.shipping?.bosta?.autoSync || false,
                        autoSyncIntervalMinutes: savedIntegrations.shipping?.bosta?.autoSyncIntervalMinutes || 15,
                        shippingCompanyId: savedIntegrations.shipping?.bosta?.shippingCompanyId || ""
                    },
                    jt: {
                        enabled: savedIntegrations.shipping?.jt?.enabled || false,
                        apiKey: savedIntegrations.shipping?.jt?.apiKey || "",
                        eccompanyid: savedIntegrations.shipping?.jt?.eccompanyid || "",
                        apiUrl: savedIntegrations.shipping?.jt?.apiUrl || "https://api.jet.co.id/api/order/track",
                        autoSync: savedIntegrations.shipping?.jt?.autoSync || false,
                        autoSyncIntervalMinutes: savedIntegrations.shipping?.jt?.autoSyncIntervalMinutes || 15,
                        shippingCompanyId: savedIntegrations.shipping?.jt?.shippingCompanyId || ""
                    },
                    aramex: {
                        enabled: savedIntegrations.shipping?.aramex?.enabled || false,
                        username: savedIntegrations.shipping?.aramex?.username || "",
                        password: savedIntegrations.shipping?.aramex?.password || "",
                        accountId: savedIntegrations.shipping?.aramex?.accountId || "",
                        accountPin: savedIntegrations.shipping?.aramex?.accountPin || "",
                        accountEntity: savedIntegrations.shipping?.aramex?.accountEntity || "",
                        accountCountryCode: savedIntegrations.shipping?.aramex?.accountCountryCode || "",
                        apiUrl: savedIntegrations.shipping?.aramex?.apiUrl || "https://ws.aramex.net/ShippingAPI.V2/Tracking/Service_1_0.svc/json",
                        autoSync: savedIntegrations.shipping?.aramex?.autoSync || false,
                        autoSyncIntervalMinutes: savedIntegrations.shipping?.aramex?.autoSyncIntervalMinutes || 15,
                        shippingCompanyId: savedIntegrations.shipping?.aramex?.shippingCompanyId || ""
                    },
                    filtareeq: {
                        enabled: savedIntegrations.shipping?.filtareeq?.enabled || false,
                        apiKey: savedIntegrations.shipping?.filtareeq?.apiKey || "",
                        autoSync: savedIntegrations.shipping?.filtareeq?.autoSync || false,
                        autoSyncIntervalMinutes: savedIntegrations.shipping?.filtareeq?.autoSyncIntervalMinutes || 15,
                        shippingCompanyId: savedIntegrations.shipping?.filtareeq?.shippingCompanyId || ""
                    },
                    turbo: {
                        enabled: savedIntegrations.shipping?.turbo?.enabled || false,
                        apiKey: savedIntegrations.shipping?.turbo?.apiKey || "",
                        accountId: savedIntegrations.shipping?.turbo?.accountId || "",
                        followupPhone: savedIntegrations.shipping?.turbo?.followupPhone || "",
                        autoSync: savedIntegrations.shipping?.turbo?.autoSync || false,
                        autoSyncIntervalMinutes: savedIntegrations.shipping?.turbo?.autoSyncIntervalMinutes || 15,
                        shippingCompanyId: savedIntegrations.shipping?.turbo?.shippingCompanyId || "",
                        lastSyncAt: savedIntegrations.shipping?.turbo?.lastSyncAt,
                    },
                    engez: {
                        enabled: savedIntegrations.shipping?.engez?.enabled || false,
                        username: savedIntegrations.shipping?.engez?.username || "",
                        password: savedIntegrations.shipping?.engez?.password || "",
                        shippingCompanyId: savedIntegrations.shipping?.engez?.shippingCompanyId || "",
                        webhookKey: savedIntegrations.shipping?.engez?.webhookKey || ""
                    },
                    kangaroo: {
                        enabled: savedIntegrations.shipping?.kangaroo?.enabled || false,
                        companyId: savedIntegrations.shipping?.kangaroo?.companyId || "",
                        accessToken: savedIntegrations.shipping?.kangaroo?.accessToken || "",
                        shippingCompanyId: savedIntegrations.shipping?.kangaroo?.shippingCompanyId || "",
                        senderPhone: savedIntegrations.shipping?.kangaroo?.senderPhone || "",
                        senderAddress: savedIntegrations.shipping?.kangaroo?.senderAddress || ""
                    }
                },
                platforms: {
                    easyorders: {
                        enabled: savedIntegrations.platforms?.easyorders?.enabled || !!legacyWebhook,
                        apiKey: savedIntegrations.platforms?.easyorders?.apiKey || legacyApiKey,
                        webhookToken: savedIntegrations.platforms?.easyorders?.webhookToken || legacyWebhook,
                        leadKey: savedIntegrations.platforms?.easyorders?.leadKey || ""
                    },
                    shopify: {
                        enabled: savedIntegrations.platforms?.shopify?.enabled || false,
                        storeDomain: savedIntegrations.platforms?.shopify?.storeDomain || "",
                        accessToken: savedIntegrations.platforms?.shopify?.accessToken || "",
                        clientId: savedIntegrations.platforms?.shopify?.clientId || "",
                        clientSecret: savedIntegrations.platforms?.shopify?.clientSecret || ""
                    }
                },

                tools: {
                    vrobo: {
                        enabled: savedIntegrations.tools?.vrobo?.enabled || false,
                        apiKey: savedIntegrations.tools?.vrobo?.apiKey || "",
                        merchantId: savedIntegrations.tools?.vrobo?.merchantId || "",
                        reasonId: savedIntegrations.tools?.vrobo?.reasonId || "2",
                        autoSync: savedIntegrations.tools?.vrobo?.autoSync || false,
                        autoSyncIntervalMinutes: savedIntegrations.tools?.vrobo?.autoSyncIntervalMinutes || 60
                    }
                }
            });
        }
    }, [activeBusiness]);

    useEffect(() => {
        if (activeBusiness) {
            const fetchShippingCompanies = async () => {
                const { data } = await supabase
                    .from("shipping_companies")
                    .select("id, name")
                    .eq("business_id", activeBusiness.id);
                if (data) setShippingCompanies(data);
            };
            fetchShippingCompanies();
        }
    }, [activeBusiness]);

    // Everyone else gets the one part of this page that is theirs: their own
    // language and direction. The business settings stay with the owner.
    if (!userRole || (userRole !== "owner" && !userRole.toLowerCase().includes("super"))) {
        return (
            <div className="min-w-0 flex-1 space-y-4 p-0 sm:p-4 lg:p-8 pt-6">
                <h2 className="text-3xl font-bold tracking-tight">{t("Settings")}</h2>
                <MyPreferences />
            </div>
        );
    }

    if (!activeBusiness) {
        return <div className="flex justify-center p-20"><Loader2 className="h-8 w-8 animate-spin" /></div>;
    }

    const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setLogoFile(file);
            setLogoPreview(URL.createObjectURL(file));
        }
    };

    const handleRemoveLogo = () => {
        setLogoFile(null);
        setLogoPreview(null);
    };

    const handleIntegrationChange = (category: string, service: string, field: string, value: any) => {
        setIntegrations((prev: any) => ({
            ...prev,
            [category]: {
                ...prev[category],
                [service]: {
                    ...prev[category][service],
                    [field]: value
                }
            }
        }));
    };

    const handleSaveTheme = async () => {
        if (!activeBusiness) return;
        setSaving(true);
        setSuccessMessage("");
        
        try {
            let finalLogoUrl = logoPreview; 

            if (logoFile) {
                // Shrunk before upload: the logo appears on every page and one
                // store's 1.1 MB original was a real share of the monthly egress.
                const small = await shrinkLogo(logoFile);
                const fileExt = small.type === "image/webp" ? "webp" : logoFile.name.split('.').pop();
                const fileName = `${activeBusiness.id}-logo-${Date.now()}.${fileExt}`;
                
                const { error: uploadError } = await supabase.storage
                    .from('business_logos')
                    .upload(fileName, small, {
                        contentType: small.type || logoFile.type,
                        // The name changes on every upload, so it can be cached for good.
                        cacheControl: "31536000",
                    });
                    
                if (uploadError) throw uploadError;

                const { data: publicUrlData } = supabase.storage
                    .from('business_logos')
                    .getPublicUrl(fileName);
                    
                finalLogoUrl = publicUrlData.publicUrl;
            }

            const newThemeConfig = {
                ...await themeConfigNow(activeBusiness.id),
                language,
                direction,
                primaryColor,
                secondaryColor,
                darkMode,
                // Maintain backwards compatibility if other functions depend on it
                easyorders_token: integrations.platforms.easyorders.webhookToken,
                easyorders_api_key: integrations.platforms.easyorders.apiKey,
                integrations: integrations,
                restock_history_days: restockHistoryDays,
                restock_coverage_days: restockCoverageDays
            };

            const { error: updateError, data: updatedData } = await supabase
                .from('businesses')
                .update({
                    name: businessName,
                    logo_url: finalLogoUrl,
                    theme_config: newThemeConfig
                })
                .eq('id', activeBusiness.id)
                .select();

            if (updateError) throw updateError;
            if (!updatedData || updatedData.length === 0) {
                throw new Error("RLS_BLOCKED");
            }

            setSuccessMessage("Settings saved successfully! Refreshing to apply...");
            
            setTimeout(() => {
                window.location.reload();
            }, 1500);

        } catch (error: any) {
            console.error("Error saving theme settings:", error);
            if (error?.message === "RLS_BLOCKED") {
                alert("Failed to save settings: You do not have permission to modify this business's settings (Must be the Owner).");
            } else {
                alert("Failed to save settings. Make sure the storage bucket exists.");
            }
        } finally {
            setSaving(false);
        }
    };

    /**
     * The key the missed-orders script on the store sends with every lead
     * (public/leads.js → /api/leads). It is public by nature — it sits in the
     * store's page — and only lets someone add leads to this business, which
     * are bot-scored and throttled; a new one stops the old snippet working.
     */
    const generateLeadKey = async () => {
        setSaving(true);
        try {
            const key = Array.from(crypto.getRandomValues(new Uint8Array(12))).map(b => b.toString(16).padStart(2, "0")).join("");
            const easyorders = { ...integrations.platforms.easyorders, leadKey: key };
            const newThemeConfig = {
                ...await themeConfigNow(activeBusiness!.id),
                integrations: { ...integrations, platforms: { ...integrations.platforms, easyorders } },
            };
            const { error, data } = await supabase.from("businesses").update({ theme_config: newThemeConfig }).eq("id", activeBusiness!.id).select("id");
            if (error) throw error;
            if (!data || data.length === 0) throw new Error("RLS_BLOCKED");
            handleIntegrationChange("platforms", "easyorders", "leadKey", key);
            toast.success("اتعمل كود التتبع. انسخه وحطه في EasyOrders.");
        } catch (error) {
            console.error(error);
            toast.error("ماتعملش، جرّب تاني");
        } finally {
            setSaving(false);
        }
    };

    const generateEasyOrdersToken = async () => {
        setSaving(true);
        try {
            const newToken = Array.from(crypto.getRandomValues(new Uint8Array(16)))
                .map(b => b.toString(16).padStart(2, '0'))
                .join('');
            
            handleIntegrationChange('platforms', 'easyorders', 'webhookToken', newToken);
            handleIntegrationChange('platforms', 'easyorders', 'enabled', true);
            
            // Save immediately
            const newThemeConfig = {
                ...await themeConfigNow(activeBusiness!.id),
                easyorders_token: newToken,
                integrations: {
                    ...integrations,
                    platforms: {
                        ...integrations.platforms,
                        easyorders: {
                            ...integrations.platforms.easyorders,
                            webhookToken: newToken,
                            enabled: true
                        }
                    }
                }
            };
            
            const { error: updateError, data: updatedData } = await supabase
                .from('businesses')
                .update({ theme_config: newThemeConfig })
                .eq('id', activeBusiness!.id)
                .select();
                
            if (updateError) throw updateError;
            if (!updatedData || updatedData.length === 0) {
                throw new Error("RLS_BLOCKED");
            }
            
            toast.success(t("Token generated successfully"));
        } catch (error: any) {
            console.error("Error generating token:", error);
            if (error?.message === "RLS_BLOCKED") {
                toast.error("Failed to generate token: You do not have permission to modify settings (Must be the Owner).");
            } else {
                toast.error("Failed to generate and save token");
            }
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="min-w-0 flex-1 space-y-4 p-0 sm:p-4 lg:p-8 pt-6">
            <div className="flex items-center justify-between space-y-2">
                <h2 className="text-3xl font-bold tracking-tight">{t("Settings")}</h2>
            </div>
            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4 min-w-0">
                <TabsList id="integrations-tab" className="h-auto max-w-full flex-wrap justify-start gap-1">
                    <TabsTrigger value="theme">{t("Theme & Appearance")}</TabsTrigger>
                    <TabsTrigger value="shipping">{t("Shipping Companies")}</TabsTrigger>
                    <TabsTrigger value="platforms">{t("Order Platforms")}</TabsTrigger>
                    <TabsTrigger value="ai">🤖 الذكاء الاصطناعي</TabsTrigger>
                    <TabsTrigger value="tools">{t("Tools")}</TabsTrigger>
                    <TabsTrigger value="inventory">{t("Inventory")}</TabsTrigger>
                    <TabsTrigger value="waybill">{t("Waybill")}</TabsTrigger>
                    <TabsTrigger value="cancellations">{t("Cancellations")}</TabsTrigger>
                    <TabsTrigger value="commission">{t("Commission")}</TabsTrigger>
                    <TabsTrigger value="targets">{t("Daily targets")}</TabsTrigger>
                    <TabsTrigger value="billing">{t("Billing & Subscription")}</TabsTrigger>
                    <TabsTrigger value="logs">{t("System Logs")}</TabsTrigger>
                </TabsList>
                
                <TabsContent value="theme" className="space-y-4">
                    {/* First on the tab: the setting a person is most likely
                        here to change, and the only one on this page that is
                        theirs rather than the whole team's. */}
                    <MyPreferences />

                    <Card>
                        <CardHeader>
                            <CardTitle>{t("Theme & Appearance")}</CardTitle>
                            <CardDescription>
                                Customize how the system looks for your business.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            
                            <div className="space-y-2">
                                <Label>{t("Business Logo")}</Label>
                                <div className="flex items-center gap-6">
                                    <div className="relative h-24 w-24 rounded-md border flex items-center justify-center bg-muted overflow-hidden">
                                        {logoPreview ? (
                                            <Image src={logoPreview} alt="Logo" fill className="object-contain p-2" />
                                        ) : (
                                            <span className="text-xs text-muted-foreground">No Logo</span>
                                        )}
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        <div className="flex gap-2">
                                            <Label htmlFor="logo-upload" className="cursor-pointer inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground h-9 px-4 py-2">
                                                <Upload className="h-4 w-4 mr-2" />
                                                {t("Upload Logo")}
                                            </Label>
                                            <input 
                                                id="logo-upload" 
                                                type="file" 
                                                accept="image/*" 
                                                className="hidden" 
                                                onChange={handleLogoChange}
                                            />
                                            {logoPreview && (
                                                <Button variant="outline" size="sm" onClick={handleRemoveLogo}>
                                                    <Trash2 className="h-4 w-4 mr-2" />
                                                    {t("Remove Logo")}
                                                </Button>
                                            )}
                                        </div>
                                        <p className="text-xs text-muted-foreground">
                                            Recommended: Square image, max 5MB.
                                        </p>
                                    </div>
                                </div>
                            </div>

                            <div className="grid gap-6 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label>{t("Business Name")}</Label>
                                    <Input 
                                        type="text" 
                                        value={businessName} 
                                        onChange={(e) => setBusinessName(e.target.value)} 
                                        placeholder={t("Business Name")}
                                    />
                                </div>

                                {/* Still here, but no longer what anyone sees:
                                    these are the values a new member starts on
                                    until they pick their own in My Preferences. */}
                                <div className="space-y-2">
                                    <Label>{t("Default language for new members")}</Label>
                                    <Select value={language} onValueChange={setLanguage}>
                                        <SelectTrigger>
                                            <SelectValue placeholder={t("Select Language")} />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="en">{t("English")}</SelectItem>
                                            <SelectItem value="ar">{t("Arabic")}</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <p className="text-xs text-muted-foreground">
                                        {t("Anyone who has chosen their own language keeps it.")}
                                    </p>
                                </div>

                                <div className="space-y-2">
                                    <Label>{t("Default layout direction")}</Label>
                                    <Select value={direction} onValueChange={setDirection}>
                                        <SelectTrigger>
                                            <SelectValue placeholder={t("Select Direction")} />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="ltr">{t("Left to Right (LTR)")}</SelectItem>
                                            <SelectItem value="rtl">{t("Right to Left (RTL)")}</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <p className="text-xs text-muted-foreground">
                                        {t("Controls the page layout direction, independently of the language.")}
                                    </p>
                                </div>

                                <div className="space-y-2">
                                    <Label>{t("Primary Color")}</Label>
                                    <div className="flex gap-3 items-center">
                                        <Input 
                                            type="color" 
                                            value={primaryColor} 
                                            onChange={(e) => setPrimaryColor(e.target.value)} 
                                            className="w-16 h-10 p-1 cursor-pointer"
                                        />
                                        <Input 
                                            type="text" 
                                            value={primaryColor} 
                                            onChange={(e) => setPrimaryColor(e.target.value)} 
                                            className="font-mono"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label>{t("Secondary Color")}</Label>
                                    <div className="flex gap-3 items-center">
                                        <Input 
                                            type="color" 
                                            value={secondaryColor} 
                                            onChange={(e) => setSecondaryColor(e.target.value)} 
                                            className="w-16 h-10 p-1 cursor-pointer"
                                        />
                                        <Input 
                                            type="text" 
                                            value={secondaryColor} 
                                            onChange={(e) => setSecondaryColor(e.target.value)} 
                                            className="font-mono"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label>{t("Theme Appearance")}</Label>
                                    <Select value={darkMode} onValueChange={setDarkMode}>
                                        <SelectTrigger>
                                            <SelectValue placeholder={t("Select Theme")} />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="system">{t("System Default")}</SelectItem>
                                            <SelectItem value="light">{t("Light Mode")}</SelectItem>
                                            <SelectItem value="dark">{t("Dark Mode")}</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        </CardContent>
                        <CardFooter className="flex flex-col sm:flex-row justify-between items-center gap-4 border-t p-6">
                            <p className="text-sm font-medium text-green-600 flex items-center w-full sm:w-auto">
                                {successMessage && <><CheckCircle2 className="w-4 h-4 mr-2" /> {successMessage}</>}
                            </p>
                            <Button onClick={handleSaveTheme} disabled={saving} className="w-full sm:w-auto">
                                {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                                {t("Save Changes")}
                            </Button>
                        </CardFooter>
                    </Card>
                </TabsContent>

                {/* Shipping Companies Tab */}
                <TabsContent value="shipping" className="space-y-4">
                    <CustomerShippingSettingsCard />
                    <Card>
                        <CardHeader>
                            <CardTitle>{t("Shipping Companies")}</CardTitle>
                            <CardDescription>
                                {t("Manage integrations with shipping providers.")}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <div className="h-8 w-8 bg-indigo-600 text-white flex items-center justify-center font-bold rounded">T</div>
                                        <span className="ml-2">Telegraph</span>
                                        {integrations.shipping.telegraph.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <div className="flex items-center gap-2">
                                        <IntegrationInstructions provider="telegraph" />
                                        <Switch 
                                            checked={integrations.shipping.telegraph.enabled} 
                                            onCheckedChange={(c) => handleIntegrationChange('shipping', 'telegraph', 'enabled', c)}
                                        />
                                    </div>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Connect to Telegraph shipping to sync statuses and tracking.")}
                                </p>
                                
                                {integrations.shipping.telegraph.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="space-y-2">
                                            <Label>{t("Telegraph Username")}</Label>
                                            <Input 
                                                placeholder={t("Enter Username")} 
                                                value={integrations.shipping.telegraph.username}
                                                onChange={(e) => handleIntegrationChange('shipping', 'telegraph', 'username', e.target.value)}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label>{t("Telegraph Password")}</Label>
                                            <Input 
                                                placeholder={t("Enter Password")} 
                                                value={integrations.shipping.telegraph.password}
                                                onChange={(e) => handleIntegrationChange('shipping', 'telegraph', 'password', e.target.value)}
                                                type="password"
                                            />
                                        </div>

                                        <div className="flex items-center space-x-2 pt-2">
                                            <Switch 
                                                checked={integrations.shipping.telegraph.autoSync} 
                                                onCheckedChange={(c) => handleIntegrationChange('shipping', 'telegraph', 'autoSync', c)}
                                            />
                                            <Label>{t("Enable Auto Sync")}</Label>
                                        </div>
                                        
                                        {integrations.shipping.telegraph.autoSync && (
                                            <div className="space-y-2">
                                                <Label>{t("Auto Sync Interval (Minutes)")}</Label>
                                                <Input 
                                                    type="number"
                                                    min="30"
                                                    max="1440"
                                                    value={integrations.shipping.telegraph.autoSyncIntervalMinutes}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'telegraph', 'autoSyncIntervalMinutes', parseInt(e.target.value) || 15)}
                                                />
                                                <p className="text-xs text-muted-foreground">
                                                    {t("How often should the system check for status updates automatically.")}
                                                </p>
                                            </div>
                                        )}
                                        
                                        <div className="space-y-2">
                                            <Label>{t("Linked Shipping Company")}</Label>
                                            <Select
                                                value={integrations.shipping.telegraph.shippingCompanyId}
                                                onValueChange={(val) => handleIntegrationChange('shipping', 'telegraph', 'shippingCompanyId', val)}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder={t("Select a shipping company")} />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {shippingCompanies.map(sc => (
                                                        <SelectItem key={sc.id} value={sc.id}>{sc.name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <p className="text-xs text-muted-foreground">
                                                {t("Select the system shipping company ID that will be applied to orders when auto-sync marks them as shipped.")}
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <img src="/bosta.png" alt="Bosta" className="h-8 w-auto object-contain" />
                                        {integrations.shipping.bosta.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <div className="flex items-center gap-2">
                                        <IntegrationInstructions provider="bosta" />
                                        <Switch 
                                            checked={integrations.shipping.bosta.enabled} 
                                            onCheckedChange={(c) => handleIntegrationChange('shipping', 'bosta', 'enabled', c)}
                                        />
                                    </div>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Connect to Bosta shipping to sync statuses and tracking.")}
                                </p>
                                
                                {integrations.shipping.bosta.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="space-y-2">
                                            <Label>{t("Bosta API Key")}</Label>
                                            <Input 
                                                placeholder={t("Enter API Key")} 
                                                value={integrations.shipping.bosta.apiKey}
                                                onChange={(e) => handleIntegrationChange('shipping', 'bosta', 'apiKey', e.target.value)}
                                                type="password"
                                            />
                                        </div>

                                        <div className="flex items-center space-x-2 pt-2">
                                            <Switch 
                                                checked={integrations.shipping.bosta.autoSync} 
                                                onCheckedChange={(c) => handleIntegrationChange('shipping', 'bosta', 'autoSync', c)}
                                            />
                                            <Label>{t("Enable Auto Sync")}</Label>
                                        </div>
                                        
                                        {integrations.shipping.bosta.autoSync && (
                                            <div className="space-y-2">
                                                <Label>{t("Auto Sync Interval (Minutes)")}</Label>
                                                <Input 
                                                    type="number"
                                                    min="30"
                                                    max="1440"
                                                    value={integrations.shipping.bosta.autoSyncIntervalMinutes}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'bosta', 'autoSyncIntervalMinutes', parseInt(e.target.value) || 15)}
                                                />
                                                <p className="text-xs text-muted-foreground">
                                                    {t("How often should the system check for status updates automatically.")}
                                                </p>
                                            </div>
                                        )}
                                        
                                        <div className="space-y-2">
                                            <Label>{t("Linked Shipping Company")}</Label>
                                            <Select
                                                value={integrations.shipping.bosta.shippingCompanyId}
                                                onValueChange={(val) => handleIntegrationChange('shipping', 'bosta', 'shippingCompanyId', val)}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder={t("Select a shipping company")} />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {shippingCompanies.map(sc => (
                                                        <SelectItem key={sc.id} value={sc.id}>{sc.name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <p className="text-xs text-muted-foreground">
                                                {t("Select the system shipping company ID that will be applied to orders when auto-sync marks them as shipped.")}
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Turbo: send orders as shipments, and read their statuses back */}
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <div className="h-8 px-2 bg-orange-500 text-white flex items-center justify-center font-bold rounded">Turbo</div>
                                        {integrations.shipping.turbo.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <Switch
                                        checked={integrations.shipping.turbo.enabled}
                                        onCheckedChange={(c) => handleIntegrationChange('shipping', 'turbo', 'enabled', c)}
                                    />
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    ابعت الأوردرات لتربو من صفحة اللوجستيات بدل الشيت، وحالات الشحنات بتتحدّث من تربو. المبلغ اللي بيتحصّل هو الإجمالي ناقص العربون.
                                </p>

                                {integrations.shipping.turbo.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="grid gap-4 sm:grid-cols-2">
                                            <div className="space-y-2">
                                                <Label>Authentication key</Label>
                                                <Input
                                                    placeholder="authentication_key من تربو"
                                                    value={integrations.shipping.turbo.apiKey}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'turbo', 'apiKey', e.target.value.trim())}
                                                    type="password"
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>Main client code</Label>
                                                <Input
                                                    placeholder="main_client_code"
                                                    value={integrations.shipping.turbo.accountId}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'turbo', 'accountId', e.target.value.trim())}
                                                    inputMode="numeric"
                                                />
                                            </div>
                                        </div>
                                        <div className="space-y-2">
                                            <Label>رقم المتابعة (اختياري)</Label>
                                            <Input
                                                placeholder="الرقم اللي تربو تكلمه لو فيه مشكلة في شحنة"
                                                value={integrations.shipping.turbo.followupPhone}
                                                onChange={(e) => handleIntegrationChange('shipping', 'turbo', 'followupPhone', e.target.value.trim())}
                                                inputMode="tel"
                                            />
                                        </div>

                                        <div className="flex items-center space-x-2 pt-2">
                                            <Switch
                                                checked={integrations.shipping.turbo.autoSync}
                                                onCheckedChange={(c) => handleIntegrationChange('shipping', 'turbo', 'autoSync', c)}
                                            />
                                            <Label>{t("Enable Auto Sync")}</Label>
                                        </div>
                                        {integrations.shipping.turbo.autoSync && (
                                            <div className="space-y-2">
                                                <Label>{t("Auto Sync Interval (Minutes)")}</Label>
                                                <Input
                                                    type="number" min="1" max="1440"
                                                    value={integrations.shipping.turbo.autoSyncIntervalMinutes}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'turbo', 'autoSyncIntervalMinutes', parseInt(e.target.value) || 15)}
                                                />
                                            </div>
                                        )}

                                        <div className="space-y-2">
                                            <Label>{t("Linked Shipping Company")}</Label>
                                            <Select
                                                value={integrations.shipping.turbo.shippingCompanyId}
                                                onValueChange={(val) => handleIntegrationChange('shipping', 'turbo', 'shippingCompanyId', val)}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder={t("Select a shipping company")} />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {shippingCompanies.map(sc => (
                                                        <SelectItem key={sc.id} value={sc.id}>{sc.name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <p className="text-xs text-muted-foreground">
                                                الأوردر اللي يتبعت لتربو بيتسجل على شركة الشحن دي.
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {activeBusiness && (
                                <EngezSettings businessId={activeBusiness.id} value={integrations.shipping.engez} companies={shippingCompanies}
                                    onChange={(field, v) => handleIntegrationChange('shipping', 'engez', field, v)} />
                            )}

                            {activeBusiness && (
                                <KangarooSettings businessId={activeBusiness.id} value={integrations.shipping.kangaroo} companies={shippingCompanies}
                                    onChange={(field, v) => handleIntegrationChange('shipping', 'kangaroo', field, v)} />
                            )}

                            {/* J&T Egypt Integration */}
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <div className="h-8 w-8 bg-red-600 text-white flex items-center justify-center font-bold rounded">J&T</div>
                                        <span className="ml-2">J&T Express</span>
                                        {integrations.shipping.jt.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <div className="flex items-center gap-2">
                                        <IntegrationInstructions provider="jt" />
                                        <Switch 
                                            checked={integrations.shipping.jt.enabled} 
                                            onCheckedChange={(c) => handleIntegrationChange('shipping', 'jt', 'enabled', c)}
                                        />
                                    </div>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Connect to J&T Egypt shipping to sync statuses and tracking.")}
                                </p>
                                
                                {integrations.shipping.jt.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                            <div className="space-y-2">
                                                <Label>{t("J&T API Key (Secret)")}</Label>
                                                <Input 
                                                    placeholder={t("Enter API Key")} 
                                                    value={integrations.shipping.jt.apiKey}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'jt', 'apiKey', e.target.value)}
                                                    type="password"
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>{t("EC Company ID")}</Label>
                                                <Input 
                                                    placeholder={t("e.g. YOUR_COMPANY_ID")} 
                                                    value={integrations.shipping.jt.eccompanyid}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'jt', 'eccompanyid', e.target.value)}
                                                />
                                            </div>
                                        </div>
                                        <div className="space-y-2">
                                            <Label>{t("J&T Tracking API URL")}</Label>
                                            <Input 
                                                placeholder={t("e.g. https://api.jet.co.id/api/order/track")} 
                                                value={integrations.shipping.jt.apiUrl}
                                                onChange={(e) => handleIntegrationChange('shipping', 'jt', 'apiUrl', e.target.value)}
                                            />
                                        </div>
                                        <div className="flex items-center space-x-2 pt-2">
                                            <Switch 
                                                checked={integrations.shipping.jt.autoSync} 
                                                onCheckedChange={(c) => handleIntegrationChange('shipping', 'jt', 'autoSync', c)}
                                            />
                                            <Label>{t("Enable Auto Sync")}</Label>
                                        </div>
                                        
                                        {integrations.shipping.jt.autoSync && (
                                            <div className="space-y-2">
                                                <Label>{t("Auto Sync Interval (Minutes)")}</Label>
                                                <Input 
                                                    type="number"
                                                    min="30"
                                                    max="1440"
                                                    value={integrations.shipping.jt.autoSyncIntervalMinutes}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'jt', 'autoSyncIntervalMinutes', parseInt(e.target.value) || 15)}
                                                />
                                            </div>
                                        )}
                                        
                                        <div className="space-y-2">
                                            <Label>{t("Linked Shipping Company")}</Label>
                                            <Select
                                                value={integrations.shipping.jt.shippingCompanyId}
                                                onValueChange={(val) => handleIntegrationChange('shipping', 'jt', 'shippingCompanyId', val)}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder={t("Select a shipping company")} />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {shippingCompanies.map(sc => (
                                                        <SelectItem key={sc.id} value={sc.id}>{sc.name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Aramex Integration */}
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <div className="h-8 w-8 bg-red-700 text-white flex items-center justify-center font-bold rounded">AR</div>
                                        <span className="ml-2">Aramex</span>
                                        {integrations.shipping.aramex.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <div className="flex items-center gap-2">
                                        <IntegrationInstructions provider="aramex" />
                                        <Switch 
                                            checked={integrations.shipping.aramex.enabled} 
                                            onCheckedChange={(c) => handleIntegrationChange('shipping', 'aramex', 'enabled', c)}
                                        />
                                    </div>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Connect to Aramex shipping to sync statuses and tracking.")}
                                </p>
                                
                                {integrations.shipping.aramex.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                            <div className="space-y-2">
                                                <Label>{t("Aramex Account Number")}</Label>
                                                <Input 
                                                    placeholder={t("Enter Account Number")} 
                                                    value={integrations.shipping.aramex.accountId || ""}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'accountId', e.target.value)}
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>{t("Aramex Account PIN")}</Label>
                                                <Input 
                                                    placeholder={t("Enter Account PIN")} 
                                                    value={integrations.shipping.aramex.accountPin || ""}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'accountPin', e.target.value)}
                                                    type="password"
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>{t("Aramex Account Entity")}</Label>
                                                <Input 
                                                    placeholder={t("e.g. LON, CAI, DXB")} 
                                                    value={integrations.shipping.aramex.accountEntity || ""}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'accountEntity', e.target.value)}
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>{t("Account Country Code")}</Label>
                                                <Input 
                                                    placeholder={t("e.g. EG, AE, GB")} 
                                                    value={integrations.shipping.aramex.accountCountryCode || ""}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'accountCountryCode', e.target.value)}
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>{t("API Username (Email)")}</Label>
                                                <Input 
                                                    placeholder={t("Enter Username")} 
                                                    value={integrations.shipping.aramex.username || ""}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'username', e.target.value)}
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <Label>{t("API Password")}</Label>
                                                <Input 
                                                    placeholder={t("Enter Password")} 
                                                    value={integrations.shipping.aramex.password || ""}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'password', e.target.value)}
                                                    type="password"
                                                />
                                            </div>
                                        </div>
                                        <div className="space-y-2">
                                            <Label>{t("Aramex Tracking API URL")}</Label>
                                            <Input 
                                                placeholder={t("e.g. https://ws.aramex.net/ShippingAPI.V2/Tracking/Service_1_0.svc/json")} 
                                                value={integrations.shipping.aramex.apiUrl || ""}
                                                onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'apiUrl', e.target.value)}
                                            />
                                        </div>

                                        <div className="flex items-center space-x-2 pt-2">
                                            <Switch 
                                                checked={integrations.shipping.aramex.autoSync} 
                                                onCheckedChange={(c) => handleIntegrationChange('shipping', 'aramex', 'autoSync', c)}
                                            />
                                            <Label>{t("Enable Auto Sync")}</Label>
                                        </div>
                                        
                                        {integrations.shipping.aramex.autoSync && (
                                            <div className="space-y-2">
                                                <Label>{t("Auto Sync Interval (Minutes)")}</Label>
                                                <Input 
                                                    type="number"
                                                    min="30"
                                                    max="1440"
                                                    value={integrations.shipping.aramex.autoSyncIntervalMinutes}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'aramex', 'autoSyncIntervalMinutes', parseInt(e.target.value) || 15)}
                                                />
                                            </div>
                                        )}
                                        
                                        <div className="space-y-2">
                                            <Label>{t("Linked Shipping Company")}</Label>
                                            <Select
                                                value={integrations.shipping.aramex.shippingCompanyId}
                                                onValueChange={(val) => handleIntegrationChange('shipping', 'aramex', 'shippingCompanyId', val)}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder={t("Select a shipping company")} />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {shippingCompanies.map(sc => (
                                                        <SelectItem key={sc.id} value={sc.id}>{sc.name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Filtareeq Integration */}
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <div className="h-8 w-8 bg-purple-600 text-white flex items-center justify-center font-bold rounded">FT</div>
                                        <span className="ml-2">Fil-Tareeq</span>
                                        {integrations.shipping.filtareeq.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <div className="flex items-center gap-2">
                                        <IntegrationInstructions provider="filtareeq" />
                                        <Switch 
                                            checked={integrations.shipping.filtareeq.enabled} 
                                            onCheckedChange={(c) => handleIntegrationChange('shipping', 'filtareeq', 'enabled', c)}
                                        />
                                    </div>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Connect to Filtareeq shipping to sync statuses and tracking.")}
                                </p>
                                
                                {integrations.shipping.filtareeq.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="space-y-2">
                                            <Label>{t("Filtareeq API Key")}</Label>
                                            <Input 
                                                placeholder={t("Enter API Key")} 
                                                value={integrations.shipping.filtareeq.apiKey}
                                                onChange={(e) => handleIntegrationChange('shipping', 'filtareeq', 'apiKey', e.target.value)}
                                                type="password"
                                            />
                                        </div>

                                        <div className="flex items-center space-x-2 pt-2">
                                            <Switch 
                                                checked={integrations.shipping.filtareeq.autoSync} 
                                                onCheckedChange={(c) => handleIntegrationChange('shipping', 'filtareeq', 'autoSync', c)}
                                            />
                                            <Label>{t("Enable Auto Sync")}</Label>
                                        </div>
                                        
                                        {integrations.shipping.filtareeq.autoSync && (
                                            <div className="space-y-2">
                                                <Label>{t("Auto Sync Interval (Minutes)")}</Label>
                                                <Input 
                                                    type="number"
                                                    min="30"
                                                    max="1440"
                                                    value={integrations.shipping.filtareeq.autoSyncIntervalMinutes}
                                                    onChange={(e) => handleIntegrationChange('shipping', 'filtareeq', 'autoSyncIntervalMinutes', parseInt(e.target.value) || 15)}
                                                />
                                            </div>
                                        )}
                                        
                                        <div className="space-y-2">
                                            <Label>{t("Linked Shipping Company")}</Label>
                                            <Select
                                                value={integrations.shipping.filtareeq.shippingCompanyId}
                                                onValueChange={(val) => handleIntegrationChange('shipping', 'filtareeq', 'shippingCompanyId', val)}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder={t("Select a shipping company")} />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {shippingCompanies.map(sc => (
                                                        <SelectItem key={sc.id} value={sc.id}>{sc.name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </CardContent>
                        <CardFooter className="border-t p-6">
                            <Button onClick={handleSaveTheme} disabled={saving}>
                                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                                {t("Save Shipping Settings")}
                            </Button>
                        </CardFooter>
                    </Card>
                </TabsContent>

                {/* Order Platforms Tab */}
                <TabsContent value="platforms" className="space-y-4">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t("Order Platforms")}</CardTitle>
                            <CardDescription>
                                {t("Connect eCommerx with order aggregation platforms.")}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <img src="/easyorders.png" alt="EasyOrders" className="h-8 w-auto object-contain" />
                                        {integrations.platforms.easyorders.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <Switch 
                                        checked={integrations.platforms.easyorders.enabled} 
                                        onCheckedChange={(c) => handleIntegrationChange('platforms', 'easyorders', 'enabled', c)}
                                    />
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Receive new orders and sync status back to EasyOrders.")}
                                </p>
                                
                                {integrations.platforms.easyorders.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="space-y-2">
                                            <Label>{t("Webhook URL (For receiving orders)")}</Label>
                                            <div className="flex gap-2">
                                                <Input 
                                                    readOnly 
                                                    value={
                                                        integrations.platforms.easyorders.webhookToken 
                                                            ? `${typeof window !== 'undefined' ? window.location.origin : ''}/api/webhooks/easyorders?business=${activeBusiness.id}&token=${integrations.platforms.easyorders.webhookToken}`
                                                            : t("Generate a token to create the Webhook URL")
                                                    } 
                                                    className="font-mono text-xs bg-muted"
                                                />
                                                <Button 
                                                    variant="outline"
                                                    disabled={!integrations.platforms.easyorders.webhookToken}
                                                    onClick={() => {
                                                        const url = `${window.location.origin}/api/webhooks/easyorders?business=${activeBusiness?.id}&token=${integrations.platforms.easyorders.webhookToken}`;
                                                        navigator.clipboard.writeText(url);
                                                        toast.success(t("URL copied to clipboard"));
                                                    }}
                                                >
                                                    Copy
                                                </Button>
                                                <Button 
                                                    variant="secondary"
                                                    onClick={generateEasyOrdersToken}
                                                    disabled={saving}
                                                >
                                                    {integrations.platforms.easyorders.webhookToken ? t("Regenerate") : t("Generate")}
                                                </Button>
                                            </div>
                                        </div>
                                        
                                        {/* Missed orders: our own script on the store */}
                                        <div className="space-y-2 rounded-md border bg-background p-3" dir="rtl">
                                            <Label>كود تتبع الطلبات الناقصة</Label>
                                            <p className="text-xs text-muted-foreground">
                                                حطه في EasyOrders من إدارة المتجر ← «Add Custom Code to the Header». أي حد يكتب رقمه في فورم الطلب ويمشي من غير ما يطلب
                                                هيظهر في «طلبات ناقصة»، والبوتات بتتفصل لوحدها.
                                            </p>
                                            {integrations.platforms.easyorders.leadKey ? (
                                                <div className="flex gap-2">
                                                    <Input readOnly dir="ltr" className="bg-muted font-mono text-xs"
                                                           value={`<script src="${typeof window !== "undefined" ? window.location.origin : ""}/leads.js" data-b="${activeBusiness.id}" data-k="${integrations.platforms.easyorders.leadKey}" async></script>`} />
                                                    <Button variant="outline" onClick={() => {
                                                        navigator.clipboard.writeText(`<script src="${window.location.origin}/leads.js" data-b="${activeBusiness?.id}" data-k="${integrations.platforms.easyorders.leadKey}" async></script>`);
                                                        toast.success("اتنسخ");
                                                    }}>Copy</Button>
                                                    <Button variant="secondary" onClick={generateLeadKey} disabled={saving}>كود جديد</Button>
                                                </div>
                                            ) : (
                                                <Button variant="secondary" onClick={generateLeadKey} disabled={saving}>اعمل كود التتبع</Button>
                                            )}
                                        </div>

                                        <div className="space-y-2">
                                            <Label>{t("EasyOrders API Key (For sending updates)")}</Label>
                                            <Input 
                                                placeholder={t("Enter API Key")} 
                                                value={integrations.platforms.easyorders.apiKey}
                                                onChange={(e) => handleIntegrationChange('platforms', 'easyorders', 'apiKey', e.target.value)}
                                                type="password"
                                            />
                                        </div>

                                        {/* The key already lets us read their catalogue, so
                                            nobody has to type their products in twice. Additive:
                                            products the store already has are skipped. */}
                                        {activeBusiness && isStarterStore && (
                                            <div className="flex flex-col gap-2 rounded-xl border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between">
                                                <p className="text-xs text-muted-foreground">
                                                    {t("After saving the API key, bring your EasyOrders products in with one tap.")}
                                                </p>
                                                <EasyOrdersImportButton businessId={activeBusiness.id} className="min-h-11 shrink-0" />
                                            </div>
                                        )}

                                        <TutorialVideoButton numbers={[9]} label={t("Watch how to connect EasyOrders")} className="w-full sm:w-auto" />

                                        {/* Visual Instructions Card for EasyOrders */}
                                        <div className="mt-4 p-4 rounded-xl border border-primary/20 bg-primary/5 space-y-3">
                                            <h4 className="font-semibold text-xs text-primary flex items-center gap-2">
                                                <BookOpen className="h-4 w-4" />
                                                {t("EasyOrders Connection Steps")}
                                            </h4>
                                            <div className="grid gap-2 text-xs">
                                                <div className="flex items-start gap-2 bg-background/80 p-2.5 rounded-lg border border-border/50">
                                                    <Badge variant="outline" className="shrink-0 bg-primary/10 text-primary border-primary/20 font-bold">1</Badge>
                                                    <div>
                                                        <p className="font-semibold">{t("Step 1: Generate Webhook URL")}</p>
                                                        <p className="text-muted-foreground mt-0.5">{t("Click Generate above to get your store's unique webhook receiver URL.")}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-start gap-2 bg-background/80 p-2.5 rounded-lg border border-border/50">
                                                    <Badge variant="outline" className="shrink-0 bg-primary/10 text-primary border-primary/20 font-bold">2</Badge>
                                                    <div>
                                                        <p className="font-semibold">{t("Step 2: Add Webhook in EasyOrders")}</p>
                                                        <p className="text-muted-foreground mt-0.5">{t("Go to EasyOrders Dashboard -> Settings -> Webhooks, and add the URL to receive order creation notifications.")}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-start gap-2 bg-background/80 p-2.5 rounded-lg border border-border/50">
                                                    <Badge variant="outline" className="shrink-0 bg-primary/10 text-primary border-primary/20 font-bold">3</Badge>
                                                    <div>
                                                        <p className="font-semibold">{t("Step 3: Enter API Key")}</p>
                                                        <p className="text-muted-foreground mt-0.5">{t("Generate an API Key from EasyOrders settings and paste it above to sync order updates back automatically.")}</p>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Shopify Platform Integration */}
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <img src="/shopify.png" alt="Shopify" className="h-8 w-auto object-contain" />
                                        {integrations.platforms.shopify?.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <Switch 
                                        checked={integrations.platforms.shopify?.enabled || false} 
                                        onCheckedChange={(c) => handleIntegrationChange('platforms', 'shopify', 'enabled', c)}
                                    />
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Connect your Shopify store to sync orders and inventory automatically.")}
                                </p>
                                
                                {integrations.platforms.shopify?.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="space-y-2">
                                            <Label>{t("Shopify Store Domain (e.g. mystore.myshopify.com)")}</Label>
                                            <Input 
                                                placeholder="mystore.myshopify.com" 
                                                value={integrations.platforms.shopify?.storeDomain || ""}
                                                onChange={(e) => handleIntegrationChange('platforms', 'shopify', 'storeDomain', e.target.value)}
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label>{t("Client ID (Dev Dashboard app)")}</Label>
                                            <Input
                                                placeholder="Dev Dashboard → app → Settings → Client ID"
                                                value={integrations.platforms.shopify?.clientId || ""}
                                                onChange={(e) => handleIntegrationChange('platforms', 'shopify', 'clientId', e.target.value)}
                                                autoComplete="off"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label>{t("Client secret (Dev Dashboard app)")}</Label>
                                            <Input
                                                placeholder="Dev Dashboard → app → Settings → Client secret"
                                                value={integrations.platforms.shopify?.clientSecret || ""}
                                                onChange={(e) => handleIntegrationChange('platforms', 'shopify', 'clientSecret', e.target.value)}
                                                type="password"
                                                autoComplete="off"
                                            />
                                            <p className="text-xs text-muted-foreground">{t("With a Client ID and secret the system gets its own Shopify token every day; the token field below is only for older custom apps.")}</p>
                                        </div>
                                        <div className="space-y-2">
                                            <Label>{t("Shopify Admin Access Token")}</Label>
                                            <Input 
                                                placeholder="shpat_xxxxxxxxxxxxxxxxxxxx" 
                                                value={integrations.platforms.shopify?.accessToken || ""}
                                                onChange={(e) => handleIntegrationChange('platforms', 'shopify', 'accessToken', e.target.value)}
                                                type="password"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label>{t("Webhook Notification URL")}</Label>
                                            <div className="flex gap-2">
                                                <Input 
                                                    readOnly 
                                                    value={`${typeof window !== 'undefined' ? window.location.origin : ''}/api/webhooks/shopify?businessId=${activeBusiness?.id || ''}`} 
                                                    className="font-mono text-xs bg-muted"
                                                />
                                                <Button 
                                                    variant="outline"
                                                    onClick={() => {
                                                        const url = `${window.location.origin}/api/webhooks/shopify?businessId=${activeBusiness?.id || ''}`;
                                                        navigator.clipboard.writeText(url);
                                                        toast.success(t("URL copied to clipboard"));
                                                    }}
                                                >
                                                    Copy
                                                </Button>

                                            </div>
                                            <p className="text-xs text-muted-foreground">
                                                {t("Paste this Webhook URL in your Shopify Admin -> Settings -> Notifications -> Webhooks (orders/create).")}
                                            </p>
                                        </div>

                                        {/* Visual Instructions Card for Shopify */}
                                        <div className="mt-4 p-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5 space-y-3">
                                            <h4 className="font-semibold text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                                                <BookOpen className="h-4 w-4" />
                                                {t("Shopify Connection Steps")}
                                            </h4>
                                            <div className="grid gap-2 text-xs">
                                                <div className="flex items-start gap-2 bg-background/80 p-2.5 rounded-lg border border-border/50">
                                                    <Badge variant="outline" className="shrink-0 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20 font-bold">1</Badge>
                                                    <div>
                                                        <p className="font-semibold">{t("Step 1: Store Domain")}</p>
                                                        <p className="text-muted-foreground mt-0.5">{t("Enter your myshopify.com domain (e.g. mybrand.myshopify.com) in the field above.")}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-start gap-2 bg-background/80 p-2.5 rounded-lg border border-border/50">
                                                    <Badge variant="outline" className="shrink-0 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20 font-bold">2</Badge>
                                                    <div>
                                                        <p className="font-semibold">{t("Step 2: Create Admin App & Access Token")}</p>
                                                        <p className="text-muted-foreground mt-0.5">{t("In Shopify Admin -> Apps -> Develop apps -> Create an app. Enable Admin API permissions: read_orders, write_orders, read_products. Click Install App and copy the Admin API Access Token.")}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-start gap-2 bg-background/80 p-2.5 rounded-lg border border-border/50">
                                                    <Badge variant="outline" className="shrink-0 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20 font-bold">3</Badge>
                                                    <div>
                                                        <p className="font-semibold">{t("Step 3: Register Order Creation Webhook")}</p>
                                                        <p className="text-muted-foreground mt-0.5">{t("Copy the Webhook URL above. In Shopify Admin -> Settings -> Notifications -> Webhooks -> Create Webhook. Select Event: Order creation, Format: JSON, URL: paste the Webhook URL.")}</p>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>

                        </CardContent>

                        <CardFooter className="border-t p-6">
                            <Button onClick={handleSaveTheme} disabled={saving}>
                                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                                {t("Save Platforms Settings")}
                            </Button>
                        </CardFooter>
                    </Card>
                </TabsContent>

                {/* Tools Tab */}
                <TabsContent value="ai" className="space-y-4">
                    <AiSettingsCard />
                </TabsContent>

                <TabsContent value="tools" className="space-y-4">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t("Tools")}</CardTitle>
                            <CardDescription>
                                {t("Manage external tools and third-party integrations.")}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            <div className="space-y-4 border rounded-md p-4 bg-muted/20">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-lg font-medium flex items-center gap-3">
                                        <img src="/vrobo.png" alt="vRobo" className="h-8 w-auto object-contain" />
                                        {integrations.tools.vrobo.enabled && (
                                            <Badge variant="outline" className="ml-3 bg-green-50 text-green-700 border-green-200">Active</Badge>
                                        )}
                                    </h3>
                                    <Switch 
                                        checked={integrations.tools.vrobo.enabled} 
                                        onCheckedChange={(c) => handleIntegrationChange('tools', 'vrobo', 'enabled', c)}
                                    />
                                </div>
                                <p className="text-sm text-muted-foreground">
                                    {t("Automated WhatsApp notifications for order verifications and status updates.")}
                                </p>
                                
                                {integrations.tools.vrobo.enabled && (
                                    <div className="space-y-4 pt-4 border-t">
                                        <div className="space-y-2">
                                            <Label>{t("VROBO API Token")}</Label>
                                            <Input 
                                                placeholder={t("Enter API Token")} 
                                                value={integrations.tools.vrobo.apiKey}
                                                onChange={(e) => handleIntegrationChange('tools', 'vrobo', 'apiKey', e.target.value)}
                                                type="password"
                                            />
                                        </div>
                                        
                                        <div className="space-y-2">
                                            <Label>{t("Merchant ID (Optional)")}</Label>
                                            <Input 
                                                placeholder={t("Enter Merchant ID")} 
                                                value={integrations.tools.vrobo.merchantId}
                                                onChange={(e) => handleIntegrationChange('tools', 'vrobo', 'merchantId', e.target.value)}
                                            />
                                        </div>

                                        <div className="space-y-2">
                                            <Label>{t("Reason ID")}</Label>
                                            <Input
                                                placeholder="2"
                                                value={integrations.tools.vrobo.reasonId}
                                                onChange={(e) => handleIntegrationChange('tools', 'vrobo', 'reasonId', e.target.value)}
                                            />
                                            <p className="text-xs text-muted-foreground">
                                                {t("Sent with every order VROBO verifies. Ask VROBO which id matches the reason you want recorded — it was fixed at 2 (Customer Refused) before this field existed, and stays 2 if left empty.")}
                                            </p>
                                        </div>

                                        <div className="flex items-center space-x-2 pt-2">
                                            <Switch 
                                                checked={integrations.tools.vrobo.autoSync} 
                                                onCheckedChange={(c) => handleIntegrationChange('tools', 'vrobo', 'autoSync', c)}
                                            />
                                            <Label>{t("Enable Auto Sync")}</Label>
                                        </div>
                                        
                                        {integrations.tools.vrobo.autoSync && (
                                            <div className="space-y-2">
                                                <Label>{t("Auto Sync Interval (Minutes)")}</Label>
                                                <Input 
                                                    type="number"
                                                    min="30"
                                                    max="1440"
                                                    value={integrations.tools.vrobo.autoSyncIntervalMinutes}
                                                    onChange={(e) => handleIntegrationChange('tools', 'vrobo', 'autoSyncIntervalMinutes', parseInt(e.target.value) || 60)}
                                                />
                                                <p className="text-xs text-muted-foreground">
                                                    {t("How often should VROBO sync problematic orders automatically.")}
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </CardContent>
                        <CardFooter className="border-t p-6">
                            <Button onClick={handleSaveTheme} disabled={saving}>
                                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                                {t("Save Tools Settings")}
                            </Button>
                        </CardFooter>
                    </Card>
                </TabsContent>

                {/* Inventory Tab */}
                <TabsContent value="inventory" className="space-y-4">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t("Inventory Settings")}</CardTitle>
                            <CardDescription>
                                {t("Configure parameters for the smart restocking system.")}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            <div className="grid gap-6 md:grid-cols-2">
                                <div className="space-y-2">
                                    <Label>{t("Sales History Period (Days)")}</Label>
                                    <Input 
                                        type="number"
                                        min="1"
                                        value={restockHistoryDays}
                                        onChange={(e) => setRestockHistoryDays(parseInt(e.target.value) || 14)}
                                    />
                                    <p className="text-xs text-muted-foreground">
                                        {t("How many days in the past should the system analyze to calculate sales velocity?")}
                                    </p>
                                </div>
                                <div className="space-y-2">
                                    <Label>{t("Stock Coverage Period (Days)")}</Label>
                                    <Input 
                                        type="number"
                                        min="1"
                                        value={restockCoverageDays}
                                        onChange={(e) => setRestockCoverageDays(parseInt(e.target.value) || 14)}
                                    />
                                    <p className="text-xs text-muted-foreground">
                                        {t("How many days into the future do you want your restock to cover?")}
                                    </p>
                                </div>
                            </div>
                        </CardContent>
                        <CardFooter className="border-t p-6">
                            <Button onClick={handleSaveTheme} disabled={saving}>
                                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                                {t("Save Inventory Settings")}
                            </Button>
                        </CardFooter>
                    </Card>
                </TabsContent>

                {/* System Logs Tab */}
                <TabsContent value="cancellations" className="space-y-4">
                    <CancellationReviewSettingsCard />
                </TabsContent>

                <TabsContent value="waybill" className="space-y-4">
                    <WaybillSettingsCard />
                </TabsContent>

                <TabsContent value="targets" className="space-y-4">
                    <DailyTargetsSettings />
                </TabsContent>

                <TabsContent value="commission" className="space-y-4">
                    <CommissionSettings />
                </TabsContent>

                <TabsContent value="logs" className="space-y-4">
                    <IntegrationLogs />
                </TabsContent>

                {/* Billing Tab */}
                <TabsContent value="billing" className="space-y-4">
                    <SubscriptionSettings businessId={activeBusiness.id} />
                </TabsContent>

            </Tabs>
        </div>
    );
}
