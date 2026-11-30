/* Mission catch / deorbit alerts (generic for every flight; Flight 15 is the first target).
   Data lives in road.json mission_alerts. This script sends one alert (workflow_dispatch)
   and also exports the flight-checker dispatch hook (syncFromChecker).
   Does not change push-policy classify(), existing push types, or monitor cadence.
     node scripts/mission-alert.js          (CI: env ALERT_KEY, ALERT_OUTCOME, SEND_AT, DRY_RUN)
   Offline tests: node scripts/test-catch-alerts.js, node scripts/test-shipalerts.js
   Ship alerts (2026-11-14): modes auto / watch / now, a one-send claim tag, a confirming
   source for result keys, and a dry-run payload preview. See runFromEnv().
*/
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const ps = require("./push-sync.js");

const ROOT = path.join(__dirname, "..");
const KEYS = ["booster_soon", "booster_result", "deorbit_soon", "ship_result"];
const SCHEDULED = new Set(["booster_soon", "deorbit_soon"]);
const RESULT_KEYS = new Set(["booster_result", "ship_result"]);
const DISPATCH_WINDOW_MS = 30 * 60 * 1000;
const BOOSTER_SOON_LATE_MS = 5 * 60 * 1000;
const MAX_SLEEP_MS = 6 * 60 * 60 * 1000;
const TICK_MS = 30 * 1000;              // watch: re-read road.json from main at least every 30 s
const WATCH_AHEAD_MS = 100 * 60 * 1000; // watch without send_at: only stay up if the target is within 100 min
const WATCH_MAX_MS = 85 * 60 * 1000;    // watch: give up after 85 min (job timeout is 90)
const DEORBIT_STALE_MS = 5 * 60 * 1000;
const OUTCOME_ALIAS = { splashdown: "splashed", splash: "splashed", catch: "caught" };
const SCHEDULED_TEXT = {
  booster_soon: { title: "🎯 Booster catch in 5 min", body: "Watch live" },
  deorbit_soon: { title: "⏱️ Deorbit in 5 min", body: "Watch live" },
};
const RESULT_TEXT = {
  booster_result: {
    caught: { title: "✅ Booster caught!" },
    lost: { title: "❌ Booster lost" },
    splashed: { title: "🌊 Booster splashed down" },
  },
  ship_result: {
    caught: { title: "✅ Ship caught!" },
    lost: { title: "❌ Ship lost in reentry" },
    splashed: { title: "🌊 Ship splashed down" },
  },
};
const DEFAULT_TEMPLATE = [
  { key: "booster_soon", title: SCHEDULED_TEXT.booster_soon.title, body: SCHEDULED_TEXT.booster_soon.body },
  { key: "booster_result" },
  { key: "deorbit_soon", title: SCHEDULED_TEXT.deorbit_soon.title, body: SCHEDULED_TEXT.deorbit_soon.body },
  { key: "ship_result" },
];

function parseTPlus(s) {
  const m = String(s || "").trim().match(/^(\d+):([0-5]\d):([0-5]\d)$/);
  if (!m) return null;
  return ((Number(m[1]) * 3600) + (Number(m[2]) * 60) + Number(m[3])) * 1000;
}
function alertAt(liftoffIso, tPlus) {
  const lo = Date.parse(liftoffIso), ms = parseTPlus(tPlus);
  if (!Number.isFinite(lo) || ms == null) return null;
  return new Date(lo + ms);
}
function isManualLiftoff(alerts) {
  if (!alerts) return false;
  if (alerts.liftoff_source === "manual") return true;
  const ov = alerts.overrides || {};
  return !!(ov.liftoff_actual || ov.liftoff_source === "manual");
}
function resolveLiftoff(alerts) {
  if (!alerts) return null;
  const ov = alerts.overrides || {};
  const iso = ov.liftoff_actual || alerts.liftoff_actual;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
function templateOf(alerts) {
  const t = alerts && Array.isArray(alerts.template) && alerts.template.length ? alerts.template : DEFAULT_TEMPLATE;
  return t.map((e) => ({ ...e }));
}
function resolvedEvent(alerts, key) {
  const tmpl = templateOf(alerts).find((e) => e.key === key) || {};
  const ev = ((alerts && alerts.events) || []).find((e) => e.key === key) || {};
  const ov = (alerts && alerts.overrides && alerts.overrides[key]) || {};
  return { ...tmpl, ...ev, ...ov, key };
}
function isAborted(alerts, key) {
  if (!alerts || !key) return false;
  if (alerts.abort && alerts.abort[key] === true) return true;
  const ov = (alerts.overrides && alerts.overrides[key]) || {};
  return ov.skip === true || ov.abort === true;
}
// PREVIEW (full-app) scrub-cancel: a scheduled pre-event warning (booster_soon / deorbit_soon) is skipped when the live
// Launch Library status for THIS flight says it has not lifted off at the T-0 the timeline uses: a Hold, a scrub back to
// TBD / TBC, or Go with T-0 slipped later (a recycle). No road.json edit needed. Lifted off (In Flight / Success / Failure /
// Partial Failure) never vetoes; Go at the same T-0 (Launch Library can lag liftoff by a few minutes) never vetoes; no live
// data → no veto (unchanged behaviour). live = { n, status (LL2 abbrev or the checker's mapped status), date (LL2 net) }.
const LIVE_SLIP_MS = 2 * 60 * 1000;
const LIVE_STATUS = { "Go": "confirmed", "TBC": "net", "TBD": "tbc", "Hold": "hold", "In Flight": "inflight", "Deployed": "inflight", "Success": "done", "Failure": "done", "Partial Failure": "done" };
// PREVIEW (full-app) hold-reschedule (Tusk, on f8dd7b8): a slip no longer just cancels. liveTiming returns
//   { hold: reason }            Hold / TBD / TBC: do not fire now (the watcher keeps waiting; still a hold at the end → skipped)
//   { liftoff: iso, reason }    Go or In Flight with a Launch Library NET more than 2 min from the timeline's T-0 (incl. a
//                                hand-entered T-0 nobody edited): re-time the warning from the Launch Library NET
//   null                        no live data / another flight / same T-0 (Launch Library lag) / lifted at the same T-0: timeline as is
// road.json (and a manual T-0) is never rewritten here; only the send time moves.
function liveTiming(alerts, live, key) {
  if (!alerts || !live || !SCHEDULED.has(key)) return null;
  if (Number.isInteger(live.n) && Number.isInteger(alerts.flight) && live.n !== alerts.flight) return null; // another flight's record
  const st = LIVE_STATUS[live.status] || String(live.status || "").toLowerCase();
  if (!st) return null;
  if (st === "hold") { const hn = Date.parse(live.date || ""); return { hold: `Launch Library shows a hold for Flight ${alerts.flight}`, net: Number.isFinite(hn) ? hn : null }; }
  if (st === "tbc" || st === "net") return { hold: `Launch Library shows Flight ${alerts.flight} as ${live.status} (scrubbed / no launch time)` };
  // W3 (wet dress, 30 Nov): a flight Launch Library (or the checker's own read) already calls a Failure is over: no "in 5 min"
  // warning for any stage of it. No hand-set abort flag needed.
  if (live.status === "Failure" || live.outcome === "failure") return { over: `Launch Library shows Flight ${alerts.flight} as Failure (flight over)` };
  if (st !== "confirmed" && st !== "inflight" && st !== "done") return null;
  const lo = Date.parse(resolveLiftoff(alerts) || ""), net = Date.parse(live.date || "");
  // Phase 9 (Tusk): only a LATER Launch Library NET re-times (a slip / hold). An earlier NET is Launch Library lagging behind a
  // hand-entered T-0 and never pulls the warning earlier.
  if (Number.isFinite(lo) && Number.isFinite(net) && net - lo > LIVE_SLIP_MS) {
    return { liftoff: new Date(net).toISOString(), reason: `re-timed from Launch Library NET ${new Date(net).toISOString()} (${live.status}; timeline T-0 was ${new Date(lo).toISOString()})` };
  }
  return null;
}
function liveVeto(alerts, live, key) { const d = liveTiming(alerts, live, key); return d && (d.hold || d.over) ? (d.hold || d.over) : null; } // hold / scrub / Failure (W3)
// W3 (wet dress, 30 Nov): a scheduled warning is for a stage that is still flying. booster_soon is the booster's, deorbit_soon the
// ship's. When that stage already has a result for this flight (a confirmed mission line naming its vehicle: caught / splashed
// down / lost / RUD…, a manual hero result line, or a sent booster_result / ship_result alert), the warning is moot: cancel it.
// Generic for every flight and vehicle; no hand-set abort flag needed. Returns the reason, or null.
const STAGE_OF_KEY = { booster_soon: "booster", deorbit_soon: "ship" };
function stageOver(road, flight, key, history = []) {
  const stage = STAGE_OF_KEY[key];
  if (!stage || !road || !Number.isInteger(flight)) return null;
  const rk = stage === "booster" ? "booster_result" : "ship_result";
  if (priorOwn(history, flight, rk)) return `the ${stage} result alert for Flight ${flight} was already sent`;
  const pick = (o) => (o && (o[flight] || o[String(flight)])) || [];
  const hero = pick(road.hero_lines).find((o) => o && o.kind === "result" && o.stage === stage);
  if (hero) return `Flight ${flight}'s ${stage} already has a result ("${hero.line || hero.clause || "result"}")`;
  if (Number.isInteger(road.flight) && road.flight !== flight) return null; // another flight's vehicles: never match this one's lines
  const pp = require("./push-policy.js");
  const u = pick(road.mission_updates).find((x) => { const r = x && pp.stageOutcome(x.line, road.vehicles || []); return r && r.stage === stage; });
  return u ? `Flight ${flight}'s ${stage} already has a result ("${u.line}")` : null;
}
// Item 7 (wet dress, 30 Nov): "🚀 Liftoff!" must never arrive after an in-flight warning. The checker sends it at its first run
// that sees In Flight (every 15 min), but booster_soon is due at T+1:35. So the first scheduled warning that actually sends for a
// flight sends the same "🚀 Liftoff!" push first, unless one is already in the push log; the checker's own later liftoff push is
// then a duplicate (same push-policy key F<n>|launch|<day>) and stays silent. One send across runs: claim "<flight>|liftoff".
// Only inside LIFTOFF_FIRST_MS of the flight's liftoff (the checker's 15-min cadence + cron lag): later than that the checker has
// had its run, and a late "Liftoff!" (e.g. with a T+21h deorbit warning) would be wrong news.
const LIFTOFF_FIRST_MS = 30 * 60 * 1000;
const LIFTOFF_TEXT = (flight) => ({ title: "🚀 Liftoff!", body: `Flight ${flight} is in the air · Watch now` });
function liftoffLogged(history, flight) {
  const t = LIFTOFF_TEXT(flight);
  return (history || []).find((r) => r && !r.retracted && r.title === t.title && r.body === t.body && (r.verdict === "sent" || r.verdict === "dry_run" || r.dedupe_only === true));
}
async function liftoffFirst({ flight, road, history, logRows, dry_run, opts, now, log, send, liftoff }) {
  const lo = Date.parse(liftoff || "");
  if (!Number.isFinite(lo) || now() < lo || now() - lo > LIFTOFF_FIRST_MS) return null;
  if (liftoffLogged(history, flight)) return null;
  if (!dry_run && opts.claim) {
    let c; try { c = await opts.claim(flight, "liftoff"); } catch (e) { c = { ok: false, error: true }; }
    if (!c || c.ok !== true) { log(`mission-alert: liftoff push for Flight ${flight} not sent here (claim ${c && c.error ? "failed" : "taken"})`); return null; }
  }
  const at = new Date(now()).toISOString(), txt = LIFTOFF_TEXT(flight);
  const n = ps.addFeedItem(road, { ...txt, at, kind: "flight", flight });
  const row = await ps.sendPush(n, { road, send, save: dry_run ? false : (opts.save !== false), logRows, history, shadow: false, policy: false, log, now });
  row.key = require("./push-policy.js").classify(n, { vehicles: road.vehicles || [], flight }).key;
  row.alert_key = ownKey(flight, "liftoff");
  if (dry_run && row.verdict === "not sent (test mode)") { row.verdict = "dry_run"; row.dedupe_only = true; }
  log(`mission-alert: 🚀 Liftoff! for Flight ${flight} sent before the warning (${row.verdict})`);
  return row;
}
// A slow Launch Library must not delay the warning: give up after LIVE_TIMEOUT_MS and use the timeline as is.
const LIVE_TIMEOUT_MS = 5000;
// During a hold, re-read Launch Library every 3 min, or sooner at the warning time a revised hold NET implies. Launch Library's
// free tier is 15 calls / hour, shared with the 15-min checker, so a 1-min poll would be rate-limited (429 → no data) in a long hold.
const LIVE_HOLD_POLL_MS = 3 * 60 * 1000;
function withTimeout(p, ms = LIVE_TIMEOUT_MS) {
  let timer;
  return Promise.race([Promise.resolve(p).catch(() => null), new Promise((r) => { timer = setTimeout(() => r({ timedOut: true }), ms); })]).finally(() => clearTimeout(timer));
}
function resultText(key, outcome, flight) {
  const table = RESULT_TEXT[key];
  if (!table || !outcome) return null;
  const hit = table[String(outcome).toLowerCase()];
  if (!hit || !hit.title) return null;
  const body = Number.isInteger(flight) ? `Flight ${flight}` : null;
  if (!body) return null;
  return { title: hit.title, body };
}
// Item 6 (wet dress, 30 Nov): "❌ Ship lost" names the flight phase it happened in instead of always "in reentry".
// General rule, any flight:
//   loss time = an explicit loss time (opts.loss_at / env LOSS_AT), else the earliest confirmed ship-loss mission line of this
//   flight (its own phase words win: ascent / launch → ascent; coast / in space / orbit → space; reentry / descent / landing
//   burn / flip / splashdown → reentry; otherwise its post time). No real loss time → no phase (the send time is never used).
//   phase from the time vs the RECORDED liftoff (resolveLiftoff: manual T-0 or Launch Library In Flight, 2b1f93a rule):
//     before liftoff + ascent end (events ship_seco t_plus, default T+00:09:00) → ascent
//     before the deorbit burn (deorbit_soon time + 5 min; the warning is "in 5 min") → in space
//     at / after the deorbit burn → reentry
//   unknown liftoff, or past ascent with no deorbit timeline → a plain "❌ Ship lost" (no phase is ever guessed).
const SHIP_LOST_TITLE = { ascent: "❌ Ship lost on ascent", space: "❌ Ship lost in space", reentry: "❌ Ship lost in reentry", unknown: "❌ Ship lost" };
const ASCENT_END_DEFAULT = "00:09:00";
const PHASE_WORDS = [["reentry", /\b(re-?entry|re-?entering|descent|landing burn|flip|splash ?down|deorbit\w*|heat ?shield)\b/i], ["ascent", /\b(ascent|ascending|launch|liftoff|lift-off|climb\w*|max ?q|staging|hot[- ]?stag\w*|before (?:engine )?cutoff|before SECO)\b/i], ["space", /\b(coast\w*|in space|in orbit|orbit\w*|after (?:engine )?cutoff|after SECO|payload|pez)\b/i]]; // reentry words first: "lost on descent after launch" is a reentry loss
function shipLossPhase(alerts, { road = null, flight = null, lossAt = null, nowMs = Date.now() } = {}) {
  let t = Date.parse(lossAt || "");
  if (!Number.isFinite(t) && road && Number.isInteger(flight) && (!Number.isInteger(road.flight) || road.flight === flight)) {
    const pp = require("./push-policy.js");
    const lines = (((road.mission_updates || {})[flight]) || []).filter((u) => u && u.line && /\b(?:was lost|lost|exploded|broke up|destroyed|did not survive|RUD|rapid unscheduled disassembly)\b/i.test(u.line))
      .filter((u) => { const r = pp.stageOutcome(u.line, road.vehicles || []); return r && r.stage === "ship"; })
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (lines[0]) {
      const w = PHASE_WORDS.find(([, re]) => re.test(lines[0].line));
      if (w) return w[0];
      t = Date.parse(lines[0].at);
    }
  }
  // 0003 fail-safe: no real loss time (no loss_at / LOSS_AT, no timestamped loss line) → never guess the phase from the send or
  // dispatch time (a manual dispatch sent late after an ascent loss would read "in space"): plain "❌ Ship lost".
  if (!Number.isFinite(t)) return "unknown";
  const lo = Date.parse(resolveLiftoff(alerts) || "");
  if (!Number.isFinite(lo) || t < lo) return "unknown";
  const asc = alertAt(new Date(lo).toISOString(), resolvedEvent(alerts, "ship_seco").t_plus || ASCENT_END_DEFAULT);
  if (asc && t < asc.getTime()) return "ascent";
  const dw = timelineAt(alerts, "deorbit_soon");
  if (dw == null) return "unknown";
  return t < dw + 5 * 60 * 1000 ? "space" : "reentry";
}
function copyFor(alerts, key, outcome, flight, ctx = null) {
  if (key === "ship_result" && normOutcome(outcome) === "lost" && ctx) { // item 6
    const base = resultText(key, outcome, flight ?? flightOf(alerts));
    return base && { ...base, title: SHIP_LOST_TITLE[shipLossPhase(alerts, ctx)] };
  }
  if (RESULT_KEYS.has(key)) return resultText(key, outcome, flight ?? flightOf(alerts));
  const ev = resolvedEvent(alerts, key);
  const fallback = SCHEDULED_TEXT[key] || {};
  const title = ev.title || fallback.title;
  const body = ev.body || fallback.body;
  return title && body ? { title, body } : null;
}
// Send time from the live timeline (liftoff + t_plus, overrides win). null if unknown.
function timelineAt(alerts, key) {
  const liftoff = resolveLiftoff(alerts);
  if (!liftoff) return null;
  const at = alertAt(liftoff, resolvedEvent(alerts, key).t_plus);
  return at ? at.getTime() : null;
}
function normOutcome(o) {
  const v = String(o || "").trim().toLowerCase();
  return OUTCOME_ALIAS[v] || v;
}
// A result push needs a Tier 1 source (sources.js): a Tier 1 X account (not predictOnly) or a Tier 1 site.
function confirmSource(url) {
  const u = String(url || "").trim();
  if (!u) return { ok: false, reason: "no source_url" };
  let p;
  try { p = new URL(u); } catch { return { ok: false, reason: "source_url is not a URL" }; }
  if (p.protocol !== "https:") return { ok: false, reason: "source_url must be https" };
  const host = p.hostname.toLowerCase().replace(/^www\./, "");
  const SRC = require("./sources.js");
  if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    const m = p.pathname.match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/);
    if (!m) return { ok: false, reason: "X link is not a post" };
    const a = SRC.byHandle(m[1]);
    if (!a || a.tier !== 1 || a.predictOnly) return { ok: false, reason: `@${m[1]} is not a Tier 1 source` };
    return { ok: true, who: `@${a.handle}` };
  }
  const site = (SRC.TIER1_SITES || []).find((d) => host === d || host.endsWith("." + d));
  if (site) return { ok: true, who: site };
  return { ok: false, reason: `${host} is not a Tier 1 source` };
}
function normMode(mode, send_at) {
  const m = String(mode || "auto").trim().toLowerCase();
  if (m === "now" || m === "watch") return m;
  return send_at ? "watch" : "now"; // auto: legacy behaviour (send_at ⇒ wait for it, else send now)
}

// Wait until a scheduled alert is due. Follows the live timeline (re-read every tick), so an
// earlier (or later) t_plus / liftoff override moves the send; send_at is the fallback when the
// timeline is unknown. Stops early when another run has already sent it.
async function waitUntilDue({ key, flight = null, send_at, road, refresh, now, sleep, sentElsewhere, tickMs = TICK_MS, maxMs = WATCH_MAX_MS, aheadMs = WATCH_AHEAD_MS, log = () => {}, live = null, holdPollMs = LIVE_HOLD_POLL_MS }) {
  const fixed = send_at ? Date.parse(send_at) : null;
  if (send_at && !Number.isFinite(fixed)) return { skip: "send_at is not a real time" };
  let t = now();
  const start = t;
  if (fixed != null && fixed - t > MAX_SLEEP_MS) return { skip: "send_at is more than 6h away" };
  let fresh = false;
  if (!road && refresh) { road = await refresh(); fresh = true; }
  let lastTarget = null;
  let kept = null, keptNote = false; // this flight's alerts, kept if road.json rolls over mid-watch
  let liveD = null, liveAt = -Infinity; // PREVIEW: last Launch Library decision (liveTiming) and when it was read
  for (;;) {
    let alerts = road && road.mission_alerts;
    if (alerts && flight != null && alerts.flight !== flight) alerts = null; // never time one flight's alert from another's record
    if (alerts && Number.isInteger(alerts.flight) && resolveLiftoff(alerts) && (!kept || alerts.flight === kept.flight)) kept = alerts;
    else if (kept && (!alerts || alerts.flight !== kept.flight)) {
      if (!keptNote) { log(`mission-alert watch ${key}: road.json rolled over mid-watch — keeping Flight ${kept.flight}'s timeline`); keptNote = true; }
      alerts = kept;
    }
    if (alerts && isAborted(alerts, key)) return { road, alerts };
    if (sentElsewhere && road && await sentElsewhere(road)) return { road, alerts, done: true };
    let tl = alerts ? timelineAt(alerts, key) : null;
    // PREVIEW hold-reschedule: read Launch Library only when the warning is due (and every LIVE_HOLD_POLL_MS during a hold),
    // never every tick (Launch Library's free tier is ~15 calls / hour). A slow read (>5 s) or no data keeps the last decision
    // (none yet → timeline as is), so it never stalls the watch.
    const retimed = () => { const at = liveD && liveD.liftoff ? alertAt(liveD.liftoff, resolvedEvent(alerts, key).t_plus) : null; return at ? at.getTime() : null; };
    if (live && alerts) {
      const held = !!(liveD && liveD.hold);
      const cand = retimed() != null ? retimed() : (tl != null ? tl : fixed);
      let nextPoll = liveAt + holdPollMs;
      if (held && Number.isFinite(liveD.net)) { const at = alertAt(new Date(liveD.net).toISOString(), resolvedEvent(alerts, key).t_plus); if (at && at.getTime() > liveAt) nextPoll = Math.min(nextPoll, at.getTime()); }
      if (held ? t >= nextPoll : (cand != null && t >= cand && liveAt < t)) {
        liveAt = t;
        const lv = await live();
        if (lv && lv.timedOut) log(`mission-alert watch ${key}: Launch Library slower than ${LIVE_TIMEOUT_MS / 1000}s — ${liveD ? "keeping the last reading" : "timeline as is"}`);
        else if (lv) {
          const d = liveTiming(alerts, lv, key);
          if (d && d.hold && !(liveD && liveD.hold)) log(`mission-alert watch ${key}: held — ${d.hold}`);
          if (d && d.liftoff && !(liveD && liveD.liftoff === d.liftoff)) log(`mission-alert watch ${key}: ${d.reason}`);
          liveD = d;
        }
        continue; // re-evaluate with the new reading
      }
      if (liveD && liveD.over) return { skip: `${key} cancelled: ${liveD.over}` }; // W3
      if (liveD && liveD.hold) {
        if (t - start > maxMs) return { skip: `${key} cancelled: ${liveD.hold} (still on hold when the watch window ended)` };
        const ms = Math.max(1, Math.min(tickMs, nextPoll - t));
        await sleep(ms);
        t = Math.max(now(), t + ms);
        fresh = false;
        if (refresh) { road = await refresh(); fresh = true; }
        continue;
      }
      if (retimed() != null) tl = retimed();
    }
    const liveLift = liveD && liveD.liftoff && retimed() != null ? liveD.liftoff : null;
    const target = tl != null ? tl : fixed;
    if (target == null) return { skip: `not due: no ${flight != null ? `Flight ${flight} ` : ""}liftoff_actual / t_plus for ${key}`, notDue: true };
    if (target !== lastTarget) { log(`mission-alert watch ${key}: target ${new Date(target).toISOString()}${tl != null ? " (timeline)" : " (send_at)"}`); lastTarget = target; }
    if (fixed == null && target - t > aheadMs) return { skip: `not due yet (${new Date(target).toISOString()})`, notDue: true };
    if (key === "deorbit_soon" && t > target + DEORBIT_STALE_MS) return { skip: "deorbit_soon warning stale (>5 min after its time)" };
    if (t >= target) {
      if (!fresh && refresh) { road = await refresh(); fresh = true; continue; } // re-check on fresh data before firing
      return { road, alerts, target, liveLift };
    }
    if (t - start > maxMs) return { skip: "watch window ended before the alert was due" };
    const ms = Math.max(1, Math.min(tickMs, target - t));
    await sleep(ms);
    t = Math.max(now(), t + ms); // trust the sleep length if the clock is stubbed
    if (refresh) { road = await refresh(); fresh = true; }
  }
}

function flightOf(alerts, road) {
  const n = alerts && alerts.flight;
  if (Number.isInteger(n)) return n;
  if (road && Number.isInteger(road.flight)) return road.flight;
  return null;
}
function ownKey(flight, key) { return `${flight}|${key}`; }
function isTooLateBoosterSoon(liftoffIso, nowMs) {
  const lo = Date.parse(liftoffIso);
  return Number.isFinite(lo) && nowMs > lo + BOOSTER_SOON_LATE_MS;
}

// Clear flight-specific state; keep the event template (keys + default titles/bodies). Never guess a timeline.
function rollover(alerts, nextFlight) {
  const template = templateOf(alerts);
  return {
    flight: nextFlight,
    liftoff_actual: null,
    liftoff_source: null,
    events: template.map((e) => {
      const { key, title, body } = e;
      const out = { key };
      if (title) out.title = title;
      if (body) out.body = body;
      return out; // t_plus cleared
    }),
    abort: {},
    overrides: {},
    dispatched: {},
    template,
  };
}

function dueScheduled(alerts, nowMs, already = {}) {
  const liftoff = resolveLiftoff(alerts);
  if (!alerts || !liftoff) return [];
  const out = [];
  for (const key of KEYS) {
    if (!SCHEDULED.has(key)) continue;
    if (isAborted(alerts, key)) continue;
    if (already[key] || (alerts.dispatched && alerts.dispatched[key])) continue;
    const ev = resolvedEvent(alerts, key);
    if (!ev.t_plus) continue; // missing timeline ⇒ manual-only, never guess
    const at = alertAt(liftoff, ev.t_plus);
    if (!at) continue;
    const sendAt = at.getTime();
    if (sendAt - nowMs > DISPATCH_WINDOW_MS) continue; // not yet inside the 30 min window
    if (key === "booster_soon" && isTooLateBoosterSoon(liftoff, nowMs)) continue;
    if (key === "deorbit_soon" && nowMs > sendAt + 5 * 60 * 1000) continue; // warning already stale
    out.push({ key, t_plus: ev.t_plus, send_at: at.toISOString(), title: ev.title, body: ev.body });
  }
  return out;
}

function emptyAlerts(flight) {
  return rollover({ template: DEFAULT_TEMPLATE }, flight);
}

function priorOwn(history, flight, key) {
  const k = ownKey(flight, key);
  return (history || []).find((r) => r && !r.retracted && (r.alert_key === k || r.key === k) && (r.verdict === "sent" || r.verdict === "dry_run" || r.dedupe_only === true));
}

async function sendMissionAlert(opts = {}) {
  const dry_run = opts.dry_run !== false; // default ON: never a real send unless explicitly requested
  const now = opts.now || Date.now;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = opts.log || console.log;
  const key = String(opts.key || "").trim();
  const outcome = opts.outcome ? normOutcome(opts.outcome) : "";
  const send_at = opts.send_at || "";
  const mode = normMode(opts.mode, send_at);
  const logRows = opts.logRows || [];
  let road = opts.road;
  const readRoad = opts.readRoad || (opts.roadPath ? () => JSON.parse(fs.readFileSync(opts.roadPath, "utf8")) : null);

  const skip = (reason) => {
    const row = { title: "", body: "", verdict: `skipped: ${reason}`, at: new Date(now()).toISOString() };
    logRows.push(row);
    log(`mission-alert skipped: ${reason}`);
    return row;
  };

  try {
    if (!KEYS.includes(key)) return skip(`unknown key ${key || "(missing)"}`);

    let source = null;
    if (RESULT_KEYS.has(key) && opts.requireSource) {
      source = confirmSource(opts.source_url);
      if (!source.ok) return skip(`result needs a confirming source (${source.reason})`);
    }

    // Which flight this alert is for. An explicit flight (workflow input) always wins. In strict
    // mode (CI) without one, it must come from a mission_alerts record that has a liftoff_actual:
    // never fall back to whatever flight road.json happens to be on.
    let wantFlight = Number.isInteger(opts.flight) ? opts.flight : null;
    if (wantFlight == null && opts.strictFlight) {
      if (!road && readRoad) road = readRoad();
      const al = road && road.mission_alerts;
      if (!al) return skip("mission_alerts missing in road.json and no flight input — pass -f flight=N");
      if (!Number.isInteger(al.flight)) return skip("mission_alerts has no flight number and no flight input — pass -f flight=N");
      if (!resolveLiftoff(al)) return skip(`Flight ${al.flight} has no liftoff_actual and no flight input — pass -f flight=N`);
      wantFlight = al.flight;
    }
    const pick = (rd) => {
      const al = rd && rd.mission_alerts;
      if (!al) return null;
      return wantFlight == null || al.flight === wantFlight ? al : null;
    };

    let watched = false;
    let alerts = null;
    let liveLift = null; // PREVIEW: Launch Library T-0 the watcher re-timed to (hold / slip), else null
    if (mode === "watch") {
      const refresh = opts.refreshRoad ? () => opts.refreshRoad() : (readRoad ? async () => readRoad() : null);
      const sentElsewhere = async (rd) => {
        const fl = wantFlight != null ? wantFlight : flightOf(rd.mission_alerts, rd);
        if (!Number.isInteger(fl)) return false;
        try { if (opts.claimExists && await opts.claimExists(fl, key)) return true; } catch (e) { log(`mission-alert watch: claim check failed (${e.message}), still watching`); }
        if (opts.logPath && priorOwn(ps.readLog(opts.logPath).pushes, fl, key)) return true;
        return false;
      };
      const live = SCHEDULED.has(key) && typeof opts.liveStatus === "function" ? () => withTimeout(opts.liveStatus(wantFlight), opts.live_timeout_ms || LIVE_TIMEOUT_MS) : null;
      const w = await waitUntilDue({ key, flight: wantFlight, send_at, road, refresh, now, sleep, sentElsewhere, log, tickMs: opts.tick_ms, maxMs: opts.watch_max_ms, aheadMs: opts.watch_ahead_ms, live, holdPollMs: opts.live_hold_poll_ms });
      liveLift = w.liveLift || null;
      if (w.skip) { const r = skip(w.skip); if (w.notDue) r.not_due = true; return r; }
      road = w.road;
      alerts = w.alerts || null;
      watched = true;
      if (w.done) {
        const fl = wantFlight != null ? wantFlight : flightOf(alerts, road);
        const row = { title: "", body: "", verdict: `silent: duplicate ${ownKey(fl, key)} (sent by another run)`, alert_key: ownKey(fl, key), at: new Date(now()).toISOString() };
        logRows.push(row);
        log(`(silent) mission-alert ${key} — already sent by another run`);
        return row;
      }
    }
    if (!road && readRoad) road = readRoad();
    if (!road) return skip("missing road data");

    if (!alerts) alerts = pick(road);
    if (!alerts && wantFlight == null) return skip("missing mission_alerts");
    const flight = wantFlight != null ? wantFlight : flightOf(alerts, road);
    if (!Number.isInteger(flight)) return skip("missing flight number");
    if (!alerts) log(`mission-alert ${key}: road.json has no Flight ${flight} record; using flight=${flight} from the input`);
    if (alerts && isAborted(alerts, key)) return skip(`abort flag for ${key}`);

    if (SCHEDULED.has(key)) {
      const liftoff = liveLift || (alerts ? resolveLiftoff(alerts) : null);
      // Hand-send (no send_at): send immediately, even without liftoff_actual.
      // The >T+5 skip applies only when liftoff is known.
      if (!watched) {
        if (liftoff && key === "booster_soon" && isTooLateBoosterSoon(liftoff, now())) return skip("booster_soon too late (>T+5)");
      } else {
        if (!liftoff) return skip("missing liftoff_actual");
        if (key === "booster_soon" && isTooLateBoosterSoon(liftoff, now())) return skip("booster_soon too late (>T+5)");
      }
      // PREVIEW scrub-cancel: a hand-send (no watch) still checks for a hold / scrub (5 s timeout); the watcher did it above
      if (!watched && alerts && typeof opts.liveStatus === "function") {
        const lv = await withTimeout(opts.liveStatus(flight), opts.live_timeout_ms || LIVE_TIMEOUT_MS);
        if (lv && lv.timedOut) log(`mission-alert ${key}: Launch Library slower than ${LIVE_TIMEOUT_MS / 1000}s — sending on the timeline`);
        const v = lv && !lv.timedOut ? liveVeto(alerts, lv, key) : null;
        if (v) return skip(`${key} cancelled: ${v}`);
      }
    }
    const copy = copyFor(alerts || { template: DEFAULT_TEMPLATE }, key, outcome, flight, { road, flight, lossAt: opts.loss_at || null, nowMs: now() });
    if (!copy) return skip(RESULT_KEYS.has(key) ? "missing or unknown outcome" : "missing alert text");

    // Prefer the on-disk push log after any send_at refresh so dedupe sees what is on main.
    let prior = opts.history;
    if (opts.logPath) prior = ps.readLog(opts.logPath).pushes;
    const history = [...(prior || []), ...logRows];
    if (SCHEDULED.has(key)) { const so = stageOver(road, flight, key, history); if (so) return skip(`${key} cancelled: ${so}`); } // W3
    if (priorOwn(history, flight, key)) {
      const row = { title: copy.title, body: copy.body, verdict: `silent: duplicate ${ownKey(flight, key)}`, key: ownKey(flight, key), alert_key: ownKey(flight, key), at: new Date(now()).toISOString() };
      logRows.push(row);
      log(`(silent) mission-alert ${key} — already sent for flight ${flight}`);
      return row;
    }

    const at = new Date(now()).toISOString();
    // Visible body is "Flight N", which classify() would treat as a minor update. Decide on the
    // title (where the outcome words are) so result alerts still share vehicle|catch / vehicle_lost
    // with the classifier, without changing classify() itself.
    const pp = require("./push-policy.js");
    let resultCls = null;
    if (RESULT_KEYS.has(key)) {
      resultCls = pp.decide({ title: copy.title, body: copy.title, at }, history, { now: now(), vehicles: road.vehicles || [] });
      // Silence result keys only for a true duplicate / "already on the card".
      // Quiet-window or "minor" verdicts still push (a ship loss at T+22h is past the 3h
      // vehicle_lost window, so classify() would otherwise mute it).
      const reason = String(resultCls.reason || "");
      const resultDupe = /duplicate/.test(reason) || /already on the card/.test(reason);
      if (!resultCls.push && resultDupe) {
        const row = { title: copy.title, body: copy.body, verdict: `silent: ${resultCls.reason}`, key: resultCls.cls && resultCls.cls.key, alert_key: ownKey(flight, key), at };
        logRows.push(row);
        log(`(silent) mission-alert ${key} — ${resultCls.reason}`);
        return row;
      }
    }

    const n = ps.addFeedItem(road, { title: copy.title, body: copy.body, at, kind: "mission_alert", flight });
    n.kind = "mission_alert";

    // One send across every run (checker dispatch, watcher, manual override): claim first.
    if (!dry_run && opts.claim) {
      let c;
      try { c = await opts.claim(flight, key); } catch (e) { c = { ok: false, error: true, message: e.message }; }
      if (!c || c.ok !== true || c.error) {
        if (!c || c.error || c.ok !== false) {
          const row = { title: copy.title, body: copy.body, verdict: `skipped: claim failed for ${ownKey(flight, key)} — not sent`, alert_key: ownKey(flight, key), at };
          logRows.push(row);
          log(`::error::mission-alert ${key}: could not take the one-send claim ${claimTag(flight, key)} — NOT sending (no send without a claim)`);
          return row;
        }
        const row = { title: copy.title, body: copy.body, verdict: `silent: duplicate ${ownKey(flight, key)} (claimed by another run)`, key: ownKey(flight, key), alert_key: ownKey(flight, key), at };
        logRows.push(row);
        log(`(silent) mission-alert ${key} — claim ${c.tag || ""} already taken`);
        return row;
      }
    } else if (dry_run && opts.claimExists) {
      try { log(`dry_run: claim for ${ownKey(flight, key)} ${await opts.claimExists(flight, key) ? "ALREADY TAKEN (a real run would be silent)" : "is free (would be taken)"}`); } catch (e) { log(`dry_run: claim check failed: ${e.message}`); }
    }

    const send = dry_run
      ? async () => { throw new Error("FCM blocked (dry_run)"); }
      : (opts.send || (async () => { throw new Error("no send function"); }));

    // Item 7: a scheduled in-flight warning never goes out before "🚀 Liftoff!" for its flight
    const liftRow = SCHEDULED.has(key) ? await liftoffFirst({ flight, road, history, logRows, dry_run, opts, now, log, send, liftoff: liveLift || (alerts ? resolveLiftoff(alerts) : null) }) : null;

    const row = await ps.sendPush(n, {
      road,
      send,
      save: dry_run ? false : (opts.save !== false),
      logRows,
      history,
      shadow: false,
      policy: false, // scheduled + results: own flight|key / pre-checked result key; body is not classifier text
      log,
      now,
    });
    row.alert_key = ownKey(flight, key);
    row.key = (resultCls && resultCls.cls && resultCls.cls.key) || row.key || ownKey(flight, key);
    if (liftRow) row.liftoff_first = { title: liftRow.title, body: liftRow.body, verdict: liftRow.verdict, at: liftRow.sent_at }; // item 7
    if (dry_run && row.verdict === "not sent (test mode)") {
      row.verdict = "dry_run";
      row.dedupe_only = true; // blocks a later classifier catch / rerun; is not a real push
      if (opts.preview) { try { await opts.preview(n); } catch (e) { log(`dry_run preview failed: ${e.message}`); } }
    }
    if (source && source.ok) { row.source_url = String(opts.source_url); row.source = source.who; }
    if (opts.logPath && opts.saveLog) ps.writeLog(opts.logPath, logRows.filter((r) => !r._written));
    return row;
  } catch (e) {
    const row = { title: "", body: "", verdict: `skipped: error ${e.message}`, at: new Date(now()).toISOString() };
    logRows.push(row);
    log(`mission-alert: ${e.message}`);
    return row;
  }
}

const ROLLOVER_HOLD_MS = 30 * 60 * 60 * 1000; // a Starship mission is over well within 30 h of liftoff
function holdRollover(alerts, nowMs) {
  const liftoff = resolveLiftoff(alerts);
  if (!liftoff) return null;
  if (nowMs < Date.parse(liftoff) + ROLLOVER_HOLD_MS) return `Flight ${alerts.flight} lifted off under 30 h ago`;
  return null;
}

// Flight-checker hook: set LL2 liftoff (manual wins), rollover when the flight advances,
// and dispatch mission-alert.yml once for each scheduled event due within 30 min.
async function syncFromChecker(opts = {}) {
  const nowMs = typeof opts.now === "function" ? opts.now() : (opts.now || Date.now());
  const current = opts.current || {};
  const prev = opts.prev || {};
  let road = opts.road;
  if (!road && opts.roadPath) {
    try { road = JSON.parse(fs.readFileSync(opts.roadPath, "utf8")); } catch { return { dispatched: [], changed: false, reason: "no road.json" }; }
  }
  if (!road) return { dispatched: [], changed: false, reason: "no road" };

  let changed = false;
  let alerts = road.mission_alerts;
  if (!alerts && Number.isInteger(current.n)) {
    // no data yet: start a blank (manual-only) record for the current flight — no guessed timeline.
    // After a Road handover the Road is already on the next flight while LL2 can still list the one that flew:
    // the record is for the Road's flight then, never a blank record for the flight that already flew (15 Nov, 8f5f62d).
    const n = Number.isInteger(road.flight) && road.flight > current.n ? road.flight : current.n;
    road.mission_alerts = alerts = emptyAlerts(n);
    changed = true;
  }
  if (alerts && Number.isInteger(current.n) && Number.isInteger(alerts.flight) && current.n > alerts.flight) {
    // LL2 can drop a flight from "upcoming" (Success) while its ship is still flying. Keep this
    // flight's timeline until its alerts are done, so deorbit / result alerts still fire for it.
    const hold = holdRollover(alerts, nowMs);
    if (hold) console.log(`mission-alert: rollover to Flight ${current.n} held — ${hold}`);
    else {
      road.mission_alerts = alerts = rollover(alerts, current.n);
      changed = true;
    }
  }
  if (!alerts) return { dispatched: [], changed: false };

  if (current.status === "inflight" && current.date && !isManualLiftoff(alerts) && (!Number.isInteger(current.n) || !Number.isInteger(alerts.flight) || current.n === alerts.flight)) {
    const iso = new Date(Date.parse(current.date)).toISOString();
    if (Number.isFinite(Date.parse(current.date)) && alerts.liftoff_actual !== iso) {
      alerts.liftoff_actual = iso;
      alerts.liftoff_source = "ll2";
      changed = true;
    }
  } else if (current.status === "inflight" && current.date && isManualLiftoff(alerts) && Number.isInteger(alerts.flight) && (!Number.isInteger(current.n) || current.n === alerts.flight)) {
    // PREVIEW (full-app) stale manual T-0 (Tusk, on e8e701d; tightened on 6b7abe2): once Launch Library says In Flight, a
    // hand-entered T-0 more than 2 min EARLIER than its NET (a slipped pre-fill) is replaced by the Launch Library In Flight NET, so the date gate, the liftoff display and every other reader of
    // the T-0 are not left on the stale time. A manual T-0 within 2 min is kept. Only In Flight: Go, Hold, TBD / TBC, or before
    // liftoff never touch a manual T-0. The replaced value is kept in liftoff_replaced (audit; cleared on rollover).
    const net = Date.parse(current.date), man = Date.parse(resolveLiftoff(alerts) || "");
    if (Number.isFinite(net) && Number.isFinite(man) && net - man > LIVE_SLIP_MS) { // Phase 9: only a manual T-0 EARLIER than LL (a lagging LL NET never replaces a later manual T-0)
      const iso = new Date(net).toISOString(), ov = alerts.overrides || {};
      alerts.liftoff_replaced = { manual: new Date(man).toISOString(), from: ov.liftoff_actual ? "overrides.liftoff_actual" : "liftoff_actual", by: iso, at: new Date(nowMs).toISOString(), reason: "Launch Library In Flight, manual T-0 more than 2 min off" };
      if (ov.liftoff_actual) { delete ov.liftoff_actual; if (ov.liftoff_source === "manual") delete ov.liftoff_source; }
      alerts.liftoff_actual = iso;
      alerts.liftoff_source = "ll2";
      changed = true;
      console.log(`mission-alert: stale manual T-0 ${alerts.liftoff_replaced.manual} replaced by the Launch Library In Flight NET ${iso}`);
    }
  }

  const already = { ...(prev.mission_alerts_dispatched || {}), ...(current.mission_alerts_dispatched || {}), ...(alerts.dispatched || {}) };
  // PREVIEW scrub-cancel: the checker's own Launch Library read (current) vetoes dispatching a scheduled warning
  // PREVIEW hold-reschedule: hold / TBD → no dispatch; Go / In Flight with a NET more than 2 min from the timeline T-0 (also a
  // hand-entered T-0 nobody edited) → dispatch at the Launch Library time; a warning already dispatched for the OLD time is
  // dispatched again for the new one (the one-send claim still allows a single send). road.json's T-0 is not rewritten.
  const liveCur = { n: current.n, status: current.status, date: current.date, outcome: current.outcome }; // W3: outcome failure = flight over
  const timing = Object.fromEntries([...SCHEDULED].map((k) => [k, liveTiming(alerts, liveCur, k)]));
  const lift = Object.values(timing).map((d) => d && d.liftoff).find(Boolean);
  const effAlerts = lift ? { ...alerts, liftoff_actual: lift, overrides: { ...(alerts.overrides || {}), liftoff_actual: undefined } } : alerts;
  // re-timed (live slip, or this flight's stale manual T-0 was replaced): only an identical send_at counts as already dispatched
  const retimed = !!(lift || alerts.liftoff_replaced);
  const pending = {};
  for (const k of Object.keys(already)) if (!(retimed && SCHEDULED.has(k))) pending[k] = already[k];
  const effDispatched = retimed ? Object.fromEntries(Object.entries(alerts.dispatched || {}).filter(([k]) => !SCHEDULED.has(k))) : alerts.dispatched;
  const due = dueScheduled({ ...effAlerts, dispatched: effDispatched }, nowMs, pending).filter((ev) => {
    const d = timing[ev.key];
    if (d && d.hold) { console.log(`mission-alert: ${ev.key} not dispatched — ${d.hold}`); return false; }
    if (d && d.over) { console.log(`mission-alert: ${ev.key} not dispatched — ${d.over}`); return false; } // W3
    const so = stageOver(road, alerts.flight, ev.key); // W3: that stage already has a result
    if (so) { console.log(`mission-alert: ${ev.key} not dispatched — ${so}`); return false; }
    if (retimed && already[ev.key] === ev.send_at) return false; // this new time was already dispatched
    if (d && d.liftoff) console.log(`mission-alert: ${ev.key} ${d.reason}`);
    return true;
  });
  const dispatched = [];
  for (const ev of due) {
    if (typeof opts.dispatch === "function") {
      await opts.dispatch({ key: ev.key, send_at: ev.send_at, flight: alerts.flight });
    }
    alerts.dispatched = alerts.dispatched || {};
    alerts.dispatched[ev.key] = ev.send_at;
    already[ev.key] = ev.send_at;
    dispatched.push(ev.key);
    changed = true;
  }
  if (current) current.mission_alerts_dispatched = already;
  if (changed) {
    if (typeof opts.writeRoad === "function") opts.writeRoad(road);
    else if (opts.roadPath && opts.writeRoad !== false) fs.writeFileSync(opts.roadPath, JSON.stringify(road, null, 2) + "\n");
  }
  return { dispatched, changed, alerts, due };
}

async function dispatchMissionAlert({ key, send_at, outcome, dry_run, flight }, { repo, token, fetchFn } = {}) {
  const r = repo || process.env.GITHUB_REPOSITORY || "8costinha8/starship-tracker";
  const tok = token || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  if (!tok) { console.log("mission-alert dispatch skipped: no GITHUB_TOKEN"); return { ok: false, reason: "no token" }; }
  const f = fetchFn || globalThis.fetch;
  const body = { ref: "main", inputs: { key: String(key), ...(send_at ? { send_at: String(send_at) } : {}), ...(outcome ? { outcome: String(outcome) } : {}), ...(Number.isInteger(flight) ? { flight: String(flight) } : {}), dry_run: dry_run ? "true" : "false" } };
  const res = await f(`https://api.github.com/repos/${r}/actions/workflows/mission-alert.yml/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const ok = res && (res.status === 204 || res.status === 200);
  console.log(`mission-alert dispatch ${key}${send_at ? " @" + send_at : ""} → HTTP ${res && res.status}`);
  return { ok, status: res && res.status };
}

function refreshRoadFromMain(root = ROOT) {
  execSync("git fetch origin main", { cwd: root, stdio: "pipe" });
  execSync("git checkout origin/main -- road.json notifications.json", { cwd: root, stdio: "pipe" });
  return JSON.parse(fs.readFileSync(path.join(root, "road.json"), "utf8"));
}

// One-send claim: an annotated git tag per flight|key on origin. Each run makes its own tag object
// (unique message), so a second push of the same tag name is rejected ("already exists") by the
// server even when both runs are on the same commit. Only one run (checker dispatch, watcher or
// manual override) can take it; after pushing we confirm origin holds OUR object.
function claimTag(flight, key) { return `alert-claim-${flight}-${key}`; }
function gitClaims(root = ROOT, run = (c) => execSync(c, { cwd: root, stdio: "pipe" }).toString()) {
  const remoteSha = (tag) => (run(`git ls-remote --tags origin refs/tags/${tag}`).trim().split(/\s+/)[0] || "");
  const exists = async (flight, key) => remoteSha(claimTag(flight, key)).length > 0;
  const claim = async (flight, key) => {
    const tag = claimTag(flight, key);
    const msg = `claim ${flight}|${key} run ${process.env.GITHUB_RUN_ID || "local"} ${new Date().toISOString()} ${Math.random().toString(36).slice(2)}`;
    const mine = new Set(); // every tag object this run created (a retry after a lost reply must still recognise its own)
    for (let i = 0; i < 3; i++) {
      try {
        run(`git -c user.name="Starship Tracker Bot" -c user.email="actions@github.com" tag -f -a -m ${JSON.stringify(msg + " try " + i)} ${tag} HEAD`);
        mine.add(run(`git rev-parse refs/tags/${tag}`).trim());
        try { run(`git push origin refs/tags/${tag}`); } catch {}
        const remote = remoteSha(tag);
        if (remote && mine.has(remote)) return { ok: true, tag };
        if (remote) return { ok: false, tag }; // another run holds it
      } catch (e) {
        // tag / rev-parse / ls-remote failed: retry
      }
    }
    console.log(`::error::mission-alert: could not create or verify claim ${tag} after 3 tries — nothing will be sent`);
    return { ok: false, error: true, tag };
  };
  return { exists, claim };
}

// Dry run: the exact FCM message that would go out, with the token list replaced by a count.
function previewFor({ countTokens, log = console.log } = {}) {
  return async (n) => {
    const { fcmMessage } = require("./check-road.js");
    let count = null;
    if (countTokens) { try { count = await countTokens(); } catch (e) { log(`dry_run: token count unavailable (${e.message})`); } }
    const msg = fcmMessage([], n);
    msg.tokens = `[${count == null ? "?" : count} token(s), not printed]`;
    log(`dry_run: would send ${JSON.stringify(msg)}`);
    log(`dry_run: token count ${count == null ? "unknown" : count} — 0 FCM sends made`);
  };
}
// Read-only subscriber count (never calls messaging()).
async function firestoreTokenCount() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error("no FIREBASE_SERVICE_ACCOUNT");
  const admin = require("firebase-admin");
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  const subs = await admin.firestore().collection("subscribers").get();
  return subs.size != null ? subs.size : subs.docs.length;
}

// CI entry (env from mission-alert.yml). deps are injectable for offline tests.
// PREVIEW scrub-cancel: live Launch Library status for flight n (same endpoint and flight pick as the checker). null on error.
async function liveStatusFromLL2(n, fetchFn = (typeof fetch === "function" ? fetch : null), timeoutMs = LIVE_TIMEOUT_MS) {
  if (!fetchFn) return null;
  const ac = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  let r;
  try { r = await fetchFn("https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list", ac ? { signal: ac.signal } : undefined); }
  catch { return null; } finally { if (timer) clearTimeout(timer); }
  if (!r || !r.ok) return null;
  const j = await r.json();
  const nf = require("./next-flight.js");
  const l = (j.results || []).find((x) => nf.flightNumber(x && x.name) === n);
  return l ? { n, status: l.status && l.status.abbrev, date: l.net } : null;
}
// Commit the alert's road.json + notifications.json after a send (live CI only). Same safe path as the checkers
// (scripts/safe-commit.js): push never forced; main moved → re-apply only this alert's change on the newest main and
// retry (small in-run backoff); a real conflict → skip cleanly (main untouched, files left on disk), logged, not thrown
// (the push already went out and the claim tag stops a second send, as before).
function commitAlert({ root = ROOT, key, verdict, watching = false, log = console.log, exec = null, sc = null } = {}) {
  const ex = exec || require("node:child_process").execFileSync;
  const g = (args) => ex("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  if (watching) {
    // watch mode re-read road.json / notifications.json from origin/main: move HEAD (index only) onto origin/main so the
    // commit holds just this alert, and drop the stale pre-reset copies of every OTHER file (the alert's two files are kept)
    try { g(["reset", "-q", "origin/main"]); } catch (e) { log("mission-alert reset:", e.message); }
    try { g(["checkout", "-q", "--", ".", ":(exclude)road.json", ":(exclude)notifications.json"]); } catch {}
  }
  try {
    const r = (sc || require("./safe-commit.js")).commitAndPushSafe({ root, files: ["road.json", "notifications.json"], message: `Auto: mission alert — ${key} (${verdict})`, exec: ex, log: (m) => log(`mission-alert commit: ${m}`) });
    if (r.status === "skipped") log(`mission-alert commit/push: skipped, main untouched (${r.reason})`);
    return r;
  } catch (e) { log("mission-alert commit/push:", e.message); return { status: "error", error: e.message }; }
}

async function runFromEnv(env = process.env, deps = {}) {
  const key = String(env.ALERT_KEY || "").trim();
  const outcome = String(env.ALERT_OUTCOME || "").trim();
  const send_at = String(env.SEND_AT || "").trim();
  const mode = String(env.ALERT_MODE || "auto").trim();
  const source_url = String(env.SOURCE_URL || "").trim();
  const dry_run = env.DRY_RUN === "true" || env.DRY_RUN === "1";
  const flightRaw = String(env.ALERT_FLIGHT || "").trim();
  const flight = /^\d+$/.test(flightRaw) ? Number(flightRaw) : null;
  const root = deps.root || ROOT;
  const log = deps.log || console.log;
  const roadPath = path.join(root, "road.json");
  const logPath = path.join(root, "notifications.json");
  const watching = normMode(mode, send_at) === "watch";
  const claims = deps.claims || (env.CI ? gitClaims(root) : null);
  if (flightRaw && flight == null) { log(`mission-alert: flight input "${flightRaw}" is not a whole number — skipped`); return { row: { verdict: "skipped: bad flight input" }, exitCode: 1 }; }

  // Test-only: take a REAL claim on the throwaway flight 0 / key claimtest. Needs dry_run, never
  // loads firebase-admin, never builds or sends a push. Proves the claim tag works in CI.
  if (key === "claimtest") {
    if (!dry_run || (flight != null && flight !== 0)) { log("mission-alert claimtest: needs dry_run=true and flight 0 — skipped"); return { row: { verdict: "skipped: claimtest guard" }, exitCode: 1 }; }
    if (!claims) { log("mission-alert claimtest: no git claims outside CI — skipped"); return { row: { verdict: "skipped: claimtest no claims" }, exitCode: 1 }; }
    log(`mission-alert claimtest: FCM hard-disabled (firebase not loaded); taking ${claimTag(0, "claimtest")}`);
    const first = await claims.claim(0, "claimtest");
    const second = await claims.claim(0, "claimtest");
    log(`mission-alert claimtest: first claim ${JSON.stringify(first)}; second claim ${JSON.stringify(second)}; tag on origin: ${await claims.exists(0, "claimtest")}`);
    const ok = first.ok === true && second.ok === false && !second.error;
    log(`mission-alert claimtest: ${ok ? "PASS (first taken, second refused)" : "FAIL"}`);
    return { row: { verdict: ok ? "claimtest: pass" : "claimtest: fail" }, exitCode: ok ? 0 : 1 };
  }
  if (!dry_run && !claims) { log("::error::mission-alert: no one-send claim available (not in CI) — nothing will be sent"); return { row: { verdict: "skipped: no claim available" }, exitCode: 1 }; }
  let send = deps.send;
  if (!dry_run && !send) send = require("./check-road.js").firebaseDeps().push;
  log(`mission-alert ${key} mode=${normMode(mode, send_at)}${flight != null ? " flight=" + flight : ""}${send_at ? " send_at=" + send_at : ""}${outcome ? " outcome=" + normOutcome(outcome) : ""}${dry_run ? " DRY RUN" : ""}`);
  if (SCHEDULED.has(key)) { // always log the computed due time (from this checkout's road.json)
    try {
      let al = JSON.parse(fs.readFileSync(roadPath, "utf8")).mission_alerts;
      if (al && flight != null && al.flight !== flight) { log(`mission-alert ${key}: road.json is on Flight ${al.flight}, input flight=${flight}`); al = null; }
      const due = al ? timelineAt(al, key) : null;
      const uk = (ms) => new Date(ms).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
      log(due ? `mission-alert ${key}: Flight ${al.flight}${flight != null ? " (flight input)" : ""} due ${new Date(due).toISOString()} (${uk(due)} UK) = liftoff ${resolveLiftoff(al)} + T+${resolvedEvent(al, key).t_plus}` : `mission-alert ${key}: no timeline in road.json`);
    } catch (e) { log(`mission-alert ${key}: due time unavailable (${e.message})`); }
  }
  const row = await sendMissionAlert({
    key, outcome, send_at, mode, source_url, dry_run, requireSource: true, flight, strictFlight: true, loss_at: String(env.LOSS_AT || "").trim() || null, // item 6: optional loss time
    roadPath, logPath, save: !dry_run, saveLog: !dry_run,
    send, log, now: deps.now, sleep: deps.sleep, tick_ms: deps.tick_ms,
    refreshRoad: deps.refreshRoad || (watching && env.CI ? () => refreshRoadFromMain(root) : undefined),
    liveStatus: deps.liveStatus || (env.CI ? liveStatusFromLL2 : undefined),
    claim: claims && claims.claim, claimExists: claims && claims.exists,
    preview: dry_run ? (deps.preview || previewFor({ countTokens: deps.countTokens || (env.FIREBASE_SERVICE_ACCOUNT ? firestoreTokenCount : null), log })) : undefined,
    history: ps.readLog(logPath).pushes,
  });
  if (!dry_run && (row.verdict === "sent") && env.CI) commitAlert({ root, key, verdict: row.verdict, watching, log, exec: deps.exec });
  log(`mission-alert ${key}: ${row.verdict}`);
  const ok = row.verdict === "sent" || row.verdict === "dry_run" || /^silent:/.test(row.verdict) || row.not_due === true;
  return { row, exitCode: ok ? 0 : 1 };
}

async function main() {
  const env = { ...process.env };
  if (!env.ALERT_KEY && process.argv[2]) env.ALERT_KEY = process.argv[2];
  if (!env.ALERT_OUTCOME && process.argv[3]) env.ALERT_OUTCOME = process.argv[3];
  const { exitCode } = await runFromEnv(env);
  if (exitCode) process.exit(exitCode);
}

module.exports = {
  KEYS, SCHEDULED, DEFAULT_TEMPLATE, SCHEDULED_TEXT, RESULT_TEXT,
  parseTPlus, alertAt, resolveLiftoff, isManualLiftoff, resolvedEvent, isAborted,
  resultText, copyFor, shipLossPhase, SHIP_LOST_TITLE, rollover, dueScheduled, emptyAlerts, ownKey,
  sendMissionAlert, syncFromChecker, liveVeto, liveTiming, stageOver, liftoffLogged, LIFTOFF_TEXT, liveStatusFromLL2, withTimeout, LIVE_TIMEOUT_MS, dispatchMissionAlert, refreshRoadFromMain,
  timelineAt, normOutcome, confirmSource, normMode, waitUntilDue, claimTag, gitClaims, previewFor, runFromEnv, commitAlert,
};

if (require.main === module) {
  main().catch((e) => { console.error("mission-alert failed:", e.message); process.exit(1); });
}
