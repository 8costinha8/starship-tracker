/* 6 Dec (Tusk, static-fires-card preview): a headline/pill whose date line is "From <date>" never repeats that date
   in its text, and Raptor · Ship 43 stays exactly as live while S43 is at Massey's for static fire.
   Frozen fixtures only (tests/fixtures/static-fires-card, live road.json at 1397231). Offline, never a push.
   node tests/test-from-date-no-repeat.js */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const S = (f) => require(path.join(ROOT, "scripts", f));
const FX = path.join(__dirname, "fixtures", "static-fires-card");
const load = (f) => JSON.parse(fs.readFileSync(path.join(FX, f), "utf8"));
const RoadRules = S("road-rules.js"); globalThis.RoadRules = RoadRules;
const MoveRoute = S("move-route.js"); globalThis.RoadMoveRoute = MoveRoute;
for (const [g, f] of [["RoadCleanup", "cleanup.js"], ["RoadPick", "road-pick.js"], ["RoadFlightLog", "flightlog.js"]]) { try { globalThis[g] = S(f); } catch (e) { /* optional */ } }
const RR = S("review-rules.js"), SC = S("same-claim.js");
const { appFns } = S("app-fns-test-helper.js");
let n = 0, fails = 0;
function check(ok, msg) { n++; if (ok) console.log("✅ " + msg); else { fails++; console.log("❌ " + msg); } }
const SOURCES = load("review-sources-1397231.json"), SRC = SOURCES.sources || SOURCES, CACHE = load("same-event-cache-1397231.json");
const fresh = () => load("road-live-1397231.json");
const cat = (r, id) => r.categories.find((c) => c.id === id);
const LIVE_S43_RAPTOR = "Due to receive all six Raptor 3 engines at Mega Bay 2.";

// 1. the helper (general rule)
const N = RoadRules.noRepeatFromDate;
check(typeof N === "function", "RoadRules.noRepeatFromDate exists");
check(N("From 26 Oct", "Engine installation under way since 26 Oct.") === "Engine installation under way since 26 Oct.", "From 26 Oct: 'since 26 Oct' stays (the live wording; 6 Dec fix-forward 3)");
check(N("From 30 Oct", "Engine installation under way since 30 Oct.") === "Engine installation under way since 30 Oct.", "From 30 Oct: 'since 30 Oct' stays (the live wording)");
check(N("From 30 Oct", "Work under way, on 30 Oct.") === "Work under way.", "From 30 Oct: 'on 30 Oct' is still dropped");
check(N("From 3 Nov", "Work under way since 30 Oct.") === "Work under way since 30 Oct.", "a different date is kept");
check(N("Round 1 · 26 Oct", "Due since 26 Oct.") === "Due since 26 Oct.", "no 'From' prefix: text untouched");
check(N("From 26 Oct", "Work (on 26 Oct) continues.") === "Work continues.", "bracketed repeat dropped too");
check(N("From 26 Oct", "since 26 Oct") === "since 26 Oct", "never empties the text");

// 2. the generator no longer writes a repeated date
const road = fresh();
RR.applyToRoad(road, { sources: SRC, log: () => {} });
for (const p of road.review.pills) {
  const m = String(p.label || "").match(/From\s+(\d{1,2} [A-Z][a-z]{2})/);
  if (m) check(!new RegExp("\\b(?:from|on)\\s+" + m[1].replace(" ", "\\s+"), "i").test(String(p.text || "")), "pill " + p.id + " (" + p.label + ") has no from/on repeat of its date: " + p.text);
}
// 3. Raptor · Ship 43 stays exactly as live (S43 is at Massey's for static fire) before AND after the same-claim collapse
const s43 = (r) => r.review.pills.filter((p) => p.vehicleId === "S43" && p.box === "raptor");
// 8 Dec (SPEC R4/D4, Bernardo-approved): the S43 Raptor pill is the implied-complete row ("confirmed by its static fire"), no longer the 26 Oct "due to receive" line; it must stay that way before AND after the collapse
const NOW_S43_RAPTOR = "Ship 43 has all six Raptors installed, confirmed by its static fire.";
check(s43(road).length === 1 && s43(road)[0].text === NOW_S43_RAPTOR && s43(road)[0].label === "5 Dec",
  "S43 raptor pill: 5 Dec | " + NOW_S43_RAPTOR + " (got " + JSON.stringify(s43(road).map((p) => p.label + " | " + p.text)) + ")");
{
  const r2 = fresh(), cryo = cat(r2, "cryo"), st = cat(r2, "static");
  const RID = "review-2128742888226103468", row = cryo.history.find((h) => h.id === RID);
  RR.applyToRoad(r2, { sources: SRC, log: () => {} });
  cryo.history = cryo.history.filter((h) => h.id !== RID);
  st.history.push({ ...row, stage: "static", refiled_from: "cryo" });
  SC.collapseSameEvent(r2, CACHE);
  // the next checker run regenerates the review layer from the collapsed data: still as live
  RR.applyToRoad(r2, { sources: SRC, log: () => {} });
  check(s43(r2).length === 1 && s43(r2)[0].text === NOW_S43_RAPTOR, "after the collapse + a re-run, S43 raptor pill is unchanged (got " + JSON.stringify(s43(r2).map((p) => p.label + " | " + p.text)) + ")");
}
// 4. render-side guard: a stored pill that still repeats the date renders without the repeat (Page 2 headline)
appFns(["rtfCards"], (F) => {
  const r = fresh();
  const p = (r.review.pills || []).find((x) => x.cardId === "rtf-raptor-B23");
  check(p && /since 30 Oct/.test(p.text), "fixture B23 pill still stores the old repeated text (" + (p && p.text) + ")");
  const c = F.rtfCards(r).find((x) => x && x.id === "rtf-raptor-B23");
  const head = String((c && c.h && (c.h.card_text || c.h.text)) || ""), span = String((c && c.h && c.h.date_span) || "");
  check(/^From 30 Oct/.test(span) && head === "Engine installation under way since 30 Oct.", "B23 Page 2 headline: From 30 Oct | Engine installation under way since 30 Oct. (got " + span + " | " + head + ")");
  return true;
});
// Page 1 pill render path uses the same helper
check(/noRepeatFromDate\(p\.label, pillText\)/.test(fs.readFileSync(path.join(ROOT, "app.js"), "utf8")), "Page 1 review pill text goes through noRepeatFromDate");
console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
