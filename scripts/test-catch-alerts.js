/* Offline test of catch / deorbit mission alerts (scripts/mission-alert.js).
   FCM, fetch and git are stubbed; every send uses dry_run. Zero real pushes.
   Never loads firebase-admin. node scripts/test-catch-alerts.js
*/
"use strict";
process.env.PUSH_SHADOW = "0";
process.env.DRY_RUN = "true";
for (const k of Object.keys(process.env)) {
  if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET/i.test(k)) delete process.env[k];
}

const Module = require("module");
const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const blocked = (globalThis.__BLOCKED = []);
const fcm = (globalThis.__FCM = []);
const origFetch = globalThis.fetch;
globalThis.fetch = async (u) => { blocked.push(String(u && u.url || u)); throw new Error("NETWORK BLOCKED (catch-alerts test): " + String(u).slice(0, 120)); };
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === "firebase-admin") {
    fcm.push("initializeApp");
    throw new Error("firebase-admin must not load in test-catch-alerts.js");
  }
  return origLoad.call(this, req, ...a);
};
const ex = cp.execSync;
cp.execSync = function (cmd, ...r) {
  if (/\bgit\s+(push|pull|commit|add|config|fetch|remote|checkout)\b/.test(String(cmd))) {
    (globalThis.__GITBLOCK = globalThis.__GITBLOCK || []).push(String(cmd));
    throw new Error("git write blocked (catch-alerts test): " + cmd);
  }
  return ex.call(this, cmd, ...r);
};

const MA = require("./mission-alert.js");
const ps = require("./push-sync.js");
const policy = require("./push-policy.js");

let failed = 0;
const check = (ok, m) => { console.log(`${ok ? "✅" : "❌"} ${m}`); if (!ok) failed++; };

const LIFTOFF = "2026-11-13T22:45:00.000Z"; // 22:45 UK, Flight 15 NET
const T0 = Date.parse(LIFTOFF);
const nowFn = (ms) => () => ms;
const noSleep = async () => {};
const fcmSend = async () => { fcm.push("send"); throw new Error("FCM send must not be called"); };

function baseRoad(flight = 15, extra = {}) {
  const alerts = extra.mission_alerts || {
    flight,
    liftoff_actual: LIFTOFF,
    liftoff_source: "manual",
    events: [
      { key: "booster_soon", t_plus: "00:01:35", title: "🎯 Booster catch in 5 min", body: "Watch live" },
      { key: "booster_result" },
      { key: "deorbit_soon", t_plus: "21:30:57", title: "⏱️ Deorbit in 5 min", body: "Watch live" },
      { key: "ship_result" },
    ],
    abort: {},
    overrides: {},
    dispatched: {},
    template: MA.DEFAULT_TEMPLATE.map((e) => ({ ...e })),
  };
  return {
    flight,
    vehicles: flight === 15 ? ["B22", "S42"] : ["B23", "S43"],
    categories: [],
    feed_items: [],
    mission_updates: {},
    mission_alerts: alerts,
  };
}

async function send(road, opts) {
  const rows = opts.logRows || [];
  const history = opts.history || [];
  const row = await MA.sendMissionAlert({
    dry_run: true,
    save: false,
    send: fcmSend,
    sleep: opts.sleep || noSleep,
    now: opts.now || nowFn(T0 + 95000),
    log: () => {},
    road,
    key: opts.key,
    outcome: opts.outcome,
    send_at: opts.send_at,
    loss_at: opts.loss_at, // 0003: item 6 names a ship-loss phase only from a real loss time
    refreshRoad: opts.refreshRoad,
    history,
    logRows: rows,
  });
  return { row, rows };
}

const liftoffHist = (at = LIFTOFF) => [{
  title: "🚀 Liftoff!", body: "Flight 15 is in the air · Watch now",
  at, sent_at: at, verdict: "sent", key: "flight|launch|13 Nov",
}];

(async () => {
  // ── 1. each scheduled + result alert dry_runs once; reruns send 0 ──
  {
    const counts = {};
    for (const [key, outcome, t] of [
      ["booster_soon", "", T0 + 95000],
      ["deorbit_soon", "", T0 + parseT("21:30:57")],
      ["booster_result", "caught", T0 + 7 * 60000],
      ["ship_result", "caught", T0 + 23 * 3600000],
    ]) {
      const road = baseRoad();
      const history = key.endsWith("_result") ? liftoffHist() : [];
      const a = await send(road, { key, outcome, now: nowFn(t), history });
      const b = await send(road, { key, outcome, now: nowFn(t), history: [...history, ...a.rows] });
      counts[key] = { first: a.row.verdict, second: b.row.verdict, fcm: fcm.length };
      check(a.row.verdict === "dry_run", `${key}: first call dry_run (${a.row.verdict})`);
      check(a.row.title && a.row.body, `${key}: has title/body "${a.row.title}" / "${a.row.body}"`);
      check(b.row.verdict !== "dry_run" && b.row.verdict !== "sent" && !fcm.includes("send"), `${key}: rerun sends 0 (${b.row.verdict})`);
    }
  }

  // ── 2. each outcome text ──
  {
    const want = {
      booster_result: {
        caught: "✅ Booster caught!",
        lost: "❌ Booster lost",
        splashed: "🌊 Booster splashed down",
      },
      ship_result: {
        caught: "✅ Ship caught!",
        lost: "❌ Ship lost in space", // item 6: this check sends at T+10 min, before the T+21:30:57 deorbit → in space (was the fixed "in reentry")
        splashed: "🌊 Ship splashed down",
      },
    };
    for (const key of Object.keys(want)) {
      for (const outcome of Object.keys(want[key])) {
        const road = baseRoad();
        const { row } = await send(road, { key, outcome, now: nowFn(T0 + 10 * 60000), history: liftoffHist(), loss_at: new Date(T0 + 10 * 60000).toISOString() }); // 0003: real loss time T+10 (without one, ship lost is the neutral "❌ Ship lost")
        const text = want[key][outcome];
        check(row.verdict === "dry_run" && row.title === text && row.body === "Flight 15", `${key}/${outcome} title is "${text}", body is "Flight 15" (got "${row.title}" / "${row.body}" / ${row.verdict})`);
      }
    }
  }

  // ── 3. abort flag cancels a scheduled send (required) ──
  {
    const road = baseRoad();
    road.mission_alerts.abort = { booster_soon: true };
    const { row } = await send(road, { key: "booster_soon", now: nowFn(T0 + 95000) });
    check(/^skipped: abort flag/.test(row.verdict), `abort flag cancels booster_soon (${row.verdict})`);
    check(!fcm.includes("send"), "abort path did not call FCM");
  }
  {
    // abort set while waiting for send_at: re-read after sleep, then skip
    const road = baseRoad();
    let slept = 0;
    const later = JSON.parse(JSON.stringify(road));
    later.mission_alerts.abort = { deorbit_soon: true };
    const { row } = await send(road, {
      key: "deorbit_soon",
      send_at: new Date(T0 + parseT("21:30:57")).toISOString(),
      now: nowFn(T0 + parseT("21:30:57") - 60000),
      sleep: async (ms) => { slept = ms; },
      refreshRoad: async () => later,
    });
    check(slept > 0 && slept <= 60 * 1000 + 5, `abort-after-wait slept until send_at (${slept}ms)`);
    check(/^skipped: abort flag/.test(row.verdict), `abort during wait cancels deorbit_soon (${row.verdict})`);
  }

  // ── 4. liftoff 40 min late shifts both scheduled alerts ──
  {
    const planned = LIFTOFF;
    const actual = new Date(T0 + 40 * 60000).toISOString();
    const a = baseRoad();
    a.mission_alerts.liftoff_actual = planned;
    const b = baseRoad();
    b.mission_alerts.liftoff_actual = actual;
    const boostA = MA.alertAt(planned, "00:01:35");
    const boostB = MA.alertAt(actual, "00:01:35");
    const deorA = MA.alertAt(planned, "21:30:57");
    const deorB = MA.alertAt(actual, "21:30:57");
    check(boostB - boostA === 40 * 60000 && deorB - deorA === 40 * 60000, `late liftoff shifts booster_soon and deorbit_soon by 40 min (${(boostB - boostA) / 60000} / ${(deorB - deorA) / 60000})`);
    const dueEarly = MA.dueScheduled(b.mission_alerts, T0 + 95000, {}); // original send time, now late
    check(!dueEarly.some((e) => e.key === "booster_soon"), "at the original T+1:35, late liftoff means booster_soon is not yet due");
    const dueShifted = MA.dueScheduled(b.mission_alerts, T0 + 40 * 60000 + 95000, {});
    check(dueShifted.some((e) => e.key === "booster_soon") && dueShifted.find((e) => e.key === "booster_soon").send_at === boostB.toISOString(), "at shifted T+1:35, booster_soon is due at the new time");
  }

  // ── 5. duplicate dispatch ⇒ 1 push ──
  {
    const road = baseRoad();
    const dispatches = [];
    const current = { n: 15, status: "inflight", date: LIFTOFF };
    const r1 = await MA.syncFromChecker({ road, current, now: T0 + 95000, dispatch: async (p) => dispatches.push(p), writeRoad: () => {} });
    const r2 = await MA.syncFromChecker({ road, current, prev: current, now: T0 + 95000, dispatch: async (p) => dispatches.push(p), writeRoad: () => {} });
    check(r1.dispatched.includes("booster_soon") && dispatches.length === 1, `first sync dispatches booster_soon once (${r1.dispatched.join(",")} / ${dispatches.length})`);
    check(r2.dispatched.length === 0 && dispatches.length === 1, `duplicate dispatch is idempotent (${r2.dispatched.join(",") || "none"} / ${dispatches.length})`);
    // two send attempts still 1 dry_run
    const history = [];
    const a = await send(road, { key: "booster_soon", now: nowFn(T0 + 95000), history });
    const b = await send(road, { key: "booster_soon", now: nowFn(T0 + 95000), history: [...history, ...a.rows] });
    check(a.row.verdict === "dry_run" && /^silent: duplicate/.test(b.row.verdict), "duplicate send of the same key → 1 dry_run");
  }

  // ── 6. manual result + classifier catch line ⇒ 1 push ──
  {
    const road = baseRoad();
    const history = liftoffHist();
    const { row, rows } = await send(road, { key: "booster_result", outcome: "caught", now: nowFn(T0 + 7 * 60000), history });
    check(row.verdict === "dry_run", `manual booster caught dry_run (${row.verdict})`);
    const catchPush = ps.addFeedItem(road, { title: "Booster caught", body: "Booster 22 was caught at the tower.", at: new Date(T0 + 8 * 60000).toISOString(), kind: "flight", flight: 15 });
    const logRows = [];
    const cls = await ps.sendPush(catchPush, {
      road, send: fcmSend, save: false, shadow: false, policy: true,
      history: [...history, ...rows], logRows, log: () => {}, now: nowFn(T0 + 8 * 60000),
    });
    check(cls.verdict !== "sent" && cls.verdict !== "dry_run" && cls.verdict !== "not sent (test mode)", `classifier catch line suppressed after manual result (${cls.verdict})`);
    check(/catch/.test(cls.key || row.key || ""), `shared catch dedupe key (manual ${row.key}, classifier ${cls.key})`);
  }
  {
    // reverse: classifier catch already sent, manual result skipped
    const road = baseRoad();
    const at = new Date(T0 + 7 * 60000).toISOString();
    const catchRow = { title: "Booster caught", body: "Booster 22 was caught at the tower.", at, sent_at: at, verdict: "sent" };
    catchRow.key = policy.classify(catchRow, { vehicles: road.vehicles, now: T0 + 7 * 60000 }).key;
    const { row } = await send(road, { key: "booster_result", outcome: "caught", now: nowFn(T0 + 8 * 60000), history: [...liftoffHist(), catchRow] });
    check(row.verdict !== "dry_run" && row.verdict !== "sent", `manual result skipped after classifier catch (${row.verdict})`);
  }

  // ── 7. rollover to F16 clears F15 state, keeps template ──
  {
    const src = baseRoad(15).mission_alerts;
    src.abort = { booster_soon: true };
    src.dispatched = { booster_soon: LIFTOFF };
    src.overrides = { booster_soon: { title: "custom" } };
    const next = MA.rollover(src, 16);
    check(next.flight === 16 && next.liftoff_actual == null && Object.keys(next.abort).length === 0 && Object.keys(next.dispatched).length === 0 && Object.keys(next.overrides).length === 0, "rollover clears F15 liftoff, abort, dispatched, overrides");
    check(next.events.every((e) => !e.t_plus) && next.events.map((e) => e.key).join(",") === "booster_soon,booster_result,deorbit_soon,ship_result", "rollover clears timeline, keeps event keys");
    const soon = next.events.find((e) => e.key === "booster_soon");
    check(soon.title === "🎯 Booster catch in 5 min" && soon.body === "Watch live", "rollover keeps default scheduled titles/bodies");
    check(MA.dueScheduled(next, T0, {}).length === 0, "rolled-over F16 with no timeline ⇒ no scheduled alerts");
  }
  {
    const road = baseRoad(15);
    const current = { n: 16, status: "tbc", date: "2026-12-01T00:00:00.000Z" };
    // shipalerts 14 Nov: the rollover is held for 30 h after liftoff (ship still flying), then happens.
    const held = await MA.syncFromChecker({ road, current, now: T0 + 3 * 3600000, dispatch: async () => { throw new Error("must not dispatch on rollover"); }, writeRoad: () => {} });
    check(road.mission_alerts.flight === 15 && held.dispatched.length === 0 && road.mission_alerts.events.some((e) => e.t_plus), "checker hook holds the F15 → F16 rollover within 30 h of liftoff (timeline kept)");
    const res = await MA.syncFromChecker({ road, current, now: T0 + 31 * 3600000, dispatch: async () => { throw new Error("must not dispatch on rollover"); }, writeRoad: () => {} });
    check(road.mission_alerts.flight === 16 && res.dispatched.length === 0 && !road.mission_alerts.events.some((e) => e.t_plus), "checker hook rolls F15 → F16 and does not dispatch without a timeline");
  }

  // ── 8. missing timeline ⇒ no scheduled (auto) alerts; a hand-send still goes out ──
  {
    const alerts = MA.emptyAlerts(15);
    alerts.liftoff_actual = LIFTOFF;
    check(MA.dueScheduled(alerts, T0 + 95000, {}).length === 0, "liftoff known but no t_plus ⇒ no scheduled alerts (never guess)");
    const road = baseRoad();
    delete road.mission_alerts.events.find((e) => e.key === "booster_soon").t_plus;
    const { row } = await send(road, { key: "booster_soon", now: nowFn(T0 + 95000) });
    check(row.verdict === "dry_run", `hand-send without t_plus still sends (${row.verdict})`);
  }

  // ── 9. dry_run sends nothing (FCM never called) ──
  check(!fcm.includes("send") && !fcm.includes("initializeApp"), `dry_run / stub: FCM send count ${fcm.filter((x) => x === "send").length}, firebase-admin loads ${fcm.filter((x) => x === "initializeApp").length}`);

  // ── 10. generic for another flight number ──
  {
    const road = baseRoad(16);
    road.mission_alerts.flight = 16;
    road.mission_alerts.liftoff_actual = LIFTOFF;
    const { row } = await send(road, { key: "booster_soon", now: nowFn(T0 + 95000) });
    check(row.verdict === "dry_run" && row.title === "🎯 Booster catch in 5 min" && row.alert_key === "16|booster_soon", `Flight 16 booster_soon works (${row.verdict}, ${row.alert_key})`);
    const { row: r2 } = await send(road, { key: "ship_result", outcome: "splashed", now: nowFn(T0 + 23 * 3600000), history: liftoffHist() });
    check(r2.verdict === "dry_run" && r2.title === "🌊 Ship splashed down" && r2.body === "Flight 16", `Flight 16 ship splashdown works (${r2.verdict}, body "${r2.body}")`);
  }

  // ── 11. unknown / missing data: send nothing, don't crash ──
  {
    const cases = [];
    cases.push((await send(baseRoad(), { key: "not_a_real_key", now: nowFn(T0) })).row);
    const noAlerts = baseRoad(); delete noAlerts.mission_alerts;
    cases.push((await send(noAlerts, { key: "booster_soon", now: nowFn(T0 + 95000) })).row);
    cases.push((await send(baseRoad(), { key: "booster_result", now: nowFn(T0 + 7 * 60000), history: liftoffHist() })).row); // missing outcome
    cases.push((await send(baseRoad(), { key: "booster_result", outcome: "exploded", now: nowFn(T0 + 7 * 60000), history: liftoffHist() })).row);
    cases.push((await send(null, { key: "booster_soon", now: nowFn(T0) })).row);
    for (const row of cases) {
      check(row && /^skipped:/.test(row.verdict) && row.verdict !== "sent" && row.verdict !== "dry_run", `missing/unknown does not crash, sends nothing (${row && row.verdict})`);
    }
  }

  // ── 12. booster_soon too late (>T+5) is skipped; hook also skips ──
  {
    const road = baseRoad();
    const { row } = await send(road, { key: "booster_soon", now: nowFn(T0 + 6 * 60000) });
    check(/^skipped: booster_soon too late/.test(row.verdict), `booster_soon after T+5 skipped (${row.verdict})`);
    const dispatches = [];
    const res = await MA.syncFromChecker({ road: baseRoad(), current: { n: 15, status: "inflight", date: LIFTOFF, mission_alerts_dispatched: {} }, now: T0 + 6 * 60000, dispatch: async (p) => dispatches.push(p), writeRoad: () => {} });
    check(!res.dispatched.includes("booster_soon") && dispatches.length === 0, "hook does not dispatch booster_soon after T+5");
  }

  // ── 13. manual override wins; LL2 does not overwrite a manual liftoff ──
  {
    const road = baseRoad();
    road.mission_alerts.overrides.booster_soon = { title: "🎯 Catch upcoming", body: "Tune in" };
    const { row } = await send(road, { key: "booster_soon", now: nowFn(T0 + 95000) });
    check(row.verdict === "dry_run" && row.title === "🎯 Catch upcoming" && row.body === "Tune in", `manual title/body override wins (${row.title})`);
    // NARROWED (preview full-app, Phase 8, Tusk): a manual liftoff is never overwritten on Go / before In Flight / Hold / TBD,
    // and is kept when In Flight agrees within 2 min. Only In Flight more than 2 min off replaces it (next block).
    for (const [st, dMs] of [["confirmed", 40 * 60000], ["confirmed", -10 * 60000], ["hold", 40 * 60000], ["tbc", 40 * 60000], ["net", 40 * 60000], ["inflight", 60000], ["inflight", 120000], ["inflight", -110000]]) {
      const manual = baseRoad();
      manual.mission_alerts.liftoff_actual = LIFTOFF;
      manual.mission_alerts.liftoff_source = "manual";
      await MA.syncFromChecker({
        road: manual,
        current: { n: 15, status: st, date: new Date(Date.parse(LIFTOFF) + dMs).toISOString() },
        now: Date.parse(LIFTOFF) + 40 * 60000 + 95000,
        dispatch: async () => {},
        writeRoad: () => {},
      });
      check(manual.mission_alerts.liftoff_actual === LIFTOFF && manual.mission_alerts.liftoff_source === "manual", `manual liftoff is not overwritten by LL2 ${st} ${Math.round(dMs / 1000)} s off`);
    }
    // In Flight more than 2 min off a stale manual T-0 → replaced by the Launch Library In Flight NET (preview full-app, Phase 8)
    const stale = baseRoad();
    stale.mission_alerts.liftoff_actual = LIFTOFF;
    stale.mission_alerts.liftoff_source = "manual";
    const inflightAt = new Date(Date.parse(LIFTOFF) + 40 * 60000).toISOString();
    await MA.syncFromChecker({ road: stale, current: { n: 15, status: "inflight", date: inflightAt }, now: Date.parse(inflightAt) + 95000, dispatch: async () => {}, writeRoad: () => {} });
    check(stale.mission_alerts.liftoff_actual === inflightAt && stale.mission_alerts.liftoff_source === "ll2" && stale.mission_alerts.liftoff_replaced && stale.mission_alerts.liftoff_replaced.manual === LIFTOFF, `stale manual liftoff (40 min off) is replaced by the LL2 In Flight NET (${stale.mission_alerts.liftoff_actual})`);
  }

  // ── 14. dispatch request shape: ref main, inputs match mission-alert.yml, stubbed fetch ──
  {
    const calls = [];
    const fetchFn = async (url, opts) => { calls.push({ url, ...(opts || {}) }); return { status: 204 }; };
    const sendAt = "2026-11-13T22:46:35.000Z";
    const res = await MA.dispatchMissionAlert(
      { key: "booster_soon", send_at: sendAt },
      { repo: "8costinha8/starship-tracker", token: "test-token", fetchFn }
    );
    const wantUrl = "https://api.github.com/repos/8costinha8/starship-tracker/actions/workflows/mission-alert.yml/dispatches";
    check(res.ok && res.status === 204 && calls.length === 1, `dispatch once, HTTP 204 (${res.status}, ${calls.length} call(s))`);
    check(calls[0].url === wantUrl && calls[0].method === "POST", `POST ${wantUrl}`);
    const body = JSON.parse(calls[0].body);
    check(body.ref === "main", `dispatch ref is main (${body.ref})`);
    check(body.inputs.key === "booster_soon" && body.inputs.send_at === sendAt && body.inputs.dry_run === "false" && body.inputs.outcome === undefined, `inputs match mission-alert.yml (key, send_at, dry_run=false, no outcome)`);
    calls.length = 0;
    const res2 = await MA.dispatchMissionAlert(
      { key: "ship_result", outcome: "caught", dry_run: true },
      { repo: "8costinha8/starship-tracker", token: "test-token", fetchFn }
    );
    const body2 = JSON.parse(calls[0].body);
    check(res2.ok && body2.ref === "main" && body2.inputs.key === "ship_result" && body2.inputs.outcome === "caught" && body2.inputs.dry_run === "true" && body2.inputs.send_at === undefined, "result dispatch: outcome + dry_run inputs, no send_at");
  }

  // ── 15. B2 hand-send: no send_at sends immediately, even without liftoff_actual ──
  {
    const road = baseRoad();
    road.mission_alerts.liftoff_actual = null;
    road.mission_alerts.liftoff_source = null;
    const a = await send(road, { key: "booster_soon", now: nowFn(T0) });
    check(a.row.verdict === "dry_run" && a.row.title === "🎯 Booster catch in 5 min", `no send_at and no liftoff: booster_soon sends once (${a.row.verdict})`);
    const b = await send(road, { key: "booster_soon", now: nowFn(T0), history: a.rows });
    check(/^silent: duplicate/.test(b.row.verdict), `no send_at and no liftoff: rerun is silent (${b.row.verdict})`);
    const d = baseRoad();
    d.mission_alerts.liftoff_actual = null;
    d.mission_alerts.liftoff_source = null;
    const c = await send(d, { key: "deorbit_soon", now: nowFn(T0) });
    check(c.row.verdict === "dry_run" && c.row.title === "⏱️ Deorbit in 5 min", `no send_at and no liftoff: deorbit_soon sends once (${c.row.verdict})`);
  }
  {
    // liftoff known and past T+5: skip (hand-send and send_at)
    const road = baseRoad();
    const { row } = await send(road, { key: "booster_soon", now: nowFn(T0 + 6 * 60000) });
    check(/^skipped: booster_soon too late/.test(row.verdict), `liftoff known and past T+5: hand-send skipped (${row.verdict})`);
    const { row: r2 } = await send(road, { key: "booster_soon", send_at: new Date(T0 + 6 * 60000).toISOString(), now: nowFn(T0 + 6 * 60000) });
    check(/^skipped: booster_soon too late/.test(r2.verdict), `liftoff known and past T+5: send_at skipped (${r2.verdict})`);
  }

  // ── 16. B1 main-style file wiring: road.json + notifications.json on disk ──
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catch-main-"));
    const roadPath = path.join(dir, "road.json");
    const logPath = path.join(dir, "notifications.json");
    const writeRoad = (r) => fs.writeFileSync(roadPath, JSON.stringify(r, null, 2) + "\n");
    const writeLog = (pushes) => fs.writeFileSync(logPath, JSON.stringify({ pushes }, null, 2) + "\n");
    const runMainStyle = (opts) => MA.sendMissionAlert({
      dry_run: true, save: false, send: fcmSend, sleep: opts.sleep || noSleep,
      log: () => {}, now: opts.now || nowFn(T0 + 95000),
      roadPath, logPath,
      history: ps.readLog(logPath).pushes,
      key: opts.key, outcome: opts.outcome, send_at: opts.send_at,
      refreshRoad: opts.refreshRoad,
    });

    // prior sent row for the same flight|key ⇒ silent
    writeRoad(baseRoad());
    const priorAt = new Date(T0 + 95000).toISOString();
    writeLog([{ title: "🎯 Booster catch in 5 min", body: "Watch live", at: priorAt, sent_at: priorAt, verdict: "sent", key: "15|booster_soon", alert_key: "15|booster_soon" }]);
    const r1 = await runMainStyle({ key: "booster_soon" });
    check(/^silent:/.test(r1.verdict) && r1.verdict !== "dry_run" && r1.verdict !== "sent", `main-style: prior flight|key is silent (${r1.verdict})`);

    // classifier catch row ⇒ manual booster_result / ship_result silent
    const catchAt = new Date(T0 + 7 * 60000).toISOString();
    const boosterCatch = { title: "Booster caught", body: "Booster 22 was caught at the tower.", at: catchAt, sent_at: catchAt, verdict: "sent" };
    boosterCatch.key = policy.classify(boosterCatch, { vehicles: ["B22", "S42"], now: T0 + 7 * 60000 }).key;
    writeRoad(baseRoad());
    writeLog([...liftoffHist(), boosterCatch]);
    const r2 = await runMainStyle({ key: "booster_result", outcome: "caught", now: nowFn(T0 + 8 * 60000) });
    check(/^silent:/.test(r2.verdict) && /catch/.test(r2.verdict + (r2.key || "")), `main-style: classifier booster catch silences booster_result (${r2.verdict}, ${r2.key})`);

    const shipAt = new Date(T0 + 23 * 3600000).toISOString();
    const shipCatch = { title: "Ship caught", body: "Ship 42 was caught at the tower.", at: shipAt, sent_at: shipAt, verdict: "sent" };
    shipCatch.key = policy.classify(shipCatch, { vehicles: ["B22", "S42"], now: T0 + 23 * 3600000 }).key;
    writeRoad(baseRoad());
    writeLog([...liftoffHist(), shipCatch]);
    const r3 = await runMainStyle({ key: "ship_result", outcome: "caught", now: nowFn(T0 + 23 * 3600000 + 60000) });
    check(/^silent:/.test(r3.verdict) && /catch/.test(r3.verdict + (r3.key || "")), `main-style: classifier ship catch silences ship_result (${r3.verdict}, ${r3.key})`);

    // after send_at sleep, history is re-read from the refreshed notifications.json
    writeRoad(baseRoad());
    writeLog([]);
    const lateLog = [{ title: "🎯 Booster catch in 5 min", body: "Watch live", at: priorAt, sent_at: priorAt, verdict: "sent", key: "15|booster_soon", alert_key: "15|booster_soon" }];
    const r4 = await runMainStyle({
      key: "booster_soon",
      send_at: new Date(T0 + 95000).toISOString(),
      now: nowFn(T0 + 95000 - 1000),
      sleep: async () => {},
      refreshRoad: async () => { writeLog(lateLog); return JSON.parse(fs.readFileSync(roadPath, "utf8")); },
    });
    check(/^silent:/.test(r4.verdict), `main-style: after send_at refresh, prior log row is silent (${r4.verdict})`);
  }

  // ── 17. B3: ship_result lost at T+22h still pushes inside the quiet window ──
  {
    const tPlus = T0 + 22.5 * 3600000;
    const deorbitAt = new Date(tPlus - 30 * 60000).toISOString();
    const history = [
      ...liftoffHist(),
      { title: "⏱️ Deorbit in 5 min", body: "Watch live", at: deorbitAt, sent_at: deorbitAt, verdict: "sent", key: "15|deorbit_soon", alert_key: "15|deorbit_soon" },
    ];
    const road = baseRoad();
    const a = await send(road, { key: "ship_result", outcome: "lost", now: nowFn(tPlus), history, loss_at: new Date(tPlus).toISOString() }); // 0003: real loss time
    check(a.row.verdict === "dry_run" && a.row.title === "❌ Ship lost in reentry" && a.row.body === "Flight 15", `ship_result lost at T+22h sends once inside the quiet window (${a.row.verdict})`);
    const b = await send(road, { key: "ship_result", outcome: "lost", now: nowFn(tPlus + 1000), history: [...history, ...a.rows] });
    check(/^silent:/.test(b.row.verdict) && /duplicate|already on the card/.test(b.row.verdict), `duplicate ship_result lost stays silent (${b.row.verdict})`);
    const sent = [a.row, b.row].filter((r) => r.verdict === "dry_run" || r.verdict === "sent");
    check(sent.length === 1, `duplicate ship_result still gives only 1 push (${sent.length})`);

    const catchAt = new Date(tPlus).toISOString();
    const shipCatch = { title: "Ship caught", body: "Ship 42 was caught at the tower.", at: catchAt, sent_at: catchAt, verdict: "sent" };
    shipCatch.key = policy.classify(shipCatch, { vehicles: ["B22", "S42"], now: tPlus }).key;
    const c = await send(baseRoad(), { key: "ship_result", outcome: "caught", now: nowFn(tPlus + 60000), history: [...history, shipCatch] });
    check(/^silent:/.test(c.row.verdict) && /duplicate|already on the card|catch/.test(c.row.verdict + (c.row.key || "")), `classifier catch then manual ship_result stays silent (${c.row.verdict})`);
  }

  check(!fcm.includes("send") && blocked.length === 0 && !(globalThis.__GITBLOCK || []).length, `zero real side effects (FCM ${fcm.length}, fetch ${blocked.length}, git ${(globalThis.__GITBLOCK || []).length})`);

  console.log(failed ? `\n❌ ${failed} check(s) failed` : "\n✅ All checks passed. (Offline — dry_run on, FCM stubbed, nothing real was sent.)");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

function parseT(s) {
  const m = s.match(/^(\d+):(\d+):(\d+)$/);
  return ((Number(m[1]) * 3600) + (Number(m[2]) * 60) + Number(m[3])) * 1000;
}
