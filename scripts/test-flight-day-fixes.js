/* Must-pass tests for the flight-day wet dress fixes (Tusk, 30 Nov 2026; preview full-app only).
     node scripts/test-flight-day-fixes.js            all items
     node scripts/test-flight-day-fixes.js w1|w2|w3|i6|i7|i8   one item
   W1  a stage loss posted before the first In Flight checker run still pushes (loss window from the recorded liftoff)
   W2  a day / month-precision NET never gets an invented clock time in a push ("Now NET 3 Dec", not "Now 3 Dec 00:00")
   W3  booster_soon / deorbit_soon are cancelled once that stage has a result, or the flight is a Failure (no abort flag)
   I6  "❌ Ship lost …" names the flight phase (ascent / in space / reentry) instead of always "in reentry"
   I7  "🚀 Liftoff!" is never sent after the first in-flight warning ("🎯 Booster catch in 5 min")
   I8  "🏁 Flight N — <result>" is sent exactly once per flight, even when its sentence was already pushed
   OFFLINE: dry_run on for every mission alert; send() is an in-memory stub (FCM never loaded); fetch, firebase,
   test-push, send-oneoff, fcm-send and child_process are blocked; PUSH_TIERS=0, PUSH_SHADOW=0; PUSH_GUARDS untouched.
   Times are invented examples (fixture T-0 Tue 1 Dec 12:00 UK). */
"use strict";
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
for (const k of Object.keys(process.env)) if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET|FCM/i.test(k)) delete process.env[k];
delete process.env.CI;
const blocked = [];
const Module = require("module"); const origLoad = Module._load;
Module._load = function (req, ...a) { if (/firebase|test-push|send-oneoff|fcm-send/.test(req)) { blocked.push(req); throw new Error("BLOCKED " + req); } return origLoad.call(this, req, ...a); };
globalThis.fetch = async (u) => { blocked.push("fetch " + u); throw new Error("network blocked"); };
const cp = require("child_process");
for (const k of ["execSync", "exec", "spawn", "spawnSync", "execFile", "execFileSync"]) cp[k] = (...a) => { blocked.push("child_process " + String(a[0]).slice(0, 60)); throw new Error("BLOCKED child_process"); };

const PS = require("./push-sync.js"), PP = require("./push-policy.js"), MI = require("./mission.js"), MA = require("./mission-alert.js"), CF = require("./check-flights.js");

const want = (process.argv[2] || "all").toLowerCase();
const counts = {}; let cur = "";
const check = (ok, msg) => { counts[cur] = counts[cur] || { pass: 0, fail: 0 }; ok ? counts[cur].pass++ : counts[cur].fail++; console.log(`${ok ? "✅" : "❌"} [${cur}] ${msg}`); };
const MIN = 60000, T0 = Date.parse("2026-12-01T12:00:00Z"), iso = (t) => new Date(t).toISOString();
const clone = (o) => JSON.parse(JSON.stringify(o));
let sendStub = 0; const send = async () => { sendStub++; return null; };

function baseRoad({ liftoff = iso(T0), source = "manual", flight = 16 } = {}) {
  return {
    flight: 16, vehicles: ["B23", "S43"], categories: [], feed_items: [], mission_updates: {}, hero_lines: {},
    mission_alerts: {
      flight, liftoff_actual: liftoff, liftoff_source: source,
      events: [
        { key: "booster_soon", t_plus: "00:01:35", title: "🎯 Booster catch in 5 min", body: "Watch live" },
        { key: "booster_result" },
        { key: "deorbit_soon", t_plus: "01:05:00", title: "⏱️ Deorbit in 5 min", body: "Watch live" },
        { key: "ship_result" },
      ],
      abort: {}, overrides: {}, dispatched: {}, template: MA.DEFAULT_TEMPLATE.map((e) => ({ ...e })),
    },
  };
}
// A mission line posted at postAt, pushed by the run at runAt (check-road, same job as the checker): the real sendPush + push-policy + push-gate
async function missionLine(road, history, line, postAt, runAt, id) {
  const url = `https://x.com/SpaceX/status/90000000000000${id}`;
  const mu = (road.mission_updates = road.mission_updates || {}); (mu[16] = mu[16] || []).push({ topic: "landing", line, at: iso(postAt), src: "@SpaceX", url, post_id: "fixture-" + id });
  return PS.sendPush(MI.missionPush(16, line, { url, at: iso(postAt) }), { road, send, save: true, logRows: history, history: [], now: () => runAt, gate: { state: {}, seenPosts: [] }, shadow: false, log: () => {} });
}
// A checker push ("🚀 Liftoff!", "🏁 …") through the same path check-road uses for check-flights pushes
async function checkerPush(road, history, n, at) {
  const fi = PS.addFeedItem(road, { ...n, kind: "flight", at: iso(at) });
  return PS.sendPush({ ...fi, kind: "flight" }, { road, send, save: true, logRows: history, history: [], now: () => at, gate: { state: {}, seenPosts: [] }, shadow: false, log: () => {} });
}
const sentRow = (t, title, body) => ({ title, body, at: iso(t), sent_at: iso(t), verdict: "sent" });
const LIFTOFF_PUSH = { title: "🚀 Liftoff!", body: "Flight 16 is in the air · Watch now" };

async function w1() {
  cur = "W1";
  // 1. the wet-dress repro: booster lost at T+5, first In Flight checker run (and the 🚀 push) at T+15, same run
  { const road = baseRoad(), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")];
    await checkerPush(road, h, LIFTOFF_PUSH, T0 + 15 * MIN);
    const r = await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 5 * MIN, T0 + 15 * MIN, "31");
    check(r.verdict === "sent", `booster lost at T+5, liftoff pushed at T+15 → the loss line is pushed (got "${r.verdict}")`);
    check(r.key === "B23|vehicle_lost|1 Dec", `classified as vehicle_lost on B23 (key ${r.key})`); }
  // 2. ship lost early (T+9) next to the booster loss, as in failure_early
  { const road = baseRoad(), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")];
    await checkerPush(road, h, LIFTOFF_PUSH, T0 + 15 * MIN);
    await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 4 * MIN, T0 + 15 * MIN, "51");
    const r = await missionLine(road, h, "Ship 43 was lost during ascent (SpaceX, 1 Dec).", T0 + 9 * MIN, T0 + 15 * MIN, "52");
    check(r.verdict === "sent" && r.key === "S43|vehicle_lost|1 Dec", `ship lost at T+9 (before the liftoff push) → pushed (got "${r.verdict}", ${r.key})`); }
  // 3. RUD wording, before the liftoff push
  { const road = baseRoad(), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")];
    await checkerPush(road, h, LIFTOFF_PUSH, T0 + 15 * MIN);
    const r = await missionLine(road, h, "Super Heavy Booster 23 experienced a rapid unscheduled disassembly (SpaceX, 1 Dec).", T0 + 6 * MIN, T0 + 15 * MIN, "72");
    check(r.verdict === "sent", `RUD wording at T+6 → pushed (got "${r.verdict}")`); }
  // 4. Launch Library In Flight fallback (no manual T-0; the checker wrote liftoff_actual, source ll2), no liftoff push in the log yet
  { const road = baseRoad({ liftoff: iso(T0 + 1 * MIN), source: "ll2" }), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")];
    const r = await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 6 * MIN, T0 + 10 * MIN, "33");
    check(r.verdict === "sent", `recorded Launch Library liftoff only (no 🚀 push yet) → the loss pushes (got "${r.verdict}")`); }
  // 5. 2b1f93a one-way rule: the checker replaced a stale manual 12:00 by the In Flight 12:20; a loss at 12:25 counts from 12:20
  { const road = baseRoad({ liftoff: iso(T0 + 20 * MIN), source: "ll2" }); road.mission_alerts.liftoff_replaced = { manual: iso(T0), by: iso(T0 + 20 * MIN) };
    const h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")];
    const r = await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 25 * MIN, T0 + 30 * MIN, "34");
    check(r.verdict === "sent", `stale manual T-0 replaced (12:00 → 12:20): loss at 12:25 pushes (got "${r.verdict}")`); }
  // guards: what must stay minor (silent in the quiet window)
  { const road = baseRoad({ liftoff: iso(T0 + 60 * MIN) }), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")]; // pre-filled T-0 still in the future
    const r = await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 5 * MIN, T0 + 10 * MIN, "35");
    check(/^silent: minor/.test(r.verdict), `a manual T-0 that has not come yet is not a liftoff → stays minor (got "${r.verdict}")`); }
  { const road = baseRoad({ flight: 15 }), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")]; // another flight's record
    const r = await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 5 * MIN, T0 + 10 * MIN, "36");
    check(/^silent: minor/.test(r.verdict), `mission_alerts for another flight never anchors this flight's loss (got "${r.verdict}")`); }
  { const road = baseRoad(), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")];
    const r = await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 - 20 * MIN, T0 - 10 * MIN, "37");
    check(/^silent: minor/.test(r.verdict), `a loss post before the recorded liftoff is not vehicle_lost (got "${r.verdict}")`); }
  { const road = baseRoad(), h = [sentRow(T0 + 3.5 * 60 * MIN, "🚀 Starship", "unrelated")];
    const r = await missionLine(road, h, "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 3.5 * 60 * MIN, T0 + 3.6 * 60 * MIN, "38");
    check(/^silent: minor/.test(r.verdict), `more than 3 h after the recorded liftoff → not vehicle_lost (got "${r.verdict}")`); }
  { const road = baseRoad(), h = [sentRow(T0 - 60 * MIN, "📡 Livestream ready", "Liftoff in 60 min - tap to watch")];
    const r = await missionLine(road, h, "Booster 22 was lost during the boostback burn (SpaceX, 1 Dec).", T0 + 5 * MIN, T0 + 10 * MIN, "39");
    check(/^silent: minor/.test(r.verdict), `a loss naming another flight's vehicle (B22) stays minor (got "${r.verdict}")`); }
}

async function w2() {
  cur = "W2";
  const launch = (abbrev, net, prec) => ({ name: "Starship | Flight 16", url: "mock://f16", net, status: { abbrev }, net_precision: { abbrev: prec }, pad: { name: "Orbital Launch Pad 2" }, rocket: { configuration: { variant: "V3" } } });
  const runOnce = async (prev, l, at) => { const got = []; let state = clone(prev);
    const deps = { now: () => at, fetchJson: async () => ({ results: [l] }), loadState: async () => clone(state), saveState: async (s) => { state = s; }, push: async (n) => got.push(n),
      readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({ headline: "x" }), readRoad: () => ({}), flagReview: () => {} };
    const log = console.log; console.log = () => {}; try { await CF.run(deps); } finally { console.log = log; } return got; };
  const prevGo = { n: 16, status: "confirmed", raw: "Go", date: iso(T0), precision: "SEC", checkedAt: iso(T0) };
  // the wet-dress repro: hold, then scrub to a day-only NET 3 Dec
  let got = await runOnce(prevGo, launch("TBC", "2026-12-03T00:00:00Z", "DAY"), T0 + 15 * MIN);
  const d = got.find((n) => /Launch delayed/.test(n.title));
  check(!!d && d.body === "Now NET 3 Dec", `scrub to a DAY-precision NET → "🚧 Launch delayed / Now NET 3 Dec" (got ${d ? `"${d.title} / ${d.body}"` : JSON.stringify(got)})`);
  check(!got.some((n) => /\b00:00\b/.test(n.body)), "no invented 00:00 in any push");
  // a later exact time keeps the clock time (unchanged)
  got = await runOnce(prevGo, launch("Go", iso(T0 + 20 * MIN), "MIN"), T0 + 5 * MIN);
  check(got.length === 1 && got[0].title === "🚧 Launch delayed" && got[0].body === "Now 1 Dec 12:20", `exact (MIN) slip keeps the time → "Now 1 Dec 12:20" (got ${JSON.stringify(got.map((n) => n.body))})`);
  // Go with the date only known to the day: no clock time either
  got = await runOnce({ n: 16, status: "net", raw: "TBC", date: "2026-12-03T00:00:00Z", precision: "DAY", checkedAt: iso(T0) }, launch("Go", "2026-12-03T00:00:00Z", "DAY"), T0 + 15 * MIN);
  check(got.length === 1 && got[0].title === "✅ Launch time confirmed" && !/00:00/.test(got[0].body) && got[0].body === "NET 3 Dec", `Go with a DAY-precision NET → body "NET 3 Dec" (got ${JSON.stringify(got.map((n) => n.body))})`);
  // unknown precision keeps the old behaviour (empty precision is not evidence)
  got = await runOnce({ ...prevGo, precision: "" }, launch("Go", iso(T0 + 20 * MIN), ""), T0 + 5 * MIN);
  check(got.length === 1 && got[0].body === "Now 1 Dec 12:20", `unknown precision keeps date + time (got ${JSON.stringify(got.map((n) => n.body))})`);
  // and the push-policy target is the date (one launch_date push per new date)
  check(PP.classify({ title: "🚧 Launch delayed", body: "Now NET 3 Dec", at: iso(T0 + 15 * MIN) }).target === "3 Dec", "push-policy reads the target as \"3 Dec\" (launch_date dedupe unchanged)");
}

// watcher in dry_run with a stubbed clock and Launch Library; road snapshots by time
async function watch(key, { road, at, live, history = [] }) {
  let c = at - 60 * 1000; const rows = [];
  const row = await MA.sendMissionAlert({ key, mode: "watch", send_at: iso(at), flight: 16, dry_run: true, history, logRows: rows, now: () => c, sleep: async (ms) => { c += ms; }, log: () => {},
    refreshRoad: async () => clone(road), liveStatus: async () => live(c), road: clone(road) });
  return { row, rows, t: c };
}
async function w3() {
  cur = "W3";
  const inflight = () => ({ n: 16, status: "In Flight", date: iso(T0) });
  // 1. the wet-dress repro: ship lost at 12:09, Launch Library Failure from 12:40, deorbit due 13:05
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", at: iso(T0 + 4 * MIN) }, { topic: "landing", line: "Ship 43 was lost during ascent (SpaceX, 1 Dec).", at: iso(T0 + 9 * MIN) }];
    const r = await watch("deorbit_soon", { road, at: T0 + 65 * MIN, live: (t) => ({ n: 16, status: t >= T0 + 40 * MIN ? "Failure" : "In Flight", date: iso(T0) }) });
    check(/^skipped: deorbit_soon cancelled/.test(r.row.verdict), `failure_early: deorbit_soon at 13:05 is cancelled (got "${r.row.verdict}")`); }
  // 2. ship already has a result, Launch Library still In Flight (lagging) → cancelled on the result alone
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 was lost during ascent (SpaceX, 1 Dec).", at: iso(T0 + 9 * MIN) }];
    const r = await watch("deorbit_soon", { road, at: T0 + 65 * MIN, live: inflight });
    check(/^skipped: deorbit_soon cancelled: .*Ship 43 was lost/.test(r.row.verdict), `ship lost line, LL still In Flight → deorbit_soon cancelled (got "${r.row.verdict}")`); }
  // 3. Launch Library Failure, no result lines yet → cancelled
  { const road = baseRoad();
    const r = await watch("deorbit_soon", { road, at: T0 + 65 * MIN, live: () => ({ n: 16, status: "Failure", date: iso(T0) }) });
    check(/^skipped: deorbit_soon cancelled: .*Failure/.test(r.row.verdict), `LL Failure → deorbit_soon cancelled with no abort flag (got "${r.row.verdict}")`); }
  // 4. booster_soon: the booster already has a result (manual hero result line) → cancelled
  { const road = baseRoad(); road.hero_lines[16] = [{ stage: "booster", kind: "result", clause: "was lost", line: "Booster 23 was lost." }];
    const r = await watch("booster_soon", { road, at: T0 + 95 * 1000, live: inflight });
    check(/^skipped: booster_soon cancelled/.test(r.row.verdict), `booster already has a result → booster_soon cancelled (got "${r.row.verdict}")`); }
  // 5. a sent ship_result alert also counts
  { const road = baseRoad();
    const r = await watch("deorbit_soon", { road, at: T0 + 65 * MIN, live: inflight, history: [{ title: "❌ Ship lost in reentry", body: "Flight 16", alert_key: "16|ship_result", verdict: "sent", at: iso(T0 + 30 * MIN) }] });
    check(/^skipped: deorbit_soon cancelled/.test(r.row.verdict), `ship_result alert already sent → deorbit_soon cancelled (got "${r.row.verdict}")`); }
  // 6. checker dispatch: no deorbit dispatch for a Failure flight / a ship with a result
  { const road = baseRoad(); const disp = [];
    const log = console.log; console.log = () => {};
    try { await MA.syncFromChecker({ road, now: T0 + 45 * MIN, current: { n: 16, status: "done", date: iso(T0), outcome: "failure" }, prev: {}, dispatch: async (p) => disp.push(p.key), writeRoad: () => {} }); } finally { console.log = log; }
    check(!disp.includes("deorbit_soon"), `checker sees Failure at 12:45 → deorbit_soon not dispatched (dispatched ${JSON.stringify(disp)})`); }
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 was lost during ascent (SpaceX, 1 Dec).", at: iso(T0 + 9 * MIN) }]; const disp = [];
    const log = console.log; console.log = () => {};
    try { await MA.syncFromChecker({ road, now: T0 + 45 * MIN, current: { n: 16, status: "inflight", date: iso(T0) }, prev: {}, dispatch: async (p) => disp.push(p.key), writeRoad: () => {} }); } finally { console.log = log; }
    check(!disp.includes("deorbit_soon"), `checker, ship lost line, LL In Flight → deorbit_soon not dispatched (dispatched ${JSON.stringify(disp)})`); }
  // guards: still sends when the stage is still flying
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Booster 23 was lost during the boostback burn (SpaceX, 1 Dec).", at: iso(T0 + 5 * MIN) }];
    const r = await watch("deorbit_soon", { road, at: T0 + 65 * MIN, live: () => ({ n: 16, status: "In Flight", date: iso(T0) }) });
    check(r.row.verdict === "dry_run", `booster lost, ship still flying → deorbit_soon still sends (got "${r.row.verdict}")`); }
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 is expected to splash down in the Indian Ocean (SpaceX, 1 Dec).", at: iso(T0 + 20 * MIN) }];
    const r = await watch("deorbit_soon", { road, at: T0 + 65 * MIN, live: inflight });
    check(r.row.verdict === "dry_run", `hedged / planned ship line is not a result → deorbit_soon still sends (got "${r.row.verdict}")`); }
  { const road = baseRoad(); const disp = [];
    const log = console.log; console.log = () => {};
    try { await MA.syncFromChecker({ road, now: T0 + 45 * MIN, current: { n: 16, status: "inflight", date: iso(T0) }, prev: {}, dispatch: async (p) => disp.push(p.key), writeRoad: () => {} }); } finally { console.log = log; }
    check(disp.includes("deorbit_soon"), `normal flight, In Flight at 12:45 → deorbit_soon dispatched as before (dispatched ${JSON.stringify(disp)})`); }
}

async function i6() {
  cur = "I6";
  // operator path (mission-alert.yml ship_result, outcome lost), dry_run, mode now; liftoff 12:00, deorbit warning T+1:05 → burn 13:10
  const lost = async (road, at, extra = {}) => (await MA.sendMissionAlert({ key: "ship_result", outcome: "lost", mode: "now", flight: 16, dry_run: true, history: [], logRows: [], now: () => at, log: () => {}, road: clone(road), ...extra }));
  { const r = await lost(baseRoad(), T0 + 6 * MIN, { loss_at: iso(T0 + 6 * MIN) });
    check(r.verdict === "dry_run" && r.title === "❌ Ship lost on ascent", `loss_at T+6 (no line yet) → "❌ Ship lost on ascent" (got "${r.title}" / ${r.verdict})`); }
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 was lost during ascent (SpaceX, 1 Dec).", at: iso(T0 + 9 * MIN) }];
    const r = await lost(road, T0 + 25 * MIN);
    check(r.title === "❌ Ship lost on ascent", `failure_early: line says "during ascent", operator sends at T+25 → "❌ Ship lost on ascent" (got "${r.title}")`); }
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 broke up (SpaceX, 1 Dec).", at: iso(T0 + 7 * MIN) }];
    const r = await lost(road, T0 + 30 * MIN);
    check(r.title === "❌ Ship lost on ascent", `line with no phase word, posted T+7 → time rule → ascent (got "${r.title}")`); }
  { const r = await lost(baseRoad(), T0 + 45 * MIN, { loss_at: iso(T0 + 40 * MIN) });
    check(r.title === "❌ Ship lost in space", `loss_at T+40 (before the 13:10 deorbit burn) → "❌ Ship lost in space" (got "${r.title}")`); }
  { const r = await lost(baseRoad(), T0 + 30 * MIN, { loss_at: iso(T0 + 8 * MIN) });
    check(r.title === "❌ Ship lost on ascent", `explicit loss_at T+8 wins over the send time → ascent (got "${r.title}")`); }
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 was lost during reentry (SpaceX, 1 Dec).", at: iso(T0 + 70 * MIN) }];
    const r = await lost(road, T0 + 75 * MIN);
    check(r.title === "❌ Ship lost in reentry", `ship lost in reentry (line + time) → "❌ Ship lost in reentry" unchanged (got "${r.title}")`); }
  { const r = await lost(baseRoad(), T0 + 85 * MIN, { loss_at: iso(T0 + 80 * MIN) });
    check(r.title === "❌ Ship lost in reentry", `loss_at after the deorbit burn (T+80) → reentry (got "${r.title}")`); }
  { const road = baseRoad(); road.mission_alerts.events = road.mission_alerts.events.map((e) => (e.key === "deorbit_soon" ? { key: "deorbit_soon" } : e));
    const r = await lost(road, T0 + 40 * MIN, { loss_at: iso(T0 + 40 * MIN) });
    check(r.title === "❌ Ship lost", `no deorbit timeline, loss_at past ascent → plain "❌ Ship lost" (no phase guessed) (got "${r.title}")`); }
  { const road = baseRoad({ liftoff: iso(T0 + 20 * MIN), source: "ll2" }); // 2b1f93a: stale manual 12:00 replaced by the In Flight 12:20
    const r = await lost(road, T0 + 40 * MIN, { loss_at: iso(T0 + 26 * MIN) });
    check(r.title === "❌ Ship lost on ascent", `phase measured from the recorded liftoff 12:20 (loss_at 12:26) → ascent (got "${r.title}")`); }
  { const r = await lost(baseRoad(), T0 + 6 * MIN);
    check([...r.title].length <= 24 && r.body === "Flight 16", `title stays short (≤24 chars) and body "Flight 16" (got "${r.title}" / "${r.body}")`); }
  check(MA.resultText("booster_result", "lost", 16).title === "❌ Booster lost", "booster lost title unchanged");
  // 0003 fail-safe: no real loss time → never a phase guessed from the send / dispatch time
  { const r = await lost(baseRoad(), T0 + 40 * MIN); // ascent loss ~T+8, manual dispatch with no LOSS_AT sent late at T+40, no loss line
    check(r.verdict === "dry_run" && r.title === "❌ Ship lost", `FAIL-SAFE: manual dispatch, no loss time, sent late (T+40) after an ascent loss → neutral "❌ Ship lost", not "in space" (got "${r.title}" / ${r.verdict})`); }
  { const r = await lost(baseRoad(), T0 + 6 * MIN);
    check(r.title === "❌ Ship lost", `FAIL-SAFE: no loss time, sent at T+6 → neutral "❌ Ship lost" (no phase from the send time) (got "${r.title}")`); }
  { const r = await lost(baseRoad(), T0 + 90 * MIN);
    check(r.title === "❌ Ship lost", `FAIL-SAFE: no loss time, sent at T+90 → neutral "❌ Ship lost" (got "${r.title}")`); }
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 broke up (SpaceX, 1 Dec).", at: "" }];
    const r = await lost(road, T0 + 40 * MIN);
    check(r.title === "❌ Ship lost", `FAIL-SAFE: loss line with no phase word and no timestamp → neutral "❌ Ship lost" (got "${r.title}")`); }
  { const road = baseRoad(); road.mission_updates[16] = [{ topic: "landing", line: "Ship 43 was lost during ascent (SpaceX, 1 Dec).", at: "" }];
    const r = await lost(road, T0 + 40 * MIN);
    check(r.title === "❌ Ship lost on ascent", `the SpaceX line names the phase (no timestamps at all) → "❌ Ship lost on ascent" (got "${r.title}")`); }
  { const r = await runEnvLost({}); check(r === "❌ Ship lost", `CI entry (runFromEnv), LOSS_AT unset → neutral "❌ Ship lost" (got "${r}")`); }
  { const r = await runEnvLost({ LOSS_AT: iso(T0 + 8 * MIN) }); check(r === "❌ Ship lost on ascent", `CI entry (runFromEnv), LOSS_AT T+8 → "❌ Ship lost on ascent" (got "${r}")`); }
}
// CI entry with a temp root (road.json / notifications.json), dry_run, a stub claim store, a Tier 1 source; sent late at T+40
async function runEnvLost(extraEnv) {
  const fs = require("fs"), os = require("os"), path = require("path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fdf-i6-"));
  try {
    fs.writeFileSync(path.join(dir, "road.json"), JSON.stringify(baseRoad(), null, 2)); fs.writeFileSync(path.join(dir, "notifications.json"), JSON.stringify({ pushes: [] }));
    const { row } = await MA.runFromEnv({ ALERT_KEY: "ship_result", ALERT_OUTCOME: "lost", ALERT_MODE: "now", ALERT_FLIGHT: "16", SOURCE_URL: "https://x.com/SpaceX/status/2121999999999999999", DRY_RUN: "true", ...extraEnv },
      { root: dir, claims: { claim: async () => ({ ok: true }), exists: async () => false }, log: () => {}, now: () => T0 + 40 * MIN, preview: async () => {} });
    return row.title;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function i7() {
  cur = "I7";
  // 1. booster_soon fires at T+1:35, before the checker's first In Flight run: the 🚀 push goes out first
  const road = baseRoad();
  const r = await watch("booster_soon", { road, at: T0 + 95 * 1000, live: () => ({ n: 16, status: "In Flight", date: iso(T0) }) });
  const order = r.rows.filter((x) => x.verdict === "dry_run").map((x) => x.title);
  check(order.length === 2 && order[0] === "🚀 Liftoff!" && order[1] === "🎯 Booster catch in 5 min", `push order at 12:01:35: ${JSON.stringify(order)} (🚀 first, then 🎯)`);
  const lift = r.rows.find((x) => x.title === "🚀 Liftoff!");
  check(!!lift && lift.body === "Flight 16 is in the air · Watch now", `same text as the checker's liftoff push (got "${lift && lift.body}")`);
  // 2. the checker's own 🚀 at 12:15 is then a duplicate, never a second liftoff push
  { const h = clone(r.rows); const rd = clone(road);
    const c = await checkerPush(rd, h, LIFTOFF_PUSH, T0 + 15 * MIN);
    check(/^silent: .*F16\|launch\|1 Dec/.test(c.verdict), `checker's 🚀 Liftoff! at 12:15 after the watcher's dry-run row → silent (got "${c.verdict}")`);
    // the same with the watcher's rows as a real run logs them (verdict "sent", as notifications.json on main)
    const h2 = clone(r.rows).map((x) => (x.verdict === "dry_run" ? { ...x, verdict: "sent", dedupe_only: undefined } : x));
    const c2 = await checkerPush(clone(road), h2, LIFTOFF_PUSH, T0 + 15 * MIN);
    check(/^silent: duplicate F16\|launch\|1 Dec/.test(c2.verdict), `real-run log: checker's 🚀 at 12:15 → silent duplicate, never a second liftoff push (got "${c2.verdict}")`); }
  // 3. liftoff already pushed by the checker → the watcher sends only the warning
  { const h = [{ ...LIFTOFF_PUSH, at: iso(T0 + 60 * 1000), sent_at: iso(T0 + 60 * 1000), verdict: "sent" }];
    const r2 = await watch("booster_soon", { road, at: T0 + 95 * 1000, live: () => ({ n: 16, status: "In Flight", date: iso(T0) }), history: h });
    const o2 = r2.rows.filter((x) => x.verdict === "dry_run").map((x) => x.title);
    check(JSON.stringify(o2) === JSON.stringify(["🎯 Booster catch in 5 min"]), `liftoff already sent → only the warning (got ${JSON.stringify(o2)})`); }
  // 4. a deorbit warning at T+65 is not a liftoff announcement (well past the checker's runs)
  { const r3 = await watch("deorbit_soon", { road, at: T0 + 65 * MIN, live: () => ({ n: 16, status: "In Flight", date: iso(T0) }) });
    const o3 = r3.rows.filter((x) => x.verdict === "dry_run").map((x) => x.title);
    check(JSON.stringify(o3) === JSON.stringify(["⏱️ Deorbit in 5 min"]), `deorbit at T+65 sends no late 🚀 (got ${JSON.stringify(o3)})`); }
  // 5. a hold vetoes the warning → no liftoff push either
  { const r4 = await watch("booster_soon", { road, at: T0 + 95 * 1000, live: () => ({ n: 16, status: "Hold", date: iso(T0) }) });
    check(!r4.rows.some((x) => x.title === "🚀 Liftoff!"), `hold: no 🚀 Liftoff! from the watcher (rows ${JSON.stringify(r4.rows.map((x) => x.title || x.verdict))})`); }
}

async function i8() {
  cur = "I8";
  const RES = { title: "🏁 Flight 16 — Success", body: "Booster 23 was caught by the tower." };
  // 1. the wet-dress repro: the booster catch line was pushed at 12:15; the 🏁 Success at 13:30 must still send
  { const road = baseRoad(), h = [];
    await checkerPush(road, h, LIFTOFF_PUSH, T0 + 15 * MIN);
    await missionLine(road, h, "Booster 23 was caught by the tower (SpaceX, 1 Dec).", T0 + 7 * MIN, T0 + 15 * MIN, "01");
    await missionLine(road, h, "Ship 43 splashed down in the Indian Ocean (SpaceX, 1 Dec).", T0 + 72 * MIN, T0 + 75 * MIN, "02");
    const r = await checkerPush(road, h, RES, T0 + 90 * MIN);
    check(r.verdict === "sent", `standard Success: 🏁 sends after the catch + splashdown lines (got "${r.verdict}")`);
    // 2. never twice for the same flight (a rerun, or the next UK day)
    const again = await checkerPush(road, h, { ...RES, body: "Ship 43 splashed down in the Indian Ocean." }, T0 + 105 * MIN);
    check(/^silent: .*duplicate/.test(again.verdict), `second 🏁 for Flight 16 → silent (got "${again.verdict}")`);
    const nextDay = await checkerPush(road, h, RES, T0 + 14 * 60 * MIN);
    check(/^silent/.test(nextDay.verdict), `🏁 Flight 16 again the next UK day → silent (got "${nextDay.verdict}")`);
    const sentN = h.filter((x) => /^🏁 Flight 16/.test(x.title) && x.verdict === "sent").length;
    check(sentN === 1, `exactly one 🏁 Flight 16 sent (got ${sentN})`); }
  // 3. ship lost in reentry: "Ship 43 was lost during reentry." was the vehicle_lost push; the 🏁 Partial still sends
  { const road = baseRoad(), h = [];
    await checkerPush(road, h, LIFTOFF_PUSH, T0 + 15 * MIN);
    await missionLine(road, h, "Ship 43 was lost during reentry (SpaceX, 1 Dec).", T0 + 70 * MIN, T0 + 75 * MIN, "42");
    const r = await checkerPush(road, h, { title: "🏁 Flight 16 — Partial", body: "Ship 43 was lost during reentry." }, T0 + 90 * MIN);
    check(r.verdict === "sent", `ship lost: 🏁 Partial sends (got "${r.verdict}")`); }
  // 4. another flight's 🏁 does not block this one
  { const road = baseRoad(), h = [sentRow(T0 - 20 * 24 * 60 * MIN, "🏁 Flight 15 — Success", "Ship 42 was caught by the tower.")];
    const r = await checkerPush(road, h, RES, T0 + 90 * MIN);
    check(r.verdict === "sent", `an earlier 🏁 Flight 15 does not block 🏁 Flight 16 (got "${r.verdict}")`); }
  // 5. the checker builds the 🏁 even when ❌/✅/🌊 stage result alerts already went out
  { const l = (abbrev) => ({ name: "Starship | Flight 16", url: "mock://f16", net: iso(T0), status: { abbrev }, net_precision: { abbrev: "SEC" }, pad: { name: "Orbital Launch Pad 2" }, rocket: { configuration: { variant: "V3" }, launcher_stage: [{ launcher: { serial_number: "B23" } }], spacecraft_stage: [{ spacecraft: { serial_number: "S43" } }] } });
    const got = []; let state = { n: 16, status: "inflight", raw: "In Flight", date: iso(T0), precision: "SEC", liftoffNotifiedFor: 16, checkedAt: iso(T0 + 75 * MIN) };
    const deps = { now: () => T0 + 90 * MIN, fetchJson: async (u) => (u === "mock://f16" ? l("Success") : { results: [l("Success")] }), loadState: async () => clone(state), saveState: async (s) => { state = s; }, push: async (n) => got.push(n),
      readAppJs: () => "const FLIGHTS = [\n];\nconst DATA_CHECKED = \"1 Dec 2026\";\n", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({ headline: "Flight 16" }), flagReview: () => {},
      readRoad: () => ({ flight: 16, vehicles: ["B23", "S43"], hero_lines: { 16: [{ stage: "booster", kind: "result", clause: "was caught by the tower", line: "Booster 23 was caught by the tower." }, { stage: "ship", kind: "result", clause: "splashed down in the Indian Ocean", line: "Ship 43 splashed down in the Indian Ocean." }] } }),
      readPushes: () => [{ title: "✅ Booster caught!", body: "Flight 16", alert_key: "16|booster_result", verdict: "sent" }, { title: "🌊 Ship splashed down", body: "Flight 16", alert_key: "16|ship_result", verdict: "sent" }] };
    const log = console.log; console.log = () => {}; try { await CF.run(deps); } finally { console.log = log; }
    const fin = got.filter((n) => /^🏁 Flight 16 — Success$/.test(n.title));
    check(fin.length === 1, `checker: stage result alerts already sent → still one "🏁 Flight 16 — Success" (got ${JSON.stringify(got.map((n) => n.title))})`);
    const got2 = got.length; await (async () => { const lg = console.log; console.log = () => {}; try { await CF.run(deps); } finally { console.log = lg; } })();
    check(got.length === got2, "checker rerun → no second 🏁"); }
}

(async () => {
  const items = { w1, w2, w3, i6, i7, i8 };
  for (const [k, fn] of Object.entries(items)) if (want === "all" || want === k) { console.log(`\n── ${k.toUpperCase()}`); try { await fn(); } catch (e) { check(false, `crashed: ${e.stack.split("\n").slice(0, 2).join(" | ")}`); } }
  console.log("");
  let F = 0; for (const [k, c] of Object.entries(counts)) { F += c.fail; console.log(`${c.fail ? "❌" : "✅"} ${k}: ${c.pass} passed, ${c.fail} failed`); }
  check.length; console.log(`SAFETY: FCM 0 (send() stub calls ${sendStub}, all in-memory), blocked attempts ${JSON.stringify(blocked)}`);
  console.log(`${F ? "❌" : "✅"} TOTAL ${Object.values(counts).reduce((a, c) => a + c.pass, 0)} passed, ${F} failed (offline dry_run — nothing fetched, sent or committed)`);
  process.exit(F ? 1 : 0);
})();
