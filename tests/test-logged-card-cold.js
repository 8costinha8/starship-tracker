/* PROD port of preview 69f2c6f 1 Dec (Tusk hero review of 5e2d325, Scripto 11:25 UK): a COLD first render of an auto-logged Flight Log card
   (no cached road.json; the Launch Library answer arrives before road.json) must never freeze "V3 · /" or the placeholder photo
   into the card. It shows its vehicles and Bernardo's picked photo once road.json arrives (until then the flight is not logged and
   the top card keeps its result), and a card built from an older road (a stale cached copy) is rebuilt when the newer road arrives.
   Also: a past logged card (Flight 15, a real FLIGHTS entry) renders the same cold and warm. Same app.js loader as
   scripts/test-logged-card.js. No network, nothing written.
   node tests/test-logged-card-cold.js   (APP_PATH=<app.js> runs it against another app.js) */
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const S = path.join(ROOT, "scripts");
const H = require(path.join(S, "handover.js")), FL = require(path.join(S, "flightlog.js"));
const APP = process.env.APP_PATH ? path.resolve(process.env.APP_PATH) : path.join(ROOT, "app.js");
let pass = 0, fail = 0; const check = (ok, name) => { if (ok) { pass++; console.log(`✅ ${name}`); } else { fail++; console.log(`❌ ${name}`); } };
const SIMDIR = path.join(ROOT, "tests", "fixtures", "flight-day-sim");
const J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const require_ = (m) => require(path.join(S, m));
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
  const window = { RoadPick: require_("road-pick.js"), RoadFlightLog: FL, RoadHandover: H, RoadCleanup: require_("cleanup.js"), addEventListener() {}, dispatchEvent() {}, location: { search: "" } };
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

const WANT = ["heroAfterHandoff", "flightFromLL2", "placeholderFlight", "FLIGHTS", "LAST_LOGGED_N", "thumbOf", "cardPhotosOf", "isLaunched", "LOGGED_CARD_PLACEHOLDER_IMG"];
const road0 = J(path.join(SIMDIR, "after-handoff", "road.json")), N = road0.flight;
const veh = (road0.vehicles || []).map((v) => String(v).toUpperCase()), B = veh.find((v) => /^B\d+$/.test(v)), SH = veh.find((v) => /^S\d+$/.test(v));
const picks = []; (road0.categories || []).forEach((c) => (c.history || []).forEach((h) => { const mo = h.media_override || {};
  if (Number(h.flight) === N && mo.keep_image && /^images\//.test(mo.image || "") && /\bBernardo\b/.test(`${mo.picked_by || ""} ${mo.note || ""}`)) picks.push({ cat: c.id, img: mo.image, at: h.at }); }));
const want = (picks.filter((p) => p.cat === "pad").sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] || picks.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]);
console.log(`fixture: Flight ${N}, vehicles ${B} / ${SH}, picked photo ${want && want.img} (exists: ${want && fs.existsSync(path.join(ROOT, want.img))}); app: ${path.relative(ROOT, APP) || APP}`);
const sub = (f) => `${f.block} · ${f.booster} / ${f.ship}`; // populated card vehicle line (JSX omits the pair when both are missing; TBC for one missing)
const bad = (f, A) => !f.booster || !f.ship || A.thumbOf(f, [], null) === A.LOGGED_CARD_PLACEHOLDER_IMG || (f.photo && f.photo.placeholder_flag);
const clone = (o) => JSON.parse(JSON.stringify(o));
check(!!want && fs.existsSync(path.join(ROOT, want.img)), `picked photo asset exists: ${want && want.img}`);
for (const [variant, outcome] of [["after-handoff", "success"], ["after-handoff-partial", "partial"], ["after-handoff-failure", "failure"]]) {
  const tag = `[${outcome}]`, l = J(path.join(SIMDIR, variant, "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N);
  const road = clone(J(path.join(SIMDIR, variant, "road.json")));
  const now = Date.parse(road.mission_alerts.liftoff_actual || l.net) + H.GRACE_MS + 30 * 60000; globalThis.__SIM_NOW = now;
  { // cold: render 1 with no road yet (useRoad's null), render 2 after road.json arrives
    const A = app(WANT), live = A.flightFromLL2(l);
    A.heroAfterHandoff(live, null, now);
    const f1 = A.FLIGHTS.find((x) => x.n === N);
    check(!f1 || !bad(f1, A), `${tag} cold first render (road.json not here yet) → no card with empty vehicles / placeholder photo (${f1 ? `"${sub(f1)}", thumb ${A.thumbOf(f1, [], null)}` : "not logged yet: the top card keeps its result"})`);
    const hero2 = A.heroAfterHandoff(live, road, now), f2 = A.FLIGHTS.find((x) => x.n === N);
    check(!!f2 && f2.booster === B && f2.ship === SH && sub(f2) === `${f2.block} · ${B} / ${SH}`, `${tag} road.json arrives → "${f2 ? sub(f2) : "(no card)"}" (want "… · ${B} / ${SH}")`);
    check(!!f2 && !!want && A.thumbOf(f2, [], road) === want.img && !(f2.photo && f2.photo.placeholder_flag), `${tag} …and Bernardo's picked photo ${want && want.img} (got ${f2 && A.thumbOf(f2, [], road)})`);
    check(hero2 && hero2.n === N + 1, `${tag} …and the top card has handed off to Flight ${N + 1} (got ${hero2 && hero2.n})`);
    check(A.FLIGHTS.filter((x) => x.n === N).length === 1, `${tag} logged exactly once`);
  }
  { // stale cached road (loaded, but older: no vehicles, no picks yet) → then the fresh road.json → the card is rebuilt
    const A = app(WANT), live = A.flightFromLL2(l), stale = clone(road); stale.vehicles = [];
    (stale.categories || []).forEach((c) => (c.history || []).forEach((h) => { if (h.media_override) { delete h.media_override.keep_image; delete h.media_override.picked_by; delete h.media_override.note; } }));
    A.heroAfterHandoff(live, stale, now); A.heroAfterHandoff(live, road, now);
    const f = A.FLIGHTS.find((x) => x.n === N);
    check(!!f && f.booster === B && f.ship === SH && A.thumbOf(f, [], road) === (want && want.img), `${tag} built from a stale cached road, then the fresh road.json → rebuilt: "${f ? sub(f) : "-"}", ${f && A.thumbOf(f, [], road)}`);
  }
}
{ // past logged card (real FLIGHTS entry, Flight 15): cold (no road) then warm → same vehicles; after road.json, same photo as a warm render
  const l = J(path.join(SIMDIR, "after-handoff", "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N);
  const road = clone(road0), now = Date.parse(road.mission_alerts.liftoff_actual || l.net) + H.GRACE_MS + 30 * 60000; globalThis.__SIM_NOW = now;
  const cold = app(WANT), warm = app(WANT);
  cold.heroAfterHandoff(cold.flightFromLL2(l), null, now); cold.heroAfterHandoff(cold.flightFromLL2(l), road, now);
  warm.heroAfterHandoff(warm.flightFromLL2(l), road, now);
  for (const n of [15, 14]) {
    const c = cold.FLIGHTS.find((x) => x.n === n), w = warm.FLIGHTS.find((x) => x.n === n);
    if (!c.photo) c.photo = { thumb: `images/f${n}-thumb.jpg`, gallery: [] }; if (!w.photo) w.photo = { thumb: `images/f${n}-thumb.jpg`, gallery: [] }; // app.js's default-photo statement (skipped by the loader)
    const snap = (A, f) => JSON.stringify([sub(f), f.headline, A.thumbOf(f, [], road), A.cardPhotosOf(f, [], road).map((p) => [p.src, p.credit])]);
    check(!!c.booster && !!c.ship && snap(cold, c) === snap(warm, w), `[Flight ${n}, past logged] cold first render then road.json = warm render ("${sub(c)}", ${cold.thumbOf(c, [], road)})`);
  }
}
console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
