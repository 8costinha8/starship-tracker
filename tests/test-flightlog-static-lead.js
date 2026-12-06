// 6 Dec (Tusk VERIFY.md fix-forward 4): the Flight Log Static line shows the LEAD event (the six-engine firing), never a recap
// post folded into it (Blobifie's "completed its 6 engine static fire and has since been detanked"). FROZEN fixture only
// (live road.json at 08102ce). node tests/test-flightlog-static-lead.js
const fs = require("fs"), path = require("path"); const ROOT = path.join(__dirname, "..");
globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
const FL = require(path.join(ROOT, "scripts", "flightlog.js"));
let fails = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const road = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "b24-gigabay-row", "road-live-08102ce.json"), "utf8"));
const box = FL.boxes(road).static, lines = ((box.cards || []).find((c) => c.vehicle === "S43" || /43/.test(c.vehicle || "")) || { lines: [] }).lines.map((l) => `${l.day} | ${l.text}`);
ok(lines.length === 1 && lines[0] === "5 Dec | Ship 43 fired all six engines in a full-length static fire.", `Static · Ship 43 Flight Log line is the lead event (${JSON.stringify(lines)})`);
ok(!/detank|drained of propellant|6 engine/i.test(lines.join(" ")), "no recap wording ('drained of propellant', '6 engine') on the Static line");
const again = FL.boxes(JSON.parse(JSON.stringify(road))).static; ok(JSON.stringify(again) === JSON.stringify(box), "a second run gives the same box");
const cryo = FL.boxes(road).cryo; ok(cryo && (cryo.cards || []).some((c) => (c.lines || []).length >= 1), "the Cryo box still lists its completed tests");
ok(!JSON.stringify(FL.boxes(road)).includes("_rec"), "no internal marker leaks into the output");
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);
