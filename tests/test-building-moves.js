// Fix 6 (8 Dec 2026): only a real roll to a pad / the launch site is a rollout card row; moves between buildings (Gigabay, Mega Bay, Ring Yard)
// are notify_only and never worded "rolled out" (card or push). The 4 Dec B24 row is corrected to its real meaning, kept as history.
"use strict";
const fs = require("fs"), path = require("path");
const pp = require("../scripts/push-policy.js"), R = require("../scripts/road-rules.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const ctx = { vehicles: ["B23", "B24"], flight: 16, fleet: null };
const type = (t) => pp.classify({ title: "x", body: t, at: "2026-12-08T12:00:00Z" }, ctx).type;
for (const t of ["Booster 24 rolled out of the Gigabay.", "Booster 24 rolled out to the Gigabay.", "Booster 24 rolls out to Mega Bay 2.", "Booster 24 rolled out to the Ring Yard.", "Booster 24 rolled out of Mega Bay 1 to the Gigabay."]) {
  ok(type(t) !== "rollout", `push: '${t}' is not a rollout milestone (${type(t)})`);
  ok(R.classify({ text: t }) === "notify_only", `card: '${t}' → notify_only (${R.classify({ text: t })})`);
}
for (const t of ["Booster 23 rolled out to Pad 2.", "Booster 24 rolled out to the launch site.", "Booster 23 rolling to Pad 2."]) {
  ok(type(t) === "rollout", `push: '${t}' is the rollout milestone (${type(t)})`);
  ok(R.classify({ text: t }) === "card", `card: '${t}' → card (${R.classify({ text: t })})`);
}
// wording: a building move is never "rolled out"
ok(R.wordMove("Booster 24 rolled out of the Gigabay.") === "Booster 24 moved out of the Gigabay.", "wordMove: building move → 'moved out of the Gigabay'");
ok(R.wordMove("Booster 23 rolled out to Pad 2.") === "Booster 23 rolled out to Pad 2.", "wordMove: real pad rollout untouched");
ok(R.wordMove("SpaceX says Booster 24 rolled out", "Booster 24 rolled out of the Gigabay") === "SpaceX says Booster 24 moved", "wordMove: judged on the source text");
const CR = require("../scripts/check-road.js");
const mk = (text, src) => ({ box: { id: "pad", icon: "🏗️", name: "Pad activity" }, entry: { id: "e1", text, push_text: text, x_post: { text: src, url: "https://x.com/a/status/1", created_at: "2026-12-08T12:00:00Z", author: { username: "a" } }, flight: 16, trust: "trusted" }, from: "progress", to: "progress" });
const nb = CR.notificationFor({ flight: 16 }, mk("Booster 24 rolled out of the Gigabay.", "Booster 24 rolled out of the Gigabay."));
ok(!/rolled out/i.test(nb.body) && /moved out of the Gigabay/.test(nb.body), `push body for a building move (${nb.body})`);
const np = CR.notificationFor({ flight: 16 }, mk("Booster 23 rolled out to Pad 2.", "Booster 23 rolled out to Pad 2."));
ok(np.body === "Booster 23 rolled out to Pad 2.", `push body for a real pad rollout unchanged (${np.body})`);
// the 4 Dec B24 row
const f = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "vehicles.json"), "utf8")), v = f.vehicles.B24, e = v.events.find((x) => x.id === "fv-8d00801834");
ok(e && e.type === "move" && e.milestone === false && e.display === "history_only" && e.display_locked === true && e.place === "the Gigabay" && e.text === "Booster 24 moved into the Gigabay.", "4 Dec B24 row is now a move into the Gigabay, history_only");
ok(e && e.text_original === "Booster 24 rolled out to the launch site." && e.original_type === "rollout", "original text and type are kept (nothing deleted)");
ok(v.events.length >= 16 && v.events.filter((e) => e.id !== "x" && !["barge_loaded", "shipping", "raptors_pending", "transport_start", "ringwall"].includes(e.type)).length === 16 && v.state === "cryo", `B24 keeps all 16 earlier events; state no longer 'rollout' (${v.state}, ${v.events.length})`);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
