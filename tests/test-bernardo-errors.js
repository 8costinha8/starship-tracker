// SPEC R12 (8 Dec 2026): every error Bernardo reported has a rule and a fixture test on disk; the metric reads 0 open.
"use strict";
const fs = require("fs"), path = require("path");
const BE = require("../scripts/bernardo-errors.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const s = BE.summary(Date.parse("2026-12-08T13:00:00Z"));
ok(s.items.length >= 5, `seeded with today's items (${s.items.length})`);
ok(s.open === 0, `bernardo_errors.open = ${s.open}`);
ok(s.items.every((i) => i.fixture && fs.existsSync(path.join(__dirname, "..", i.fixture)) && /test-/.test(i.fixture)), "every item names a fixture test that exists");
ok(s.items.every((i) => i.rule && i.words && i.card), "every item has its exact words, its card and its rule");
ok(BE.summary(Date.parse("2026-12-08T13:00:00Z"), path.join(__dirname, "no-such-file.json")).open === 0, "an absent file is not an error");
const tmp = path.join(require("os").tmpdir(), "be-" + process.pid + ".json");
fs.writeFileSync(tmp, JSON.stringify({ items: [{ date: "2026-12-08", card: "c", words: "w", rule: "r", fixture: "tests/test-does-not-exist.js" }] }));
ok(BE.summary(Date.now(), tmp).open === 1, "an item whose fixture file is missing counts as open (this is what fails the run)");
fs.unlinkSync(tmp);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
