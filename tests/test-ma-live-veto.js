/* PREVIEW (full-app) p20 (Tusk B1 on 5675762, Scripto 18:57 UK): the mission-alert watcher's live hold/scrub veto reads
   Launch Library DIRECTLY at send time (as prod does) — never the shared ll2-cache (no reuse, no cap-cache/backoff data, not
   counted toward the 10/hour cap). Equivalents of Tusk's sim/tusk-ma-cache-sim.js and sim/tusk-ma-cap-sim.js, run through the
   real sendMissionAlert watch in dry_run with a stubbed fetch and sim clock. Simulated — dry run, nothing sent.
   node tests/test-ma-live-veto.js */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const MA = require(path.join(ROOT, "scripts", "mission-alert.js")), LC = require(path.join(ROOT, "scripts", "ll2-cache.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const T0 = Date.parse("2026-12-01T12:00:00.000Z"), SEND_AT = "2026-12-01T12:01:30.000Z", min = 60000, iso = (m) => new Date(m).toISOString();
const URL_ = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list";
const road = () => { const r = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8"));
  r.mission_alerts = { ...r.mission_alerts, flight: 16, liftoff_actual: iso(T0), liftoff_source: "manual", abort: {}, overrides: {},
    events: (r.mission_alerts.events || []).map((e) => (e.key === "booster_soon" ? { ...e, t_plus: "00:01:30" } : e)), dispatched: { booster_soon: SEND_AT } };
  return r; };
const body = (status) => ({ results: [{ name: "Starship | Flight 16", status: { abbrev: status }, net: iso(T0) }] });
const resp = (j) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => j });
async function watch(world, store) {
  let clock = T0 + 91000, net = 0; const before = JSON.stringify(store.peek());
  const fetchFn = async () => { net++; return resp(world(clock)); };
  const row = await MA.sendMissionAlert({ key: "booster_soon", mode: "watch", send_at: SEND_AT, flight: 16, road: road(), dry_run: true, history: [], logRows: [],
    now: () => clock, sleep: async (ms) => { clock += ms; }, log: () => {}, liveStatus: (n) => MA.liveStatusFromLL2(n, fetchFn, 5000, { store, now: () => clock }) });
  return { sent: row.verdict === "dry_run" && /Booster catch in 5 min/.test(row.title || ""), at: clock, net, row, storeSame: JSON.stringify(store.peek()) === before };
}
(async () => {
  // A2: the checkers cached "Go" at T0−5 min (fresh by any reuse rule); the hold is called at T0−1 min and never lifts → never send
  { const store = LC.memoryStore({ calls: [iso(T0 - 5 * min)], entries: { [URL_]: { at: iso(T0 - 5 * min), json: JSON.stringify(body("Go")) } }, backoffUntil: null });
    const r = await watch((t) => (t < T0 - min ? body("Go") : body("Hold")), store);
    check(!r.sent && r.net >= 1 && r.storeSame, `A2 hold called after the last cache fill → no 'Booster catch in 5 min' during the hold (${r.sent ? "SENT at " + iso(r.at) : "not sent — " + (r.row.reason || r.row.skip || r.row.verdict)}; direct reads ${r.net}; store untouched ${r.storeSame})`); }
  // B: a brief hold was cached at T0−4 min, then it launched on time → send on time (12:01:30-ish), not 3 min late
  { const store = LC.memoryStore({ calls: [iso(T0 - 4 * min)], entries: { [URL_]: { at: iso(T0 - 4 * min), json: JSON.stringify(body("Hold")) } }, backoffUntil: null });
    const r = await watch((t) => (t < T0 - 3 * min ? body("Hold") : t < T0 ? body("Go") : body("In Flight")), store);
    check(r.sent && r.at - Date.parse(SEND_AT) < min && r.storeSame, `B brief hold cached, then on-time launch → sent on time (${r.sent ? "at " + iso(r.at) : "NOT sent — " + (r.row.reason || r.row.skip)}; store untouched ${r.storeSame})`); }
  // cap already used (10 calls in the hour, cached "Go" 20 min old), hold active → the veto still reads live and holds
  { const store = LC.memoryStore({ calls: Array.from({ length: 10 }, (_, i) => iso(T0 - 50 * min + i * 5 * min)), entries: { [URL_]: { at: iso(T0 - 20 * min), json: JSON.stringify(body("Go")) } }, backoffUntil: null });
    const r = await watch(() => body("Hold"), store);
    check(!r.sent && r.net >= 1 && r.storeSame && store.peek().calls.length === 10, `cap already used + hold → not sent, direct read (${r.net}), cap timestamps untouched (${store.peek().calls.length})`); }
  // the checkers' 429 backoff doesn't silence the veto either
  { const store = LC.memoryStore({ calls: [], entries: { [URL_]: { at: iso(T0 - 2 * min), json: JSON.stringify(body("Go")) } }, backoffUntil: iso(T0 + 60 * min) });
    const r = await watch(() => body("Hold"), store);
    check(!r.sent && r.net >= 1 && r.storeSame, `checkers backing off (429) + hold → not sent, direct read (${r.net}), store untouched`); }
  console.log(`\n${pass} passed, ${fail} failed (Simulated — dry run, nothing sent)`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
