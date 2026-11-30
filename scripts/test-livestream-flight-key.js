/* PREVIEW (full-app) rehearsal fix test. Offline and pure: push-gate.staleCheck + push-policy.decide only. Nothing is fetched or sent.
   An F16 "📡 Livestream ready" must not be stale / a duplicate because of Flight 15's sent 13 Nov row (key starship|livestream|13 Nov);
   a repeat for the same flight on the same day is still a duplicate. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
const path = require("path");
const gate = require("./push-gate.js"), pp = require("./push-policy.js");
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const F15 = { title: "📡 Livestream ready", body: "Liftoff in 60 min - tap to watch", verdict: "sent", sent_at: "2026-11-13T21:45:48.529Z", at: "2026-11-13T21:45:48.529Z", key: "starship|livestream|13 Nov" };
const hist = [F15], vehicles = ["B23", "S43"];
const mk = (at) => ({ title: "📡 Livestream ready", body: "Liftoff in 60 min - tap to watch", at, sent_at: at });
for (const at of ["2026-12-15T21:30:00.000Z", "2027-11-13T21:30:00.000Z"]) {
  const n = mk(at), st = gate.staleCheck(n, hist, { vehicles, flight: 16 }), d = pp.decide(n, hist, { now: Date.parse(at), vehicles, flight: 16 });
  check(st.cls.key.startsWith("F16|livestream|"), `F16 livestream keyed on its flight (${st.cls.key})`);
  check(!st.stale, `F16 livestream at ${at} not stale because of Flight 15's 13 Nov row`);
  check(d.push === true, `F16 livestream at ${at} passes the push policy (${d.reason})`);
}
const sent16 = { ...mk("2026-12-15T21:30:00.000Z"), verdict: "sent", key: "F16|livestream|15 Dec" };
const d2 = pp.decide(mk("2026-12-15T21:40:00.000Z"), hist.concat([sent16]), { now: Date.parse("2026-12-15T21:40:00.000Z"), vehicles, flight: 16 });
check(d2.push === false && /duplicate F16\|livestream\|15 Dec/.test(d2.reason), `same-flight same-day repeat still a duplicate (${d2.reason})`);
check(pp.classify(mk("2026-12-15T21:30:00.000Z"), { vehicles }).key === "starship|livestream|15 Dec", "no flight known: old key kept (unchanged behaviour)");
// real live history, if present
try { const live = require(path.join(__dirname, "..", "notifications.json")).pushes; const st = gate.staleCheck(mk("2026-12-15T21:30:00.000Z"), live, { vehicles, flight: 16 }); check(!st.stale, `against notifications.json (${live.length} rows): not stale`); } catch (e) { console.log("(notifications.json not present: skipped)"); }
console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched or sent)`);
process.exit(fail ? 1 : 0);
