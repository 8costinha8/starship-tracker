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
   (5) catch-up at the start of a run never leaves a rebase or merge behind; (6) merge rules;
   (7) after a re-apply merge the merged files go through gate.assertClean in WARN mode (logged, never blocking);
   (8) check-road / check-flights / health / mission-alert commit through safe-commit;
   (9) ONE skipped run (the commit throws) does not alarm: health.js alert needs 2+ failed runs in a row;
   (10) race on a FROZEN copy of the real notifications.json (repeated key ids → rows matched by content): both rows land;
   (11) dirty-retry recovery (catchUp with the named file; main moving again inside one call; skip restores cleanly);
   (12) a t0 changed two ways is a conflict (later-wins is only for bookkeeping stamps).
   Every git call is recorded: no push may carry --force / --force-with-lease / a "+" refspec. */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const TMP_DIRS = []; const mkTmp = (pre) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), pre)); TMP_DIRS.push(d); return d; }; process.on("exit", () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } }); // temp dirs removed when the test exits
const SC = require("./safe-commit.js");

let pass = 0; const fails = [];
function check(cond, msg) { if (cond) { pass++; console.log("ok   " + msg); } else { fails.push(msg); console.log("FAIL " + msg); } }

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", HOME: mkTmp("cc-home-") };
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
  const t = mkTmp("commit-conflict-");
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
  { // repeated key ids → rows matched by whole content (canonical JSON, sorted keys, + occurrence number)
    const x = { key: "k", title: "a" }, y = { key: "k", title: "b" };
    const m = SC.merge3([x, y], [x, y, { key: "k", title: "ours" }], [x, y, { key: "k", title: "theirs" }]);
    check(Array.isArray(m) && m.length === 4 && m.filter((r) => r.title === "ours").length === 1 && m.filter((r) => r.title === "theirs").length === 1, "repeated key ids: rows matched by content, both new rows land once");
    const same = SC.merge3([x, y], [x, y, { key: "k", title: "same" }], [x, y, { title: "same", key: "k" }]);
    check(same.length === 3 && same.filter((r) => r.title === "same").length === 1, "a genuinely identical row added by both sides (key order differs) lands once");
    const rep = SC.merge3([x, x, y], [x, x, y, { t: 1 }], [x, x, y, { t: 2 }]);
    check(rep.length === 5 && rep.filter((r) => r.title === "a").length === 2, "a row repeated in the base (identical twice) stays twice: not doubled, not dropped");
    check(SC.merge3([x, y], [{ key: "k", title: "a2" }, y], [{ key: "k", title: "a3" }, y]) === C, "both sides replaced the same base row with different rows (same key) = conflict, no silent duplicate");
    check(JSON.stringify(SC.merge3([x, y], [y], [x, y, { t: 3 }])) === JSON.stringify([y, { t: 3 }]), "content mode: our removal of an untouched row + their new row");
  }
  { // later-wins only for bookkeeping stamps
    const T = (h) => `2026-11-30T${h}:00Z`;
    check(SC.merge3({ updatedAt: T("12:00") }, { updatedAt: T("11:30") }, { updatedAt: T("12:45") }).updatedAt === T("12:45"), "bookkeeping stamp updatedAt: later ISO time kept");
    check(SC.merge3({ last_ok: T("12:00") }, { last_ok: T("12:50") }, { last_ok: T("12:45") }).last_ok === T("12:50"), "bookkeeping stamp last_*: later ISO time kept");
    for (const k of ["t0", "net", "liftoffAt", "at", "published_utc"]) check(SC.merge3({ [k]: T("12:00") }, { [k]: T("11:30") }, { [k]: T("12:45") }) === C, `event time ${k} changed two ways = conflict (no later-wins)`);
  }
  let threw = false; try { SC.assertNoForce(["--force-with-lease", "origin", "main"]); } catch { threw = true; }
  let threw2 = false; try { SC.assertNoForce(["origin", "+HEAD:main"]); } catch { threw2 = true; }
  check(threw && threw2, "assertNoForce refuses --force-with-lease and a + refspec");
}

console.log("== (7) deploy gate after a re-apply merge: warn only, logged, never blocks ==");
{
  const setupRace = () => {
    const env = setup();
    const rb = rj(env.B, "road.json"); rb.feed_items.unshift({ id: "fB", title: "NEWER from B", at: "2026-11-30T15:10:00Z" }); wj(env.B, "road.json", rb);
    git(env.B, "commit", "-qam", "B"); git(env.B, "push", "-q");
    const ra = rj(env.A, "road.json"); ra.feed_items.unshift({ id: "fA", title: "A item", at: "2026-11-30T15:05:00Z" }); wj(env.A, "road.json", ra);
    return env;
  };
  { // stub gate that reports a finding (as assertClean does in warn mode)
    const { bare, A } = setupRace(); const fresh = mainOf(bare); const seen = []; const logs = [];
    const gate = { assertClean: ({ root, files, log }) => { seen.push({ head: git(root, "rev-parse", "HEAD").trim(), files, disk: rj(root, "road.json").feed_items.map((x) => x.id).join(",") }); log("::error::Deploy gate: 1 NEW validator error(s)\n  [A1] stub finding"); return { ok: true, warned: true, newErrors: [{ id: "A1", msg: "stub finding" }] }; } };
    const r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road (A)", exec: recExec(), sleep, log: (m) => logs.push(m), identity: false, gate });
    check(seen.length === 1 && seen[0].files.join() === "road.json", "gate.assertClean called once after the re-apply, on the merged road.json");
    check(seen[0] && seen[0].head === fresh && seen[0].disk === "fA,fB,f1", "gate compares the merged file against the NEWEST main (HEAD = fresh main, working tree = merged)");
    check(logs.some((l) => /gate after re-apply: ::error::Deploy gate: 1 NEW/.test(l)) && logs.some((l) => /1 finding\(s\) logged, not blocking/.test(l)), "the finding is logged");
    check(r.status === "pushed" && showMain(bare, "road.json").feed_items.some((x) => x.id === "fA"), "a gate finding does not block: merged commit pushed");
  }
  { // a gate that throws (PIPELINE_GATE=block or a crash) still does not block after a re-apply
    const { bare, A } = setupRace(); const logs = [];
    const gate = { assertClean: () => { throw new Error("GATE blocked the commit: A1"); } };
    const r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road (A)", exec: recExec(), sleep, log: (m) => logs.push(m), identity: false, gate });
    check(r.status === "pushed" && logs.some((l) => /GATE blocked the commit: A1 \(logged, not blocking\)/.test(l)), "a throwing gate is caught and logged; the merged commit is still pushed");
  }
  { // the real scripts/gate.js (validate.mjs --ratchet) in its default warn mode, on a copy of the real data files
    const saved = process.env.PIPELINE_GATE; delete process.env.PIPELINE_GATE;
    const ROOT = path.join(__dirname, ".."), t = mkTmp("commit-conflict-real-");
    const bare = path.join(t, "remote.git"), seed = path.join(t, "seed"), A = path.join(t, "A"), B = path.join(t, "B");
    git(t, "init", "-q", "--bare", "-b", "main", bare); git(bare, "config", "receive.denyNonFastForwards", "true");
    git(t, "init", "-q", "-b", "main", seed); git(seed, "config", "user.name", "seed"); git(seed, "config", "user.email", "seed@example.invalid");
    for (const f of ["app.js", "road.json", "road-media.json", "notifications.json", "index.html", "data/health.json", "data/needs-review.json"]) { fs.mkdirSync(path.dirname(path.join(seed, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(seed, f)); }
    git(seed, "add", "-A"); git(seed, "commit", "-q", "-m", "seed"); git(seed, "remote", "add", "origin", bare); git(seed, "push", "-q", "origin", "main");
    for (const d of [A, B]) { git(t, "clone", "-q", bare, d); git(d, "config", "user.name", path.basename(d)); git(d, "config", "user.email", path.basename(d) + "@example.invalid"); }
    const addItem = (d, id, title) => { const r = rj(d, "road.json"); const tpl = r.feed_items[0] || {}; r.feed_items.unshift({ ...tpl, id, title }); wj(d, "road.json", r); };
    addItem(B, "cc-test-B", "NEWER item from B"); git(B, "commit", "-qam", "B"); git(B, "push", "-q");
    addItem(A, "cc-test-A", "Item from A");
    const logs = []; let got = null, err = null, r = null;
    try { r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road (A)", exec: recExec(), sleep, log: (m) => logs.push(m), identity: false, onGate: (g) => { got = g; } }); } catch (e) { err = e; }
    if (saved !== undefined) process.env.PIPELINE_GATE = saved;
    const ids = (() => { try { return showMain(bare, "road.json").feed_items.map((x) => x.id); } catch { return []; } })();
    check(!err && r && r.status === "pushed" && got && got.ok === true && !got.crashed && !got.skipped, `real gate.assertClean (warn) validated the merged road.json without blocking (${got ? `${(got.newErrors || []).length} new, ${got.existing} known, ${(got.advisory || []).length} advisory` : "not called"})`);
    check(ids.includes("cc-test-A") && ids.includes("cc-test-B"), "newer-live-data-not-lost on the real data: both items in final main");
    check(logs.some((l) => /^gate after re-apply: /.test(l)), `gate output logged: ${(logs.find((l) => /^gate after re-apply: /.test(l)) || "").slice(0, 110)}`);
  }
  { // no re-apply (plain push) → the gate after merge is not run again
    const { A } = setup(); let called = 0;
    const ra = rj(A, "road.json"); ra.flight = 20; wj(A, "road.json", ra);
    SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "Auto: Road (A)", exec: recExec(), sleep, log: quiet, identity: false, gate: { assertClean: () => { called++; return { ok: true }; } } });
    check(called === 0, "no re-apply → no extra gate run (the normal pre-commit gate in commitAndPush still applies)");
  }
}

console.log("== (8) the checkers use this path ==");
{
  const src = (f) => fs.readFileSync(path.join(__dirname, f), "utf8");
  for (const f of ["check-road.js", "check-flights.js", "health.js", "mission-alert.js"]) check(!/pull --rebase/.test(src(f)) && /safe-commit\.js/.test(src(f)), `${f}: no \`git pull --rebase\`, commits through safe-commit.js`);
}

console.log("== (9) one skipped run does not alarm (health.js / watchdog) ==");
{
  const H = require("./health.js");
  const skipErr = new Error("commit skipped, main untouched (road.json: this run and the newer main changed the same value)");
  const prev = { scripts: { "check-road": { status: "ok", consecutive_failures: 0 }, "check-flights": { status: "ok", consecutive_failures: 0 } } };
  const one = H.update(prev, "check-road", { ok: false, error: skipErr, now: Date.parse("2026-11-30T18:00:00Z") });
  check(one.consecutive_failures === 1 && one.alert === false && one.alert_reasons.length === 0, `1 skipped run: consecutive_failures 1, alert ${one.alert} (alert needs >= 2 in a row)`);
  const ok = H.update(one, "check-road", { ok: true, now: Date.parse("2026-11-30T18:15:00Z") });
  check(ok.consecutive_failures === 0 && ok.alert === false, "the next good run resets it to 0");
  const two = H.update(one, "check-road", { ok: false, error: skipErr, now: Date.parse("2026-11-30T18:15:00Z") });
  check(two.alert === true && /2 failed runs in a row/.test(two.alert_reasons[0]), "2 skipped runs in a row would alert (threshold unchanged, health.js)");
  const appSrc = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  check(/X read failed: HTTP 402/.test(appSrc) && !/X read failed: HTTP 402/.test(skipErr.message), "the skip error is not the app's 'X feed offline' chip trigger (HTTP 402 only)");
  const hs = fs.readFileSync(path.join(__dirname, "health.js"), "utf8");
  check(!/require\(["'][^"']*(fcm|firebase|push-sync|notif|mission-alert)/i.test(hs) && !/\bfetch\(/.test(hs), "health.js loads no fcm / firebase / push / notification code and makes no fetch (it only writes + commits data/health.json)");
}

console.log("== (10) race on a FROZEN copy of the real notifications.json (tests/fixtures, 309 rows, repeated key ids) ==");
{
  const FIX = path.join(__dirname, "..", "tests", "fixtures", "commit-conflict", "notifications-bc5c6a4.json");
  const fixture = JSON.parse(fs.readFileSync(FIX, "utf8"));
  const idOf = (e) => { for (const k of ["id", "post_id", "key", "url"]) if (typeof e[k] === "string") return `${k}:${e[k]}`; return "v"; };
  check(fixture.pushes.length === 309 && new Set(fixture.pushes.map(idOf)).size === 142, "fixture: 309 rows, only 142 distinct id/key/url (the shape that made 7cc9fb2 always skip)");
  const { bare, A, B } = setup();
  fs.copyFileSync(FIX, path.join(B, "notifications.json")); git(B, "add", "notifications.json"); git(B, "commit", "-qm", "real push log"); git(B, "push", "-q");
  git(A, "pull", "-q", "--ff-only");
  const last = fixture.pushes[fixture.pushes.length - 1];
  const row = (who, min) => ({ ...last, title: `${last.title} (${who})`, at: `2026-11-30T18:${min}:00.000Z`, sent_at: `2026-11-30T18:${min}:05.000Z` }); // same key as an existing row
  const appendRow = (d, r) => { const j = rj(d, "notifications.json"); j.pushes.push(r); j.pushes = j.pushes.slice(-500); wj(d, "notifications.json", j); };
  appendRow(B, row("B, newer", "40")); git(B, "commit", "-qam", "Auto: push log (B)"); git(B, "push", "-q");
  appendRow(A, row("A", "35"));
  calls.length = 0;
  const r = SC.commitAndPushSafe({ root: A, files: ["notifications.json"], message: "Auto: push log — 1 push(es)", exec: recExec(), sleep, log: quiet, identity: false });
  const rows = showMain(bare, "notifications.json").pushes, canonR = rows.map((x) => JSON.stringify(x));
  check(r.status === "pushed" && r.merged === true, `A's push-log commit re-applied and pushed, not skipped (status ${r.status}${r.reason ? ", " + r.reason : ""})`);
  check(rows.length === 311 && rows.some((x) => x.title.endsWith("(B, newer)")) && rows.some((x) => x.title.endsWith("(A)")), "newer-live-data-not-lost: both new rows in final main (309 + 2)");
  check(fixture.pushes.every((x, i) => JSON.stringify(x) === canonR[i]), "all 309 existing rows kept in place, none duplicated or dropped");
  check(noForce(), "no force push");
}

console.log("== (11) dirty-retry recovery ==");
{ // (a) a commit skipped on try 1 leaves notifications.json dirty; main moves again; catch-up with the named file, try 2 pushes
  const { bare, A, B } = setup();
  const addRow = (d, title) => { const j = rj(d, "data/review-sources.json"); j.sources.push({ id: `x:${title}`, text: title }); wj(d, "data/review-sources.json", j); };
  addRow(B, "B1"); git(B, "commit", "-qam", "B1"); git(B, "push", "-q");
  addRow(A, "A");
  const r1 = SC.commitAndPushSafe({ root: A, files: ["data/review-sources.json"], message: "Auto: review sources (A)", exec: recExec((a) => a[0] === "push"), sleep, log: quiet, identity: false }); // every push fails this time
  check(r1.status === "skipped" && rj(A, "data/review-sources.json").sources.some((x) => x.id === "x:A") && git(A, "status", "--porcelain").trim() === "M data/review-sources.json", "try 1 skipped: this run's change still on disk (file dirty), HEAD restored");
  addRow(B, "B2"); git(B, "commit", "-qam", "B2"); git(B, "push", "-q"); // main moves again
  const plain = SC.catchUp({ root: A, exec: recExec(), log: quiet });
  check(plain === false && rj(A, "data/review-sources.json").sources.some((x) => x.id === "x:A"), "catch-up WITHOUT naming the file: fast-forward refused (local changes would be overwritten), file untouched");
  const logs = [];
  const ok = SC.catchUp({ root: A, exec: recExec(), log: (m) => logs.push(m), files: ["data/review-sources.json"] });
  const disk = rj(A, "data/review-sources.json").sources.map((x) => x.id);
  check(ok === true && git(A, "rev-parse", "HEAD").trim() === mainOf(bare), "catch-up naming the file: only that file restored, main fast-forwarded");
  check(disk.includes("x:A") && disk.includes("x:B1") && disk.includes("x:B2"), `this run's change re-applied on the newer file (${disk.join(",")})`);
  calls.length = 0;
  const r2 = SC.commitAndPushSafe({ root: A, files: ["data/review-sources.json"], message: "Auto: review sources (A)", exec: recExec(), sleep, log: quiet, identity: false });
  const m = showMain(bare, "data/review-sources.json").sources.map((x) => x.id);
  check(r2.status === "pushed" && r2.attempts === 1 && ["x:1", "x:B1", "x:B2", "x:A"].every((id) => m.includes(id)) && m.length === 4, `try 2 pushed on the first push: main has every row once (${m.join(",")})`);
  check(noForce(), "no force push");
}
{ // (b) inside one call: main moves AGAIN between the re-apply and the next push → try 2 rejected, re-applied again, try 3 pushes
  const { bare, A, B } = setup();
  const addRow = (d, title) => { const j = rj(d, "data/review-sources.json"); j.sources.push({ id: `x:${title}`, text: title }); wj(d, "data/review-sources.json", j); };
  addRow(B, "B1"); git(B, "commit", "-qam", "B1"); git(B, "push", "-q");
  addRow(A, "A");
  let pushes = 0;
  const racing = (cmd, args, opts) => { if (args[0] === "push" && ++pushes === 2) { addRow(B, "B2"); git(B, "commit", "-qam", "B2"); git(B, "push", "-q"); } return recExec()(cmd, args, opts); };
  calls.length = 0; sleeps.length = 0;
  const r = SC.commitAndPushSafe({ root: A, files: ["data/review-sources.json"], message: "Auto: review sources (A)", exec: racing, sleep, log: quiet, identity: false });
  const m = showMain(bare, "data/review-sources.json").sources.map((x) => x.id);
  check(r.status === "pushed" && r.attempts === 3 && r.merged, `re-applied twice, pushed on try 3 (status ${r.status}, attempts ${r.attempts})`);
  check(["x:1", "x:B1", "x:B2", "x:A"].every((id) => m.includes(id)) && m.length === 4, `newer-live-data-not-lost: B1 and B2 both kept with A's row (${m.join(",")})`);
  check(sleeps.join(",") === SC.BACKOFF_MS.join(","), `backoff stays ${SC.BACKOFF_MS.join(" + ")} ms inside the run`);
  check(!inRebase(A) && git(A, "status", "--porcelain").trim() === "" && noForce(), "clean clone, no force push");
}
{ // (c) a skip after a re-apply puts HEAD, index and other files back; this run's own file content stays on disk
  const { bare, A, B } = setup();
  fs.writeFileSync(path.join(B, "app.js"), "const FLIGHTS = [\n  { n: 15 },\n  { n: 16 },\n];\n");
  const sb = rj(B, "data/review-sources.json"); sb.sources.push({ id: "x:B" }); wj(B, "data/review-sources.json", sb);
  git(B, "commit", "-qam", "B"); git(B, "push", "-q");
  const aStart = git(A, "rev-parse", "HEAD").trim();
  const sa = rj(A, "data/review-sources.json"); sa.sources.push({ id: "x:A" }); wj(A, "data/review-sources.json", sa);
  const mine = rd(A, "data/review-sources.json");
  const r = SC.commitAndPushSafe({ root: A, files: ["data/review-sources.json"], message: "A", exec: recExec((a) => a[0] === "push"), sleep, log: quiet, identity: false, attempts: 2 });
  check(r.status === "skipped" && git(A, "rev-parse", "HEAD").trim() === aStart, "skipped after a re-apply: HEAD back at the start");
  check(rd(A, "data/review-sources.json") === mine && git(A, "status", "--porcelain").trim() === "M data/review-sources.json", "only this run's file is dirty, with exactly this run's content (no stray staged copies of main's other files)");
  check(rd(A, "app.js").indexOf("n: 16") < 0, "other files are back at the start version (not main's), so nothing stale gets committed later");
}

console.log("== (12) an event time (t0) is not overridden by 'later wins' ==");
{
  const { bare, A, B } = setup();
  const rb = rj(B, "road.json"); rb.mission_alerts = { flight: 16, t0: "2026-12-01T13:00:00Z" }; rb.updatedAt = "2026-11-30T18:40:00.000Z"; wj(B, "road.json", rb);
  git(B, "commit", "-qam", "B: T-0 13:00"); git(B, "push", "-q");
  const bHead = mainOf(bare);
  // A's run (started earlier) set a DIFFERENT, earlier T-0 from its own source
  const ra = rj(A, "road.json"); ra.mission_alerts = { flight: 16, t0: "2026-12-01T12:30:00Z" }; ra.updatedAt = "2026-11-30T18:35:00.000Z"; wj(A, "road.json", ra);
  const r = SC.commitAndPushSafe({ root: A, files: ["road.json"], message: "A: T-0 12:30", exec: recExec(), sleep, log: quiet, identity: false });
  check(r.status === "skipped", `two different t0 values = conflict → skipped (${r.reason})`);
  check(mainOf(bare) === bHead && showMain(bare, "road.json").mission_alerts.t0 === "2026-12-01T13:00:00Z", "main untouched: B's t0 kept, not replaced by a 'later' rule either way");
  check(rj(A, "road.json").mission_alerts.t0 === "2026-12-01T12:30:00Z", "A's own t0 left on disk for the log / next run");
}

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
console.log("All commit-conflict checks passed.");
