"use client";

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { setTeamNames } from "@/lib/team-names";
import { supabase } from "@/lib/supabase";
import { useRouter, usePathname } from "next/navigation";
import { safeLocal } from "@/lib/safe-storage";
import { changesCatalog, forgetCatalog } from "@/lib/catalog";

export interface Business {
  id: string;
  name: string;
  logo_url: string | null;
  theme_config: any;
  subscription_status: string;
  subscription_end_date: string | null;
}

export interface BusinessUser {
  role: string;
  allowed_pages: string[];
  shift_start: string | null;
  shift_end: string | null;
  weekend_days: string[];
  business: Business;
}

export interface PlatformSettings {
  maintenance_mode: boolean;
  maintenance_message: string;
  announcement_active: boolean;
  announcement_message: string;
  announcement_type: string;
  default_trial_days?: number;
  instapay_number?: string;
  instapay_name?: string;
  meta_pixel_enabled?: boolean;
  meta_pixel_id?: string;
}

interface BusinessContextType {
  activeBusiness: Business | null;
  userRole: string | null;
  currentUser: any | null;
  allowedPages: string[];
  shiftStart: string | null;
  shiftEnd: string | null;
  weekendDays: string[];
  isSystemAdmin: boolean;
  businesses: BusinessUser[];
  platformSettings: PlatformSettings | null;
  setActiveBusiness: (businessId: string) => void;
  impersonateBusiness: (businessId: string) => void;
  loading: boolean;
}

const BusinessContext = createContext<BusinessContextType>({
  activeBusiness: null,
  userRole: null,
  currentUser: null,
  allowedPages: [],
  shiftStart: null,
  shiftEnd: null,
  weekendDays: [],
  isSystemAdmin: false,
  businesses: [],
  platformSettings: null,
  setActiveBusiness: () => {},
  impersonateBusiness: () => {},
  loading: true,
});

export const useBusiness = () => useContext(BusinessContext);

/** How old the loaded context may get before a page change reads it again, quietly. */
const STALE_MS = 5 * 60_000;
/**
 * Pages that save the business's settings or the team's access over what is
 * loaded here: they always start from a fresh read, and so does the page
 * opened after them.
 */
const FRESH_PAGES = ["/settings", "/team", "/onboarding", "/getting-started", "/insights/planner", "/system-admin", "/login"];
const needsFresh = (path: string) => FRESH_PAGES.some(p => path === p || path.startsWith(`${p}/`));
/**
 * The same object when nothing in it changed, so what follows it is not read
 * again. `loose`: an integration's last sync time, stamped every half hour,
 * is not a change (the pages that save settings compare it too).
 */
const keep = <T,>(prev: T, next: T, loose = false): T => {
  const text = (v: T) => JSON.stringify(v, loose ? (k, x) => (k === "lastSyncAt" ? undefined : x) : undefined);
  return text(prev) === text(next) ? prev : next;
};

export const BusinessProvider = ({ children }: { children: React.ReactNode }) => {
  const [activeBusiness, setActiveBusinessState] = useState<Business | null>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [allowedPages, setAllowedPages] = useState<string[]>([]);
  const [shiftStart, setShiftStart] = useState<string | null>(null);
  const [shiftEnd, setShiftEnd] = useState<string | null>(null);
  const [weekendDays, setWeekendDays] = useState<string[]>([]);
  const [businesses, setBusinesses] = useState<BusinessUser[]>([]);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null);
  const [isSystemAdmin, setIsSystemAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  // Read once, then kept: it used to be read again, behind the loading screen,
  // on every page change, and since the guards take the page down while
  // `loading` is on, every page loaded its data twice.
  const loadedFor = useRef<{ email: string; at: number } | null>(null);
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    const fetchBusinessContext = async () => {
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        return;
      }
      setCurrentUser((prev: any) => keep(prev, user));

      // Fetch User's Businesses
      const { data: userBusinesses, error } = await supabase
        .from('business_users')
        .select(`
          role,
          allowed_pages,
          shift_start,
          shift_end,
          weekend_days,
          business:businesses (
            id,
            name,
            logo_url,
            theme_config,
            subscription_status,
            subscription_end_date
          )
        `)
        .eq('user_email', user.email)
        // Deterministic, oldest membership first. Without an ORDER BY, Postgres
        // returns these in physical row order, which changes whenever a row is
        // updated — and the fallback below takes the first one. That is how an
        // account whose real store holds 9,636 orders can open the dashboard on
        // a two-order test store and read as though every number is missing,
        // with no error anywhere to explain it.
        .order('created_at', { ascending: true });

      // System admin: exactly one membership with a super role, as the read of its own that this replaces had it.
      const sysAdmin = (userBusinesses || []).filter((b: any) => /super/i.test(b.role || '')).length === 1;
      if (sysAdmin) {
        setIsSystemAdmin(true);
      }

      if (userBusinesses && userBusinesses.length > 0) {
        // Formatted to match TS Interfaces
        const formatted = userBusinesses.map((b: any) => ({
          role: b.role,
          allowed_pages: b.allowed_pages || [],
          shift_start: b.shift_start,
          shift_end: b.shift_end,
          weekend_days: b.weekend_days || [],
          business: b.business as Business
        }));
        
        // Retrieve saved active business from localStorage, or default to the first one
        const savedId = safeLocal.get('activeBusinessId');
        let active = formatted.find((b: any) => b.business.id === savedId);
        
        // --- GOD MODE (Impersonation) ---
        if (!active && sysAdmin && savedId) {
            const { data: impBusiness } = await supabase.from('businesses').select('*').eq('id', savedId).single();
            if (impBusiness) {
                const impObj = { 
                  role: 'Platform Admin', 
                  allowed_pages: [], 
                  shift_start: null, 
                  shift_end: null, 
                  weekend_days: [], 
                  business: impBusiness as Business 
                };
                formatted.push(impObj);
                active = impObj;
            }
        }
        
        // Falls back to the oldest membership, which for anyone with more than
        // one is the account they actually work in — the extras are test or
        // secondary stores added later.
        active = active || formatted[0];

        if (!savedId && formatted.length > 1) {
            console.info(
                `[BusinessContext] No saved store; defaulting to "${active.business.name}" ` +
                `out of ${formatted.length}. Use the switcher in the header to change it.`
            );
        }
        
        const current = active;
        const loose = !needsFresh(pathname);
        setBusinesses(prev => keep(prev, formatted, loose));
        setActiveBusinessState(prev => keep(prev, current.business, loose));
        setUserRole(active.role);
        setAllowedPages(prev => keep(prev, current.allowed_pages));
        setShiftStart(active.shift_start);
        setShiftEnd(active.shift_end);
        setWeekendDays(prev => keep(prev, current.weekend_days));
        loadedFor.current = { email: user.email || "", at: Date.now() };
        safeLocal.set('activeBusinessId', active.business.id);
      } else if (!error) {
        // User has no businesses — send them to onboarding.
        //
        // The old 'skipOnboarding' opt-out is deliberately gone. It was set by
        // a "Skip to Dashboard" button and persisted forever, so anyone who
        // pressed it once was never asked again and sat in a dashboard with no
        // business behind it. Ignoring the flag also recovers the accounts
        // already stranded by it.
        if (pathname !== '/onboarding' && !pathname.startsWith('/system-admin')) {
          router.push('/onboarding');
        }
      }
      
      // Fetch Platform Settings
      const { data: settingsData } = await supabase
        .from('platform_settings')
        .select('*')
        .eq('id', 'global')
        .single();
        
      if (settingsData) {
        setPlatformSettings(prev => keep(prev, settingsData as PlatformSettings));
      }
    };

    // Loaded already, and neither this page nor the one before it changes what
    // is loaded: the page opens at once, on what is held.
    const from = lastPath.current;
    lastPath.current = pathname;
    if (changesCatalog(pathname) || (from && changesCatalog(from))) forgetCatalog();
    const held = loadedFor.current;
    if (held && !needsFresh(pathname) && !(from && needsFresh(from))) {
      if (Date.now() - held.at < STALE_MS) return;
      held.at = Date.now(); // one quiet read at a time
      fetchBusinessContext().catch(e => console.error("[BusinessContext] Failed to refresh:", e));
      return;
    }

    setLoading(true);

    // `loading` gates every dashboard page behind a spinner, so it must resolve
    // no matter what happens above. Without this, a rejected request — or a
    // browser that throws on storage access, which is common in the Facebook
    // and Instagram in-app browsers and iOS Private Browsing — left the app
    // spinning forever after login.
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      setLoading(false);
    };

    // A mobile request can hang without ever rejecting. Give up waiting and
    // render: the guards below will still redirect if the user lacks access.
    const watchdog = setTimeout(settle, 12_000);

    fetchBusinessContext()
      .catch((e) => {
        console.error("[BusinessContext] Failed to load context:", e);
      })
      .finally(() => {
        clearTimeout(watchdog);
        settle();
      });

    return () => clearTimeout(watchdog);
  }, [pathname, router]);

  const setActiveBusiness = (businessId: string) => {
    const selected = businesses.find(b => b.business.id === businessId);
    if (selected) {
      setActiveBusinessState(selected.business);
      setUserRole(selected.role);
      setAllowedPages(selected.allowed_pages);
      setShiftStart(selected.shift_start);
      setShiftEnd(selected.shift_end);
      setWeekendDays(selected.weekend_days);
      safeLocal.set('activeBusinessId', selected.business.id);
      // Reload to ensure all data is fetched correctly for the new context
      window.location.reload();
    }
  };

  const impersonateBusiness = (businessId: string) => {
    if (!isSystemAdmin) return;
    safeLocal.set('activeBusinessId', businessId);
    window.location.href = '/dashboard';
  };

  // The active business's team names, for anything that names a person by
  // email. Set while rendering, and only when the business's settings change,
  // so a name just saved from the team page is not undone by an older copy.
  useMemo(() => setTeamNames(activeBusiness?.theme_config?.team_names), [activeBusiness?.theme_config]);

  return (
    <BusinessContext.Provider value={{ activeBusiness, userRole, currentUser, allowedPages, shiftStart, shiftEnd, weekendDays, isSystemAdmin, businesses, platformSettings, setActiveBusiness, impersonateBusiness, loading }}>
      {children}
    </BusinessContext.Provider>
  );
};
