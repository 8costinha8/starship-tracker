#!/usr/bin/env node
/* 29 Nov 2026 (Bernardo 28 Nov 23:40 UK: "Why is there so many early updates here I thought it was supposed to be semi
   synthesized?"). Earlier updates = ONE pool condensed ONCE (scripts/road-rules.js condenseRows #7); a card with review beats
   shows the beats only (Option A) and carries the raw posts' links; scrub() never leaves an orphan "reports / said / says".
   Offline, deterministic: frozen fixture road (production main 9a511a0) + the committed road.json for the scrub scan.
   No network, no pushes, nothing written. node scripts/test-f16-earlier.js */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const RR = require("./road-rules.js");
globalThis.RoadRules = RR;
try { globalThis.RoadMoveRoute = require("./move-route.js"); } catch (e) { /* optional */ }
const src = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const FIX = path.join(ROOT, "tests/fixtures/f16-earlier/road-live-9a511a0.json");
const CASES = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/f16-earlier/bernardo-cases.json"), "utf8"));
let fails = 0, n = 0; const check = (ok, m) => { n++; console.log((ok ? "ok   " : "FAIL ") + m); if (!ok) fails++; };

// load app.js top-level declarations by name (+ dependencies), like tests/test-road-parity.js
const WANT = ["rtfCards", "roadForFlight", "rtfRows", "roadBoxEntries", "parityEarlier", "rtfRowText", "rowSingle", "scrub", "cardT", "earlierNewestFirst", "cardIso"];
const EXTRA = new Set();
const W = { RoadPick: require("./road-pick.js"), RoadRules: RR, RoadMoveRoute: globalThis.RoadMoveRoute, addEventListener() {}, dispatchEvent() {} };
function load() {
  const lines = src.split("\n"), starts = [];
  lines.forEach((l, i) => { const m = l.match(/^(?:async\s+)?(?:const|let|function)\s+([A-Za-z_$][\w$]*)/); if (m) starts.push({ name: m[1], i }); });
  const decl = (name) => { const k = starts.findIndex((s) => s.name === name); if (k < 0) return null; let end = lines.length;
    for (let j = starts[k].i + 1; j < lines.length; j++) if (/^\S/.test(lines[j]) && !/^[}\])]/.test(lines[j])) { end = j; break; } return lines.slice(starts[k].i, end).join("\n"); };
  const have = new Set(), parts = []; const add = (nm) => { if (have.has(nm)) return true; const d = decl(nm); if (!d) return false; have.add(nm); parts.unshift(d); return true; };
  WANT.forEach(add); [...EXTRA].forEach(add);
  const window = W, React = { createElement() { return null; } }, document = {}, localStorage = { getItem() { return null; }, removeItem() {} };
  for (let t = 0; t < 600; t++) {
    try { return new Function("window", "React", "document", "localStorage", `${parts.join("\n")}\nreturn { ${WANT.join(", ")} };`)(window, React, document, localStorage); }
    catch (e) { const m = String(e.message).match(/^(\w+) is not defined/) || String(e.message).match(/Cannot access '(\w+)' before initialization/); if (!m) throw e;
      if (/before initialization/.test(e.message)) { const i = parts.findIndex((p) => new RegExp(`^(?:const|let|function)\\s+${m[1]}\\b`).test(p)); const [p] = parts.splice(i, 1); parts.unshift(p); continue; }
      if (!add(m[1])) throw new Error("no top-level " + m[1]); }
  }
  throw new Error("could not load app.js");
}
let A; const fixRoad = JSON.parse(fs.readFileSync(FIX, "utf8"));
for (let t = 0; t < 200; t++) { try { A = load(); const r = A.rtfRows(fixRoad); A.roadBoxEntries(fixRoad, r.rows); A.rtfCards(A.roadForFlight(fixRoad, 16)).forEach((c) => c.h && (c.h.updates || []).forEach((u) => A.rtfRowText(u))); break; }
  catch (e) { const m = String(e.message).match(/^(\w+) is not defined/); if (!m || EXTRA.has(m[1])) throw e; EXTRA.add(m[1]); } }

const ORPHAN = /(^|[.!?]\s+)(?:reports?|reported|said|says)\b/i;
const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cardsOf = (road) => A.rtfCards(road).filter((c) => c && !c.empty && c.h);
const card = (cards, name) => cards.find((c) => c.cat && c.cat.name === name);

// ---------- 1. condenseRows unit cases: Bernardo's video, raw pool (every row the c1c95b6 code showed) ----------
for (const k of Object.keys(CASES.raw_pools)) {
  const pool = CASES.raw_pools[k];
  const out = RR.condenseRows(pool.rows).rows;
  check(out.length === pool.expect_condensed, `condenseRows ${k}: ${pool.rows.length} raw rows → ${pool.expect_condensed} (got ${out.length}: ${out.map((u) => (u.at || u.date || "").slice(0, 16) + " " + String(u.text).slice(0, 28)).join(" | ")})`);
  for (const [i, a] of out.entries()) for (const b of out.slice(i + 1)) {
    check(RR.condenseRows([a, b]).rows.length === 2, `condenseRows ${k}: no two kept rows make the same claim (${String(a.text).slice(0, 30)} / ${String(b.text).slice(0, 30)})`);
    check(norm(a.text) !== norm(b.text), `condenseRows ${k}: no identical text (${String(a.text).slice(0, 40)})`);
  }
  const keptUrls = new Set(out.flatMap((u) => [u.url, ...(u.merged || []).map((m) => m.url)]).filter(Boolean));
  for (const r of pool.rows) if (r.url) check(keptUrls.has(r.url), `condenseRows ${k}: dropped link carried (${r.url.slice(-19)} ${String(r.text).slice(0, 30)})`);
  for (const w of pool.expect_winners || []) {
    const hit = out.find((u) => u.url === w.url);
    check(!!hit, `condenseRows ${k}: kept row is ${w.why} (${w.url.slice(-30)})`);
  }
}
// rule details
{ const day = { id: "beat-nsf-x", text: "Cryo proof testing completed at Massey's.", date: "23 Oct", time_known: false, review_source: "NASASpaceFlight.com", url: "https://nsf/a" };
  const timed = { text: "Ship 43 completed cryo proof testing.", at: "2026-10-23T21:17:48.000Z", url: "https://x.com/a/status/1" };
  const nextDayUK = { text: "Ship 43 completed cryo proof testing.", at: "2026-10-23T23:30:00.000Z", url: "https://x.com/a/status/2" }; // 24 Oct 00:30 BST
  check(RR.condenseRows([day, timed]).rows.length === 1, "day-only row + timed row of the same claim on the same UK day = one row");
  check(RR.condenseRows([day, nextDayUK]).rows.length === 2, "day-only row does not match a timed row on the next UK day (23:30Z = 24 Oct 00:30 BST)");
  const kept = RR.condenseRows([timed, day]).rows[0];
  check(kept.url === day.url && (kept.merged || []).some((m) => m.url === timed.url), "beat beats other source; the other row's link is carried on merged");
  const nsf = { text: "Booster 23 lifted onto the cryo stand.", at: "2026-10-12T21:00:00.000Z", url: "https://x.com/NASASpaceflight/status/3", handle: "NASASpaceflight" };
  const other = { text: "Booster 23 placed on the cryo stand.", at: "2026-10-12T20:00:00.000Z", url: "https://x.com/b/status/4" };
  const single = { text: "Booster 23 set on the cryo stand.", at: "2026-10-12T19:30:00.000Z", url: "https://x.com/c/status/5", unverified: true };
  check(RR.condenseRows([single, other, nsf]).rows[0].url === nsf.url, "NSF beats other and single-source even when later");
  check(RR.condenseRows([single, other]).rows[0].url === other.url, "other beats single-source");
  const early = { ...other, at: "2026-10-12T18:00:00.000Z", url: "https://x.com/b/status/6" };
  check(RR.condenseRows([other, early]).rows[0].url === early.url, "same source rank: earliest is kept");
  const far = { ...other, at: "2026-10-13T00:30:00.000Z", url: "https://x.com/b/status/7" };
  check(RR.condenseRows([other, far]).rows.length === 2, "instant claims > 2 h apart stay two rows");
  const mv1 = { text: "Booster 23 rolled out to Massey's.", at: "2026-10-13T05:00:00.000Z", url: "u1" }, mv2 = { text: "Booster 23 moved to Massey's.", at: "2026-10-15T04:00:00.000Z", url: "u2" }, mv3 = { text: "Booster 23 moved to Massey's.", at: "2026-10-17T06:00:00.000Z", url: "u3" };
  check(RR.condenseRows([mv1, mv2]).rows.length === 1 && RR.condenseRows([mv1, mv3]).rows.length === 2, "moves: same destination within 3 days = one row; 4+ days apart = two");
  const d1 = { text: "Completed two cryo proof tests.", at: "2026-10-23T21:00:00.000Z", url: "d1" }, d2 = { text: "Cryo proof testing completed.", at: "2026-10-24T15:53:00.000Z", url: "d2" }, d3 = { text: "Cryo proof testing completed.", at: "2026-10-25T12:00:00.000Z", url: "d3" };
  check(RR.condenseRows([d1, d2]).rows.length === 1 && RR.condenseRows([d1, d3]).rows.length === 2, "completions: within 36 h = one row (either word order); 39 h apart = two");
  const done = { ...d2, done_row: true, url: "dd" };
  check(RR.condenseRows([d1, done]).rows.some((u) => u.done_row), "a demoted completing headline (done_row) is never dropped");
  const pend = { id: [...RR.PENDING][0], text: "Ship 43 lifted on the chopsticks.", at: "2026-10-27T00:00:00.000Z", url: "p1" }, pend2 = { text: "Ship 43 lifted on the chopsticks.", at: "2026-10-27T00:20:00.000Z", url: "p2" };
  check(RR.condenseRows([pend, pend2]).rows.length === 2, "PENDING rows are never merged");
}

// ---------- 2. Live S43 / B23 cryo cards (frozen production road): 2 and 4 Earlier rows, matching preview r3.4 ----------
function cardChecks(road, label, names) {
  const cards = cardsOf(A.roadForFlight(road, road.flight));
  for (const [name, want] of Object.entries(names)) {
    const c = card(cards, name);
    check(!!c, `${label}: card ${name} exists`);
    if (!c) continue;
    const rows = c.h.updates || [];
    check(rows.length === want, `${label}: ${name} has ${want} Earlier updates (got ${rows.length}: ${rows.map((u) => String(u.text).slice(0, 30)).join(" | ")})`);
    const texts = rows.map((u) => A.rtfRowText(u));
    check(new Set(texts.map(norm)).size === texts.length, `${label}: ${name} no identical Earlier text`);
    check(!texts.some((t) => norm(t) === norm(c.h.card_text || c.h.text)), `${label}: ${name} no Earlier row repeats the headline`);
    check(RR.condenseRows(rows).rows.length === rows.length, `${label}: ${name} no two Earlier rows make the same claim (condense is a no-op)`);
    check(!texts.some((t) => ORPHAN.test(t)), `${label}: ${name} no orphan reports/said/says in Earlier text`);
    // nothing silently lost: every raw post for this card is a row, merged on a row, the headline, or on covered
    const have = new Set([c.h.url, ...rows.flatMap((u) => [u.url, ...(u.merged || []).map((m) => m && m.url)]), ...(c.h.covered || []).map((x) => x.url)].filter(Boolean));
    for (const u of (/^Cryo/.test(name) && CASES.raw_pools[name.replace(/^.*· /, "") + " cryo"] || {}).rows || []) if (u.url && !/^beat-/.test(u.id || "") && label === "fixture road" && !RR.isLocationOnly(u.text, true)) // location-only moves are hidden by design (kept in the data)
      check(have.has(u.url), `${label}: ${name} raw post kept as link (${u.url.slice(-19)} ${String(u.text).slice(0, 30)})`);
    // single-source label: every unverified row shows it
    for (const u of rows) if (u.unverified || u.trust === "unconfirmed" || u.single_source) check(A.rowSingle(u), `${label}: ${name} unverified row is labelled Single source (${String(u.text).slice(0, 30)})`);
  }
  return cards;
}
// B23 Earlier is 5 after the 29 Nov headline-relevance rule (30 Oct return demoted under the Round 2 pill).
// 6 Dec 19:28 (Bernardo: location-only moves never appear as card updates): the move rows (rolled out to / left / returned to / is at) are
// notify_only, kept in the data and hidden, so the counts below are the status milestones only: S43 cryo 0 (its only rows were moves), B23 cryo 2, S43 Pad 3.
// 8 Dec (SPEC R5/D6, Bernardo-approved): the B23 cryo card now LEADS with the 15 Oct completion (a non-event "showed no visible testing" never leads), so it is no longer an Earlier row: B23 cryo 2 → 1 (the 12 Oct stand lift).
const fixCards = cardChecks(fixRoad, "fixture road", { "Cryo tests · Ship 43": 0, "Cryo tests · Booster 23": 1, "Pad activity · Ship 43": 1 /* 8 Dec D10: the three chopstick-lift rows are one lift and fold into the headline; only the pusher row stays */ });
{ const s43 = card(fixCards, "Cryo tests · Ship 43");
  const earlier = (s43.h.updates || []).map((u) => A.rtfRowText(u));
  const folded = [...(s43.h.covered || []), ...(s43.h.updates || []).flatMap((u) => u.merged || [])].map((m) => String((m && (m.text || m.card_text)) || ""));
  const t = [s43.h.card_text || s43.h.text, ...earlier, ...folded].join(" | ");
  check(/Ship 43 completed two cryo proof tests at Massey's/.test(t) && !/Massey's\. reports/.test(t) && !/then returned/.test(s43.h.card_text || s43.h.text || ""),
    "S43 23 Oct is the short two-tests line (never \"Massey's. reports\", return not in the headline)"); }

// 7 Dec (batch s43-recap-fix #6): a hidden location move is hidden on the CARD only. Its post URL stays in the data (the
// fixture road, unchanged by rendering) and is never shown as an Earlier row on that card.
{ const data = JSON.stringify(fixRoad); let hidden = 0;
  for (const [pool, v] of Object.entries(CASES.raw_pools || {})) for (const u of (v && v.rows) || []) {
    if (!u || !u.url || /^beat-/.test(u.id || "") || !RR.isLocationOnly(u.text, true)) continue;
    hidden++;
    check(data.includes(u.url), `hidden move URL stays in the data (${pool}: ${u.url.slice(-19)} ${String(u.text).slice(0, 34)})`);
    const c = card(fixCards, "Cryo tests · " + pool.replace(/ cryo$/, ""));
    if (c) check(!(c.h.updates || []).some((r) => r.url === u.url && RR.isLocationOnly(A.rtfRowText(r), true)), `hidden move is not an Earlier row on its card (${u.url.slice(-19)})`);
  }
  check(hidden >= 3, `the fixture has hidden location moves to check (${hidden})`); }

// ---------- 3. Asset presence: photo + credit + link kept on every card ----------
for (const c of fixCards) {
  const mo = c.h.media_override;
  if (!mo || !mo.image) continue;
  const local = /^images\//.test(mo.image);
  check(!local || fs.existsSync(path.join(ROOT, mo.image)), `asset: ${c.cat.name} photo file exists (${mo.image})`);
  check(!!(mo.author || mo.default_photo) && !!mo.post_url, `asset: ${c.cat.name} photo has a credit and its post link (${mo.author || "default"} · ${String(mo.post_url).slice(-19)})`);
}
for (const name of CASES.cards_with_photo) { const c = card(fixCards, name); check(!!(c && c.h.media_override && c.h.media_override.image), `asset: ${name} still has its picture`); check(!!(c && c.h.url), `asset: ${name} still links its headline post`); }
check(!fixCards.some((c) => c.h.media_override && c.h.media_override.needs_fill && c.h.media_override.crop && /bars|letterbox/i.test(String(c.h.media_override.crop))), "no flat bars: needs-fill cards carry no letterbox crop");

// ---------- 4. Page 1 = condensed copy of Page 2: same Earlier rows, same words ----------
{ const rows = A.rtfRows(fixRoad).rows; const boxes = A.roadBoxEntries(fixRoad, rows);
  for (const c of fixCards) {
    const e = (boxes[c.cat.id] || []).find((x) => x.id === c.id);
    if (!e) continue;
    const p2 = A.earlierNewestFirst(c.h.updates).map((u) => A.rtfRowText(u));
    check(JSON.stringify(e.earlier.map((x) => x.text)) === JSON.stringify(p2), `parity: ${c.cat.name} Page 1 Earlier rows = Page 2 (${e.earlier.length}/${p2.length})`);
    check(e.earlier.every((x, i) => x.single === A.rowSingle(A.earlierNewestFirst(c.h.updates)[i])), `parity: ${c.cat.name} Single source labels match`);
  } }

// ---------- 5. scrub scan: every string in road.json (committed + frozen fixture) ----------
for (const [label, file] of [["road.json", path.join(ROOT, "road.json")], ["fixture road", FIX]]) {
  const road = JSON.parse(fs.readFileSync(file, "utf8")); const seen = new Set(); const bad = [];
  const walk = (o) => { if (typeof o === "string") { if (seen.has(o)) return; seen.add(o); const s = A.scrub(o); if (s !== o && ORPHAN.test(s) && !ORPHAN.test(o)) bad.push(o.slice(0, 60) + " => " + s.slice(0, 60)); if (s !== o && /\b(?:per|via|according to)\s*[.!?]?$/i.test(s)) bad.push("dangling: " + s.slice(0, 60)); return; }
    if (o && typeof o === "object") for (const v of Object.values(o)) walk(v); };
  walk(road);
  check(bad.length === 0, `scrub scan ${label}: ${seen.size} strings, no orphan reports/said/says or dangling per/via (${bad.join(" || ") || "ok"})`);
}
for (const [i, o] of [["Cryo proof testing completed at Massey's. NSF reports two tests that day. SpaceX has not stated a result.", "Cryo proof testing completed at Massey's. Two tests that day. SpaceX has not stated a result."],
  ["NSF said the test went well.", "The test went well."], ["Rolled out, per NSF.", "Rolled out."], ["Reports suggest Ship 43 rolled.", "Reports suggest Ship 43 rolled."],
  ["Tested (NASASpaceflight, 3 Nov).", "Tested (3 Nov)."], ["Ship lifted (per NSF).", "Ship lifted."]])
  check(A.scrub(i) === o, `scrub("${i.slice(0, 40)}…") = "${o.slice(0, 40)}…" (got "${A.scrub(i)}")`);
check(A.rtfRowText({ text: "Cryo proof testing completed at Massey's. NSF reports two tests that day.", review_source: "NASASpaceFlight.com" }).includes("NSF reports"), "review-layer rows are not scrubbed (rtfRowText)");
check(A.rowSingle({ text: "x", unverified: true }) && A.rowSingle({ text: "x", trust: "unconfirmed" }) && !A.rowSingle({ text: "x" }), "rowSingle: unverified / unconfirmed rows get Single source");

// ---------- 6. Rule is by data, not by flight: the same road shifted to Flight 17 (S44 / B24) ----------
{ const r = JSON.parse(JSON.stringify(fixRoad).replace(/\b(Ship|S)(\s?)43\b/g, "$1$244").replace(/\b(Booster|B)(\s?)23\b/g, "$1$224"));
  r.flight = 17; r.vehicles = ["B24", "S44"]; r.hardware_flights = { B24: 17, S44: 17 };
  for (const c of r.categories) for (const h of c.history || []) if (h.flight === 16) h.flight = 17;
  for (const f of r.feed_items || []) if (f.flight === 16) f.flight = 17;
  if (r.review) for (const k of ["beats", "pills"]) for (const b of r.review[k] || []) if (b.flight === 16) b.flight = 17;
  if (r.flightlog_pins && Number(r.flightlog_pins.flight) === 16) r.flightlog_pins.flight = 17;
  cardChecks(r, "shifted to Flight 17", { "Cryo tests · Ship 44": 0, "Cryo tests · Booster 24": 1, "Pad activity · Ship 44": 1 /* D10 */ }); }

console.log(`\n${n - fails}/${n} checks passed`);
if (fails) { console.error(fails + " failure(s)"); process.exit(1); }
console.log("All f16-earlier checks passed.");
