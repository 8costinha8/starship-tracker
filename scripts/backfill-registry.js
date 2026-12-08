"use strict";
/* D13 (8 Dec 2026): backfill the F16 vehicles (B23, S43) from road.json's category history and the Flight 15 pair (B22, S42) from road.archive[15] into
   data/vehicles.json events, so the prediction layer has full chains. ADDITIVE ONLY: existing events and fields are never changed; every added event is
   marked backfill:true and, if a milestone, is recorded in reg.pushed as "backfill (seeded, never pushed)", so nothing here can send. Idempotent. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const evId = (key) => `fv-${crypto.createHash("sha1").update(key).digest("hex").slice(0, 10)}`;
const NAME = { B: "Booster", S: "Ship" };
const nameOf = (v) => `${NAME[v[0]]} ${v.slice(1)}`;
const atOf = (h) => { if (h.at && Number.isFinite(Date.parse(h.at))) return { at: new Date(h.at).toISOString(), approx: false }; const m = /^(\d{1,2}) (\w{3})/.exec(h.date || ""); return m && MON[m[2]] != null ? { at: new Date(Date.UTC(2026, MON[m[2]], +m[1], 12, 0, 0)).toISOString(), approx: true } : null; };
// text → registry event type (a vehicle's own category rows only); null = not a milestone-type fact (no event)
function typeOf(box, t) {
  t = String(t || "");
  if (/\b(?:no visible|ahead of|potential|preparing|due to|expected|heads?\b|headed|unconfirmed)\b/i.test(t) && !/\bcompleted\b/i.test(t)) return null;
  if (box === "cryo") { if (/\bcompleted\b[^.]*\bcryo\b|\bcryo\b[^.]*\bcompleted\b|completed (?:both|further|its first)/i.test(t)) return "cryo_done"; if (/\brolled out to Massey/i.test(t)) return "cryo_start"; return null; }
  if (box === "static") { if (/\b(?:completed|conducted|fired)\b[^.]*\bstatic fire|\bstatic fire\b[^.]*\b(?:completed|done)\b/i.test(t)) return "static_fire"; if (/\brolled out to Pad ?2\b/i.test(t)) return "rollout"; return null; }
  if (box === "raptor") { if (/\b(?:Raptors?|engines?)\b[^.]*\b(?:all in|installed)\b/i.test(t)) return "engines_installed"; return null; }
  if (box === "pad") { if (/\bstacked on\b/i.test(t)) return "stacked"; if (/\brolled to Pad ?2\b/i.test(t)) return "rollout"; return null; }
  return null;
}
function backfill(reg, road, { now = Date.now() } = {}) {
  const added = [];
  const rows = [];
  for (const c of road.categories || []) for (const h of c.history || []) if (h && h.hardware && !h.implied_by && h.kind !== "check") rows.push({ box: c.id, v: h.hardware, h });
  const arch = (((road.archive || {})["15"] || {}).entries) || [];
  for (const h of arch) for (const v of ["B22", "S42"]) { // an archive row names its vehicle in the text
    const nm = new RegExp(`\\b${nameOf(v)}\\b`); if (nm.test(h.text || "")) rows.push({ box: h.box, v, h, archive: true });
  }
  const seen = new Set();
  rows.sort((a, b) => (atOf(a.h) ? Date.parse(atOf(a.h).at) : 0) - (atOf(b.h) ? Date.parse(atOf(b.h).at) : 0));
  for (const { box, v, h, archive } of rows) {
    if (!reg.vehicles[v]) continue;
    const type = typeOf(box, h.text); if (!type) continue;
    const t = atOf(h); if (!t) continue;
    const milestone = ["cryo_start", "cryo_done", "static_fire", "engines_installed", "stacked", "rollout"].includes(type);
    const key = milestone ? `${v}|${type}` : `${v}|${type}|${h.date}`;
    if (seen.has(key)) continue; seen.add(key);
    const ev = reg.vehicles[v].events = reg.vehicles[v].events || [];
    if (ev.some((e) => e.key === key || (e.type === type && milestone))) continue;
    const text = String(h.text || "").replace(/\s*\(\d+ [A-Z][a-z]{2}\)\.?$/, "");
    const e = { id: evId(key), key, vehicle: v, type, milestone, at: t.at, date: h.date, text, ...(h.url ? { url: h.url } : {}), src: h.src || h.source || (archive ? "road archive (Flight 15)" : "road history"), tier: h.tier || 2,
      ...(h.id ? { post_id: String(h.id).replace(/^\D+/, "") || undefined } : {}), flight: archive ? 15 : (road.flight || null), image: null, x_post: null, sources: h.url ? [{ url: h.url, src: h.src || "", at: t.at }] : [], backfill: true, ...(t.approx ? { at_approx: true } : {}), display: "history_only", display_locked: true };
    ev.push(e); added.push(e);
    if (milestone) reg.pushed[`${v}|${type}`] = reg.pushed[`${v}|${type}`] || { at: new Date(now).toISOString(), event: e.id, why: "backfill (seeded, never pushed)" };
  }
  for (const v of Object.values(reg.vehicles)) if (Array.isArray(v.events)) v.events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (added.length) reg.updated = new Date(now).toISOString();
  return added;
}
module.exports = { backfill, typeOf };
if (require.main === module) {
  const root = path.join(__dirname, ".."), fleet = require("./fleet.js");
  const reg = fleet.load(), road = JSON.parse(fs.readFileSync(path.join(root, "road.json"), "utf8"));
  const add = backfill(reg, road); fleet.save(reg); console.log(`${add.length} event(s) added`); for (const e of add) console.log(` ${e.vehicle} ${e.type} ${e.date} ${e.at_approx ? "(approx time) " : ""}— ${e.text.slice(0, 80)}`);
}
