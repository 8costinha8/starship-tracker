// H (6 Dec, Tusk, every flight): when does a finished vehicle test reopen? Same rule in peekCatItems (next-flight dots)
// and rollupStatus (current-flight section status), app.js vehicleTestDone:
//   1. plain moves after completion ("left Massey's", "is at Mega Bay 2", rollouts, "round 2" rolls) never reopen it;
//   2. a confirmed new test start (registry cryo_start, "began … cryo testing") DOES reopen it;
//   3. a "round 2" entry that is really the static-fire trip (S43, 4 Dec) does NOT reopen cryo;
//   4. rollupStatus follows the same rule as peekCatItems.
// FROZEN fixtures only: fixtures/f17-cryo-done (road + vehicles, 6 Dec 17:40 UK) and tests/fixtures/b23-unconfirmed
// (live road.json at 4f8061a). Nothing read live, nothing written.  node tests/test-cryo-reopen.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), FX = path.join(ROOT, "fixtures", "f17-cryo-done");
const { appFns } = require(path.join(ROOT, "scripts", "app-fns-test-helper.js"));
globalThis.RoadPick = require(path.join(ROOT, "scripts", "road-pick.js"));
globalThis.RoadMoveRoute = require(path.join(ROOT, "scripts", "move-route.js"));
globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
let fails = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const f17road = JSON.parse(fs.readFileSync(path.join(FX, "road.json"), "utf8")), reg0 = JSON.parse(fs.readFileSync(path.join(FX, "vehicles.json"), "utf8"));
const f16road = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "b23-unconfirmed", "road-live-4f8061a.json"), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const out = appFns(["peekCatItems", "roadForFlight", "fleetRoad", "rollupStatus", "vehicleTestDone"], (A) => {
  const o = [], t = (c, m) => o.push([!!c, m]);
  const st = (items, id) => (items.find((m) => m.id === id) || {}).status;
  const f17 = (reg) => A.fleetRoad(A.roadForFlight(f17road, 17), reg, 17);
  const cryoOf = (r) => r.categories.find((c) => c.id === "cryo");
  const both = (r) => ({ peek: st(A.peekCatItems(r), "cryo"), roll: A.rollupStatus(cryoOf(r), r) });
  const addCryo = (r, h) => ({ ...r, categories: r.categories.map((c) => c.id === "cryo" ? { ...c, history: [h, ...(c.history || [])] } : c) });
  const ev = (reg, v, e) => { const r = clone(reg); r.vehicles[v].events.push({ id: "fv-h-" + e.date.replace(/\W/g, ""), url: "https://x.com/RGVaerialphotos/status/99999999999999" + (r.vehicles[v].events.length + 10), post_id: "9", sources: [], ...e }); return r; };

  // 1. plain moves after completion never reopen
  const b1 = both(f17(reg0));
  t(b1.peek === "done" && b1.roll === "done", `1a F17 real data (moves after both completions): peek ${b1.peek}, rollup ${b1.roll} (done, done)`);
  const moves = ["Booster 24 left Massey's.", "Booster 24 is at Mega Bay 2.", "Booster 24 rolled out to the launch site.", "Booster 24 rolled out to Massey's for cryo testing (round 2)."];
  for (const [i, text] of moves.entries()) {
    const r = addCryo(f17(reg0), { id: "h1-" + i, at: "2026-12-06T10:0" + i + ":00.000Z", date: "6 Dec", text, trust: "trusted", flight: 17, hardware: "B24", kind: "fleet" });
    const b = both(r); t(b.peek === "done" && b.roll === "done", `1b plain move "${text}" after completion keeps cryo done (peek ${b.peek}, rollup ${b.roll})`);
  }
  // 2. a confirmed new test start reopens
  const r2 = f17(ev(reg0, "B24", { type: "cryo_start", at: "2026-12-07T08:00:00.000Z", date: "7 Dec", text: "Booster 24 began cryo testing at Massey's (round 2).", key: "B24|cryo_start|r2" }));
  const b2 = both(r2); t(b2.peek === "progress" && b2.roll !== "done", `2a registry cryo_start round 2 after completion reopens B24 (peek ${b2.peek}, rollup ${b2.roll})`);
  const r2b = addCryo(f17(reg0), { id: "h2b", at: "2026-12-07T09:00:00.000Z", date: "7 Dec", text: "Ship 44 started a second round of cryo proof testing at Massey's.", trust: "trusted", flight: 17, hardware: "S44" });
  const b2b = both(r2b); t(b2b.peek === "progress" && b2b.roll !== "done", `2b text-only "started a second round of cryo proof testing" reopens S44 (peek ${b2b.peek}, rollup ${b2b.roll})`);
  const r2c = f17(ev(ev(reg0, "B24", { type: "cryo_start", at: "2026-12-07T08:00:00.000Z", date: "7 Dec", text: "Booster 24 began cryo testing at Massey's (round 2).", key: "B24|cryo_start|r2" }), "B24", { type: "cryo_done", at: "2026-12-08T08:00:00.000Z", date: "8 Dec", text: "Booster 24 completed its second round of cryo testing.", key: "B24|cryo_done|r2" }));
  const b2c = both(r2c); t(b2c.peek === "done" && b2c.roll === "done", `2c the reopened round completing makes it done again (peek ${b2c.peek}, rollup ${b2c.roll})`);
  const un = addCryo(f17(reg0), { id: "h2u", at: "2026-12-07T09:00:00.000Z", date: "7 Dec", text: "Ship 44 began cryo testing at Massey's (round 2).", trust: "unconfirmed", flight: 17, hardware: "S44" });
  t(both(un).peek === "done", "2d an UNCONFIRMED start does not reopen");
  // 3. the static-fire trip labelled "round 2" does not reopen cryo (S43, Flight 16, 4 Dec)
  const cur = f16road, cc = cryoOf(cur);
  const s43r2 = (cc.history || []).find((h) => h.hardware === "S43" && /round 2/i.test(h.text || ""));
  t(s43r2 && /^2026-12-04/.test(s43r2.at || ""), `3a fixture: S43's newest cryo entry is the 4 Dec "round 2" roll (${s43r2 && s43r2.text})`);
  t(A.rollupStatus(cc, cur) === "done", `3b Flight 16 cryo rollup stays done with the 4 Dec round-2 roll (${A.rollupStatus(cc, cur)})`);
  t(A.vehicleTestDone((cc.history || []).filter((h) => h.trust !== "unconfirmed"), "cryo", cur).S43 === true, "3c S43 cryo stays done");
  const fake = addCryo(cur, { ...clone(s43r2), id: "h3", text: "Ship 43 began cryo testing at Massey's (round 2).", at: "2026-12-04T17:40:00.000Z" });
  t(A.rollupStatus(cryoOf(fake), fake) === "done", "3d even worded as 'began cryo testing (round 2)', a 4 Dec entry followed by S43's static fire within 4 days does not reopen cryo");
  const named = addCryo(cur, { ...clone(s43r2), id: "h3n", text: "Ship 43 began proof testing at Massey's ahead of its static fire (round 2).", at: "2026-11-10T10:00:00.000Z" });
  t(A.rollupStatus(cryoOf(named), named) === "done", "3e an entry that names the static fire does not reopen cryo");
  const real = addCryo(cur, { ...clone(s43r2), id: "h3r", text: "Ship 43 began cryo testing at Massey's (round 2).", at: "2026-11-10T10:00:00.000Z", date: "10 Nov" });
  t(A.rollupStatus(cryoOf(real), real) !== "done", "3f control: the same start with no static fire after it DOES reopen cryo");
  // 4. rollupStatus == peekCatItems on every case above
  const all = [f17(reg0), r2, r2b, r2c].map(both);
  t(all.every((b) => (b.peek === "done") === (b.roll === "done")), "4 rollupStatus and peekCatItems agree on every F17 case (" + all.map((b) => b.peek + "/" + b.roll).join(", ") + ")");
  return o;
});
for (const [c, m] of out) ok(c, m);
console.log(fails ? `\n❌ ${fails} check(s) failed` : `\n✅ all ${out.length} checks passed`); process.exit(fails ? 1 : 0);
