/* Prod 2 Dec: a news push for the S43.1 test tank was labelled and keyed as Ship 43
   (Flight 16). Exact post body "Ship 43.1 was cut in half at Massey's." must never map
   to S43, must be worded "Test tank S43.1 …", and must be feed-only (no phone push).
   Bare decimals ("13.30 UTC", "99.9%") are not test tanks and must not steal a push.
   Offline. APP_ROOT=<repo> runs the same checks against another checkout (e.g. prod base).
   node tests/test-article-designator.js */
const path = require("path");
const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.join(__dirname, "..");
const S = path.join(ROOT, "scripts");
const pp = require(path.join(S, "push-policy.js"));
const N = require(path.join(S, "news.js"));
const SC = require(path.join(S, "scope.js"));
const scopeNamed = require(path.join(S, "summary-scope.js"));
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
  // Assert each helper on its own (no ||): a wrong dottedFromMatch must fail this test.
  check(TA.dottedFromMatch(null) === null, "early return: dottedFromMatch(null) is null");
  check(TA.firstTestArticle("Flight 12.5 slipped") === null, "early return: firstTestArticle('Flight 12.5 slipped') is null");
  check(TA.vehicleKeyFromText("Flight 12.5 slipped") === null, "early return: vehicleKeyFromText('Flight 12.5 slipped') is null");
  check(TA.firstTestArticle("The convoy travelled 43.1 km overnight.") === null && TA.vehicleKeyFromText("The convoy travelled 43.1 km overnight.") === null, "early return: '43.1 km' is a measurement, not a test article");
  check(TA.firstTestArticle("Block 18.1 of the tower") === null, "early return: 'Block 18.1' is not Booster 18.1");

  // displayName
  check(TA.displayName("TA:S43.1") === "Test tank S43.1", `displayName(TA:S43.1) → Test tank S43.1 (got ${JSON.stringify(TA.displayName("TA:S43.1"))})`);
  check(TA.displayName("S43") === "Ship 43", `displayName(S43) → Ship 43 (got ${JSON.stringify(TA.displayName("S43"))})`);
  check(TA.displayName("B18") === "Booster 18", `displayName(B18) → Booster 18 (got ${JSON.stringify(TA.displayName("B18"))})`);
  check(TA.displayName("Ship 43.1") === "Test tank S43.1", `displayName('Ship 43.1') → Test tank S43.1 (got ${JSON.stringify(TA.displayName("Ship 43.1"))})`);

  // rewriteTestTanks empty and already-labelled
  check(TA.rewriteTestTanks("") === "", "rewriteTestTanks empty string returns empty");
  check(TA.rewriteTestTanks() === "", "rewriteTestTanks missing text returns empty");
  check(TA.rewriteTestTanks("Test tank S43.1 was cut in half at Massey's.") === "Test tank S43.1 was cut in half at Massey's.", "rewriteTestTanks already-labelled returns the same string");

  // isTestArticleFeedOnly empty and non-TA
  check(TA.isTestArticleFeedOnly("", null) === false, "isTestArticleFeedOnly empty text is false");
  check(TA.isTestArticleFeedOnly(null) === false, "isTestArticleFeedOnly missing args is false");
  check(TA.isTestArticleFeedOnly("Ship 43 was cut in half at Massey's.", "S43") === false, "isTestArticleFeedOnly non-TA (plain Ship 43) is false");
}

// --- public API: dotted *prefixed* designators are test articles, never S43 / B18 ---
const cases = [
  [EXACT, "TA:S43.1", "exact 2 Dec post"],
  ["S43.1 was cut in half at Massey's.", "TA:S43.1", "S43.1"],
  ["Ship 43.1 was cut in half at Massey's.", "TA:S43.1", "Ship 43.1"],
  ["Booster 18.1 was scrapped at Massey's.", "TA:B18.1", "Booster 18.1"],
  ["B18.1 was scrapped at Massey's.", "TA:B18.1", "B18.1"],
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

// --- no false positives (measurements, flight/version decimals, units) ---
const UNTAGGED = [
  "13.30 UTC",
  "99.9%",
  "T+43.1",
  "150.5 tons",
  "$12.5M",
  "Starlink 31.4",
  "Raptor 3.1",
  "v3.1",
];
for (const phrase of UNTAGGED) {
  const v = pp.vehicleOf(phrase, VEH);
  const ta = TA ? TA.firstTestArticle(phrase) : null;
  const rewritten = TA ? TA.rewriteTestTanks(phrase) : phrase;
  check(ta === null, `stay untagged: firstTestArticle(${JSON.stringify(phrase)}) is null`);
  check(!/^TA:/.test(v || ""), `stay untagged: vehicleOf(${JSON.stringify(phrase)}) is not a test article (got ${v})`);
  check(!/test tank/i.test(rewritten) && rewritten === phrase, `stay untagged: rewriteTestTanks leaves ${JSON.stringify(phrase)} unchanged (got ${JSON.stringify(rewritten)})`);
}

check(pp.vehicleOf("Flight 12.5 slipped a day.", VEH) !== "TA:S12.5" && pp.vehicleOf("Flight 12.5 slipped a day.", VEH) !== "S12", `Flight 12.5 is not a test-article or Ship 12 key (got ${pp.vehicleOf("Flight 12.5 slipped a day.", VEH)})`);
check(pp.vehicleOf("The convoy travelled 43.1 km overnight.", VEH) !== "TA:S43.1" && pp.vehicleOf("The convoy travelled 43.1 km overnight.", VEH) !== "S43", `43.1 km is not a test-article or Ship 43 key (got ${pp.vehicleOf("The convoy travelled 43.1 km overnight.", VEH)})`);
check(pp.vehicleOf("43.1 was cut in half at Massey's.", VEH) !== "TA:S43.1", `bare 43.1 is not a test article (got ${pp.vehicleOf("43.1 was cut in half at Massey's.", VEH)})`);
if (TA) check(TA.firstTestArticle("43.1 was cut in half at Massey's.") === null, "bare 43.1: firstTestArticle is null");

// --- a real milestone that also mentions a clock/percent/mass still pushes as S43 ---
{
  const body = "Ship 43 static fire opens at 13.30 UTC";
  const v = pp.vehicleOf(body, VEH);
  const cls = pp.classify(note(body), { vehicles: VEH });
  const d = pp.decide(note(body), afterQuiet, { now: Date.parse(AT), vehicles: VEH });
  check(v === "S43", `'Ship 43 static fire opens at 13.30 UTC' vehicleOf is S43 (got ${v})`);
  check(cls.vehicle === "S43" && cls.feedOnly !== true, `'Ship 43 static fire opens at 13.30 UTC' classify stays S43, not feed-only (vehicle=${cls.vehicle}, feedOnly=${cls.feedOnly}, type=${cls.type})`);
  check(d.push === true, `'Ship 43 static fire opens at 13.30 UTC' still pushes as S43 (push=${d.push}, ${d.reason})`);
}

// --- headline 'opens at 13.30 UTC' is unchanged (no "Test tank S13.30") ---
{
  const raw = "Static fire window opens at 13.30 UTC";
  const h = N.finishHeadline(raw);
  const rewritten = TA ? TA.rewriteTestTanks(raw) : raw;
  // finishHeadline may add a period / reject a fragment; the clock must not become a test tank.
  check(!/test tank/i.test(h.text || "") && /opens at 13\.30 UTC/.test(h.text || raw), `headline 'opens at 13.30 UTC' unchanged — no Test tank rewrite (got ${JSON.stringify(h)})`);
  check(rewritten === raw && !/test tank/i.test(rewritten), `rewriteTestTanks does not invent a test tank in ${JSON.stringify(raw)}`);
  check(!SC.vehOf(raw).length, `scope.vehOf(${JSON.stringify(raw)}) is empty (got ${JSON.stringify(SC.vehOf(raw))})`);
}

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

// never demote a real milestone when the text also names an undotted flight vehicle
{
  const body = "Ship 43 completed its static fire; S43.1 remains at Massey's.";
  const cls = pp.classify(note(body, "2026-12-02T12:00:00Z"), { vehicles: VEH });
  const d = pp.decide(note(body, "2026-12-02T12:00:00Z"), [], { now: Date.parse("2026-12-02T12:00:00Z"), vehicles: VEH });
  check(cls.vehicle === "S43" && cls.feedOnly !== true && cls.milestone === true && d.push === true,
    `Ship 43 + S43.1 in one milestone stays S43 and still pushes (vehicle=${cls.vehicle}, feedOnly=${cls.feedOnly}, milestone=${cls.milestone}, push=${d.push})`);
}

// feedFlight must not file a test-article line onto Flight 16
{
  const tag = SC.feedFlight(ROAD, EXACT);
  check(tag.flight !== 16 && tag.other === true, `feedFlight(exact post) is not Flight 16 (got ${JSON.stringify(tag)})`);
  check(SC.feedFlight(ROAD, "Ship 43 rolled to the launch site.").flight === 16, "feedFlight(Ship 43) still tags Flight 16");
}

// summary-scope.named includes TA keys so a test tank is a foreign vehicle vs Flight 16's S43
{
  const vs = scopeNamed.named(EXACT);
  check(vs.includes("TA:S43.1") && !vs.includes("S43"), `summary-scope.named(exact post) includes TA:S43.1, not S43 (got ${JSON.stringify(vs)})`);
  check(scopeNamed.inScope(ROAD, { text: EXACT }) === false, "summary-scope.inScope(Flight 16, exact post) is false — test tank is foreign");
  check(scopeNamed.inScope(ROAD, { text: "Ship 43 rolled to the launch site." }) === true, "summary-scope.inScope(Flight 16, Ship 43) is still true");
}

console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
