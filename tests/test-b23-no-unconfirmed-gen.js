/* 6 Dec (Bernardo, call via Cypher): the Booster 23 cryo card's "(unconfirmed)" bracket looks bad to users. The line is
   generated (review-rules pill + road-rules shortStatusText), so the fix holds automatically with no manual upkeep:
   "Booster 23's second visit to Massey's showed no visible testing." Frozen fixtures only. node tests/test-b23-no-unconfirmed.js */
"use strict";
const fs = require("fs"), path = require("path");
const S = (f) => require(path.join(__dirname, "..", "scripts", f));
const RoadRules = S("road-rules.js"); globalThis.RoadRules = RoadRules;
const RR = S("review-rules.js");
let n = 0, fails = 0;
function check(ok, msg) { n++; if (ok) console.log("✅ " + msg); else { fails++; console.log("❌ " + msg); } }
const FX = path.join(__dirname, "fixtures", "static-fires-card");
const load = (f) => JSON.parse(fs.readFileSync(path.join(FX, f), "utf8"));
const road = load("road-live-1397231.json"), src = load("review-sources-1397231.json");
const WANT = "Booster 23's second visit to Massey's showed no visible testing.";
const before = (road.review.pills || []).find((p) => p.vehicleId === "B23" && p.box === "cryo" && /no visible testing/.test(p.text || ""));
check(before && /\(unconfirmed\)/.test(before.text), "fixture (live 5 Dec) stored the bracketed line: " + (before && before.text));
check(RoadRules.shortStatusText(before.text, "Booster 23") === WANT, "render: a stored '(unconfirmed)' line shows without the bracket (Page 1 pill path)");
check(RoadRules.shortStatusText("Second visit to Massey's. No visible testing; the purpose is unconfirmed.", "Booster 23") === WANT, "render: the long source wording shortens to the same plain line");
RR.applyToRoad(road, { sources: src.sources || src, log: () => {} });
const p = road.review.pills.filter((x) => x.vehicleId === "B23" && x.box === "cryo" && /no visible testing/.test(x.text || ""));
check(p.length === 1 && p[0].text === WANT, "generator: the B23 round-2 pill reads '" + WANT + "' (got " + JSON.stringify(p.map((x) => x.text)) + ")");
const all = JSON.stringify(road.review);
check(!/had no visible testing \(unconfirmed\)/.test(all), "no '(unconfirmed)' visible-testing line anywhere in the regenerated review layer");
console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
