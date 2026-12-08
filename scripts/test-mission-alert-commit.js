#!/usr/bin/env node
/* mission-alert.js commit path on scripts/safe-commit.js (offline, local repos only, NOTHING sent).
   The old path (mission-alert.js:870 at bc5c6a4) was `git pull --rebase --quiet; git push` after a sent alert.
   Now commitAlert() commits road.json + notifications.json through safe-commit: never forced; main moved →
   re-apply only the alert's change on the newest main; a real conflict → skip cleanly, logged, not thrown.
   No send path is reachable here: firebase-admin / fcm-send / push-send are blocked at require time, global fetch
   throws, and only commitAlert() (the git step) is called — never sendMissionAlert / runFromEnv.
   (5) reproduces Tusk's R1 (7cc9fb2 verification) on a FROZEN copy of the real notifications.json (tests/fixtures). */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const { execFileSync } = require("child_process");
const TMP_DIRS = []; const mkTmp = (pre) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), pre)); TMP_DIRS.push(d); return d; }; process.on("exit", () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } }); // temp dirs removed when the test exits

// ---- hard stubs: no notification path can run in this test ----
const blockedLoads = [];
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  if (/firebase-admin|fcm-send|push-send|send-oneoff|test-push/.test(req)) { blockedLoads.push(req); throw new Error(`test-mission-alert-commit: blocked require ${req}`); }
  return origLoad.call(this, req, ...rest);
};
let fetchCalls = 0;
globalThis.fetch = async () => { fetchCalls++; throw new Error("test-mission-alert-commit: network blocked"); };

const MA = require("./mission-alert.js");
let pass = 0; const fails = [];
function check(cond, msg) { if (cond) { pass++; console.log("ok   " + msg); } else { fails.push(msg); console.log("FAIL " + msg); } }

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", HOME: mkTmp("mac-home-") };
for (const k of Object.keys(ENV)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|AUTHOR|COMMITTER)/.test(k)) delete ENV[k];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
const calls = [];
const exec = (cmd, args, opts) => { calls.push(args.slice()); return execFileSync(cmd, args, { ...opts, env: ENV }); };
const rj = (d, f) => JSON.parse(fs.readFileSync(path.join(d, f), "utf8"));
const wj = (d, f, o) => fs.writeFileSync(path.join(d, f), JSON.stringify(o, null, 2) + "\n");
const showMain = (bare, f) => JSON.parse(git(bare, "show", `main:${f}`));
const mainOf = (bare) => git(bare, "rev-parse", "refs/heads/main").trim();
const inRebase = (d) => ["rebase-merge", "rebase-apply", "MERGE_HEAD"].some((x) => fs.existsSync(path.join(d, ".git", x)));
const noForce = () => calls.filter((a) => a[0] === "push").every((a) => !a.some((x) => /^(-f|--force.*|--mirror)$/.test(x) || /^\+/.test(x)));

function setup() {
  const t = mkTmp("mission-commit-");
  const bare = path.join(t, "remote.git"), seed = path.join(t, "seed"), A = path.join(t, "A"), B = path.join(t, "B");
  git(t, "init", "-q", "--bare", "-b", "main", bare); git(bare, "config", "receive.denyNonFastForwards", "true");
  git(t, "init", "-q", "-b", "main", seed); git(seed, "config", "user.name", "seed"); git(seed, "config", "user.email", "seed@example.invalid");
  wj(seed, "road.json", { flight: 16, updatedAt: "2026-11-30T15:00:00.000Z", feed_items: [{ id: "f1", title: "Old" }], mission_alerts: { flight: 16, sent: {}, events: [{ key: "liftoff", title: "Liftoff" }, { key: "meco", title: "MECO" }] } });
  wj(seed, "notifications.json", { pushes: [{ title: "Earlier push", at: "2026-11-30T12:00:00Z", verdict: "sent" }] });
  fs.writeFileSync(path.join(seed, "app.js"), "const FLIGHTS = [\n  { n: 15 },\n];\n");
  git(seed, "add", "-A"); git(seed, "commit", "-q", "-m", "seed"); git(seed, "remote", "add", "origin", bare); git(seed, "push", "-q", "origin", "main");
  for (const d of [A, B]) { git(t, "clone", "-q", bare, d); git(d, "config", "user.name", path.basename(d)); git(d, "config", "user.email", path.basename(d) + "@example.invalid"); }
  return { bare, A, B };
}
// the other run (checker) pushes NEWER live data: a Road feed item + its own push-log row (same end of the array)
function otherRunPushes(B) {
  const r = rj(B, "road.json"); r.feed_items.unshift({ id: "fB", title: "NEWER: B24 rolled to the pad" }); r.updatedAt = "2026-11-30T15:10:00.000Z"; wj(B, "road.json", r);
  const n = rj(B, "notifications.json"); n.pushes.push({ title: "NEWER checker push", at: "2026-11-30T15:10:00Z", verdict: "sent" }); wj(B, "notifications.json", n);
  git(B, "commit", "-qam", "Auto: Road (B)"); git(B, "push", "-q");
}
// what a sent alert leaves on disk (as sendMissionAlert's save + saveLog would), written here directly: nothing is sent
function alertWritten(A, key = "liftoff") {
  const r = rj(A, "road.json"); r.mission_alerts.sent[`16|${key}`] = "2026-11-30T15:05:00Z"; r.updatedAt = "2026-11-30T15:05:00.000Z"; wj(A, "road.json", r);
  const n = rj(A, "notifications.json"); n.pushes.push({ title: `Mission alert ${key}`, at: "2026-11-30T15:05:00Z", verdict: "sent" }); wj(A, "notifications.json", n);
}

console.log("== (1) mission-alert.js uses safe-commit, no `git pull --rebase` ==");
{
  const src = fs.readFileSync(path.join(__dirname, "mission-alert.js"), "utf8");
  check(!/pull --rebase/.test(src), "mission-alert.js has no `git pull --rebase`");
  check(/function commitAlert\(/.test(src) && /require\("\.\/safe-commit\.js"\)\)\.commitAndPushSafe\(/.test(src), "commitAlert() commits through safe-commit.js commitAndPushSafe");
  check(/if \(!dry_run && \(row\.verdict === "sent"\) && env\.CI\) commitAlert\(/.test(src), "runFromEnv commits a sent alert only via commitAlert (same guard as before: not dry run, sent, CI)");
  let seen = null; const fake = { commitAndPushSafe: (o) => { seen = o; return { status: "pushed" }; } };
  MA.commitAlert({ root: "/nonexistent", key: "meco", verdict: "sent", log: () => {}, sc: fake });
  check(seen && seen.files.join(",") === "road.json,notifications.json" && seen.message === "Auto: mission alert — meco (sent)", "it commits exactly road.json + notifications.json with the old message");
}

console.log("== (2) conflict on both files (normal mode): data from both runs preserved ==");
{
  const { bare, A, B } = setup();
  otherRunPushes(B); const bHead = mainOf(bare);
  alertWritten(A);
  // proof: the old path really conflicts on this shape
  const C = A + "-old"; execFileSync("cp", ["-a", A, C]); git(C, "commit", "-qam", "old path");
  let oldOk = true; try { git(C, "pull", "--rebase", "-q"); } catch { oldOk = false; }
  check(!oldOk && inRebase(C), "old path: `git pull --rebase` conflicts and leaves the clone mid-rebase");
  calls.length = 0; const logs = [];
  const r = MA.commitAlert({ root: A, key: "liftoff", verdict: "sent", log: (...m) => logs.push(m.join(" ")), exec });
  const road = showMain(bare, "road.json"), pushes = showMain(bare, "notifications.json").pushes.map((p) => p.title);
  check(r.status === "pushed" && r.merged === true, `alert commit re-applied on the newer main and pushed (status ${r.status})`);
  check(road.feed_items.some((x) => x.id === "fB") && pushes.includes("NEWER checker push"), "newer-live-data-not-lost: the checker's newer feed item and push row are in final main");
  check(road.mission_alerts.sent["16|liftoff"] && pushes.includes("Mission alert liftoff"), "the alert's sent marker and push-log row are in final main (no duplicate send next time)");
  check(pushes.length === 3 && pushes[0] === "Earlier push", `push log: nothing lost or duplicated (${pushes.join(" | ")})`);
  check(git(bare, "merge-base", "--is-ancestor", bHead, "main") === "" && noForce(), "fast-forward only on top of the other run, no force push");
  check(!inRebase(A), "no rebase / merge left in the clone");
}

console.log("== (3) watch mode: HEAD moved onto origin/main, other files not reverted ==");
{
  const { bare, A, B } = setup();
  fs.writeFileSync(path.join(B, "app.js"), "const FLIGHTS = [\n  { n: 15 },\n  { n: 16 },\n];\n"); otherRunPushes(B);
  // watch mode: refreshRoadFromMain did `fetch` + `checkout origin/main -- road.json notifications.json`, then the alert was written
  git(A, "fetch", "-q", "origin", "main"); git(A, "checkout", "origin/main", "--", "road.json", "notifications.json");
  alertWritten(A, "meco");
  calls.length = 0;
  const r = MA.commitAlert({ root: A, key: "meco", verdict: "sent", watching: true, log: () => {}, exec });
  check(r.status === "pushed" && r.merged === false, `pushed on the first try from origin/main (status ${r.status})`);
  check(git(bare, "show", "main:app.js").includes("{ n: 16 }"), "the other run's newer app.js is NOT reverted by the alert commit");
  check(showMain(bare, "road.json").mission_alerts.sent["16|meco"] && showMain(bare, "road.json").feed_items.some((x) => x.id === "fB"), "alert marker + newer feed item both in main");
  check(git(bare, "show", "--stat", "--format=", "main").trim().split("\n").length <= 3 && noForce(), "the commit holds just the alert's files; no force push");
}

console.log("== (4) true conflict: skipped cleanly, logged, not thrown, main untouched ==");
{
  const { bare, A, B } = setup();
  const rb = rj(B, "road.json"); rb.mission_alerts.flight = 17; wj(B, "road.json", rb); git(B, "commit", "-qam", "B rollover"); git(B, "push", "-q");
  const bHead = mainOf(bare);
  const ra = rj(A, "road.json"); ra.mission_alerts.flight = 16.5; wj(A, "road.json", ra);
  const before = fs.readFileSync(path.join(A, "road.json"), "utf8");
  const logs = []; let threw = false, r = null;
  try { r = MA.commitAlert({ root: A, key: "liftoff", verdict: "sent", log: (...m) => logs.push(m.join(" ")), exec }); } catch { threw = true; }
  check(!threw && r.status === "skipped" && logs.some((l) => /mission-alert commit\/push: skipped, main untouched/.test(l)), "skip is logged, not thrown (as the old catch-and-log did)");
  check(mainOf(bare) === bHead && showMain(bare, "road.json").mission_alerts.flight === 17, "main untouched: the newer main value is kept");
  check(fs.readFileSync(path.join(A, "road.json"), "utf8") === before && !inRebase(A), "the alert's files stay on disk as written; no rebase left");
}

console.log("== (5) Tusk's R1 on a FROZEN copy of the real notifications.json: check-road saves, then the mission-alert save ==");
{
  const FIX = path.join(__dirname, "..", "tests", "fixtures", "commit-conflict", "notifications-bc5c6a4.json");
  const fixture = JSON.parse(fs.readFileSync(FIX, "utf8"));
  const { bare, A, B } = setup();
  fs.copyFileSync(FIX, path.join(B, "notifications.json")); git(B, "commit", "-qam", "real push log"); git(B, "push", "-q");
  // the alert run (watch mode) refreshed road.json + notifications.json from origin/main BEFORE check-road's save landed
  git(A, "fetch", "-q", "origin", "main"); git(A, "checkout", "origin/main", "--", "road.json", "notifications.json");
  const last = fixture.pushes[fixture.pushes.length - 1];
  // check-road (B) saves: a Road feed item + its push-log row (same key as an existing row: repeated key ids)
  const rb = rj(B, "road.json"); rb.feed_items.unshift({ id: "fB", title: "NEWER Road item" }); wj(B, "road.json", rb);
  const nb = rj(B, "notifications.json"); nb.pushes.push({ ...last, title: "check-road push (newer)", at: "2026-11-30T18:40:00.000Z", sent_at: "2026-11-30T18:40:04.000Z" }); wj(B, "notifications.json", nb);
  git(B, "commit", "-qam", "Auto: Road + push log (check-road)"); git(B, "push", "-q");
  // then the mission alert's save: sent marker + its push-log row
  const ra = rj(A, "road.json"); ra.mission_alerts.sent["16|liftoff"] = "2026-11-30T18:41:00Z"; wj(A, "road.json", ra);
  const na = rj(A, "notifications.json"); na.pushes.push({ title: "🚀 Liftoff! Flight 16", body: "stub", at: "2026-11-30T18:41:00.000Z", sent_at: "2026-11-30T18:41:02.000Z", where: "mission", verdict: "sent", key: last.key }); wj(A, "notifications.json", na);
  calls.length = 0; const logs = [];
  const r = MA.commitAlert({ root: A, key: "liftoff", verdict: "sent", watching: true, log: (...m) => logs.push(m.join(" ")), exec });
  const road = showMain(bare, "road.json"), rows = showMain(bare, "notifications.json").pushes;
  check(r.status === "pushed" && r.merged === true, `the alert's save re-applied on check-road's newer main and pushed, not skipped (status ${r.status}${r.reason ? ", " + r.reason : ""})`);
  check(rows.length === 311 && rows.some((x) => x.title === "check-road push (newer)") && rows.some((x) => x.title === "🚀 Liftoff! Flight 16"), "both saves land: check-road's push row and the alert's push row (309 + 2)");
  check(fixture.pushes.every((x, i) => JSON.stringify(x) === JSON.stringify(rows[i])), "all 309 existing rows kept in place, none duplicated or dropped");
  check(road.feed_items.some((x) => x.id === "fB") && road.mission_alerts.sent["16|liftoff"], "road.json: check-road's newer item and the alert's sent marker both in main");
  check(noForce() && !inRebase(A), "no force push, no rebase left");
}

console.log("== (6) nothing sent ==");
check(blockedLoads.length === 0, `no firebase-admin / fcm-send / push-send load was even attempted (${blockedLoads.length})`);
check(fetchCalls === 0, "no network fetch");
check(!Object.keys(require.cache).some((k) => /firebase-admin|fcm-send/.test(k)), "fcm-send / firebase-admin not in the module cache");

Module._load = origLoad;
console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
console.log("All mission-alert commit checks passed.");
