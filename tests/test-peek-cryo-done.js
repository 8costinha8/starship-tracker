// 6 Dec: the next flight's (Page 2, "Flight 17") cryo dot. A vehicle that completed its test stays complete: plain moves
// ("left Massey's", "is at Mega Bay 2") are filed into the Cryo box after the completion, and must not turn a finished
// ship + booster back into a half-full dot. FROZEN fixtures only (fixtures/f17-cryo-done = road.json + vehicles.json of
// 6 Dec 17:40 UK: S44 cryo_done 21 Nov, B24 cryo_done 23 Nov, then moves). Nothing read live, nothing written.
// node tests/test-peek-cryo-done.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), FX = path.join(ROOT, "fixtures", "f17-cryo-done");
const { appFns } = require(path.join(ROOT, "scripts", "app-fns-test-helper.js"));
globalThis.RoadPick = require(path.join(ROOT, "scripts", "road-pick.js"));
globalThis.RoadMoveRoute = require(path.join(ROOT, "scripts", "move-route.js"));
globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
let fails = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const road0 = JSON.parse(fs.readFileSync(path.join(FX, "road.json"), "utf8")), reg0 = JSON.parse(fs.readFileSync(path.join(FX, "vehicles.json"), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const out = appFns(["peekCatItems", "roadForFlight", "fleetRoad", "upcomingFlight", "rollupStatus", "roadCatItems"], (A) => {
  const st = (items, id) => (items.find((m) => m.id === id) || {}).status;
  const dots = (reg) => { const fr = A.fleetRoad(A.roadForFlight(road0, 17), reg, 17); return { fr, items: A.peekCatItems(fr) }; };
  const o = [], t = (c, m) => o.push([c, m]);
  // (1) the real F17 data: both vehicles completed cryo, then moved
  const { fr, items } = dots(reg0), cryo = fr.categories.find((c) => c.id === "cryo").history;
  const idx = (v, re) => cryo.findIndex((h) => h.hardware === v && re.test(h.text));
  t(fr.vehicles.join() === "S44,B24" || ["S44", "B24"].every((v) => fr.vehicles.includes(v)), `Flight 17 Road lists ${fr.vehicles.join(" + ")}`);
  t(["S44", "B24"].every((v) => cryo.some((h) => h.hardware === v && h.complete === true && /cryo/i.test(h.text))), "each vehicle has its own completed cryo entry (S44 21 Nov, B24 23 Nov)");
  t(["S44", "B24"].every((v) => idx(v, /left Massey's|is at Mega Bay/) >= 0 && idx(v, /left Massey's|is at Mega Bay/) < idx(v, /completed/)), "REPRO GUARD: after the completion each vehicle's NEWEST Cryo entry is a plain move (the old rule read that as 'not done')");
  t(st(items, "cryo") === "done", `cryo dot for Flight 17 = ${st(items, "cryo")} (done)`);
  t(st(items, "pad") === "progress" && st(items, "raptor") === "pending" && st(items, "static") === "pending" && st(items, "faa") === "pending" && st(items, "date") === "pending", "the other dots are unchanged (pad progress, raptor/static/faa/date pending)");
  // (2) still needs EVERY vehicle: B24's completion removed → half
  const noB = clone(reg0); noB.vehicles.B24.events = noB.vehicles.B24.events.filter((e) => e.type !== "cryo_done");
  t(st(dots(noB).items, "cryo") === "progress", "booster not finished → cryo stays in progress");
  const noS = clone(reg0); noS.vehicles.S44.events = noS.vehicles.S44.events.filter((e) => e.type !== "cryo_done");
  t(st(dots(noS).items, "cryo") === "progress", "ship not finished → cryo stays in progress");
  // (3) H (6 Dec, Tusk): plain moves keep it complete (case 1 above), but a confirmed NEW test start does reopen the vehicle
  // (no "stays done forever"). Full cases: tests/test-cryo-reopen.js.
  const r2 = clone(reg0); r2.vehicles.B24.events.push({ ...clone(r2.vehicles.B24.events.find((e) => e.type === "cryo_start")), id: "fv-round2", key: "B24|cryo_start|r2", url: "https://x.com/RGVaerialphotos/status/9999999999999999991", post_id: "9999999999999999991", at: "2026-12-07T08:00:00.000Z", date: "7 Dec", text: "Booster 24 began cryo testing at Massey's (round 2).", sources: [] });
  t(st(dots(r2).items, "cryo") === "progress", "a confirmed later 'began cryo testing (round 2)' start reopens the booster → cryo in progress");
  // (4) an unconfirmed completion does not count
  const un = clone(reg0); const fr2 = A.fleetRoad(A.roadForFlight(road0, 17), un, 17);
  for (const c of fr2.categories) for (const h of c.history || []) if (h.hardware === "B24" && h.complete) h.trust = "unconfirmed";
  t(st(A.peekCatItems(fr2), "cryo") === "progress", "an unconfirmed completion does not count");
  return o;
});
for (const [c, m] of out) ok(c, m);
console.log(fails ? `\n❌ ${fails} check(s) failed` : "\n✅ all checks passed"); process.exit(fails ? 1 : 0);
