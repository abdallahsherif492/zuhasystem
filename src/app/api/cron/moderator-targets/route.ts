import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { resolveCronCaller } from "../auto-sync/cron-auth";
import { scoreTargets } from "@/lib/hr/score-targets";

/**
 * «احسب دلوقتي» in Team → Daily targets, for a manager's own businesses. The
 * database runs the same every three hours (lib/hr/score-targets.ts).
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://telkkknuygjejmqcvyev.supabase.co";
const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY || "", { auth: { persistSession: false } });

export const maxDuration = 60;

const MANAGER_ROLES = new Set(["owner", "admin", "super admin"]);

export async function GET(request: Request) {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
        return NextResponse.json({ success: false, error: "SUPABASE_SERVICE_ROLE_KEY is not configured." }, { status: 500 });
    }
    const caller = await resolveCronCaller(request);
    if (caller.kind === "denied") {
        return NextResponse.json({ success: false, error: caller.reason }, { status: 401 });
    }

    let only: string[] | null = null;
    if (caller.kind === "user") {
        // A person may only score businesses they manage.
        const { data: links } = await admin.from("business_users").select("business_id, role")
            .eq("user_email", caller.email).in("business_id", caller.businessIds);
        const managed = (links || []).filter(l => MANAGER_ROLES.has(String(l.role || "").toLowerCase().replace(/_/g, " "))).map(l => l.business_id);
        if (!managed.length) return NextResponse.json({ success: false, error: "Managers only." }, { status: 403 });
        only = managed;
    }
    const r = await scoreTargets(only);
    return "error" in r ? NextResponse.json({ success: false, error: r.error }, { status: r.status }) : NextResponse.json({ success: true, results: r.results });
}
