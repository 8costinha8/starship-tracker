// Fix 5 (8 Dec 2026): a prep / location move (ringwall, departed MB1, staged in the Ring Yard) is notify_only: it never opens a Static round, never
// becomes the box's status line, never ends in "…". Frozen fixtures: the live road.json as it was at 10:05 UK on 8 Dec, replaying that input.
"use strict";
const fs = require("fs"), path = require("path");
const RR = require("../scripts/review-rules.js"), R = require("../scripts/road-rules.js");
const F = path.join(__dirname, "fixtures", "prep-moves");
const load = () => JSON.parse(fs.readFileSync(path.join(F, "road.json"), "utf8"));
const sources = JSON.parse(fs.readFileSync(path.join(F, "review-sources.json"), "utf8")).sources;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const RING = "Booster 23 placed on transport ringwall at production site.";
for (const t of [RING, "Booster 23 departed MB1.", "Ship 43 staged in the Ring Yard.", "Booster 23 is out of MB1."]) ok(R.classify({ text: t }) === "notify_only", `'${t}' → notify_only (${R.classify({ text: t })})`);
for (const t of ["Booster 23 completed a 33-engine static fire at Pad 2.", "Ship 43 fired all six engines.", "Booster 23 rolled out to Pad 2.", "Ship 43 completed cryo testing."]) ok(R.classify({ text: t }) === "card", `'${t}' stays a card (${R.classify({ text: t })})`);
ok(R.testBoxDisplay("static", RING) === "notify_only", "a new Static row with this text is stored notify_only");
ok(R.latestAllowed("static", "Booster 23 placed on transport…") === false && R.latestAllowed("static", "Booster 23 placed on transport...") === false && R.latestAllowed("static", "Ship 43 fired all six engines.") === true, "a trailing ellipsis is never a box line");
// replay the 10:05 input: the row arrives untagged on the pre-fix road
const road = load(), c = road.categories.find((x) => x.id === "static"), h = c.history.find((x) => x.id === "x-2130240992095744105");
ok(h && c.latest === "Booster 23 placed on transport…", "fixture is the pre-fix state (latest ends in …)");
delete h.display; c.latest = "Ship 43 fired all six engines."; c.log_latest = "Ship 43 static fire done.";
R.tagDisplay(c.history);
ok(h.display === "notify_only", `tagDisplay tags the ringwall row notify_only (${h.display})`);
RR.applyToRoad(road, { sources, extraFeedItems: [], log: () => {} });
const sp = (road.review.pills || []).filter((p) => p.box === "static" && p.vehicleId === "B23");
ok(sp.length === 1 && sp[0].label === "From 26 Nov", `B23 has one pill 'From 26 Nov' (${sp.map((p) => p.label)})`);
ok(!(road.review.pills || []).some((p) => /Round 2 · 8 Dec/.test(p.label || "")), "no 'Round 2 · 8 Dec' pill");
ok(c.history.some((x) => x.id === h.id && x.display === "notify_only"), "the row is kept as history (nothing deleted)");
ok(c.latest === "Ship 43 fired all six engines." && !/…|\.\.\.$/.test(c.latest), `Static latest stays 'Ship 43 fired all six engines.' (${c.latest})`);
// run-twice guard
const once = JSON.stringify(road); RR.applyToRoad(road, { sources, extraFeedItems: [], log: () => {} }); ok(JSON.stringify(road) === once, "second pass changes nothing");
// the live road.json carries the same result
const live = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "road.json"), "utf8")), lc = live.categories.find((x) => x.id === "static");
ok(lc.latest === "Ship 43 fired all six engines." && lc.history.find((x) => x.id === h.id).display === "notify_only", "road.json: Static latest reverted, ringwall row notify_only");
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
