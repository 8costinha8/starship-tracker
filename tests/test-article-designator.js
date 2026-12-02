/* Prod 2 Dec: a news push for the S43.1 test tank was labelled and keyed as Ship 43
   (Flight 16). Exact post body "Ship 43.1 was cut in half at Massey's." must never map
   to S43, must be worded "Test tank S43.1 …", and must be feed-only (no phone push).
   Offline. APP_ROOT=<repo> runs the same checks against another checkout (e.g. prod base).
   node tests/test-article-designator.js */
const path = require("path");
const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.join(__dirname, "..");
const S = path.join(ROOT, "scripts");
const pp = require(path.join(S, "push-policy.js"));
const N = require(path.join(S, "news.js"));
const SC = require(path.join(S, "scope.js"));
let TA = null;
try { TA = require(path.join(S, "test-article.js")); } catch {}

let pass = 0, fail = 0;
const check = (ok, name) => { if (ok) { pass++; console.log(`✅ ${name}`); } else { fail++; console.log(`❌ ${name}`); } };
console.log(`app root: ${ROOT}${TA ? "" : " (no scripts/test-article.js — helper early-return checks skipped)"}`);

const EXACT = "Ship 43.1 was cut in half at Massey's.";
const AT = "2026-12-02T00:12:19.000Z"; // 00:12 UK 2 Dec
const VEH = ["B23", "S43"];
const ROAD = { flight: 16, vehicles: VEH };
const note = (body, at = AT) => ({ title: "🚀 Starship", body, at });
const afterQuiet = [{ title: "🚀 Starship", body: "Booster 23 rolled to the pad.", at: "2026-12-01T00:00:00.000Z", sent_at: "2026-12-01T00:00:00.000Z", verdict: "sent", key: "B23|transport|1 Dec" }];

// --- early returns on the shared parser (when present) ---
if (TA) {
  check(TA.vehicleKeyFromText("") === null && TA.vehicleKeyFromText(null) === null, "early return: empty / null text is not a vehicle");
  check(TA.dottedFromMatch("Flight 12.5 slipped", "Flight 12.5".match(/\b(?:(Ship|Booster|S|B)\s*)?(\d{2,3})\.(\d+)\b/i) && Object.assign([..."x"], { 0: "12.5", 1: undefined, 2: "12", 3: "5", index: "Flight ".length })) === null
    || TA.firstTestArticle("Flight 12.5 slipped") === null,
    "early return: 'Flight 12.5' is not a test article");
  check(TA.firstTestArticle("Flight 12.5 slipped") === null && TA.vehicleKeyFromText("Flight 12.5 slipped") === null, "early return: Flight 12.5 is not TA:S12.5 / S12");
  check(TA.firstTestArticle("The convoy travelled 43.1 km overnight.") === null && TA.vehicleKeyFromText("The convoy travelled 43.1 km overnight.") === null, "early return: '43.1 km' is a measurement, not a test article");
  check(TA.firstTestArticle("Block 18.1 of the tower") === null, "early return: 'Block 18.1' is not Booster 18.1");
}

// --- public API: dotted designators are test articles, never S43 / B18 ---
const cases = [
  [EXACT, "TA:S43.1", "exact 2 Dec post"],
  ["S43.1 was cut in half at Massey's.", "TA:S43.1", "S43.1"],
  ["Ship 43.1 was cut in half at Massey's.", "TA:S43.1", "Ship 43.1"],
  ["Booster 18.1 was scrapped at Massey's.", "TA:B18.1", "Booster 18.1"],
  ["B18.1 was scrapped at Massey's.", "TA:B18.1", "B18.1"],
  ["43.1 was cut in half at Massey's.", "TA:S43.1", "bare 43.1"],
];
for (const [text, want, label] of cases) {
  const v = pp.vehicleOf(text, VEH);
  const cls = pp.classify(note(text), { vehicles: VEH });
  check(v === want, `${label}: vehicleOf → ${want} (got ${v})`);
  check(cls.vehicle === want && cls.key.startsWith(want + "|") && !/\|S43\||^S43\|/.test(cls.key) && cls.key.indexOf("S43|") === -1, `${label}: classify key is ${cls.key}, not S43|…`);
  check(!SC.vehOf(text).includes("S43") && !SC.vehOf(text).includes("B18"), `${label}: scope.vehOf ${JSON.stringify(SC.vehOf(text))} does not include the flight vehicle`);
}

// --- plain flight vehicles still map ---
for (const [text, want, label] of [
  ["Ship 43 rolled to the launch site.", "S43", "Ship 43"],
  ["S43 rolled to the launch site.", "S43", "S43"],
  ["B18 rolled to the launch site.", "B18", "B18"],
  ["Booster 18 rolled to the launch site.", "B18", "Booster 18"],
]) {
  const v = pp.vehicleOf(text, VEH);
  check(v === want, `${label}: still maps to the real vehicle (got ${v})`);
  check(SC.vehOf(text).includes(want), `${label}: scope.vehOf includes ${want} (${JSON.stringify(SC.vehOf(text))})`);
}

// --- no false positives ---
check(pp.vehicleOf("Flight 12.5 slipped a day.", VEH) !== "TA:S12.5" && pp.vehicleOf("Flight 12.5 slipped a day.", VEH) !== "S12", `Flight 12.5 is not a test-article or Ship 12 key (got ${pp.vehicleOf("Flight 12.5 slipped a day.", VEH)})`);
check(pp.vehicleOf("The convoy travelled 43.1 km overnight.", VEH) !== "TA:S43.1" && pp.vehicleOf("The convoy travelled 43.1 km overnight.", VEH) !== "S43", `43.1 km is not a test-article or Ship 43 key (got ${pp.vehicleOf("The convoy travelled 43.1 km overnight.", VEH)})`);

// --- wording: never "Ship 43.1"; always "Test tank S43.1" ---
for (const [raw, want] of [
  [EXACT, "Test tank S43.1 was cut in half at Massey's."],
  ["S43.1 was cut in half at Massey's.", "Test tank S43.1 was cut in half at Massey's."],
  ["Booster 18.1 was scrapped at Massey's.", "Test tank B18.1 was scrapped at Massey's."],
  ["Test tank S43.1 was cut in half at Massey's.", "Test tank S43.1 was cut in half at Massey's."],
]) {
  const h = N.finishHeadline(raw);
  check(h.ok && h.text === want, `finishHeadline(${JSON.stringify(raw)}) → ${JSON.stringify(want)} (got ${JSON.stringify(h)})`);
  check(!/\bShip 43\.1\b/i.test(h.text || "") && !/\bBooster 18\.1\b/i.test(h.text || ""), `finishHeadline never says "Ship 43.1" / "Booster 18.1" (${h.text})`);
}

// grounded still accepts the rewritten headline against the source (no "test tank" in the tweet)
check(N.grounded("Test tank S43.1 was cut in half at Massey's", "S43.1 was cut in half at Massey's"), "grounded: rewritten 'Test tank' headline is accepted against a source that only says S43.1");

// decideNews produces the feed body from the exact headline Grok would have written
{
  const now = Date.parse(AT);
  const news = N.freshNewsState(now);
  news.seededAt = "2026-12-01T00:00:00.000Z"; // already seeded; this is not the first run
  const items = [{ key: "x:rgv-s431", title: "RGVaerialphotos post", text: EXACT, url: "https://x.com/RGVaerialphotos/status/2127918750943121637", publishedAt: AT, src: "RGVaerialphotos", tier: "trusted" }];
  const pushes = N.decideNews(items, [{ item: 1, push: true, dup: null, story: "s43-1-cut", headline: EXACT, reason: "test tank cut" }], news, now, () => {}, { road: ROAD });
  const body = pushes[0] && pushes[0].body;
  check(pushes.length === 1 && body === "Test tank S43.1 was cut in half at Massey's.", `decideNews feed body is "Test tank S43.1 …" (got ${JSON.stringify(body)})`);
}

// --- feed-only, no phone push (via classification, not send-path config) ---
{
  const cls = pp.classify(note(EXACT), { vehicles: VEH });
  const d = pp.decide(note(EXACT), afterQuiet, { now: Date.parse(AT), vehicles: VEH });
  check(cls.milestone === false && cls.feedOnly === true, `exact post is minor + feedOnly (milestone=${cls.milestone}, feedOnly=${cls.feedOnly}, type=${cls.type})`);
  check(d.push === false && /feed only/i.test(d.reason), `exact post: decide() is feed-only even after a quiet stretch (push=${d.push}, ${d.reason})`);
}
{
  const body = "Test tank S43.1 completed its cryo tests.";
  const cls = pp.classify(note(body, "2026-12-02T12:00:00Z"), { vehicles: VEH });
  const d = pp.decide(note(body, "2026-12-02T12:00:00Z"), [], { now: Date.parse("2026-12-02T12:00:00Z"), vehicles: VEH });
  check(cls.milestone === false && cls.vehicle === "TA:S43.1" && cls.feedOnly, `test-article cryo is not cryo_complete / not a milestone (type=${cls.type}, milestone=${cls.milestone})`);
  check(d.push === false && /feed only/i.test(d.reason), `test-article cryo: feed-only, no phone push (${d.reason})`);
}
{
  const body = "Ship 43 completed its cryo tests.";
  const cls = pp.classify(note(body, "2026-12-02T12:00:00Z"), { vehicles: VEH });
  const d = pp.decide(note(body, "2026-12-02T12:00:00Z"), [], { now: Date.parse("2026-12-02T12:00:00Z"), vehicles: VEH });
  check(cls.milestone === true && cls.vehicle === "S43" && cls.type === "cryo_complete" && d.push === true, `plain Ship 43 cryo is still a milestone that pushes (${cls.type}, push=${d.push})`);
}

// feedFlight must not file a test-article line onto Flight 16
{
  const tag = SC.feedFlight(ROAD, EXACT);
  check(tag.flight !== 16 && tag.other === true, `feedFlight(exact post) is not Flight 16 (got ${JSON.stringify(tag)})`);
  check(SC.feedFlight(ROAD, "Ship 43 rolled to the launch site.").flight === 16, "feedFlight(Ship 43) still tags Flight 16");
}

console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
