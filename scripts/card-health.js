"use strict";
/* Card health self-check (SPEC R8, 8 Dec 2026). Runs inside the existing check-road run: no timer, no schedule change, no read, no push.
   Renders the current flight's and the next flight's Road cards with app.js's own functions, then grades each card against the card rules.
   open issues → data/health.json card_health = { open, items:[{card, issue, evidence_url, first_seen}] }. Target: open = 0.
   8 Dec (R8 lag grade): a card whose lead is OLDER than a relevant, trusted post that is already in our own data (data/review-sources.json = the posts the checker read in the last
   72 h, and the registry's card events) and that is not on the card. Reads nothing new: no X call, no timer, no push. */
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
// ---- lag: posts already in our data -------------------------------------------------------------------------------------------------------------------------------------------
const LAG_H = 72;
const EVENT_BOX = { cryo_start: "cryo", cryo_done: "cryo", engines_installed: "raptor", static_fire: "static", stacked: "pad", rollout: ["pad", "static"] /* a roll to the pad is the next Static fires step */, barge_loaded: "pad", shipping: "pad", ringwall: "pad", transport_start: "pad" };
const LAG_HEDGE = /\b(?:prepar\w*|ahead of|potential\w*|expected|expects?|planned|plans?|could|may|might|will|should|likely|soon|rumou?r\w*|unconfirmed|awaiting|waiting|anticipat\w*|due to|heads?|headed|heading|roll(?:ing)? to|about to|getting ready|pending|no visible)\b|\?/i;
const LAG_STEP = {
  cryo: /\bcryo(?:genic)?\b|\bproof tests?\b/i,
  raptor: /\braptors?\b|\bengines?\b/i,
  static: /\bstatic fires?\b/i
};
const LAG_DONE = { cryo: /\b(?:completed|finished|began|started|underwent|conducted)\b/i, raptor: /\binstall\w*|\ball (?:\d+|six|33)\b/i, static: /\b(?:completed|conducted|fired|performed)\b/i };
const idsIn = (t) => [...String(t || "").matchAll(/\b(?:(B|S)(\d{2,3})|(Booster|Ship)\s+(\d{2,3}))\b/gi)].map((x) => ((x[1] || x[3])[0]).toUpperCase() + (x[2] || x[4]));
const postIdOf = (u) => String(u || "").replace(/[?#].*$/, "").replace(/.*\/status\//, "");
// the posts already in our data, as { vehicle, box, at, url, text, src }: registry card events + trusted posts the checker read (review-sources)
function lagPosts(root, { now = Date.now() } = {}) {
  const out = [], since = now - LAG_H * 3600000, rd = (f) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), "utf8")); } catch { return null; } };
  const reg = rd(path.join("data", "vehicles.json"));
  for (const v of Object.values((reg && reg.vehicles) || {})) for (const e of v.events || []) {
    const boxes = [].concat(EVENT_BOX[e.type] || []), at = Date.parse(e.at || "");
    if (!boxes.length || e.display !== "card" || e.backfill || !e.text || !(at >= since && at <= now + 3600000)) continue;
    for (const box of boxes) out.push({ vehicle: v.id, box, at, url: e.url || "", text: e.text, src: e.src || "" });
  }
  const rs = rd(path.join("data", "review-sources.json"));
  for (const p of (rs && rs.sources) || []) {
    const at = Date.parse(p.published_utc || ""), t = String(p.text || "");
    if (p.kind !== "x_post" || !(Number(p.tier) <= 2) || !(at >= since && at <= now + 3600000) || LAG_HEDGE.test(t) || t.length > 400) continue;
    const named = idsIn(t); if (named.length !== 1) continue; // a post about one vehicle
    for (const box of Object.keys(LAG_STEP)) if (LAG_STEP[box].test(t) && LAG_DONE[box].test(t)) out.push({ vehicle: named[0], box, at, url: p.url || "", text: t, src: p.handle_or_outlet ? "@" + p.handle_or_outlet : "" });
  }
  return out;
}
const hhmm = (ms) => { const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(ms)); const g = (k) => (p.find((x) => x.type === k) || {}).value; return `${g("day")} ${g("month")} ${g("hour")}:${g("minute")} UK`; };
// newer relevant posts (already in data) than this card's lead that the card does not show; [] when the lead's own time is unknown (never guess)
function lagFor(p, posts) {
  const m = /^rtf-(cryo|raptor|static|pad)-([BS]\d{2,3})$/.exec(p.id || ""); if (!m || p.done || (p.h && p.h.complete)) return [];
  const [, box, veh] = m, h = p.h || {}, lead = Date.parse(h.at || h.publishedAt || "");
  if (!Number.isFinite(lead)) return [];
  const shown = new Set([h.url, ...(h.updates || []).map((u) => u.url), ...((h.x_post && h.x_post.url) ? [h.x_post.url] : []), ...(h.sources || []).map((s) => s.url)].filter(Boolean).map(postIdOf));
  const shownText = [h.card_text, h.text, ...(h.updates || []).map((u) => u.card_text || u.text)].filter(Boolean).map(norm);
  const hits = (posts || []).filter((q) => q.vehicle === veh && q.box === box && q.at > lead + 60000 && q.url && !shown.has(postIdOf(q.url)) && !shownText.includes(norm(q.text)));
  hits.sort((a, b) => b.at - a.at);
  return hits.slice(0, 1);
}
function grade(cards, { now = Date.now(), prior = [], posts = null } = {}) {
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
    if (posts) for (const q of lagFor(p, posts)) add(id, `lag: a newer post from ${q.src || "a trusted source"}, ${hhmm(q.at)}, is not on the card`, q.url);
    if (!/^rtf-cryo-/.test(p.id) && rows.some((r) => /\bcryo\b/i.test(r))) add(id, "a cryo row outside the Cryo card", url);
  }
  return items;
}
function run(root, { now = Date.now() } = {}) {
  const road = JSON.parse(fs.readFileSync(path.join(root, "road.json"), "utf8")); let fleet = null; try { fleet = JSON.parse(fs.readFileSync(path.join(root, "data", "vehicles.json"), "utf8")); } catch { /* no registry */ }
  let prior = []; try { prior = (JSON.parse(fs.readFileSync(path.join(root, "data", "health.json"), "utf8")).card_health || {}).items || []; } catch { /* first run */ }
  const items = grade(renderCards(road, fleet), { now, prior, posts: lagPosts(root, { now }) });
  return { open: items.length, items, at: new Date(now).toISOString() };
}
// grade the in-memory road (this run's result) and record it in data/health.json card_health; true only when the open list changed (no commit churn)
function record(road, root, { now = Date.now() } = {}) {
  let fleet = null; try { fleet = JSON.parse(fs.readFileSync(path.join(root, "data", "vehicles.json"), "utf8")); } catch { /* no registry */ }
  const file = path.join(root, "data", "health.json"); let h = {}; try { h = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { /* new */ }
  const prior = (h.card_health || {}).items || [], items = grade(renderCards(road, fleet), { now, prior, posts: lagPosts(root, { now }) });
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
module.exports = { grade, renderCards, run, record, lagPosts, lagFor };
if (require.main === module) { const r = run(path.join(__dirname, "..")); console.log(JSON.stringify(r, null, 1)); }
