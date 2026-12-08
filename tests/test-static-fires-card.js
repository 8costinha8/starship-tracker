/* Static fires · Ship 43 card (5 Dec, tracker-2026-12-05-static-fires-card). Frozen fixtures only (live road.json at 1397231,
   its data/review-sources.json and data/same-event-cache.json), offline, no X, no Grok, never a push.
     1. same-claim collapse (scripts/same-claim.js): same vehicle + same event (cache verdict + claim class + window) = one row,
        its updates folded in, the earliest time wins; render shows the roll once and the 5 Dec static fire once
     2. status / placeholder lines are never card rows (road-rules isStatusOrPlaceholder; app.js rtfCards)
     3. a roll whose own clause says engine testing / static fire is Static, never a Cryo round; a TFR line is never Cryo's
        latest; Cryo stays Complete
     4. dotted test-article names (S43.1, Ship 43.1, Starship 43.1) are not shorthand / not the flight vehicle
   node tests/test-static-fires-card.js */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const S = (f) => require(path.join(ROOT, "scripts", f));
const FX = path.join(__dirname, "fixtures", "static-fires-card");
const load = (f) => JSON.parse(fs.readFileSync(path.join(FX, f), "utf8"));
const RoadRules = S("road-rules.js");
globalThis.RoadRules = RoadRules;
const MoveRoute = S("move-route.js");
// the other browser globals index.html loads before app.js (as on the page)
for (const [g, f] of [["RoadCleanup", "cleanup.js"], ["RoadPick", "road-pick.js"], ["RoadFlightLog", "flightlog.js"]]) { try { globalThis[g] = S(f); } catch (e) { /* optional */ } }
const SC = S("same-claim.js"), RR = S("review-rules.js"), TA = S("test-article.js"), RC = S("render-check.js");
const { appFns } = S("app-fns-test-helper.js");

let n = 0, fails = 0;
function check(ok, msg) { n++; if (ok) console.log("✅ " + msg); else { fails++; console.log("❌ " + msg); } }

const CACHE = load("same-event-cache-1397231.json");
const SOURCES = load("review-sources-1397231.json");
const SOURCES_LIST = SOURCES.sources || SOURCES;
const fresh = () => load("road-live-1397231.json");
const cat = (road, id) => road.categories.find((c) => c.id === id);
const RID = "review-2128742888226103468", SID = "status-static-progress-2128960149943615834", KEPT = "x-2128825257628672048";
const ROLL_ROWS = ["x-2128743124046676437-pad", KEPT, "x-2128906113282367642"];
// the data fix as the checker + this batch's data commit apply it: review regenerated, Cryo roll refiled, status row gone, collapse
function fixed() {
  const road = fresh(), cryo = cat(road, "cryo"), st = cat(road, "static");
  const row = cryo.history.find((h) => h.id === RID);
  RR.applyToRoad(road, { sources: SOURCES_LIST, log: () => {} });
  cryo.history = cryo.history.filter((h) => h.id !== RID);
  st.history = st.history.filter((h) => h.id !== SID);
  st.history.push({ ...row, stage: "static", refiled_from: "cryo" });
  st.history.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  const done = SC.collapseSameEvent(road, CACHE);
  cryo.latest = "Both vehicles done."; cryo.log_latest = "Both vehicles done.";
  return { road, done };
}
let F = null;
appFns(["rtfCards", "roadForFlight", "heroVehicleName", "vehiclesForFlight"], (fns) => {
  // exercise the paths used below so every lazily referenced app.js name is loaded
  globalThis.RoadMoveRoute = MoveRoute;
  fns.rtfCards(fixed().road); fns.rtfCards(fresh());
  delete globalThis.RoadMoveRoute; fns.rtfCards(fresh()); globalThis.RoadMoveRoute = MoveRoute;
  fns.heroVehicleName("Ship 43 rolled.", fresh());
  F = fns; return true;
});
check(!!F && typeof F.rtfCards === "function" && typeof F.heroVehicleName === "function", "loaded rtfCards / heroVehicleName from app.js");
// app.js calls rtfCards(road) on the current flight's road (Page 2 current section), so the tests do too
function card(road, id, { moveRoute = true } = {}) {
  if (moveRoute) globalThis.RoadMoveRoute = MoveRoute; else delete globalThis.RoadMoveRoute;
  try { return F.rtfCards(road).find((c) => c && c.id === id) || null; }
  finally { globalThis.RoadMoveRoute = MoveRoute; }
}
const rowsOf = (c) => ((c && c.h && c.h.updates) || []).map((u) => ({ at: u.at || u.date || "", text: String(u.card_text || u.text || "") }));
const headOf = (c) => String((c && c.h && (c.h.card_text || c.h.text)) || "");

// ── 1. same-claim collapse ────────────────────────────────────────────────────────────────────────────────────────
{
  const road = fresh();
  const groups = SC.groupsOf(cat(road, "static").history, CACHE);
  check(groups.length === 1 && groups[0].map((h) => h.id).sort().join() === ROLL_ROWS.slice().sort().join(),
    "1a: frozen 1397231 Static history has exactly ONE same-event group: the three 4 Dec S43 roll rows (got " + JSON.stringify(groups.map((g) => g.map((h) => h.id))) + ")");
  const done = SC.collapseSameEvent(road, CACHE);
  const st = cat(road, "static"), kept = st.history.find((h) => h.id === KEPT);
  check(done.length === 1 && done[0].kept === KEPT && done[0].folded.length === 2, "1b: the milestone row (rollout|16|S43) is kept, the other two fold into it");
  check(kept && kept.at === "2026-12-04T06:48:05.000Z" && kept.date === "4 Dec", "1c: the earliest of the three times wins (06:48:05Z, 4 Dec), got " + (kept && kept.at));
  check(kept && kept.url === "https://x.com/Blobifie/status/2128743124046676437" && kept.text === "Ship 43 rolled to Massey for static fire tests.", "1c2: …with that report's link (time = link's post time); the kept wording stays");
  check(kept && kept.milestone && kept.milestone.key === "rollout|16|S43", "1d: the rollout milestone stays on the kept row");
  check(!st.history.some((h) => h.id === "x-2128743124046676437-pad" || h.id === "x-2128906113282367642"), "1e: the folded rows are no longer separate history rows");
  const se = (kept.updates || []).filter((u) => u.same_event);
  check(se.length === 4 && se.filter((u) => u.folded_from).length === 3 && se.filter((u) => u.own_post && u.url === "https://x.com/LabPadre/status/2128825257628672048").length === 1,
    "1f: two folded rows, the kept row's own post (own_post) and its same-roll update are same_event updates (got " + se.length + ")");
  const prop = (kept.updates || []).find((u) => /Propellant loading/.test(u.text));
  check(prop && !prop.same_event, "1g: 'Propellant loading started…' (a different event, cache false) stays a normal update");
  const blob = (kept.updates || []).find((u) => u.folded_from === "x-2128906113282367642");
  check(blob && blob.media_override && blob.media_override.image === "https://pbs.twimg.com/media/HYtkoy3b0AA9G9r.jpg", "1h: a folded row keeps its own picture (photos untouched)");
  const sf = st.history.find((h) => h.id === "x-2129006007086989559");
  check(sf && sf.milestone && sf.milestone.type === "static_fire" && (sf.updates || []).length === 2 && !(sf.updates || []).some((u) => u.same_event),
    "1i: the 5 Dec static fire row (cache false vs the roll) is untouched, milestone kept");
  check(SC.collapseSameEvent(road, CACHE).length === 0, "1j: idempotent (a second pass changes nothing)");
  // synthetic negatives: a verdict alone never merges
  const mk = (id, at, text, extra = {}) => ({ id, at, date: "4 Dec", text, hardware: "S43", trust: "trusted", ...extra });
  const same = (a, b) => ({ entries: { [`${a.replace(/\D/g, "") || "1"}|${b}`]: { same: true } } });
  const pid = (k) => `x-21280000000000000${k}`;
  const tryRows = (rows, cache) => SC.groupsOf(rows, cache).length;
  check(tryRows([mk(pid(1), "2026-12-04T06:00:00Z", "Ship 43 rolled to Massey's for static fire."), mk(pid(2), "2026-12-04T09:00:00Z", "Ship 43 completed a static fire.")], same(pid(1), pid(2))) === 0,
    "1k: cache true but a roll vs a completed static fire (different claim class) → two rows");
  check(tryRows([mk(pid(1), "2026-12-04T06:00:00Z", "Ship 43 rolled to Massey's for static fire."), mk(pid(2), "2026-12-09T06:00:00Z", "Ship 43 rolled to Massey's for static fire.")], same(pid(1), pid(2))) === 0,
    "1l: cache true but five days apart (move window 3 days) → two rows");
  check(tryRows([mk(pid(1), "2026-12-04T06:00:00Z", "Ship 43 rolled to Massey's for static fire."), mk(pid(2), "2026-12-04T07:00:00Z", "Booster 23 rolled to Massey's for static fire.", { hardware: "B23" })], same(pid(1), pid(2))) === 0,
    "1m: cache true but another vehicle → two rows");
  check(tryRows([mk(pid(1), "2026-12-04T06:00:00Z", "Ship 43 rolled to Massey's for static fire.", { milestone: { key: "rollout|16|S43" } }), mk(pid(2), "2026-12-04T07:00:00Z", "Ship 43 rolled to Massey's for static fire.", { milestone: { key: "rollout|17|S43" } })], same(pid(1), pid(2))) === 0,
    "1n: two different milestones never merge");
  check(tryRows([mk(pid(1), "2026-12-04T06:00:00Z", "Ship 43 rolled to Massey's for static fire."), mk(pid(2), "2026-12-04T07:00:00Z", "Ship 43 rolled to Massey for static fire tests.")], same(pid(1), pid(2))) === 1,
    "1o: positive control: same vehicle, same roll, cache true, 1 h apart → one group");
  // render: data-fixed fixture
  const { road: r2, done: d2 } = fixed();
  check(d2.length === 1 && d2[0].kept === KEPT && d2[0].folded.length === 3 && d2[0].at.to === "2026-12-04T06:47:09.000Z",
    "1p: with the Cryo roll refiled, its 06:47:09Z RGV report joins the group and its time wins");
  const c = card(r2, "rtf-static-S43"), rows = rowsOf(c);
  check(c && /completed its first single[- ]engine static fire/.test(headOf(c)) /* F: plain words on display */, "1q: Static fires · Ship 43 headline is the 5 Dec static fire");
  check(rows.length === 0 /* 8 Dec SPEC R6/D8, Bernardo-approved: the two prep rows (fuelling, airspace closures) fold away once the step is done; was 2 */, "1r: Static fires · Ship 43 shows no Earlier rows (was 2: fuelling / airspace prep rows, folded by R6) (6 Dec 19:28 (Bernardo: location-only moves never appear as card updates): the 4 Dec roll to Massey's is a location move, hidden) (got " + rows.length + ": " + JSON.stringify(rows.map((r) => r.text)) + ")");
  check(rows.filter((r) => /\b(?:rolled|left Mega Bay|moved from Mega Bay|moved towards)\b/.test(r.text)).length === 0, "1s: the S43 roll to Massey's is not a card row (notify_only, kept in the data)");
  const roll = rows.find((r) => /rolled to Massey/.test(r.text));
  check(!roll, "1t: no roll row is rendered");
  check(!rows.some((r) => /single[- ]engine static fire/i.test(r.text)), "1u: the 5 Dec static fire shows once (headline only, no duplicate row)");
  const snowT = (url) => { const m = /status\/(\d{15,})/.exec(url || ""); return m ? Number((BigInt(m[1]) >> 22n) + 1288834974657n) : null; };
  const off = ((c && c.h && c.h.updates) || []).flatMap((u) => [u, ...(u.merged || [])]).filter((u) => u.at && snowT(u.url) != null && Math.abs(Date.parse(u.at) - snowT(u.url)) > 90e3);
  check(!off.length, "1v: every Static fires · Ship 43 row and link keeps its post's own time (" + (off.map((u) => u.url + " " + u.at).join(", ") || "all match") + ")");
}

// ── 2. status / placeholder lines ─────────────────────────────────────────────────────────────────────────────────
{
  const yes = ["Static fires: In progress (4 Dec)", "Static fires: In progress (4 Dec).", "Cryo tests: Complete (23 Oct)", "Raptor engines: Installed (2 Nov)", "Pad activity: Not yet", "Nothing reported yet", "No official Flight 16 date yet."];
  const no = ["Ship 43 rolled to Massey for static fire tests.", "Same overnight test: Ship 43 lit up.", "TFRs active for potential Flight 16 static fires.", "Ship 43 completed its first single engine static fire test."];
  check(yes.every((t) => RoadRules.isStatusOrPlaceholder({ text: t })), "2a: status lines and placeholders are recognised");
  check(no.every((t) => !RoadRules.isStatusOrPlaceholder({ text: t })), "2b: real update lines are not");
  check(RoadRules.isStatusOrPlaceholder({ kind: "status", text: "anything" }) && RoadRules.isStatusOrPlaceholder({ kind: "check", text: "x" }), "2c: kind status / check entries are never rows");
  // the stored status row (frozen 1397231) without move-route's feed copy masking it
  const road = fresh();
  const c = card(road, "rtf-static-S43", { moveRoute: false });
  check(c && !rowsOf(c).some((r) => RoadRules.STATUS_LINE_RE.test(r.text)), "2d: 'Static fires: In progress (4 Dec)' is not a Static fires · Ship 43 row (frozen 1397231)");
  // a status entry that names the vehicle still never renders
  const r3 = fresh();
  cat(r3, "static").history.unshift({ id: "status-static-progress-1", kind: "status", date: "4 Dec", at: "2026-12-04T22:00:00.000Z", text: "Static fires: In progress (4 Dec)", hardware: "S43", trust: "trusted", flight: 16 });
  cat(r3, "static").history.unshift({ id: "ph-1", date: "4 Dec", at: "2026-12-04T22:30:00.000Z", text: "Nothing reported yet", hardware: "S43", trust: "trusted", flight: 16 });
  const c3 = card(r3, "rtf-static-S43");
  check(c3 && !rowsOf(c3).some((r) => RoadRules.isStatusOrPlaceholder({ text: r.text })) && !RoadRules.isStatusOrPlaceholder({ text: headOf(c3) }), "2e: a status / placeholder entry tagged S43 is neither headline nor row");
  // move-route: a later_flight feed item of another flight is not trip news on this flight's card
  const c4 = card(fresh(), "rtf-static-S43");
  check(c4 && !rowsOf(c4).some((r) => /Booster 24 prepped for KSC/.test(r.text)), "2f: the Flight 15 later_flight feed item (same NSF post as the status line) is not a Static fires · Ship 43 row");
}

// ── 3. roll routing + Cryo latest ─────────────────────────────────────────────────────────────────────────────────
{
  const rgv = SOURCES_LIST.find((s) => String(s.url || s.id).includes("2128742888226103468"));
  const f = rgv && RR.extractClaims(rgv).find((x) => x.vehicle === "S43");
  check(f && f.box === "static" && f.drop === true && f.dropReason === "static-visit", "3a: RGV 'headed to Massey's for engine testing' is a Static visit, not a Cryo round (got " + JSON.stringify(f && { box: f.box, drop: f.drop }) + ")");
  const cryoRoll = { id: "t1", url: "https://x.com/x/status/1", kind: "x_post", text: "Ship 43 rolled out to Massey's for cryo testing.", published_utc: "2026-10-22T07:15:00Z" };
  const g = RR.extractClaims(cryoRoll).find((x) => x.vehicle === "S43");
  check(g && g.box === "cryo" && !g.drop, "3b: a roll to Massey's for cryo testing stays Cryo");
  const nsf = SOURCES_LIST.find((s) => String(s.url || "").includes("starship-v3-build-timelines"));
  const h = nsf && RR.extractClaims(nsf).find((x) => x.vehicle === "S43" && /engine testing rollout/.test(x.text));
  check(h && h.box === "cryo" && !h.drop, "3c: an NSF projection sentence ('from its cryogenic rollback to its engine testing rollout') is not a roll and is left as before");
  const road = fresh();
  RR.applyToRoad(road, { sources: SOURCES_LIST, log: () => {} });
  const s43cryo = (road.review.beats || []).filter((b) => b.box === "cryo" && b.vehicleId === "S43");
  check(!s43cryo.some((b) => /^2026-12/.test(String(b.at || ""))), "3d: no S43 Cryo beat in December after regeneration");
  const pills = (road.review.pills || []).filter((p) => p.box === "cryo" && p.vehicleId === "S43");
  check(pills.length === 1 && pills[0].id === "pill-S43-cryo-r1", "3e: S43 has exactly one Cryo round pill (got " + pills.map((p) => p.id).join(", ") + ")");
  check(!cat(road, "cryo").history.some((x) => x.id === RID), "3f: the review row for the engine-testing roll is not written to Cryo");
  check(cat(road, "cryo").status === "done", "3g: Cryo stays Complete (status done)");
  check(MoveRoute.classify("Ship 43 rolled to Massey's for engine testing.").reason === "static" && MoveRoute.classify("Ship 43 rolled to Massey's for engine installation.").reason === "raptor",
    "3h: move-route: 'for engine testing' is a static fire trip, 'for engine installation' stays Raptor");
  check(RoadRules.latestAllowed("cryo", "TFRs issued at Starbase.") === false && RoadRules.latestAllowed("cryo", "Temporary flight restrictions posted.") === false, "3i: a TFR line is never Cryo's latest");
  check(RoadRules.latestAllowed("static", "TFRs issued at Starbase.") === true && RoadRules.latestAllowed("cryo", "Both vehicles done.") === true, "3j: other boxes and real Cryo lines are unaffected");
  const cr = fs.readFileSync(path.join(ROOT, "scripts", "check-road.js"), "utf8"), xf = fs.readFileSync(path.join(ROOT, "scripts", "x-first.js"), "utf8");
  check((cr.match(/latestAllowed\(/g) || []).length >= 2 && /short && replace && require\("\.\/road-rules\.js"\)\.latestAllowed\(box\.id, short\)/.test(cr), "3k: check-road's Grok headline and X-first status paths ask latestAllowed before writing latest");
  check((xf.match(/latestAllowed\(/g) || []).length === 2, "3l: x-first's two latest writers ask latestAllowed");
  const { road: r2 } = fixed();
  const cryo = cat(r2, "cryo");
  check(cryo.status === "done" && cryo.latest === "Both vehicles done." && !/TFR/.test(cryo.log_latest), "3m: data fix: Cryo Complete, latest 'Both vehicles done.'");
  const cc = card(r2, "rtf-cryo-S43");
  check(cc && !/Massey's \(round 2\)|is at Massey's\.$/.test(headOf(cc)) && !rowsOf(cc).some((r) => /round 2/.test(r.text)), "3n: Cryo tests · Ship 43 no longer shows the 4 Dec roll (head: " + headOf(cc) + ")");
}

// ── 4. dotted test-article names ──────────────────────────────────────────────────────────────────────────────────
{
  const road = fresh();
  const flags = RC.check(road).filter((x) => /shorthand/.test(x.type));
  check(!flags.some((x) => /S43\.1/.test(x.msg)), "4a: render-check: 'Test tank S43.1 was cut in half at Massey's.' is not shorthand (frozen 1397231)");
  const r2 = fresh();
  r2.feed_items = [...(r2.feed_items || []), { id: "news-test-short", kind: "news", body: "S43 rolled out to Massey's.", at: "2026-12-04T10:00:00Z", date: "4 Dec", flight: 16 }];
  check(RC.check(r2).some((x) => /shorthand/.test(x.type) && /news-test-short/.test(x.msg)), "4b: control: a real 'S43' is still flagged");
  check(F.heroVehicleName("Test tank Ship 43.1 was cut in half.") !== "Ship 43" && F.heroVehicleName("Test tank S43.1 was cut in half.") !== "Ship 43", "4c: heroVehicleName: Ship 43.1 / S43.1 is not Ship 43");
  check(F.heroVehicleName("Ship 43 rolled to Massey's.") === "Ship 43" && F.heroVehicleName("B23 lifted.") === "Booster 23", "4d: heroVehicleName: real vehicles unchanged");
  check(RR.about({ text: "The LOX landing tank test article Ship 43.1 was cut up." }).drop === true && RR.about({ text: "The LOX landing tank test article sat beside Ship 43." }).drop === false,
    "4e: review-rules aboutSource: a LOX test article named Ship 43.1 is dropped; one beside Ship 43 is not");
  check(!/43\.1/.test(TA.stripTestArticles("Starship 43.1 was scrapped.")) && (TA.testArticlesIn("Starship 43.1 was scrapped.")[0] || {}).serial === "S43.1", "4f: stripTestArticles: 'Starship 43.1' is test tank S43.1");
  check(TA.stripTestArticles("Starship flight 12.5 notes.") === "Starship flight 12.5 notes." && TA.stripTestArticles("Ship 43 rolled.") === "Ship 43 rolled.", "4g: 'Starship flight 12.5' and 'Ship 43' are untouched");
}

if (fails) { console.error("\n" + fails + " failure(s) in " + n + " checks"); process.exit(1); }
console.log("\nAll " + n + " static-fires-card checks passed on the frozen 1397231 fixtures.");
