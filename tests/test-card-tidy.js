// SPEC R4/R5/R6 + D4–D8 (8 Dec 2026): a non-event never leads; a completed step marks the card Complete and folds its prep rows away; max 3 rows.
// Frozen: prep-moves fixture (the live road.json at 10:05 UK 8 Dec) re-run through the review layer; cards rendered with app.js's own rtfRows.
"use strict";
const fs = require("fs"), path = require("path");
globalThis.RoadRules = require("../scripts/road-rules.js");
const RR = require("../scripts/review-rules.js"), R = globalThis.RoadRules;
const { appFns } = require("../scripts/app-fns-test-helper.js");
const F = path.join(__dirname, "fixtures", "prep-moves");
const road = JSON.parse(fs.readFileSync(path.join(F, "road.json"), "utf8"));
const sources = JSON.parse(fs.readFileSync(path.join(F, "review-sources.json"), "utf8")).sources;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
// unit
ok(R.NONEVENT.test("Booster 23's second visit to Massey's showed no visible testing."), "non-event detected");
const pills = [{ cardId: "c", text: "Booster 23's second visit to Massey's showed no visible testing.", at: "2026-10-30" }, { cardId: "c", text: "Booster 23 completed one extended cryo proof test at Massey's.", at: "2026-10-15" }];
ok(R.newestPillForCard(pills, "c", 16).text.startsWith("Booster 23 completed"), "R5: the non-event never leads while a real event exists");
ok(R.newestPillForCard([pills[0]], "c", 16).text === pills[0].text, "a card with only a non-event still has a line");
ok(R.tidyRows([{ text: "Fuelling started ahead of Ship 43's potential static fire." }, { text: "Ship 43 completed its first single-engine static fire." }], { done: true }).length === 1, "R6: prep row folds away once the step is done");
ok(R.tidyRows([{ text: "Fuelling started ahead of Ship 43's potential static fire." }], { done: false }).length === 1, "…but stays while the step is still ahead");
ok(R.tidyRows([1, 2, 3, 4, 5].map((i) => ({ text: `Row ${i} happened.` })), {}).length === 3, "R6: at most 3 rows");
RR.applyToRoad(road, { sources, extraFeedItems: [], log: () => {} });
appFns(["rtfRows"], (A) => {
  const cards = {}; let on = false;
  for (const x of A.rtfRows(road).rows) { if (x.section) { on = x.section.n === road.flight; continue; } if (on && x.post) cards[x.post.id] = x.post; }
  const lead = (id) => cards[id] && (cards[id].h.card_text || cards[id].h.text), rows = (id) => ((cards[id] && cards[id].h.updates) || []).map((u) => u.text), done = (id) => !!(cards[id] && cards[id].h.complete);
  ok(lead("rtf-cryo-B23") === "Booster 23 completed one extended cryo proof test at Massey's." && done("rtf-cryo-B23") && rows("rtf-cryo-B23").length === 0, `D6 Cryo · B23: lead ${lead("rtf-cryo-B23")} · done ${done("rtf-cryo-B23")} · rows ${rows("rtf-cryo-B23").length}`);
  ok(lead("rtf-cryo-S43") === "Ship 43 completed two cryo proof tests at Massey's." && done("rtf-cryo-S43"), "D7 Cryo · S43: lead unchanged, Complete");
  ok(done("rtf-raptor-S43") && rows("rtf-raptor-S43").length === 0 && /confirmed by its static fires/.test(lead("rtf-raptor-S43")), "D4 Raptor · S43: Complete, the 26 Oct 'due to receive' row folded away");
  ok(lead("rtf-raptor-B23") === "Booster 23 has all 33 Raptors installed." && done("rtf-raptor-B23"), `D5 Raptor · B23 (${lead("rtf-raptor-B23")})`);
  ok(lead("rtf-static-S43") === "Ship 43 fired all six engines in a full-length static fire." && rows("rtf-static-S43").length === 1 && /single-engine static fire/.test(rows("rtf-static-S43")[0]), `D8 Static · S43: one row (${rows("rtf-static-S43")})`);
  ok(!/Fuelling|Airspace|TFR/i.test(rows("rtf-static-S43").join(" ")), "D8: fuelling and airspace rows folded away");
  ok(Object.keys(cards).every((id) => rows(id).length <= 3), "no card shows more than 3 rows");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
});
