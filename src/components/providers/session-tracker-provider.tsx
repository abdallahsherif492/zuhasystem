"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { useBusiness } from "@/contexts/BusinessContext";

/**
 * Who is signed in, on every error report.
 *
 * This used to also report each tab's presence into `live_sessions` for System
 * Admin > Live Analytics: a database write from every open tab every few
 * minutes and on every page change, the single most frequent request the
 * system made (3,400 a day), on a Free plan that counts every request in its
 * log volume. The page was not used, so the reporting was removed on
 * 4 Dec 2026; the table and `record_live_session()` are left in the database.
 */
export function SessionTrackerProvider() {
    const { currentUser, activeBusiness } = useBusiness();

    // Attach identity to error reports. Without this a Sentry issue says what
    // broke but not who for — and "which tenant is affected" is the first
    // question worth answering on a multi-tenant platform.
    useEffect(() => {
        if (currentUser?.email) {
            Sentry.setUser({ email: currentUser.email });
        } else {
            Sentry.setUser(null);
        }
        Sentry.setTag("business_id", activeBusiness?.id ?? "none");
        Sentry.setTag("business_name", activeBusiness?.name ?? "none");
    }, [currentUser?.email, activeBusiness?.id, activeBusiness?.name]);

    return null;
}
