/* PREVIEW (full-app) p16 hold announcement test. Offline: dry run, push() is a stub that only records, no network, no Firebase,
   nothing sent or committed. Drives check-flights.run() through each hold sim's poll sequence (sim/<name>/polls.json):
   (a) hold-then-resched, (b) hold-then-launch, (c) hold-then-scrub, hold-clears-same-window. Exactly one hold push per hold,
   key hold:F<n>:<held T-0 ISO UTC> in the checker's saved state (pushKeys); scrub / liftoff win in the same run.
   ROOT_DIR=<tree> runs it against another tree (e.g. 0279b90's). */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; process.env.DATE_DEBOUNCE = process.env.DATE_DEBOUNCE || "";
const fs = require("fs"), path = require("path");
const ROOT = process.env.ROOT_DIR ? path.resolve(process.env.ROOT_DIR) : path.join(__dirname, "..");
const CF = require(path.join(ROOT, "scripts", "check-flights.js"));
// PROD PORT: prod has no sim/ folders, so the 4 hold sims come from Proof's frozen copies of 92db285's full-app/sim (byte-identical)
const SIM_DIR = path.join(__dirname, "..", "sim"), FROZEN = path.join(__dirname, "..", "tests", "fixtures", "hold-announce", "proto-92db285");
const SIMS = fs.existsSync(path.join(SIM_DIR, "hold-then-resched", "polls.json")) ? SIM_DIR : FROZEN; // fixtures always from this tree
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const KEY = "hold:F16:2026-12-01T12:00:00Z", HOLD = "⚠️ Launch on hold / New time TBC";
const launch = (abbrev, net, prec) => ({ name: "Starship | Flight 16", url: "mock://f16", net, status: { abbrev }, net_precision: { abbrev: prec }, pad: { name: "Orbital Launch Pad 2" }, rocket: { configuration: { variant: "V3" } } });
async function runOnce(state, l, at) {
  const got = []; let saved = clone(state);
  const deps = { now: () => Date.parse(at), fetchJson: async () => ({ results: [l] }), loadState: async () => clone(saved), saveState: async (s) => { saved = s; },
    push: async (n) => got.push(`${n.title} / ${n.body}`), // stub: dry run, never sent
    readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({ headline: "x" }), readRoad: () => ({}), flagReview: () => {} };
  const log = console.log; console.log = () => {}; try { await CF.run(deps); } finally { console.log = log; }
  return { got, state: saved };
}
async function seq(seed, polls) { let st = clone(seed); const out = [];
  for (const p of polls) { const r = await runOnce(st, launch(p.status, p.net, p.precision), p.at); st = r.state; out.push(r.got); }
  return { out, state: st }; }
const holdCount = (out) => out.flat().filter((s) => s === HOLD).length;
(async () => {
  for (const name of ["hold-then-resched", "hold-then-launch", "hold-then-scrub", "hold-clears-same-window"]) {
    const fx = JSON.parse(fs.readFileSync(path.join(SIMS, name, "polls.json"), "utf8"));
    const { out, state } = await seq(fx.seed, fx.polls);
    fx.polls.forEach((p, i) => { const want = p.expect ? [`${p.expect[0]} / ${p.expect[1]}`] : [];
      check(JSON.stringify(out[i]) === JSON.stringify(want), `${name} poll ${i + 1} (${p.at} ${p.status}${p.net !== fx.seed.date ? ` → ${p.net}` : ""}): ${want.length ? `"${want[0]}"` : "no push"} (got ${JSON.stringify(out[i])})`); });
    check(holdCount(out) === 1, `${name}: exactly one hold push (got ${holdCount(out)})`);
    check(out.every((g) => g.length <= 1), `${name}: never two pushes in one run`);
    check(state.pushKeys && state.pushKeys[KEY] && state.pushKeys[KEY].verdict === "sent", `${name}: ${KEY} recorded as sent in the saved state (got ${JSON.stringify(state.pushKeys && state.pushKeys[KEY])})`);
  }
  const go = { n: 16, status: "confirmed", raw: "Go", date: "2026-12-01T12:00:00.000Z", precision: "SEC", checkedAt: "2026-12-01T11:30:00.000Z", livestreamNotifiedFor: "2026-12-01T12:00:00.000Z" };
  const T = go.date;
  // hold then scrub inside one checker window (Hold never polled): the 🚧 only
  let r = await seq(go, [{ at: "2026-12-01T12:05:00Z", status: "TBC", net: "2026-12-03T00:00:00.000Z", precision: "DAY" }]);
  check(JSON.stringify(r.out) === JSON.stringify([["🚧 Launch delayed / Now NET 3 Dec"]]), `hold + scrub in one window → "🚧 Launch delayed" only (got ${JSON.stringify(r.out)})`);
  // Hold posted together with a new T-0 in one poll: the reschedule wins, the held T-0's key is suppressed (recorded, not sent)
  r = await seq(go, [{ at: "2026-12-01T11:55:00Z", status: "Hold", net: "2026-12-01T12:30:00.000Z", precision: "SEC" }]);
  check(JSON.stringify(r.out) === JSON.stringify([["🚧 Launch delayed / Now 1 Dec 12:30"]]), `Hold + new T-0 in one poll → the reschedule push only (got ${JSON.stringify(r.out)})`);
  check(r.state.pushKeys && r.state.pushKeys[KEY] && r.state.pushKeys[KEY].verdict === "suppressed", `…and ${KEY} is marked suppressed, not sent (got ${JSON.stringify(r.state.pushKeys && r.state.pushKeys[KEY])})`);
  // Hold + new date in one run, Launch Library still "Hold" at the new date next run → still only the 🚧 (same hold event)
  r = await seq(go, [{ at: "2026-12-01T11:30:00Z", status: "Hold", net: "2026-12-03T00:00:00.000Z", precision: "DAY" }, { at: "2026-12-01T11:45:00Z", status: "Hold", net: "2026-12-03T00:00:00.000Z", precision: "DAY" }]);
  check(JSON.stringify(r.out) === JSON.stringify([["🚧 Launch delayed / Now NET 3 Dec"], []]), `Hold + scrub in one run, still Hold next run → the 🚧 only, no hold push (got ${JSON.stringify(r.out)})`);
  // (a) variant: on hold, new time posted while Launch Library keeps "Hold" → hold push, reschedule push, no second hold push
  r = await seq(go, [{ at: "2026-12-01T11:50:00Z", status: "Hold", net: T, precision: "SEC" }, { at: "2026-12-01T12:05:00Z", status: "Hold", net: "2026-12-01T12:40:00.000Z", precision: "SEC" }, { at: "2026-12-01T12:20:00Z", status: "Hold", net: "2026-12-01T12:40:00.000Z", precision: "SEC" }]);
  check(JSON.stringify(r.out) === JSON.stringify([[HOLD], ["🚧 Launch delayed / Now 1 Dec 12:40"], []]), `hold, new time posted while still Hold → hold, 🚧, then nothing (got ${JSON.stringify(r.out)})`);
  // hold that clears inside one checker window (never polled): nothing
  r = await seq(go, [{ at: "2026-12-01T11:50:00Z", status: "Go", net: T, precision: "SEC" }]);
  check(JSON.stringify(r.out) === "[[]]", `hold cleared between polls, same T-0 → no push (got ${JSON.stringify(r.out)})`);
  // hold → clear → hold again at the same T-0: still one hold push for that key
  r = await seq(go, [{ at: "2026-12-01T11:45:00Z", status: "Hold", net: T, precision: "SEC" }, { at: "2026-12-01T11:50:00Z", status: "Go", net: T, precision: "SEC" }, { at: "2026-12-01T11:55:00Z", status: "Hold", net: T, precision: "SEC" }]);
  check(holdCount(r.out) === 1 && r.out.flat().length === 1, `hold → clear → hold (same T-0) → one hold push in total (got ${JSON.stringify(r.out)})`);
  // a hold that lasts more than one checker window, then Go on the SAME T-0 → nothing more (no "✅ Launch time confirmed")
  r = await seq(go, [{ at: "2026-12-01T11:30:00Z", status: "Hold", net: T, precision: "SEC" }, { at: "2026-12-01T11:45:00Z", status: "Hold", net: T, precision: "SEC" }, { at: "2026-12-01T11:55:00Z", status: "Go", net: T, precision: "SEC" }]);
  check(JSON.stringify(r.out) === JSON.stringify([[HOLD], [], []]), `longer hold → Go on the same T-0 → nothing after the hold push (got ${JSON.stringify(r.out)})`);
  // the hold push is a milestone in push-policy: it skips the 24 h quiet window (a push went out 30 min earlier) and dedupes on its hold key
  const PP = require(path.join(ROOT, "scripts", "push-policy.js"));
  const at = "2026-12-01T11:45:00.000Z", hist = [{ title: "📡 Livestream ready", body: "Liftoff in 60 min - tap to watch", verdict: "sent", sent_at: "2026-12-01T11:00:00.000Z", at: "2026-12-01T11:00:00.000Z" }];
  const dec = PP.decide ? PP.decide({ title: "⚠️ Launch on hold", body: "New time TBC", at, hold_key: KEY }, hist, { flight: 16, now: Date.parse(at) }) : null;
  check(!!dec && dec.push === true && /milestone/.test(dec.reason), `push-policy: hold push 30 min after another push → pushes as a milestone (got ${JSON.stringify(dec && { push: dec.push, reason: dec.reason })})`);
  const dec2 = PP.decide ? PP.decide({ title: "⚠️ Launch on hold", body: "New time TBC", at, hold_key: KEY }, [...hist, { title: "⚠️ Launch on hold", body: "New time TBC", verdict: "sent", key: KEY, sent_at: at, at }], { flight: 16, now: Date.parse(at) + 60000 }) : null;
  check(!!dec2 && dec2.push === false && /duplicate/.test(dec2.reason), `push-policy: the same hold key again → duplicate, not sent (got ${JSON.stringify(dec2 && { push: dec2.push, reason: dec2.reason })})`);
  // the hold push wording: no reason, no "Now: On hold" generic push
  r = await seq(go, [{ at: "2026-12-01T11:45:00Z", status: "Hold", net: T, precision: "SEC" }]);
  check(!r.out.flat().some((s) => /because|due to|weather|technical|issue|reason/i.test(s)) && !r.out.flat().some((s) => /Now: On hold/.test(s)), `hold push never gives a reason and replaces "⚠️ Flight update / Now: On hold" (got ${JSON.stringify(r.out)})`);
  // the app opens each hold sim without t=
  const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8"), simNow = (appSrc.match(/const SIM_NOW = \{[\s\S]*?\};/) || [""])[0];
  const HOLD_SIMS = ["hold-then-resched", "hold-then-launch", "hold-then-scrub", "hold-clears-same-window"];
  if (SIMS === SIM_DIR) for (const n of HOLD_SIMS) check(simNow.includes(`"${n}":`), `SIM_NOW has "${n}"`);
  else { // PROD PORT: the app.js sim-time line is preview-only; the frozen sim-now.json (from 92db285 app.js) must list every sim, prod app.js none
    const sn = JSON.parse(fs.readFileSync(path.join(FROZEN, "sim-now.json"), "utf8")).sim_now || {};
    for (const n of HOLD_SIMS) check(typeof sn[n] === "string" && !simNow.includes(`"${n}":`), `frozen sim-now.json has "${n}" (${sn[n]}); prod app.js SIM_NOW has no preview hold sim`);
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
