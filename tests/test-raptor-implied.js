// 8 Dec 2026 (Bernardo, Raptor · Ship 43): a confirmed static fire implies the Raptors are installed. The Raptor card then leads with
// "Ship 43 has all six Raptors installed, confirmed by its static fires." and is Complete. Never from transport / moves; never backwards.
// Frozen fixtures only (prep-moves/road.json = live road.json at 10:05 UK 8 Dec, + review-sources). Run-twice guard included.
"use strict";
const fs = require("fs"), path = require("path");
const RR = require("../scripts/review-rules.js");
const F = path.join(__dirname, "fixtures", "prep-moves");
const load = () => JSON.parse(fs.readFileSync(path.join(F, "road.json"), "utf8"));
const sources = JSON.parse(fs.readFileSync(path.join(F, "review-sources.json"), "utf8")).sources;
const run = (r) => { RR.applyToRoad(r, { sources, extraFeedItems: [], log: () => {} }); return r; };
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const LINE = "Ship 43 has all six Raptors installed, confirmed by its static fires.";
const road = run(load());
const beat = (road.review.beats || []).find((b) => b.id === "beat-implied-S43");
ok(beat && beat.text === LINE && beat.complete === true && beat.date === "5 Dec", `S43 Raptor beat leads with the implied line, complete (${beat && beat.text})`);
const pill = (road.review.pills || []).find((p) => p.box === "raptor" && p.vehicleId === "S43");
ok(pill && pill.text === LINE && pill.label === "5 Dec", `S43 Raptor pill (${pill && pill.label} · ${pill && pill.text})`);
const cat = road.categories.find((c) => c.id === "raptor"), row = cat.history.find((h) => h.id === "raptor-implied-S43");
ok(row && row.complete === true && row.implied_by === "static_fire" && row.at === "2026-12-05T00:12:41.000Z", "history row dated from the first confirmed static fire (5 Dec 00:12), no invented date");
ok(road.milestones.S43.static_fire.dates[0] === "2026-12-05T00:12:41.000Z" || Date.parse(road.milestones.S43.static_fire.dates[0]) === Date.parse("2026-12-05T00:12:41.000Z"), "evidence = the first static fire in road.milestones");
// older lines stay as rows
ok(JSON.stringify(road).includes("due to receive all six Raptor"), "the 26 Oct 'due to receive' line is kept (as an earlier row)");
// B23 has no static fire yet, but it HEADS to one (placed on its transport ringwall for it): Raptors in, worded without "confirmed by"
const b23 = (road.review.beats || []).find((b) => b.id === "beat-implied-B23");
ok(b23 && b23.text === "Booster 23 has all 33 Raptors installed." && b23.complete === true && b23.date === "8 Dec", `B23 heading to static fire → ${b23 && b23.text}`);
// a vehicle that only moves / ships (B24: Gigabay, port, barge) is NOT marked installed: it ships without its Raptors
const r4 = load(); r4.vehicles = ["B24", "S44"]; r4.hardware_flights = { B24: 16, S44: 16 };
const sf = r4.categories.find((c) => c.id === "static"); sf.history = [{ id: "t1", date: "7 Dec", at: "2026-12-07T17:48:00.000Z", text: "Booster 24 is inside You'll Thank Me Later.", hardware: "B24", stage: "static", flight: 16 }, { id: "t2", date: "8 Dec", at: "2026-12-08T02:37:00.000Z", text: "Booster 24 departed Brownsville en route to Cape Canaveral.", hardware: "B24", stage: "static", flight: 16 }];
r4.milestones = {}; run(r4);
ok(!(r4.review.beats || []).some((b) => b.id === "beat-implied-B24") && !r4.categories.find((c) => c.id === "raptor").history.some((h) => h.id === "raptor-implied-B24"), "B24 (barge / transport only) is not marked installed");
// run-twice guard: a second pass changes nothing
const once = JSON.stringify(road); run(road); ok(JSON.stringify(road) === once, "run twice: identical");
// no revert: a later transport / move row after the static fire cannot undo it
const r2 = load(); const st = r2.categories.find((c) => c.id === "static"); st.history.unshift({ id: "late-move", date: "7 Dec", at: "2026-12-07T04:00:00.000Z", text: "Ship 43 heads back to the production site.", hardware: "S43", stage: "static", flight: 16 });
run(r2); ok((r2.review.beats || []).some((b) => b.id === "beat-implied-S43" && b.complete), "a later move does not revert the Complete Raptor card");
// engines removed after the static fire reopen it (never wrongly Complete)
const r3 = load(); r3.categories.find((c) => c.id === "raptor").history.unshift({ id: "pulled", date: "7 Dec", at: "2026-12-07T05:00:00.000Z", text: "Ship 43 had its Raptors removed after the static fire campaign.", hardware: "S43", stage: "raptor", flight: 16 });
run(r3); ok(!(r3.review.beats || []).some((b) => b.id === "beat-implied-S43"), "engines removed after the static fire → not marked installed");
// the live road.json carries the same result
const live = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "road.json"), "utf8"));
ok((live.review.beats || []).some((b) => b.id === "beat-implied-S43" && b.text === LINE), "road.json: S43 Raptor card is the implied line");
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
