/* PREVIEW (full-app) p19b (Scripto 18:24 UK): the shared Launch Library cache doc app-state/ll2-cache is written inside a
   Firestore runTransaction — read, check the 10-per-rolling-hour cap, record the call — so two writers can't undercount.
   Mock Firestore with optimistic-concurrency runTransaction semantics (a commit whose read is stale retries the whole function).
   Offline: nothing fetched, sent or written. node tests/test-ll2-cache-txn.js */
const path = require("path");
const LC = require(path.join(__dirname, "..", "scripts", "ll2-cache.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const M = 60e3, T0 = Date.parse("2026-12-05T12:00:00Z"), iso = (t) => new Date(t).toISOString();
const URL_ = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list";
const tick = () => new Promise((r) => setImmediate(r));
function mockFirestore(init = null, { txn = true } = {}) {
  const doc = { v: 0, data: init ? { state: JSON.stringify(init) } : null }; const stats = { attempts: 0, retries: 0, commits: 0 };
  const snap = () => ({ exists: !!doc.data, data: () => doc.data });
  const ref = { get: async () => { await tick(); return snap(); }, set: async (d) => { await tick(); doc.data = d; doc.v++; } };
  const db = !txn ? {} : { runTransaction: async (fn) => {
    for (let i = 0; i < 10; i++) {
      stats.attempts++; let readV = null, write = null;
      const tx = { get: async (r) => { await tick(); readV = doc.v; return snap(); }, set: (r, d) => { write = d; } };
      const out = await fn(tx); await tick();                    // both writers have read before either commits
      if (write && readV !== doc.v) { stats.retries++; continue; } // conflicting concurrent write → retry with a fresh read
      if (write) { doc.data = write; doc.v++; stats.commits++; } return out;
    }
    throw new Error("ABORTED: too much contention"); } };
  ref.firestore = db; return { ref, db, doc, stats, state: () => (doc.data ? JSON.parse(doc.data.state) : null) };
}
const counted = () => { const f = async () => { f.n++; await tick(); return { results: [{ n: f.n }] }; }; f.n = 0; return f; };
(async () => {
  // 1. two writers in the same instant, empty doc → both take a slot, the count is exact (2), one transaction retried
  { const fs1 = mockFirestore(); const store = LC.firestoreStore(fs1.ref, fs1.db); const fj = counted();
    const [a, b] = await Promise.all([LC.get(URL_, { store, fetchJson: fj, now: () => T0 }), LC.get(URL_, { store, fetchJson: fj, now: () => T0 })]);
    const s = fs1.state();
    check(s.calls.length === 2 && fj.n === 2, `two writers in the same instant → 2 call timestamps recorded, 2 network calls (calls ${s.calls.length}, network ${fj.n})`);
    check(fs1.stats.retries >= 1, `the conflicting concurrent write was retried (${fs1.stats.retries} retr${fs1.stats.retries === 1 ? "y" : "ies"}, ${fs1.stats.attempts} attempts)`);
    check(a.source === "network" && b.source === "network" && s.entries[URL_], "both got network data; the entry is in the shared doc"); }
  // control: the same race without a transaction (plain read → write) loses a timestamp — what the fix prevents
  { const fs0 = mockFirestore(null, { txn: false }); const store = LC.firestoreStore(fs0.ref, fs0.db); const fj = counted();
    await Promise.all([LC.get(URL_, { store, fetchJson: fj, now: () => T0 }), LC.get(URL_, { store, fetchJson: fj, now: () => T0 })]);
    check(fs0.state().calls.length === 1 && fj.n === 2, `control without runTransaction: 2 network calls but only ${fs0.state().calls.length} recorded (the undercount)`); }
  // 2. 9 calls in the last hour + two simultaneous writers → exactly one gets the 10th slot, the other gets cached data
  { const init = { calls: Array.from({ length: 9 }, (_, i) => iso(T0 - (i + 1) * 5 * M)), entries: { [URL_]: { at: iso(T0 - 5 * M), json: JSON.stringify({ results: [{ n: "cached" }] }) } }, backoffUntil: null };
    const fs2 = mockFirestore(init); const store = LC.firestoreStore(fs2.ref, fs2.db); const fj = counted();
    const rs = await Promise.all([LC.get(URL_, { store, fetchJson: fj, now: () => T0 }), LC.get(URL_, { store, fetchJson: fj, now: () => T0 })]);
    const src = rs.map((r) => r.source).sort();
    check(fj.n === 1 && src[0] === "cap-cache" && src[1] === "network", `at 9 calls, two simultaneous writers → one network slot, one cached (network ${fj.n}, sources ${src.join(" + ")})`);
    check(fs2.state().calls.length === 10, `count exact at the cap: 10 (got ${fs2.state().calls.length})`);
    const cachedOne = rs.find((r) => r.source === "cap-cache"); check(cachedOne && cachedOne.data.results[0].n === "cached", "the writer that lost the slot got the last good data");
    const r3 = await LC.get(URL_, { store, fetchJson: fj, now: () => T0 + M }); check(r3.source === "cap-cache" && fj.n === 1, "a third caller a minute later → cap, cached, no network"); }
  // 3. Firestore unavailable (runTransaction throws) → same as before: no crash, empty state, the call goes ahead
  { const fsx = mockFirestore(); const db = { runTransaction: async () => { throw new Error("UNAVAILABLE"); } }; const store = LC.firestoreStore(fsx.ref, db); const fj = counted();
    let r = null, threw = null; try { r = await LC.get(URL_, { store, fetchJson: fj, now: () => T0 }); } catch (e) { threw = e.message; }
    check(!threw && r && r.source === "network" && fj.n === 1, `Firestore unavailable → no crash, Launch Library data as before (${threw || r.source})`); }
  // 4. memory / file stores unchanged (sequential behaviour; full coverage in tests/test-ll2-cap.js)
  { const store = LC.memoryStore(); const fj = counted();
    for (let i = 0; i < 11; i++) await LC.get(URL_, { store, fetchJson: fj, now: () => T0 + i * M });
    check(fj.n === 10 && store.peek().calls.length === 10, `memory store: 11 sequential calls → 10 network, 10 recorded (network ${fj.n})`); }
  console.log(`\n${pass} passed, ${fail} failed (offline — mock Firestore, nothing fetched, sent or written)`); process.exit(fail ? 1 : 0);
})();
