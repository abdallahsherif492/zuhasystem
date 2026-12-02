#!/usr/bin/env node
/**
 * «منتجات الموردين», step 3 of 3: the run's products and Claude's decisions
 * (decisions.json, written by the task from rules.md) into supplier_feed, in
 * one insert. The ones the task picked to send (`send: true`, at least 10 a
 * run, rules.md) go in as "ready": the database then calls the site, which
 * sends their pictures and messages on WhatsApp (lib/whatsapp/supplier-feed.ts).
 * The rest are kept as "skipped" with their score and message, so a product is
 * judged once, and a later run short of 10 can send the best of them
 * (`backfill`: their keys, set back to "ready" before the insert).
 *
 * Only after the insert succeeds does each channel's position move on
 * (~/.zuha-supplier-feed/state.json), so a failed run is collected again.
 *
 *   node scripts/supplier-feed/publish.mjs <run_dir>
 */

import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ZUHA = "96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363";
const STATE = path.join(os.homedir(), ".zuha-supplier-feed", "state.json");
const runDir = process.argv[2];
if (!runDir || !fs.existsSync(path.join(runDir, "pending.json"))) { console.error("usage: publish.mjs <run_dir with pending.json and decisions.json>"); process.exit(1); }

const env = Object.fromEntries(fs.readFileSync(path.join(here, "../../.env.local"), "utf8").split("\n")
    .filter(l => l.includes("=")).map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")]; }));
const pending = JSON.parse(fs.readFileSync(path.join(runDir, "pending.json"), "utf8"));
const decisionsFile = path.join(runDir, "decisions.json");
const decisions = fs.existsSync(decisionsFile) ? JSON.parse(fs.readFileSync(decisionsFile, "utf8")) : [];
const byKey = new Map((Array.isArray(decisions) ? decisions : decisions.products || []).map(d => [d.key, d]));
const backfill = Array.isArray(decisions) ? [] : (decisions.backfill || []);
const SEND = new Set(["winner", "maybe"]);

// The same code twice in one run would confuse the team: the second loses its send.
const usedSku = new Set();
const rows = pending.products.map(p => {
    const d = byKey.get(p.key) || { verdict: "reject", reasons: ["ماتحكمش عليه في التشغيل ده"] };
    // The task's pick (send: true/false); an older decisions file: winners and maybes.
    let send = (d.send ?? SEND.has(d.verdict)) === true && d.verdict !== "reject" && !!d.message && (p.photos || []).length > 0;
    if (send && d.sku) { if (usedSku.has(d.sku)) send = false; usedSku.add(d.sku); }
    return {
        business_id: ZUHA, key: p.key, channel: p.channel, vendor: p.vendor, text_post: p.text_post,
        source_url: p.url, posted_at: p.posted_at, raw_text: p.text, photos: p.photos || [],
        verdict: d.verdict || "reject", score: Number.isFinite(d.score) ? Math.round(d.score) : null,
        name: d.name || null, sku: d.sku || null, price: d.price || null, cost: d.cost ?? p.cost_guess ?? null,
        message: d.message || null, evaluation: d.evaluation || null,
        decision: {
            reasons: d.reasons || [], scores: d.scores || null, market: d.market || null, pricing: p.pricing || null,
            duplicate_of: d.duplicate_of || null,
            catalog_matches: (p.catalog_matches || []).slice(0, 3).map(m => ({ sku: m.sku, name: m.name_ar || m.name, score: m.score })),
        },
        status: send ? "ready" : "skipped",
    };
});

// At most 25 a run (rules.md): the best; the rest wait as "skipped" for a later run's backfill.
const MAX_SEND = 25;
rows.filter(r => r.status === "ready").sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(MAX_SEND).forEach(r => { r.status = "skipped"; });

const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };
// Earlier products picked to fill this run up to 10: ready again (the insert below calls the site for them too).
if (backfill.length) {
    const list = backfill.map(k => `"${String(k).replace(/"/g, "")}"`).join(",");
    const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/supplier_feed?business_id=eq.${ZUHA}&status=eq.skipped&key=in.(${encodeURIComponent(list)})`, {
        method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ status: "ready", updated_at: new Date().toISOString() }),
    });
    if (!res.ok) console.error(`backfill: ${res.status} ${(await res.text()).slice(0, 200)}`);
}

if (rows.length) {
    const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/supplier_feed?on_conflict=business_id,key`, {
        method: "POST",
        headers: { ...H, Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(rows),
    });
    if (!res.ok) { console.error(`لم يتحفظ (${res.status}): ${(await res.text()).slice(0, 300)}`); process.exit(2); }
}

// The insert went in: each channel moves on to its last product with a text.
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
for (const [channel, last] of Object.entries(pending.cursors || {})) if (last) state[channel] = { last_text_post: last, at: new Date().toISOString() };
fs.writeFileSync(STATE, JSON.stringify(state, null, 2));

const count = v => rows.filter(r => r.verdict === v).length;
console.log(JSON.stringify({ saved: rows.length, sending: rows.filter(r => r.status === "ready").length, backfill: backfill.length, winner: count("winner"), maybe: count("maybe"), addon: count("addon"), reject: count("reject") }));
