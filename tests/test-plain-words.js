// F (6 Dec, Bernardo via Tusk): plain words, no jargon, display only (RoadRules.plainWords).
// Road cards: app.js plainCards / plainText. Flight Log lines: scripts/flightlog.js plainBox (Tusk yes, 6 Dec 18:30 UK).
// Past-flight / Flight Log wording only for the Flight Log path; the upcoming Road card path is unchanged here.
// FROZEN fixture: tests/fixtures/b23-unconfirmed (live road.json at 4f8061a). node tests/test-plain-words.js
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
  // Flight Log line (Blobifie, 5 Dec): jargon is rewritten; trailing "!!" is tidied because this is now our wording, not a verbatim quote
  ["Ship 43 has completed its 6 engine static fire test and has since been detanked!!", "Ship 43 has completed its 6 engine static fire and has since been drained of propellant."],
  // a verbatim source quote that already ended with "!!" and needed no rewrite keeps the bangs
  ["Ship 43 has completed a six-engine static fire at Massey's!!", "Ship 43 has completed a six-engine static fire at Massey's!!"],
  // our wording (the "STATIC FIRE:" prefix is stripped) tidies a trailing "!!" we would otherwise leave on the rewrite
  ["STATIC FIRE: done!!", "Done."],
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

// Flight Log lines (boxes()), frozen mini-road + the committed preview road.json. Pills / status are unchanged.
const FL = require(path.join(ROOT, "scripts", "flightlog.js"));
const mini = { flight: 16, vehicles: ["S43", "B23"], categories: [{ id: "static", name: "Static fires", history: [{
  id: "x-test", date: "5 Dec", at: "2026-12-05T16:15:43.000Z", hardware: "S43", flight: 16, trust: "trusted", complete: true,
  milestone: { phase: "completed", type: "static_fire", hardware: "S43" },
  text: "Ship 43 fired all six engines in a full-length static fire.",
  log_text: "Ship 43 fired all six engines in a full-length static fire.",
  updates: [{ date: "5 Dec", at: "2026-12-05T18:33:44.000Z", trust: "trusted",
    text: "Ship 43 has completed its 6 engine static fire test and has since been detanked!!",
    card_text: "Ship 43 has completed its 6 engine static fire test and has since been detanked!!" }]
}] }] };
const flMini = FL.boxes(mini);
const s43mini = ((flMini.static && flMini.static.cards) || []).find((c) => c.vehicle === "S43");
const miniLines = s43mini ? s43mini.lines.map((l) => l.text) : [];
ok(miniLines.some((t) => t === "Ship 43 has completed its 6 engine static fire and has since been drained of propellant."),
  "Flight Log (frozen mini): the detanked!! line is shown in plain words, with the doubled bangs tidied (got " + JSON.stringify(miniLines) + ")");
ok(flMini.static && flMini.static.status === "progress" && flMini.static.statusText === "In progress",
  "Flight Log (frozen mini): the status pill is unchanged (In progress)");
ok(/detanked!!/.test(JSON.stringify(mini.categories)), "Flight Log (frozen mini): the stored text still has 'detanked!!' (display only)");

const previewRoad = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8"));
const storedStatic = JSON.stringify(previewRoad.categories.find((c) => c.id === "static"));
ok(/has since been detanked!!/.test(storedStatic), "preview road.json still stores the Blobifie 'detanked!!' line (display only)");
const flPrev = FL.boxes(previewRoad);
const s43prev = ((flPrev.static && flPrev.static.cards) || []).find((c) => c.vehicle === "S43");
const prevLines = s43prev ? s43prev.lines.map((l) => l.text) : [];
ok(prevLines.length === 1 && prevLines[0] === "Ship 43 fired all six engines in a full-length static fire.",
  "Flight Log (live road.json): the Static line is the lead event (six-engine firing), not the folded-in detank recap (6 Dec fix-forward 4; the recap wording is still plain in the frozen mini case above) (got " + JSON.stringify(prevLines) + ")");
ok(!prevLines.some((t) => /detank|!!/.test(t)), "Flight Log (preview road.json): no Flight Log Static · Ship 43 line still shows 'detank' or '!!'");
ok(flPrev.static && flPrev.static.statusText === "In progress", "Flight Log (preview road.json): the Static pill is still In progress (no layout/pill change)");

console.log(fails ? `\n❌ ${fails} of ${n} failed` : `\n✅ all ${n} checks passed`); process.exit(fails ? 1 : 0);
