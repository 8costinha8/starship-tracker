/* 2 Dec 01:27 UK: data/vehicles.json S43 events/0 held "half of the cut-up S43.1 test tank was lifted out of its cage
   at Massey's." — a dotted designator is a TEST TANK, never Flight 16's Ship 43. The writer is scripts/fleet.js (idsIn);
   it now uses the shared test-article rule (scripts/test-article.js stripTestArticles). This test reproduces the exact
   text, its variants, the plain-vehicle controls, the early returns, and the other data-writing vehicle regexes.
   Offline. APP_ROOT=<repo> runs the same checks against another checkout (e.g. prod base: expect failures there).
   node tests/test-ta-vehicle-registry.js */
"use strict";
const path = require("path");
const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.join(__dirname, "..");
const S = (f) => path.join(ROOT, "scripts", f);
const fs = require("fs");
process.env.PUSH_SHADOW = "0";
const F = require(S("fleet.js"));
let TA = null; try { TA = require(S("test-article.js")); } catch {}
const J = require(S("journey.js")), P = require(S("purpose.js")), M = require(S("move-route.js")), CR = require(S("check-road.js"));
const appJsText = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✅ ${m}`); } else { fail++; console.log(`❌ ${m}`); } };
console.log(`app root: ${ROOT}`);

const EXACT = "half of the cut-up S43.1 test tank was lifted out of its cage at Massey's.";
const AT = "2026-12-02T01:27:33.000Z";
const road = () => ({ flight: 16, vehicles: ["B23", "S43"], hardware_flights: { B23: 16, S43: 16 }, categories: [], feed_items: [] });
const post = (id, text, at = AT, author = "efraser77") => ({ post_id: String(id), url: `https://x.com/${author}/status/${id}`, created_at: at, text, author: { username: author }, media: [] });
const fresh = () => { const reg = F.empty(); F.seed(reg, { road: road(), appJsText, now: Date.parse(AT) }); return reg; };
const run = (text, opts = {}) => { const reg = fresh(); const r = F.ingest(reg, [post(opts.id || 1, text, opts.at || AT, opts.author)], { road: road(), now: Date.parse(opts.at || AT) + 600000 }); return { reg, r }; };
const evs = (reg, id) => ((reg.vehicles[id] || {}).events || []);
const allEvs = (reg) => Object.values(reg.vehicles).flatMap((v) => v.events || []);

// ── the exact 01:27 post and its variants never reach a real vehicle's events ──
{
  const s0 = run("half of the cut-up S43 test tank was lifted out of its cage at Massey's.");
  ok(evs(s0.reg, "S43").length === 1 && evs(s0.reg, "S43")[0].vehicle === "S43", `control: the undotted "S43 test tank …" still files one event under S43 (got ${evs(s0.reg, "S43").length})`);
}
for (const [label, text] of [
  ["exact 2 Dec 01:27 text", EXACT],
  ["Ship 43.1", "half of the cut-up Ship 43.1 test tank was lifted out of its cage at Massey's."],
  ["S43.1 first", "S43.1 was lifted out of its cage at Massey's."],
  ["Ship 43.1 cryo", "Ship 43.1 completed cryo testing at Massey's."],
  ["Ship 43.1 scrapped", "Ship 43.1 was scrapped at Massey's."],
  ["Starship 43.1 (not prefix-only)", "half of the cut-up Starship 43.1 test tank was lifted out of its cage at Massey's."],
]) {
  const { reg, r } = run(text);
  ok(evs(reg, "S43").length === 0 && r.events.length === 0, `${label}: no event under S43 (S43 events=${evs(reg, "S43").length}, new events=${r.events.length})`);
  ok(allEvs(reg).length === 0 && !Object.keys(reg.vehicles).some((k) => /\./.test(k)), `${label}: no event anywhere, no dotted vehicle created`);
  ok(Object.keys(reg.pushed).length === 0 && r.pushes.length === 0, `${label}: no fleet push decision (${r.pushes.length})`);
  ok(reg.vehicles.S43.state !== "scrapped", `${label}: S43 state not changed by a test tank (state ${reg.vehicles.S43.state})`);
}
for (const [label, text] of [["Booster 23.1", "Booster 23.1 was lifted out of its cage at Massey's."], ["B23.1", "half of the cut-up B23.1 test tank was lifted out of its cage at Massey's."]]) {
  const { reg } = run(text);
  ok(evs(reg, "B23").length === 0 && allEvs(reg).length === 0, `${label}: no event under B23`);
}
// a post naming both: only the real vehicle's clause files; the test tank never does
{
  const { reg } = run("Ship 43 completed cryo testing at Massey's. Half of the cut-up S43.1 test tank was lifted out of its cage at Massey's.");
  const e = evs(reg, "S43");
  ok(e.length >= 1 && e.every((x) => !/43\.1/.test(x.text)), `mixed post: S43 gets only its own sentence (${e.length} event(s), none mention 43.1)`);
}

// ── plain vehicles and '13.30 UTC'-style numbers are unaffected ──
for (const [text, want] of [
  ["Ship 43 was lifted out of its cage at Massey's.", ["S43"]],
  ["S43 completed cryo testing at Massey's.", ["S43"]],
  ["Ship 43 static fire opens at 13.30 UTC", ["S43"]],
  ["Booster 23 and Ship 43 returned to Megabay 2 at 13.30 UTC", ["B23", "S43"]],
  ["Static fire window opens at 13.30 UTC", []],
  ["Raptor 3.1 and v3.1 at 99.9% and 150.5 tons", []],
]) {
  const ids = F.idsIn(text);
  ok(JSON.stringify(ids) === JSON.stringify(want), `idsIn(${JSON.stringify(text)}) → ${JSON.stringify(want)} (got ${JSON.stringify(ids)})`);
}
{
  const { reg } = run("Ship 43 completed cryo testing at Massey's, 13.30 UTC.");
  ok(evs(reg, "S43").some((e) => e.type === "cryo_done"), "Ship 43 cryo milestone at 13.30 UTC still files cryo_done under S43");
}

// ── early returns ──
ok(F.idsIn("").length === 0 && F.idsIn(null).length === 0 && F.idsIn(undefined).length === 0, "early return: idsIn empty / null / undefined → []");
ok(F.idsIn("Static fire window opens at 13.30 UTC").length === 0, "early return: no vehicle named → [] (13.30 UTC is not S13)");
ok(F.idsIn("S43.1 km").length === 0, "early return: 'S43.1 km' (unit after) is no vehicle");
{ const reg = fresh(); const r = F.ingest(reg, [post(2, EXACT, AT, "someRandomAccount")], { road: road(), now: Date.parse(AT) + 600000 }); ok(r.events.length === 0 && allEvs(reg).length === 0, "early return: untrusted account → nothing filed"); }
{ const reg = fresh(); const r = F.ingest(reg, [post(3, "Starbase this week: Ship 43 at Massey's. S43.1 cut up.", AT)], { road: road(), now: Date.parse(AT) + 600000 }); ok(r.events.length === 0 && r.ignored.length === 1, "early return: recap post → ignored"); }
{ const reg = fresh(); const r = F.ingest(reg, [], { road: road() }); ok(r.events.length === 0, "early return: no posts → nothing"); }
ok(F.ingest(fresh(), [{ post_id: "9", text: EXACT }], { road: road() }).events.length === 0, "early return: post with no created_at is skipped");
if (TA && TA.stripTestArticles) {
  ok(TA.stripTestArticles("") === "" && TA.stripTestArticles(null) === "" && TA.stripTestArticles(undefined) === "", "stripTestArticles: empty / null / undefined → ''");
  ok(TA.stripTestArticles("Static fire window opens at 13.30 UTC") === "Static fire window opens at 13.30 UTC", "stripTestArticles: '13.30 UTC' unchanged");
  for (const t of ["99.9%", "T+43.1", "150.5 tons", "$12.5M", "Starlink 31.4", "Raptor 3.1", "v3.1", "Flight 12.5", "43.1 km", "S43.1 km", "Ship 43 and B18"]) ok(TA.stripTestArticles(t) === t, `stripTestArticles leaves ${JSON.stringify(t)} unchanged`);
  ok(!/43\.1/.test(TA.stripTestArticles(EXACT)) && TA.stripTestArticles("Ship 43.1 and Ship 43").includes("Ship 43"), "stripTestArticles removes S43.1 / Ship 43.1 but keeps plain Ship 43");
} else ok(false, "scripts/test-article.js stripTestArticles missing");

// ── the other data-writing vehicle regexes (swept) ──
ok(J.vehOf(EXACT).length === 0 && JSON.stringify(J.vehOf("Ship 43 was lifted. S43.1 was cut.")) === JSON.stringify(["S43"]) && JSON.stringify(J.vehOf("S43 at 13.30 UTC")) === JSON.stringify(["S43"]), "journey.vehOf: S43.1 is no vehicle, S43 is (journeys are persisted per vehicle)");
ok(J.vehOf("").length === 0 && J.vehOf(null).length === 0, "journey.vehOf: empty / null → []");
ok(P.vehOf(EXACT).length === 0 && JSON.stringify(P.vehOf("Ship 43 was lifted at 13.30 UTC")) === JSON.stringify(["S43"]), "purpose.vehOf: S43.1 is no vehicle, Ship 43 is (re-file writes road.json)");
{
  const dv = (title) => CR.dataVehicles({ feed_items: [{ title }] });
  ok(!dv("S43.1 cut in half").includes("S43") && !dv("Booster 99.1 cut").includes("B99") && dv("Ship 43 rolled").includes("S43"), "check-road.dataVehicles (persisted search terms): dotted designators ignored, S43 kept");
  ok(CR.dataVehicles({}).length === 0, "check-road.dataVehicles: empty road → []");
}
{
  const trip = (body) => M.postsOf({ categories: [], trip_feed: [{ kind: "news", body, url: "https://x.com/a/status/1", at: AT }] }, "S43");
  ok(trip("Ship 43.1 rolled to Massey's.").length === 0 && trip("Ship 43 rolled to Massey's.").length === 1, "move-route.postsOf: a Ship 43.1 news line is not an S43 post; Ship 43 is");
  ok(M.postsOf(null, "S43").length === 0, "move-route.postsOf: null road → []");
}
{ // review-rules is a browser/Node UMD file: it cannot require test-article.js, so it carries the (?!\.\d) rule inline
  const src = fs.readFileSync(S("review-rules.js"), "utf8");
  ok(/function namedVehicles[\s\S]{0,260}\(\?!\\\.\\d\)\\b/.test(src), "review-rules.namedVehicles carries the (?!\\.\\d) rule inline (UMD file)");
}

console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
