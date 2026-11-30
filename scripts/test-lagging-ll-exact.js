/* PREVIEW (full-app) Phase 9 follow-up: pins the exact hole Tusk found on 6b7abe2 (Proof's labelled baseline). Correct manual T-0
   12:20, Launch Library lagging at NET 12:00 (Go, then In Flight). Whole system emulated offline: the 15-min checker
   (syncFromChecker) and every watcher it dispatches (sendMissionAlert watch, dry_run, stubbed clock / Launch Library), nothing
   fetched, sent or committed. Expected: T-0 stays 12:20; "Booster catch in 5 min" once at 12:21:35 (never skipped, never early);
   "Deorbit in 5 min" once at 2026-12-02T09:50:57 (never 09:30:57). MA_PATH=<mission-alert.js> runs another version. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
global.fetch = async () => { throw new Error("network blocked (test)"); };
const fs = require("fs"), path = require("path");
const MA = require(process.env.MA_PATH ? path.resolve(process.env.MA_PATH) : "./mission-alert.js");
const ROOT = path.join(__dirname, "..");
const iso = (ms) => new Date(ms).toISOString(), MIN = 60000;
const T0 = Date.parse("2026-12-01T12:00:00.000Z"), MAN = Date.parse("2026-12-01T12:20:00.000Z");
const WANT = { booster_soon: Date.parse("2026-12-01T12:21:35.000Z"), deorbit_soon: Date.parse("2026-12-02T09:50:57.000Z") };
const EARLY = { booster_soon: Date.parse("2026-12-01T12:01:35.000Z"), deorbit_soon: Date.parse("2026-12-02T09:30:57.000Z") };
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const ll = (t) => (t < MAN ? { abbrev: "Go", st: "confirmed" } : { abbrev: "In Flight", st: "inflight" }); // NET stays 12:00 (lagging)
function road(form) {
  const r = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8"));
  const a = { ...r.mission_alerts, flight: 16, abort: {}, overrides: {}, dispatched: {}, liftoff_actual: null, liftoff_source: null,
    events: (r.mission_alerts.events || []).map((e) => e.key === "booster_soon" ? { ...e, t_plus: "00:01:35" } : e.key === "deorbit_soon" ? { ...e, t_plus: "21:30:57" } : e) };
  if (form !== "override") { a.liftoff_actual = iso(MAN); a.liftoff_source = "manual"; }
  if (form !== "liftoff_actual") a.overrides.liftoff_actual = iso(MAN);
  delete a.liftoff_replaced; r.mission_alerts = a; return r;
}
async function sim(form, key, startMs, endMs) {
  const r = road(form); let clock = startMs; const queue = [], sends = [], verdicts = [], t0Seen = [];
  const checker = async () => { const s = ll(clock);
    await MA.syncFromChecker({ road: r, current: { n: 16, status: s.st, date: iso(T0) }, prev: {}, now: clock, dispatch: async (d) => { if (d.key === key) queue.push(d); }, writeRoad: () => {} });
    t0Seen.push(MA.resolveLiftoff(r.mission_alerts)); };
  const history = [];
  while (clock < endMs) {
    await checker();
    while (queue.length) {
      const d = queue.shift();
      const row = await MA.sendMissionAlert({ dry_run: true, key, flight: 16, mode: "watch", send_at: d.send_at, road: JSON.parse(JSON.stringify(r)), log: () => {},
        now: () => clock, sleep: async (ms) => { clock += ms; }, refreshRoad: async () => { await checker(); return JSON.parse(JSON.stringify(r)); },
        history: history.slice(), logRows: history, liveStatus: async () => ({ n: 16, status: ll(clock).abbrev, date: iso(T0) }) });
      verdicts.push(`${row.verdict}${row.reason ? ": " + row.reason : ""}`);
      if (row.verdict === "dry_run") sends.push(clock);
    }
    clock += 15 * MIN;
  }
  return { sends: sends.map(iso), verdicts, t0: t0Seen[t0Seen.length - 1], source: r.mission_alerts.liftoff_source };
}
(async () => {
  const out = {};
  for (const form of ["liftoff_actual", "override"]) {
    const b = await sim(form, "booster_soon", Date.parse("2026-12-01T11:35:00Z"), Date.parse("2026-12-01T13:30:00Z"));
    const d = await sim(form, "deorbit_soon", Date.parse("2026-12-02T08:50:00Z") - 0, Date.parse("2026-12-02T10:30:00Z"));
    out[form] = { booster: b, deorbit: d }; console.log(`   [${form}] ${JSON.stringify(out[form])}`);
    check(b.t0 === iso(MAN), `[${form}] lagging LL In Flight 12:00 never replaces the correct manual 12:20 (T-0 ${b.t0}, source ${b.source})`);
    check(b.sends.length === 1 && b.sends[0] === iso(WANT.booster_soon), `[${form}] booster warning goes out once at ${iso(WANT.booster_soon)} (manual 12:20 + 1:35), never skipped or at ${iso(EARLY.booster_soon)} (got ${b.sends.join(",") || "none: " + b.verdicts.join(" | ")})`);
    check(d.sends.length === 1 && Math.abs(Date.parse(d.sends[0]) - WANT.deorbit_soon) < 1000, `[${form}] deorbit warning goes out once at ${iso(WANT.deorbit_soon)}, never 20 min early at ${iso(EARLY.deorbit_soon)} (got ${d.sends.join(",") || "none: " + d.verdicts.join(" | ")})`);
  }
  fs.writeFileSync(process.env.OUT || path.join(require("os").tmpdir(), "lagging-ll-exact.json"), JSON.stringify(out, null, 1));
  console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})();
