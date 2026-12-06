// 6 Dec: summary-guard was re-adding needs-review item x-2129248360901030299 on every checker run, because it treated
// the SpaceX 6 Dec 17:15 same_event recap on the Static lead row as a new long headline. Frozen fixture only
// (the lead row and its folded recaps, taken from road.json at 9a94d1d).  node tests/test-summary-guard-recap.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const SG = require(path.join(ROOT, "scripts", "summary-guard.js"));
const road0 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "summary-guard-recap", "road-lead-spacex-recap.json"), "utf8"));
let fails = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const lead = (road0.categories[0].history || []).find((h) => h.id === "x-2129248360901030299");
const recap = (lead.updates || []).find((u) => /SpaceX\/status\/2129625872361525345/.test(u.url || ""));
ok(lead && recap && recap.same_event === true && recap.text === "Full duration six-engine static fire with Starship 43" && recap.text.length === 53,
  `fixture has the SpaceX same_event recap on the lead row (${recap && recap.text} / ${recap && recap.text.length} chars)`);
const road = JSON.parse(JSON.stringify(road0));
const r = SG.guardRoad(road, { now: "2026-12-06T19:15:33.424Z" });
const hit = (r.review || []).filter((x) => x && x.id === "x-2129248360901030299");
ok(hit.length === 0, `guardRoad does not flag the lead row for the same_event recap (got ${JSON.stringify(hit)})`);
ok(!(r.flagged || []).some((x) => x.id === "x-2129248360901030299"), "the lead row is not in flagged either");
// a real newer update that is NOT a same_event recap is still flagged when it is over the one-line limit
const road2 = JSON.parse(JSON.stringify(road0));
road2.categories[0].history[0].updates = [{ at: "2026-12-06T18:00:00.000Z", text: "Ship 43 is rolled back and detanked after the six-engine firing.", url: "https://x.com/example/status/1" }];
const r2 = SG.guardRoad(road2, { now: "2026-12-06T19:15:33.424Z" });
ok((r2.review || []).some((x) => x.type === "summary_long" && x.id === "x-2129248360901030299" && x.field === "updates" && /detanked/.test(x.text)),
  "a genuine newer update (not a same_event recap) is still flagged when it is over 38 characters");
console.log(fails ? `\n${fails} failed` : "\nall passed"); process.exit(fails ? 1 : 0);
