// 6 Dec (Tusk, 18:45 UK checker run): the review rebuild (RR.applyToRoad) collapsed the Static pills into one
// "Round 1 · 4–5 Dec" six-engine pill, losing the "Round 2 · 5 Dec" lead pill that same-claim.js had added. The rebuild now
// writes the lead pill itself and the lead row never rewrites round 1's pill. Frozen fixtures only (road.json at 4f8061a,
// data/review-sources.json at 2028a38): rebuild -> lead -> rebuild -> rebuild, the pills stay identical.  node tests/test-static-pills-rebuild.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
const RR = require(path.join(ROOT, "scripts", "review-rules.js")), SC = require(path.join(ROOT, "scripts", "same-claim.js"));
let fails = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const clone = (x) => JSON.parse(JSON.stringify(x));
const road0 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "b23-unconfirmed", "road-live-4f8061a.json"), "utf8"));
const srcJ = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "static-fires-v4", "review-sources-2028a38.json"), "utf8"));
const sources = srcJ.sources || srcJ;
const sp = (road) => (road.review.pills || []).filter((p) => p.box === "static" && p.vehicleId === "S43").map((p) => `${p.id}|${p.label}|${p.text}`);
const road = clone(road0);
RR.applyToRoad(road, { sources, log: () => {} });
const a = sp(road);
ok(a.length === 1 && /static-f16-r1\|Round 1 · 4–5 Dec\|Ship 43 completed its first single engine static fire test\./.test(a[0]), `1 before the lead: one Round 1 pill, single-engine (${a.join(" ; ")})`);
const led = SC.leadNewestMilestone(road, { sources, log: () => {} });
ok(led.length === 1, `2 one lead row created (${led.map((l) => l.lead).join()})`);
const b = sp(road);
ok(b.length === 2 && /Round 2 · 5 Dec\|Ship 43 fired all six engines in a full-length static fire\./.test(b.join("\n")) && /r1\|Round 1 · 4–5 Dec\|Ship 43 completed its first single engine/.test(b.join("\n")), `3 after the lead: two pills, Round 1 single-engine + Round 2 six-engine (${b.join(" ; ")})`);
RR.applyToRoad(road, { sources, log: () => {} });
const c = sp(road);
ok(JSON.stringify(c.slice().sort()) === JSON.stringify(b.slice().sort()), `4 a review rebuild after the lead keeps the same two pills (${c.length})`);
RR.applyToRoad(road, { sources, log: () => {} });
const d = sp(road);
ok(JSON.stringify(d.slice().sort()) === JSON.stringify(c.slice().sort()), "5 a second rebuild changes nothing (stable)");
const again = SC.leadNewestMilestone(road, { sources, log: () => {} });
ok(again.length === 0 && JSON.stringify(sp(road).slice().sort()) === JSON.stringify(d.slice().sort()), "6 running the lead step again adds no pill and no row");
const lead = (road.categories.find((x) => x.id === "static").history || []).filter((h) => h.lead_rule === "newest-milestone");
ok(lead.length === 1, `7 exactly one lead row in the Static history (${lead.length})`);
const tg = (road.review.pills || []).filter((p) => p.box === "static" && p.vehicleId === "S43").map((p) => `${p.beatId}@${p.beatDate}`);
ok(tg.length === 2 && tg.every((t) => t === "x-2129248360901030299@5 Dec"), `8 both Static pills open the card at its lead row (${tg.join(" ; ")})`);
console.log(fails ? `\n${fails} failed` : "\nall pass"); process.exit(fails ? 1 : 0);
