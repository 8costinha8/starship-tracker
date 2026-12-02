/* Prod run 46682821620 logged ll2-cache get 6/10 but peek 5/10: get logged n from the
   first transaction; the save transaction re-tidied with a later now() and dropped a
   call that had crossed the 1h window, so peek read less.
   This test: one call is at 1h−ε at decision and 1h+ε at peek. get's log and peek
   must report the same count. Frozen clock, mock store, offline.
   APP_DIR=<app root> runs the same checks against another checkout (e.g. candidate A).
   node tests/test-ll2-cache-count.js */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
for (const k of Object.keys(process.env)) if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET|FCM/i.test(k)) delete process.env[k];
const path = require("path"), fs = require("fs");
const APP = path.resolve(process.env.APP_DIR || path.join(__dirname, ".."));
globalThis.fetch = async (u) => { throw new Error("network blocked: " + u); };
const LC = require(path.join(APP, "scripts", "ll2-cache.js"));
let PEEK; try { PEEK = require(path.join(APP, "scripts", "ll2-cache-peek.js")); } catch (e) { PEEK = null; }

let pass = 0, fail = 0;
const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
console.log(`app dir: ${APP}`);

const T0 = Date.parse("2026-12-05T12:00:00Z");
const EPS = 1000;
const OLD = T0 - (LC.CAP_WINDOW_MS - EPS); // 1h−ε before decision: still inside the window at T0
const PEEK_AT = T0 + 2 * EPS;             // 1h+ε after OLD: outside the window if tidied at peek wall-time
const iso = (t) => new Date(t).toISOString();
const URL_ = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list";
const launch = { name: "Starship | Flight 16", url: "mock://f16", net: iso(T0), status: { abbrev: "Go" } };
const GET_N = (line) => { const m = String(line).match(/calls this hour (\d+)\/10/); return m ? Number(m[1]) : null; };

(async () => {
  // 5 calls already in the hour, one of them at 1h−ε
  const prior = [OLD, T0 - 50e3, T0 - 40e3, T0 - 30e3, T0 - 20e3].map(iso);
  const store = LC.memoryStore({ calls: prior, entries: { [URL_]: { at: iso(T0 - 20e3), json: JSON.stringify({ results: [launch] }) } }, backoffUntil: null });

  let clock = T0;
  const logs = [];
  const log = (m) => logs.push(String(m));
  const fetchJson = async () => { clock = PEEK_AT; return { results: [launch] }; }; // wall clock crosses the window during the fetch, before save
  const res = await LC.get(URL_, { store, fetchJson, now: () => clock, maxAgeMs: 0, log });
  const getLine = logs.find((l) => l.startsWith("ll2-cache:"));
  const getN = GET_N(getLine);
  check(res && res.source === "network", `get took a network slot (source=${res && res.source})`);
  check(getN === 6, `get logs calls this hour 6/10 at decision (1h−ε call still in the window) (got ${getLine})`);

  check(!!PEEK, "ll2-cache-peek.js is loadable");
  const peekLogs = [];
  const sum = PEEK ? await PEEK.logPeek(store, { now: T0, log: (m) => peekLogs.push(String(m)) }) : null; // decision timestamp
  const peekLine = peekLogs.find((l) => l.startsWith("ll2-cache-peek:"));
  const peekN = sum && Number.isFinite(sum.calls) ? sum.calls : GET_N(peekLine);
  check(peekN === 6 && peekN === getN, `peek with the decision timestamp also reports 6/10 (got ${peekLine || peekN})`);

  // The crossing call must still be in the saved state (save tidied with t, not the later now()).
  const saved = store.peek ? store.peek() : null;
  const still = saved && Array.isArray(saved.calls) && saved.calls.some((c) => Date.parse(c) === OLD);
  check(still, `save kept the 1h−ε call (did not re-tidy with the post-fetch now()) (calls=${saved && saved.calls && saved.calls.length})`);

  // Log line format unchanged (token + "calls this hour N/10")
  check(/^ll2-cache: (hit|miss|fresh|reuse|cap-full|fail-open\([^)]+\)) — calls this hour \d+\/10, reading age (\d+s|n\/a), written (yes|no)$/.test(getLine || ""),
    `get log line format unchanged (${getLine})`);
  if (peekLine) check(/^ll2-cache-peek: calls this hour \d+\/10, last write .+, reading age (\d+s|n\/a)$/.test(peekLine),
    `peek log line format unchanged (${peekLine})`);

  // Fail-open allowlist unchanged
  check(Array.isArray(LC.FAIL_OPEN_TOKENS) && LC.FAIL_OPEN_TOKENS.join(",") === "timeout,network,permission,auth,quota,aborted,unavailable,not-found,invalid,unknown",
    `fail-open allowlist unchanged (${LC.FAIL_OPEN_TOKENS && LC.FAIL_OPEN_TOKENS.join(",")})`);

  // check-road peeks after its LC.get (same decision timestamp), check-flights already did
  const cf = fs.readFileSync(path.join(APP, "scripts", "check-flights.js"), "utf8");
  const cr = fs.readFileSync(path.join(APP, "scripts", "check-road.js"), "utf8");
  check(/ll2-cache-peek/.test(cf) && /logPeek/.test(cf) && /ll2Clock|ll2Now/.test(cf),
    "check-flights peeks with the frozen decision clock");
  check(/ll2-cache-peek/.test(cr) && /logPeek/.test(cr),
    "check-road also peeks after taking a cap slot");

  console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
