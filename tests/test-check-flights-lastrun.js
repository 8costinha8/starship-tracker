/* lastRunAt must be recorded on EVERY check-flights run that passes the cadence gate, including early
   returns (unnumbered mission, Launch Library down, cap-stale, 429/backoff-cache). Otherwise the 15-min
   gate keeps seeing "no previous run recorded" and the checker runs on every off-window tick.
   Frozen fixtures, sim clock, stubbed fetch. Offline: no network, no xAI, nothing sent or committed.
     node tests/test-check-flights-lastrun.js
     APP_DIR=<app root> node tests/test-check-flights-lastrun.js   (point at base main to show the fail)
   */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; delete process.env.CHECKER_FORCE; delete process.env.CI;
for (const k of Object.keys(process.env)) if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET|FCM/i.test(k)) delete process.env[k];
const fs = require("fs"), path = require("path");
const APP = path.resolve(process.env.APP_DIR || path.join(__dirname, ".."));
const FIX = path.join(__dirname, "fixtures", "check-flights-lastrun");
const side = { fcm: 0, fetch: 0, cp: 0 };
const Module = require("module"), origLoad = Module._load;
Module._load = function (req, ...a) {
  if (/firebase|test-push|send-oneoff|fcm-send/.test(req)) { side.fcm++; throw new Error("BLOCKED " + req); }
  return origLoad.call(this, req, ...a);
};
globalThis.fetch = async (u) => { side.fetch++; throw new Error("network blocked: " + u); };
const CF = require(path.join(APP, "scripts", "check-flights.js"));
const LC = require(path.join(APP, "scripts", "ll2-cache.js"));
const LIST = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list";
// Model liveDeps.stampRun from the app under test: base only merged checkedAt, so lastRunAt never landed.
const CF_SRC = fs.readFileSync(path.join(APP, "scripts", "check-flights.js"), "utf8");
const STAMP_LIT = (CF_SRC.match(/async stampRun\(iso\) \{ await stateRef\.set\((\{[^}]+\}), \{ merge: true \}\)/) || [])[1] || "{ checkedAt: iso }";
function stampPayload(iso) {
  const p = {};
  if (/\bcheckedAt\s*:/.test(STAMP_LIT)) p.checkedAt = iso;
  if (/\blastRunAt\s*:/.test(STAMP_LIT)) p.lastRunAt = iso;
  return p;
}

let pass = 0, fail = 0;
const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const clone = (x) => JSON.parse(JSON.stringify(x));
const iso = (t) => new Date(t).toISOString();
const rest = (st) => { const o = clone(st) || {}; delete o.checkedAt; delete o.lastRunAt; return JSON.stringify(o); };
const H = 3600e3, M = 60e3, T0 = Date.parse("2026-12-05T12:00:00Z"), far = T0 - 72 * H;
const SKIP = /no Launch Library or xAI call this tick/;
const fx = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), "utf8"));
const unnumbered = fx("ll2-unnumbered-hls-on-top.json");
const numbered = fx("ll2-numbered-flight16.json");

// Saved state as after Flight 15, far from any launch window (15-min cadence). lastRunAt deliberately absent
// (the live bug: early returns never wrote it, so every later tick logged "no previous run recorded → run").
const prev0 = {
  n: 15, status: "done", date: "2026-11-13T22:47:36Z", precision: "SEC",
  outcome: "success", raw: "Success", storyWrittenFor: 15, liftoffNotifiedFor: 15,
  checkedAt: iso(far - 20 * M),
};

function fullCap(at, results, ageMs = 9 * M) {
  return LC.memoryStore({
    calls: Array.from({ length: 10 }, (_, i) => iso(at - (i + 1) * 4 * M)),
    entries: { [LIST]: { at: iso(at - ageMs), json: JSON.stringify({ results }) } },
    backoffUntil: null,
  });
}
function backoffStore(at, results, until) {
  return LC.memoryStore({
    calls: [iso(at - 20 * M)],
    entries: { [LIST]: { at: iso(at - 20 * M), json: JSON.stringify({ results }) } },
    backoffUntil: iso(until),
  });
}

async function tick({ state, at, results, throwLl2, store }) {
  let saved = clone(state);
  const calls = { fetch: 0, save: 0, stamp: 0, push: 0, story: 0 };
  const stamps = [];
  const logs = [];
  const deps = {
    now: () => at,
    fetchJson: async () => { calls.fetch++; if (throwLl2) throw new Error("Launch Library fixture outage"); return results; },
    ll2Store: store,
    loadState: async () => clone(saved),
    saveState: async (s) => { calls.save++; saved = clone(s); },
    stampRun: async (t) => { calls.stamp++; stamps.push(t); saved = { ...saved, ...stampPayload(t) }; },
    push: async () => { calls.push++; },
    readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {},
    writeStory: async () => { calls.story++; return { headline: "x" }; },
    readRoad: () => ({}), flagReview: () => {},
  };
  const lg = console.log;
  console.log = (...a) => { logs.push(a.join(" ")); };
  let res;
  try { res = await CF.run(deps); } finally { console.log = lg; }
  return { res, saved, calls, stamps, logs: logs.join("\n") };
}

(async () => {
  check(unnumbered.results[0].name === "Starship | SpaceX HLS LEO Demo" && unnumbered.results.every((r) => !/Flight\s+\d+/.test(r.name)),
    "fixture: frozen LL2 list is unnumbered-only, HLS LEO Demo first");
  check(numbered.results[0].name === "Starship | Flight 16", "fixture: numbered list has Flight 16 first");
  check(/async stampRun\(iso\) \{ await stateRef\.set\(\{ checkedAt: iso, lastRunAt: iso \}, \{ merge: true \}\)/.test(CF_SRC),
    "liveDeps.stampRun merges lastRunAt alongside checkedAt (same write)");
  check(/const ranAt = new Date\(now\(\)\)\.toISOString\(\);\s*if \(deps\.stampRun\)/.test(CF_SRC),
    "stampRun is called once with ranAt immediately after the cadence gate");

  // ── 1. unnumbered-only ──────────────────────────────────────────────
  console.log("\n── unnumbered-only (frozen HLS LEO Demo first)");
  {
    const t1 = far;
    const a = await tick({ state: prev0, at: t1, results: unnumbered });
    check(a.res && a.res.unresolved === true && a.calls.push === 0 && a.calls.fetch === 1,
      `unnumbered: run proceeds, no push, one LL2 stub call (unresolved=${a.res && a.res.unresolved}, fetch=${a.calls.fetch}, push=${a.calls.push})`);
    check(a.saved.lastRunAt === iso(t1) && a.calls.stamp === 1 && a.calls.save === 0,
      `unnumbered: lastRunAt recorded via stampRun (${a.saved.lastRunAt}, stamp=${a.calls.stamp}, save=${a.calls.save})`);
    check(rest(a.saved) === rest(prev0),
      "unnumbered: every other saved-state field is byte-identical");
    const b = await tick({ state: a.saved, at: t1 + 5 * M, results: unnumbered });
    check(b.res && b.res.skipped === true && b.calls.fetch === 0 && b.calls.stamp === 0 && SKIP.test(b.logs),
      `unnumbered: +5 min off-window skipped, no Launch Library or xAI call this tick (skipped=${b.res && b.res.skipped}, fetch=${b.calls.fetch})`);
    check(rest(b.saved) === rest(a.saved) && b.saved.lastRunAt === iso(t1),
      "unnumbered: skipped tick leaves saved state untouched");
  }

  // ── 2. LL2-down / outage ────────────────────────────────────────────
  console.log("\n── LL2-outage path");
  {
    const t1 = far;
    const a = await tick({ state: prev0, at: t1, results: numbered, throwLl2: true });
    check(a.res && !a.res.skipped && a.calls.fetch === 1 && a.calls.push === 0 && /unavailable/i.test(a.logs),
      `LL2-down: run proceeds, outage logged, no push (fetch=${a.calls.fetch}, logs ok=${/unavailable/i.test(a.logs)})`);
    check(a.saved.lastRunAt === iso(t1) && a.calls.stamp === 1 && a.calls.save === 0,
      `LL2-down: lastRunAt recorded via stampRun (${a.saved.lastRunAt})`);
    check(rest(a.saved) === rest(prev0),
      "LL2-down: every other saved-state field is byte-identical");
    const b = await tick({ state: a.saved, at: t1 + 5 * M, results: numbered, throwLl2: true });
    check(b.res && b.res.skipped === true && b.calls.fetch === 0 && SKIP.test(b.logs),
      `LL2-down: +5 min off-window skipped, no Launch Library or xAI call this tick (skipped=${b.res && b.res.skipped}, fetch=${b.calls.fetch})`);
  }

  // ── 3. cap-stale ────────────────────────────────────────────────────
  console.log("\n── cap-stale path");
  {
    const t1 = far;
    // 3a. cap full + cached unnumbered list: early return after the gate (the hole on base)
    const a = await tick({ state: prev0, at: t1, results: unnumbered, store: fullCap(t1, unnumbered.results) });
    check(a.res && a.res.unresolved === true && a.calls.fetch === 0 && /cap reached/i.test(a.logs),
      `cap-stale unnumbered: continues on cached list, no network (unresolved=${a.res && a.res.unresolved}, fetch=${a.calls.fetch})`);
    check(a.saved.lastRunAt === iso(t1) && a.calls.stamp === 1 && a.calls.save === 0,
      `cap-stale unnumbered: lastRunAt recorded via stampRun (${a.saved.lastRunAt})`);
    check(rest(a.saved) === rest(prev0),
      "cap-stale unnumbered: every other saved-state field is byte-identical");
    const b = await tick({ state: a.saved, at: t1 + 5 * M, results: unnumbered, store: fullCap(t1 + 5 * M, unnumbered.results) });
    check(b.res && b.res.skipped === true && b.calls.fetch === 0 && SKIP.test(b.logs),
      `cap-stale unnumbered: +5 min off-window skipped, no Launch Library or xAI call this tick (skipped=${b.res && b.res.skipped})`);

    // 3b. cap full + cached numbered list: not an early return (run continues to saveState); stamp still happens once
    const prevN = { n: 16, status: "confirmed", raw: "Go", date: numbered.results[0].net, precision: "SEC", checkedAt: iso(t1 - 20 * M) };
    const c = await tick({ state: prevN, at: t1, results: numbered, store: fullCap(t1, numbered.results) });
    check(c.res && c.res.capCache === true && c.calls.fetch === 0 && c.calls.stamp === 1 && c.saved.lastRunAt === iso(t1),
      `cap-stale numbered: stampRun once, lastRunAt recorded, run continues (capCache=${c.res && c.res.capCache}, stamp=${c.calls.stamp})`);
    check(c.saved.n === 16 && c.saved.status === "confirmed" && c.saved.raw === "Go" && c.saved.date === prevN.date,
      "cap-stale numbered: saved LL2 fields unchanged");
  }

  // ── 4. other early path: backoff-cache (same catch as LL2-down) ──────
  console.log("\n── backoff-cache path (other early return after the gate)");
  {
    const t1 = far;
    const a = await tick({ state: prev0, at: t1, results: numbered, store: backoffStore(t1, numbered.results, t1 + 10 * M) });
    check(a.res && !a.res.skipped && a.calls.fetch === 0 && a.calls.push === 0 && /unavailable|backoff/i.test(a.logs),
      `backoff-cache: treated as outage, no network (fetch=${a.calls.fetch})`);
    check(a.saved.lastRunAt === iso(t1) && a.calls.stamp === 1 && a.calls.save === 0 && rest(a.saved) === rest(prev0),
      `backoff-cache: lastRunAt recorded, every other field byte-identical (${a.saved.lastRunAt})`);
    const b = await tick({ state: a.saved, at: t1 + 5 * M, results: numbered, store: backoffStore(t1 + 5 * M, numbered.results, t1 + 10 * M) });
    check(b.res && b.res.skipped === true && b.calls.fetch === 0 && SKIP.test(b.logs),
      `backoff-cache: +5 min off-window skipped, no Launch Library or xAI call this tick (skipped=${b.res && b.res.skipped})`);
  }

  // ── 5. numbered path unchanged ──────────────────────────────────────
  console.log("\n── numbered path unchanged");
  {
    const t1 = far;
    const prevN = { n: 16, status: "confirmed", raw: "Go", date: numbered.results[0].net, precision: numbered.results[0].net_precision.abbrev, checkedAt: iso(t1 - 20 * M) };
    const a = await tick({ state: prevN, at: t1, results: numbered });
    check(a.res && !a.res.skipped && !a.res.unresolved && a.calls.fetch === 1 && a.saved.lastRunAt === iso(t1) && a.saved.n === 16,
      `numbered: run proceeds, lastRunAt stored, still tracking Flight 16 (fetch=${a.calls.fetch}, n=${a.saved && a.saved.n})`);
    check(a.saved.status === "confirmed" && a.saved.date === prevN.date && a.calls.push === 0,
      "numbered: no status/date change, no push (unchanged behaviour)");
    const b = await tick({ state: a.saved, at: t1 + 5 * M, results: numbered });
    check(b.res && b.res.skipped === true && b.calls.fetch === 0 && SKIP.test(b.logs),
      `numbered: +5 min off-window skipped, no Launch Library or xAI call this tick (skipped=${b.res && b.res.skipped})`);
    // a cadence skip before the gate must not stamp
    const c = await tick({ state: a.saved, at: t1 + 10 * M, results: numbered });
    check(c.res && c.res.skipped === true && c.calls.stamp === 0 && c.saved.lastRunAt === iso(t1),
      `numbered: skipped tick does not stamp lastRunAt (stamp=${c.calls.stamp}, lastRunAt=${c.saved.lastRunAt})`);
  }

  // ── 6. replay: today's live LL2 order (HLS LEO Demo first), off-window ─
  console.log("\n── replay: frozen live LL2 order (HLS LEO Demo first), off-window ticks");
  {
    const t1 = far;
    let st = clone(prev0);
    const a = await tick({ state: st, at: t1, results: unnumbered });
    check(a.saved.lastRunAt === iso(t1) && a.calls.fetch === 1 && a.res && a.res.unresolved === true,
      `replay tick 0: runs, lastRunAt recorded, HLS-first list unresolved (lastRunAt=${a.saved.lastRunAt})`);
    st = a.saved;
    const at5 = await tick({ state: st, at: t1 + 5 * M, results: unnumbered });
    check(at5.res && at5.res.skipped === true && at5.calls.fetch === 0 && SKIP.test(at5.logs),
      "replay +5 min: exits early — no Launch Library or xAI call this tick");
    const at10 = await tick({ state: st, at: t1 + 10 * M, results: unnumbered });
    check(at10.res && at10.res.skipped === true && at10.calls.fetch === 0 && SKIP.test(at10.logs),
      "replay +10 min: exits early — no Launch Library or xAI call this tick");
    const at12 = await tick({ state: st, at: t1 + 12 * M, results: unnumbered });
    check(at12.res && at12.res.skipped === true && at12.calls.fetch === 0 && SKIP.test(at12.logs),
      "replay +12 min: exits early — no Launch Library or xAI call this tick (< 13 min jitter grace)");
    const at13 = await tick({ state: st, at: t1 + 13 * M, results: unnumbered });
    check(at13.res && !at13.res.skipped && at13.calls.fetch === 1 && at13.saved.lastRunAt === iso(t1 + 13 * M),
      `replay +13 min: runs again (13-min jitter grace), lastRunAt updated (${at13.saved.lastRunAt})`);
    // From a stamp at t1, a tick at +15 min also runs (Scripto's 15-min wording); checked on a fresh copy so +13 does not interfere
    const at15 = await tick({ state: a.saved, at: t1 + 15 * M, results: unnumbered });
    check(at15.res && !at15.res.skipped && at15.calls.fetch === 1 && at15.saved.lastRunAt === iso(t1 + 15 * M),
      `replay +15 min (from tick-0 stamp): runs again, lastRunAt updated (${at15.saved.lastRunAt})`);
  }

  check(side.fetch === 0 && side.fcm === 0,
    `offline: no real fetch / firebase / fcm-send / test-push / send-oneoff (fetch=${side.fetch}, fcm=${side.fcm})`);

  console.log(`\n${pass} passed, ${fail} failed (offline — frozen fixtures, sim clock, nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
