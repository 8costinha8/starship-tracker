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
// fail-open reasons: ALLOWLIST only, from error code / name / numeric status — NEVER message text,
// paths, bearer values, query values or env var values.
const FAIL_OPEN_TOKENS = Object.freeze(["timeout", "network", "permission", "auth", "quota", "aborted", "unavailable", "not-found", "invalid", "unknown"]);
function failOpenToken(err) {
  if (err == null) return "unknown";
  if (typeof err === "string") return FAIL_OPEN_TOKENS.includes(err) ? err : "unknown";
  const code = String(err.code != null ? err.code : "").toLowerCase();
  const name = String(err.name != null ? err.name : "").toLowerCase();
  const statusN = Number(err.status != null ? err.status : err.statusCode);
  const s = `${code} ${name}`;
  if (statusN === 401) return "auth";
  if (statusN === 403) return "permission";
  if (statusN === 404) return "not-found";
  if (statusN === 408 || statusN === 504) return "timeout";
  if (statusN === 429) return "quota";
  if (statusN === 503) return "unavailable";
  if (/deadline|timeout|etimedout/.test(s)) return "timeout";
  if (/unauth|unauthorized/.test(s)) return "auth";
  if (/permission|eacces|eperm|forbidden/.test(s)) return "permission";
  if (/\bauth\b/.test(s)) return "auth";
  if (/resource-exhausted|resource_exhausted|quota/.test(s)) return "quota";
  if (/aborted|econnaborted|cancelled|canceled/.test(s)) return "aborted";
  if (/econnrefused|econnreset|enotfound|enetunreach|enetdown|ehostunreach|eai_again|\bnetwork\b/.test(s)) return "network";
  if (/unavailable/.test(s)) return "unavailable";
  if (/not-found|not_found|enoent|notfound/.test(s)) return "not-found";
  if (/invalid|einval/.test(s)) return "invalid";
  return "unknown";
}
const outcomeOf = (kind, failOpen) => {
  if (failOpen) return `fail-open(${failOpenToken(failOpen)})`;
  return ({ network: "miss", "fresh-cache": "fresh", "paced-cache": "reuse", "cap-cache": "cap-full",
    "backoff-cache": "hit", "429-cache": "hit", "error-cache": "hit" })[kind] || String(kind || "miss");
};
function logGet(log, { kind, failOpen, n, ageMs, written }) {
  const age = (ageMs == null || !Number.isFinite(ageMs)) ? "n/a" : `${Math.max(0, Math.round(ageMs / 1000))}s`;
  const calls = `${Number.isFinite(n) ? n : 0}/${LL2_CAP_PER_HOUR}`;
  log(`ll2-cache: ${outcomeOf(kind, failOpen)} — calls this hour ${calls}, reading age ${age}, written ${written ? "yes" : "no"}`);
}
const plainUpdate = (st) => async (fn) => {
  let raw;
  try { raw = await st.load(); }
  catch (err) {
    const r = fn(null).result, tok = failOpenToken(err);
    if (r && typeof r === "object") { r.failOpen = tok; return r; }
    return { kind: "fail-open", failOpen: tok, e: null, n: 0 };
  }
  const { write, result } = fn(raw);
  if (write) {
    try { await st.save(write); }
    catch (err) { if (result && typeof result === "object") result.failOpen = failOpenToken(err); }
  }
  return result;
};
function memoryStore(init = null) { let v = init ? JSON.parse(JSON.stringify(init)) : null; const st = { load: async () => (v ? JSON.parse(JSON.stringify(v)) : null), save: async (s) => { v = JSON.parse(JSON.stringify(s)); }, peek: () => v }; st.update = plainUpdate(st); return st; }
function fileStore(p) { const st = { load: async () => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } }, save: async (s) => { try { fs.writeFileSync(p, JSON.stringify(s)); } catch {} } }; st.update = plainUpdate(st); return st; }
const parseDoc = (d) => { try { return d && d.exists && d.data().state ? JSON.parse(d.data().state) : null; } catch { return null; } };
function firestoreStore(ref, db = ref && ref.firestore) {
  const st = { load: async () => parseDoc(await ref.get()), save: async (s) => { await ref.set({ state: JSON.stringify(s) }); } };
  const plain = plainUpdate(st);
  st.update = async (fn) => {
    if (!db || typeof db.runTransaction !== "function") return plain(fn);
    try { return await db.runTransaction(async (tx) => { const { write, result } = fn(parseDoc(await tx.get(ref))); if (write) tx.set(ref, { state: JSON.stringify(write) }); return result; }); }
    catch (err) { // store failed → empty state, nothing saved, tagged so get() logs fail-open(<token>) and continues
      const r = fn(null).result, tok = failOpenToken(err);
      if (r && typeof r === "object") { r.failOpen = tok; return r; }
      return { kind: "fail-open", failOpen: tok, e: null, n: 0 };
    }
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
  if (typeof fetchJson !== "function") throw new Error("ll2-cache: fetchJson is required");
  const t = now();
  // Missing store: fail-open and still use the network path (one line). check-flights deliberately
  // bypasses LC.get when deps.ll2Store is absent (no line, no peek) — that is a caller choice, not this throw.
  if (!store) {
    try {
      const data = await fetchJson(url);
      logGet(log, { kind: "network", failOpen: "invalid", n: 0, ageMs: 0, written: false });
      return { data, source: "network", ageMs: 0 };
    } catch (err) {
      logGet(log, { kind: "network", failOpen: "invalid", n: 0, ageMs: 0, written: false });
      throw err;
    }
  }
  const update = updateOf(store);
  let failOpen = null;
  const tracked = async (fn) => {
    try {
      const r = await update(fn);
      if (r && r.failOpen) failOpen = r.failOpen;
      return r;
    } catch (err) {
      failOpen = failOpenToken(err);
      try {
        const r = fn(null).result;
        if (r && typeof r === "object") { r.failOpen = failOpen; return r; }
      } catch {}
      return { kind: "fail-open", failOpen, e: null, n: 0 };
    }
  };
  // one atomic step: read the shared state, check fresh cache / backoff / cap, and record the call timestamp if we take a slot
  const d = await tracked((raw) => {
    const s = tidy(raw, t), e = s.entries[url] || null, nOf = () => s.calls.length;
    if (pace) { // p21 pacing: decide + record this caller's decision in one transaction
      s.pace = s.pace && typeof s.pace === "object" ? s.pace : {};
      const prev = s.pace[pace] && s.pace[pace].last, mark = (last) => { s.pace[pace] = { last, at: new Date(t).toISOString(), url }; };
      if (s.backoffUntil && t < Date.parse(s.backoffUntil)) { mark("cache"); return { write: s, result: { kind: "backoff-cache", e, until: s.backoffUntil, n: nOf() } }; }
      if (s.calls.length >= LL2_CAP_PER_HOUR) { mark("cache"); return { write: s, result: { kind: "cap-cache", e, n: nOf() } }; }
      if (s.calls.length >= PACE_RESERVE_AT && e && t - Date.parse(e.at) <= PACE_MAX_AGE_MS && prev !== "reuse" && prev !== "cache") { mark("reuse"); return { write: s, result: { kind: "paced-cache", e, n: nOf() } }; }
      mark("network"); s.calls.push(new Date(t).toISOString()); return { write: s, result: { kind: "network", e, n: nOf() } };
    }
    if (e && maxAgeMs > 0 && t - Date.parse(e.at) < maxAgeMs) return { write: null, result: { kind: "fresh-cache", e, n: nOf() } };
    if (s.backoffUntil && t < Date.parse(s.backoffUntil)) return { write: null, result: { kind: "backoff-cache", e, until: s.backoffUntil, n: nOf() } };
    if (s.calls.length >= LL2_CAP_PER_HOUR) return { write: null, result: { kind: "cap-cache", e, n: nOf() } };
    s.calls.push(new Date(t).toISOString()); return { write: s, result: { kind: "network", e, n: nOf() } }; // the call counts even if it fails
  });
  const e = d && d.e, n = d && d.n;
  const ageOf = (entry) => { const ms = entry && entry.at != null ? Date.parse(entry.at) : NaN; return Number.isFinite(ms) ? t - ms : NaN; };
  const done = (kind, { ageMs, written, ret, err }) => {
    logGet(log, { kind, failOpen, n, ageMs, written: failOpen ? false : !!written });
    if (err) throw err;
    return ret;
  };
  const cached = (source, written) => {
    if (!e) {
      const err = new Error(`Launch Library ${source.replace("-cache", "")}: no cached data yet`); err.ll2Cache = source;
      return done(source, { ageMs: NaN, written: false, err });
    }
    const ret = { data: JSON.parse(e.json), source, ageMs: ageOf(e) };
    return done(source, { ageMs: ret.ageMs, written, ret });
  };
  // Exactly one ll2-cache: line per get (replaces the old "Launch Library:" logs, which never fired on miss/fresh — the live default).
  if (d.kind === "fresh-cache") return cached("fresh-cache", false);
  if (d.kind === "paced-cache") return cached("paced-cache", !failOpen);
  if (d.kind === "backoff-cache") return cached("backoff-cache", !!(pace && !failOpen));
  if (d.kind === "cap-cache") return cached("cap-cache", !!(pace && !failOpen));
  try {
    const data = await fetchJson(url);
    await tracked((raw) => { const s2 = tidy(raw, now()); s2.entries[url] = { at: new Date(t).toISOString(), json: JSON.stringify(data) }; s2.backoffUntil = null; return { write: s2, result: { ok: true } }; });
    return done("network", { ageMs: 0, written: !failOpen, ret: { data, source: "network", ageMs: 0 } });
  } catch (err) {
    if (err && err.status === 429) {
      const until = new Date(t + retryMs(err)).toISOString();
      await tracked((raw) => { const s2 = tidy(raw, now()); s2.backoffUntil = until; s2.last429 = new Date(t).toISOString(); return { write: s2, result: { ok: true } }; });
      return cached("429-cache", !failOpen);
    }
    if (e) return cached("error-cache", false);
    return done("network", { ageMs: 0, written: false, err });
  }
}
module.exports = { LL2_CAP_PER_HOUR, CAP_WINDOW_MS, FRESH_OUTSIDE_MS, PACE_RESERVE_AT, PACE_MAX_AGE_MS, maxAgeForCadence, optsFor, DEFAULT_BACKOFF_MS, FAIL_OPEN_TOKENS, failOpenToken, get, memoryStore, fileStore, firestoreStore, liveStore };
