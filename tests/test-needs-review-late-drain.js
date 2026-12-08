// 8 Dec 2026: the 13:35 checker run put 4 summary_long items into needs-review. Cause: the summary guard (check-road, pre-publish) runs AFTER the daily self-check drain and
// re-lists them every run. The drain now runs once more after the summary guard. summary_long is a self-fix (R9 (5)), never a review item.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const ND = require("../scripts/needs-review-drain.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const item = (type, id, values) => ({ date: "2026-12-08T13:35:30.729Z", type, item: id, values, sources: [], reason: "x", kept: null, msg: `${type} ${id}` });
const four = [item("summary_long", "x-2129021485515690174", ["Pad 2 deluge system part-testing completed."]), item("summary_long", "x-2130240992095744105", ["Booster 23 placed on transport ringwall at production site."]),
  item("summary_long", "raptor-implied-B23", ["Booster 23 has all 33 Raptors installed."]), item("summary_long", "review-2116198873345544505", ["Left Massey's for Mega Bay 1. No visible testing during the 28–30 Oct visit; an ambient pressure test is unconfirmed."])];
const other = item("event-time", "e1", ["a", "b"]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nrl-")), q = path.join(dir, "needs-review.json"), a = path.join(dir, "archive.json");
fs.writeFileSync(q, JSON.stringify({ items: [...four, other] }));
const r = ND.drain(q, a, { corpus: "" });
const left = JSON.parse(fs.readFileSync(q, "utf8")).items;
ok(r.archived === 4 && left.length === 1 && left[0].type === "event-time", `the 4 summary_long items are archived, other items stay (${r.archived} archived, ${left.length} left)`);
ok(JSON.parse(fs.readFileSync(a, "utf8")).items.length === 4, "archived items are kept in the archive (nothing deleted)");
const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "check-road.js"), "utf8");
const iGuard = src.indexOf("summary guard: ${added} item(s) listed in needs-review"), iLate = src.indexOf("needs-review (after summary guard)");
ok(iGuard > 0 && iLate > iGuard, "check-road drains needs-review again after the summary guard has written its items");
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
