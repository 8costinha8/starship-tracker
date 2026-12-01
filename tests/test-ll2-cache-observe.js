/* Prove the shared Launch Library cache is observable: exactly one ll2-cache: line per LC.get,
   and a read-only peek of the store. Frozen, offline, mock store, sim clock. Nothing fetched,
   sent or committed. node tests/test-ll2-cache-observe.js
   APP_DIR=<app root>  — point at base main to show the new checks fail. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; delete process.env.CHECKER_FORCE; delete process.env.CI;
for (const k of Object.keys(process.env)) if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET|FCM/i.test(k)) delete process.env[k];
const path = require("path");
const APP = path.resolve(process.env.APP_DIR || path.join(__dirname, ".."));
const Module = require("module"), origLoad = Module._load;
let blocked = 0;
Module._load = function (req, ...a) {
  if (/firebase|test-push|send-oneoff|fcm-send/.test(req)) { blocked++; throw new Error("BLOCKED " + req); }
  return origLoad.call(this, req, ...a);
};
globalThis.fetch = async (u) => { throw new Error("network blocked: " + u); };

const LC = require(path.join(APP, "scripts", "ll2-cache.js"));
let PEEK = null; try { PEEK = require(path.join(APP, "scripts", "ll2-cache-peek.js")); } catch (e) { PEEK = { err: e }; }
const CF = require(path.join(APP, "scripts", "check-flights.js"));

let pass = 0, fail = 0;
const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const M = 60e3, T0 = Date.parse("2026-12-05T12:00:00Z"), iso = (t) => new Date(t).toISOString();
const LIST = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list";
const launch = { name: "Starship | Flight 16", url: "mock://f16", net: iso(T0), status: { abbrev: "Go" }, net_precision: { abbrev: "SEC" } };
const LINE = /^ll2-cache: (hit|miss|fresh|reuse|cap-full|fail-open\([^)]+\)) — calls this hour \d+\/10, reading age (\d+s|n\/a), written (yes|no)$/;
const linesOf = (logs) => logs.filter((l) => /ll2-cache: /.test(l));

async function callGet(opts) {
  const logs = [];
  const log = (m) => logs.push(String(m));
  let res = null, err = null;
  try { res = await LC.get(LIST, { log, ...opts }); } catch (e) { err = e; }
  return { res, err, logs, lines: linesOf(logs) };
}
function watch(inner) {
  const c = { load: 0, save: 0, update: 0 };
  const store = {
    load: async (...a) => { c.load++; return inner.load(...a); },
    save: async (...a) => { c.save++; return inner.save(...a); },
    update: inner.update ? async (...a) => { c.update++; return inner.update(...a); } : undefined,
  };
  if (typeof inner.peek === "function") store.peek = () => inner.peek();
  return { store, counts: c, inner };
}

(async () => {
  // ── miss (network) ────────────────────────────────────────────────
  {
    const store = LC.memoryStore(); let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0, maxAgeMs: 8 * M });
    check(!a.err && a.res && a.res.source === "network" && net === 1, `miss: network fetch once (source=${a.res && a.res.source}, net=${net})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: miss — calls this hour 1/10, reading age 0s, written yes",
      `miss log: ${JSON.stringify(a.lines)}`);
  }

  // ── fresh (8-min reuse, outside the launch window) ────────────────
  {
    const store = LC.memoryStore({ calls: [iso(T0 - 4 * M)], entries: { [LIST]: { at: iso(T0 - 4 * M), json: JSON.stringify({ results: [launch] }) } }, backoffUntil: null });
    let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0, maxAgeMs: 8 * M });
    check(!a.err && a.res && a.res.source === "fresh-cache" && net === 0, `fresh: reused 4-min-old reading, no network (source=${a.res && a.res.source})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: fresh — calls this hour 1/10, reading age 240s, written no",
      `fresh log: ${JSON.stringify(a.lines)}`);
  }

  // ── reuse (pacing, 5-min window) ──────────────────────────────────
  {
    const store = LC.memoryStore({
      calls: Array.from({ length: 7 }, (_, i) => iso(T0 - (i + 1) * 4 * M)),
      entries: { [LIST]: { at: iso(T0 - 2 * M), json: JSON.stringify({ results: [launch] }) } },
      backoffUntil: null,
    });
    let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0, maxAgeMs: 0, pace: "check-flights" });
    check(!a.err && a.res && a.res.source === "paced-cache" && net === 0, `reuse: paced-cache, no network (source=${a.res && a.res.source})`);
    check(a.lines.length === 1 && /^ll2-cache: reuse — calls this hour 7\/10, reading age 120s, written yes$/.test(a.lines[0]),
      `reuse log: ${JSON.stringify(a.lines)}`);
  }

  // ── cap-full ──────────────────────────────────────────────────────
  {
    const store = LC.memoryStore({
      calls: Array.from({ length: 10 }, (_, i) => iso(T0 - (i + 1) * 4 * M)),
      entries: { [LIST]: { at: iso(T0 - 9 * M), json: JSON.stringify({ results: [launch] }) } },
      backoffUntil: null,
    });
    let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0, maxAgeMs: 8 * M });
    check(!a.err && a.res && a.res.source === "cap-cache" && net === 0, `cap-full: cached, no network (source=${a.res && a.res.source})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: cap-full — calls this hour 10/10, reading age 540s, written no",
      `cap-full log: ${JSON.stringify(a.lines)}`);
  }

  // ── hit (backoff-cache) ───────────────────────────────────────────
  {
    const store = LC.memoryStore({
      calls: [iso(T0 - 20 * M)],
      entries: { [LIST]: { at: iso(T0 - 20 * M), json: JSON.stringify({ results: [launch] }) } },
      backoffUntil: iso(T0 + 10 * M),
    });
    let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0, maxAgeMs: 8 * M });
    check(!a.err && a.res && a.res.source === "backoff-cache" && net === 0, `hit (backoff): cached, no network (source=${a.res && a.res.source})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: hit — calls this hour 1/10, reading age 1200s, written no",
      `hit (backoff) log: ${JSON.stringify(a.lines)}`);
  }

  // ── hit (HTTP 429 → 429-cache) ────────────────────────────────────
  {
    const store = LC.memoryStore({
      calls: [iso(T0 - 20 * M)],
      entries: { [LIST]: { at: iso(T0 - 20 * M), json: JSON.stringify({ results: [launch] }) } },
      backoffUntil: null,
    });
    let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; const e = new Error("429"); e.status = 429; throw e; }, now: () => T0, maxAgeMs: 0 });
    check(!a.err && a.res && a.res.source === "429-cache" && net === 1, `hit (429): last good reading kept (source=${a.res && a.res.source})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: hit — calls this hour 2/10, reading age 1200s, written yes",
      `hit (429) log: ${JSON.stringify(a.lines)}`);
  }

  // ── hit (error-cache) ─────────────────────────────────────────────
  {
    const store = LC.memoryStore({
      calls: [iso(T0 - 20 * M)],
      entries: { [LIST]: { at: iso(T0 - 20 * M), json: JSON.stringify({ results: [launch] }) } },
      backoffUntil: null,
    });
    const a = await callGet({ store, fetchJson: async () => { throw new Error("ECONNRESET"); }, now: () => T0, maxAgeMs: 0 });
    check(!a.err && a.res && a.res.source === "error-cache", `hit (error): last good reading kept (source=${a.res && a.res.source})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: hit — calls this hour 2/10, reading age 1200s, written no",
      `hit (error) log: ${JSON.stringify(a.lines)}`);
  }

  // ── fail-open: Firestore transaction throws; the call still goes ahead and logs ─
  {
    const db = { runTransaction: async () => { throw new Error("UNAVAILABLE"); } };
    const ref = { get: async () => ({ exists: false, data: () => null }), set: async () => { throw new Error("should not write"); }, firestore: db };
    const store = LC.firestoreStore(ref, db);
    let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0 });
    check(!a.err && a.res && a.res.source === "network" && net === 1, `fail-open: no crash, Launch Library data still returned (${a.err || (a.res && a.res.source)})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: fail-open(UNAVAILABLE) — calls this hour 1/10, reading age 0s, written no",
      `fail-open log: ${JSON.stringify(a.lines)}`);
  }

  // ── exactly one ll2-cache: line per LC.get ────────────────────────
  {
    const store = LC.memoryStore();
    const logs = [];
    for (let i = 0; i < 3; i++) {
      await LC.get(LIST, { store, fetchJson: async () => ({ results: [launch] }), now: () => T0 + i * 15 * M, maxAgeMs: 8 * M, log: (m) => logs.push(String(m)) });
    }
    const lines = linesOf(logs);
    check(lines.length === 3 && lines.every((l) => LINE.test(l)),
      `exactly one ll2-cache line per LC.get (3 gets → ${lines.length} lines)`);
    check(logs.filter((l) => /Launch Library:/.test(l)).length === 0,
      "no leftover 'Launch Library:' log from get() (one format only)");
  }

  // ── peek is read-only ─────────────────────────────────────────────
  console.log("\n── peek");
  {
    check(PEEK && typeof PEEK.logPeek === "function" && typeof PEEK.peek === "function",
      `ll2-cache-peek.js exports peek + logPeek (${PEEK && PEEK.err ? PEEK.err.message : "ok"})`);
    const inner = LC.memoryStore({
      calls: [iso(T0 - 5 * M), iso(T0 - 20 * M)],
      entries: { [LIST]: { at: iso(T0 - 5 * M), json: JSON.stringify({ results: [launch] }) } },
      backoffUntil: null,
    });
    const w = watch(inner);
    const logs = [];
    const sum = PEEK && PEEK.logPeek ? await PEEK.logPeek(w.store, { now: () => T0, log: (m) => logs.push(String(m)) }) : null;
    check(w.counts.save === 0 && w.counts.update === 0 && w.counts.load >= 1,
      `peek is read-only (save=${w.counts.save}, update=${w.counts.update}, load=${w.counts.load})`);
    check(logs.length === 1 && logs[0] === "ll2-cache-peek: calls this hour 2/10, last write " + iso(T0 - 5 * M) + ", reading age 300s",
      `peek log: ${JSON.stringify(logs)}`);
    check(sum && sum.calls === 2 && sum.lastWrite === iso(T0 - 5 * M) && sum.ageMs === 5 * M,
      `peek summary (calls=${sum && sum.calls}, last=${sum && sum.lastWrite})`);
  }

  // ── check-flights: one cache line + one peek per run, peek still read-only ─
  {
    const inner = LC.memoryStore();
    const w = watch(inner);
    const savesBefore = w.counts.save, updatesBefore = w.counts.update;
    // After get() the store will have been written by LC.get itself; we wrap update/save and then
    // count only the peek's increment by peeking via a second wrapper after run... Instead: spy peek
    // by replacing load/save on a store used only for peek? Simpler: capture logs from CF.run and
    // also run peek on a fresh watched copy of state later. For "peek during run writes nothing extra",
    // compare save/update counts of a store whose update/save are counted, minus the writes LC.get does.
    // Use two stores? Easiest path: monkey-count after instrumenting peek's store.load only by
    // running CF and checking the peek line, then separately the unit test above already proved peek
    // does not write. Here we only assert the checker emits both lines once.
    const logs = [];
    const lg = console.log; console.log = (...a) => logs.push(a.join(" "));
    const prev = { n: 16, status: "confirmed", raw: "Go", date: iso(T0 + 72 * M * 60), precision: "SEC", checkedAt: iso(T0 - 20 * M), lastRunAt: iso(T0 - 20 * M) };
    let state = prev, net = 0;
    try {
      await CF.run({
        now: () => T0, ll2Store: inner,
        fetchJson: async () => { net++; return { results: [launch] }; },
        loadState: async () => JSON.parse(JSON.stringify(state)),
        saveState: async (s) => { state = s; },
        stampRun: async (isoT) => { state = { ...state, checkedAt: isoT, lastRunAt: isoT }; },
        push: async () => {}, readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {},
        commitAndPush: () => {}, writeStory: async () => ({ headline: "x" }), readRoad: () => ({}), flagReview: () => {},
      });
    } finally { console.log = lg; }
    const cacheLines = linesOf(logs), peekLines = logs.filter((l) => /^ll2-cache-peek: /.test(l));
    check(net === 1 && cacheLines.length === 1 && LINE.test(cacheLines[0]),
      `check-flights: exactly one ll2-cache line for the one LC.get (${JSON.stringify(cacheLines)})`);
    check(peekLines.length === 1 && /^ll2-cache-peek: calls this hour 1\/10, last write /.test(peekLines[0]),
      `check-flights: exactly one peek line after the get (${JSON.stringify(peekLines)})`);
  }

  check(blocked === 0, `offline: no firebase / fcm-send / test-push / send-oneoff (blocked=${blocked})`);
  console.log(`\n${pass} passed, ${fail} failed (offline — mock store, sim clock, nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
