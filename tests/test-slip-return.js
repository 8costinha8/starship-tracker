// 8 Dec 2026 (Tusk live check of c46fd2f): the guards.js date-slip dedupe stripped ", moved from X", so replaying 16 → 18 → 16 Dec pushed nothing for the
// return leg. Frozen: full-body compare, only "· unofficial" stripped, old "(was X)" mapped to ", moved from X".
// Expect: exactly one return push (16 → 18 → 16), no re-push of an unchanged estimate, and push-policy does not swallow the return push.
"use strict";
const P = require("../scripts/predicted.js"), PS = require("../scripts/push-sync.js"), G = require("../scripts/guards.js"), PP = require("../scripts/push-policy.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const pred = (net) => ({ flight: 16, net, mode: "auto", sources: [] });
const road = { flight: 15, vehicles: ["B23", "S43"], categories: [], feed_items: [{ id: "launch_date-16", kind: "launch_date", title: "📅 Flight 16", body: "Flight 16 estimated NET 16 Dec · unofficial", at: "2026-12-06T21:01:01.294Z", flight: 16 }], predicted: pred("2026-12-16") };
const step = (from, to, now) => {
  const prev = { ...JSON.parse(JSON.stringify(road)), predicted: pred(from) };
  road.predicted = pred(to);
  const g = G.run(road, { prev, log: () => {}, slipPush: P.slipPush, addFeedItem: PS.addFeedItem, now: Date.parse(now) });
  return g.pushes.map((p) => p.body);
};
const s1 = step("2026-12-16", "2026-12-16", "2026-12-08T10:00:00Z");
ok(s1.length === 0, `unchanged estimate 16 Dec → no push (${JSON.stringify(s1)})`);
const s2 = step("2026-12-16", "2026-12-18", "2026-12-08T11:00:00Z");
ok(s2.length === 1 && s2[0] === "Flight 16 now NET 18 Dec, moved from 16 Dec", `16 → 18 Dec → one push (${JSON.stringify(s2)})`);
const s2b = step("2026-12-18", "2026-12-18", "2026-12-08T11:30:00Z");
ok(s2b.length === 0, `unchanged 18 Dec → no re-push (${JSON.stringify(s2b)})`);
const s3 = step("2026-12-18", "2026-12-16", "2026-12-08T12:00:00Z");
ok(s3.length === 1 && s3[0] === "Flight 16 now NET 16 Dec, moved from 18 Dec", `return leg 18 → 16 Dec → exactly one push (${JSON.stringify(s3)})`);
const s4 = step("2026-12-16", "2026-12-16", "2026-12-08T12:30:00Z");
ok(s4.length === 0, `unchanged 16 Dec after the return → no re-push (${JSON.stringify(s4)})`);
const total = [...s1, ...s2, ...s2b, ...s3, ...s4];
ok(total.filter((b) => b === "Flight 16 now NET 16 Dec, moved from 18 Dec").length === 1, "exactly one return push across the replay");
// the case Tusk replayed: an earlier slip INTO 16 Dec is stored ("now NET 16 Dec, moved from 14 Dec"); the return leg 18 → 16 Dec must still push once
const roadB = { flight: 15, vehicles: ["B23", "S43"], categories: [], feed_items: [{ id: "launch_date-14-16", kind: "launch_date", title: "📅 Flight 16", body: "Flight 16 now NET 16 Dec, moved from 14 Dec", at: "2026-12-05T10:00:00Z", flight: 16 }], predicted: pred("2026-12-16") };
const stepB = (from, to) => { const prev = { ...JSON.parse(JSON.stringify(roadB)), predicted: pred(from) }; roadB.predicted = pred(to); return G.run(roadB, { prev, log: () => {}, slipPush: P.slipPush, addFeedItem: PS.addFeedItem, now: Date.parse("2026-12-08T12:00:00Z") }).pushes.map((p) => p.body); };
const b1 = stepB("2026-12-16", "2026-12-18"), b2 = stepB("2026-12-18", "2026-12-16"), b3 = stepB("2026-12-16", "2026-12-16");
ok(b1.length === 1 && b1[0] === "Flight 16 now NET 18 Dec, moved from 16 Dec", `stored earlier slip into 16 Dec: 16 → 18 pushes once (${JSON.stringify(b1)})`);
ok(b2.length === 1 && b2[0] === "Flight 16 now NET 16 Dec, moved from 18 Dec", `stored earlier slip into 16 Dec: return 18 → 16 pushes exactly once (${JSON.stringify(b2)})`);
ok(b3.length === 0, `unchanged after the return → no re-push (${JSON.stringify(b3)})`);
// old stored wording "(was X)" still matches the same slip
const r5 = { flight: 15, vehicles: [], categories: [], feed_items: [{ id: "o", kind: "launch_date", body: "Flight 16 now NET 18 Dec (was 16 Dec) · unofficial", at: "2026-12-08T11:00:00Z" }], predicted: pred("2026-12-18") };
const g5 = G.run(r5, { prev: { ...r5, predicted: pred("2026-12-16") }, log: () => {}, slipPush: P.slipPush, addFeedItem: PS.addFeedItem, now: Date.parse("2026-12-08T11:05:00Z") });
ok(g5.pushes.length === 0, `old "(was X)" stored item still counts as the same slip (${g5.pushes.length})`);
// push-policy: does the launch_date@<date> key swallow the return push?
const hist = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "notifications.json"), "utf8")).pushes.map((x) => ({ ...x }));
const pol = [];
for (const [at, body] of [["2026-12-08T11:00:00Z", "Flight 16 now NET 18 Dec, moved from 16 Dec"], ["2026-12-08T12:00:00Z", "Flight 16 now NET 16 Dec, moved from 18 Dec"], ["2026-12-09T09:00:00Z", "Flight 16 now NET 16 Dec, moved from 18 Dec"]]) {
  const n = { title: "📅 Flight 16", body, at }; const d = PP.decide(n, hist, { now: Date.parse(at) });
  pol.push([body, d.push, d.reason]); if (d.push) hist.push({ ...n, sent_at: at, verdict: "sent", key: d.cls.key });
}
ok(pol[0][1] === true, `push-policy: 16 → 18 pushes (${pol[0][2]})`);
ok(pol[1][1] === true, `push-policy: return 18 → 16 same day pushes (${pol[1][2]})`);
ok(pol[2][1] === false, `push-policy: the same return body again is a duplicate (${pol[2][2]})`);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
