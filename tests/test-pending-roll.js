// 8 Dec 2026 (Tusk live check of c46fd2f): the NSF 13:18 post "Booster 23 is preparing to roll to Pad 2" was typed as a completed rollout (fleet.js MOVE_HEDGE lacked
// "preparing to") and rewritten "Booster 23 rolled out to Pad 2."; the D9 confirmed-roll step then led the B23 Static fires card with "rolled out".
// Frozen fixtures: tests/fixtures/pending-roll/. Expect: future roll phrasings are a pending roll (stored, not a milestone), the stored event is kept but is not a
// completed rollout, isConfirmedPadRoll reads the original source text, and the B23 Static lead is the 26 Nov "preparing" line with its likely line.
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const root = path.join(__dirname, "..");
globalThis.RoadRules = require("../scripts/road-rules.js");
try { globalThis.RoadMoveRoute = require("../scripts/move-route.js"); } catch {}
const R = globalThis.RoadRules, F = require("../scripts/fleet.js"), LC = require("../scripts/likely-claim.js");
const { appFns } = require("../scripts/app-fns-test-helper.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const fx = (n) => JSON.parse(fs.readFileSync(path.join(root, "tests", "fixtures", "pending-roll", n), "utf8"));
const nsf = fx("nsf-2130291028787957961.json"), before = fx("registry-event-fv-682fe5c4ba-before.json");
ok(/preparing to roll to Pad 2/.test(nsf.text), "fixture: the NSF post says 'preparing to roll to Pad 2'");
ok(before.type === "rollout" && before.text === "Booster 23 rolled out to Pad 2.", "fixture: before the fix the stored event was a completed rollout");
// 1. classification
const cls = (t) => F.eventsIn(t);
for (const t of [nsf.text, "Booster 23 is scheduled to roll to Pad 2 tomorrow.", "Booster 23 is expected to roll to Pad 2 on Tuesday.", "Booster 23 is due to roll to Pad 2.", "Booster 23 will roll to Pad 2 later today."]) {
  const e = cls(t)[0] || {};
  ok(e.type === "move" && e.pending_roll === true, `future roll phrasing is a pending roll, not a rollout: "${t.slice(0, 70)}" → ${JSON.stringify(e)}`);
}
for (const t of ["Booster 23 rolled out to Pad 2.", "Booster 23 rolled to Pad 2 for its static fire.", "Booster 22 rolls out to Pad 2 ahead of its static fire."]) {
  const e = cls(t)[0] || {};
  ok(e.type === "rollout" && !e.pending_roll, `a completed / happening roll is still a rollout: "${t}" → ${JSON.stringify(e)}`);
}
// 2. ingest: replaying the NSF post on the stored registry adds no second event and no push
const reg = JSON.parse(fs.readFileSync(path.join(root, "data", "vehicles.json"), "utf8"));
const road = JSON.parse(fs.readFileSync(path.join(root, "road.json"), "utf8"));
const post = { post_id: nsf.id, url: nsf.url, text: nsf.text, created_at: nsf.published_utc, author: { username: nsf.handle_or_outlet }, media: [] };
const res = F.ingest(reg, [post], { road, now: Date.parse("2026-12-08T15:00:00Z"), log: () => {} });
const b23 = reg.vehicles.B23.events.filter((e) => String(e.post_id) === nsf.id || (e.sources || []).some((s) => String(s.post_id) === nsf.id));
ok(b23.length === 1 && b23[0].id === "fv-682fe5c4ba", `the NSF post is stored once (${b23.map((e) => e.id + ":" + e.key).join(", ")})`);
ok(!(res.pushes || []).some((p) => p.push), "replaying the NSF post queues no fleet push");
// 3. the stored event is kept, corrected
const st = reg.vehicles.B23.events.find((e) => e.id === "fv-682fe5c4ba");
ok(st && st.type === "move" && st.milestone === false && st.pending_roll === true, `stored event kept, type move, not a milestone (${st && st.type}/${st && st.milestone})`);
ok(st && st.text === "Booster 23 is preparing to roll to Pad 2.", `stored text is not a completed rollout: "${st && st.text}"`);
ok(st && /preparing to roll/.test(st.source_text || ""), "stored event keeps the original source text");
// 4. isConfirmedPadRoll checks the original source text
ok(!R.isConfirmedPadRoll(st), "the corrected stored event is not a confirmed pad roll");
const oldTyped = { ...before };
ok(!R.isConfirmedPadRoll({ ...oldTyped, source_text: nsf.text }), "old typing (rollout) + original source 'preparing to roll' → not confirmed");
ok(R.isConfirmedPadRoll({ ...oldTyped, source_text: "Booster 23 has rolled out to Pad 2 ahead of its static fire." }), "a rollout whose source reports the actual roll → confirmed");
ok(!R.isConfirmedPadRoll({ ...oldTyped, pending_roll: true }), "pending_roll flag → not confirmed");
ok(!R.confirmedRoll(reg, "B23"), "no confirmed pad roll for B23 in the registry");
ok(!road.confirmed_rolls || !road.confirmed_rolls.B23, "road.confirmed_rolls has no B23");
// 5. fix 9 likely / confirmed logic still sees the claim
const lc = LC.claim(nsf.text, "B23", { road });
ok(lc && lc.kind === "roll_to_pad" && /expected to roll to Pad 2 soon/.test(lc.line), `fix 9 likely wording for the NSF text: ${lc && lc.line}`);
// 6. rendered cards
const cards = {};
appFns(["rtfRows", "fleetRoad"], (A) => { const rd = A.fleetRoad(road, reg, road.flight); let on = false; for (const x of A.rtfRows(rd).rows) { if (x.section) { on = x.section.n === rd.flight; continue; } if (on && x.post) cards[x.post.id] = x.post.h; } });
const h = cards["rtf-static-B23"] || {};
ok((h.card_text || h.text) === "Booster 23 preparing for static fire testing ahead of Flight 16.", `B23 Static lead: "${h.card_text || h.text}"`);
ok(h.date === "26 Nov", `B23 Static lead date is 26 Nov (${h.date})`);
const predB23 = ((road.predictions || []).find((x) => x.vehicle === "B23") || {}).text;
ok(!!predB23 && h.likely === predB23, `the prediction line stays as stored in road.predictions (read, not hard-coded): ${h.likely}`);
const pad = cards["rtf-pad-B23"] || {};
ok(!/rolled out/.test(pad.card_text || pad.text || ""), `B23 Pad activity lead is not 'rolled out': "${pad.card_text || pad.text}"`);
for (const [id, c] of Object.entries(cards)) ok(!/rolled out to Pad 2 for its static fire/.test(c.card_text || c.text || ""), `no card leads with the D9 rolled-out line (${id})`);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
