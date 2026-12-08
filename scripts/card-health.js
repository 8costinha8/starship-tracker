"use strict";
/* Card health self-check (SPEC R8, 8 Dec 2026). Runs inside the existing check-road run: no timer, no schedule change, no read, no push.
   Renders the current flight's and the next flight's Road cards with app.js's own functions, then grades each card against the card rules.
   open issues → data/health.json card_health = { open, items:[{card, issue, evidence_url, first_seen}] }. Target: open = 0.
   Not built here (needs the X read state): the "lag" grade (a newer card-class post than the lead). */
const fs = require("fs"), path = require("path");
const norm = (t) => String(t || "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
const DONE_TEXT = /\bcompleted\b[^.]*\b(?:cryo|static)|\bfired all\b|\bfull-length static fire\b/i;
const FUTURE = /\b(?:due to|will|under way|expected to|expected|preparing)\b/i;
function renderCards(road, fleet) {
  globalThis.RoadRules = globalThis.RoadRules || require("./road-rules.js");
  const { appFns } = require("./app-fns-test-helper.js");
  return appFns(["rtfRows", "upcomingFlight"], (A) => {
    const out = []; let on = false;
    for (const x of A.rtfRows(road).rows) { if (x.section) { on = x.section.n === road.flight; continue; } if (on && x.post) out.push({ flight: road.flight, post: x.post }); }
    if (Number.isInteger(road.flight) && fleet) for (const p of A.upcomingFlight(road, road.flight + 1, fleet).posts) out.push({ flight: road.flight + 1, post: p });
    return out;
  });
}
function grade(cards, { now = Date.now(), prior = [] } = {}) {
  const RR = globalThis.RoadRules || require("./road-rules.js"), items = [];
  const first = (card, issue) => { const p = (prior || []).find((x) => x.card === card && x.issue === issue); return p ? p.first_seen : new Date(now).toISOString(); };
  const add = (card, issue, url) => items.push({ card, issue, evidence_url: url || null, first_seen: first(card, issue) });
  for (const { flight, post: p } of cards) {
    const id = `F${flight} ${p.id}`, h = p.h || {}, lead = String(h.card_text || h.text || ""), rows = (h.updates || []).map((u) => String(u.card_text || u.text || "")), url = h.url || (h.x_post && h.x_post.url) || null;
    const isDate = /^launch_date/.test(p.id) || /launch date/i.test((p.cat && p.cat.name) || "");
    if (RR.NONEVENT && RR.NONEVENT.test(lead)) add(id, "a non-event leads the card", url);
    if (/[()\[\]]/.test([lead, ...rows].join(" "))) add(id, "brackets in card text", url);
    if (isDate && /\bunofficial\b|·|\bunconfirmed\b/i.test(lead)) add(id, "qualifier word on a Launch date card", url);
    if (rows.length > 3) add(id, `clutter: ${rows.length} rows (max 3)`, url);
    { const seen = new Set(); for (const r of [lead, ...rows]) { const k = norm(r); if (k && seen.has(k)) { add(id, "clutter: same-claim rows", url); break; } seen.add(k); } }
    if (p.done && rows.some((r) => RR.PREP_ROW && RR.PREP_ROW.test(r))) add(id, "clutter: prep rows after a result", url);
    if (p.done && FUTURE.test(lead) && !/\bconfirmed by\b/i.test(lead)) add(id, "future tense on a completed card", url);
    if (RR.isLocationOnly && RR.isLocationOnly(lead, p.v) && !isDate) add(id, "a location-only line leads the card", url);
    if (/^rtf-(?:cryo|static)-/.test(p.id) && DONE_TEXT.test(lead) && !p.done) add(id, "a completed test is not marked Complete", url);
    if (!/^rtf-cryo-/.test(p.id) && rows.some((r) => /\bcryo\b/i.test(r))) add(id, "a cryo row outside the Cryo card", url);
  }
  return items;
}
function run(root, { now = Date.now() } = {}) {
  const road = JSON.parse(fs.readFileSync(path.join(root, "road.json"), "utf8")); let fleet = null; try { fleet = JSON.parse(fs.readFileSync(path.join(root, "data", "vehicles.json"), "utf8")); } catch { /* no registry */ }
  let prior = []; try { prior = (JSON.parse(fs.readFileSync(path.join(root, "data", "health.json"), "utf8")).card_health || {}).items || []; } catch { /* first run */ }
  const items = grade(renderCards(road, fleet), { now, prior });
  return { open: items.length, items, at: new Date(now).toISOString() };
}
// grade the in-memory road (this run's result) and record it in data/health.json card_health; true only when the open list changed (no commit churn)
function record(road, root, { now = Date.now() } = {}) {
  let fleet = null; try { fleet = JSON.parse(fs.readFileSync(path.join(root, "data", "vehicles.json"), "utf8")); } catch { /* no registry */ }
  const file = path.join(root, "data", "health.json"); let h = {}; try { h = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { /* new */ }
  const prior = (h.card_health || {}).items || [], items = grade(renderCards(road, fleet), { now, prior });
  if (fleet) for (const u of require("./fleet.js").coverageStats(fleet, now).unmapped) items.push({ card: `${u.vehicle} (unmapped post)`, issue: "vocabulary gap: a post named a tracked vehicle but produced nothing", evidence_url: u.url, first_seen: ((prior || []).find((x) => x.evidence_url === u.url) || {}).first_seen || new Date(now).toISOString() });
  const same = JSON.stringify(items.map((i) => [i.card, i.issue])) === JSON.stringify(prior.map((i) => [i.card, i.issue]));
  const be = require("./bernardo-errors.js").summary(now, undefined, root === path.join(__dirname, "..") ? undefined : root); // R12 beside it
  const beSame = JSON.stringify((h.bernardo_errors || {}).items) === JSON.stringify(be.items) && (h.bernardo_errors || {}).open === be.open;
  if (same && h.card_health && beSame) return { changed: false, open: items.length };
  h.bernardo_errors = be;
  h.card_health = { open: items.length, items, at: new Date(now).toISOString() };
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(h, null, 2) + "\n");
  return { changed: true, open: items.length };
}
module.exports = { grade, renderCards, run, record };
if (require.main === module) { const r = run(path.join(__dirname, "..")); console.log(JSON.stringify(r, null, 1)); }
