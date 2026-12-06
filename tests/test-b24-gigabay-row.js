// 6 Dec (Tusk VERIFY.md fix-forward 2): the Page 2 Pad · Booster 24 card keeps its real earlier row
// "4 Dec 08:54 Booster 24 headed to the Gigabay." (B24 went to the Gigabay on 4 Dec, to Massey's and back out on 5 Dec, then to the
// Gigabay again at 12:55: two visits, not one restated event). FROZEN fixtures only (live road.json + data/vehicles.json at 08102ce).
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
  ok(pad && /headed to the Gigabay/.test(pad.h.card_text || pad.h.text) && pad.h.date === "5 Dec", `B24 Pad headline is the 5 Dec head: "${pad && pad.h.date} · ${pad && (pad.h.card_text || pad.h.text)}"`);
  ok(ups.includes("4 Dec 08:54 Booster 24 headed to the Gigabay."), `the real 4 Dec 08:54 row is kept (${ups.join(" | ")})`);
  // Tusk: that row lives in data/vehicles.json (fv-cd8a234e59), not road.json. The live Page 2 path is
  // upcomingFlight → fleetRoad(roadForFlight(road, n), fleet, n) → rtfRows/rtfCards. Prove both.
  const row = ((pad && pad.h.updates) || []).find((u) => /headed to the Gigabay/.test(u.card_text || u.text) && u.date === "4 Dec" && String(u.at || "").slice(11, 16) === "08:54");
  ok(row && row.id === "fv-cd8a234e59", `the 4 Dec 08:54 row is the vehicles.json event fv-cd8a234e59 (got ${row && row.id})`);
  const noFleet = A.rtfCards(A.roadForFlight(road0, 17)).filter((p) => p && !p.empty && p.h);
  const pad0 = noFleet.find((p) => p.cat.name === "Pad activity · Booster 24");
  const ups0 = ((pad0 && pad0.h.updates) || []).map((u) => `${u.date} ${String(u.at || "").slice(11, 16)} ${u.card_text || u.text}`);
  ok(!ups0.includes("4 Dec 08:54 Booster 24 headed to the Gigabay."), "without vehicles.json (no fleetRoad) the 4 Dec 08:54 row is absent — it is not in road.json");
  const peek = A.upcomingFlight(road0, 17, reg0);
  const livePad = (peek.posts || []).find((p) => p && p.cat && p.cat.name === "Pad activity · Booster 24");
  const liveUps = ((livePad && livePad.h && livePad.h.updates) || []).map((u) => `${u.date} ${String(u.at || "").slice(11, 16)} ${u.card_text || u.text}`);
  ok(liveUps.includes("4 Dec 08:54 Booster 24 headed to the Gigabay."), `upcomingFlight (the live Page 2 path) keeps the 4 Dec 08:54 row (${liveUps.join(" | ")})`);
  ok(ups.length === 4, `B24 Pad shows its 4 earlier rows (got ${ups.length})`);
  // no other flight-17 card lost a row to the change: Cryo B24 and S44 keep their stored rows
  const cryo = cards.find((p) => p.cat.name === "Cryo tests · Booster 24");
  ok(cryo && (cryo.h.updates || []).length === 4, `Cryo · Booster 24 still has 4 earlier rows (${cryo && (cryo.h.updates || []).length})`);
  // the condense rule still folds a restatement of the headline when nothing happened in between (Flight 16 Static · Ship 43)
  const f16 = A.rtfCards(A.roadForFlight(road0, 16)).filter((p) => p && !p.empty && p.h);
  const st = f16.find((p) => p.cat.name === "Static fires · Ship 43");
  const sup = ((st && st.h.updates) || []).map((u) => u.card_text || u.text);
  ok(st && !sup.some((t) => /fired all six engines in a full-length static fire/i.test(t)) && !sup.some((t) => (st.h.card_text || st.h.text) === t), `Static · Ship 43 earlier rows never repeat the headline (${sup.length} rows)`);
});
let fails = 0; for (const [c, m] of res) { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; }
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);
