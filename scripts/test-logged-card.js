/* PREVIEW (full-app) H1 (Tusk / Scripto, 30 Nov): an auto-logged Flight Log card (the hand-off logs the flight itself) uses
   Bernardo's existing hand-picked photo for that flight (his recorded pick on the flight's Road entries; never a new choice,
   never a Road / livestream still nobody picked), keeps the photo's credit badge, and gets a headline built from its result
   in the Flight 15 style ("Flight 15 succeeds from Pad 2") for Success, Partial and Failure. No recorded pick -> the neutral
   placeholder, flagged. A photo already on a FLIGHTS entry is never swapped. No network, nothing written.
   node scripts/test-logged-card.js   (APP_PATH=<app.js> runs it against another app.js, e.g. d20e320's) */
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const H = require("./handover.js"), FL = require("./flightlog.js");
const APP = process.env.APP_PATH ? path.resolve(process.env.APP_PATH) : path.join(ROOT, "app.js");
let pass = 0, fail = 0; const check = (ok, name) => { if (ok) { pass++; console.log(`✅ ${name}`); } else { fail++; console.log(`❌ ${name}`); } };
const SIMDIR = path.join(ROOT, "tests", "fixtures", "flight-day-sim"); // prod port: fixtures live under tests/, never under sim/ (no ?sim on prod)
const J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
function app(wantList) {
  const src = fs.readFileSync(APP, "utf8").replace(/^const nowMs = .*$/m, "const nowMs = () => globalThis.__SIM_NOW;");
  const lines = src.split("\n"), starts = [];
  lines.forEach((l, i) => { const m = l.match(/^(?:async\s+)?(?:const|let|function)\s+([A-Za-z_$][\w$]*)/); if (m) starts.push({ name: m[1], i }); });
  const decl = (name) => { const k = starts.findIndex((s) => s.name === name); if (k < 0) return null;
    let end = lines.length; for (let j = starts[k].i + 1; j < lines.length; j++) if (/^(?:\S)/.test(lines[j]) && !/^[}\])]/.test(lines[j])) { end = j; break; }
    return lines.slice(starts[k].i, end).join("\n"); };
  const names = new Set(starts.map((x) => x.name));
  const want = wantList.filter((n) => names.has(n));
  const have = new Set(), parts = [];
  const add = (n) => { if (have.has(n)) return true; const d = decl(n); if (!d) return false; have.add(n); parts.unshift(d); return true; };
  want.forEach(add);
  for (let k = 0; k < parts.length; k++) for (const w of new Set(parts[k].match(/[A-Za-z_$][\w$]*/g) || [])) { if (!names.has(w) || have.has(w)) continue; const d = decl(w); if (!d || /className=|<\/[a-z]|^\s*<[A-Za-z]/m.test(d)) continue; have.add(w); parts.unshift(d); k = -1; break; }
  const window = { RoadPick: require("./road-pick.js"), RoadFlightLog: FL, RoadHandover: H, RoadCleanup: require("./cleanup.js"), addEventListener() {}, dispatchEvent() {}, location: { search: "" } };
  const React = { createElement() { return null; } }, document = {}, localStorage = { getItem() { return null; }, setItem() {} };
  const ret = `return { ${want.join(", ")}, lastLogged: () => LAST_LOGGED_N };`;
  for (let tries = 0; tries < 400; tries++) {
    try { return new Function("window", "React", "document", "localStorage", `${parts.join("\n")}\n${ret}`)(window, React, document, localStorage); }
    catch (e) { const m = String(e.message).match(/^(\w+) is not defined/) || String(e.message).match(/Cannot access '(\w+)' before initialization/);
      if (!m) throw e;
      if (/before initialization/.test(e.message)) { const i = parts.findIndex((p) => new RegExp(`^(?:const|let|function)\\s+${m[1]}\\b`).test(p)); const [p] = parts.splice(i, 1); parts.unshift(p); continue; }
      if (!add(m[1])) throw new Error(`no top-level ${m[1]} in app.js`); }
  }
  throw new Error("could not load app.js functions");
}

const WANT = ["heroAfterHandoff", "flightFromLL2", "placeholderFlight", "FLIGHTS", "LAST_LOGGED_N", "thumbOf", "cardPhotosOf", "pastRoadGroup", "pastCondensed", "pastSummary", "isLaunched", "ROAD_HIDDEN", "RTF_PLACEHOLDER", "roadForHero", "fleetRoad"];
const fleet = J(path.join(SIMDIR, "after-handoff", "vehicles.json"));
const heroOf = (A, live, road, now) => (A.heroAfterHandoff ? A.heroAfterHandoff(live, road, now) : (live || A.placeholderFlight(A.lastLogged() + 1)));
const road0 = J(path.join(SIMDIR, "after-handoff", "road.json")), N = road0.flight;
// Bernardo's recorded picks in the fixture, read straight from the data (the test's own reading of the rule)
const picks = [];
(road0.categories || []).forEach((c) => (c.history || []).forEach((h) => { const mo = h.media_override || {};
  if (Number(h.flight) === N && mo.keep_image && /^images\//.test(mo.image || "") && /\bBernardo\b/.test(`${mo.picked_by || ""} ${mo.note || ""}`)) picks.push({ cat: c.id, img: mo.image, author: mo.author, at: h.at }); }));
const want = (picks.filter((p) => p.cat === "pad").sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] || picks.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]);
const roadStills = new Set(); (road0.categories || []).forEach((c) => (c.history || []).forEach((h) => { const mo = h.media_override || {}; const img = mo.image || (h.photo && h.photo.image); if (img && !(mo.keep_image && /Bernardo/.test(`${mo.picked_by || ""} ${mo.note || ""}`))) roadStills.add(img); }));
console.log(`fixture: Flight ${N}; Bernardo's picks for it: ${picks.map((p) => `${p.cat}:${p.img}`).join(", ")}; expected card photo ${want && want.img}; app: ${path.relative(ROOT, APP) || APP}`);
const F15 = /^Flight \d+ succeeds from Pad \d+$/;
const HEAD = { success: (n, pad) => `Flight ${n} succeeds from ${pad}`, partial: (n, pad) => `Flight ${n} partly succeeds from ${pad}`, failure: (n, pad) => `Flight ${n} fails after liftoff from ${pad}` };
const run = (variant, road) => {
  const A = app(WANT), l = J(path.join(SIMDIR, variant, "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N);
  const before = A.FLIGHTS.map((f) => JSON.stringify(f.photo));
  const now = Date.parse(road.mission_alerts.liftoff_actual || l.net) + H.GRACE_MS + 30 * 60000; globalThis.__SIM_NOW = now;
  const live = A.flightFromLL2(l), hero = heroOf(A, live, road, now);
  const f = A.FLIGHTS.find((x) => x.n === N);
  // the Flight Log card reads the Road the page shows after the hand-off (rolled: Flight N's Road frozen into its archive)
  const shown = A.roadForHero(road, hero.n, fleet) || road;
  const group = f && A.pastSummary(shown, N).length ? A.pastRoadGroup(shown, N, A.FLIGHTS, A.ROAD_HIDDEN) : null, past = group ? A.pastCondensed(group) : [];
  return { A, f, live, past, before, shown };
};
for (const [variant, outcome] of [["after-handoff", "success"], ["after-handoff-partial", "partial"], ["after-handoff-failure", "failure"]]) {
  const road0c = JSON.parse(JSON.stringify(road0)), { A, f, live, past, before, shown: road } = run(variant, road0c), tag = `[${outcome}]`;
  check(!!f && f.auto_logged !== false, `${tag} Flight ${N} logged by the hand-off`);
  if (!f) continue;
  const pad = live.pad || "Pad 2";
  check(f.headline === HEAD[outcome](N, pad), `${tag} headline from the result, Flight 15 style: "${f.headline}" (want "${HEAD[outcome](N, pad)}")`);
  if (outcome === "success") check(F15.test(f.headline) && F15.test(A.FLIGHTS.find((x) => x.n === 15).headline), `${tag} same pattern as Flight 15's "${A.FLIGHTS.find((x) => x.n === 15).headline}"`);
  const th = A.thumbOf(f, past, road);
  check(!!want && th === want.img, `${tag} card thumbnail = Bernardo's existing pick ${want && want.img} (got ${th})`);
  check(!roadStills.has(th), `${tag} thumbnail is not a Road / livestream still nobody picked`);
  const photos = A.cardPhotosOf(f, past, road);
  check(photos[0] && photos[0].src === want.img && photos[0].credit === String(want.author).replace(/^@/, ""), `${tag} opened card leads with the pick and keeps its credit badge (${photos[0] && photos[0].src} · ${photos[0] && photos[0].credit})`);
  check(photos.slice(1).every((p) => !p.src || !!p.credit), `${tag} every other opened-card photo keeps its credit badge`);
  const pickSet = new Set(picks.map((p) => p.img));
  check(photos.every((p) => pickSet.has(p.src)), `${tag} every carousel slot is one of Bernardo's picks for Flight ${N} (${photos.map((p) => p.src).join(", ")})`);
  check(!photos.some((p) => roadStills.has(p.src)), `${tag} no unpicked Road / livestream still in any carousel slot`);
  check([...pickSet].every((img) => photos.some((p) => p.src === img)), `${tag} none of his picks for Flight ${N} is dropped`);
  check(typeof f.highlights === "string", `${tag} highlights block kept (empty = "Highlights coming soon")`);
  check(A.FLIGHTS.filter((x) => x.n !== N).every((x, i) => JSON.stringify(x.photo) === before[i]), `${tag} no photo on an existing Flight Log card was swapped`);
}
{ // non-auto-logged cards (F15, F14, …): thumbnail and carousel exactly as d20e320 (the frozen expectation below is d20e320's)
  const road = JSON.parse(JSON.stringify(road0)), { A } = run("after-handoff", road);
  A.FLIGHTS.forEach((f) => { if (!f.photo) f.photo = { thumb: `images/f${f.n}-thumb.jpg`, gallery: [`images/f${f.n}-a.jpg`, `images/f${f.n}-b.jpg`] }; }); // app.js's own default-photo rule (a top-level statement the loader skips)
  const snap = (n) => { const f = A.FLIGHTS.find((x) => x.n === n); return JSON.stringify([A.thumbOf(f, [], road), A.cardPhotosOf(f, [], road).map((p) => [p.src, p.credit])]); };
  const want = { 15: '["images/f15-story/01-hero-ship-caught.jpg",[["images/f15-story/01-hero-ship-caught.jpg","SpaceX"],["images/f15-story/02-rollout-ship42-to-pad.jpg","SpaceX"],["images/f15-story/03-liftoff.jpg","SpaceX"],["images/f15-story/04-ascent-stack-climbing.jpg","SpaceX"],["images/f15-story/05-hot-staging.jpg","SpaceX"],["images/f15-story/06-booster-landing-burn-gulf.jpg","SpaceX"],["images/f15-story/07-orbit-over-nile.jpg","SpaceX"],["images/f15-story/08-reentry-plasma.jpg","SpaceX"],["images/f15-story/09-ship-landing-burn-at-tower.jpg","SpaceX"],["images/f15-story/10-aftermath-tower-team.jpg","SpaceX"]]]',
    14: '["images/f14-thumb.jpg",[["images/f14-b.jpg","SpaceX"],["images/f14-a.jpg","SpaceX"]]]' };
  for (const n of [15, 14]) check(snap(n) === want[n], `[Flight ${n}, not auto-logged] thumbnail and carousel unchanged (${snap(n).slice(0, 90)}…)`);
}
{ // no recorded pick for the flight -> neutral placeholder, flagged; never a Road still
  const road = JSON.parse(JSON.stringify(road0));
  (road.categories || []).forEach((c) => (c.history || []).forEach((h) => { if (h.media_override) { delete h.media_override.keep_image; delete h.media_override.picked_by; delete h.media_override.note; } }));
  const { A, f, past, shown } = run("after-handoff", road);
  const th = f && A.thumbOf(f, past, shown);
  check(!!f && th === A.RTF_PLACEHOLDER && f.photo && f.photo.placeholder_flag === true, `[no pick] neutral placeholder, flagged (thumb ${th}, flag ${f && f.photo && f.photo.placeholder_flag})`);
}
{ // a real FLIGHTS entry (story writer / Bernardo) always wins: nothing is re-picked or swapped
  const road = JSON.parse(JSON.stringify(road0)), A = app(WANT), l = J(path.join(SIMDIR, "after-handoff", "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N);
  const mine = { thumb: "images/f15-thumb.jpg", gallery: ["images/f15-a.jpg"] };
  A.FLIGHTS.push({ n: N, date: l.net, pad: "Pad 2", block: "V3", booster: "B23", ship: "S43", outcome: "success", headline: "Hand-written", highlights: "", story: "x", photo: mine });
  const now = Date.parse(l.net) + H.GRACE_MS + 30 * 60000; globalThis.__SIM_NOW = now; heroOf(A, A.flightFromLL2(l), road, now);
  const f = A.FLIGHTS.filter((x) => x.n === N);
  check(f.length === 1 && f[0].photo === mine && f[0].headline === "Hand-written" && A.thumbOf(f[0], [], road) === mine.thumb, `[picked photo] a photo set on the flight's own entry is never swapped`);
}
console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
