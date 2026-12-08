// SPEC R1 + D1 + R13 (8 Dec 2026): barge / shipping vocabulary is Pad activity, never a rollout, never a push. Frozen: the real B24 posts of 7–8 Dec.
"use strict";
const fleet = require("../scripts/fleet.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const post = (id, h, at, text) => ({ post_id: id, url: `https://x.com/${h}/status/${id}`, text, created_at: at, author: { username: h }, media: [] });
const reg = () => ({ version: 1, updated: null, vehicles: { B24: { id: "B24", type: "booster", name: "Booster 24", state: "cryo", flight: 17, flight_history: [], events: [] } }, pads: {}, pushed: {}, coverage: null });
const posts = [
  post("2129996427694604715", "RGVaerialphotos", "2026-12-07T17:48:16.000Z", "Booster 24 is inside You\u2019ll Thank Me Later"),
  post("2130129548343656536", "TrackingTheSB", "2026-12-08T02:37:14.000Z", "You'll Thank Me Later is departing Brownsville and is now en route to the Cape Canaveral turn basin. Follow Our Journey: https://t.co/b1ZNQAwhGM #Tracking #Starship #Starbase #SpaceX"),
  post("2130070000000000002", "TrackingTheSB", "2026-12-08T02:40:00.000Z", "Booster 24 will ship to Florida soon, maybe next week."),
];
const r = reg(), res = fleet.ingest(r, posts, { road: { vehicles: ["B24"], flight: 16 }, now: Date.parse("2026-12-08T13:00:00Z") });
const ev = r.vehicles.B24.events;
ok(ev.length === 2, `two transport events (got ${ev.length}: ${ev.map((e) => e.type)})`);
const loaded = ev.find((e) => e.type === "barge_loaded"), ship = ev.find((e) => e.type === "shipping");
ok(loaded && loaded.text === "Booster 24 was loaded onto the barge You'll Thank Me Later at the Port of Brownsville.", `loaded text: ${loaded && loaded.text}`);
ok(ship && ship.text === "Booster 24 is shipping to Florida on the barge You'll Thank Me Later.", `shipping text (barge name carried from the loading post): ${ship && ship.text}`);
ok(!ev.some((e) => e.type === "rollout"), "a barge / port is never a rollout");
ok(res.pushes.length === 0 && ev.every((e) => !e.milestone && !e.push), "no push, not a milestone: sending is unchanged");
ok(ev.every((e) => e.display === "card"), "both are card rows");
ok(!ev.some((e) => /soon|maybe/.test(e.text)), "a hedged 'will ship … maybe' is not an event");
const again = fleet.ingest(r, posts, { road: { vehicles: ["B24"], flight: 16 }, now: Date.parse("2026-12-08T13:00:00Z") });
ok(again.events.length === 0 && r.vehicles.B24.events.length === 2, "idempotent: the same posts add nothing");
ok(fleet.ROAD_BOX.barge_loaded === "pad" && fleet.ROAD_BOX.shipping === "pad", "both file under Pad activity");
// R13: with the vocabulary missing the barge post produces nothing (the old behaviour), which the coverage metric counts as unmapped
const none = fleet.ingest(reg(), [posts[0]].map((p) => ({ ...p, text: "Booster 24 is inside Tank Millator" })), { road: { vehicles: ["B24"] } });
ok(none.events.length === 0, "an unknown word for the barge produces no event (this is what R13 counts as unmapped)");
// R13: that unmapped post is counted (unmapped_24h = 1) with its URL; a mapped post is not
{
  const rg = reg(), np = [{ ...posts[0], text: "Booster 24 is inside Tank Millator", created_at: "2026-12-08T10:00:00.000Z" }];
  const rs = fleet.ingest(rg, np, { road: { vehicles: ["B24"], flight: 16 }, now: Date.parse("2026-12-08T13:00:00Z") });
  const st = fleet.coverageStats(rg, Date.parse("2026-12-08T13:00:00Z"));
  ok(st.unmapped_24h === 1 && st.unmapped[0].url === np[0].url && rs.unmapped.length === 1, `R13 unmapped_24h = ${st.unmapped_24h}`);
  const rg2 = reg(); fleet.ingest(rg2, [{ ...posts[0], created_at: "2026-12-08T10:00:00.000Z" }], { road: { vehicles: ["B24"], flight: 16 }, now: Date.parse("2026-12-08T13:00:00Z") });
  const st2 = fleet.coverageStats(rg2, Date.parse("2026-12-08T13:00:00Z"));
  ok(st2.unmapped_24h === 0 && st2.events_written_24h === 1, `with the vocabulary the same post maps: unmapped ${st2.unmapped_24h}, events written ${st2.events_written_24h}`);
}
// R1 other types + R2 purpose-not-doubt, exact cases from the SPEC
{
  const run = (v, text, h = "RGVaerialphotos", id = "2130240992095744105") => { const rg = reg(); rg.vehicles[v] = { id: v, type: v[0] === "B" ? "booster" : "ship", name: v, state: "cryo", flight: 16, flight_history: [], events: [] };
    fleet.ingest(rg, [post(id, h, "2026-12-08T08:00:00.000Z", text)], { road: { vehicles: [v], flight: 16 }, now: Date.parse("2026-12-08T13:00:00Z") }); return rg.vehicles[v].events; };
  const rw = run("B23", "Booster 23 placed on transport ringwall at production site.");
  ok(rw.length === 1 && rw[0].type === "ringwall" && rw[0].display === "card" && !rw[0].milestone, `RGV ringwall → B23 ringwall (${rw.map((e) => e.type)})`);
  const ts = run("B24", "Booster 24 entered Highway 4 and is on its way to the port of Brownsville.", "TrackingTheSB", "2130000000000000009");
  ok(ts.length === 1 && ts[0].type === "transport_start", `TrackingTheSB highway 4 → transport_start (${ts.map((e) => e.type)})`);
  ok(![...rw, ...ts].some((e) => e.type === "rollout"), "none of these is rollout");
  const purposeOk = run("B24", "Booster 24 rolled out of the Gigabay ahead of transport to Florida.", "Blobifie", "2130000000000000010");
  ok(purposeOk.length === 1 && purposeOk[0].type === "move", `R2: 'ahead of transport' keeps the event (${purposeOk.map((e) => e.type)})`);
  ok(run("B23", "Booster 23 may roll to Pad 2.", "Blobifie", "2130000000000000011").length === 0, "R2: 'may roll to Pad 2' is blocked");
  ok(run("B23", "Booster 23 is likely to roll to Pad 2 tonight.", "Blobifie", "2130000000000000012").length === 0, "R2: 'likely' still blocks");
  ok(run("B24", "Booster 24 preparing to begin cryo testing at Massey's.", "Blobifie", "2130000000000000013").every((e) => e.type !== "cryo_start"), "R2: 'preparing to begin cryo' is still not a cryo start");
}
// R7: the Blobifie barge feed item (already read, in road.feed_items) folds into the registry once, idempotently; a milestone item is NOT folded (its push route is untouched)
{
  const NOWF = Date.parse("2026-12-08T13:00:00Z");
  const road = { vehicles: ["B24"], flight: 16, feed_items: [
    { id: "news-barge", kind: "news", body: "Booster 24 was loaded onto the Starship transport barge.", url: "https://x.com/Blobifie/status/2130093559114305984", at: "2026-12-08T00:14:00.000Z", src: "@Blobifie" },
    { id: "news-cryo", kind: "news", body: "Booster 24 completed cryo testing at Massey's.", url: "https://x.com/Blobifie/status/2130000000000000099", at: "2026-12-08T01:00:00.000Z", src: "@Blobifie" },
    { id: "news-musk", kind: "news", body: "Musk said Starship could launch from Cape Canaveral next month.", url: "https://x.com/elonmusk/status/2130100684318290370", at: "2026-12-08T00:42:00.000Z", statement: true }] };
  const fp = fleet.feedPosts(road, [], { now: NOWF });
  ok(fp.length === 1 && fp[0].post_id === "2130093559114305984", `only the barge item is offered (${fp.map((p) => p.post_id)})`);
  ok(fleet.feedPosts(road, [{ post_id: "2130093559114305984" }], { now: NOWF }).length === 0, "an item already read as an x-first post is not offered twice");
  const rg = reg(); const r1 = fleet.ingest(rg, fp, { road, now: NOWF });
  ok(rg.vehicles.B24.events.length === 1 && rg.vehicles.B24.events[0].type === "barge_loaded" && r1.pushes.length === 0, "the B24 card gets barge_loaded once, no push");
  const r2 = fleet.ingest(rg, fleet.feedPosts(road, [], { now: NOWF }), { road, now: NOWF });
  ok(r2.events.length === 0 && rg.vehicles.B24.events.length === 1, "run twice: same output (idempotent)");
}
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
