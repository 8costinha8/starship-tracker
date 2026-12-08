/* 6 Dec (Bernardo, call via Cypher): the Booster 23 cryo card's "(unconfirmed)" bracket looks bad to users. Display-only
   (app.js friendlyUnconfirmed, on the Page 1 pill and the Page 2 headline): "…second visit to Massey's showed no visible
   testing." It reads whatever line is stored, so it needs no manual upkeep. Frozen fixture (tests/fixtures/b23-unconfirmed = live road.json at 4f8061a,
   6 Dec). node tests/test-b23-no-unconfirmed.js */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const S = (f) => require(path.join(ROOT, "scripts", f));
globalThis.RoadRules = S("road-rules.js");
for (const [g, f] of [["RoadMoveRoute", "move-route.js"], ["RoadCleanup", "cleanup.js"], ["RoadPick", "road-pick.js"], ["RoadFlightLog", "flightlog.js"]]) { try { globalThis[g] = S(f); } catch (e) { /* optional */ } }
const { appFns } = S("app-fns-test-helper.js");
let n = 0, fails = 0;
function check(ok, msg) { n++; if (ok) console.log("✅ " + msg); else { fails++; console.log("❌ " + msg); } }
const app = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const road = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "b23-unconfirmed", "road-live-4f8061a.json"), "utf8"));
const stored = (road.review.pills || []).find((p) => p.cardId === "rtf-cryo-B23" && /no visible testing/.test(p.text || ""));
check(stored && /\(unconfirmed\)/.test(stored.text), "frozen fixture stores the bracketed B23 line: " + (stored && stored.text));
const R = appFns(["rtfCards", "friendlyUnconfirmed"], (F) => {
  const c = F.rtfCards(road).find((x) => x && x.id === "rtf-cryo-B23");
  return { a: F.friendlyUnconfirmed("Booster 23's second visit to Massey's had no visible testing (unconfirmed)."),
    b: F.friendlyUnconfirmed("Ship 43 completed two cryo proof tests at Massey's."), head: String((c && c.h && (c.h.card_text || c.h.text)) || "") };
});
check(R.a === "Booster 23's second visit to Massey's showed no visible testing.", "friendlyUnconfirmed rewrites the line");
check(R.b === "Ship 43 completed two cryo proof tests at Massey's.", "other lines are untouched");
// 8 Dec (SPEC R5/D6): a non-event never leads, so the B23 cryo card leads with the 15 Oct completion (still no bracket)
check(R.head === "Booster 23 completed one extended cryo proof test at Massey's." && !/[()]/.test(R.head), "Page 2 B23 cryo headline has no bracket and is not a non-event (got " + R.head + ")");
check(/className="rev-pill-text">\{(?:plainText\()?friendlyUnconfirmed\(pillText2?\)\)?\}/.test(app), "Page 1 review pill text goes through friendlyUnconfirmed");
console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
