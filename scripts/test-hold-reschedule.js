/* PREVIEW (full-app) hold-reschedule + Launch Library timeout test (Tusk, on 22acf89). Offline: dry_run only, stubbed clock /
   sleep / live status / dispatch, no network, no Firebase, nothing sent or committed. MA_PATH=<file> runs it against another
   mission-alert.js (e.g. the 22acf89 one) to show the unfixed behaviour. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
const fs = require("fs"), path = require("path");
const MA = require(process.env.MA_PATH ? path.resolve(process.env.MA_PATH) : "./mission-alert.js");
const ROOT = path.join(__dirname, "..");
const T0 = Date.parse("2026-12-01T12:00:00.000Z"), SEND_AT = "2026-12-01T12:01:30.000Z"; // booster_soon = T+1:30
const iso = (ms) => new Date(ms).toISOString(), min = 60000;
function road() { // hand-entered T-0 (liftoff_source manual), road.json never edited during the test
  const r = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8"));
  r.mission_alerts = { ...r.mission_alerts, flight: 16, liftoff_actual: iso(T0), liftoff_source: "manual", abort: {}, overrides: {},
    events: (r.mission_alerts.events || []).map((e) => e.key === "booster_soon" ? { ...e, t_plus: "00:01:30" } : e),
    dispatched: { booster_soon: SEND_AT } };
  return r;
}
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const results = {};
async function watch(name, liveAt, { start = T0 + 91000, send_at = SEND_AT, r = road(), extra = {} } = {}) {
  let clock = start; const calls = [];
  const t1 = Date.now();
  const row = await MA.sendMissionAlert({ key: "booster_soon", mode: "watch", send_at, flight: 16, road: r, dry_run: true, history: [], logRows: [],
    now: () => clock, sleep: async (ms) => { clock += ms; }, log: () => {},
    liveStatus: (n) => { calls.push(iso(clock)); return liveAt(clock, n); }, ...extra });
  const sent = row.verdict === "dry_run" && /Booster catch in 5 min/.test(row.title || "");
  const res = { sent, at: sent ? iso(clock) : null, verdict: row.verdict, reason: row.reason || row.skip || null, ll_reads: calls.length, real_ms: Date.now() - t1 };
  results[name] = res;
  console.log(`   ${name}: ${sent ? `WOULD SEND at ${res.at}` : `${row.verdict}${res.reason ? " — " + res.reason : ""}`} (Launch Library reads ${calls.length}, real ${res.real_ms} ms)`);
  return res;
}
const near = (at, want) => at && Math.abs(Date.parse(at) - want) <= 31000;
(async () => {
  console.log(typeof MA.liveTiming === "function" ? "(code with hold-reschedule)" : "(code WITHOUT hold-reschedule — reproducing)");
  // 1. hold that stays a hold → never fires
  const a = await watch("hold stays a hold", () => ({ n: 16, status: "Hold", date: iso(T0) }));
  check(!a.sent, "hold that stays a hold → booster_soon cancelled, never fires");
  check(a.ll_reads <= 30, `hold polls Launch Library about every 3 min, not every 30 s tick (${a.ll_reads} reads in the 85-min window)`);
  // 2. Tusk: hold > 2 min, then launches with a new NET (In Flight) → re-timed from LL NET (T0+7 → warning 12:08:30)
  const NEW = T0 + 7 * min;
  const b = await watch("hold 7 min then In Flight", (t) => t < NEW ? { n: 16, status: "Hold", date: iso(T0) } : { n: 16, status: "In Flight", date: iso(NEW) });
  check(b.sent && near(b.at, NEW + 90000), `hold >2 min then In Flight → re-timed to LL NET + 1:30 = ${iso(NEW + 90000)} (got ${b.at || "no send"})`);
  // 2b. same, but Launch Library flips to Go with the new NET first, then In Flight
  const c = await watch("hold 5 min, Go NET T+7, then In Flight", (t) => t < T0 + 5 * min ? { n: 16, status: "Hold", date: iso(T0) } : t < NEW ? { n: 16, status: "Go", date: iso(NEW) } : { n: 16, status: "In Flight", date: iso(NEW) });
  check(c.sent && near(c.at, NEW + 90000), `hold then Go (new NET) then In Flight → re-timed to ${iso(NEW + 90000)} (got ${c.at || "no send"})`);
  // 2c. Go with the new NET only (Launch Library lags the liftoff) → still re-timed, fires at NET + 1:30
  const d = await watch("hold 5 min, then Go NET T+7 (LL lags liftoff)", (t) => t < T0 + 5 * min ? { n: 16, status: "Hold", date: iso(T0) } : { n: 16, status: "Go", date: iso(NEW) });
  check(d.sent && near(d.at, NEW + 90000), `hold then Go (new NET, LL lagging) → re-timed to ${iso(NEW + 90000)} (got ${d.at || "no send"})`);
  // 2d. hold whose Launch Library record already carries the revised NET (T+7): read again at NET + 1:30, not 3 min later
  const g = await watch("hold with revised NET T+7, then In Flight", (t) => t < NEW ? { n: 16, status: "Hold", date: iso(NEW) } : { n: 16, status: "In Flight", date: iso(NEW) });
  check(g.sent && near(g.at, NEW + 90000), `hold with revised NET → read at NET + 1:30 and sent at ${iso(NEW + 90000)} (got ${g.at || "no send"})`);
  // 2e. liftoff only seen late (Go flips < 3 min before liftoff): sent at most one poll late, never left cancelled
  const LATE = T0 + 9 * min;
  const h = await watch("hold, Go only 1 min before liftoff at T+9", (t) => t < LATE - min ? { n: 16, status: "Hold", date: iso(T0) } : { n: 16, status: "In Flight", date: iso(LATE) });
  check(h.sent && Date.parse(h.at) >= LATE + 90000 && Date.parse(h.at) <= LATE + 90000 + 3 * min, `late Go/In Flight → still sent, at most one 3-min poll after NET + 1:30 (got ${h.at || "no send"})`);
  // 2f. Phase 9 (Tusk): Launch Library LAGGING behind a correct later manual T-0 (manual 12:20, LL In Flight 12:00): the warning
  //     stays on the manual timeline (12:21:35) and is never pulled earlier to 12:01:35
  { const rl = road(); rl.mission_alerts.liftoff_actual = iso(T0 + 20 * min); rl.mission_alerts.dispatched = { booster_soon: iso(T0 + 20 * min + 90000) };
    const l = await watch("manual 12:20, lagging LL In Flight 12:00", () => ({ n: 16, status: "In Flight", date: iso(T0) }), { start: T0 + 2 * min, send_at: iso(T0 + 20 * min + 90000), r: rl });
    check(l.sent && near(l.at, T0 + 20 * min + 90000), `lagging LL earlier NET → warning stays at ${iso(T0 + 20 * min + 90000)}, not pulled to ${iso(T0 + 90000)} (got ${l.at || "no send"})`); }
  // 3. hand-entered T-0 left unedited, hold cancelled the first watch, then In Flight: the 15-min checker re-times and
  //    re-dispatches from Launch Library (road.json's manual T-0 is not rewritten), and that watch sends.
  const r = road(); const dispatches = [];
  const ck = await MA.syncFromChecker({ road: r, current: { n: 16, status: "inflight", date: iso(NEW) }, prev: {}, now: NEW + 30000,
    dispatch: async (x) => dispatches.push(x), writeRoad: () => {} });
  const disp = dispatches.find((x) => x.key === "booster_soon");
  results["checker: manual T-0 unedited, then In Flight"] = { replaced: r.mission_alerts.liftoff_replaced || null, dispatched: ck.dispatched, send_at: disp ? disp.send_at : null, liftoff_actual_after: r.mission_alerts.liftoff_actual, liftoff_source_after: r.mission_alerts.liftoff_source };
  console.log(`   checker: manual T-0 unedited, then In Flight at T+7: ${JSON.stringify(results["checker: manual T-0 unedited, then In Flight"])}`);
  check(disp && disp.send_at === iso(NEW + 90000), `checker re-dispatches booster_soon for the LL time ${iso(NEW + 90000)} (got ${disp ? disp.send_at : "none"})`);
  // Phase 8 (Tusk): In Flight more than 2 min off → the stale manual T-0 itself is replaced by the Launch Library In Flight NET
  check(r.mission_alerts.liftoff_actual === iso(NEW) && r.mission_alerts.liftoff_source === "ll2" && (r.mission_alerts.liftoff_replaced || {}).manual === iso(T0), `stale manual T-0 replaced by the LL In Flight NET ${iso(NEW)} (got ${r.mission_alerts.liftoff_actual}, ${r.mission_alerts.liftoff_source})`);
  if (disp) {
    const e = await watch("re-dispatched watch (manual T-0 unedited, In Flight)", () => ({ n: 16, status: "In Flight", date: iso(NEW) }), { start: NEW + 30000, send_at: disp.send_at, r });
    check(e.sent && near(e.at, NEW + 90000), `re-dispatched watch sends the booster-catch warning at ${iso(NEW + 90000)} (got ${e.at || "no send"})`);
  } else check(false, "re-dispatched watch sends the booster-catch warning (nothing was dispatched)");
  // the checker run after that does not dispatch it a third time
  const again = []; r.mission_alerts.dispatched = { booster_soon: disp ? disp.send_at : SEND_AT };
  await MA.syncFromChecker({ road: r, current: { n: 16, status: "inflight", date: iso(NEW) }, prev: {}, now: NEW + 60000, dispatch: async (x) => again.push(x), writeRoad: () => {} });
  check(!again.some((x) => x.key === "booster_soon"), "next checker run does not dispatch the re-timed warning again");
  // 4. slow Launch Library (8 s): the live read times out (~5 s) and the warning goes on the timeline, not delayed by 8 s
  const slow = () => new Promise((res) => setTimeout(() => res({ n: 16, status: "In Flight", date: iso(T0) }), 8000));
  const f = await watch("slow Launch Library (8 s)", slow);
  check(f.sent && near(f.at, T0 + 90000) && f.real_ms < 6500, `slow Launch Library → times out at ~5 s and sends on the timeline (sent ${f.at || "no"}, real wait ${f.real_ms} ms, limit 5000 ms)`);
  // 4b. a hung fetch inside liveStatusFromLL2 is aborted (stub fetch that only ends on abort)
  if (typeof MA.withTimeout === "function") {
    const t1 = Date.now();
    const v = await MA.liveStatusFromLL2(16, (u, o) => new Promise((_, rej) => o && o.signal && o.signal.addEventListener("abort", () => rej(new Error("aborted")))), 200);
    check(v === null && Date.now() - t1 < 1500, `liveStatusFromLL2 aborts a hung Launch Library fetch (→ null after ${Date.now() - t1} ms)`);
  } else check(false, "liveStatusFromLL2 has no timeout (a hung Launch Library fetch never returns)");
  fs.writeFileSync(process.env.OUT || "/tmp/hold-reschedule-results.json", JSON.stringify(results, null, 1));
  console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline dry_run — nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})();
