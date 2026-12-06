// 6 Dec (Tusk VERIFY.md fix-forward 2): the real 4 Dec 08:54 event "Booster 24 headed to the Gigabay." (fv-cd8a234e59) stays in the data.
// 6 Dec 19:28 (Bernardo: location-only moves never appear as card updates): it is classified notify_only, so it is kept in
// data/vehicles.json but no longer rendered. This test now asserts "kept in data, hidden on the card" (lead + rows are milestones only). FROZEN fixtures only (live road.json + data/vehicles.json at 08102ce).
// node tests/test-b24-gigabay-row.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), FX = path.join(__dirname, "fixtures", "b24-gigabay-row");
const { appFns } = require(path.join(ROOT, "scripts", "app-fns-test-helper.js"));
globalThis.RoadPick = require(path.join(ROOT, "scripts", "road-pick.js"));
globalThis.RoadMoveRoute = require(path.join(ROOT, "scripts", "move-route.js"));
globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
let res = []; const ok = (c, m) => res.push([c, m]); // appFns may run the callback again while it resolves names: results print once, after
const road0 = JSON.parse(fs.readFileSync(path.join(FX, "road-live-08102ce.json"), "utf8")), reg0 = JSON.parse(fs.readFileSync(path.join(FX, "vehicles-live-08102ce.json"), "utf8"));
appFns(["rtfCards", "roadForFlight", "fleetRoad", "upcomingFlight"], (A) => {
  res = [];
  const cards = A.rtfCards(A.fleetRoad(A.roadForFlight(road0, 17), reg0, 17)).filter((p) => p && !p.empty && p.h);
  const pad = cards.find((p) => p.cat.name === "Pad activity · Booster 24");
  const ups = ((pad && pad.h.updates) || []).map((u) => `${u.date} ${String(u.at || "").slice(11, 16)} ${u.card_text || u.text}`);
  ok(pad && !/headed to the Gigabay/.test(pad.h.card_text || pad.h.text), `B24 Pad headline is no longer a 'headed to' move: "${pad && pad.h.date} · ${pad && (pad.h.card_text || pad.h.text)}"`);
  ok(!ups.some((t) => /headed to the Gigabay|left the Gigabay|headed to Massey/.test(t)), `the 4 Dec 08:54 row (and the other Gigabay / Massey's moves) are hidden from the card (${ups.join(" | ")})`);
  // that row lives in data/vehicles.json (fv-cd8a234e59), not road.json: still there, tagged notify_only, never deleted
  const ev = ((reg0.vehicles.B24 || {}).events || []).find((e) => e.id === "fv-cd8a234e59");
  ok(ev && ev.text === "Booster 24 headed to the Gigabay." && ev.at === "2026-12-04T08:54:32.000Z" && globalThis.RoadRules.classify(ev) === "notify_only", "the 4 Dec 08:54 event fv-cd8a234e59 is kept in data/vehicles.json and classifies notify_only");
  const noFleet = A.rtfCards(A.roadForFlight(road0, 17)).filter((p) => p && !p.empty && p.h);
  const pad0 = noFleet.find((p) => p.cat.name === "Pad activity · Booster 24");
  ok(!pad0 || !((pad0.h.updates || []).some((u) => /headed to the Gigabay/.test(u.card_text || u.text))), "without vehicles.json the row is absent too (it is not in road.json)");
  const peek = A.upcomingFlight(road0, 17, reg0);
  const livePad = (peek.posts || []).find((p) => p && p.cat && p.cat.name === "Pad activity · Booster 24");
  const liveUps = ((livePad && livePad.h && livePad.h.updates) || []).map((u) => `${u.date} ${String(u.at || "").slice(11, 16)} ${u.card_text || u.text}`);
  ok(livePad && !liveUps.some((t) => /headed to the Gigabay/.test(t)), `upcomingFlight (the live Page 2 path) hides it too (${liveUps.join(" | ")})`);
  ok(pad && /rolled out to the launch site/.test(pad.h.card_text || pad.h.text), "on the frozen 08102ce data (no SpaceX state event yet) the B24 Pad lead is the 4 Dec rollout, the newest milestone");
  const cryo = cards.find((p) => p.cat.name === "Cryo tests · Booster 24");
  ok(cryo && (cryo.h.updates || []).length >= 1 && !(cryo.h.updates || []).some((u) => /\b(left|is at|headed to) /.test(u.card_text || u.text)), `Cryo · Booster 24 keeps its cryo rows and no location moves (${cryo && (cryo.h.updates || []).length})`);
  // the condense rule still folds a restatement of the headline when nothing happened in between (Flight 16 Static · Ship 43)
  const f16 = A.rtfCards(A.roadForFlight(road0, 16)).filter((p) => p && !p.empty && p.h);
  const st = f16.find((p) => p.cat.name === "Static fires · Ship 43");
  const sup = ((st && st.h.updates) || []).map((u) => u.card_text || u.text);
  ok(st && !sup.some((t) => /fired all six engines in a full-length static fire/i.test(t)) && !sup.some((t) => (st.h.card_text || st.h.text) === t), `Static · Ship 43 earlier rows never repeat the headline (${sup.length} rows)`);
});
let fails = 0; for (const [c, m] of res) { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; }
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);
