/* PREVIEW (full-app) p19: check-road.js uses the same checker-cadence gate as check-flights. A skipped tick makes 0 network
   (fetch: X / Launch Library / anything), 0 xAI (writer.askJson) and 0 git calls, and saves nothing. Offline: fetch, xAI and
   child_process are stubs that only count. node tests/test-check-road-gate.js */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; delete process.env.CHECKER_FORCE; delete process.env.X_BEARER_TOKEN; delete process.env.XAI_API_KEY;
const fs = require("fs"), path = require("path"), os = require("os");
const S = path.join(__dirname, "..", "scripts");
const calls = { fetch: 0, xai: 0, git: 0, save: 0 };
globalThis.fetch = async () => { calls.fetch++; throw new Error("network blocked (test)"); };
const writer = require(path.join(S, "writer.js")); writer.askJson = async () => { calls.xai++; throw new Error("xAI blocked (test)"); };
const cp = require("child_process"); for (const k of ["execSync", "exec", "spawn", "spawnSync", "execFile", "execFileSync"]) cp[k] = () => { calls.git++; throw new Error("child_process blocked (test)"); };
const CR = require(path.join(S, "check-road.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const H = 3600e3, M = 60e3, T0 = Date.parse("2026-12-05T12:00:00Z"), iso = (t) => new Date(t).toISOString();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p19-road-")), roadPath = path.join(tmp, "road.json"), handoff = path.join(tmp, "handoff.json");
const road = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "road.json"), "utf8")); road.flight = 16; road.mission_alerts = { ...(road.mission_alerts || {}), flight: 16, liftoff_actual: null };
fs.writeFileSync(roadPath, JSON.stringify(road));
const reset = () => { for (const k of Object.keys(calls)) calls[k] = 0; };
const deps = (state) => ({ loadState: async () => JSON.parse(JSON.stringify(state)), saveState: async () => { calls.save++; }, push: async () => { throw new Error("no push expected"); } });
(async () => {
  const quiet = (f) => async (...a) => { const lg = console.log; console.log = () => {}; try { return await f(...a); } finally { console.log = lg; } };
  const runQ = quiet(CR.run);
  // far from T-0 (T−3d), 10 min after the last run → skip
  let at = T0 - 72 * H; reset();
  let st = { seen: [], lastRunAt: iso(at - 10 * M), ll2Next: { n: 16, status: "Go", date: iso(T0) } };
  let r = await runQ({ mode: "live", deps: deps(st), roadPath, appJsPath: path.join(__dirname, "..", "app.js"), handoffPath: handoff, now: () => at, commit: () => { calls.git++; }, sources: [], watchdog: false });
  check(r && r.skipped === true && r.cadence === 15, `far tick 10 min after the last run → skipped (got ${JSON.stringify(r && { skipped: r.skipped, cadence: r.cadence })})`);
  check(calls.fetch === 0 && calls.xai === 0 && calls.git === 0 && calls.save === 0, `skipped tick: 0 network, 0 xAI, 0 git, nothing saved (got ${JSON.stringify(calls)})`);
  // the hand-off file from this job's check-flights is read for T-0 / hold: Hold far from T-0, 5 min after → runs (not skipped)
  fs.writeFileSync(handoff, JSON.stringify({ n: 16, status: "Hold", date: iso(T0 + 30 * H), at: iso(at - 1 * M) }));
  const gateOnly = await quiet(async () => { reset(); try { return await CR.run({ mode: "preview", deps: deps({ ...st, lastRunAt: iso(at - 5 * M) }), roadPath, appJsPath: path.join(__dirname, "..", "app.js"), handoffPath: handoff, now: () => at, commit: () => {}, sources: [], watchdog: false }); } catch (e) { return { threw: e.message }; } })();
  check(!(gateOnly && gateOnly.skipped), `hold (from check-flights' hand-off) 5 min after the last run → not skipped (got ${JSON.stringify(gateOnly && (gateOnly.skipped !== undefined ? { skipped: gateOnly.skipped } : gateOnly.threw ? { threw: gateOnly.threw.slice(0, 80) } : "ran"))})`);
  fs.unlinkSync(handoff);
  // inside the launch window (T−6h, from saved ll2Next), 5 min after → not skipped; and lastRunAt is set on a run that proceeds
  at = T0 - 6 * H;
  const near = await quiet(async () => { reset(); try { return await CR.run({ mode: "preview", deps: deps({ ...st, lastRunAt: iso(at - 5 * M) }), roadPath, appJsPath: path.join(__dirname, "..", "app.js"), handoffPath: handoff, now: () => at, commit: () => {}, sources: [], watchdog: false }); } catch (e) { return { threw: e.message }; } })();
  check(near && !near.skipped && near.state && near.state.lastRunAt === iso(at), `T−6h tick 5 min after → runs, lastRunAt stored on the run (got ${JSON.stringify(near && (near.state ? { lastRunAt: near.state.lastRunAt } : near))})`);
  // CHECKER_FORCE=1 bypasses the gate
  at = T0 - 72 * H; process.env.CHECKER_FORCE = "1";
  const forced = await quiet(async () => { try { return await CR.run({ mode: "preview", deps: deps(st), roadPath, appJsPath: path.join(__dirname, "..", "app.js"), handoffPath: handoff, now: () => at, commit: () => {}, sources: [], watchdog: false }); } catch (e) { return { threw: e.message }; } })();
  delete process.env.CHECKER_FORCE;
  check(forced && !forced.skipped, "CHECKER_FORCE=1 → the far tick runs");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed (offline — nothing fetched, sent or committed)`); process.exit(fail ? 1 : 0);
})();
