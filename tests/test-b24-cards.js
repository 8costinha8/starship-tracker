// SPEC D1 + D2 (8 Dec 2026): the F17 Pad and Raptor cards for Booster 24, rendered with app.js's own upcomingFlight from the registry.
"use strict";
const fs = require("fs"), path = require("path");
globalThis.RoadRules = require("../scripts/road-rules.js");
const { appFns } = require("../scripts/app-fns-test-helper.js");
const R = path.join(__dirname, "..");
const road = JSON.parse(fs.readFileSync(path.join(R, "road.json"), "utf8")), fleet = JSON.parse(fs.readFileSync(path.join(R, "data", "vehicles.json"), "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
appFns(["upcomingFlight"], (F) => {
  const u = F.upcomingFlight(road, 17, fleet), by = Object.fromEntries(u.posts.map((p) => [p.id, p]));
  const lead = (id) => by[id] && (by[id].h.card_text || by[id].h.text), rows = (id) => ((by[id] && by[id].h.updates) || []).map((x) => x.text);
  ok(lead("rtf-pad-B24") === "Booster 24 is shipping to Florida on the barge You'll Thank Me Later.", `D1 lead: ${lead("rtf-pad-B24")}`);
  ok(JSON.stringify(rows("rtf-pad-B24")) === JSON.stringify(["Booster 24 was loaded onto the barge You'll Thank Me Later at the Port of Brownsville.", "Booster 24 positioned horizontally in the Starbase Gigabay, in preparation for its transport to Florida."]), `D1 rows: ${JSON.stringify(rows("rtf-pad-B24"))}`);
  ok(!rows("rtf-pad-B24").some((t) => /rolled out/.test(t)), "D1: the 4 Dec 'rolled out' row is gone");
  ok(by["rtf-pad-B24"].h.rtf_pic && by["rtf-pad-B24"].h.rtf_pic.id === "fv-7aaea4a524", "D1: the photo is unchanged (still the 5 Dec SpaceX caption photo)");
  ok(lead("rtf-raptor-B24") === "Booster 24 is shipping without its 33 Raptors, to be installed in Florida after its first tests at Pad 39A." && !by["rtf-raptor-B24"].done, `D2 lead: ${lead("rtf-raptor-B24")}`);
  ok(by["rtf-raptor-B24"].stmtSt && by["rtf-raptor-B24"].stmtSt.text === "Not yet", "D2 pill: Not yet");
  const ev = fleet.vehicles.B24.events.find((e) => e.type === "raptors_pending");
  ok(ev && ev.url === "https://x.com/SpaceX/status/2130051577142538496" && /without its 33 Raptor 3 engines/.test(ev.source_note) && ev.milestone === false, "D2: sourced to the SpaceX post, the spacex.com sentence is quoted word for word, not a milestone");
  ok(!by["rtf-cryo-B24"] || by["rtf-cryo-B24"].done, "B24 cryo card stays Complete");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
});
