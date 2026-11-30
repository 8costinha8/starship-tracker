/* PREVIEW (full-app) p18: checker cadence (option C) + 6 h minor quiet window. Offline, pure functions + check-flights run()
   with stubbed deps (no network, no xAI, push() only records). node tests/test-checker-cadence-proto.js */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; delete process.env.CHECKER_FORCE;
const path = require("path");
const S = path.join(__dirname, "..", "scripts");
const CC = require(path.join(S, "checker-cadence.js")), PP = require(path.join(S, "push-policy.js")), CF = require(path.join(S, "check-flights.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const H = 3600e3, M = 60e3, T0 = Date.parse("2026-12-05T12:00:00Z"), iso = (t) => new Date(t).toISOString();
const cad = (o) => CC.cadenceMinutes(o);
check(CC.LAUNCH_WINDOW.beforeMs === 24 * H && CC.LAUNCH_WINDOW.afterMs === 2 * H, "LAUNCH_WINDOW = { beforeMs: 24 h, afterMs: 2 h }");
check(cad({ now: T0 - 72 * H, t0: T0 }) === 15, "T−3d → 15");
check(cad({ now: T0 - 6 * H, t0: iso(T0) }) === 5, "T−6h → 5 (ISO t0)");
check(cad({ now: iso(T0 - 30 * H), t0: T0, holdActive: true }) === 5, "hold at T−30h → 5");
check(cad({ now: T0 + 30 * M + 2 * H + 1 * M, t0: T0, liftoffAt: T0 + 30 * M }) === 15, "liftoff + 2h01m → 15");
check(cad({ now: T0 + 30 * M + 1 * H + 59 * M, t0: T0, liftoffAt: iso(T0 + 30 * M) }) === 5, "liftoff + 1h59m → 5 (window runs from the real liftoff)");
check(cad({ now: T0 - 24 * H - 1 * M, t0: T0 }) === 15, "T−24h01m → 15");
check(cad({ now: T0 - 23 * H - 59 * M, t0: T0 }) === 5, "T−23h59m → 5");
check(cad({ now: T0 - 24 * H, t0: T0 }) === 5 && cad({ now: T0 + 2 * H, t0: T0 }) === 5, "edges inclusive: T−24h and T-0+2h → 5");
check(cad({ now: T0 }) === 15, "no T-0 known → 15");
// a scrub / new time just moves t0
check(cad({ now: T0 - 6 * H, t0: T0 + 48 * H }) === 15, "scrub moves T-0 two days out → 15");
const far = T0 - 72 * H;
let r = CC.shouldRunTick({ now: far, t0: T0, lastRunAt: far - 10 * M });
check(r.run === false && r.cadence === 15, `15-min cadence, 10 min since lastRunAt → skip (got ${JSON.stringify(r)})`);
r = CC.shouldRunTick({ now: far, t0: T0, lastRunAt: iso(far - 13 * M) });
check(r.run === true && r.cadence === 15, `15-min cadence, 13 min since lastRunAt → run (got ${JSON.stringify(r)})`);
r = CC.shouldRunTick({ now: far, t0: T0 });
check(r.run === true, "15-min cadence, no lastRunAt → run");
r = CC.shouldRunTick({ now: T0 - 1 * H, t0: T0, lastRunAt: T0 - 1 * H - 5 * M });
check(r.run === true && r.cadence === 5, "5-min cadence → run (5 min since last)");
check(typeof r.reason === "string" && r.reason.length > 0, "shouldRunTick gives a reason");
// check-flights run(): a skipped tick makes no Launch Library / xAI call and saves nothing; a real run stores lastRunAt
(async () => {
  const launch = { name: "Starship | Flight 16", url: "mock://f16", net: iso(T0), status: { abbrev: "Go" }, net_precision: { abbrev: "SEC" }, pad: { name: "Orbital Launch Pad 2" }, rocket: { configuration: { variant: "V3" } } };
  const go = async (state, at) => { const calls = { fetch: 0, story: 0, save: 0, push: 0 }; let saved = state;
    const deps = { now: () => at, fetchJson: async () => { calls.fetch++; return { results: [launch] }; }, loadState: async () => state && JSON.parse(JSON.stringify(state)),
      saveState: async (s) => { calls.save++; saved = s; }, push: async () => { calls.push++; }, readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {},
      writeStory: async () => { calls.story++; return { headline: "x" }; }, readRoad: () => ({}), flagReview: () => {} };
    const lg = console.log; console.log = () => {}; let res; try { res = await CF.run(deps); } finally { console.log = lg; } return { res, calls, saved }; };
  const st = { n: 16, status: "confirmed", raw: "Go", date: iso(T0), precision: "SEC", checkedAt: iso(far - 10 * M), lastRunAt: iso(far - 10 * M) };
  let o = await go(st, far);
  check(o.res && o.res.skipped === true && o.calls.fetch === 0 && o.calls.story === 0 && o.calls.save === 0 && o.calls.push === 0, `run(): far tick 10 min after the last run → skipped, 0 Launch Library / xAI calls, nothing saved (got ${JSON.stringify(o.calls)})`);
  o = await go({ ...st, lastRunAt: iso(far - 13 * M) }, far);
  check(!o.res.skipped && o.calls.fetch === 1 && o.saved.lastRunAt === iso(far), `run(): far tick 13 min after → runs, lastRunAt stored (got ${JSON.stringify({ calls: o.calls, lastRunAt: o.saved.lastRunAt })})`);
  o = await go({ ...st, lastRunAt: iso(T0 - 6 * H - 5 * M) }, T0 - 6 * H);
  check(!o.res.skipped && o.calls.fetch === 1, "run(): T−6h tick 5 min after the last run → runs (5-min cadence)");
  o = await go({ ...st, date: iso(T0 + 26 * H), status: "hold", raw: "Hold", lastRunAt: iso(far - 5 * M) }, far);
  check(!o.res.skipped && o.calls.fetch === 1, "run(): hold far from T-0, 5 min after the last run → runs (hold → 5 min)");
  // quiet window 6 h
  check(PP.MINOR_QUIET_MS === 6 * 3600e3, "push-policy exports MINOR_QUIET_MS = 6 h");
  const MINOR = "Ship 43 moved to Mega Bay 2.", V = ["S43", "B23"], base = Date.parse("2026-12-02T09:00:00Z");
  const hist = (h) => [{ title: "🛠️ Update", body: "Booster 23 rolled back to Mega Bay 1.", verdict: "sent", sent_at: iso(base - h * H), at: iso(base - h * H) }];
  const d = (h, n = { title: "t", body: MINOR, at: iso(base) }) => PP.decide(n, hist(h), { now: base, vehicles: V });
  let x = d(5); check(x.push === false && /quiet window/.test(x.reason), `minor 5 h after the last push → silent (${x.reason})`);
  x = d(7); check(x.push === true, `minor 7 h after → sends (${x.reason})`);
  x = d(6); check(x.push === true, `minor exactly 6 h after → sends (${x.reason})`);
  x = d(1, { title: "🚧 Launch delayed", body: "Now 6 Dec 12:00", at: iso(base) }); check(x.push === true && x.cls.milestone, `milestone (date slip) 1 h after a minor → sends (${x.reason})`);
  x = d(1, { title: "⚠️ Launch on hold", body: "New time TBC", at: iso(base) }); check(x.push === true && x.cls.milestone, `milestone (launch_hold) 1 h after a minor → sends (${x.reason})`);
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
