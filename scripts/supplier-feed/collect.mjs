#!/usr/bin/env node
/**
 * «منتجات الموردين», step 1 of 3 (run by the twice-a-day task, TASK.md):
 * the new posts of the suppliers' public Telegram channels (channels.json),
 * read from each channel's public page (t.me/s/<name>: no account, no bot),
 * turned into products: a supplier posts a product's pictures one by one and
 * then its text, so the pictures right before a text are that product's.
 *
 * Writes ~/.zuha-supplier-feed/runs/<stamp>/pending.json and the pictures
 * beside it (for Claude to look at), with what Zuha's numbers say about each
 * price (rules.md). Reads the catalog (SKUs, names) to avoid duplicates; writes
 * nothing to the database. The channel state moves on in publish.mjs only.
 * Also lists the best products judged in the last 3 days and not sent
 * (`backfill_candidates`), for a run with fewer than 10 new ones.
 *
 *   node scripts/supplier-feed/collect.mjs            new posts since the last run
 *   node scripts/supplier-feed/collect.mjs --hours 48 first run: how far back to look
 */

import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.join(os.homedir(), ".zuha-supplier-feed");
const STATE = path.join(HOME, "state.json");
const ZUHA = "96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363";
const args = process.argv.slice(2);
const FIRST_HOURS = Number(args[args.indexOf("--hours") + 1]) || 36;
const PICTURE_GAP_MIN = 30; // pictures this close before a text belong to it
const MAX_PICTURES = 4;

// Zuha's numbers for a price (rules.md, stage 2).
import { pricing } from "./pricing.mjs";

// ---------------------------------------------------------------------------
const env = Object.fromEntries(fs.readFileSync(path.join(here, "../../.env.local"), "utf8").split("\n")
    .filter(l => l.includes("=")).map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")]; }));
async function db(pathAndQuery) {
    const out = [];
    for (let from = 0; ; from += 1000) {
        const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
            headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, Range: `${from}-${from + 999}` },
        });
        if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
        const rows = await r.json(); out.push(...rows);
        if (rows.length < 1000) return out;
    }
}

const unescape = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
const digits = s => s.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

/** One page of a channel: its messages, oldest first. */
function parsePage(html, username) {
    // Service messages (pinned, deleted) are not posts.
    const blocks = html.split('<div class="tgme_widget_message_wrap').slice(1).filter(b => !/service_message|message_deleted/.test(b));
    return blocks.map(b => {
        const id = Number((b.match(/data-post="[^/"]+\/(\d+)"/) || [])[1]);
        const date = (b.match(/<time datetime="([^"]+)"/) || [])[1] || null;
        const photos = [...b.matchAll(/tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/g)].map(m => m[1]);
        const t = b.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
        const text = t ? unescape(t[1].replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "")).trim() : "";
        const video = /tgme_widget_message_video/.test(b);
        return { id, date, photos, text, video, url: `https://t.me/${username}/${id}` };
    }).filter(m => m.id);
}

async function fetchChannel(username, afterId, notBefore) {
    let url = `https://t.me/s/${username}`, all = [];
    for (let page = 0; page < 6; page++) {
        const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh)" }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`${username}: ${res.status}`);
        const msgs = parsePage(await res.text(), username);
        if (!msgs.length) break;
        all = [...msgs, ...all];
        const oldest = msgs[0];
        if (afterId ? oldest.id <= afterId : Date.parse(oldest.date) < notBefore) break;
        url = `https://t.me/s/${username}?before=${oldest.id}`;
    }
    const seen = new Set();
    return all.filter(m => !seen.has(m.id) && seen.add(m.id)).sort((a, b) => a.id - b.id)
        .filter(m => (afterId ? m.id > afterId : Date.parse(m.date) >= notBefore));
}

/** Pictures posted on their own, then the text: one product. A text with nothing before it carries its own pictures (an album). */
function toProducts(msgs) {
    const products = [];
    let pictures = [];
    let lastTextId = null;
    for (const m of msgs) {
        if (m.text) {
            const near = pictures.filter(p => Date.parse(m.date) - Date.parse(p.date) <= PICTURE_GAP_MIN * 60_000);
            const photos = [...near.flatMap(p => p.photos), ...m.photos].slice(0, MAX_PICTURES);
            products.push({ text_post: m.id, posts: [...near.map(p => p.id), m.id], posted_at: m.date, url: m.url, text: m.text, photos, video: m.video || near.some(p => p.video) });
            pictures = []; lastTextId = m.id;
        } else if (m.photos.length || m.video) pictures.push(m);
    }
    // Pictures still waiting for their text: next run. The state stops before them.
    return { products, lastTextId };
}

function costGuess(text) {
    const t = digits(text);
    const m = t.match(/(?:السعر|سعر|بسعر|الثمن|price)\s*[:\-=]?\s*(\d{2,5})/i) || t.match(/(\d{2,5})\s*(?:ج\b|جنيه|جم|LE|EGP|ج\.م)/i) || t.match(/\bب\s*(\d{2,5})/);
    return m ? Number(m[1]) : null;
}

async function download(url, file) {
    try {
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) return null;
        fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        return file;
    } catch { return null; }
}

// ---------------------------------------------------------------------------
const channels = JSON.parse(fs.readFileSync(path.join(here, "channels.json"), "utf8"));
fs.mkdirSync(HOME, { recursive: true });
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const runDir = path.join(HOME, "runs", stamp);
fs.mkdirSync(path.join(runDir, "img"), { recursive: true });

const since3 = new Date(Date.now() - 3 * 86_400_000).toISOString();
const [variants, products, earlier] = await Promise.all([
    db(`variants?select=sku,product_id,sale_price,cost_price&business_id=eq.${ZUHA}&archived=eq.false&order=id`),
    db(`products?select=id,name,description&business_id=eq.${ZUHA}&archived=eq.false&order=id`),
    // Judged in the last 3 days, worth sending, not sent: to fill a run short of 10 (rules.md).
    db(`supplier_feed?select=key,vendor,verdict,score,name,sku,price,cost&business_id=eq.${ZUHA}&status=eq.skipped&verdict=in.(winner,maybe,addon)&message=not.is.null&created_at=gte.${since3}&order=score.desc.nullslast&limit=20`).catch(() => []),
]);
const notBefore = Date.now() - FIRST_HOURS * 3_600_000;
const out = [], cursors = {}, errors = [];
for (const ch of channels) {
    try {
        const msgs = await fetchChannel(ch.username, state[ch.username]?.last_text_post || null, notBefore);
        const { products: found, lastTextId } = toProducts(msgs);
        cursors[ch.username] = lastTextId || state[ch.username]?.last_text_post || null;
        for (const p of found) {
            const key = `${ch.username}/${p.text_post}`;
            const local = [];
            for (let i = 0; i < p.photos.length; i++) {
                const f = await download(p.photos[i], path.join(runDir, "img", `${ch.username}_${p.text_post}_${i + 1}.jpg`));
                if (f) local.push(f);
            }
            const cost = costGuess(p.text);
            out.push({ key, channel: ch.username, vendor: ch.vendor, ...p, local_photos: local, cost_guess: cost, pricing: pricing(cost) });
        }
    } catch (e) { errors.push(`${ch.username}: ${String(e).slice(0, 120)}`); }
}

const pending = {
    created_at: new Date().toISOString(), run_dir: runDir,
    products: out,
    cursors,
    backfill_candidates: earlier,
    catalog: {
        skus: [...new Set(variants.map(v => String(v.sku || "").trim()).filter(Boolean))],
        names: products.map(p => `${p.name} | ${String(p.description || "").replace(/\s+/g, " ").slice(0, 60)}`),
    },
    errors,
};
fs.writeFileSync(path.join(runDir, "pending.json"), JSON.stringify(pending, null, 2));
console.log(JSON.stringify({ run_dir: runDir, products: out.length, with_photos: out.filter(p => p.photos.length).length, errors }, null, 2));
