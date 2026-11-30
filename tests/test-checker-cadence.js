/* Proof CHECKER CADENCE test (option C: launch-window 5-min checker + 6 h minor quiet window). PREVIEW only. Proto 18:00 UK
   relaying Scripto, 30 Nov 2026. NOT in tests/suites.json. No flag: it always runs every check and FAILS CLOSED — a missing
   module, a missing export or a throw is a counted ❌ (exit 1), never a skip, so nothing can pass silently.
     node tests/test-checker-cadence.js                       (from full-app/; target = this full-app)
     CADENCE_APP_DIR=<full-app dir> node tests/test-checker-cadence.js
   Targets: scripts/checker-cadence.js { LAUNCH_WINDOW, cadenceMinutes, shouldRunTick } and scripts/push-policy.js
   { MINOR_QUIET_MS, decide } (decide is push-policy's real exported API, the one sendPush calls).
   Inputs: FROZEN synthetic fixtures tests/fixtures/checker-cadence/{cadence-cases,quiet-cases}.json + MANIFEST.json (sha256).
   Sim clock only: every time comes from the fixtures; Date.now is pinned to two different sentinels and the results must be
   identical (no Date.now dependence). Each cadence case runs with ISO UTC strings AND with ms numbers.
   Scripto's rulings (30 Nov 18:15 UK) are all counted (r2): window inclusive at both ends; the 6h counts from the last push of
   ANY kind; MINOR_QUIET_MS is the single source of truth (QUIET_WINDOW_HOURS only as an alias = 6; no hard-coded 24h quiet
   value in push-policy.js / checker-cadence.js); 13m0s runs, lastRunAt null runs; holdActive → 5 at any distance but NOT once
   liftoff is recorded; invalid / missing t0 → 15 (5 with a hold), never a throw; liftoff before t0 → window ends liftoffAt+2h.
   OFFLINE: firebase / fcm-send / test-push / send-oneoff loads, fetch, child_process and fs writes are blocked; PUSH_TIERS=0,
   PUSH_SHADOW=0. Nothing is sent, written or committed. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; delete process.env.CI;
for (const k of Object.keys(process.env)) if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET|FCM/i.test(k)) delete process.env[k];
const APP = path.resolve(process.env.CADENCE_APP_DIR || path.join(__dirname, ".."));
const FIX = path.join(__dirname, "fixtures", "checker-cadence");
const side = { fcm: 0, fetch: 0, cp: 0, write: 0 }, blocked = [];
const Module = require("module"), origLoad = Module._load;
Module._load = function (req, ...a) { if (/firebase|test-push|send-oneoff|fcm-send/.test(req)) { side.fcm++; blocked.push(req); throw new Error("BLOCKED " + req); } return origLoad.call(this, req, ...a); };
globalThis.fetch = async (u) => { side.fetch++; blocked.push("fetch " + u); throw new Error("network blocked"); };
const cp = require("child_process");
for (const k of ["execSync", "exec", "spawn", "spawnSync", "execFile", "execFileSync", "fork"]) cp[k] = (...a) => { side.cp++; blocked.push("child_process " + String(a[0]).slice(0, 60)); throw new Error("BLOCKED child_process"); };
for (const k of ["writeFileSync", "appendFileSync", "renameSync", "unlinkSync", "mkdirSync", "rmSync", "copyFileSync"]) fs[k] = (...a) => { side.write++; blocked.push(`fs.${k} ${String(a[0]).slice(0, 80)}`); throw new Error("BLOCKED fs write"); };

let pass = 0, fail = 0;
const check = (ok, msg) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };
const J = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), "utf8"));
const load = (rel) => { try { return { mod: require(path.join(APP, "scripts", rel)), err: null }; } catch (e) { return { mod: null, err: e }; } };
const safe = (fn) => { try { return { v: fn(), err: null }; } catch (e) { return { v: undefined, err: e }; } };
const ms = (x) => (x == null ? x : Date.parse(x));
const realNow = Date.now;
const withNow = (t, fn) => { Date.now = () => t; try { return fn(); } finally { Date.now = realNow; } };
const SENT1 = Date.parse("2031-06-15T03:00:00Z"), SENT2 = Date.parse("2019-01-01T00:00:00Z"); // sentinels far from any fixture time

console.log(`CHECKER CADENCE (option C) test — app dir ${APP}`);
const mf = J("MANIFEST.json");
for (const f of mf.files) check(crypto.createHash("sha256").update(fs.readFileSync(path.join(FIX, f.file))).digest("hex") === f.sha256, `fixture ${f.file} matches MANIFEST sha256 (frozen from ${mf.frozen_from.slice(0, 7)})`);

// ── Part 1: scripts/checker-cadence.js
const CC = load("checker-cadence.js");
check(!!CC.mod, `scripts/checker-cadence.js loads${CC.err ? ` (got: ${String(CC.err.message).split("\n")[0]})` : ""}`);
const C = CC.mod || {};
const fnOk = (name) => typeof C[name] === "function";
check(fnOk("cadenceMinutes"), `checker-cadence exports cadenceMinutes() (got ${typeof C.cadenceMinutes})`);
check(fnOk("shouldRunTick"), `checker-cadence exports shouldRunTick() (got ${typeof C.shouldRunTick})`);
const LW = C.LAUNCH_WINDOW;
check(!!LW && LW.beforeMs === 24 * 3600000 && LW.afterMs === 2 * 3600000, `LAUNCH_WINDOW = { beforeMs: 86400000 (24h), afterMs: 7200000 (2h) } (got ${JSON.stringify(LW)})`);
const cad = J("cadence-cases.json");
const argsOf = (k, form) => { const conv = form === "ms" ? ms : (x) => x; return { now: conv(k.now), t0: conv(k.t0), holdActive: k.holdActive, liftoffAt: k.liftoffAt == null ? null : conv(k.liftoffAt) }; };
const runCad = (a) => (fnOk("cadenceMinutes") ? safe(() => C.cadenceMinutes(a)) : { v: undefined, err: new Error("cadenceMinutes missing") });
const sig = [];
for (const k of cad.cases) for (const form of ["iso", "ms"]) {
  const a = argsOf(k, form), r = withNow(SENT1, () => runCad(a)); sig.push(JSON.stringify(r.v));
  check(!r.err && r.v === k.expect, `cadenceMinutes [${form}] ${k.id}: now ${k.now}, t0 ${k.t0}${k.holdActive ? ", holdActive" : ""}${k.liftoffAt ? `, liftoffAt ${k.liftoffAt}` : ""} → ${k.expect} (got ${r.err ? "threw: " + r.err.message : JSON.stringify(r.v)})`);
}
for (const k of cad.boundaries) for (const form of ["iso", "ms"]) { // Scripto 18:15 rulings 1 + 6 (r1: RULING NEEDED, only "5 or 15" counted)
  const r = withNow(SENT1, () => runCad(argsOf(k, form))); sig.push(JSON.stringify(r.v));
  check(!r.err && r.v === k.expect, `cadenceMinutes [${form}] ${k.id}: now ${k.now}, t0 ${k.t0}${k.liftoffAt ? `, liftoffAt ${k.liftoffAt}` : ""} → ${k.expect} (Scripto 18:15) (got ${r.err ? "threw: " + r.err.message : JSON.stringify(r.v)})`);
}
// Scripto 18:15 ruling 6: invalid / missing t0 → 15-min mode unless a hold is active (then 5), never a throw; both functions
const badT0 = (k, form) => { const a = { now: form === "ms" ? ms(k.now) : k.now, holdActive: k.holdActive, liftoffAt: null };
  if (k.kind === "null") a.t0 = null; else if (k.kind === "garbage") a.t0 = "not-a-date"; else if (k.kind === "NaN") a.t0 = NaN; return a; }; // "missing": no t0 key
for (const k of cad.invalidT0) for (const form of ["iso", "ms"]) {
  const r = withNow(SENT1, () => runCad(badT0(k, form))); sig.push(JSON.stringify(r.v));
  check(!r.err && r.v === k.expect, `cadenceMinutes [${form}] ${k.id} → ${k.expect}, no throw (got ${r.err ? "threw: " + r.err.message : JSON.stringify(r.v)})`);
  const t = fnOk("shouldRunTick") ? withNow(SENT1, () => safe(() => C.shouldRunTick(badT0(k, form)))) : { err: new Error("shouldRunTick missing") }; sig.push(JSON.stringify(t.v));
  const v = t.v || {};
  check(!t.err && v.run === true && v.cadence === k.expect && typeof v.reason === "string" && v.reason.length > 0, `shouldRunTick [${form}] ${k.id}, lastRunAt missing → run true, cadence ${k.expect}, no throw (got ${t.err ? "threw: " + t.err.message : JSON.stringify(t.v)})`);
}
// shouldRunTick
const tickArgs = (k, form) => ({ ...argsOf(k, form), lastRunAt: k.lastRunAt == null ? undefined : form === "ms" ? ms(k.lastRunAt) : k.lastRunAt });
for (const k of cad.ticks) for (const form of ["iso", "ms"]) {
  const a = tickArgs(k, form);
  const r = fnOk("shouldRunTick") ? withNow(SENT1, () => safe(() => C.shouldRunTick(a))) : { v: undefined, err: new Error("shouldRunTick missing") }; sig.push(JSON.stringify(r.v));
  const v = r.v || {};
  check(!r.err && v.run === k.expect.run && v.cadence === k.expect.cadence && typeof v.reason === "string" && v.reason.length > 0, `shouldRunTick [${form}] ${k.id} → run ${k.expect.run}, cadence ${k.expect.cadence}, reason non-empty (got ${r.err ? "threw: " + r.err.message : JSON.stringify(r.v)})`);
  const c2 = runCad(argsOf(k, form));
  check(!r.err && !c2.err && v.cadence === c2.v, `shouldRunTick [${form}] ${k.id}: cadence equals cadenceMinutes for the same input (${JSON.stringify(v.cadence)} vs ${JSON.stringify(c2.v)})`);
}
// shouldRunTick with lastRunAt explicitly null (not just absent) also counts as missing
{ const k = cad.ticks[0], a = { ...argsOf(k, "iso"), lastRunAt: null };
  const r = fnOk("shouldRunTick") ? withNow(SENT1, () => safe(() => C.shouldRunTick(a))) : { err: new Error("shouldRunTick missing") };
  check(!r.err && r.v && r.v.run === true && r.v.cadence === 15, `shouldRunTick 15-min mode, lastRunAt null → run true (got ${r.err ? "threw: " + r.err.message : JSON.stringify(r.v)})`); }
// no Date.now dependence: replay everything with a second sentinel
{ const sig2 = [];
  for (const k of cad.cases) for (const form of ["iso", "ms"]) sig2.push(JSON.stringify(withNow(SENT2, () => runCad(argsOf(k, form))).v));
  for (const k of cad.boundaries) for (const form of ["iso", "ms"]) sig2.push(JSON.stringify(withNow(SENT2, () => runCad(argsOf(k, form))).v));
  for (const k of cad.invalidT0) for (const form of ["iso", "ms"]) { sig2.push(JSON.stringify(withNow(SENT2, () => runCad(badT0(k, form))).v)); sig2.push(JSON.stringify(fnOk("shouldRunTick") ? withNow(SENT2, () => safe(() => C.shouldRunTick(badT0(k, form)))).v : undefined)); }
  for (const k of cad.ticks) for (const form of ["iso", "ms"]) sig2.push(JSON.stringify(fnOk("shouldRunTick") ? withNow(SENT2, () => safe(() => C.shouldRunTick(tickArgs(k, form)))).v : undefined));
  check(fnOk("cadenceMinutes") && fnOk("shouldRunTick") && JSON.stringify(sig) === JSON.stringify(sig2), `no Date.now dependence: identical results with Date.now pinned to ${new Date(SENT1).toISOString()} and ${new Date(SENT2).toISOString()}`); }

// ── Part 2: scripts/push-policy.js (real exported API: decide(n, history, { now, vehicles, flight }))
const PPm = load("push-policy.js");
check(!!PPm.mod, `scripts/push-policy.js loads${PPm.err ? ` (got: ${String(PPm.err.message).split("\n")[0]})` : ""}`);
const PP = PPm.mod || {}, q = J("quiet-cases.json");
check(PP.MINOR_QUIET_MS === 21600000, `push-policy exports MINOR_QUIET_MS === 21600000 (6h) (got ${JSON.stringify(PP.MINOR_QUIET_MS)}; QUIET_WINDOW_HOURS = ${JSON.stringify(PP.QUIET_WINDOW_HOURS)})`);
check(typeof PP.decide === "function", `push-policy exports decide() (got ${typeof PP.decide})`);
// Scripto 18:15 ruling 3: MINOR_QUIET_MS is the single source of truth; QUIET_WINDOW_HOURS may stay only as an alias = 6
check(PP.QUIET_WINDOW_HOURS === undefined || (PP.QUIET_WINDOW_HOURS === 6 && PP.QUIET_WINDOW_HOURS * 3600000 === PP.MINOR_QUIET_MS), `QUIET_WINDOW_HOURS is absent or an alias equal to 6 that agrees with MINOR_QUIET_MS (got QUIET_WINDOW_HOURS ${JSON.stringify(PP.QUIET_WINDOW_HOURS)}, MINOR_QUIET_MS ${JSON.stringify(PP.MINOR_QUIET_MS)})`);
// static scan: no hard-coded 24h quiet value left in push-policy.js / checker-cadence.js (comments stripped). In push-policy any 24h
// literal counts; in checker-cadence only on a line that mentions "quiet" (its LAUNCH_WINDOW beforeMs is a legitimate 24h).
const H24 = [/QUIET\w*\s*[:=]\s*24\b/i, /\b86_?400_?000\b/, /\b24\s*\*\s*(?:60\s*\*\s*60|3_?600)/, /\b1_?440\s*\*\s*60/, /\b86_?400\s*\*\s*1_?000\b/];
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, "")) /* keep line numbers */.replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
function scan(rel, quietOnly) {
  let src = null; try { src = fs.readFileSync(path.join(APP, "scripts", rel), "utf8"); } catch (e) { return { err: e.message.split("\n")[0], hits: [] }; }
  const hits = stripComments(src).split("\n").map((l, i) => ({ l, i: i + 1 })).filter((x) => (!quietOnly || /quiet/i.test(x.l)) && H24.some((re) => re.test(x.l)));
  return { err: null, hits: hits.map((x) => `${rel}:${x.i}: ${x.l.trim().slice(0, 120)}`) };
}
for (const [rel, q] of [["push-policy.js", false], ["checker-cadence.js", true]]) { const r = scan(rel, q);
  check(!r.err && r.hits.length === 0, `static scan: no hard-coded 24h quiet value in scripts/${rel}${q ? " (lines mentioning quiet)" : ""} (got ${r.err ? "unreadable: " + r.err : JSON.stringify(r.hits)})`); }
for (const k of q.cases) {
  const r = typeof PP.decide === "function" ? withNow(SENT1, () => safe(() => PP.decide(k.n, JSON.parse(JSON.stringify(k.history || q.history)), { now: Date.parse(k.now), vehicles: q.vehicles, flight: q.flight }))) : { err: new Error("decide missing") };
  const v = r.v || {}, cls = v.cls || {};
  check(!r.err && v.push === k.expect.push, `decide: ${k.id} (last push ${(k.history || q.history)[0].sent_at} "${(k.history || q.history)[0].title}", now ${k.now}) → ${k.expect.push ? "SENDS" : "quiet"} (got ${r.err ? "threw: " + r.err.message : `push ${v.push} — ${v.reason}`})`);
  check(!r.err && cls.milestone === k.expect.milestone && (!k.expect.type || cls.type === k.expect.type), `decide: ${k.id} classified ${k.expect.milestone ? `milestone ${k.expect.type}` : "minor"} (got ${r.err ? "error" : `${cls.milestone ? "milestone" : "minor"} ${cls.type}`})`);
}
check(side.fcm === 0 && side.fetch === 0 && side.cp === 0 && side.write === 0, `zero real side effects (FCM ${side.fcm}, fetch ${side.fetch}, child_process ${side.cp}, fs writes ${side.write})${blocked.length ? " " + JSON.stringify(blocked.slice(0, 5)) : ""}`);
console.log(fail ? `❌ CHECKER_CADENCE: ${fail} of ${pass + fail} failed` : `✅ CHECKER_CADENCE: all ${pass} passed`);
process.exit(fail ? 1 : 0);
