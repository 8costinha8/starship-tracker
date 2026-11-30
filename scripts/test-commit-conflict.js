#!/usr/bin/env node
/* Checker commit vs a moving main (offline, local repos only, no network, nothing sent).
   A local bare repo stands in for GitHub (receive.denyNonFastForwards = true, so a force push could not land
   anyway) with two clones: A = this checker run, B = another run that pushed first.
   (1) road.json rebase conflict (26 Oct shape): both runs add a feed item at the top of road.json.
       The old `git pull --rebase` really conflicts here (shown first); safe-commit re-applies A's own change
       on B's newer file and pushes: main ends with BOTH items (newer-live-data-not-lost).
   (1b) a true conflict (same value changed two ways): A skips cleanly, no rebase left, main untouched.
   (2) non-fast-forward push rejection (no text conflict): B appended to data/review-sources.json first.
   (3) a transient push error retries with the small in-run backoff; (4) permanent rejection skips cleanly;
   (5) catch-up at the start of a run never leaves a rebase or merge behind.
   Every git call is recorded: no push may carry --force / --force-with-lease / a "+" refspec. */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const SC = require("./safe-commit.js");

let pass = 0; const fails = [];
function check(cond, msg) { if (cond) { pass++; console.log("ok   " + msg); } else { fails.push(msg); console.log("FAIL " + msg); } }

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", HOME: fs.mkdtempSync(path.join(os.tmpdir(), "cc-home-")) };
for (const k of Object.keys(ENV)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|AUTHOR|COMMITTER)/.test(k)) delete ENV[k];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
const tryG = (cwd, ...args) => { try { return { ok: true, out: git(cwd, ...args) }; } catch (e) { return { ok: false, err: e }; } };
const calls = [];
const recExec = (fail) => (cmd, args, opts) => { calls.push(args.slice()); if (fail && fail(args)) { const e = new Error("simulated push failure"); e.status = 1; e.stderr = "fatal: unable to access remote (simulated)"; throw e; } return execFileSync(cmd, args, { ...opts, env: ENV }); };
const sleeps = []; const sleep = (ms) => sleeps.push(ms);
const quiet = () => {};
const rd = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const wj = (dir, f, o) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), JSON.stringify(o, null, 2) + "\n"); };
const rj = (dir, f) => JSON.parse(rd(dir, f));
const mainOf = (bare) => git(bare, "rev-parse", "refs/heads/main").trim();
const showMain = (bare, f) => JSON.parse(git(bare, "show", `main:${f}`));
const inRebase = (dir) => fs.existsSync(path.join(dir, ".git", "rebase-merge")) || fs.existsSync(path.join(dir, ".git", "rebase-apply")) || fs.existsSync(path.join(dir, ".git", "MERGE_HEAD"));

function setup() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "commit-conflict-"));
  const bare = path.join(t, "remote.git"), seed = path.join(t, "seed"), A = path.join(t, "A"), B = path.join(t, "B");
  git(t, "init", "-q", "--bare", "-b", "main", bare);
  git(bare, "config", "receive.denyNonFastForwards", "true");
  git(bare, "config", "receive.denyDeletes", "true");
  git(t, "init", "-q", "-b", "main", seed);
  for (const d of [seed]) { git(d, "config", "user.name", "seed"); git(d, "config", "user.email", "seed@example.invalid"); }
  wj(seed, "road.json", { flight: 16, updatedAt: "2026-11-30T15:00:00.000Z", categories: [{ id: "ship", status: "Stacked", history: [] }, { id: "booster", status: "Static fire done", history: [] }], feed_items: [{ id: "f1", title: "Old item", at: "2026-11-30T14:00:00Z" }] });
  wj(seed, "data/review-sources.json", { flight: 16, sources: [{ id: "x:1", text: "S1" }], updated_at: "2026-11-30T15:00:00.000Z" });
  fs.writeFileSync(path.join(seed, "app.js"), "const FLIGHTS = [\n  { n: 15 },\n];\n");
  git(seed, "add", "-A"); git(seed, "commit", "-q", "-m", "seed"); git(seed, "remote", "add", "origin", bare); git(seed, "push", "-q", "origin", "main");
  for (const d of [A, B]) { git(t, "clone", "-q", bare, d); git(d, "config", "user.name", path.basename(d)); git(d, "config", "user.email", path.basename(d) + "@example.invalid"); }
  return { t, bare, A, B };
}
const noForce = () => calls.filter((a) => a[0] === "push").every((a) => !a.some((x) => /^(-f|--force.*|--mirror)$/.test(x) || /^\+/.test(x)));
const pushCount = () => calls.filter((a) => a[0] === "push").length;

// ---------------------------------------------------------------------------------------------
console.log("== (1) road.json rebase conflict: both runs add a feed item at the top ==");
{
  const { bare, A, B, t } = setup();
  // B (another run) pushes a NEWER live entry first
  const rb = rj(B, "road.json"); rb.feed_items.unshift({ id: "fB", title: "NEWER: B24 rolled to the pad", at: "2026-11-30T15:10:00Z" }); rb.updatedAt = "2026-11-30T15:10:05.000Z"; wj(B, "road.json", rb);
  git(B, "commit", "-qam", "Auto: Road (B)"); git(B, "push", "-q");
  const bHead = mainOf(bare);
  // A (this run, started before B pushed) adds its own item in the same place
  const ra = rj(A, "road.json"); ra.feed_items.unshift({ id: "fA", title: "A: S43 static fire", at: "2026-11-30T15:05:00Z" }); ra.updatedAt = "2026-11-30T15:05:30.000Z"; wj(A, "road.json", ra);
  // proof the shape is a real rebase conflict for the OLD path (`git pull --rebase`), in a throwaway copy of A
  const C = path.join(t, "C"); execFileSync("cp", ["-a", A, C]);
  git(C, "commit", "-qam", "Auto: Road (old path)");
  const old = tryG(C, "pull", "--rebase", "-q");
  check(!old.ok && inRebase(C), "old path: `git pull --rebase` conflicts on road.json and leaves the clone mid-rebase (the 26 Oct failure)");
  calls.length = 0; sleeps.length = 0;
  const r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road to Flight 16 — 1 update(s)", exec: recExec(), sleep, log: quiet, identity: false });
  check(r.status === "pushed" && r.merged === true, `A re-applied its own change on the newer main and pushed (status ${r.status}, merged ${r.merged}, attempts ${r.attempts})`);
  const m = showMain(bare, "road.json"), ids = m.feed_items.map((x) => x.id);
  check(ids.includes("fB"), "newer-live-data-not-lost: B's newer entry fB is still in the final main");
  check(ids.includes("fA"), "A's own entry fA is in the final main");
  check(ids.includes("f1") && ids.length === 3, `no other entry lost or duplicated (feed ${ids.join(",")})`);
  check(m.updatedAt === "2026-11-30T15:10:05.000Z", "updatedAt keeps the later of the two timestamps (B's)");
  check(tryG(bare, "merge-base", "--is-ancestor", bHead, "main").ok, "B's commit is an ancestor of final main (fast-forward only, no history rewritten)");
  check(git(bare, "rev-list", "--count", "main").trim() === "3", "main = seed + B + A (one new commit from A, no merge commit, nothing amended)");
  check(!inRebase(A) && git(A, "status", "--porcelain").trim() === "", "A's clone: no rebase/merge in progress, working tree clean");
  check(noForce(), `no force push (pushes made: ${pushCount()}, none with --force / + refspec)`);
  check(sleeps.length === 1 && sleeps[0] === SC.BACKOFF_MS[0], `one small in-run backoff before the retry (${sleeps.join(",")} ms)`);
}

console.log("== (1b) true conflict: the same value changed two ways → skip cleanly ==");
{
  const { bare, A, B } = setup();
  const rb = rj(B, "road.json"); rb.categories[0].status = "Rolled to the pad"; rb.feed_items.unshift({ id: "fB", title: "NEWER from B", at: "2026-11-30T15:10:00Z" }); wj(B, "road.json", rb);
  git(B, "commit", "-qam", "Auto: Road (B)"); git(B, "push", "-q");
  const bHead = mainOf(bare);
  const aStart = git(A, "rev-parse", "HEAD").trim();
  const ra = rj(A, "road.json"); ra.categories[0].status = "Cryo test"; wj(A, "road.json", ra);
  const aText = rd(A, "road.json");
  calls.length = 0;
  const r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road (A)", exec: recExec(), sleep, log: quiet, identity: false });
  check(r.status === "skipped", `A skipped (${r.reason})`);
  check(mainOf(bare) === bHead, "main untouched: still exactly B's commit");
  check(showMain(bare, "road.json").feed_items.some((x) => x.id === "fB"), "newer-live-data-not-lost: B's newer entry fB is still in main");
  check(git(A, "rev-parse", "HEAD").trim() === aStart, "A's HEAD is back where it was before the commit call");
  check(!inRebase(A), "A: no rebase / merge left in progress");
  check(rd(A, "road.json") === aText && git(A, "diff", "--cached", "--name-only").trim() === "", "A's working tree keeps this run's road.json exactly as written, nothing staged");
  check(noForce(), "no force push");
}

console.log("== (2) non-fast-forward push rejection: B appended review sources first ==");
{
  const { bare, A, B } = setup();
  const sb = rj(B, "data/review-sources.json"); sb.sources.push({ id: "x:B-newer", text: "NEWER source from B" }); sb.updated_at = "2026-11-30T15:20:00.000Z"; wj(B, "data/review-sources.json", sb);
  git(B, "commit", "-qam", "Auto: review sources (B)"); git(B, "push", "-q");
  const bHead = mainOf(bare);
  const sa = rj(A, "data/review-sources.json"); sa.sources.unshift({ id: "x:A", text: "source from A" }); sa.updated_at = "2026-11-30T15:15:00.000Z"; wj(A, "data/review-sources.json", sa);
  const ra = rj(A, "road.json"); ra.categories[1].status = "Rolled back"; wj(A, "road.json", ra);
  calls.length = 0; sleeps.length = 0;
  const r = SC.commitAndPushSafe({ root: A, files: ["road.json", "data/review-sources.json"], message: "Auto: Road (A)", exec: recExec(), sleep, log: quiet, identity: false });
  const firstPush = calls.find((a) => a[0] === "push");
  check(r.status === "pushed" && r.attempts === 2, `first push rejected (non-fast-forward), second push landed (status ${r.status}, attempts ${r.attempts})`);
  const s = showMain(bare, "data/review-sources.json").sources.map((x) => x.id);
  check(s.includes("x:B-newer"), "newer-live-data-not-lost: B's newer source x:B-newer is still in the final main");
  check(s.includes("x:A") && s.includes("x:1") && s.length === 3, `A's source added, nothing dropped (${s.join(",")})`);
  check(showMain(bare, "road.json").categories[1].status === "Rolled back", "A's road.json change is in main");
  check(tryG(bare, "merge-base", "--is-ancestor", bHead, "main").ok, "B's commit is an ancestor of final main");
  check(noForce() && firstPush && firstPush.includes("HEAD:refs/heads/main"), `no force push (push args: ${firstPush && firstPush.join(" ")})`);
}

console.log("== (3) transient push error (not behind main): retry after a small backoff ==");
{
  const { bare, A } = setup();
  const ra = rj(A, "road.json"); ra.flight = 17; wj(A, "road.json", ra);
  let n = 0; calls.length = 0; sleeps.length = 0;
  const r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road (A)", exec: recExec((a) => a[0] === "push" && n++ === 0), sleep, log: quiet, identity: false });
  check(r.status === "pushed" && r.attempts === 2 && r.merged === false, `pushed on try 2 without any re-apply (status ${r.status})`);
  check(showMain(bare, "road.json").flight === 17, "main has A's change");
  const total = SC.BACKOFF_MS.reduce((a, b) => a + b, 0);
  check(SC.ATTEMPTS === 3 && total <= 10000, `backoff stays small and inside the run: ${SC.ATTEMPTS} tries, ${SC.BACKOFF_MS.join(" + ")} ms max`);
}

console.log("== (4) push rejected every time → skip cleanly, main untouched ==");
{
  const { bare, A } = setup();
  const before = mainOf(bare);
  const aStart = git(A, "rev-parse", "HEAD").trim();
  const ra = rj(A, "road.json"); ra.flight = 18; wj(A, "road.json", ra);
  calls.length = 0;
  const r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road (A)", exec: recExec((a) => a[0] === "push"), sleep, log: quiet, identity: false });
  check(r.status === "skipped" && pushCount() === SC.ATTEMPTS, `skipped after ${pushCount()} tries (${r.reason})`);
  check(mainOf(bare) === before && git(A, "rev-parse", "HEAD").trim() === aStart && !inRebase(A), "main untouched, A's HEAD restored, no rebase left");
  check(rj(A, "road.json").flight === 18, "this run's file is still on disk for the log / next run");
}

console.log("== (5) start-of-run catch-up never leaves a rebase or merge behind ==");
{
  const { bare, A, B } = setup();
  const rb = rj(B, "road.json"); rb.flight = 99; wj(B, "road.json", rb); git(B, "commit", "-qam", "B"); git(B, "push", "-q");
  const ra = rj(A, "road.json"); ra.flight = 42; wj(A, "road.json", ra); // dirty file that main also changed
  const ok = SC.catchUp({ root: A, exec: recExec(), log: quiet });
  check(ok === false && !inRebase(A) && rj(A, "road.json").flight === 42, "dirty overlap: catch-up refuses, keeps the local file, no rebase/merge state");
  git(A, "checkout", "-q", "--", "road.json");
  check(SC.catchUp({ root: A, exec: recExec(), log: quiet }) === true && git(A, "rev-parse", "HEAD").trim() === mainOf(bare), "clean tree: fast-forwards to the newest main");
}

console.log("== (6) merge rules ==");
{
  const C = SC.CONFLICT;
  check(SC.merge3({ a: 1 }, { a: 2 }, { a: 1, b: 3 }).a === 2, "ours-only change kept, theirs-only key kept");
  check(SC.merge3({ a: 1 }, { a: 2 }, { a: 3 }) === C, "same scalar changed two ways = conflict");
  check(SC.merge3({ a: 1, b: 2 }, { b: 2 }, { a: 1, b: 2 }).a === undefined, "our deletion of an untouched key is kept");
  check(SC.merge3({ a: 1 }, {}, { a: 5 }) === C, "we delete what they changed = conflict");
  check(SC.merge3([{ id: 1, v: 1 }], [{ id: 1, v: 1 }, { id: 2 }], [{ id: 1, v: 9 }]).length === 2, "array items matched by id: their edit + our new item");
  check(SC.merge3([{ id: 1 }, { id: 1 }], [{ id: 1 }], [{ id: 2 }]) === C, "duplicate ids = conflict (no guessing)");
  let threw = false; try { SC.assertNoForce(["--force-with-lease", "origin", "main"]); } catch { threw = true; }
  let threw2 = false; try { SC.assertNoForce(["origin", "+HEAD:main"]); } catch { threw2 = true; }
  check(threw && threw2, "assertNoForce refuses --force-with-lease and a + refspec");
}

console.log("== (7) the checkers use this path ==");
{
  const src = (f) => fs.readFileSync(path.join(__dirname, f), "utf8");
  for (const f of ["check-road.js", "check-flights.js", "health.js"]) check(!/pull --rebase/.test(src(f)) && /safe-commit\.js/.test(src(f)), `${f}: no \`git pull --rebase\`, commits through safe-commit.js`);
}

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
console.log("All commit-conflict checks passed.");
