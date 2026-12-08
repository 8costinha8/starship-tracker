// 8 Dec 2026: (1) a registry event with display_locked keeps its stored display when the checker re-tags the registry (the 13:35 run had flipped 15 history rows);
// the live registry has them locked. (2) One row per one-off transport step on a fleet Road card: two barge_loaded posts show once (the one naming the barge).
"use strict";
const fs = require("fs"), path = require("path");
const RR = require("../scripts/road-rules.js");
globalThis.RoadRules = RR;
const { appFns } = require("../scripts/app-fns-test-helper.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const evs = [
  { id: "a", type: "cryo_done", text: "Booster 23 completed one extended cryo proof test at Massey's.", at: "2026-10-15T12:00:00Z", display: "history_only", display_locked: true },
  { id: "b", type: "cryo_done", text: "Booster 23 completed a second test at Massey's.", at: "2026-10-16T12:00:00Z", display: "history_only" },
  { id: "c", type: "move", text: "Booster 23 left Mega Bay 1.", at: "2026-10-17T12:00:00Z", display: "history_only", display_locked: true },
];
RR.tagDisplay(evs);
ok(evs[0].display === "history_only" && evs[2].display === "history_only", "locked events keep history_only through tagDisplay (even a location-only move)");
ok(evs[1].display === "card", "an unlocked event is still re-derived from its text (unchanged behaviour)");
const reg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "vehicles.json"), "utf8"));
const bf = Object.values(reg.vehicles).flatMap((v) => (v.events || []).filter((e) => e.backfill && e.display_locked));
ok(bf.length >= 14 && bf.every((e) => e.display === "history_only"), `the 14 backfilled history rows are locked history_only in the live registry (${bf.length})`);
const row = Object.values(reg.vehicles).flatMap((v) => v.events || []).find((e) => e.id === "fv-8d00801834");
ok(row && row.display === "history_only" && row.display_locked === true, "the corrected 4 Dec B24 Gigabay row is locked history_only");
RR.tagDisplay(Object.values(reg.vehicles).flatMap((v) => v.events || []).filter((e) => e.display_locked));
ok(bf.every((e) => e.display === "history_only") && row.display === "history_only", "re-tagging the live registry does not flip them");
appFns(["fleetRoad"], (F) => {
  const mk = (id, text, at, barge) => ({ id, type: "barge_loaded", text, at, date: "7 Dec", src: "@x", url: "https://x.com/x/status/" + id, ...(barge ? { barge } : {}), display: "card", milestone: false });
  const fleet = { vehicles: { B24: { id: "B24", type: "booster", flight: 17, state: "cryo", events: [mk("1", "Booster 24 was loaded onto a barge at the Port of Brownsville.", "2026-12-08T00:14:14Z"), mk("2", "Booster 24 was loaded onto the barge You'll Thank Me Later at the Port of Brownsville.", "2026-12-07T17:48:16Z", "You'll Thank Me Later")] } } };
  const road = { flight: 16, categories: [{ id: "pad", history: [] }] };
  const out = F.fleetRoad(road, fleet, 17), rows = out.categories.find((c) => c.id === "pad").history;
  ok(rows.length === 1 && /You'll Thank Me Later/.test(rows[0].text), `two barge_loaded posts show one row, the one naming the barge (${rows.map((r) => r.text)})`);
  fleet.vehicles.B24.events[1].barge = undefined; fleet.vehicles.B24.events[1].text = "Booster 24 loaded onto a barge.";
  const rows2 = F.fleetRoad(road, fleet, 17).categories.find((c) => c.id === "pad").history;
  ok(rows2.length === 1 && rows2[0].id === "1", "neither names the barge: the newest one is kept");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
});
