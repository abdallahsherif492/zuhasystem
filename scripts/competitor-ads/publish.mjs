#!/usr/bin/env node
/**
 * «إعلانات المنافسين», step 2 of 2: the run's ads and Claude's decisions
 * (decisions.json, written by the task from TASK.md) into supplier_feed, the
 * same table as the suppliers' products (key "ads/<ad id>", channel
 * "ads:<competitor>"), in one insert. The ones picked (`send: true`) go in as
 * "ready" and the site sends them on WhatsApp like the suppliers' products,
 * a few at a time (lib/whatsapp/supplier-feed.ts); the rest are kept as
 * "skipped", so an ad is judged once.
 *
 *   node scripts/competitor-ads/publish.mjs <run_dir>
 */

import fs from "fs";
import path from "path";
import { ZUHA, dbWrite } from "../supplier-feed/env.mjs";

const MAX_SEND = 15;
const runDir = process.argv[2];
if (!runDir || !fs.existsSync(path.join(runDir, "pending.json"))) { console.error("usage: publish.mjs <run_dir with pending.json and decisions.json>"); process.exit(1); }
const pending = JSON.parse(fs.readFileSync(path.join(runDir, "pending.json"), "utf8"));
const file = path.join(runDir, "decisions.json");
const decisions = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { ads: [] };
const byKey = new Map((decisions.ads || []).map(d => [d.key, d]));
const slug = s => String(s || "unknown").toLowerCase().replace(/[^a-z0-9ء-ي]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "unknown";

const rows = pending.ads.map(a => {
    const d = byKey.get(a.key) || { verdict: "reject", reasons: ["ماتحكمش عليه في التشغيل ده"] };
    const send = d.send === true && d.verdict !== "reject" && !!d.message;
    return {
        business_id: ZUHA, key: a.key, channel: `ads:${slug(a.competitor)}`, vendor: a.competitor || a.page_name || null, text_post: null,
        source_url: a.library_url, posted_at: a.started ? `${a.started}T00:00:00Z` : null, raw_text: [a.title, a.text].filter(Boolean).join("\n"),
        photos: (a.photos || []).slice(0, 1),
        verdict: ["winner", "maybe", "addon", "reject"].includes(d.verdict) ? d.verdict : "reject",
        score: Number.isFinite(d.score) ? Math.round(d.score) : null,
        name: d.name || a.site?.title || a.title || null, sku: null, price: d.their_price ?? a.site?.price ?? null, cost: null,
        message: d.message || null, evaluation: null,
        decision: {
            kind: "competitor_ad", reasons: d.reasons || [], days_running: a.days_running, started: a.started, ads_for_product: a.ads_for_product,
            page_name: a.page_name, page_url: a.page_url, landing: a.site?.url || a.link || null, their_price: d.their_price ?? a.site?.price ?? null,
            our_sku: d.our_sku || null, our_price: d.our_price ?? null, cheaper_than_us: d.cheaper_than_us ?? null,
            new_competitor: d.new_competitor ?? null, library_url: a.library_url,
        },
        status: send ? "ready" : "skipped",
    };
});
rows.filter(r => r.status === "ready").sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(MAX_SEND).forEach(r => { r.status = "skipped"; });

if (rows.length) {
    try { await dbWrite("POST", "supplier_feed?on_conflict=business_id,key", rows, "resolution=ignore-duplicates,return=minimal"); }
    catch (e) { console.error(`لم يتحفظ: ${String(e).slice(0, 300)}`); process.exit(2); }
}
console.log(JSON.stringify({
    saved: rows.length, sending: rows.filter(r => r.status === "ready").length,
    cheaper_than_us: rows.filter(r => r.decision.cheaper_than_us).length, new_competitors: [...new Set(rows.filter(r => r.decision.new_competitor).map(r => r.vendor))],
}));
