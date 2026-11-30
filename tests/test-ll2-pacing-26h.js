/* PREVIEW (full-app) p21 (Scripto 19:04 UK, option a — pacing): a deterministic 26 h launch-window sim. Real check-flights run()
   every 5 min (cadence 5) with fixed-seed dispatch jitter (all inside the 13-min grace), check-road's hourly Launch Library read
   in the same job, one shared in-memory ll2-cache store, stubbed fetch, sim clock. Asserts:
     1. ≤ 10 Launch Library network calls in every rolling hour (checked at every call instant);
     2. no checker tick is served data older than 5m30s unless the cap is truly exhausted — and the count of such cap ticks (target 0);
     3. never two reuses in a row per caller.
   Prints max staleness and a calls-per-hour histogram. Offline: nothing fetched, sent or written.
   node tests/test-ll2-pacing-26h.js [seed]     (or LL2_PACING_SEED=<n>; default 20261205. LL2_PACING_LATE_EVERY=<k> makes every k-th
   tick a 9-min-late dispatch (default 53). LL2_PACING_SIM_ROOT=<full-app dir> runs the same sim against another tree.)
   p22 (Scripto 19:11 UK): reserve at 7; "0 cap ticks serve data older than 5m30s" is a hard assertion. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; process.env.CHECKER_FORCE = "1"; // ticks are driven by the sim clock below
const path = require("path");
const ROOT = path.resolve(process.env.LL2_PACING_SIM_ROOT || path.join(__dirname, ".."));
const LC = require(path.join(ROOT, "scripts", "ll2-cache.js")), CF = require(path.join(ROOT, "scripts", "check-flights.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const M = 60e3, H = 3600e3, T0 = Date.parse("2026-12-05T12:00:00Z"), START = T0 - 24 * H, END = T0 + 2 * H, iso = (t) => new Date(t).toISOString();
const LIST = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list", DETAIL = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=5&mode=detailed";
const launch = { name: "Starship | Flight 16", url: "mock://f16", net: iso(T0), status: { abbrev: "Go" }, net_precision: { abbrev: "SEC" }, pad: { name: "Orbital Launch Pad 2" }, rocket: { configuration: { variant: "V3" } } };
const SEED = Number(process.argv[2] || process.env.LL2_PACING_SEED || 20261205), LATE_EVERY = Number(process.env.LL2_PACING_LATE_EVERY || 53);
let seed = SEED; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); // fixed-seed LCG
const roadOpts = LC.optsFor ? LC.optsFor(5, "check-road") : { maxAgeMs: LC.maxAgeForCadence ? LC.maxAgeForCadence(5) : (LC.FRESH_5MIN_MS || 0) };
(async () => {
  const store = LC.memoryStore(); let clock = START; const net = [], served = [];
  const fetchJson = async (u) => { net.push({ t: clock, u }); return { results: [launch] }; };
  const origGet = LC.get; let caller = null;
  LC.get = async (url, o) => { const st = store.peek(); try { const r = await origGet(url, o); served.push({ t: clock, caller, source: r.source, ageMs: r.ageMs, n: (st && st.calls || []).filter((c) => clock - Date.parse(c) < H).length }); return r; }
    catch (e) { served.push({ t: clock, caller, source: e.ll2Cache || "error", ageMs: null }); throw e; } };
  let state = { n: 16, status: "confirmed", raw: "Go", date: iso(T0), precision: "SEC", checkedAt: iso(START - 5 * M), livestreamNotifiedFor: iso(T0) };
  const deps = { now: () => clock, fetchJson, ll2Store: store, loadState: async () => JSON.parse(JSON.stringify(state)), saveState: async (s) => { state = s; }, push: async () => { throw new Error("no push expected"); },
    readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({ headline: "x" }), readRoad: () => ({}), flagReview: () => {} };
  const quiet = async (f) => { const lg = console.log; console.log = () => {}; try { return await f(); } finally { console.log = lg; } };
  let prevActual = -Infinity, lastRoad = -Infinity, ticks = 0, pushes = 0;
  for (let i = 0; START + i * 5 * M < END; i++) {
    const base = START + i * 5 * M; let jit = Math.floor(rnd() * 170e3); if (i % LATE_EVERY === 17 % LATE_EVERY) jit = 9 * M; // a few late dispatches (< 13-min grace)
    clock = Math.max(base + jit, prevActual + 40e3); prevActual = clock; ticks++;
    caller = "check-flights"; const res = await quiet(() => CF.run(deps)); if (res && res.notification) pushes++;
    clock += 20e3; // check-road runs after check-flights in the same job; its Launch Library read is hourly (ll2EveryMin 60)
    if (clock - lastRoad >= H) { lastRoad = clock; caller = "check-road"; try { await LC.get(DETAIL, { store, fetchJson, now: () => clock, ...roadOpts }); } catch {} }
  }
  LC.get = origGet;
  // 1. rolling hour at every call instant
  let worst = 0, worstAt = null; for (const a of net) { const k = net.filter((b) => b.t > a.t - H && b.t <= a.t).length; if (k > worst) { worst = k; worstAt = a.t; } }
  check(worst <= 10, `1. ≤ 10 Launch Library network calls in every rolling hour (worst ${worst}${worstAt ? " at " + iso(worstAt) : ""}; ${net.length} calls over ${ticks} check-flights ticks + ${served.filter((s) => s.caller === "check-road").length} check-road reads)`);
  // 2. staleness
  const old = served.filter((s) => s.source !== "network" && (s.ageMs == null || s.ageMs > 5.5 * M));
  const capOld = old.filter((s) => s.source === "cap-cache"), otherOld = old.filter((s) => s.source !== "cap-cache");
  const maxAge = Math.max(0, ...served.filter((s) => s.ageMs != null).map((s) => s.ageMs));
  check(otherOld.length === 0, `2. no tick served data older than 5m30s except at an exhausted cap (${otherOld.length} such ticks${otherOld.length ? ": " + otherOld.slice(0, 3).map((s) => `${s.caller} ${s.source} ${Math.round(s.ageMs / 1000)}s @${iso(s.t)}`).join("; ") : ""})`);
  const capAll = served.filter((s) => s.source === "cap-cache");
  check(capOld.length === 0, `2. cap ticks serving data older than 5m30s: ${capOld.length} of ${capAll.length} cap ticks${capAll.length ? " — " + capAll.map((s) => `${s.caller} ${Math.round(s.ageMs / 1000)} s old @${iso(s.t).slice(5, 16)}Z`).join(", ") : ""}`);
  if (process.env.LL2_PACING_TRACE) for (const c of capAll) for (const s of served.filter((x) => x.t > c.t - 35 * M && x.t <= c.t)) console.log(`   ${iso(s.t).slice(5, 19)} ${s.caller} ${s.source} age ${s.ageMs == null ? "-" : Math.round(s.ageMs / 1000) + "s"} hour-count-before ${s.n}`);
  // 3. no two reuses in a row per caller
  let pairs = 0; const by = {}; for (const s of served) { const reuse = s.source !== "network"; if (reuse && by[s.caller]) pairs++; by[s.caller] = reuse; }
  check(pairs === 0, `3. never two reuses in a row per caller (${pairs} back-to-back reuses)`);
  check(pushes === 0, `same Launch Library data all along → no push (${pushes})`);
  // report
  const src = {}; for (const s of served) src[`${s.caller}:${s.source}`] = (src[`${s.caller}:${s.source}`] || 0) + 1;
  console.log(`\nseed ${SEED}, late tick every ${LATE_EVERY}th; worst rolling hour ${worst}; stale cap ticks ${capOld.length}; cap ticks ${capAll.length}; back-to-back reuses ${pairs}`);
  console.log(`max staleness served: ${Math.round(maxAge / 1000)} s (${(maxAge / 60e3).toFixed(2)} min); sources: ${JSON.stringify(src)}`);
  const hist = {}; for (let h = START; h < END; h += H) { const k = net.filter((n) => n.t >= h && n.t < h + H).length; hist[k] = (hist[k] || 0) + 1; }
  console.log(`calls per clock hour (26 h): ${Object.keys(hist).sort((a, b) => a - b).map((k) => `${k}/h × ${hist[k]}`).join(", ")}`);
  const roll = {}; for (const a of net) { const k = net.filter((b) => b.t > a.t - H && b.t <= a.t).length; roll[k] = (roll[k] || 0) + 1; }
  console.log(`rolling-hour count at each call instant: ${Object.keys(roll).sort((a, b) => a - b).map((k) => `${k}: ${roll[k]}`).join(", ")}`);
  console.log(`\n${pass} passed, ${fail} failed (offline sim — nothing fetched, sent or written)`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
