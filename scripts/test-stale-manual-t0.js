/* PREVIEW (full-app) Phase 8: In Flight replaces a stale manual T-0 (Tusk, on e8e701d). Offline: stubbed clock / Launch Library /
   dispatch, dry_run only, no network, no Firebase, nothing sent or committed. MA_PATH=<file> runs it against another
   mission-alert.js (e.g. e8e701d's) to show the unfixed behaviour. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
global.fetch = async () => { throw new Error("network blocked (test)"); };
const fs = require("fs"), path = require("path");
const MA = require(process.env.MA_PATH ? path.resolve(process.env.MA_PATH) : "./mission-alert.js");
const ROOT = path.join(__dirname, "..");
const T0 = Date.parse("2026-12-01T12:00:00.000Z"), min = 60000, iso = (ms) => new Date(ms).toISOString();
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const results = {};
// form: "liftoff_actual" (liftoff_source manual) or "override" (overrides.liftoff_actual, the f8dd7b8 / Tusk wet-dress form)
function road(form = "liftoff_actual") {
  const r = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8"));
  const a = { ...r.mission_alerts, flight: 16, abort: {}, overrides: {}, dispatched: {},
    events: (r.mission_alerts.events || []).map((e) => e.key === "booster_soon" ? { ...e, t_plus: "00:01:35" } : e.key === "deorbit_soon" ? { ...e, t_plus: "01:05:00" } : e) };
  if (form === "override") { a.liftoff_actual = null; a.liftoff_source = null; a.overrides = { liftoff_actual: iso(T0) }; }
  else { a.liftoff_actual = iso(T0); a.liftoff_source = "manual"; }
  delete a.liftoff_replaced;
  r.mission_alerts = a; return r;
}
async function run(name, form, cur, now, r = road(form)) {
  const disp = [];
  await MA.syncFromChecker({ road: r, current: { n: 16, ...cur }, prev: {}, now, dispatch: async (x) => disp.push(x), writeRoad: () => {} });
  const a = r.mission_alerts, t0 = MA.resolveLiftoff(a);
  const res = { timeline_T0: t0, liftoff_actual: a.liftoff_actual, source: a.liftoff_source, override: (a.overrides || {}).liftoff_actual || null, dispatched: disp.map((d) => `${d.key}@${d.send_at}`) };
  results[name] = res; console.log(`   ${name}: ${JSON.stringify(res)}`);
  return { r, res, disp };
}
(async () => {
  console.log(typeof MA.liveTiming === "function" && /liftoff_replaced/.test(fs.readFileSync(require.resolve(process.env.MA_PATH ? path.resolve(process.env.MA_PATH) : "./mission-alert.js"), "utf8")) ? "(code with stale-manual overwrite)" : "(code WITHOUT stale-manual overwrite — reproducing)");
  const FLY = T0 + 20 * min;
  for (const form of ["liftoff_actual", "override"]) {
    // 1. Proof's case: In Flight 20 min after a stale manual 12:00 → timeline T-0 becomes the LL In Flight NET 12:20
    const a = await run(`[${form}] In Flight 20 min after stale manual 12:00`, form, { status: "inflight", date: iso(FLY) }, FLY + 60000);
    check(a.res.timeline_T0 === iso(FLY) && a.res.source === "ll2", `[${form}] In Flight 20 min late → timeline T-0 = LL In Flight NET ${iso(FLY)} (got ${a.res.timeline_T0}, ${a.res.source})`);
    check(a.disp.some((d) => d.key === "booster_soon" && d.send_at === iso(FLY + 95000)), `[${form}] booster_soon dispatched for ${iso(FLY + 95000)}`);
    check(MA.isManualLiftoff(a.r.mission_alerts) === false && (a.r.mission_alerts.liftoff_replaced || {}).manual === iso(T0), `[${form}] old manual 12:00 kept only in liftoff_replaced (audit)`);
    // a later run (LL still In Flight, or LL already dropped the flight) does not go back to 12:00 and does not dispatch twice
    const b = await run(`[${form}] next run, LL lists Flight 17 (F16 dropped)`, form, { n: 17, status: "net", date: "2027-01-20T00:00:00.000Z" }, FLY + 16 * min, a.r);
    check(b.res.timeline_T0 === iso(FLY) && !b.disp.some((d) => d.key === "booster_soon"), `[${form}] later run keeps ${iso(FLY)}, no second booster_soon`);
    const c = await run(`[${form}] deorbit run 13:00`, form, { n: 17, status: "net", date: "2027-01-20T00:00:00.000Z" }, FLY + 40 * min, a.r);
    check(c.disp.some((d) => d.key === "deorbit_soon" && d.send_at === iso(FLY + 65 * min)), `[${form}] deorbit_soon dispatched at the real time ${iso(FLY + 65 * min)}, not the stale ${iso(T0 + 65 * min)} (got ${c.res.dispatched.join(",") || "none"})`);
    // 2. In Flight 3 min off (just over 2 min) → replaced; 2 min off / 1 min off / 1:50 early → kept
    const d3 = await run(`[${form}] In Flight 3 min off`, form, { status: "inflight", date: iso(T0 + 3 * min) }, T0 + 4 * min);
    check(d3.res.timeline_T0 === iso(T0 + 3 * min), `[${form}] In Flight 3 min off → replaced (${d3.res.timeline_T0})`);
    for (const off of [60000, 120000, -110000]) {
      const k = await run(`[${form}] In Flight ${off / 1000}s off`, form, { status: "inflight", date: iso(T0 + off) }, T0 + 3 * min);
      check(k.res.timeline_T0 === iso(T0) && MA.isManualLiftoff(k.r.mission_alerts), `[${form}] In Flight within 2 min (${off / 1000}s) → manual T-0 kept (${k.res.timeline_T0})`);
    }
    // 2b. Phase 9 (Tusk): Launch Library LAGGING — correct manual 12:20, LL In Flight still says 12:00 → keep 12:20, and the
    //     booster warning is not pulled earlier to 12:01:35 either
    { const r0 = road(form); if (form === "override") r0.mission_alerts.overrides.liftoff_actual = iso(FLY); else r0.mission_alerts.liftoff_actual = iso(FLY);
      const lg = await run(`[${form}] manual 12:20, lagging LL In Flight 12:00`, form, { status: "inflight", date: iso(T0) }, FLY + 60000, r0);
      check(lg.res.timeline_T0 === iso(FLY) && MA.isManualLiftoff(lg.r.mission_alerts), `[${form}] lagging LL 12:00 never replaces a later manual 12:20 (got ${lg.res.timeline_T0})`);
      check(!lg.disp.some((d) => d.key === "booster_soon" && d.send_at === iso(T0 + 95000)), `[${form}] no booster_soon pulled earlier to ${iso(T0 + 95000)} (got ${lg.res.dispatched.join(",") || "none"})`); }
    // 3. Go / before In Flight / Hold / TBD / TBC → manual T-0 untouched (even 20 min off)
    for (const [st, label] of [["confirmed", "Go"], ["hold", "Hold"], ["tbc", "TBD"], ["net", "TBC"]]) {
      for (const at of [T0 - 10 * min, FLY + 60000]) {
        const k = await run(`[${form}] ${label} NET 12:20, checker at ${iso(at).slice(11, 16)}`, form, { status: st, date: iso(FLY) }, at);
        check(k.res.timeline_T0 === iso(T0) && MA.isManualLiftoff(k.r.mission_alerts), `[${form}] ${label} (checker ${iso(at).slice(11, 16)}) → manual T-0 not overwritten (${k.res.timeline_T0})`);
      }
    }
    // 4. another flight's In Flight never touches this flight's manual T-0
    const o = await run(`[${form}] Flight 17 In Flight`, form, { n: 17, status: "inflight", date: iso(FLY) }, FLY + 60000);
    check(o.res.timeline_T0 === iso(T0), `[${form}] another flight's In Flight → manual T-0 kept`);
  }
  // 5. the date gate in app.js reads the replaced T-0 (heroLiftoffMs: liftoff_actual of the same flight wins)
  const src = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  const i = src.indexOf("function heroLl2LiftoffMs("), j = src.indexOf("\n}", src.indexOf("function heroLiftoffMs(")) + 2;
  if (i > 0 && j > i) {
    const H = new Function(src.slice(i, j) + "\nreturn heroLiftoffMs;")();
    const { r } = await run("date gate source", "liftoff_actual", { status: "inflight", date: iso(FLY) }, FLY + 60000);
    check(H(r, 16, null, FLY + 60000) === FLY, `date gate (heroLiftoffMs) now reads ${iso(FLY)}, not the stale 12:00 (got ${iso(H(r, 16, null, FLY + 60000))})`);
  }
  // 6. Tusk's browser case, end to end on app.js's hero: stale manual 12:00 (top-level AND overrides.liftoff_actual forms), real
  //    liftoff 12:20, a "safe abort and splashed down" post at 12:10 during the hold. After the checker's In Flight run the hero
  //    must NOT say "Booster 23 splashed down" (the 12:10 post is before liftoff); with the stale 12:00 it would.
  const hs = src.indexOf("// --- hero-lines helpers"), he = src.indexOf("// --- end live-complete helpers ---");
  const bo = src.slice(src.indexOf("function boxOverrides("), src.indexOf("function roadLiftedOff("));
  if (hs > 0 && he > hs && bo) {
    const HH = eval(`(() => {\nconst scrub = (s) => s; const noCreditRepeat = (s) => s;\n${bo}\n${src.slice(hs, he)}\nreturn { heroMissionLines, heroLiftoffMs };})()`);
    const POST = "Super Heavy booster performed safe abort and splashed down off Starbase.";
    for (const form of ["liftoff_actual", "override", "both"]) {
      const alerts = { flight: 16, abort: {}, dispatched: {}, events: [{ key: "booster_soon", t_plus: "00:01:35" }], overrides: {}, liftoff_actual: null, liftoff_source: null };
      if (form !== "override") { alerts.liftoff_actual = iso(T0); alerts.liftoff_source = "manual"; }
      if (form !== "liftoff_actual") alerts.overrides.liftoff_actual = iso(T0);
      const hr = { flight: 16, vehicles: ["B23", "S43"], mission_alerts: alerts, mission_updates: {}, rejected_lines: [],
        feed_items: [{ id: "abort-1210", kind: "news", body: POST, at: iso(T0 + 10 * min), flight: 16, src: "@SpaceX" }] };
      const now = FLY + 60000, f = { n: 16, status: "inflight" }; // LL listing without a usable date (worst case)
      const before = HH.heroMissionLines(hr, 16, f, now)[0] || "";
      await MA.syncFromChecker({ road: hr, current: { n: 16, status: "inflight", date: iso(FLY) }, prev: {}, now, dispatch: async () => {}, writeRoad: () => {} });
      const after = HH.heroMissionLines(hr, 16, f, now)[0] || "";
      const a2 = hr.mission_alerts;
      results[`hero [${form}]`] = { before_checker: before, after_checker: after, liftoff_actual: a2.liftoff_actual, override: (a2.overrides || {}).liftoff_actual || null, alert_T0: MA.resolveLiftoff(a2) };
      console.log(`   hero [${form}]: ${JSON.stringify(results[`hero [${form}]`])}`);
      check(/splashed down/i.test(before), `[${form}] repro: with the stale manual 12:00 the hero shows the 12:10 abort post ("${before.slice(0, 60)}")`);
      check(!/splashed down|safe abort/i.test(after), `[${form}] after the In Flight checker run the hero does not show the 12:10 abort post ("${after.slice(0, 60)}")`);
      check(a2.liftoff_actual === iso(FLY) && !(a2.overrides || {}).liftoff_actual && MA.resolveLiftoff(a2) === iso(FLY), `[${form}] top-level liftoff_actual = 12:20 and overrides.liftoff_actual cleared → alert code (reads overrides first) and hero both on 12:20`);
    }
  } else check(false, "app.js hero helpers found");
  fs.writeFileSync(process.env.OUT || path.join(require("os").tmpdir(), "stale-manual-t0-results.json"), JSON.stringify(results, null, 1));
  console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})();
