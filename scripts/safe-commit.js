// Safe data commit for the checkers (check-road.js, check-flights.js, health.js).
//
// Problem: a checker commits data every 15 min while other runs commit too. The old path was
// `git push || (git pull --rebase && git push)`: a road.json rebase conflict left the clone
// mid-rebase (26 Oct), every later commit in the same run then failed, and nothing was retried.
//
// Design (one run, no schedule / cron / interval involved, small internal backoff only):
//   1. stage only the files the caller names; commit only when the index differs (same as before)
//   2. `git push <remote> HEAD:refs/heads/<branch>`; a push is NEVER forced (assertNoForce)
//   3. rejected → fetch the newest main. If we are not behind, it was a transient failure: back off, push again.
//      If we are behind: re-apply ONLY this commit's own change (HEAD~1 → HEAD) on top of the fresh files:
//        - JSON files: structural 3-way merge (base = our parent, ours = our commit, theirs = fresh main).
//          Their changes are always kept; ours are replayed key by key / array item by array item. Items are
//          matched by id / post_id / key / url when those are unique, otherwise by whole content (canonical JSON,
//          sorted keys, + occurrence number). Both sides changing the same value differently = conflict, except a
//          short allowlist of bookkeeping stamps (BOOKKEEPING: updatedAt, updated, sent_at, last_* ...) where the
//          later ISO time is kept. Nothing is taken "ours" or "theirs" wholesale.
//        - other text files: `git merge-file` (git's own 3-way text merge); any conflict hunk = conflict.
//      then `git reset --keep <fresh main>` (git refuses rather than overwrite a local uncommitted change),
//      write the merged files, run them through the deploy gate (warn only, logged, never blocks), commit with
//      the same message, push again. Up to `attempts` pushes in total.
//   4. any conflict / refusal / last attempt failing → SKIP cleanly: abort any rebase or merge; if HEAD moved, clean
//      ONLY the named files and `reset --keep` back to where HEAD was before this call; unstage; write this run's
//      content (kept in memory) back to the named files. The remote main is untouched (nothing was pushed).
//   5. catchUp({ files }) between retries: a named file left dirty by a skip no longer blocks the fast-forward; its
//      change is held in memory, the file restored, main fast-forwarded, the change re-applied (or nothing moves).
// Never: --force, --force-with-lease, a "+" refspec, history rewrite of anything already pushed.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path");

const BACKOFF_MS = [1500, 4000]; // between push attempts inside ONE run (total < 6 s); not a schedule
const ATTEMPTS = 3;

function sleepSync(ms) { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function assertNoForce(args) {
  for (const a of args) {
    if (/^(-f|--force.*|--mirror|--delete|-d)$/.test(a) || /^\+/.test(a) || /^:/.test(a)) throw new Error(`safe-commit: refusing push argument ${a}`);
  }
}

function makeGit(root, exec) {
  const git = (args, opts = {}) => {
    if (args[0] === "push") assertNoForce(args.slice(1));
    return exec("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256e6, ...opts });
  };
  const tryGit = (args) => { try { return { ok: true, out: git(args) }; } catch (e) { return { ok: false, err: e }; } };
  return { git, tryGit };
}

// ---- structural 3-way JSON merge ---------------------------------------------------------------
const CONFLICT = Symbol("conflict");
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, kk) => ((o[kk] = x[kk]), o), {}) : x));
const eq = (a, b) => canon(a) === canon(b);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const idOf = (el) => {
  if (isObj(el)) for (const k of ["id", "post_id", "key", "url"]) if (typeof el[k] === "string" || typeof el[k] === "number") return `${k}:${el[k]}`;
  return `v:${canon(el)}`;
};

// "Later timestamp wins" ONLY for bookkeeping fields (when a file / entry was last written), never for event times
// (t0, net, liftoff, at, date, published_*, ...): those are normal values and two different edits are a conflict.
// Field names checked against the real files (30 Nov): road.json updatedAt; data/review-sources.json updated_at,
// retrieved_at; data/health.json updated, committed_at, last_ok; data/vehicles.json updated; notifications.json sent_at.
const BOOKKEEPING = /^(updatedAt|updated_at|updated|committed_at|checkedAt|checked_at|lastRun|last_run|retrieved_at|sent_at|last_[a-z_]+)$/;

function merge3(base, ours, theirs, at = "", key = null) {
  if (eq(ours, theirs)) return ours;
  if (eq(ours, base)) return theirs;
  if (eq(theirs, base)) return ours;
  if (isObj(ours) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out = {};
    const keys = [...new Set([...Object.keys(theirs), ...Object.keys(ours)])];
    for (const k of keys) {
      const inO = k in ours, inT = k in theirs, inB = k in b;
      if (inO && inT) { const m = merge3(inB ? b[k] : undefined, ours[k], theirs[k], `${at}.${k}`, k); if (m === CONFLICT) return CONFLICT; out[k] = m; }
      else if (inT) { if (!inB) out[k] = theirs[k]; else if (!eq(theirs[k], b[k])) return CONFLICT; /* we deleted, they changed */ }
      else if (inO) { if (!inB) out[k] = ours[k]; else if (!eq(ours[k], b[k])) return CONFLICT; /* they deleted, we changed */ }
    }
    return out;
  }
  if (Array.isArray(ours) && Array.isArray(theirs)) return mergeArray(Array.isArray(base) ? base : [], ours, theirs, at);
  if (key && BOOKKEEPING.test(key) && typeof ours === "string" && typeof theirs === "string" && ISO.test(ours) && ISO.test(theirs)) return Date.parse(ours) >= Date.parse(theirs) ? ours : theirs; // bookkeeping stamp: later wins
  return CONFLICT;
}

// Array identity. 1st choice: the item's own id / post_id / key / url (an edited item is then merged field by field).
// When those are NOT unique in base, ours or theirs (the real notifications.json: 309 rows, 142 distinct key/url),
// match rows by WHOLE CONTENT instead: canonical JSON with sorted keys, plus an occurrence number so a row that is
// genuinely repeated in the file (identical content twice) keeps both copies, never doubles and never drops.
// In content mode an edited row is "old row removed + new row added"; if BOTH sides replaced the same base row with
// different rows that share its key id, that is a conflict (no silent duplicate of one logical row).
const contentIds = (a) => { const n = new Map(); return a.map((e) => { const c = canon(e), i = n.get(c) || 0; n.set(c, i + 1); return `v:${c}#${i}`; }); };
const uniq = (a) => new Set(a).size === a.length;

function mergeArray(base, ours, theirs, at) {
  let bI = base.map(idOf), oI = ours.map(idOf), tI = theirs.map(idOf);
  const byContent = !(uniq(bI) && uniq(oI) && uniq(tI));
  if (byContent) { bI = contentIds(base); oI = contentIds(ours); tI = contentIds(theirs); }
  const B = new Map(base.map((e, i) => [bI[i], e])), O = new Map(ours.map((e, i) => [oI[i], e])), T = new Map(theirs.map((e, i) => [tI[i], e]));
  if (byContent) { // both sides replaced the same base row (same key id) with different rows → conflict
    const added = (I, M) => I.filter((id) => !B.has(id)).map((id) => M.get(id));
    const oAdd = added(oI, O), tAdd = added(tI, T);
    for (const id of bI) {
      if (O.has(id) || T.has(id)) continue; // still there on at least one side
      const k = idOf(B.get(id)); if (k.startsWith("v:")) continue;
      const oa = oAdd.filter((e) => idOf(e) === k).map(canon), ta = tAdd.filter((e) => idOf(e) === k).map(canon);
      if (oa.length && ta.length && canon(oa.slice().sort()) !== canon(ta.slice().sort())) return CONFLICT;
    }
  }
  const result = [];
  for (const id of tI) { // their order is the base: newer live data first-class
    if (O.has(id)) { const m = merge3(B.get(id), O.get(id), T.get(id), `${at}[${id}]`); if (m === CONFLICT) return CONFLICT; result.push({ id, v: m }); }
    else if (B.has(id)) { if (!eq(T.get(id), B.get(id))) return CONFLICT; /* we removed it, they changed it */ }
    else result.push({ id, v: T.get(id) }); // they added it
  }
  for (const id of bI) if (!T.has(id) && O.has(id) && !eq(O.get(id), B.get(id))) return CONFLICT; // they removed it, we changed it
  // our additions (not in base, not already added identically by them), placed after the nearest preceding item they follow in our list
  for (let i = 0; i < oI.length; i++) {
    const id = oI[i];
    if (B.has(id) || T.has(id)) continue;
    let pos = 0;
    for (let j = i - 1; j >= 0; j--) { const k = result.findIndex((r) => r.id === oI[j]); if (k >= 0) { pos = k + 1; break; } }
    result.splice(pos, 0, { id, v: O.get(id) });
  }
  return result.map((r) => r.v);
}

function mergeJsonText(b, o, t) {
  let B, O, T;
  try { O = JSON.parse(o); T = JSON.parse(t); B = b == null ? undefined : JSON.parse(b); } catch { return CONFLICT; }
  const m = merge3(B, O, T);
  if (m === CONFLICT) return CONFLICT;
  return JSON.stringify(m, null, 2) + "\n";
}

// merged content for one file: string | null (deleted) | CONFLICT
function mergeOne(file, b, o, t, { root, exec }) {
  if (o === t) return o;
  if (o === b) return t;
  if (t === b) return o;
  if (o == null || t == null) return CONFLICT; // delete vs change
  if (/\.json$/i.test(file)) return mergeJsonText(b, o, t);
  if (b == null) return CONFLICT;
  // plain text: git merge-file (exit 0 = clean, >0 = conflict hunks)
  const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "safe-merge-"));
  const [fo, fb, ft] = ["ours", "base", "theirs"].map((n) => path.join(tmp, n));
  fs.writeFileSync(fo, o); fs.writeFileSync(fb, b); fs.writeFileSync(ft, t);
  try { return String(exec("git", ["merge-file", "-p", fo, fb, ft], { cwd: root, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256e6 })); }
  catch { return CONFLICT; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// ---- the commit path ---------------------------------------------------------------------------
// After a re-apply merge: run the merged files through the deploy gate (scripts/gate.js assertClean) against the newest
// main (HEAD = fresh main at this point, working tree = merged). WARN only: findings are logged, never block the commit;
// a throw (PIPELINE_GATE=block, or a gate crash) is caught and logged too. Returns what the gate said (for the log / tests).
function gateAfterMerge({ root, files, gate, log }) {
  try {
    const g = gate || require("./gate.js");
    const r = g.assertClean({ root, files, log: (m) => log(`gate after re-apply: ${m}`) });
    if (r && r.warned) log(`gate after re-apply: ${r.newErrors.length} finding(s) logged, not blocking`);
    return r || { ok: true };
  } catch (e) { log(`gate after re-apply: ${String(e.message).split("\n")[0]} (logged, not blocking)`); return { ok: false, error: e.message, notBlocking: true }; }
}

function commitAndPushSafe({ root, files, message, exec = execFileSync, log = console.log, attempts = ATTEMPTS, backoffMs = BACKOFF_MS, sleep = sleepSync, identity = true, gate = null, onGate = null } = {}) {
  const { git, tryGit } = makeGit(root, exec);
  const list = (Array.isArray(files) ? files : String(files || "").split(/\s+/)).filter((f) => f && fs.existsSync(path.join(root, f)));
  if (!list.length) return { status: "nothing" };
  if (identity) { git(["config", "user.name", "Starship Tracker Bot"]); git(["config", "user.email", "actions@github.com"]); }
  const startHead = String(git(["rev-parse", "HEAD"])).trim();
  const up = (() => { const r = tryGit(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]); const s = r.ok ? String(r.out).trim() : "origin/main"; const i = s.indexOf("/"); return { remote: s.slice(0, i), branch: s.slice(i + 1) }; })();
  const upRef = `${up.remote}/${up.branch}`;

  // this run's intended content for the named files, kept in memory: restored to disk if the commit finally skips
  const own = new Map(list.map((f) => [f, fs.readFileSync(path.join(root, f))]));
  git(["add", "--", ...list]);
  const staged = tryGit(["diff", "--cached", "--quiet"]);
  if (staged.ok) return { status: "nothing" };
  if (staged.err && staged.err.status !== 1) throw staged.err;
  git(["commit", "-q", "-m", message]);

  const skip = (reason) => {
    const gd = String(git(["rev-parse", "--git-dir"])).trim(), gdir = path.isAbsolute(gd) ? gd : path.join(root, gd);
    if (fs.existsSync(path.join(gdir, "rebase-merge")) || fs.existsSync(path.join(gdir, "rebase-apply"))) tryGit(["rebase", "--abort"]);
    if (fs.existsSync(path.join(gdir, "MERGE_HEAD"))) tryGit(["merge", "--abort"]);
    const now = String(git(["rev-parse", "HEAD"])).trim();
    if (now !== startHead) {
      // clean ONLY the named files, then move HEAD + those files back to the start point with --keep (never --hard:
      // any other uncommitted file is left alone, git refuses rather than overwrite one)
      const inHead = list.filter((f) => tryGit(["cat-file", "-e", `HEAD:${f}`]).ok);
      if (inHead.length) tryGit(["checkout", "-q", "HEAD", "--", ...inHead]);
      if (!tryGit(["reset", "-q", "--keep", startHead]).ok) tryGit(["reset", "-q", "--soft", startHead]);
    }
    tryGit(["reset", "-q", "--", ...list]); // unstage
    for (const [f, buf] of own) { const abs = path.join(root, f); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); } // this run's content back on disk, as the caller wrote it
    log(`commit skipped, main untouched (${reason}) — the next run starts from the newest main`);
    return { status: "skipped", reason };
  };

  let merged = false;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const p = tryGit(["push", "-q", up.remote, `HEAD:refs/heads/${up.branch}`]);
    if (p.ok) return { status: "pushed", attempts: attempt, merged };
    log(`push rejected (try ${attempt}/${attempts}): ${String((p.err.stderr || p.err.message || "")).split("\n").filter(Boolean)[0] || "error"}`);
    if (attempt === attempts) break;
    sleep(backoffMs[Math.min(attempt - 1, backoffMs.length - 1)] || 0);
    if (!tryGit(["fetch", "-q", up.remote, up.branch]).ok) continue;
    const fresh = String(git(["rev-parse", upRef])).trim();
    if (tryGit(["merge-base", "--is-ancestor", fresh, "HEAD"]).ok) continue; // not behind: transient, push again
    // behind: re-apply only this commit's own change on the fresh files
    const changed = String(git(["diff", "--name-only", "HEAD~1", "HEAD"])).split("\n").filter(Boolean);
    const show = (rev, f) => { const r = tryGit(["show", `${rev}:${f}`]); return r.ok ? String(r.out) : null; };
    const out = {};
    for (const f of changed) {
      const m = mergeOne(f, show("HEAD~1", f), show("HEAD", f), show(fresh, f), { root, exec });
      if (m === CONFLICT) return skip(`${f}: this run and the newer main changed the same value`);
      out[f] = m;
    }
    const message0 = String(git(["log", "-1", "--format=%B"])).replace(/\n+$/, "");
    if (!tryGit(["reset", "-q", "--keep", fresh]).ok) return skip("a local uncommitted file also changed on main");
    for (const [f, c] of Object.entries(out)) {
      const abs = path.join(root, f);
      if (c == null) { tryGit(["rm", "-q", "--", f]); continue; }
      fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, c);
    }
    const gr = gateAfterMerge({ root, files: Object.keys(out).filter((f) => out[f] != null), gate, log });
    if (onGate) onGate(gr);
    for (const [f, c] of Object.entries(out)) if (c != null) git(["add", "--", f]);
    if (tryGit(["diff", "--cached", "--quiet"]).ok) { log("this run's change is already on main — nothing to push"); return { status: "nothing", attempts: attempt, merged: true }; }
    git(["commit", "-q", "-m", message0]);
    merged = true;
    log(`re-applied this run's change on the newest main (${fresh.slice(0, 7)}), pushing again`);
  }
  return skip(`push still rejected after ${attempts} tries`);
}

// Catch up with main: fetch + fast-forward only, never leaves a rebase or merge behind.
// files (optional, e.g. ["notifications.json"] between push-log retries): named files that are dirty from a skipped
// commit AND changed on main would block the fast-forward ("local changes would be overwritten"). For those ONLY:
// keep this run's change in memory (base = HEAD version, ours = disk), check it re-applies cleanly on main's version,
// restore just those files to HEAD, fast-forward, and write the re-applied content back. If any re-apply conflicts, or
// the fast-forward still fails (another dirty file), nothing moves and the files keep this run's content on disk.
function catchUp({ root, exec = execFileSync, log = console.log, files = [] } = {}) {
  const { git, tryGit } = makeGit(root, exec);
  const r = tryGit(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  const s = r.ok ? String(r.out).trim() : "origin/main", i = s.indexOf("/");
  if (!tryGit(["fetch", "-q", s.slice(0, i), s.slice(i + 1)]).ok) { log("could not fetch main (carrying on)"); return false; }
  const show = (rev, f) => { const x = tryGit(["show", `${rev}:${f}`]); return x.ok ? String(x.out) : null; };
  const held = []; // { f, ours, merged }
  for (const f of (files || []).filter(Boolean)) {
    const abs = path.join(root, f);
    const ours = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null, base = show("HEAD", f), theirs = show(s, f);
    if (ours === base || theirs === base) continue; // not dirty, or main did not change it: the fast-forward keeps it as is
    const merged = mergeOne(f, base, ours, theirs, { root, exec });
    if (merged === CONFLICT) { log(`could not fast-forward to main (carrying on): ${f} changed here and on main in the same place`); return false; }
    held.push({ f, ours, merged });
  }
  const inHead = held.filter((h) => tryGit(["cat-file", "-e", `HEAD:${h.f}`]).ok).map((h) => h.f);
  if (inHead.length) git(["checkout", "-q", "HEAD", "--", ...inHead]); // restore ONLY the named files
  const put = (f, c) => { const abs = path.join(root, f); if (c == null) { try { fs.unlinkSync(abs); } catch {} return; } fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, c); };
  const m = tryGit(["merge", "--ff-only", "-q", s]);
  if (!m.ok) {
    if (fs.existsSync(path.join(root, String(git(["rev-parse", "--git-dir"])).trim(), "MERGE_HEAD"))) tryGit(["merge", "--abort"]);
    for (const h of held) put(h.f, h.ours); // nothing moved: this run's content back exactly
    log(`could not fast-forward to main (carrying on): ${String(m.err.stderr || m.err.message).split("\n")[0]}`);
    return false;
  }
  for (const h of held) put(h.f, h.merged); // this run's change re-applied on main's newer file (still uncommitted)
  if (held.length) log(`caught up with main; re-applied this run's change to ${held.map((h) => h.f).join(", ")}`);
  return true;
}

module.exports = { commitAndPushSafe, catchUp, gateAfterMerge, merge3, mergeArray, BOOKKEEPING, mergeJsonText, mergeOne, assertNoForce, CONFLICT, BACKOFF_MS, ATTEMPTS };
