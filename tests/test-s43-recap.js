// 7 Dec 2026, batch tracker-2026-12-07-s43-recap-fix. Checker commit 9c7709b (7 Dec 00:45 UK) let NSF's recap post
// ("SpaceX completed pre-flight testing of Ship 43 ahead of Flight 16.") rewrite the six-engine row: Static fires · Ship 43 then
// read "Round 1 · 4–7 Dec" / "Round 2 · 7 Dec" and its status "Ship 43 heads back to production site.". Bernardo's approved
// card (6 Dec): "Round 1 · 4–5 Dec — Ship 43 completed its first single engine static fire test." and "Round 2 · 5 Dec — Ship 43
// fired all six engines in a full-length static fire.". Frozen fixtures only (tests/fixtures/s43-recap). No network, no pushes.
// node tests/test-s43-recap.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const RR = require(path.join(ROOT, "scripts", "road-rules.js"));
globalThis.RoadRules = RR; globalThis.RoadPick = require(path.join(ROOT, "scripts", "road-pick.js")); globalThis.RoadMoveRoute = require(path.join(ROOT, "scripts", "move-route.js"));
const XF = require(path.join(ROOT, "scripts", "x-first.js")), SC = require(path.join(ROOT, "scripts", "same-claim.js")), RV = require(path.join(ROOT, "scripts", "review-rules.js"));
const FL = require(path.join(ROOT, "scripts", "flightlog.js")), RC = require(path.join(ROOT, "scripts", "render-check.js"));
const { appFns } = require(path.join(ROOT, "scripts", "app-fns-test-helper.js"));
let fails = 0, n = 0; const ok = (c, m) => { n++; console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const F = path.join(__dirname, "fixtures", "s43-recap"), J = (f) => JSON.parse(fs.readFileSync(path.join(F, f), "utf8")), clone = (x) => JSON.parse(JSON.stringify(x));
const srcJ = J("review-sources-9c7709b.json"), sources = srcJ.sources || srcJ, P = J("posts-7dec.json"), log = () => {};
const SIX = "Ship 43 fired all six engines in a full-length static fire.";
const sp = (road) => (road.review.pills || []).filter((p) => p.box === "static" && p.vehicleId === "S43").map((p) => `${p.label} | ${p.text}`).sort();
const stat = (road) => road.categories.find((c) => c.id === "static");
let cardsOf; const warm = (roads) => appFns(["rtfCards"], (A) => { for (const r of roads) A.rtfCards(clone(r)); cardsOf = (road) => A.rtfCards(road); }); // resolves every app.js dependency first
{ const w = clone(J("road-live-86201a0.json")); checkerPass(w); warm([w, J("road-live-c25acbc.json"), J("road-live-86201a0.json")]); }
const s43Static = (road) => (cardsOf(road).find((p) => p && p.h && p.h.id === "rtf-static-S43") || {}).h || null;

// ── 1. the checker logic, twice, on the 6 + 7 Dec shape ──
function checkerPass(road, withFeed = true) {
  const r1 = XF.placePost(road, P.nsf_recap.post, P.nsf_recap.cls, Date.parse("2026-12-07T00:45:00Z"));
  const r2 = XF.placePost(road, P.heads_back.post, P.heads_back.cls, Date.parse("2026-12-07T01:16:00Z"));
  if (withFeed && !(road.feed_items || []).some((f) => f.id === P.rollback_feed.id)) road.feed_items = [P.rollback_feed, ...(road.feed_items || [])];
  SC.leadNewestMilestone(road, { sources, log }); SC.confirmRollbacks(road, { log });
  RV.applyToRoad(road, { sources, log });
  return { r1, r2 };
}
const road0 = J("road-live-86201a0.json");
const pills0 = sp(road0), raptor0 = JSON.stringify(road0.review.pills.filter((p) => p.box === "raptor" && p.vehicleId === "S43"));
ok(pills0.join(" ; ") === "Round 1 · 4–5 Dec | Ship 43 completed its first single engine static fire test. ; Round 2 · 5 Dec | " + SIX, `0 fixture is the approved 6 Dec card (${pills0.join(" ; ")})`);
const road = clone(road0);
const a = checkerPass(road);
ok(a.r1.recap === true && a.r1.merged === true && a.r1.phase === null, "1 the NSF recap merges as a same-event recap (no phase move, so no push path changes)");
const row = stat(road).history.find((h) => h.id === "x-2129248360901030299");
ok(row.text === SIX && row.card_text === SIX && row.at === "2026-12-05T16:15:43.000Z" && row.date === "5 Dec" && row.url === "https://x.com/NASASpaceflight/status/2129248360901030299", "2 the six-engine row keeps its text, time, day and link");
const rec = (row.updates || []).filter((u) => /2129736856732393968/.test(u.url || ""));
ok(rec.length === 1 && rec[0].same_event && rec[0].recap && rec[0].display === "history_only", "3 the recap is kept in the data as one hidden same_event update (display history_only)");
ok((row.x_posts || []).includes("2129736856732393968"), "4 the recap post id is kept on the row (x_posts)");
const once = sp(road);
ok(once.join(" ; ") === pills0.join(" ; "), `5 after one checker pass: exactly the two approved pills (${once.join(" ; ")})`);
const b = checkerPass(road);
ok(b.r1.recap === true && sp(road).join(" ; ") === pills0.join(" ; ") && sp(road).length === 2, `6 after a second pass: still exactly two pills, Round 1 · 4–5 Dec and Round 2 · 5 Dec (${sp(road).join(" ; ")})`);
ok((stat(road).history.find((h) => h.id === "x-2129248360901030299").updates || []).filter((u) => /2129736856732393968/.test(u.url || "")).length === 1, "7 the second pass adds no second recap row");
const card = s43Static(road);
ok(card && card.text === SIX, `8 Static fires · Ship 43 lead is the six-engine firing ("${card && card.text}")`);
ok(card && !(card.updates || []).some((u) => /pre-flight testing|heads back|rolled back|roll back/i.test(u.card_text || u.text)), "9 neither the recap nor the rollback is a row on the card");
ok(!(road.review.pills || []).some((p) => p.box === "static" && p.vehicleId === "S43" && /7 Dec/.test(p.label)), "10 no Static pill for Ship 43 is dated 7 Dec (a recap never makes a new round or stretches one)");
// a DIFFERENT firing class is not a recap: an all-engine post on a completed single-engine row still rewrites as before
{ const r = { flight: 16, vehicles: ["S43"], categories: [{ id: "static", name: "Static fires", history: [{ id: "x-1", date: "5 Dec", at: "2026-12-05T00:11:00.000Z", text: "Ship 43 completed a single-engine static fire.", hardware: "S43", milestone: { key: XF.milestoneKey("static_fire", 16, "S43"), type: "static_fire", flight: 16, hardware: "S43", phase: "completed" }, updates: [] }] }] };
  const p = { post_id: "9", url: "https://x.com/SpaceX/status/9", created_at: "2026-12-05T16:00:00.000Z", text: "Ship 43 fired all six engines.", author: { username: "SpaceX" }, media: [] };
  const res = XF.placePost(r, p, { stage: "static", hardware: "S43", event: "static_fire", phase: "completed", text: "Ship 43 fired all six engines.", flight: 16 }, Date.parse("2026-12-05T16:05:00Z"));
  ok(!res.recap, "11 a different firing class (single → all-engine) is not a recap"); }

// ── 2. the S43 rollback ──
const st = stat(road), hb = st.history.find((h) => h.id === "x-2129744439312875608");
ok(st.latest === "Ship 43 fired all six engines.", `12 the Static status line is not a trip ("${st.latest}")`);
ok(!RR.latestAllowed("static", "Ship 43 heads back to production site.") && !RR.latestAllowed("static", "Ship 43 expected to roll back to production site.") && !RR.latestAllowed("static", "Ship 43 rolled back to the production site after its static fire campaign at Massey's.") && RR.latestAllowed("static", "Ship 43 fired all six engines."), "13 latestAllowed: trips and rollbacks never become a test box's status line");
ok(hb && hb.display === "notify_only" && RR.classify(hb) === "notify_only", `14 'heads back' / 'expected to roll back' stays non-card (display ${hb && hb.display})`);
ok(hb && hb.status_line === "Ship 43 rolled back to the production site." && hb.rollback_confirmed && /2129787876011311410/.test(hb.rollback_confirmed.url), `15 the completed rollback (feed news-mxcqrgy0-f2142b) confirms it: status line "${hb && hb.status_line}"`);
const rb = (hb.updates || []).filter((u) => u.rollback_confirmed);
ok(rb.length === 1 && rb[0].display === "history_only" && rb[0].text === "Ship 43 rolled back to the Production Site after its static fire campaign at Massey's.", "16 the completed rollback is kept as a history_only row on Ship 43");
ok(card && !/rolled back/i.test(card.text), "17 the completed rollback never leads the Static card");
// 8 Dec (SPEC R4/D4, Bernardo-approved): the Raptor pill is now the implied-complete line ("has all six Raptors installed, confirmed by its static fire"), no longer the frozen 26 Oct "due to receive"
// line; the rollback must still not restart it ('under way since 7 Dec') or add a 7 Dec Raptor pill.
{ const rp = road.review.pills.filter((p) => p.box === "raptor" && p.vehicleId === "S43");
  ok(rp.length === 1 && /has all six Raptors installed/.test(rp[0].text) && !/under way|since 7 Dec/i.test(JSON.stringify(rp)) && !/7 Dec/.test(String(rp[0].label || rp[0].date || "")), "18 the rollback does not restart the Raptor card ('under way since 7 Dec'): " + JSON.stringify(rp.map((p) => [p.label, p.text]))); }
{ const r = clone(road0); checkerPass(r, false); const h = stat(r).history.find((x) => x.id === "x-2129744439312875608");
  ok(h && !/rolled back|returned|done|complete/i.test(h.status_line || "") && !h.rollback_confirmed, `19 with no confirming post the status line never says it is done ("${h && h.status_line}")`); }
ok(RR.testBoxDisplay("static", "Ship 43 heads back to production site.") === "notify_only" && RR.testBoxDisplay("static", "Ship 43 rolled back to the production site after its static fire campaign at Massey's.") === "history_only" && RR.testBoxDisplay("static", SIX) === null && RR.testBoxDisplay("pad", "Ship 43 heads back to production site.") === null, "20 testBoxDisplay: trip notify_only, completed rollback history_only, firing untouched, other boxes untouched");
{ const pushBefore = JSON.stringify(stat(road0).history.map((h) => h.push || null)); const r = clone(road0); SC.confirmRollbacks(r, { log });
  ok(JSON.stringify(stat(r).history.map((h) => h.push || null)) === pushBefore && !("pushes" in r), "21 the rollback step never touches push records (data only)"); }

// ── 3. Cryo · Booster 23: one 'rolled out to Massey's' row (live data at c25acbc) ──
const live = J("road-live-c25acbc.json");
const rc = RC.check(clone(live));
ok(!rc.some((f) => f.type === "render-duplicate"), `22 render check: no duplicate row (${rc.filter((f) => f.type === "render-duplicate").map((f) => f.msg).join(" ; ") || "none"})`);
{ const b23 = (cardsOf(live).find((p) => p && p.h && p.h.id === "rtf-cryo-B23") || {}).h;
  const t = [b23.text, ...(b23.updates || []).map((u) => u.card_text || u.text)].map((x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  ok(new Set(t).size === t.length, `23 Cryo tests · Booster 23 shows each sentence once (${t.length} lines)`); }
{ const r = clone(live), c = r.categories.find((x) => x.id === "cryo"), h = c.history.find((x) => x.hardware === "B23" && /completed/i.test(x.text || "")) || c.history[0];
  const twin = { date: "13 Oct", at: "2026-10-13T08:49:28.000Z", text: "Booster 23 lifted onto the cryo stand at Mega Bay 1.", url: "https://x.com/x/status/1" };
  h.updates = [...(h.updates || []), twin, { ...twin, at: "2026-10-14T08:49:28.000Z", url: "https://x.com/x/status/2" }];
  const k = cardsOf(r).find((p) => p && p.h && p.h.id === "rtf-cryo-B23"); const rows = ((k && k.h.updates) || []).filter((u) => /lifted onto the cryo stand/i.test(u.card_text || u.text));
  ok(rows.length === 1, `24 two rows with the same words are one row (${rows.length})`); }

// ── 4. Flight Log Booster 23 Raptor 30 Oct is a sentence ──
{ const box = FL.boxes(clone(live)).raptor, line = box.cards.flatMap((c) => c.lines.map((l) => ({ c: c.name, ...l }))).find((l) => l.c === "Booster 23" && l.day === "30 Oct");
  ok(line && line.text === "Booster 23 began engine installation.", `25 Flight Log Raptor · Booster 23 · 30 Oct reads "${line && line.text}"`);
  ok(!rc.some((f) => /Flight Log raptor Booster 23/.test(f.msg)), "26 render check: the Flight Log line is not a fragment"); }

// ── 5. brackets: a date-only one keeps its day when the date field lacks it; card text never has brackets ──
ok(RR.stripBrackets("Pad activity: In progress (13 Nov).", { date: "13 Nov" }) === "Pad activity: In progress.", "27 date already in the date field: the bracket is dropped");
ok(RR.stripBrackets("Pad activity: In progress (13 Nov).", { date: "12 Nov" }) === "Pad activity: In progress on 13 Nov.", "28 date not in the date field: kept, without brackets");
ok(RR.stripBrackets("Ship 43 fired (5 Dec, 16:15 UK).", {}) === "Ship 43 fired on 5 Dec at 16:15 UK.", "29 date and time kept without brackets when there is no date field");
ok(RR.stripBrackets("Booster 23 rolled out to Massey's (round 2).", { date: "28 Oct" }) === "Booster 23 rolled out to Massey's." && RR.stripBrackets("Ship 42 is returning (StarshipGazer, 14 Nov).", {}) === "Ship 42 is returning.", "30 anything else in brackets is dropped");
ok(RR.plainWords("Work continued (14 Nov).", { date: "4–14 Nov" }) === "Work continued." && RR.plainWords("Work continued (14 Nov).", { date: "3 Nov" }) === "Work continued on 14 Nov.", "31 plainWords passes the date field through (ranges count)");
{ const r = clone(road); const c = stat(r), h = c.history.find((x) => x.id === "x-2129006007086989559");
  h.updates = [...(h.updates || []), { date: "5 Dec", at: "2026-12-05T00:30:00.000Z", text: "Ship 43 single-engine firing confirmed (5 Dec) (SpaceX).", url: "https://x.com/x/status/3" }];
  const all = cardsOf(r).filter((p) => p && p.h).flatMap((p) => [p.h.text, p.h.card_text, ...(p.h.updates || []).flatMap((u) => [u.text, u.card_text])]).filter(Boolean);
  ok(!all.some((t) => /[()]/.test(t)), `32 no rendered card text has a bracket, even with a planted one (${all.length} lines)`); }

console.log(fails ? `\n${fails} of ${n} failed` : `\nall ${n} pass`); process.exit(fails ? 1 : 0);
