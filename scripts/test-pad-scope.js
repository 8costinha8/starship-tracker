#!/usr/bin/env node
/* 29 Nov 2026 (Bernardo: Page 1 Pad box said "Work continued on Pad 1." / In progress on Flight 16, while its pills were the S43 pusher
   test and "Pad 2 work has resumed"). The Pad box summary and status come from the CURRENT flight's pad (road.pad, default "Pad 2")
   and never from another pad's items: render time (app.js roadPadScoped / useRoad) and checker side (road-rules.js fixPadSummary,
   check-road.js status + applyUpdates guards, summary-scope.js). Also: past-flight pad pill `at` year (was 2001) and its beat target
   (was the Pad 1 post). Frozen fixture (prod main 9a511a0) + a copy shifted to Flight 17. Offline, writes nothing. */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const RR = require("./road-rules.js"); globalThis.RoadRules = RR;
const RV = require("./review-rules.js"), SC = require("./summary-scope.js");
const CR = require("./check-road.js");
const { appFns } = require("./app-fns-test-helper.js");
const fix = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/f16-earlier/road-live-9a511a0.json"), "utf8"));
const sources = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/f16-review/f16-sources.json"), "utf8"));
let fails = 0, n = 0; const check = (ok, m) => { n++; console.log((ok ? "ok   " : "FAIL ") + m); if (!ok) fails++; };
const padOf = (r) => r.categories.find((c) => c.id === "pad");
const shifted = (r) => { const x = JSON.parse(JSON.stringify(r).replace(/\b(Ship|S)(\s?)43\b/g, "$1$244").replace(/\b(Booster|B)(\s?)23\b/g, "$1$224"));
  x.flight = 17; x.vehicles = ["B24", "S44"]; x.hardware_flights = { B24: 17, S44: 17 };
  for (const c of x.categories) for (const h of c.history || []) if (h.flight === 16) h.flight = 17; return x; };

const roads = { "Flight 16 (fixture 9a511a0)": fix, "shifted to Flight 17": shifted(fix) };
// a Flight 17 copy whose pad is Pad 1: now "Pad 2 work has resumed." is the other pad's (rule by data, not by number)
{ const r = shifted(fix); r.pad = "Pad 1"; const c = padOf(r); c.latest = "Pad 2 work has resumed."; c.log_latest = "Pad 2 repairs underway."; roads["Flight 17 on Pad 1"] = r; }

for (const [label, road] of Object.entries(roads)) {
  const ours = road.pad || "Pad 2", pad = padOf(road);
  check(RR.isOtherPad(pad.latest, road), `${label}: stored category still carries the bad line (test input is real): "${pad.latest}"`);
  const f = RR.padScoped(road, pad);
  const wantLatest = ours === "Pad 1" ? /Pad 1/ : /Pad 2/;
  check(wantLatest.test(f.latest) && !RR.isOtherPad(f.latest, road), `${label}: render-time Pad summary comes from ${ours}: "${f.latest}"`);
  check(!RR.isOtherPad(f.log_latest, road), `${label}: render-time Pad overview line comes from ${ours}: "${f.log_latest}"`);
  check(f.status === "progress", `${label}: Pad status is In progress because ${ours} has an item (got ${f.status})`);
  // checker side: heals the stored line, idempotent, writes nothing else
  const r2 = structuredClone(road), logs = [];
  const ch1 = RR.fixPadSummary(r2, (s) => logs.push(s)), ch2 = RR.fixPadSummary(r2, () => {});
  check(ch1 === true && ch2 === false, `${label}: fixPadSummary heals once and is idempotent (changed ${ch1} then ${ch2}; ${logs.length} log line(s))`);
  check(JSON.stringify(padOf(r2)) !== JSON.stringify(pad) && JSON.stringify({ ...padOf(r2), latest: 0, log_latest: 0 }) === JSON.stringify({ ...pad, latest: 0, log_latest: 0 }), `${label}: only latest / log_latest changed on the Pad category`);
  check(JSON.stringify(r2.categories.filter((c) => c.id !== "pad")) === JSON.stringify(road.categories.filter((c) => c.id !== "pad")), `${label}: no other category touched`);
  // no pad item at all: Not yet / Nothing reported, never another pad's
  const r3 = structuredClone(road); padOf(r3).history = (padOf(r3).history || []).filter((h) => RR.isOtherPad(`${h.text} ${h.card_text || ""}`, r3, h.hardware));
  RR.fixPadSummary(r3, () => {});
  check(padOf(r3).status === "none" && padOf(r3).latest === "Nothing reported yet", `${label}: only another pad's items → Pad box is "Nothing reported yet" / Not yet (got ${padOf(r3).status} / ${padOf(r3).latest})`);
  // the other pad's entry is not an eligible summary source
  const other = padOf(road).history.find((h) => RR.isOtherPad(`${h.text}`, road, h.hardware));
  check(!other || SC.inScope(road, { ...other, box: "pad" }) === false, `${label}: summary-scope.inScope rejects the other pad's entry (${other && other.text})`);
  // checker apply path: a new other-pad post changes neither summary nor status
  const r4 = structuredClone(road); const p4 = padOf(r4); const goodLine = ours === "Pad 1" ? "Work continued on Pad 1." : "Pad 2 work has resumed."; p4.latest = goodLine; p4.log_latest = goodLine; p4.status = "progress";
  const otherLine = ours === "Pad 1" ? "Crews poured concrete at Pad 2." : "Crews poured concrete at Pad 1.", ownLine = ours === "Pad 1" ? "Crews poured concrete at Pad 1." : "Crews poured concrete at Pad 2.";
  const item = { title: otherLine, text: otherLine, src: "@RGVaerialphotos", tier: "trusted", publishedAt: "2026-11-29T10:00:00.000Z", key: "k-padscope-" + label.length, url: "https://x.com/RGVaerialphotos/status/2127000000000000001" };
  const upd = { item: 1, box: "pad", line: otherLine, status: "progress", short: otherLine, supersedes: true };
  try { CR.applyUpdates(r4, [item], [upd], () => {}, 5); } catch (e) { console.log("applyUpdates threw: " + e.message); }
  { const r5 = structuredClone(r4); padOf(r5).latest = goodLine;
    CR.applyUpdates(r5, [{ ...item, key: item.key + "-own" }], [{ ...upd, line: ownLine, short: ownLine }], () => {}, 5);
    check(padOf(r5).latest.replace(/\.$/, "") === ownLine.replace(/\.$/, ""), `${label}: control: this flight's own pad post ("${ownLine}") does replace the Pad summary (got "${padOf(r5).latest}")`); }
  check(padOf(r4).latest === goodLine && padOf(r4).status === "progress", `${label}: checker applyUpdates: another pad's post ("${otherLine}") does not replace the Pad summary (got "${padOf(r4).latest}")`);
  // pills: no pill year before 2020, no pad pill or target from the other pad, past-flight pad pill targets its card
  const out = RV.applyToRoad(structuredClone(road), { sources, log: () => {} });
  const pills = out.road.review.pills;
  check(pills.every((p) => !p.at || +String(p.at).slice(0, 4) >= 2020) && pills.every((p) => !p.endAt || +String(p.endAt).slice(0, 4) >= 2020), `${label}: every pill at/endAt has a real year (no 2001) — ${pills.filter((p) => +String(p.at).slice(0, 4) < 2020).map((p) => p.id).join(",") || "ok"}`);
  const otherId = other && other.id;
  check(!otherId || pills.every((p) => p.beatId !== otherId && p.sourceId !== otherId), `${label}: no pill is built from or targets the other pad's post (${otherId})`);
  const past = pills.filter((p) => p.box === "pad" && p.flight !== road.flight);
  check(past.length > 0 && past.every((p) => !(road.categories.find((c) => c.id === "pad").history || []).some((h) => h.id === p.beatId)), `${label}: past-flight Pad pills (${past.map((p) => p.id).join(", ")}) do not target a current-flight post`);
  check(past.every((p) => /^rtf-pad-/.test(p.beatId)), `${label}: past-flight Pad pills target their card (${past.map((p) => p.beatId).join(", ")})`);
  const cur = pills.filter((p) => p.box === "pad" && p.flight === road.flight);
  check(cur.every((p) => !RR.isOtherPad(p.text, road)), `${label}: current-flight Pad pills never speak of another pad (${cur.map((p) => p.text).join(" | ")})`);
  // a pad pill's pad pill window is that pad's own dates
  const f15 = pills.find((p) => p.id === "pill-PAD-pad-f15-r1");
  check(!f15 || (f15.at >= "2026-11-01" && f15.at <= "2026-11-14" && f15.beatDate === ""), `${label}: F15 Pad pill window is Nov 2026 and has no borrowed beat date (at ${f15 && f15.at}, beatDate "${f15 && f15.beatDate}")`);
}

// the committed live road.json (any later checker data) still renders a Pad summary from this flight's pad
{ const live = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8")), f = RR.padScoped(live, padOf(live));
  check(!RR.isOtherPad(f.latest, live) && !RR.isOtherPad(f.log_latest, live), `committed road.json: Pad summary is this flight's pad ("${f.latest}")`); }

// render path in app.js: roadPadScoped (used by useRoad) gives the Page 1 box line
appFns(["roadPadScoped"], ({ roadPadScoped }) => {
  const c = roadPadScoped(fix, padOf(fix));
  check(c.latest === "Pad 2 work has resumed." && c.log_latest === "Pad 2 repairs underway." && c.status === "progress", `app.js roadPadScoped: Page 1 Pad box reads "${c.latest}" / ${c.status}`);
  check(roadPadScoped(fix, fix.categories.find((x) => x.id === "cryo")) === fix.categories.find((x) => x.id === "cryo"), "app.js roadPadScoped leaves other boxes untouched (same object)");
  const good = { ...padOf(fix), latest: "Pad 2 work has resumed." };
  check(roadPadScoped(fix, good) === good || (roadPadScoped(fix, good).latest === good.latest), "app.js roadPadScoped: an already-correct Pad box is unchanged");
  return true;
});

console.log(`\n${n - fails}/${n} checks passed`);
if (fails) { console.error(fails + " failure(s)"); process.exit(1); }
console.log("All pad-scope checks passed.");
