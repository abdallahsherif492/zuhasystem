/**
 * The keys the tasks need: from .env.local on the laptop, or from the
 * environment on the cloud (Claude's cloud environment settings), the latter
 * winning. Only NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are
 * needed (APIFY_TOKEN too, for the competitors' ads); never printed.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, "../../.env.local");
const local = fs.existsSync(file)
    ? Object.fromEntries(fs.readFileSync(file, "utf8").split("\n").filter(l => l.includes("="))
        .map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")]; }))
    : {};

export const env = { ...local, ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v)) };
if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing (.env.local, or the cloud environment's variables).");
    process.exit(1);
}

export const ZUHA = "96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363";
const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };

/** A read of the REST API, every page. */
export async function db(pathAndQuery) {
    const out = [];
    for (let from = 0; ; from += 1000) {
        const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${pathAndQuery}`, { headers: { ...H, Range: `${from}-${from + 999}` } });
        if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
        const rows = await r.json(); out.push(...rows);
        if (rows.length < 1000) return out;
    }
}

/** A write: POST (with Prefer) or PATCH. Throws with the database's answer when refused. */
export async function dbWrite(method, pathAndQuery, body, prefer = "return=minimal") {
    const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
        method, headers: { ...H, "Content-Type": "application/json", Prefer: prefer }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 300)}`);
}

/** Where each channel was read up to: the database (20261208), or the laptop's state.json before it. */
export async function loadCursors(stateFile) {
    const local = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {};
    const out = Object.fromEntries(Object.entries(local).map(([k, v]) => [k, v.last_text_post]));
    try {
        for (const r of await db(`supplier_feed_cursors?select=channel,last_text_post&business_id=eq.${ZUHA}`))
            out[r.channel] = Math.max(out[r.channel] || 0, Number(r.last_text_post));
    } catch { /* before 20261208: the laptop's file only */ }
    return out;
}

export async function saveCursors(stateFile, cursors) {
    const at = new Date().toISOString();
    const rows = Object.entries(cursors).filter(([, last]) => last).map(([channel, last]) => ({ business_id: ZUHA, channel, last_text_post: last, updated_at: at }));
    let saved = false;
    if (rows.length) {
        try { await dbWrite("POST", "supplier_feed_cursors?on_conflict=business_id,channel", rows, "resolution=merge-duplicates,return=minimal"); saved = true; }
        catch (e) { console.error(`cursors not saved in the database: ${String(e).slice(0, 160)}`); }
    }
    // Kept on disk too (the laptop before 20261208; harmless on the cloud).
    const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {};
    for (const r of rows) state[r.channel] = { last_text_post: r.last_text_post, at };
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    return saved;
}
