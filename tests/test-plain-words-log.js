// 6 Dec (Tusk VERIFY.md fix-forward 5, Bernardo: plain words a non-expert understands). Display only, for PAST-FLIGHT / Flight Log
// text and the Updates feed; the upcoming Road card wording (RoadRules.plainWords) is NOT changed by this layer.
// FROZEN fixture only (live road.json at 08102ce).  node tests/test-plain-words-log.js
const fs = require("fs"), path = require("path"); const ROOT = path.join(__dirname, "..");
const { appFns } = require(path.join(ROOT, "scripts", "app-fns-test-helper.js"));
globalThis.RoadPick = require(path.join(ROOT, "scripts", "road-pick.js"));
globalThis.RoadMoveRoute = require(path.join(ROOT, "scripts", "move-route.js"));
const RR = globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
const FL = require(path.join(ROOT, "scripts", "flightlog.js"));
let n = 0, fails = 0; const ok = (c, m) => { n++; console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const road = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "b24-gigabay-row", "road-live-08102ce.json"), "utf8"));
const L = RR.plainWordsLog, eq = (a, b) => ok(L(a) === b, `${JSON.stringify(a)} → ${JSON.stringify(L(a))}`);
eq("NSF reports two tests that day. SpaceX has not stated a result.", "NASASpaceflight reports two tests that day. SpaceX has not said what the result was.");
eq("Booster 23 rolled back to the production site after cryo testing.", "Booster 23 rolled back to the Starbase build site after cryo testing.");
eq("Pad 2 deluge system part-testing completed.", "Pad 2's water-spray system, which protects the launch mount, was partly tested.");
eq("Ship 43 was set for static fire as Booster 24 prepped for KSC.", "Ship 43 was set for static fire as Booster 24 prepped for Kennedy Space Center.");
eq("Test tank S43.1 was cut in half at Massey's.", "Ship 43's test tank was cut in half at Massey's.");
eq("Booster LOX landing tank test article was scrapped at Massey's.", "Booster liquid oxygen landing tank test article was scrapped at Massey's.");
eq("Booster 24 entered Hwy4 and headed to Massey's.", "Booster 24 entered Highway 4 and headed to Massey's.");
eq("Ship 42 returned to the Mega Bay at Starbase Production Site.", "Ship 42 returned to the Mega Bay at Starbase Production Site.");
// the Road cards' own table (upcoming card wording) is untouched by the new layer
ok(RR.plainWords("NSF reports a test at the production site, Pad 2 deluge system part-testing, KSC.") === "NSF reports a test at the production site, Pad 2 deluge system part-testing, KSC.", "RoadRules.plainWords (Road cards) does not use the Flight Log / past-flight swaps");
// Flight Log, frozen live road
const b = FL.boxes(road), lines = (id) => (b[id].cards || []).flatMap((c) => (c.lines || []).map((l) => `${c.vehicle} | ${l.day} | ${l.text}`));
const cryo = lines("cryo"), rap = lines("raptor"), pad = lines("pad");
ok(cryo.some((t) => /^S43 \| 23 Oct \| Cryo proof testing completed at Massey's\. NASASpaceflight reports two tests that day\. SpaceX has not said what the result was\.$/.test(t)), "Flight Log Cryo: NSF / 'has not stated a result' in plain words");
ok(rap.includes("B23 | 30 Oct | Booster 23 began engine installation.") /* 7 Dec: a full sentence (s43-recap-fix #4) */ && !rap.some((t) => /18 Oct|production site/.test(t)), "Flight Log Raptor: B23 line is dated 30 Oct like the box's 'From 30 Oct' (no 18 Oct 'production site' line) (" + JSON.stringify(rap) + ")");
ok(pad.some((t) => /^pad \| 5 Dec \| Pad 2's water-spray system, which protects the launch mount, was partly tested\.$/i.test(t)) || pad.some((t) => /5 Dec \| Pad 2's water-spray system/.test(t)), "Flight Log Pad: deluge line in plain words");
const shown = Object.keys(b).flatMap((id) => lines(id)).join("\n");
ok(!/\bNSF\b|deluge|production site/.test(shown), "no NSF / deluge / production site left in any Flight Log line shown");
const pill = (road.review.pills || []).find((p) => p.box === "raptor" && p.vehicleId === "B23");
ok(pill && /^From 30 Oct$/.test(pill.label), `the Road pill is still ${pill && pill.label} (agrees with the Flight Log date)`);
// app.js: Updates feed + past-flight text + the unchanged upcoming Road cards
let res = [];
appFns(["buildFeed", "rtfCards", "pastSummary", "pastRoadGroup", "pastRoadFlights"], (A) => {
  res = [];
  const feed = A.buildFeed(JSON.parse(JSON.stringify(road))), txt = feed.rows.filter((r) => r.post).map((r) => r.post.h.text);
  res.push([!txt.some((t) => /\bLOX\b|S43\.1|\bKSC\b/.test(t)), "Updates feed: no LOX / S43.1 / KSC in the shown news text"]);
  res.push([txt.includes("Ship 43's test tank was cut in half at Massey's.") || !/test tank/i.test(JSON.stringify(road.feed_items.map((f) => f.flight))), "Updates feed: 'Ship 43's test tank was cut in half at Massey's.' where shown (" + txt.filter((t) => /test tank|liquid oxygen|Kennedy/.test(t)).join(" | ") + ")"]);
  const cards = A.rtfCards(JSON.parse(JSON.stringify(road))).filter((p) => p && !p.empty && p.h);
  const padCard = cards.find((p) => p.cat.name === "Pad activity · Launch pad");
  res.push([padCard && /deluge system part-testing/.test(JSON.stringify(padCard.h)), "upcoming Road card wording unchanged: Pad · Launch pad keeps 'deluge system part-testing' (" + (padCard && (padCard.h.card_text || padCard.h.text)) + ")"]);
  return true;
});
for (const [c, m] of res) ok(c, m);
console.log(`\n${n - fails}/${n} passed`); process.exit(fails ? 1 : 0);
