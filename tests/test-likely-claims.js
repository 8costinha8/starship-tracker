// Fix 9 (8 Dec 2026): an unconfirmed claim from a livestream / website still notifies at once, in likely wording; the confirmed push follows
// when SpaceX or a trusted spotter confirms it on X. At most one likely + one confirmed push per claim. Cards show confirmed items only.
// Frozen: fake sender, no network, no real send.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const L = require("../scripts/likely-claim.js"), NEWS = require("../scripts/news.js"), PS = require("../scripts/push-sync.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const road = { flight: 16, vehicles: ["B23", "S43"], categories: [], feed_items: [], milestones: { S43: { static_fire: { count: 2 } } } };
const fleet = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "vehicle-resolver", "vehicles.json"), "utf8"));
// wording
const a = L.claim("SpaceX rolled Booster 23 to Starbase Pad 2 ahead of Flight 16.", "B23", { road, fleet });
ok(a && a.line === "Booster 23 expected to roll to Pad 2 soon, likely for its static fire.", `B23 roll claim → ${a && a.line}`);
const b = L.claim("Booster 24 left the Gigabay.", "B24", { road, fleet });
ok(b && b.line === "Booster 24 expected to leave the Gigabay soon, likely for transport to Florida.", `B24 leave claim → ${b && b.line}`);
ok(!/[()\[\]]/.test(a.line + b.line) && !/\b(?:rolled|left)\b/.test(a.line + b.line), "no brackets, never past tense");
ok(L.claim("Ship 43 rolled to Pad 2", "S43", { road, fleet }).line === "Ship 43 expected to roll to Pad 2 soon.", "no 'static fire' purpose when the vehicle already fired (S43)");
ok(L.claim("Booster 23 expected to roll to Pad 2 soon.", "B23", { road, fleet }) === null, "an already-hedged claim is left to the normal path");
// news path: an unofficial YouTube item becomes a likely push; an official or X item does not
const reply = [{ item: 1, push: true, headline: "SpaceX rolled Booster 23 to Starbase Pad 2 ahead of Flight 16.", story: "b23-pad2" }];
const mkItem = (extra) => ({ key: "yt1", title: "Starbase live", text: "SpaceX rolled Booster 23 to Starbase Pad 2 ahead of Flight 16.", url: "https://www.youtube.com/watch?v=uwIf2XpimLg", src: "NSF Live", tier: "trusted", publishedAt: "2026-12-08T12:04:53Z", ...extra });
const run = (it) => NEWS.decideNews([it], reply, NEWS.freshNewsState(Date.parse("2026-12-08T12:05:00Z")), Date.parse("2026-12-08T12:05:00Z"), () => {}, { road });
const p1 = run(mkItem({}));
ok(p1.length === 1 && p1[0].likely && p1[0].body === "Booster 23 expected to roll to Pad 2 soon, likely for its static fire.", `news push body = likely line (${p1[0] && p1[0].body})`);
ok(!run(mkItem({ tier: "official" }))[0].likely, "an official source is not a likely claim");
ok(!run(mkItem({ url: "https://x.com/RGVaerialphotos/status/1" }))[0].likely, "an X post goes the normal confirmed path");
// send path, with a fake sender and a temp road: one likely push, a duplicate stays silent, the confirmed push is separate
(async () => {
  const sent = [], send = async (n) => { sent.push(n.body); return { tokens: 1, success: 1, failure: 0 }; };
  const rd = JSON.parse(JSON.stringify(road)); const logRows = [];
  const np = PS.addFeedItem(rd, p1[0]);
  ok(np.likely && rd.feed_items[0].likely === true, "feed entry is flagged likely (hidden from the app)");
  const r1 = await PS.sendPush(np, { road: rd, send, logRows, history: [], gate: { state: {}, seenPosts: [] }, shadow: false, guards: false, now: () => Date.parse("2026-12-08T12:05:00Z") });
  ok(r1.verdict === "sent" && r1.likely === true && r1.key === "B23|roll_to_pad_likely|8 Dec" && sent.length === 1, `likely push sent once (${r1.verdict} · ${r1.key})`);
  const np2 = PS.addFeedItem(rd, { ...p1[0], at: "2026-12-08T12:20:00.000Z" });
  const r2 = await PS.sendPush(np2, { road: rd, send, logRows, history: logRows.slice(), gate: { state: {}, seenPosts: [] }, shadow: false, guards: false, now: () => Date.parse("2026-12-08T12:21:00Z") });
  ok(/^silent: duplicate likely claim/.test(r2.verdict) && sent.length === 1, `second sighting of the same claim is silent (${r2.verdict})`);
  // the confirmed push (trusted X spotter, same vehicle) is not blocked by the likely row
  const conf = { title: "🚀 Starship", body: "Booster 23 rolled out to Pad 2.", url: "https://x.com/RGVaerialphotos/status/2130300000000000009", at: "2026-12-08T17:30:00.000Z", kind: "news", source_text: "Booster 23 rolled out to Pad 2." };
  const nc = PS.addFeedItem(rd, conf);
  const r3 = await PS.sendPush(nc, { road: rd, send, logRows, history: logRows.slice(), gate: { state: {}, seenPosts: [{ text: "Booster 23 rolled out to Pad 2", created_at: "2026-12-08T17:31:00Z", author: "NASASpaceflight", url: "https://x.com/NASASpaceflight/status/2130300000000000011" }] }, shadow: false, guards: false, now: () => Date.parse("2026-12-08T17:35:00Z") });
  ok(r3.verdict === "sent" && !r3.likely && sent.length === 2 && sent[1] === "Booster 23 rolled out to Pad 2.", `confirmed push follows separately (${r3.verdict} · ${sent[1]})`);
  const r4 = await PS.sendPush(nc, { road: rd, send, logRows, history: logRows.slice(), gate: { state: {}, seenPosts: [{ text: "Booster 23 rolled out to Pad 2", created_at: "2026-12-08T17:31:00Z", author: "NASASpaceflight", url: "https://x.com/NASASpaceflight/status/2130300000000000011" }] }, shadow: false, guards: false, now: () => Date.parse("2026-12-08T17:50:00Z") });
  ok(sent.length === 2, `confirmed push is deduped too (${r4.verdict})`);
  // after the confirmed push, a late likely claim is silent
  const late = await PS.sendPush(PS.addFeedItem(rd, { ...p1[0], at: "2026-12-08T18:00:00.000Z" }), { road: rd, send, logRows, history: logRows.slice(), gate: { state: {}, seenPosts: [] }, shadow: false, guards: false, now: () => Date.parse("2026-12-08T18:01:00Z") });
  ok(sent.length === 2, `no likely push once confirmed (${late.verdict})`);
  // app: likely feed entries are filtered out where the app loads the road
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  ok(/feed_items: road\.feed_items\.filter\(\(f\) => !\(f && f\.likely\)\)/.test(app), "app.js drops likely feed entries (cards show confirmed items only)");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
