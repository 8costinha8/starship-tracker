/* PREVIEW (full-app) p19 (Scripto 18:13 UK): ONE shared Launch Library cache + rate cap for check-flights, check-road and the
   mission-alert watcher. State = { calls: [ISO…], entries: { <url>: { at, json } }, backoffUntil, last429 }.
   - ≤ LL2_CAP_PER_HOUR (10) network calls per rolling hour across all three (call timestamps live in the shared state);
   - outside the 5-min launch window (cadence 15): a cached response younger than FRESH_OUTSIDE_MS (8 min) is reused;
   - inside it (cadence 5) PACING (p21, Scripto 19:04 UK, option a; replaces p20's 4-min reuse), via optsFor(5, caller) → { pace }:
     fetch fresh by default; reuse the cached reading only when the rolling-hour network count is ≥ PACE_RESERVE_AT (7 since p22, i.e. 3
     slots kept in reserve) AND it is ≤ PACE_MAX_AGE_MS (5m30s, the previous tick's) old AND this caller did not reuse (or fall
     back to cache) on its previous tick. The per-caller last decision lives in the shared state (s.pace[caller]) and is written
     in the same transaction as the cap check. Cap fully used (10) → the existing stale fallback (cap-cache);
   - NOT used by the mission-alert watcher: its live hold/scrub veto reads Launch Library directly, outside this cache and cap
     (p20 B1, Tusk 5675762) — a veto must never act on reused or cap-cached data;
   - cap reached → cached data; HTTP 429 → backoffUntil = now + Retry-After (default 15 min), last good data kept, never throws
     while any cached data exists. No cached data at all → throws (callers already treat that as "Launch Library unavailable").
   Store: where saved state already lives — Firestore app-state/ll2-cache in CI (firestoreStore); a JSON file for local / tests.
   Live data is never committed. */
const fs = require("fs"), path = require("path");
const LL2_CAP_PER_HOUR = 10, CAP_WINDOW_MS = 3600e3, FRESH_OUTSIDE_MS = 8 * 60e3, DEFAULT_BACKOFF_MS = 15 * 60e3;
const PACE_RESERVE_AT = 7, PACE_MAX_AGE_MS = 5.5 * 60e3; // pacing (5-min window only); p22 (Scripto 19:11 UK): reserve at 7 (3 slots)
// inside the window: no age-based reuse (maxAge 0) — pacing decides; outside: 8-min reuse
const maxAgeForCadence = (cadence) => (Number(cadence) === 5 ? 0 : FRESH_OUTSIDE_MS);
const optsFor = (cadence, caller) => (Number(cadence) === 5 ? { maxAgeMs: 0, pace: String(caller || "checker") } : { maxAgeMs: FRESH_OUTSIDE_MS });
const blank = () => ({ calls: [], entries: {}, backoffUntil: null });
const tidy = (s, now) => { s = s && typeof s === "object" ? s : blank(); s.calls = (Array.isArray(s.calls) ? s.calls : []).filter((c) => { const t = Date.parse(c); return Number.isFinite(t) && now - t < CAP_WINDOW_MS; }); s.entries = s.entries && typeof s.entries === "object" ? s.entries : {}; return s; };
// Every store has update(fn): an atomic read-modify-write. fn(raw) → { write: <state>|null, result } and must be pure (a
// transaction may run it more than once). p19b (Scripto 18:24 UK): Firestore does it inside runTransaction, so two writers
// can't both take the last slot or drop each other's call timestamps. Memory / file stores: plain load → fn → save (as before).
const plainUpdate = (st) => async (fn) => { const { write, result } = fn(await st.load()); if (write) await st.save(write); return result; };
function memoryStore(init = null) { let v = init ? JSON.parse(JSON.stringify(init)) : null; const st = { load: async () => (v ? JSON.parse(JSON.stringify(v)) : null), save: async (s) => { v = JSON.parse(JSON.stringify(s)); }, peek: () => v }; st.update = plainUpdate(st); return st; }
function fileStore(p) { const st = { load: async () => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } }, save: async (s) => { try { fs.writeFileSync(p, JSON.stringify(s)); } catch {} } }; st.update = plainUpdate(st); return st; }
const parseDoc = (d) => { try { return d && d.exists && d.data().state ? JSON.parse(d.data().state) : null; } catch { return null; } };
function firestoreStore(ref, db = ref && ref.firestore) {
  const st = { load: async () => { try { return parseDoc(await ref.get()); } catch { return null; } }, save: async (s) => { try { await ref.set({ state: JSON.stringify(s) }); } catch {} } };
  const plain = plainUpdate(st);
  st.update = async (fn) => {
    if (!db || typeof db.runTransaction !== "function") return plain(fn);
    try { return await db.runTransaction(async (tx) => { const { write, result } = fn(parseDoc(await tx.get(ref))); if (write) tx.set(ref, { state: JSON.stringify(write) }); return result; }); }
    catch { return fn(null).result; } // Firestore unavailable → same as before (a failed load = empty state, nothing saved)
  };
  return st;
}
const updateOf = (store) => (typeof store.update === "function" ? store.update.bind(store) : plainUpdate(store));
// CI: Firestore (same project / collection as the checkers' saved state). Otherwise LL2_CACHE_PATH or the runner temp dir.
function liveStore() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    try { const admin = require("firebase-admin"); if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
      const db = admin.firestore(); return firestoreStore(db.collection("app-state").doc("ll2-cache"), db); } catch {}
  }
  return fileStore(process.env.LL2_CACHE_PATH || path.join(process.env.RUNNER_TEMP || require("os").tmpdir(), "starship-ll2-cache.json"));
}
const retryMs = (err) => { const v = err && (err.retryAfter != null ? err.retryAfter : null); if (v == null || v === "") return DEFAULT_BACKOFF_MS; const n = Number(v); if (Number.isFinite(n)) return Math.max(0, n * 1000); const d = Date.parse(v); return Number.isFinite(d) ? Math.max(0, d - Date.now()) : DEFAULT_BACKOFF_MS; };
// → { data, source: "network"|"fresh-cache"|"cap-cache"|"backoff-cache"|"429-cache"|"error-cache", ageMs }
async function get(url, { store, fetchJson, now = Date.now, maxAgeMs = 0, pace = null, log = () => {} } = {}) {
  if (!store || typeof fetchJson !== "function") throw new Error("ll2-cache: store and fetchJson are required");
  const t = now(); const update = updateOf(store);
  // one atomic step: read the shared state, check fresh cache / backoff / cap, and record the call timestamp if we take a slot
  const d = await update((raw) => {
    const s = tidy(raw, t), e = s.entries[url] || null;
    if (pace) { // p21 pacing: decide + record this caller's decision in one transaction
      s.pace = s.pace && typeof s.pace === "object" ? s.pace : {};
      const prev = s.pace[pace] && s.pace[pace].last, mark = (last) => { s.pace[pace] = { last, at: new Date(t).toISOString(), url }; };
      if (s.backoffUntil && t < Date.parse(s.backoffUntil)) { mark("cache"); return { write: s, result: { kind: "backoff-cache", e, until: s.backoffUntil } }; }
      if (s.calls.length >= LL2_CAP_PER_HOUR) { mark("cache"); return { write: s, result: { kind: "cap-cache", e, n: s.calls.length } }; }
      if (s.calls.length >= PACE_RESERVE_AT && e && t - Date.parse(e.at) <= PACE_MAX_AGE_MS && prev !== "reuse" && prev !== "cache") { mark("reuse"); return { write: s, result: { kind: "paced-cache", e, n: s.calls.length } }; }
      mark("network"); s.calls.push(new Date(t).toISOString()); return { write: s, result: { kind: "network", e } };
    }
    if (e && maxAgeMs > 0 && t - Date.parse(e.at) < maxAgeMs) return { write: null, result: { kind: "fresh-cache", e } };
    if (s.backoffUntil && t < Date.parse(s.backoffUntil)) return { write: null, result: { kind: "backoff-cache", e, until: s.backoffUntil } };
    if (s.calls.length >= LL2_CAP_PER_HOUR) return { write: null, result: { kind: "cap-cache", e, n: s.calls.length } };
    s.calls.push(new Date(t).toISOString()); return { write: s, result: { kind: "network", e } }; // the call counts even if it fails
  });
  const e = d.e;
  const cached = (source) => { if (!e) { const err = new Error(`Launch Library ${source.replace("-cache", "")}: no cached data yet`); err.ll2Cache = source; throw err; } return { data: JSON.parse(e.json), source, ageMs: t - Date.parse(e.at) }; };
  if (d.kind === "fresh-cache") return cached("fresh-cache");
  if (d.kind === "paced-cache") { log(`Launch Library: ${d.n} calls in the last hour — pacing: previous tick's reading reused (≤ 5m30s old)`); return cached("paced-cache"); }
  if (d.kind === "backoff-cache") { log(`Launch Library: backing off until ${d.until} (HTTP 429) — cached data`); return cached("backoff-cache"); }
  if (d.kind === "cap-cache") { log(`Launch Library: ${d.n} calls in the last hour (cap ${LL2_CAP_PER_HOUR}) — cached data`); return cached("cap-cache"); }
  try {
    const data = await fetchJson(url);
    await update((raw) => { const s2 = tidy(raw, now()); s2.entries[url] = { at: new Date(t).toISOString(), json: JSON.stringify(data) }; s2.backoffUntil = null; return { write: s2, result: null }; });
    return { data, source: "network", ageMs: 0 };
  } catch (err) {
    if (err && err.status === 429) {
      const until = new Date(t + retryMs(err)).toISOString();
      await update((raw) => { const s2 = tidy(raw, now()); s2.backoffUntil = until; s2.last429 = new Date(t).toISOString(); return { write: s2, result: null }; });
      log(`::warning::Launch Library HTTP 429 — backing off until ${until}; keeping the last good data, no push from this`);
      return cached("429-cache");
    }
    if (e) { log(`Launch Library error (${err && err.message}) — last good data (${Math.round((t - Date.parse(e.at)) / 60000)} min old)`); return cached("error-cache"); }
    throw err;
  }
}
module.exports = { LL2_CAP_PER_HOUR, CAP_WINDOW_MS, FRESH_OUTSIDE_MS, PACE_RESERVE_AT, PACE_MAX_AGE_MS, maxAgeForCadence, optsFor, DEFAULT_BACKOFF_MS, get, memoryStore, fileStore, firestoreStore, liveStore };
