/* Dotted Starship designators (S43.1, B18.1, Ship 43.1, …) are test articles,
   not flight vehicles. Shared by the news/push classifier and check-road scope.
   Only an S/Ship/B/Booster prefix counts — a bare "13.30" / "99.9%" is not a tank.
   Pure, no network. */
"use strict";

// Units after a dotted number (used if a prefixed designator is glued to a unit).
// (?![A-Za-z]) not \b: "%" / " UTC" are non-word, so a trailing \b would miss them.
const UNIT_AFTER = /^(?:km|m|cm|mm|mi|miles?|kg|t|tonnes?|tons?|lb|lbs|%|percent|hours?|hrs?|h|min(?:utes?)?|sec(?:onds?)?|s|days?|ft|in|meters?|metres?|kph|mph|utc)(?![A-Za-z])/i;
// "Flight 12.5", "version 43.1", "Block 3.1" are not vehicle designators (defence in depth).
const FLIGHT_BEFORE = /(?:flight|version|ver\.?|v|block|chapter|episode|rev(?:ision)?)\s*$/i;

// Prefix is required: "Ship 43.1" / "Starship 43.1" / "S43.1" / "Booster 18.1" / "B18.1". No bare \d{2,3}.\d+.
// 5 Dec / Tusk HOLD 18:21 UK: "Starship 43.1" (SpaceX naming) is the same test tank as "Ship 43.1"; it must never alert as a flight vehicle.
const DOTTED_RE = /\b(?:(Starship|Ship|Booster)\s+|(S|B))(\d{2,3})\.(\d+)(?![A-Za-z])/gi;

function isUnitish(text, end) {
  return UNIT_AFTER.test(String(text).slice(end).trimStart());
}
function isFlightish(text, start) {
  return FLIGHT_BEFORE.test(String(text).slice(0, start));
}

// Early-return parser for one dotted token at `m` (a match on DOTTED_RE).
// Returns null when the match has no prefix, is a flight/version decimal, or is a measurement.
function dottedFromMatch(text, m) {
  if (!m) return null; // early: no match
  const prefix = String(m[1] || m[2] || "").toUpperCase();
  if (!prefix) return null; // early: bare decimal, not a test article
  if (isFlightish(text, m.index)) return null; // e.g. Flight 12.5
  if (isUnitish(text, m.index + m[0].length)) return null; // e.g. S43.1 km
  const num = `${m[3]}.${m[4]}`;
  let kind, serial;
  if (prefix === "STARSHIP" || prefix === "SHIP" || prefix === "S") { kind = "S"; serial = "S" + num; }
  else if (prefix === "BOOSTER" || prefix === "B") { kind = "B"; serial = "B" + num; }
  else return null;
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
  const fv = flightVehiclesIn(text);
  if (fv.length) return fv[0]; // an undotted flight vehicle wins over a test article in the same text
  const ta = firstTestArticle(text);
  if (ta) return ta.key;
  return null;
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

// Rewrite "Ship 43.1" / "S43.1" / "Booster 18.1" → "Test tank S43.1".
// Idempotent if the name is already "Test tank S43.1". Bare decimals are left alone.
function rewriteTestTanks(text) {
  const s = String(text || "");
  if (!s) return s; // early: empty
  return s.replace(DOTTED_RE, (raw, g1, g2, a, b, idx) => {
    const d = dottedFromMatch(s, { 0: raw, 1: g1, 2: g2, 3: a, 4: b, index: idx });
    if (!d) return raw;
    const before = s.slice(Math.max(0, idx - 11), idx);
    if (/\btest\s+tank\s+$/i.test(before)) return d.serial; // already labelled
    return d.label;
  });
}

// Blank out prefixed dotted designators (S43.1 / Ship 43.1 / B18.1 / Booster 18.1) so a vehicle-name regex
// that runs on the result can never read a test tank as the flight vehicle S43 / B18 ("S43.1" has a word
// boundary at the dot, so a plain /\bS(\d{2,3})\b/ matches S43). Everything else is returned unchanged.
// Use this in every code path that PERSISTS a vehicle id (vehicles.json events, road.json journeys, ...).
function stripTestArticles(text) {
  const s = String(text == null ? "" : text);
  if (!s) return s; // early: empty
  return s.replace(DOTTED_RE, (raw, g1, g2, a, b, idx) => (dottedFromMatch(s, { 0: raw, 1: g1, 2: g2, 3: a, 4: b, index: idx }) ? " " : raw));
}

// Scrap / cutting / cryo (and the Massey's "can crusher") of a test article: feed-only, never a phone push.
function isTestArticleFeedOnly(text, vehicleKey) {
  if (!(isTestArticleKey(vehicleKey) || firstTestArticle(text))) return false; // early: empty / non-TA
  if (flightVehiclesIn(text).length) return false; // never demote a real flight vehicle in the same text
  return /\b(scrap\w*|cut(?:s|ting| in half)?|can crusher|cryo)\b/i.test(String(text || ""));
}

module.exports = {
  testArticlesIn, firstTestArticle, isTestArticleKey, flightVehiclesIn,
  vehicleKeyFromText, displayName, rewriteTestTanks, isTestArticleFeedOnly, stripTestArticles,
  dottedFromMatch, DOTTED_RE,
};
