/* Read-only snapshot of the shared Launch Library cache doc (Firestore app-state/ll2-cache, or any
   store that exposes load()). Never writes. check-flights.js calls logPeek once per run that
   proceeds past the cadence gate, guarded so a failure never throws or blocks the checker.
   node scripts/ll2-cache-peek.js  — reads LL2_CACHE_PATH if set (a local JSON file). It does not
   open Firestore and does not read secrets; the live peek is the in-checker call. */
const LC = require("./ll2-cache.js");

function summarize(state, now) {
  const t = typeof now === "function" ? now() : now;
  // Tidy with the provided timestamp (callers pass get()'s decision time) so a call that was
  // still inside the hour at decision is not dropped because peek ran a moment later.
  const copy = state && typeof state === "object" ? { ...state, calls: Array.isArray(state.calls) ? state.calls.slice() : [] } : null;
  const s = LC.tidy(copy, Number.isFinite(t) ? t : Date.now());
  const calls = Array.isArray(s.calls) ? s.calls.length : 0;
  const entries = s && s.entries && typeof s.entries === "object" ? s.entries : {};
  let lastWrite = null;
  for (const e of Object.values(entries)) {
    const ms = e && e.at != null ? Date.parse(e.at) : NaN;
    if (Number.isFinite(ms) && (lastWrite == null || ms > lastWrite)) lastWrite = ms;
  }
  return {
    calls,
    lastWrite: lastWrite == null ? null : new Date(lastWrite).toISOString(),
    ageMs: lastWrite == null || !Number.isFinite(t) ? null : t - lastWrite,
  };
}

function format(sum) {
  const age = sum.ageMs == null || !Number.isFinite(sum.ageMs) ? "n/a" : `${Math.max(0, Math.round(sum.ageMs / 1000))}s`;
  return `ll2-cache-peek: calls this hour ${sum.calls}/${LC.LL2_CAP_PER_HOUR}, last write ${sum.lastWrite || "never"}, reading age ${age}`;
}

async function peek(store, now = Date.now) {
  if (!store || typeof store.load !== "function") throw new Error("ll2-cache-peek: store.load is required (read-only)");
  return summarize(await store.load(), now);
}

async function logPeek(store, { now = Date.now, log = console.log } = {}) {
  if (!store || typeof store.load !== "function") { log("ll2-cache-peek: no store (skipped)"); return null; }
  const sum = summarize(await store.load(), now);
  log(format(sum));
  return sum;
}

module.exports = { peek, logPeek, summarize, format };

if (require.main === module) {
  (async () => {
    const p = process.env.LL2_CACHE_PATH;
    if (!p) {
      console.log("ll2-cache-peek: no LL2_CACHE_PATH. Live peek runs from check-flights.js (once per checker run). Not opening Firestore.");
      return;
    }
    await logPeek(LC.fileStore(p));
  })().catch((e) => { console.error(String(e && e.message || e).slice(0, 120)); process.exit(1); });
}
