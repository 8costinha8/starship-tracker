// Past-flight (Flight Log) Road boxes: a manual override wins for EVERY box type, shown as written (Tusk ruling, 30 Nov;
// "manual override wins", 15 Nov). road.box_overrides[n][box].latest replaces that box's past summary text and is never
// re-compacted: FAA, Pad, Cryo, Raptor, Static, Launch date and any other box. No network, no pushes, nothing written:
// node tests/test-past-override.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
let fails = 0; const check = (ok, m) => { console.log((ok ? "✅ " : "❌ ") + m); if (!ok) fails++; };
const start = app.indexOf("// A launched flight's milestone summary"), end = app.indexOf("// --- end past-road helpers ---");
const H = eval(`(() => {\n${app.slice(start, end)}\nreturn { pastSummary, pastRoadGroup }; })()`);
const base = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8"));
const N = 15, road = JSON.parse(JSON.stringify(base));
road.flight = 16; road.archive = { 14: base.archive["14"], 15: JSON.parse(JSON.stringify(base.archive["15"] || base.archive["14"])) };
// an extra box type the Road may add later (not one of the six): its override must win too
road.archive[N].summary.items.push({ box: "tiles", vehicle: "Ship 42", text: "Heat shield tiles completed on 2 Nov." });
const plain = H.pastSummary(road, N);
const boxes = [...new Set(plain.map((e) => e.box))];
check(["cryo", "raptor", "static", "pad", "faa", "tiles"].every((b) => boxes.includes(b)), `fixture: Flight ${N} past summary has cryo, raptor, static, pad, faa and an extra box (${boxes.join(", ")})`);
const OV = { cryo: "Cryo override 1 Mar", raptor: "Raptor override 2 Mar", static: "Static fire override 3 Mar", pad: "Pad override 4 Mar", faa: "Licence modified 5 Mar", tiles: "Tiles override 6 Mar" };
// one box overridden at a time: only that box changes, shown verbatim (text and the only tier)
for (const [box, latest] of Object.entries(OV)) {
  const r = JSON.parse(JSON.stringify(road)); r.box_overrides = { [N]: { [box]: { latest } } };
  const got = H.pastSummary(r, N), mine = got.filter((e) => e.box === box), others = got.filter((e) => e.box !== box);
  const before = plain.filter((e) => e.box !== box);
  check(mine.length > 0 && mine.every((e) => e.text === latest && Array.isArray(e.tiers) && e.tiers.length === 1 && e.tiers[0] === latest),
    `${box}: box_overrides[${N}].${box}.latest wins, uncompacted (${mine.map((e) => JSON.stringify(e.text)).join(", ")})`);
  check(JSON.stringify(others.map((e) => [e.box, e.vehicle, e.text])) === JSON.stringify(before.map((e) => [e.box, e.vehicle, e.text])), `${box}: no other box changes`);
}
// the Launch date box (past Road, built from the logged liftoff, not from the summary): its override wins too
{ const FL = [{ n: N, date: "2026-11-13T22:47:36Z", pad: "Pad 2" }], g0 = H.pastRoadGroup(road, N, FL, []), d0 = g0.cards.find((c) => c.box === "date");
  const r = JSON.parse(JSON.stringify(road)); r.box_overrides = { [N]: { date: { latest: "Launch date override 7 Mar" } } };
  const g = H.pastRoadGroup(r, N, FL, []), d = g.cards.find((c) => c.box === "date");
  check(!!d0 && !!d && d.text === "Launch date override 7 Mar" && d.iso === d0.iso, `date: box_overrides[${N}].date.latest wins on the Launch date box, as written (${d && JSON.stringify(d.text)}; was ${d0 && JSON.stringify(d0.text)})`);
  check(JSON.stringify(g.cards.filter((c) => c.box !== "date").map((c) => c.text)) === JSON.stringify(g0.cards.filter((c) => c.box !== "date").map((c) => c.text)), "date: no other box changes"); }
// all at once (string key, as JSON gives it)
{ const r = JSON.parse(JSON.stringify(road)); r.box_overrides = { [String(N)]: Object.fromEntries(Object.entries(OV).map(([b, latest]) => [b, { latest }])) };
  const got = H.pastSummary(r, N);
  check(got.filter((e) => OV[e.box]).every((e) => e.text === OV[e.box] && e.tiers.length === 1), "all six overrides at once: every box shows its own override verbatim"); }
// no usable override → the box keeps its normal (compact) wording
{ const r = JSON.parse(JSON.stringify(road)); r.box_overrides = { [N]: { cryo: { latest: "   " }, raptor: {} } };
  check(JSON.stringify(H.pastSummary(r, N).map((e) => e.text)) === JSON.stringify(plain.map((e) => e.text)), "blank / missing latest → no change"); }
// another flight's override never applies
{ const r = JSON.parse(JSON.stringify(road)); r.box_overrides = { 14: { cryo: { latest: "Flight 14 only" } } };
  check(!H.pastSummary(r, N).some((e) => e.text === "Flight 14 only"), "another flight's override is never used"); }
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
