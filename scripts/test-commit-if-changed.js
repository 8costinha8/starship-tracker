#!/usr/bin/env node
/* Regression: commitAndPush used to `git add` a list and always `git commit`.
   After the 18:15 run had already committed review-sources / needs-review /
   avatars, a quiet follow-up run still entered the "card details updated
   (no push)" path with an unchanged index. `git commit` then exited 1
   (nothing to commit / no changes added), and check-road failed.
   commitIfChanged must skip cleanly when git diff --cached --quiet. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");
const { commitIfChanged } = require("./check-road.js");

const fails = [];
function check(cond, msg) { if (!cond) { fails.push(msg); console.log("FAIL " + msg); } else console.log("ok   " + msg); }

function run(dir, cmd) {
  return execSync(cmd, { cwd: dir, stdio: "pipe", encoding: "utf8" });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commit-if-changed-"));
run(dir, "git init -q");
run(dir, "git config user.name 'Starship Tracker Bot'");
run(dir, "git config user.email 'actions@github.com'");
fs.writeFileSync(path.join(dir, "road.json"), "{\n  \"flight\": 16\n}\n");
fs.mkdirSync(path.join(dir, "data"));
fs.writeFileSync(path.join(dir, "data/review-sources.json"), "{\"sources\":[]}\n");
fs.writeFileSync(path.join(dir, "data/needs-review.json"), "{\"items\":[]}\n");
run(dir, "git add road.json data/review-sources.json data/needs-review.json");
run(dir, "git commit -q -m init");
const head0 = run(dir, "git rev-parse HEAD").trim();

// Reproduce the pre-fix failure: git add unchanged files, then git commit exits 1.
let threw = false, status = null, stdout = "";
try {
  run(dir, "git add road.json data/review-sources.json data/needs-review.json");
  run(dir, "git commit -m \"Auto: Road to Flight 16 — card details updated (no push)\"");
} catch (e) {
  threw = true;
  status = e.status;
  stdout = String(e.stdout || "");
}
check(threw && status === 1, "raw git commit on an unchanged index exits 1 (got status " + status + ")");
check(/On branch |nothing to commit|no changes added to the commit/i.test(stdout),
  "raw git commit stdout is the empty-index message (got " + JSON.stringify(stdout.slice(0, 180)) + ")");
check(run(dir, "git rev-parse HEAD").trim() === head0, "failed empty commit does not create a SHA");

// Two consecutive helper runs on the same inputs must not throw.
fs.writeFileSync(path.join(dir, "road.json"), "{\n  \"flight\": 16,\n  \"note\": \"once\"\n}\n");
let r1;
try { r1 = commitIfChanged(dir, "road.json data/review-sources.json data/needs-review.json", "Auto: Road to Flight 16 — card details updated (no push)"); }
catch (e) { r1 = e; }
check(r1 === true, "first run with a real road.json change commits (got " + r1 + ")");
const head1 = run(dir, "git rev-parse HEAD").trim();
check(head1 !== head0, "first run moved HEAD");
check(/card details updated \(no push\)/.test(run(dir, "git log -1 --pretty=%s")), "first run used the live commit message");

let r2, err2 = null;
try { r2 = commitIfChanged(dir, "road.json data/review-sources.json data/needs-review.json missing/not-a-file.json", "Auto: Road to Flight 16 — card details updated (no push)"); }
catch (e) { err2 = e; r2 = null; }
check(!err2, "second run on the same inputs does not throw" + (err2 ? " (" + err2.message + ")" : ""));
check(r2 === false, "second run reports nothing to commit (got " + r2 + ")");
check(run(dir, "git rev-parse HEAD").trim() === head1, "second run does not create an empty commit");

if (fails.length) { console.log(fails.length + " FAILED"); process.exit(1); }
console.log("all passed");
