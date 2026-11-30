/* PREVIEW (full-app) Flight N -> N+1 hand-off (Tusk / Scripto, 30 Nov). No network, no pushes, nothing written:
   node scripts/test-flight-handoff.js        (APP_PATH=<app.js> runs it against another app.js, e.g. 2b1f93a's)
   Fixture: sim/after-handoff (road.json = the after-result sim + the real Flight 17 news item; vehicles.json = the real fleet
   registry; ll2.json = the flight with its result, past the 2 h grace, + the next flight with no date), and the ll2-only
   variants sim/after-handoff-partial and sim/after-handoff-failure. Uses app.js's own functions (pulled out like
   test-handover.js does) with a fake clock. General rule: the flight numbers come from the fixture, never from the test. */
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const H = require("./handover.js"), FL = require("./flightlog.js");
const APP = process.env.APP_PATH ? path.resolve(process.env.APP_PATH) : path.join(ROOT, "app.js");
let pass = 0, fail = 0; const check = (ok, name) => { if (ok) { pass++; console.log(`✅ ${name}`); } else { fail++; console.log(`❌ ${name}`); } };
const SIMDIR = path.join(ROOT, "tests", "fixtures", "flight-day-sim"); // prod port: fixtures live under tests/, never under sim/ (no ?sim on prod)
const J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
function app() {
  const src = fs.readFileSync(APP, "utf8").replace(/^const nowMs = .*$/m, "const nowMs = () => globalThis.__SIM_NOW;");
  const lines = src.split("\n"), starts = [];
  lines.forEach((l, i) => { const m = l.match(/^(?:async\s+)?(?:const|let|function)\s+([A-Za-z_$][\w$]*)/); if (m) starts.push({ name: m[1], i }); });
  const decl = (name) => { const k = starts.findIndex((s) => s.name === name); if (k < 0) return null;
    let end = lines.length; for (let j = starts[k].i + 1; j < lines.length; j++) if (/^(?:\S)/.test(lines[j]) && !/^[}\])]/.test(lines[j])) { end = j; break; }
    return lines.slice(starts[k].i, end).join("\n"); };
  const names = new Set(starts.map((x) => x.name));
  const want = ["heroAfterHandoff", "pickNextLaunch", "flightFromLL2", "placeholderFlight", "roadForHero", "rtfRows", "logList", "isLaunched", "isFinishedLaunch",
    "heroMissionLines", "pastSummary", "pastCompactTiers", "isHandoverEntry", "FLIGHTS", "LAST_LOGGED_N", "ROAD_STATUS_TEXT", "ROAD_DONE_LABEL", "ROAD_NAME_ID", "fleetRoad"].filter((n) => names.has(n));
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
// the App component's own hand-off sequence (2b1f93a had no heroAfterHandoff: the top card was simply liveNext)
const heroOf = (A, live, road, now) => (A.heroAfterHandoff ? A.heroAfterHandoff(live, road, now) : (live || A.placeholderFlight(A.lastLogged() + 1)));
const road0 = J(path.join(SIMDIR, "after-handoff", "road.json")), fleet = J(path.join(SIMDIR, "after-handoff", "vehicles.json"));
const N = road0.flight, NEXT = N + 1; // the fixture's flight and the one after (Flight 16 → 17 today)
const oldV = new Set((road0.vehicles || []).map((v) => String(v).toUpperCase()));
const nextV = Object.values(fleet.vehicles || {}).filter((v) => v.type !== "pad" && v.flight === NEXT).map((v) => v.id);
const FROZEN = { // production wording of the upcoming Road pills (8costinha8/starship-tracker app.js), never changed by the preview
  ROAD_STATUS_TEXT: { none: "Not yet", pending: "Not yet", progress: "In progress", done: "Complete", complete: "Complete" },
  ROAD_DONE_LABEL: { cryo: "Complete", raptor: "Installed", static: "Complete", pad: "Complete", faa: "Confirmed", date: "Confirmed" },
  ROAD_NAME_ID: { "Cryo tests": "cryo", "Raptor engines": "raptor", "Static fires": "static", "Pad activity": "pad", "FAA licence": "faa", "Launch date": "date" } };
const CATS = (road0.categories || []).map((c) => `${c.id}:${c.name}`);
console.log(`fixture: Flight ${N} → ${NEXT}; next vehicles from the registry: ${nextV.join(", ")}; app: ${path.relative(ROOT, APP) || APP}`);

for (const [variant, abbrev, outcome] of [["after-handoff", "Success", "success"], ["after-handoff-partial", "Partial Failure", "partial"], ["after-handoff-failure", "Failure", "failure"]]) {
  const A = app(), ll2 = J(path.join(SIMDIR, variant, "ll2.json")).results;
  const flown = ll2.find((l) => / Flight \d+/.test(l.name) && Number(l.name.match(/Flight (\d+)/)[1]) === N);
  const T0 = Date.parse(flown.net), now = T0 + H.GRACE_MS + 30 * 60 * 1000; // result posted, 30 min past the hand-off moment
  globalThis.__SIM_NOW = now;
  const road = JSON.parse(JSON.stringify(road0));
  const live = A.flightFromLL2(flown); // what the top card holds: the flight with its result
  const tag = `[${abbrev}]`;
  check(live.n === N && live.status === "done" && live.outcome === outcome, `${tag} fixture: Launch Library gives Flight ${N} its result (${abbrev})`);
  const hero = heroOf(A, live, road, now);
  const logged = A.FLIGHTS.find((f) => f.n === N);
  // 1. the flight moves into the Flight Log as a past flight
  check(!!logged && logged.outcome === outcome && A.logList(hero.n).some((f) => f.n === N), `${tag} Flight ${N} is in the Flight Log as a past flight, outcome ${outcome} (got ${logged ? logged.outcome : "not logged"})`);
  check(!!logged && Date.parse(logged.date) === Date.parse(road.mission_alerts.liftoff_actual || flown.net) && /^B\d+$/.test(logged.booster) && /^S\d+$/.test(logged.ship) && oldV.has(logged.booster) && oldV.has(logged.ship),
    `${tag} its log entry: liftoff date, Booster / Ship from the fixture (${logged ? `${logged.date} ${logged.booster}/${logged.ship}` : "none"})`);
  // 30 Nov (H1, Scripto): the headline is now built from the result in the Flight 15 style (was: empty); still nothing invented
  const wantHead = { success: `Flight ${N} succeeds from Pad 2`, partial: `Flight ${N} partly succeeds from Pad 2`, failure: `Flight ${N} fails after liftoff from Pad 2` }[outcome];
  check(!!logged && logged.headline === wantHead && typeof logged.story === "string" && logged.story === ((A.heroMissionLines(road, N, live, now) || [])[0] || ""), `${tag} story = the final hero paragraph, headline from the result only ("${logged ? logged.headline : ""}" · "${logged ? logged.story.slice(0, 50) : ""}")`);
  // 2. the top card rolls to the next flight: TBC (no Launch Library listing yet) or Launch Library's next flight; hero lines empty
  check(hero.n === NEXT, `${tag} top card moves to Flight ${NEXT} (got Flight ${hero.n})`);
  const heroLines = A.heroMissionLines(road, hero.n, hero, now) || [];
  check(heroLines.length === 0 && (hero.placeholder || ["tbc", "net"].includes(hero.status)), `${tag} Flight ${NEXT} hero is empty / TBC (${hero.placeholder ? "placeholder" : hero.status}, ${heroLines.length} lines)`);
  const nextLookup = A.pickNextLaunch(ll2, now);
  check(!!nextLookup && Number(nextLookup.name.match(/Flight (\d+)/)[1]) === NEXT, `${tag} the next Launch Library lookup picks Flight ${NEXT}, not Flight ${N} again (got ${nextLookup ? nextLookup.name : "none"})`);
  // 3. the Road rolls over: next vehicles, no Flight N item leads, no handover row inside a Road group
  const r2 = A.roadForHero(road, hero.n, fleet);
  check(r2 && r2.flight === NEXT && nextV.length > 0 && nextV.every((v) => (r2.vehicles || []).includes(v)) && !(r2.vehicles || []).some((v) => oldV.has(String(v).toUpperCase())),
    `${tag} Road to Flight ${NEXT}: vehicles ${JSON.stringify(r2 && r2.vehicles)} (registry ${nextV.join("/")}), none of Flight ${N}'s`);
  const leads = (r2.categories || []).map((c) => (c.history || [])[0]).filter(Boolean);
  check(leads.every((h) => h.flight === NEXT || (Number.isInteger(h.flight) && h.flight > N)) && !leads.some((h) => oldV.has(String(h.hardware || "").toUpperCase())), `${tag} no Flight ${N} item (or ${[...oldV].join("/")} item) leads any Road card`);
  const rows = A.rtfRows(r2).rows;
  const firstSection = rows.find((x) => x.section);
  let sec = null; const leadBySection = {};
  for (const x of rows) { if (x.section) { sec = x.section.n; continue; } if (x.post && !(sec in leadBySection)) leadBySection[sec] = x.post; }
  check(!!firstSection && firstSection.section.n === NEXT && (!leadBySection[NEXT] || leadBySection[NEXT].flight === NEXT), `${tag} Road page: Flight ${NEXT} section first, led by a Flight ${NEXT} item (first section ${firstSection && firstSection.section.n})`);
  check(!rows.some((x) => x.post && (A.isHandoverEntry(x.post.h) || A.isHandoverEntry(x.post))), `${tag} no rollover handover update row inside any Road group`);
  check(rows.filter((x) => x.post && x.post.flight === NEXT).every((x) => !oldV.has(String(x.post.h.hardware || "").toUpperCase())), `${tag} another flight's vehicle items never sit in the Flight ${NEXT} group`);
  // 4. upcoming Road pills keep the frozen production wording; the boxes / names are the same template
  check(JSON.stringify(A.ROAD_STATUS_TEXT) === JSON.stringify(FROZEN.ROAD_STATUS_TEXT) && JSON.stringify(A.ROAD_DONE_LABEL) === JSON.stringify(FROZEN.ROAD_DONE_LABEL) && JSON.stringify(A.ROAD_NAME_ID) === JSON.stringify(FROZEN.ROAD_NAME_ID), `${tag} upcoming Road pill wording = frozen production wording`);
  const boxes = FL.boxes(r2, FL.ukDay(new Date(now).toISOString()));
  check(JSON.stringify((r2.categories || []).map((c) => `${c.id}:${c.name}`)) === JSON.stringify(CATS) && (r2.categories || []).every((c) => boxes[c.id] && boxes[c.id].status === c.status),
    `${tag} Road to Flight ${NEXT} keeps the same six boxes and names; each pill status matches its box (${(r2.categories || []).map((c) => c.id + "=" + c.status).join(" ")})`);
  // 5. the flown flight's Road is frozen into its Flight Log group, compact past wording by the unchanged rules
  const sum = r2.archive && r2.archive[N] && r2.archive[N].summary;
  const past = sum ? A.pastSummary(r2, N) : [];
  check(!!sum && past.length > 0, `${tag} Flight ${N}'s Road is frozen into its Flight Log group (${past.length} boxes)`);
  check(past.every((e) => !/Completed by|^By [A-Z]/m.test((e.tiers || [e.text]).join("\n")) || !/\b(?:due to|will|not yet|rolled back|prepar\w*)\b/i.test(((sum.items || []).find((i) => i.box === e.box && i.vehicle === e.vehicle) || {}).text || "")),
    `${tag} compact past wording never marks unfinished Flight ${N} work as completed`);
}
// unchanged before the hand-off: in flight, or the result still inside the 2 h grace → the top card keeps the flight, nothing logged
{ const A = app(), ll2 = J(path.join(SIMDIR, "after-handoff", "ll2.json")).results; const flown = ll2.find((l) => /Flight/.test(l.name) && Number(l.name.match(/Flight (\d+)/)[1]) === N);
  const T0 = Date.parse(flown.net), road = JSON.parse(JSON.stringify(road0));
  globalThis.__SIM_NOW = T0 + 60 * 60 * 1000;
  const inFlight = A.flightFromLL2({ ...flown, status: { abbrev: "In Flight" } });
  check(heroOf(A, inFlight, road, T0 + 60 * 60 * 1000).n === N && !A.FLIGHTS.some((f) => f.n === N), `in flight: the top card keeps Flight ${N}, nothing logged`);
  const done = A.flightFromLL2(flown);
  check(heroOf(A, done, road, T0 + 90 * 60 * 1000).n === N && !A.FLIGHTS.some((f) => f.n === N), `result inside the 2 h grace: the top card keeps Flight ${N} (its result), nothing logged yet`);
  const pre = A.flightFromLL2({ ...flown, status: { abbrev: "Go" }, net: new Date(T0 + 24 * 3600000).toISOString() });
  check(heroOf(A, pre, road, T0).n === N && A.roadForHero(road, N, fleet) === road, `before launch: top card and Road unchanged (Flight ${N})`); }
console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
