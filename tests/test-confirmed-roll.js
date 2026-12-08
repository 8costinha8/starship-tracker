// D9 confirmed-roll step (8 Dec 2026, Bernardo approved 12:38 UK): a confirmed pad rollout leads the Static fires card, "<Vehicle> rolled out to Pad N for its static fire.",
// timed to the event and sourced to its post; the old "preparing" lead drops to a row; the prediction line stays (the static fire itself is not confirmed); photo untouched.
"use strict";
const fs = require("fs"), path = require("path");
globalThis.RoadRules = require("../scripts/road-rules.js");
const R = globalThis.RoadRules, { appFns } = require("../scripts/app-fns-test-helper.js");
const CH = require("../scripts/card-health.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const root = path.join(__dirname, "..");
const road = JSON.parse(fs.readFileSync(path.join(root, "road.json"), "utf8")), reg = JSON.parse(fs.readFileSync(path.join(root, "data", "vehicles.json"), "utf8"));
// 8 Dec (Tusk live check of c46fd2f): the NSF 13:18 post says "preparing to roll", so the stored event fv-682fe5c4ba is now a pending roll (tests/test-pending-roll.js).
// The D9 positive cases use the same event as it would be if a trusted post had reported the actual roll.
const stored = reg.vehicles.B23.events.find((e) => e.id === "fv-682fe5c4ba");
const nsf = { ...stored, type: "rollout", milestone: true, text: "Booster 23 rolled out to Pad 2.", source_text: "Booster 23 rolled out to Pad 2 for its static fire test." }; delete nsf.pending_roll;
// unit: which registry events count
ok(R.isConfirmedPadRoll(nsf), "a trusted post reporting the actual B23 roll to Pad 2 (tier 1, display card) is a confirmed pad roll");
ok(!R.isConfirmedPadRoll(stored), "the stored NSF 13:18 event ('preparing to roll') is not a confirmed pad roll");
ok(!R.isConfirmedPadRoll({ ...nsf, type: "move" }), "a plain move is not");
ok(!R.isConfirmedPadRoll({ ...nsf, text: "Booster 23 rolled out of the Gigabay.", place: undefined }), "a building move is not (fix 6)");
ok(!R.isConfirmedPadRoll({ ...nsf, tier: 3 }), "a tier-3 source is not");
ok(!R.isConfirmedPadRoll({ ...nsf, display: "history_only" }) && !R.isConfirmedPadRoll({ ...nsf, display: "notify_only" }), "history_only / notify_only events are not");
ok(!R.isConfirmedPadRoll({ ...nsf, backfill: true }), "a backfilled event is not");
ok(!R.isConfirmedPadRoll({ ...nsf, text: "Ship 43 rolled to Pad 2 for chopstick tests." }), "a pad roll for chopstick tests is not a static-fire roll");
ok(R.crLeadText("S43", { place: "Pad 2" }) === "Ship 43 rolled out to Pad 2 for its static fire.", "generic for a ship");
ok(R.crLeadText("B23", nsf) === "Booster 23 rolled out to Pad 2 for its static fire.", "generic for a booster");
const rolls = {}; for (const v of Object.keys(reg.vehicles)) { const e = R.confirmedRoll(reg, v); if (e) rolls[v] = e.id; }
ok(Object.keys(rolls).length === 0, `no confirmed pad roll in the live registry until a trusted post reports an actual roll (${JSON.stringify(rolls)})`);
// rendered card
const cards = (rd) => { const out = {}; appFns(["rtfRows", "cardDate"], (F) => { let on = false; for (const x of F.rtfRows(rd).rows) { if (x.section) { on = x.section.n === rd.flight; continue; } if (on && x.post) out[x.post.id] = { p: x.post, header: F.cardDate(x.post.h) }; } }); return out; };
const withRoll = { ...road, confirmed_rolls: { B23: { id: nsf.id, at: nsf.at, date: nsf.date, url: nsf.url, src: nsf.src, text: R.crLeadText("B23", nsf) } } };
const without = { ...road }; delete without.confirmed_rolls;
const A = cards(withRoll), B = cards(without);
const lead = (c, id) => c[id] && (c[id].p.h.card_text || c[id].p.h.text), rows = (c, id) => ((c[id] && c[id].p.h.updates) || []).map((u) => u.text);
ok(lead(B, "rtf-static-B23") === "Booster 23 preparing for static fire testing ahead of Flight 16.", `before: ${lead(B, "rtf-static-B23")}`);
ok(lead(A, "rtf-static-B23") === "Booster 23 rolled out to Pad 2 for its static fire.", `after: ${lead(A, "rtf-static-B23")}`);
ok(A["rtf-static-B23"].header === "8 Dec · 13:18", `header timed to the event: ${A["rtf-static-B23"].header}`);
ok(A["rtf-static-B23"].p.h.url === nsf.url, "source is the NSF post");
ok(rows(A, "rtf-static-B23").length === 1 && /preparing for static fire testing ahead of Flight 16/.test(rows(A, "rtf-static-B23")[0]), `the old preparing lead is one row (${JSON.stringify(rows(A, "rtf-static-B23"))})`);
const predB23 = ((road.predictions || []).find((x) => x.vehicle === "B23") || {}).text;
ok(!!predB23 && A["rtf-static-B23"].p.h.likely === predB23, `the prediction line stays as stored in road.predictions (read, not hard-coded): ${A["rtf-static-B23"].p.h.likely}`);
ok(JSON.stringify(A["rtf-static-B23"].p.h.rtf_pic && A["rtf-static-B23"].p.h.rtf_pic.id) === JSON.stringify(B["rtf-static-B23"].p.h.rtf_pic && B["rtf-static-B23"].p.h.rtf_pic.id), "photo unchanged");
ok(!/[()\[\]]/.test(lead(A, "rtf-static-B23")), "no brackets");
for (const id of Object.keys(B)) if (id !== "rtf-static-B23") ok(lead(A, id) === lead(B, id), `other card unchanged: ${id}`);
// a completed static fire after the roll wins; an older roll than the lead does nothing
const stale = { ...road, confirmed_rolls: { B23: { ...withRoll.confirmed_rolls.B23, at: "2026-11-01T00:00:00.000Z" } } };
ok(lead(cards(stale), "rtf-static-B23") === lead(B, "rtf-static-B23"), "a roll older than the card lead does not take the lead");
// lag flag
const lag = (rd) => CH.grade(CH.renderCards(rd, reg), { now: Date.now(), posts: CH.lagPosts(root, { now: Date.now() }) }).filter((i) => /^lag:/.test(i.issue) && /rtf-static-B23/.test(i.card));
ok(lag(without).length === 0, "no lag flag for rtf-static-B23: the 13:18 NSF post is a pending roll, not a newer confirmed step");
ok(lag(withRoll).length === 0, "after: the lag flag for rtf-static-B23 is cleared");
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
