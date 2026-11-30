/* PREVIEW (full-app) W4 (Tusk / Scripto, 30 Nov): during a Launch Library Hold (and TBD / TBC) the app never treats the flight
   as Go or in flight once the old T-0 passes: no "● T+", no "Launched", the Road's launch box not done, no hero result lines,
   until Launch Library says In Flight or there is a confirmed liftoff. No network, no pushes, nothing written.
   node scripts/test-hold-not-launched.js   (APP_PATH=<app.js> runs it against another app.js, e.g. d20e320's)
   Fixtures: sim/var-hold-launch-1205, sim/var-scrub-1205 (Hold, old T-0 passed, pre-filled manual T-0 = the held T-0),
   sim/var-hold-launch-b-1205 (Hold with a new NET posted). General rule: flight numbers and times come from the fixtures. */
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

const A = app(["effectiveStatus", "flightFromLL2", "roadLiftedOff", "heroMissionLines", "withConfirmedLiftoff", "isHeldPastT0", "fmtLaunchedLondon", "HOLD_LIKE_LL2",
  "watchBadgeState", "exactTime", "WATCH_LIVE_LEAD_MS", "WATCH_LIVE_TRAIL_MS"]);
// The hero's Watch live badge: { active: working link, live: red }. d20e320 had no watchBadgeState; its WatchLiveBadge used
// exactly this inline logic (same constants), and the badge was red whenever the link was active.
const badge = (f, now) => {
  if (A.watchBadgeState) return A.watchBadgeState(f, now);
  const status = A.effectiveStatus(f, now); let active = status === "inflight";
  if (!active && status !== "tbc" && f.date && (!f.fromRoad || A.exactTime(f))) { const t = new Date(f.date).getTime(); active = now >= t - A.WATCH_LIVE_LEAD_MS && now <= t + A.WATCH_LIVE_TRAIL_MS; }
  return { active, live: active };
};
const conf = (f, road) => (A.withConfirmedLiftoff ? A.withConfirmedLiftoff(f, road) : f); // d20e320 had no confirmed-liftoff step
// What the top card shows, from the same status the card renders with (Countdown / NextFlightCard): "● T+" and "Launched" only for in flight / done.
const shows = (f, now) => { const st = A.effectiveStatus(f, now); return { st, tplus: st === "inflight", launched: st === "inflight" || st === "done" }; };
console.log(`app: ${path.relative(ROOT, APP) || APP}`);
for (const name of ["var-hold-launch-1205", "var-scrub-1205"]) {
  const road = J(path.join(SIMDIR, name, "road.json")), l = J(path.join(SIMDIR, name, "ll2.json")).results[0];
  const T0 = Date.parse(l.net);
  for (const mins of [1, 5, 30, 90]) {
    const now = T0 + mins * 60000; globalThis.__SIM_NOW = now;
    const f = conf(A.flightFromLL2(l), road), s = shows(f, now), tag = `[${name} · LL ${l.status.abbrev} · T0+${mins} min]`;
    check(!s.tplus && !s.launched && s.st === "confirmed", `${tag} keeps the countdown / hold state: no "● T+", no "Launched" (status ${s.st})`);
    check(A.roadLiftedOff(road, f, now) === false, `${tag} Road launch box not done (not lifted off)`);
    check((A.heroMissionLines(road, f.n, f, now) || []).length === 0, `${tag} no hero result lines`);
    const b = badge(f, now);
    check(b.active && !b.live, `${tag} Watch live stays a working link but neutral, not red (link ${b.active}, red ${b.live})`);
  }
}
{ // Hold with a new NET posted: plain countdown to the new time (unchanged)
  const road = J(path.join(SIMDIR, "var-hold-launch-b-1205", "road.json")), l = J(path.join(SIMDIR, "var-hold-launch-b-1205", "ll2.json")).results[0];
  const now = Date.parse(l.net) - 15 * 60000; globalThis.__SIM_NOW = now;
  const f = conf(A.flightFromLL2(l), road);
  check(A.effectiveStatus(f, now) === "confirmed" && A.roadLiftedOff(road, f, now) === false, `[var-hold-launch-b-1205] Hold with a new NET: countdown to it, not launched`);
}
// General rule on a synthetic flight (any number): Hold / TBD / TBC never Go; Go / In Flight / confirmed liftoff unchanged
const base = J(path.join(SIMDIR, "var-hold-launch-1205", "ll2.json")).results[0];
const T0 = Date.parse(base.net), N = Number(base.name.match(/Flight (\d+)/)[1]) + 7;
const mk = (abbrev, prec = "SEC") => A.flightFromLL2({ ...base, name: `Starship | Flight ${N}`, status: { abbrev }, net_precision: { abbrev: prec } });
const roadWith = (iso, src) => ({ flight: N, mission_alerts: { flight: N, liftoff_actual: iso, liftoff_source: src } });
const at = (m) => { const t = T0 + m * 60000; globalThis.__SIM_NOW = t; return t; };
for (const ab of ["Hold", "TBD", "TBC"]) for (const prec of ["SEC", "MIN"]) {
  const now = at(10), f = conf(mk(ab, prec), roadWith(base.net, "manual"));
  check(!shows(f, now).tplus && !shows(f, now).launched, `[Flight ${N} · ${ab} · ${prec}] 10 min past the old T-0 with only the pre-filled manual T-0: never "● T+" / "Launched" (status ${A.effectiveStatus(f, now)})`);
}
{ const now = at(10), f = conf(mk("Go"), roadWith(base.net, "manual")); check(shows(f, now).tplus, `[Flight ${N} · Go] past T-0: in flight (2 h fallback unchanged)`); }
for (const ab of ["Hold", "TBD", "TBC"]) { const now = at(-20), f = conf(mk(ab), null), b = badge(f, now);
  check(!b.live, `[Flight ${N} · ${ab}] 20 min before T-0: Watch live neutral, not red (link ${b.active}, red ${b.live})`); }
{ const now = at(-20), b = badge(conf(mk("Go"), null), now); check(b.active && b.live, `[Flight ${N} · Go] 20 min before T-0: Watch live red link (unchanged)`); }
{ const now = at(10), b = badge(conf(mk("In Flight"), null), now); check(b.active && b.live, `[Flight ${N} · In Flight] Watch live red link (unchanged)`); }
{ const now = at(25), b = badge(conf(mk("Hold"), roadWith(new Date(T0 + 20 * 60000).toISOString(), "ll2")), now); check(b.active && b.live, `[Flight ${N} · LL still Hold, confirmed liftoff] Watch live red link`); }
{ const now = at(10), f = conf(mk("In Flight"), null); check(shows(f, now).tplus, `[Flight ${N} · In Flight] in flight`); }
{ const now = at(25), iso = new Date(T0 + 20 * 60000).toISOString(), road = roadWith(iso, "ll2"), f = conf(mk("Hold"), road);
  check(shows(f, now).tplus && A.roadLiftedOff(road, f, now) === true, `[Flight ${N} · LL still Hold] checker-confirmed liftoff (liftoff_source ll2, T0+20) → in flight`);
  check(f.liftoffConfirmed === iso, `[Flight ${N} · LL still Hold] T+ / "Launched" count from the confirmed liftoff, not the held T-0`); }
{ const now = at(25), iso = new Date(T0 + 20 * 60000).toISOString(), road = roadWith(iso, "manual"), f = conf(mk("Hold"), road);
  check(shows(f, now).tplus, `[Flight ${N} · LL still Hold] a liftoff typed after the hold (manual, T0+20) → in flight`);
  const before = at(15); check(!shows(conf(mk("Hold"), road), before).tplus, `[Flight ${N} · LL still Hold] …but not before that liftoff time`); }
console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
