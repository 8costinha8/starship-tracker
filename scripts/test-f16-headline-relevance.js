#!/usr/bin/env node
/* 29 Nov 2026. Bernardo (29 Nov 10:22 UK):
   "Yes I want those changes and about the text on the cards from page2 the reasoning and the rule
   I want to create is that the latest update being just returned to mega at make so the card text
   on the main card at the top is nothing relevant to the cryo, how can we fix this? So the text at
   the top always stays relevant?"
   Page 2 main text matches the newest Page 1 review pill for that card (not categories[].latest,
   e.g. "Both vehicles done."). Raptor "since" date = last back at Mega Bay from the latest cryo
   (B23 = 30 Oct, not 18 Oct; S43 stays 26 Oct). Offline, frozen fixture (prod main 90ab59d,
   road.json updated 29 Nov 06:00 UK) + recorded f16-review sources. Never reads live mutating
   data for exact counts. Writes nothing. node scripts/test-f16-headline-relevance.js */
"use strict";
const fs = require("fs"), path = require("path");
const RR = require("./review-rules.js");
const RoadRules = require("./road-rules.js");
globalThis.RoadRules = RoadRules;
try { globalThis.RoadMoveRoute = require("./move-route.js"); } catch (e) { /* optional */ }
const { appFns } = require("./app-fns-test-helper.js");
const ROOT = path.join(__dirname, "..");
const FIX = path.join(ROOT, "tests/fixtures/f16-headline-relevance/road-live-90ab59d.json");
const fix = JSON.parse(fs.readFileSync(FIX, "utf8"));
const sources = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/f16-review/f16-sources.json"), "utf8"));
const lox = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/f16-review/f16-lox-feed-item.json"), "utf8"));
const extra = lox.feed_item ? [lox.feed_item] : [lox];
const liveForApply = structuredClone(fix);
for (const f of liveForApply.feed_items || []) delete f.card_hide;
const applied = RR.applyToRoad(liveForApply, { sources, extraFeedItems: extra, log: () => {} });

let fails = 0, n = 0;
const check = (ok, m) => { n++; console.log((ok ? "ok   " : "FAIL ") + m); if (!ok) fails++; };

const S43_PILL = "Ship 43 completed two cryo proof tests at Massey's.";
const S43_MOVE = "Ship 43 is at Mega Bay 2.";
const BOX_LINE = "Both vehicles done.";

function cardsOf(road, flight) {
  const f = (typeof flight === "number") ? A.roadForFlight(road, flight) : road;
  return A.rtfCards(f).filter((c) => c && !c.empty && c.h);
}
function byId(cards, id) { return cards.find((c) => (c.h && c.h.id) === id || c.id === id); }
function headOf(c) { return String((c && c.h && (c.h.card_text || c.h.text)) || ""); }
function dateOf(c) { return A.cardDate(c.h); }
function earlierOf(c) { return ((c && c.h && c.h.updates) || []).map((u) => String(u.card_text || u.text || "")); }

let A;
appFns(["rtfCards", "cardDate", "roadForFlight", "rtfRowText", "urlOf", "rtfViewUrl", "rtfLinkText", "vehiclesForFlight"], (fns) => {
  const cs = fns.rtfCards(fns.roadForFlight(applied.road, 16));
  for (const c of cs) if (c && c.h) fns.cardDate(c.h);
  A = fns; return true;
});
check(!!A && typeof A.rtfCards === "function", "loaded rtfCards / cardDate / roadForFlight from app.js");

const cards = cardsOf(applied.road, 16);
const s43c = byId(cards, "rtf-cryo-S43");
const b23c = byId(cards, "rtf-cryo-B23");
const s43r = byId(cards, "rtf-raptor-S43");
const b23r = byId(cards, "rtf-raptor-B23");
const stat = byId(cards, "rtf-static-B23");
const padS = byId(cards, "rtf-pad-S43");
const padP = byId(cards, "rtf-pad-pad");

// ---------- 1. S43 cryo top text equals its Page 1 pill, not the Mega Bay return ----------
const s43Pill = RoadRules.newestPillForCard(applied.pills, "rtf-cryo-S43", 16)
  || applied.pills.find((p) => p.cardId === "rtf-cryo-S43");
check(s43Pill && s43Pill.text === S43_PILL, "S43 cryo Page 1 pill is the short Flight 17-style Massey's summary (return stays in Earlier)");
check(headOf(s43c) === S43_PILL,
  "S43 cryo Page 2 top text equals its Page 1 pill (got " + headOf(s43c).slice(0, 80) + ")");
check(headOf(s43c) !== S43_MOVE && !/overnight roll from Massey's/.test(headOf(s43c)),
  "S43 cryo Page 2 top is not \"Back inside Mega Bay 2 after an overnight roll from Massey's.\"");
check(dateOf(s43c) === "22–26 Oct", "S43 cryo date line is the pill span 22–26 Oct (got " + dateOf(s43c) + ")");
check(!earlierOf(s43c).some((t) => t === S43_PILL) && !earlierOf(s43c).some((t) => /Cryo proof testing completed at Massey's/.test(t)),
  "S43 cryo: the pill claim (and the 23 Oct \"Cryo proof testing completed…\" beat) does not also appear in Earlier updates");
check(!earlierOf(s43c).some((t) => t === S43_MOVE),
  "S43 cryo: 6 Dec 19:28 (Bernardo: location-only moves never appear as card updates): the demoted return \"Ship 43 is at Mega Bay 2.\" is notify_only: kept in the data, no longer an Earlier row");
check(earlierOf(s43c).length === 0, "S43 cryo has 0 Earlier rows, its only rows were location moves (got " + earlierOf(s43c).length + ": " + earlierOf(s43c).map((t) => t.slice(0, 40)).join(" | ") + ")");
check(!cards.some((c) => headOf(c) === BOX_LINE) && !/Both vehicles done/.test(cards.map(headOf).join("\n")),
  "Page 2 never uses the category box line \"Both vehicles done.\"");

// ---------- 2. Raptor "since" date: last back at Mega Bay from latest cryo ----------
const b23RapPill = applied.pills.find((p) => p.vehicleId === "B23" && p.box === "raptor");
const s43RapPill = applied.pills.find((p) => p.vehicleId === "S43" && p.box === "raptor");
check(b23RapPill && /From 30 Oct/.test(b23RapPill.label) && /since 30 Oct/.test(b23RapPill.text) && !/18 Oct/.test(b23RapPill.label + b23RapPill.text),
  "B23 raptor Page 1 pill is \"since 30 Oct\", not 18 Oct (got " + (b23RapPill && b23RapPill.label + " | " + b23RapPill.text) + ")");
check(/since 30 Oct/.test(headOf(b23r)) && !/since 18 Oct/.test(headOf(b23r)) && /30 Oct/.test(dateOf(b23r)) && !/18 Oct/.test(dateOf(b23r)),
  "B23 raptor Page 2 text and date use since 30 Oct, not 18 Oct (got " + dateOf(b23r) + " | " + headOf(b23r) + ")");
check(headOf(b23r) === b23RapPill.text, "B23 raptor Page 2 text matches its Page 1 pill");
check(s43RapPill && /From 26 Oct/.test(s43RapPill.label) && /since 26 Oct/.test(s43RapPill.text),
  "S43 raptor Page 1 pill stays 26 Oct (already after its latest cryo) (got " + (s43RapPill && s43RapPill.label + " | " + s43RapPill.text) + ")");
check(/since 26 Oct/.test(headOf(s43r)) && /26 Oct/.test(dateOf(s43r)),
  "S43 raptor Page 2 stays 26 Oct (got " + dateOf(s43r) + " | " + headOf(s43r) + ")");
check(RR.lastCryoReturnDate, "lastCryoReturnDate is exported");
const dB23 = RR.lastCryoReturnDate ? "helpers-exported" : "";
void dB23;

// If a vehicle is currently away at Massey's, do not keep saying installation is under way from the old date.
{
  const awayCryo = [{ items: [
    { kind: "pre_move", date: { iso: "2026-10-28" }, group: [] },
    { kind: "arrive", date: { iso: "2026-10-28" }, group: [] }
  ], vehicle: "B23" }];
  const backCryo = [{ items: [
    { kind: "pre_move", date: { iso: "2026-10-28" }, group: [] },
    { kind: "no_visible", date: { iso: "2026-10-30" }, group: [] }
  ], vehicle: "B23" }];
  const raptor = [{ items: [
    { kind: "return_engines", date: { iso: "2026-10-18" }, group: [{ text: "Returned to Mega Bay 1 from cryo testing for engine installation.", kindEvent: "return_engines" }] }
  ], vehicle: "B23" }];
  check(RR.isAwayAtMasseys(awayCryo, raptor) === true, "a rollout to Massey's with no later return = currently away at Massey's");
  check(RR.isAwayAtMasseys(backCryo, raptor) === false, "a 30 Oct return from Massey's = back at Mega Bay, not away");
  check(RR.lastCryoReturnDate(backCryo, raptor).iso === "2026-10-30", "lastCryoReturnDate is the 30 Oct Massey's return, not the 18 Oct first install start");
  check(RR.lastCryoReturnDate(awayCryo, raptor).iso === "2026-10-18", "if still away, the last return on record is the earlier 18 Oct engine return (pill is still suppressed)");
  const awayRoad = structuredClone(fix);
  const dropRet = (t) => /Left Massey's for Mega Bay 1/.test(String(t || ""));
  for (const c of awayRoad.categories || []) {
    c.history = (c.history || []).filter((h) => !dropRet(h.text || h.card_text));
    for (const h of c.history) h.updates = (h.updates || []).filter((u) => !dropRet(u.text || u.card_text));
  }
  awayRoad.feed_items = (awayRoad.feed_items || []).filter((f) => !dropRet(f.body || f.text));
  delete awayRoad.review;
  const awayOut = RR.applyToRoad(awayRoad, { sources: [], extraFeedItems: [], log: () => {} });
  const awayPill = (awayOut.pills || []).find((p) => p.vehicleId === "B23" && p.box === "raptor");
  check(!awayPill || !/under way since/i.test(awayPill.text || ""),
    "away at Massey's: no B23 raptor pill says installation is under way from the old date (got " + (awayPill && awayPill.text) + ")");
}

// ---------- 3. Guards: Pad S43, static B23, Launch pad stay unchanged ----------
const baseCards = cardsOf(fix, 16); // original committed pills/headlines (before applyToRoad)
const bPadS = byId(baseCards, "rtf-pad-S43"), bStat = byId(baseCards, "rtf-static-B23"), bPadP = byId(baseCards, "rtf-pad-pad");
check(headOf(padS) === "Ship 43 lifted on the chopsticks at Pad 2.",
  "Pad · Ship 43 keeps the current headline (pill is single-source / PENDING Bernardo) (got " + headOf(padS) + ")");
check(dateOf(padS) === dateOf(bPadS) && earlierOf(padS).length === 1,
  "Pad · Ship 43 date unchanged and 1 Earlier row (8 Dec D10: the three chopstick-lift rows are one lift; the 4 location moves are hidden) (date " + dateOf(padS) + ", rows " + earlierOf(padS).length + ")");
check(headOf(stat) === headOf(bStat) && dateOf(stat) === dateOf(bStat),
  "Static · B23 wording and date stay unchanged (got " + dateOf(stat) + " | " + headOf(stat) + ")");
check(headOf(padP) === "Pad 2 work has resumed." && dateOf(padP) === dateOf(bPadP),
  "Pad · Launch pad stays unchanged (got " + dateOf(padP) + " | " + headOf(padP) + ")");

// No-pill cards: keep today's headline, unless that headline is only an off-category move and a last relevant line exists
{
  const noPills = structuredClone(fix);
  if (noPills.review) noPills.review.pills = [];
  const np = cardsOf(noPills, 16);
  const npS43 = byId(np, "rtf-cryo-S43");
  check(headOf(npS43) !== S43_MOVE && /cryo proof test/i.test(headOf(npS43)),
    "no-pill S43 cryo: off-category Mega Bay return does not lead; last relevant cryo line is kept (got " + headOf(npS43).slice(0, 80) + ")");
  const npStat = byId(np, "rtf-static-B23");
  check(headOf(npStat) === headOf(bStat), "no-pill static B23 (already a relevant line) stays unchanged");
}

// ---------- 4. Newer data on the frozen fixture is not lost after applyToRoad + rtfCards ----------
{
  const blob = JSON.stringify({
    categories: applied.road.categories, pills: applied.pills, beats: applied.beats,
    cards: cards.map((c) => ({ id: c.h.id, text: headOf(c), url: c.h.url, updates: c.h.updates, covered: c.h.covered }))
  });
  let missing = 0;
  for (const c of fix.categories || []) for (const h of c.history || []) {
    if (!h || h.kind === "check") continue;
    const kept = (h.id && blob.includes(h.id)) || (h.url && blob.includes(h.url));
    if (!kept) { missing++; check(false, "history " + h.id + " (" + c.id + " " + (h.date || h.at) + ") still represented after review + rtfCards"); }
  }
  check(missing === 0, "every frozen-fixture history row is still represented after applyToRoad + rtfCards");
}

// ---------- 5. Asset presence: photo kept on every changed card (text-only; Bernardo still picks photos) ----------
for (const [c, label] of [[s43c, "S43 cryo"], [b23c, "B23 cryo"], [s43r, "S43 raptor"], [b23r, "B23 raptor"]]) {
  const mo = c && c.h && c.h.media_override;
  check(!!(mo && mo.image), label + " keeps a photo (media_override.image)");
}
check(s43r.h.media_override.default_photo || /raptor-default/.test(s43r.h.media_override.image || ""),
  "S43 raptor still uses the default raptor photo (text-only change)");
check(b23r.h.media_override.default_photo || /raptor-default/.test(b23r.h.media_override.image || ""),
  "B23 raptor still uses the default raptor photo (text-only change)");
const baseS43c = byId(baseCards, "rtf-cryo-S43");
check(baseS43c && s43c.h.media_override.image === baseS43c.h.media_override.image,
  "S43 cryo photo URL is unchanged from the pre-headline-swap card");

// ---------- 6. Rule is by data, not by flight: the same applied road shifted to Flight 17 (S44 / B24) ----------
{
  const r = JSON.parse(JSON.stringify(applied.road).replace(/\b(Ship|S)(\s?)43\b/g, "$1$244").replace(/\b(Booster|B)(\s?)23\b/g, "$1$224"));
  r.flight = 17; r.vehicles = ["B24", "S44"]; r.hardware_flights = { B24: 17, S44: 17 };
  for (const c of r.categories || []) for (const h of c.history || []) if (h.flight === 16) h.flight = 17;
  if (r.review) {
    for (const p of r.review.pills || []) { if (p.flight === 16) p.flight = 17; }
    for (const b of r.review.beats || []) { if (b.flight === 16) b.flight = 17; }
  }
  const sc = cardsOf(r, 17);
  const s44 = byId(sc, "rtf-cryo-S44"), b24r = byId(sc, "rtf-raptor-B24"), pS44 = byId(sc, "rtf-pad-S44");
  check(headOf(s44) === S43_PILL.replace(/Ship 43/g, "Ship 44").replace(/23 Oct/, "23 Oct") && !/overnight roll/.test(headOf(s44)),
    "shifted Flight 17: S44 cryo top text is the pill, not the Mega Bay return (got " + headOf(s44).slice(0, 80) + ")");
  check(/since 30 Oct/.test(headOf(b24r)) && !/since 18 Oct/.test(headOf(b24r)),
    "shifted Flight 17: B24 raptor uses since 30 Oct, not 18 Oct (got " + headOf(b24r) + ")");
  check(headOf(pS44) === "Ship 44 lifted on the chopsticks at Pad 2.",
    "shifted Flight 17: Pad · Ship 44 stays the current (PENDING) headline (got " + headOf(pS44) + ")");
  check(dateOf(s44) === "22–26 Oct", "shifted Flight 17: S44 cryo date span is 22–26 Oct (got " + dateOf(s44) + ")");
}

if (fails) { console.error("\n" + fails + " failure(s) in " + n + " checks"); process.exit(1); }
console.log("\nAll " + n + " F16 headline-relevance checks passed on the frozen 90ab59d fixture.");
