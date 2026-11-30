/* PREVIEW (full-app) scrub-cancel test. Offline: dry_run only, stubbed clock / sleep / live status, no network, no Firebase,
   nothing is sent or committed. Case from Tusk's wet dress: booster_soon already dispatched, road.json NOT edited (old T-0,
   no abort flag), then the launch scrubs / aborts / holds. The scheduled "🎯 Booster catch in 5 min" must not go out. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
const fs = require("fs"), path = require("path");
const MA = require("./mission-alert.js");
const ROOT = path.join(__dirname, "..");
const T0 = "2026-12-01T12:00:00.000Z", SEND_AT = "2026-12-01T12:01:30.000Z", NOW = Date.parse("2026-12-01T12:01:31.000Z");
function road() {
  const r = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8"));
  r.mission_alerts = { ...r.mission_alerts, flight: 16, liftoff_actual: T0, liftoff_source: "manual", abort: {}, overrides: {},
    events: (r.mission_alerts.events || []).map((e) => e.key === "booster_soon" ? { ...e, t_plus: "00:01:30" } : e),
    dispatched: { booster_soon: SEND_AT } };
  return r;
}
const plus = (ms) => new Date(Date.parse(T0) + ms).toISOString();
const CASES = [
  ["scrub (Go, T-0 moved to the next day)", { n: 16, status: "Go", date: plus(24 * 3600000) }, false],
  ["scrub (status back to TBD)", { n: 16, status: "TBD", date: T0 }, false],
  ["abort (Hold at the old T-0)", { n: 16, status: "Hold", date: T0 }, false],
  // Phase 7 (Tusk hold-reschedule): Go with a new NET is no longer cancelled — the warning is re-timed to NET + t_plus
  ["hold that slips T-0 (Go, T-0 +10 min)", { n: 16, status: "Go", date: plus(10 * 60000) }, "2026-12-01T12:11:30.000Z"],
  ["control: lifted off (In Flight)", { n: 16, status: "In Flight", date: T0 }, true],
  ["control: Launch Library lagging (Go, same T-0)", { n: 16, status: "Go", date: T0 }, true],
  ["control: Launch Library unavailable", null, true],
];
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const fixed = typeof MA.liveVeto === "function";
console.log(fixed ? "(code with scrub-cancel)" : "(code WITHOUT scrub-cancel — reproducing the bug)");
(async () => {
  for (const [name, live, shouldSend] of CASES) {
    const rows = []; let clock = NOW;
    const row = await MA.sendMissionAlert({ key: "booster_soon", mode: "watch", send_at: SEND_AT, flight: 16, road: road(), dry_run: true, history: [], logRows: rows,
      now: () => clock, sleep: async (ms) => { clock += ms; }, log: () => {}, liveStatus: async () => live });
    const sent = row.verdict === "dry_run" && /Booster catch in 5 min/.test(row.title || "");
    const at = new Date(clock).toISOString();
    console.log(`   ${name}: ${sent ? `WOULD SEND "${row.title}" at ${at}` : row.verdict}`);
    if (fixed && typeof shouldSend === "string") check(sent && clock >= Date.parse(shouldSend) && clock - Date.parse(shouldSend) < 31000, `${name} → re-timed, sends at ${shouldSend} (got ${sent ? at : "no send"})`);
    else if (fixed) check(sent === shouldSend, `${name} → ${shouldSend ? "still sends" : "cancelled"}`);
    else check(sent, `unfixed: ${name} still fires "🎯 Booster catch in 5 min"`);
  }
  // checker: a hold / scrub read by the 15-min checker never dispatches the warning (manual T-0 kept, road.json not edited)
  for (const [name, cur, want] of [["checker sees Hold", { n: 16, status: "hold", date: T0 }, 0], ["checker sees T-0 slip +60 min (not due yet; a later run dispatches it)", { n: 16, status: "confirmed", date: plus(3600000) }, 0], ["checker sees In Flight", { n: 16, status: "inflight", date: T0 }, 1]]) {
    const r = road(); r.mission_alerts.dispatched = {};
    const calls = [];
    const out = await MA.syncFromChecker({ road: r, current: { ...cur }, prev: {}, now: Date.parse("2026-12-01T11:59:00.000Z") + 60000, dispatch: async (x) => calls.push(x), writeRoad: () => {} });
    console.log(`   ${name}: dispatched ${JSON.stringify(out.dispatched)}`);
    if (fixed) check(calls.filter((c) => c.key === "booster_soon").length === want, `${name} → booster_soon ${want ? "dispatched" : "not dispatched"}`);
  }
  console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline dry_run — nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})();
