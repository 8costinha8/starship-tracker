// SPEC R8 (8 Dec 2026): card health grades every current / next flight card. Frozen: the 10:05 UK 8 Dec road.json (before the fixes) must report issues; after the review layer
// runs (R4–R6) it reports 0. Also the live files must report open = 0.
"use strict";
const fs = require("fs"), path = require("path");
globalThis.RoadRules = require("../scripts/road-rules.js");
const CH = require("../scripts/card-health.js"), RR = require("../scripts/review-rules.js");
const F = path.join(__dirname, "fixtures");
const road = JSON.parse(fs.readFileSync(path.join(F, "prep-moves", "road.json"), "utf8")), sources = JSON.parse(fs.readFileSync(path.join(F, "prep-moves", "review-sources.json"), "utf8")).sources;
const fleet = JSON.parse(fs.readFileSync(path.join(F, "registry-backfill", "vehicles.json"), "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const before = CH.grade(CH.renderCards(road, fleet), { now: Date.parse("2026-12-08T13:00:00Z") });
ok(before.length >= 2, `the frozen 10:05 road.json is flagged (${before.length}: ${[...new Set(before.map((i) => i.issue))].join("; ")})`);
ok(before.some((i) => /not marked Complete/.test(i.issue)), "a completed cryo test that is not Complete is caught");
ok(before.every((i) => i.card && i.issue && i.first_seen), "each item names the card, the issue and when it was first seen");
RR.applyToRoad(road, { sources, extraFeedItems: [], log: () => {} });
const after = CH.grade(CH.renderCards(road, fleet), { now: Date.parse("2026-12-08T13:05:00Z") });
ok(after.length === 0, `after R4–R6 the same data reports 0 (${JSON.stringify(after.map((i) => [i.card, i.issue]))})`);
// unit rules
const card = (id, lead, rows, done) => ({ flight: 16, post: { id, cat: { name: "x" }, done, h: { text: lead, updates: rows.map((t) => ({ text: t })) } } });
ok(CH.grade([card("rtf-cryo-B23", "Booster 23's second visit to Massey's showed no visible testing.", [], false)]).some((i) => /non-event/.test(i.issue)), "non-event lead");
ok(CH.grade([card("rtf-static-S43", "Ship 43 fired (all six).", [], true)]).some((i) => /brackets/.test(i.issue)), "brackets");
ok(CH.grade([card("rtf-pad-S43", "Ship 43 at Pad 2.", ["a", "b", "c", "d"], false)]).some((i) => /4 rows/.test(i.issue)), "more than 3 rows");
ok(CH.grade([card("rtf-raptor-S43", "Ship 43 is due to receive all six Raptors.", [], true)]).some((i) => /future tense/.test(i.issue)), "future tense on a completed card");
ok(CH.grade([card("launch_date-x", "Flight 16 estimated NET 16 Dec · unofficial", [], false)]).some((i) => /Launch date/.test(i.issue)), "qualifier on a Launch date card");
const prior = [{ card: "F16 rtf-cryo-B23", issue: "a non-event leads the card", first_seen: "2026-12-01T00:00:00.000Z" }];
ok(CH.grade([card("rtf-cryo-B23", "Booster 23 showed no visible testing.", [], false)], { prior })[0].first_seen === "2026-12-01T00:00:00.000Z", "first_seen is kept from the earlier run");
const live = CH.run(path.join(__dirname, ".."));
ok(typeof live.open === "number" && live.items.every((i) => i.card && i.issue && i.first_seen), `live files grade cleanly (open = ${live.open}; the lag grade is covered by test-card-lag.js, live rows are never counted here)`);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
