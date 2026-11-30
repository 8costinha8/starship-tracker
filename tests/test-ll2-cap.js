/* PREVIEW (full-app) p19: shared Launch Library cache + rate cap (scripts/ll2-cache.js) across check-flights and check-road.
   p20 (Tusk B1): the mission-alert watcher's live veto reads Launch Library DIRECTLY — outside the cache and the cap. Sim clock, stubbed fetch, in-memory shared store. Offline: nothing fetched, sent or written.
   node tests/test-ll2-cap.js */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; process.env.CHECKER_FORCE = "1"; // cadence has its own tests; here every tick runs
const path = require("path");
const S = path.join(__dirname, "..", "scripts");
const LC = require(path.join(S, "ll2-cache.js")), CF = require(path.join(S, "check-flights.js")), MA = require(path.join(S, "mission-alert.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const M = 60e3, H = 3600e3, T0 = Date.parse("2026-12-05T12:00:00Z"), iso = (t) => new Date(t).toISOString();
const LIST = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list", DETAIL = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=5&mode=detailed";
const launch = (abbrev = "Go", net = iso(T0)) => ({ name: "Starship | Flight 16", url: "mock://f16", net, status: { abbrev }, net_precision: { abbrev: "SEC" }, pad: { name: "Orbital Launch Pad 2" }, rocket: { configuration: { variant: "V3" } } });
const quiet = async (f) => { const lg = console.log; console.log = () => {}; try { return await f(); } finally { console.log = lg; } };
(async () => {
  check(LC.LL2_CAP_PER_HOUR === 10 && LC.PACE_RESERVE_AT === 7 && LC.PACE_MAX_AGE_MS === 5.5 * M && LC.FRESH_OUTSIDE_MS === 8 * M && LC.maxAgeForCadence(5) === 0 && LC.maxAgeForCadence(15) === 8 * M
    && LC.optsFor(5, "check-flights").pace === "check-flights" && LC.optsFor(15, "check-flights").pace === undefined, "cap 10 / rolling hour; 5-min window = pacing (reserve at 7, ≤ 5m30s), < 8 min reuse outside it");
  // 1. check-flights + check-road on one shared store, plus the watcher reading directly every minute, 3 h near launch:
  //    never > 10 cache-routed network calls in any rolling hour; the watcher's reads never touch the store
  { const store = LC.memoryStore(); const net = []; let clock = T0 - 2 * H; let status = "Go";
    const fetchJson = async (u) => { net.push({ t: clock, u }); return { results: [launch(status)] }; };
    const maNet = []; const rawFetch = async (u) => { maNet.push({ t: clock, u }); return { ok: true, status: 200, json: async () => ({ results: [launch(status)] }) }; };
    let state = { n: 16, status: "confirmed", raw: "Go", date: iso(T0), precision: "SEC", checkedAt: iso(clock - 5 * M), livestreamNotifiedFor: iso(T0) }; const pushes = [];
    const cfDeps = () => ({ now: () => clock, fetchJson, ll2Store: store, loadState: async () => JSON.parse(JSON.stringify(state)), saveState: async (s) => { state = s; }, push: async (n) => pushes.push(n), readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({ headline: "x" }), readRoad: () => ({}), flagReview: () => {} });
    let liveNull = 0, cfErr = 0, storeTouchedByWatcher = 0;
    for (let i = 0; i < 180; i++, clock += M) {
      if (i % 5 === 0) { try { await quiet(() => CF.run(cfDeps())); } catch { cfErr++; } }                                   // check-flights, every 5 min
      if (i % 5 === 0) { try { await LC.get(DETAIL, { store, fetchJson, now: () => clock, ...LC.optsFor(5, "check-road") }); } catch {} } // check-road (same job)
      const callsBefore = JSON.stringify(store.peek());
      const v = await MA.liveStatusFromLL2(16, rawFetch, 5000, { store, now: () => clock });                                  // watcher, every minute (a store passed in is ignored)
      if (JSON.stringify(store.peek()) !== callsBefore) storeTouchedByWatcher++;
      if (v === null) liveNull++;
    }
    let worst = 0; for (const a of net) worst = Math.max(worst, net.filter((b) => b.t >= a.t && b.t < a.t + H).length);
    check(worst <= 10, `check-flights + check-road × 3 h on a sim clock: at most 10 cache-routed Launch Library calls in any rolling hour (worst ${worst}; ${net.length} in total vs ${36 + 36} requests)`);
    check(cfErr === 0, `cap reached → check-flights gets cached data, nothing throws (errors ${cfErr})`);
    check(maNet.length === 180 && liveNull === 0 && storeTouchedByWatcher === 0, `watcher: a direct read every time (${maNet.length}/180), none null, outside the cap — the shared store was never read-modified by it (${storeTouchedByWatcher} changes)`);
    check(pushes.length === 0, `same Launch Library data all along → no push from cached reads (got ${pushes.length})`);
    const s = store.peek(); check(Array.isArray(s.calls) && s.calls.length <= 10 && s.entries[LIST] && s.entries[DETAIL], "call timestamps + one entry per URL live in the shared state");
  }
  // 2a. inside the 5-min window: pacing (p21). Fresh by default; reuse the previous tick's reading only at ≥ PACE_RESERVE_AT calls this hour
  //     (p22: ≥ 7) and ≤ 5m30s old; never two reuses in a row per caller (tracked in the shared state); cap 10 → stale fallback
  { const fj = (box) => async () => { box.n++; return { v: box.n }; };
    const at = (k) => Array.from({ length: k }, (_, i) => new Date(T0 - (i + 1) * 5 * M).toISOString());
    let box = { n: 0 }, store = LC.memoryStore({ calls: at(6), entries: { [LIST]: { at: new Date(T0 - M).toISOString(), json: '{"v":0}' } } });
    let r = await LC.get(LIST, { store, fetchJson: fj(box), now: () => T0, ...LC.optsFor(5, "check-flights") });
    check(r.source === "network" && box.n === 1, `pacing: 6 calls this hour → fresh read even with a 1-min-old reading (${r.source})`);
    r = await LC.get(LIST, { store, fetchJson: fj(box), now: () => T0 + 5 * M, ...LC.optsFor(5, "check-flights") });
    check(r.source === "paced-cache" && box.n === 1 && r.ageMs === 5 * M && store.peek().pace["check-flights"].last === "reuse", `pacing: 7 calls + previous tick's reading (5 min old) → reused, decision stored (${r.source}, ${r.ageMs / M} min)`);
    r = await LC.get(LIST, { store, fetchJson: fj(box), now: () => T0 + 5 * M + 30e3, ...LC.optsFor(5, "check-flights") });
    check(r.source === "network" && box.n === 2, `pacing: never two reuses in a row → fresh read (${r.source})`);
    r = await LC.get(LIST, { store, fetchJson: fj(box), now: () => T0 + 5 * M + 30e3 + 5.5 * M + 1000, ...LC.optsFor(5, "check-flights") });
    check(r.source === "network" && box.n === 3, `pacing: reading 5m31s old → fresh read, not reused (${r.source})`);
    const s2 = LC.memoryStore({ calls: at(7), entries: { [LIST]: { at: new Date(T0 - 2 * M).toISOString(), json: '{"v":0}' } }, pace: { "check-flights": { last: "reuse" } } });
    r = await LC.get(LIST, { store: s2, fetchJson: fj(box), now: () => T0, ...LC.optsFor(5, "check-road") });
    check(r.source === "paced-cache" && s2.peek().pace["check-flights"].last === "reuse" && s2.peek().pace["check-road"].last === "reuse", `pacing is per caller: check-flights' last reuse doesn't block check-road's (${r.source})`);
    box = { n: 0 }; store = LC.memoryStore({ calls: at(10), entries: { [LIST]: { at: new Date(T0 - 5 * M).toISOString(), json: '{"v":0}' } }, pace: { "check-flights": { last: "reuse" } } });
    r = await LC.get(LIST, { store, fetchJson: fj(box), now: () => T0, ...LC.optsFor(5, "check-flights") });
    check(r.source === "cap-cache" && box.n === 0, `pacing: cap fully used (10) → the stale fallback, no network (${r.source})`); }
  // 2b. outside the window (cadence 15): < 8 min → cache, ≥ 8 min → network
  { const store = LC.memoryStore(); let n = 0, t = T0; const fj = async () => { n++; return { v: n }; }; const age = LC.maxAgeForCadence(15);
    await LC.get(LIST, { store, fetchJson: fj, now: () => t, maxAgeMs: age });
    let r = await LC.get(LIST, { store, fetchJson: fj, now: () => t + 7 * M + 59e3, maxAgeMs: age });
    check(n === 1 && r.source === "fresh-cache", `outside the window: 7m59s later → cached response, no network (calls ${n}, ${r.source})`);
    r = await LC.get(LIST, { store, fetchJson: fj, now: () => t + 8 * M, maxAgeMs: age });
    check(n === 2 && r.source === "network", `outside the window: 8 min later → network (calls ${n}, ${r.source})`);
    r = await LC.get(LIST, { store, fetchJson: fj, now: () => t + 9 * M, maxAgeMs: 0 });
    check(n === 3 && r.source === "network", "maxAge 0 → network each call while under the cap"); }
  // 3. cap: the 11th call within an hour uses the cache; an hour after the first call the window frees up
  { const store = LC.memoryStore(); let n = 0, t = T0; const fj = async () => ({ v: ++n });
    for (let i = 0; i < 10; i++) { await LC.get(LIST, { store, fetchJson: fj, now: () => t + i * M }); }
    let r = await LC.get(LIST, { store, fetchJson: fj, now: () => t + 10 * M });
    check(n === 10 && r.source === "cap-cache" && r.data.v === 10, `11th call inside the hour → cached data (network ${n}, ${r.source}, data v${r.data.v})`);
    r = await LC.get(LIST, { store, fetchJson: fj, now: () => t + H });
    check(n === 11 && r.source === "network", `oldest call 60 min old → a network call again (network ${n}, ${r.source})`);
    const empty = LC.memoryStore({ calls: Array.from({ length: 10 }, (_, i) => iso(t - i * M)), entries: {} });
    let threw = null; try { await LC.get(LIST, { store: empty, fetchJson: fj, now: () => t }); } catch (e) { threw = e.ll2Cache; }
    check(threw === "cap-cache" && n === 11, "cap reached with nothing cached → a clear 'unavailable' error, no network call"); }
  // 4. HTTP 429: backoff recorded in the shared state (Retry-After), last good data kept, no network until it ends
  { const store = LC.memoryStore(); let n = 0, t = T0, mode = "ok"; const fj = async () => { n++; if (mode === "429") { const e = new Error("HTTP 429"); e.status = 429; e.retryAfter = "600"; throw e; } return { v: n }; };
    await LC.get(LIST, { store, fetchJson: fj, now: () => t }); mode = "429"; t += 5 * M;
    let r = await LC.get(LIST, { store, fetchJson: fj, now: () => t });
    check(r.source === "429-cache" && r.data.v === 1 && store.peek().backoffUntil === iso(t + 600e3), `429 → last good data, backoffUntil = now + Retry-After 600 s (${store.peek().backoffUntil})`);
    r = await LC.get(LIST, { store, fetchJson: fj, now: () => t + 9 * M });
    check(n === 2 && r.source === "backoff-cache", `during the backoff → no network call, cached data (network ${n}, ${r.source})`);
    mode = "ok"; r = await LC.get(LIST, { store, fetchJson: fj, now: () => t + 10 * M });
    check(n === 3 && r.source === "network" && !store.peek().backoffUntil, "backoff over → network again, backoff cleared");
    const s2 = LC.memoryStore(); const e429 = async () => { const e = new Error("HTTP 429"); e.status = 429; throw e; };
    let threw = null; try { await LC.get(LIST, { store: s2, fetchJson: e429, now: () => t }); } catch (e) { threw = e.ll2Cache; }
    check(threw === "429-cache" && s2.peek().backoffUntil === iso(t + LC.DEFAULT_BACKOFF_MS), "429 with no Retry-After and nothing cached → default 15-min backoff, 'unavailable' error"); }
  // 5. check-flights on a 429: no push, no crash, saved state untouched; the watcher gets null (no veto from stale guesses)
  { const store = LC.memoryStore({ calls: [], entries: { [LIST]: { at: iso(T0 - 6 * H), json: JSON.stringify({ results: [launch("Go", iso(T0))] }) } } });
    const prev = { n: 16, status: "confirmed", raw: "Go", date: iso(T0 - H), precision: "SEC", checkedAt: iso(T0 - 6 * H - 5 * M) }; let saved = null, pushed = 0;
    const res = await quiet(() => CF.run({ now: () => T0 - 6 * H + 15 * M, ll2Store: store, fetchJson: async () => { const e = new Error("HTTP 429"); e.status = 429; e.retryAfter = "120"; throw e; },
      loadState: async () => ({ ...prev }), saveState: async (s) => { saved = s; }, push: async () => { pushed++; }, readAppJs: () => "", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({}), readRoad: () => ({}), flagReview: () => {} }));
    check(res && res.notification === null && pushed === 0 && saved === null, `check-flights on HTTP 429 → no push, no crash, saved state untouched (pushed ${pushed}, saved ${saved ? "yes" : "no"})`);
    check(store.peek().backoffUntil === iso(T0 - 6 * H + 15 * M + 120e3), "…and the backoff is in the shared state for check-road too");
    const before = JSON.stringify(store.peek()); let maReads = 0;
    const v = await MA.liveStatusFromLL2(16, async () => { maReads++; return { ok: true, status: 200, json: async () => ({ results: [launch("Hold")] }) }; }, 5000, { store, now: () => T0 - 6 * H + 16 * M });
    check(v && v.status === "Hold" && maReads === 1 && JSON.stringify(store.peek()) === before, `watcher during the checkers' backoff → its own direct read (live 'Hold', not the cached 'Go'), store untouched (reads ${maReads}, status ${v && v.status})`); }
  console.log(`\n${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`); process.exit(fail ? 1 : 0);
})();
