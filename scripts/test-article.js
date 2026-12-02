/* Dotted Starship designators (S43.1, B18.1, Ship 43.1, …) are test articles,
   not flight vehicles. Shared by the news/push classifier and check-road scope.
   Pure, no network. */
"use strict";

// Units that make a bare "43.1" a measurement, not a designator.
const UNIT_AFTER = /^(?:km|m|cm|mm|mi|miles?|kg|t|tonnes?|lb|lbs|%|percent|hours?|hrs?|h|min(?:utes?)?|sec(?:onds?)?|s|days?|ft|in|meters?|metres?|kph|mph)\b/i;
// "Flight 12.5", "version 43.1", "Block 3.1" are not vehicle designators.
const FLIGHT_BEFORE = /(?:flight|version|ver\.?|v|block|chapter|episode|rev(?:ision)?)\s*$/i;

const DOTTED_RE = /\b(?:(Ship|Booster|S|B)\s*)?(\d{2,3})\.(\d+)\b/gi;

function isUnitish(text, end) {
  return UNIT_AFTER.test(String(text).slice(end).trimStart());
}
function isFlightish(text, start) {
  return FLIGHT_BEFORE.test(String(text).slice(0, start));
}

// Early-return parser for one dotted token at `m` (a match on DOTTED_RE).
// Returns null when the match is a flight/version decimal or a measurement.
function dottedFromMatch(text, m) {
  if (!m) return null;
  if (isFlightish(text, m.index)) return null; // e.g. Flight 12.5
  if (isUnitish(text, m.index + m[0].length)) return null; // e.g. 43.1 km
  const prefix = (m[1] || "").toUpperCase();
  const num = `${m[2]}.${m[3]}`;
  let kind, serial;
  if (prefix === "SHIP" || prefix === "S") { kind = "S"; serial = "S" + num; }
  else if (prefix === "BOOSTER" || prefix === "B") { kind = "B"; serial = "B" + num; }
  else { kind = "S"; serial = "S" + num; } // bare "43.1" → test tank S43.1 (judgement: ships are the usual test tanks)
  return { kind, serial, num, key: "TA:" + serial, label: "Test tank " + serial, raw: m[0] };
}

function testArticlesIn(text) {
  const s = String(text || "");
  const out = [];
  DOTTED_RE.lastIndex = 0;
  let m;
  while ((m = DOTTED_RE.exec(s))) {
    const d = dottedFromMatch(s, m);
    if (d && !out.some((x) => x.key === d.key)) out.push(d);
  }
  return out;
}

function firstTestArticle(text) {
  const all = testArticlesIn(text);
  return all[0] || null;
}

function isTestArticleKey(k) {
  return /^TA:/i.test(String(k || ""));
}

// Flight-vehicle keys only. A dotted designator is never S43 / B18.
const FLIGHT_VEH_RE = /\b(?:(?:Booster|B)\s*(\d{2,3})|(?:Ship|S)\s*(\d{2,3}))(?!\.\d)\b/gi;
function flightVehiclesIn(text) {
  const out = [];
  const s = String(text || "");
  FLIGHT_VEH_RE.lastIndex = 0;
  let m;
  while ((m = FLIGHT_VEH_RE.exec(s))) {
    const k = m[1] ? "B" + m[1] : "S" + m[2];
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

function vehicleKeyFromText(text) {
  if (text == null || String(text).trim() === "") return null; // early: empty
  const ta = firstTestArticle(text);
  if (ta) return ta.key;
  const fv = flightVehiclesIn(text);
  return fv[0] || null;
}

function displayName(keyOrText) {
  const k = String(keyOrText || "");
  if (isTestArticleKey(k)) return "Test tank " + k.slice(3);
  const ta = firstTestArticle(k);
  if (ta) return ta.label;
  if (/^S\d+$/i.test(k)) return "Ship " + k.slice(1);
  if (/^B\d+$/i.test(k)) return "Booster " + k.slice(1);
  return k;
}

// Rewrite "Ship 43.1" / "S43.1" / "Booster 18.1" / bare "43.1" → "Test tank S43.1".
// Idempotent if the name is already "Test tank S43.1".
function rewriteTestTanks(text) {
  const s = String(text || "");
  if (!s) return s;
  return s.replace(DOTTED_RE, (raw, prefix, a, b, idx) => {
    const d = dottedFromMatch(s, { 0: raw, 1: prefix, 2: a, 3: b, index: idx });
    if (!d) return raw;
    const before = s.slice(Math.max(0, idx - 11), idx);
    if (/\btest\s+tank\s+$/i.test(before)) return d.serial; // already labelled
    return d.label;
  });
}

// Scrap / cutting / cryo (and the Massey's "can crusher") of a test article: feed-only, never a phone push.
function isTestArticleFeedOnly(text, vehicleKey) {
  if (!(isTestArticleKey(vehicleKey) || firstTestArticle(text))) return false;
  return /\b(scrap\w*|cut(?:s|ting| in half)?|can crusher|cryo)\b/i.test(String(text || ""));
}

module.exports = {
  testArticlesIn, firstTestArticle, isTestArticleKey, flightVehiclesIn,
  vehicleKeyFromText, displayName, rewriteTestTanks, isTestArticleFeedOnly,
  dottedFromMatch,
};
