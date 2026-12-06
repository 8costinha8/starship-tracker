#!/usr/bin/env node
/* 6 Dec: offline pass over the checker's own fleet code (scripts/fleet.js). No network, no sends, no pushes.
   1. every official-account post already on file (data/review-sources.json x_post records) that states a vehicle state
      (positioned horizontally, transport to a site, rolled back, destacked) goes through fleet.ingest, so the same code that
      runs every 15 minutes creates the "status" event (near-verbatim caption, vehicle only from the post or Bernardo's recorded
      photo pick, else a needs-review item and nothing is created);
   2. every registry event gets its one `display` tag (card | notify_only | history_only), text untouched.
   node scripts/fleet-state-backfill.js [--root <dir>] [--out <vehicles.json>] */
"use strict";
const fs = require("fs"), path = require("path");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg("--root", path.join(__dirname, "..")));
const fleet = require("./fleet.js");
const SRC = require("./sources.js");
const J = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
const reg = fleet.load(path.join(ROOT, "data", "vehicles.json")), road = J("road.json");
const ties = fleet.loadTies(path.join(ROOT, "road-media.json"));
const official = new Set(SRC.ACCOUNTS.filter((a) => a.official).map((a) => a.handle.toLowerCase()));
const posts = [], rs = J("data/review-sources.json"), arr = Array.isArray(rs) ? rs : (rs.sources || []);
for (const r of arr) if (r && r.kind === "x_post" && official.has(String(r.handle_or_outlet || "").toLowerCase()) && r.text && r.published_utc)
  posts.push({ post_id: String(r.id), url: r.url, text: r.text, created_at: r.published_utc, author: { username: r.handle_or_outlet }, media: [] });
const logs = [], res = fleet.ingest(reg, posts, { road, now: Date.parse(arg("--now", new Date().toISOString())), backfill: true, ties, log: (s) => logs.push(s) });
const tagged = fleet.tagRegistry(reg);
console.log(logs.join("\n")); console.log(`status events added: ${res.events.length}; held for review: ${(res.review || []).length}; display tags set: ${tagged}`);
for (const r of res.review || []) console.log(`REVIEW ${r.type} ${r.post}: ${r.reason}`);
const out = arg("--out", path.join(ROOT, "data", "vehicles.json"));
fleet.save(reg, out); console.log("wrote " + out);
