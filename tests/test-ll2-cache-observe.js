/* Prove the shared Launch Library cache is observable: exactly one ll2-cache: line per LC.get,
   and a read-only peek of the store. Frozen, offline, mock store, sim clock. Nothing fetched,
   sent or committed. node tests/test-ll2-cache-observe.js
   APP_DIR=<app root>  — point at base main to show the new checks fail. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; delete process.env.CHECKER_FORCE; delete process.env.CI;
for (const k of Object.keys(process.env)) if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET|FCM/i.test(k)) delete process.env[k];
const fs = require("fs"), path = require("path");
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

  // ── fail-open: Firestore transaction throws (token from code, never message text) ─
  {
    const err = new Error("Could not load credentials from /run/secrets/firebase.json"); err.code = "unavailable";
    const db = { runTransaction: async () => { throw err; } };
    const ref = { get: async () => ({ exists: false, data: () => null }), set: async () => { throw new Error("should not write"); }, firestore: db };
    const store = LC.firestoreStore(ref, db);
    let net = 0;
    const a = await callGet({ store, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0 });
    check(!a.err && a.res && a.res.source === "network" && net === 1, `fail-open txn: no crash, Launch Library data still returned (${a.err || (a.res && a.res.source)})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: fail-open(unavailable) — calls this hour 1/10, reading age 0s, written no",
      `fail-open txn log: ${JSON.stringify(a.lines)}`);
  }

  // ── allowlist tokens from code/name only; message text never appears in the log ─
  console.log("\n── fail-open allowlist + no leaks");
  {
    const TOKENS = (LC.FAIL_OPEN_TOKENS || []).slice();
    check(Array.isArray(TOKENS) && TOKENS.join(",") === "timeout,network,permission,auth,quota,aborted,unavailable,not-found,invalid,unknown",
      `FAIL_OPEN_TOKENS allowlist (${TOKENS.join(",")})`);
    const byCode = [
      [{ code: "ETIMEDOUT" }, "timeout"],
      [{ code: "ECONNRESET" }, "network"],
      [{ code: "EACCES" }, "permission"],
      [{ code: "unauthenticated" }, "auth"],
      [{ code: "resource-exhausted" }, "quota"],
      [{ code: "aborted" }, "aborted"],
      [{ code: "unavailable" }, "unavailable"],
      [{ code: "not-found" }, "not-found"],
      [{ code: "invalid-argument" }, "invalid"],
      [{ name: "TimeoutError" }, "timeout"],
    ];
    for (const [props, tok] of byCode) {
      const db = { runTransaction: async () => { throw Object.assign(new Error("leak me /run/secrets/x Bearer y key=z"), props); } };
      const store = LC.firestoreStore({ get: async () => ({ exists: false, data: () => null }), set: async () => {}, firestore: db }, db);
      const a = await callGet({ store, fetchJson: async () => ({ results: [launch] }), now: () => T0 });
      check(a.lines.length === 1 && a.lines[0] === `ll2-cache: fail-open(${tok}) — calls this hour 1/10, reading age 0s, written no` && !/=/.test(a.lines[0]),
        `token from ${JSON.stringify(props)} → fail-open(${tok}) (${JSON.stringify(a.lines)})`);
    }
    const LEAKS = [
      "Could not load credentials from /run/secrets/firebase.json",
      "GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/sa.json",
      "Authorization: Bearer X",
      "?key=X",
    ];
    for (const msg of LEAKS) {
      const db = { runTransaction: async () => { throw new Error(msg); } };
      const store = LC.firestoreStore({ get: async () => ({ exists: false, data: () => null }), set: async () => {}, firestore: db }, db);
      const a = await callGet({ store, fetchJson: async () => ({ results: [launch] }), now: () => T0 });
      const text = a.logs.join("\n");
      const leaked = LEAKS.some((s) => text.includes(s)) || /\/run\/secrets/.test(text) || /Bearer/.test(text) || /key=/.test(text) || /=/.test(text);
      check(a.lines.length === 1 && a.lines[0] === "ll2-cache: fail-open(unknown) — calls this hour 1/10, reading age 0s, written no" && !leaked,
        `message-only leak not logged (${JSON.stringify(msg)} → ${JSON.stringify(a.lines)})`);
    }
  }

  // ── throwing load(), throwing save(), missing store: get() continues, one fail-open line ─
  console.log("\n── fail-open: load / save / missing store");
  {
    let net = 0;
    const loadStore = { load: async () => { throw Object.assign(new Error("EACCES /home/runner/secrets/firebase.json"), { code: "EACCES" }); }, save: async () => { throw new Error("save should not be required for the decision"); } };
    const a = await callGet({ store: loadStore, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0 });
    check(!a.err && a.res && a.res.source === "network" && net === 1, `throwing load(): continues on the network path (err=${a.err && a.err.message})`);
    check(a.lines.length === 1 && a.lines[0] === "ll2-cache: fail-open(permission) — calls this hour 1/10, reading age 0s, written no" && !/secrets|EACCES \//.test(a.logs.join("\n")),
      `throwing load() log: ${JSON.stringify(a.lines)}`);

    net = 0;
    const mem = { calls: [], entries: {}, backoffUntil: null };
    const saveStore = { load: async () => JSON.parse(JSON.stringify(mem)), save: async () => { throw Object.assign(new Error("EACCES /home/runner/secrets/firebase.json"), { code: "EACCES" }); } };
    const b = await callGet({ store: saveStore, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0 });
    check(!b.err && b.res && b.res.source === "network" && net === 1, "throwing save(): continues on the network path, data returned");
    check(b.lines.length === 1 && b.lines[0] === "ll2-cache: fail-open(permission) — calls this hour 1/10, reading age 0s, written no" && !/secrets/.test(b.logs.join("\n")),
      `throwing save() log: ${JSON.stringify(b.lines)}`);

    net = 0;
    const c = await callGet({ store: null, fetchJson: async () => { net++; return { results: [launch] }; }, now: () => T0 });
    check(!c.err && c.res && c.res.source === "network" && net === 1, "missing store on LC.get(): continues on the network path");
    check(c.lines.length === 1 && c.lines[0] === "ll2-cache: fail-open(invalid) — calls this hour 0/10, reading age 0s, written no",
      `missing store log: ${JSON.stringify(c.lines)}`);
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

  // ── check-flights: missing ll2Store is a deliberate bypass (no line, no peek) ─
  console.log("\n── check-flights early returns + bypass");
  {
    const farPrev = { n: 16, status: "confirmed", raw: "Go", date: iso(T0 + 72 * 3600e3), precision: "SEC", checkedAt: iso(T0 - 20 * M), lastRunAt: iso(T0 - 20 * M) };
    const cf = async ({ state0, at, results, store, fetchThrow, pushes }) => {
      const logs = []; const calls = { fetch: 0, push: 0 }; let state = JSON.parse(JSON.stringify(state0));
      const lg = console.log; console.log = (...a) => logs.push(a.join(" ")); let res;
      try {
        res = await CF.run({
          now: () => at, ll2Store: store,
          fetchJson: async () => { calls.fetch++; if (fetchThrow) throw fetchThrow; return results; },
          loadState: async () => JSON.parse(JSON.stringify(state)),
          saveState: async (s) => { state = s; },
          stampRun: async (isoT) => { state = { ...state, checkedAt: isoT, lastRunAt: isoT }; },
          push: async (n) => { calls.push++; (pushes || []).push(n); },
          readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {},
          writeStory: async () => ({ headline: "x" }), readRoad: () => ({}), flagReview: () => {},
        });
      } finally { console.log = lg; }
      return { res, logs, calls, state, cache: linesOf(logs), peek: logs.filter((l) => /^ll2-cache-peek: /.test(l)) };
    };

    // missing store: bypass LC.get — no cache line, no peek, fetch still happens
    const bypass = await cf({ state0: farPrev, at: T0, results: { results: [launch] }, store: undefined });
    check(bypass.calls.fetch === 1 && !bypass.res.skipped && bypass.cache.length === 0 && bypass.peek.length === 0,
      `check-flights missing ll2Store: deliberate bypass, no ll2-cache line and no peek (fetch=${bypass.calls.fetch}, cache=${JSON.stringify(bypass.cache)}, peek=${JSON.stringify(bypass.peek)})`);

    // (a) cadence skip, store attached: no ll2-cache line, no peek
    const skipPrev = { ...farPrev, lastRunAt: iso(T0 - 5 * M), checkedAt: iso(T0 - 5 * M) };
    const skipped = await cf({ state0: skipPrev, at: T0, results: { results: [launch] }, store: LC.memoryStore() });
    check(skipped.res && skipped.res.skipped === true && skipped.calls.fetch === 0 && skipped.cache.length === 0 && skipped.peek.length === 0,
      `early return (a) cadence skip: no ll2-cache line and no peek (skipped=${skipped.res && skipped.res.skipped}, fetch=${skipped.calls.fetch})`);

    // (b) unnumbered HLS-first list: one miss (written yes), one peek, no push
    const hls = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "check-flights-lastrun", "ll2-unnumbered-hls-on-top.json"), "utf8"));
    const un = await cf({ state0: farPrev, at: T0, results: hls, store: LC.memoryStore() });
    check(un.res && un.res.unresolved === true && un.calls.fetch === 1 && un.calls.push === 0
      && un.cache.length === 1 && un.cache[0] === "ll2-cache: miss — calls this hour 1/10, reading age 0s, written yes"
      && un.peek.length === 1,
      `early return (b) unnumbered HLS-first: one miss written yes, one peek, no push (cache=${JSON.stringify(un.cache)}, peek=${un.peek.length}, push=${un.calls.push})`);

    // (c) LL2 timeout / error-cache: one line, one peek, run continues, no push
    const prior = LC.memoryStore({
      calls: [iso(T0 - 20 * M)],
      entries: { [LIST]: { at: iso(T0 - 20 * M), json: JSON.stringify({ results: [launch] }) } },
      backoffUntil: null,
    });
    const to = Object.assign(new Error("ETIMEDOUT connecting to ll.thespacedevs.com"), { code: "ETIMEDOUT" });
    const er = await cf({ state0: farPrev, at: T0, results: { results: [launch] }, store: prior, fetchThrow: to });
    check(er.res && er.res.notification === null && !er.res.skipped && er.calls.fetch === 1 && er.calls.push === 0
      && er.cache.length === 1 && er.cache[0] === "ll2-cache: hit — calls this hour 2/10, reading age 1200s, written no"
      && er.peek.length === 1,
      `early return (c) LL2 timeout / error-cache: one line, one peek, continues, no push (cache=${JSON.stringify(er.cache)}, peek=${er.peek.length})`);
  }

  check(blocked === 0, `offline: no firebase / fcm-send / test-push / send-oneoff (blocked=${blocked})`);
  console.log(`\n${pass} passed, ${fail} failed (offline — mock store, sim clock, nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
