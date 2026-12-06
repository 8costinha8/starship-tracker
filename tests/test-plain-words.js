// F (6 Dec, Bernardo via Tusk, every Road card): plain words, no jargon, display only (RoadRules.plainWords via app.js
// plainCards / plainText). FROZEN fixture: tests/fixtures/b23-unconfirmed (live road.json at 4f8061a). node tests/test-plain-words.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const { appFns } = require(path.join(ROOT, "scripts", "app-fns-test-helper.js"));
globalThis.RoadPick = require(path.join(ROOT, "scripts", "road-pick.js"));
globalThis.RoadMoveRoute = require(path.join(ROOT, "scripts", "move-route.js"));
const RR = globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
let fails = 0, n = 0; const ok = (c, m) => { n++; console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const cases = [
  ["TFRs active for potential Flight 16 static fires.", "Airspace closures active for potential Flight 16 static fires."],
  ["STATIC FIRE: Ship 43 completed its first single engine static fire test.", "Ship 43 completed its first single-engine static fire."],
  ["Ship 43 has moved to the Massey outpost for SF.", "Ship 43 has moved to Massey's for static fire."],
  ["Ship 43 was detanked after the test.", "Ship 43 was drained of propellant after the test."],
  ["Back inside Megabay2 after the WDR.", "Back inside Mega Bay 2 after the fuelling rehearsal."],
  ["Spin prime on the OLM with the QD arm retracted.", "Engine spin-up test on the launch mount with the fuelling arm retracted."],
  ["Ship 43 fired all six engines in a full-length static fire.", "Ship 43 fired all six engines in a full-length static fire."],
  ["Starlink satellites deployed.", "Starlink satellites deployed."],
  ["Ship 43 rolled to Massey for static fire tests.", "Ship 43 rolled to Massey's for static fire tests."],
  ["Back from Massey's.", "Back from Massey's."],
];
for (const [a, b] of cases) ok(RR.plainWords(a) === b, `plainWords("${a}") → "${RR.plainWords(a)}"`);
const JARGON = /\bTFRs?\b|\bWDR\b|\bSF\b|\bOLM\b|\bQD\b|\bGSE\b|\bLOX\b|detank|Massey outpost|single engine\b|^\s*STATIC FIRE\s*:/i;
const road = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "b23-unconfirmed", "road-live-4f8061a.json"), "utf8"));
const stored = JSON.stringify(road.categories.find((c) => c.id === "static"));
ok(/TFRs/.test(stored) && /single engine/.test(stored), "fixture: the stored Static rows still carry 'TFRs' / 'single engine' (display-only rule)");
const res = appFns(["rtfCards"], (A) => A.rtfCards(road).filter((p) => p && !p.empty && p.h).map((p) => ({ name: p.cat.name, lines: [p.h.card_text || p.h.x_text || p.h.text, ...(p.h.updates || []).map((u) => u.card_text || u.text)] })));
const st = res.find((c) => c.name === "Static fires · Ship 43");
ok(st && st.lines.length > 1, `Static fires · Ship 43 card found with ${st ? st.lines.length : 0} lines`);
const bad = res.flatMap((c) => c.lines.filter((l) => JARGON.test(String(l || ""))).map((l) => c.name + ": " + l));
ok(!bad.length, "no Road card headline or Earlier update shows jargon" + (bad.length ? " (got " + bad.join(" | ") + ")" : ""));
ok(st && st.lines.some((l) => /single-engine static fire\.?$/.test(l)), "the single-engine line reads 'single-engine static fire' (no 'test')");
const app = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
ok(/className="callout-latest">\{road\.review \? wordSafeLine\(plainText\(boxLine\(m\)\)/.test(app) && /rev-pill-text">\{plainText\(/.test(app), "Page 1 box lines and pills go through plainText");
console.log(fails ? `\n❌ ${fails} of ${n} failed` : `\n✅ all ${n} checks passed`); process.exit(fails ? 1 : 0);
