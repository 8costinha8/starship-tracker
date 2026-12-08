/* Timing statements (8 Dec 2026, Bernardo).
   A Musk or SpaceX post that gives a timing, "next month", "next week", "in 3 weeks", "early next year", is a STATEMENT, not a date:
     - the card/feed line is plainly attributed ("Musk said ...", "SpaceX said ..."), hedged ("could launch"), never a bracket;
     - relative timing is written out beside the phrase from the post's own UK date ("next month, in January");
     - when the post names no flight, it is linked to one through the vehicles it mentions or quotes, else through the launch site
       (only when exactly one flight matches), and worded plainly: "which points to Flight 17 with Booster 24";
     - it never becomes a NET, a launch date or a date field: this module only returns text, a flight number and a vehicle.
   Pure functions (no network, no file writes). Used by news.js (decideNews) and the frozen-fixture tests. */
"use strict";
const fs = require("fs"), path = require("path");
const scope = require("./scope.js");

const ATTR = { elonmusk: "Musk", spacex: "SpaceX", spacexstarship: "SpaceX", starbase: "SpaceX" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const TIMING = [
  { kind: "year_early", re: /\b(early|late|mid|mid-)\s+next year\b/i },
  { kind: "year", re: /\bnext year\b/i },
  { kind: "month", re: /\bnext month\b/i },
  { kind: "month_this", re: /\blater this month\b|\bby the end of (?:the )?month\b|\bend of (?:the )?month\b/i },
  { kind: "week", re: /\bnext week\b/i },
  { kind: "in_n", re: /\bin (a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|\d{1,2}) (day|week|month)s?\b/i },
  { kind: "few", re: /\b(?:in |over |within )?the (?:next|coming) (?:few|couple of) (?:weeks|days|months)\b|\bnext few (?:weeks|days|months)\b|\bin the coming (?:weeks|months)\b/i },
];
const SUBJECT = /starship|super ?heavy|\bbooster\b|\bship\b|\bflight\b|\blaunch|lift ?off|static fire|catch|\b[bs]\d{2}\b/i;
const FLORIDA = /cape canaveral|florida|\bksc\b|kennedy|space coast|lc-?39a|slc-?37|canaveral/i;
const MODAL = /\b(could|may|might|should|hope[sd]?|aims?|plans?|planned|expects?|expected|likely|probably|target(?:s|ing)?|will|would)\b/i;

function ukParts(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(d).filter((x) => x.type !== "literal").map((x) => [x.type, +x.value]));
  return { y: p.year, m: p.month, d: p.day };
}
const addDays = (u, n) => { const t = new Date(Date.UTC(u.y, u.m - 1, u.d + n)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
const fmt = (u) => `${u.d} ${MON3[u.m - 1]}`;

function findTiming(text) {
  for (const t of TIMING) { const m = t.re.exec(text); if (m) return { kind: t.kind, match: m[0], index: m.index, m }; }
  return null;
}
/* Resolve a relative phrase against the post's UK date. Returns { text, month?, year?, from?, to? } or null (no honest date: "next few weeks"). */
function resolveTiming(tm, atIso) {
  const u = ukParts(atIso);
  if (!tm || !u) return null;
  switch (tm.kind) {
    case "month": { const m = u.m === 12 ? 1 : u.m + 1, y = u.m === 12 ? u.y + 1 : u.y; return { text: `in ${MONTHS[m - 1]}`, month: m, year: y }; }
    case "month_this": return { text: `in ${MONTHS[u.m - 1]}`, month: u.m, year: u.y };
    case "year": return { text: `in ${u.y + 1}`, year: u.y + 1 };
    case "year_early": return { text: `in ${tm.m[1].toLowerCase().replace(/-$/, "")} ${u.y + 1}`, year: u.y + 1 };
    case "week": { // "next week" = the week starting the coming Monday
      const dow = new Date(Date.UTC(u.y, u.m - 1, u.d)).getUTCDay(); // 0 Sun
      const toMon = ((8 - dow) % 7) || 7, from = addDays(u, toMon), to = addDays(from, 6);
      return { text: `the week of ${fmt(from)}`, from: `${from.y}-${String(from.m).padStart(2, "0")}-${String(from.d).padStart(2, "0")}`, to: `${to.y}-${String(to.m).padStart(2, "0")}-${String(to.d).padStart(2, "0")}`, month: from.m, year: from.y };
    }
    case "in_n": {
      const n = NUM[tm.m[1].toLowerCase()] || +tm.m[1], unit = tm.m[2].toLowerCase();
      if (unit === "month") { const t = (u.m - 1 + n), m = (t % 12) + 1, y = u.y + Math.floor(t / 12); return { text: `around ${MONTHS[m - 1]}`, month: m, year: y }; }
      const at = addDays(u, unit === "week" ? 7 * n : n);
      return { text: `around ${fmt(at)}`, month: at.m, year: at.y, at: `${at.y}-${String(at.m).padStart(2, "0")}-${String(at.d).padStart(2, "0")}` };
    }
    default: return null;
  }
}

function loadFleet(root) { try { return JSON.parse(fs.readFileSync(path.join(root || path.join(__dirname, ".."), "data", "vehicles.json"), "utf8")); } catch { return null; } }
const vName = (v) => (v[0] === "S" ? "Ship " : "Booster ") + v.slice(1);
const hw = (road) => (road && road.hardware_flights) || {};
function flightOfVeh(road, fleet, v) {
  const k = scope.flightOfVehicle(road, v); if (Number.isInteger(k)) return k;
  const h = hw(road)[v]; if (Number.isInteger(h)) return h;
  const f = fleet && fleet.vehicles && fleet.vehicles[v]; if (f && Number.isInteger(f.flight) && f.state !== "flight") return f.flight;
  const inf = scope.inferFlight(road, v); return inf && Number.isInteger(inf.flight) ? inf.flight : null;
}
/* Link a post that names no flight to exactly one. Signals, in order: vehicles named in the post or in the post it quotes
   (vehicle → flight assignment), then the launch site (a Florida launch → the one flight whose vehicles are headed to Florida).
   Two or more flights match, or none: unlinked (null). */
function linkFlight({ text, quoted }, { road, fleet } = {}) {
  road = road || {}; fleet = fleet === undefined ? loadFleet() : fleet;
  const all = `${text || ""} ${quoted || ""}`;
  const named = scope.vehOf(all).filter((v) => /^[BS]\d+$/.test(v));
  if (named.length) {
    const by = {};
    for (const v of named) { const f = flightOfVeh(road, fleet, v); if (Number.isInteger(f)) (by[f] = by[f] || []).push(v); }
    const fl = Object.keys(by);
    if (fl.length === 1) { const vs = by[fl[0]]; return { flight: +fl[0], vehicle: vs.find((v) => v[0] === "B") || vs[0], via: quoted && !scope.vehOf(text || "").length ? "quoted post" : "named vehicle" }; }
    return null; // two flights named: ambiguous
  }
  if (FLORIDA.test(all) && fleet && fleet.vehicles) {
    const by = {};
    for (const [id, v] of Object.entries(fleet.vehicles)) {
      if (!v || v.state === "flight" || !Number.isInteger(v.flight) || v.flight < (road.flight || 0)) continue;
      if ((v.events || []).some((e) => FLORIDA.test(`${e.text || ""} ${e.place || ""}`))) (by[v.flight] = by[v.flight] || []).push(id);
    }
    const fl = Object.keys(by);
    if (fl.length === 1) { const vs = by[fl[0]]; return { flight: +fl[0], vehicle: vs.find((v) => v[0] === "B") || vs[0], via: "launch site" }; }
  }
  return null;
}

const handleOf = (it) => { const u = String((it && (it.url || "")) || ""); const m = u.match(/(?:x|twitter)\.com\/(\w+)\/status\//i); const s = String((it && (it.handle || it.src || it.handle_or_outlet)) || "").replace(/^@/, "").replace(/\s+/g, ""); return String(m ? m[1] : s).toLowerCase(); };
const clean = (t) => String(t || "").replace(/https?:\/\/\S+/g, "").replace(/#\w+/g, "").replace(/@\w+/g, "").replace(/[()\[\]{}]/g, "").replace(/\s+/g, " ").trim().replace(/[.!?\s]+$/, "");
const lowerFirst = (s) => (/^(Starship|Super Heavy|Flight|Ship|Booster|SpaceX|Starbase|Elon|Falcon|Raptor|NASA|FAA|Pad|Cape|Florida)\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const HEDGE_VERBS = [[/\bwill (launch|fly|lift off|ship|roll|stack|catch)\b/i, "could $1"], [/\b(launch)es\b/i, "could $1"], [/\b(fly)\b(?!ing)/i, "could $1"], [/\bflies\b/i, "could fly"], [/\blifts off\b/i, "could lift off"]];

/* Is this post a Musk/SpaceX timing statement? Returns { attr, timing } or null. */
function detect(it) {
  const attr = ATTR[handleOf(it)];
  if (!attr) return null;
  const text = clean(it && it.text);
  if (!text || !SUBJECT.test(text)) return null;
  const tm = findTiming(text);
  return tm ? { attr, timing: tm, text } : null;
}
/* The card / feed line for a timing statement, or null when the post is not one. { line, flight, vehicle, resolved, attr } */
function statementFor(it, ctx = {}) {
  const d = detect(it);
  if (!d) return null;
  let clause = lowerFirst(d.text);
  const WILL = /\bwill (launch|fly|lift off|ship|roll|stack|catch)\b/i;
  clause = clause.replace(WILL, "could $1"); // a plan is "could", not a promise
  if (!MODAL.test(clause)) for (const [re, to] of HEDGE_VERBS) if (re.test(clause)) { clause = clause.replace(re, to); break; }
  const tm = findTiming(clause), res = resolveTiming(tm, it.publishedAt || it.at);
  if (tm && ["month", "month_this", "year", "year_early"].includes(tm.kind)) clause = clause.replace(/\s+for the first time(?=\s+(?:next|later|early|late|mid|by|end))/i, " sometime").replace(/\s+for the first time\s*$/i, "");
  const tm2 = findTiming(clause);
  if (tm2 && res) clause = `${clause.slice(0, tm2.index + tm2.match.length)}, ${res.text}${clause.slice(tm2.index + tm2.match.length)}`;
  const link = scope.FLIGHT_NUMS(d.text).length ? null : linkFlight({ text: d.text, quoted: it.quoted_text || it.quotedText || "" }, ctx);
  const tail = link ? `, which points to Flight ${link.flight} with ${vName(link.vehicle)}` : "";
  const line = `${d.attr} said ${clause}${tail}.`.replace(/\s+/g, " ").replace(/[()\[\]]/g, "");
  // month-level timing + a linked flight → the Launch date card lead: "Flight 17 estimated NET January" (replaced by an exact date once a source gives one)
  const lead = link && res && Number.isInteger(res.month) && ["month", "month_this", "week", "in_n", "few"].includes(d.timing.kind) ? `Flight ${link.flight} estimated NET ${MONTHS[res.month - 1]}` : null;
  const key = `statement|F${link ? link.flight : "any"}|${res ? res.text : d.timing.kind}`.toLowerCase();
  return { line, flight: link ? link.flight : null, vehicle: link ? link.vehicle : null, via: link ? link.via : null, resolved: res, attr: d.attr, timing: d.timing.kind, lead, key };
}
/* Fix 10 (8 Dec 2026): a NEW forward statement notifies once (one short sentence); a repeat of the same statement (same flight + same resolved timing,
   whoever posts it) stays silent. */
function decide(n, history) {
  const st = n.statement, dup = (history || []).find((r) => r && /^sent/.test(r.verdict || "") && r.statement_key === st.key);
  return dup ? { push: false, reason: `repeat of an earlier statement (${st.key})`, cls: { key: st.key, milestone: false, type: "statement" } } : { push: true, reason: "new forward statement", cls: { key: st.key, milestone: false, type: "statement" } };
}
module.exports = { decide, ATTR, findTiming, resolveTiming, linkFlight, detect, statementFor, loadFleet, ukParts };
