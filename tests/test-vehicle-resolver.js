// Fix 4 (8 Dec 2026): a bare "Super Heavy booster" is resolved from context (who-is-it.js), not guessed as the current flight's booster. Frozen fixtures only.
"use strict";
const fs = require("fs"), path = require("path");
const W = require("../scripts/who-is-it.js"), pp = require("../scripts/push-policy.js");
const F = path.join(__dirname, "fixtures", "vehicle-resolver");
const fleet = JSON.parse(fs.readFileSync(path.join(F, "vehicles.json"), "utf8")), road = JSON.parse(fs.readFileSync(path.join(F, "road.json"), "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const ctx = { road, fleet };
const GIGA = "Super Heavy booster was positioned horizontally in the Starbase Gigabay.";
// 1 the 5 Dec Gigabay post is B24 (Florida-bound), never B23
const g = W.resolveBare({ text: GIGA, at: "2026-12-05T15:58:16Z" }, ctx);
ok(g.vehicle === "B24" && g.flight === 17 && !g.review && /Florida/.test(g.via), `5 Dec Gigabay post → B24 with reasoning (${g.vehicle} · ${g.via})`);
const c = pp.classify({ title: "🚀 Starship", body: GIGA, at: "2026-12-05T15:58:16Z" }, { vehicles: ["B23", "S43"], flight: 16, fleet });
ok(c.key === "B24|other|5 Dec", `push key is B24|other|5 Dec, old code gave B23|other|5 Dec (${c.key})`);
// 2 a deliberately ambiguous post goes to review and is retried next run
const amb = W.resolveBare({ text: "The booster is on the move.", at: "2026-12-08T12:00:00Z" }, ctx);
ok(amb.vehicle === null && amb.review === true && amb.retry === true, "ambiguous 'The booster is on the move.' → needs-review, retry");
const cc = pp.classify({ title: "x", body: "The booster is on the move.", at: "2026-12-08T12:00:00Z" }, { vehicles: ["B23", "S43"], flight: 16, fleet });
ok(!/^B23\|/.test(cc.key), `ambiguous post is not pinned on B23 (${cc.key})`);
const rt = W.retryUnresolved([{ text: "The booster is on the move.", at: "2026-12-08T12:00:00Z" }, { text: GIGA, at: "2026-12-05T15:58:16Z" }], ctx);
ok(rt.pending.length === 1 && rt.resolved.length === 1 && rt.resolved[0].vehicle === "B24", "retry run: the resolvable one leaves the list, the ambiguous one stays");
// 3 quoted-post case
const q = W.resolveBare({ text: "Starship launches next month", quoted_text: "Booster 24 is headed to Florida", at: "2026-12-08T12:00:00Z" }, ctx);
ok(q.vehicle === "B24" && /quoted post/.test(q.via), `quoted post names B24 (${q.via})`);
const qb = pp.classify({ title: "x", body: "The booster is rolling.", quoted_text: "Booster 24 is headed to Florida", at: "2026-12-08T12:00:00Z" }, { vehicles: ["B23", "S43"], flight: 16, fleet });
ok(/^B24\|/.test(qb.key), `quoted text decides inside classify (${qb.key})`);
// Pad 2 static-fire prep is B23; conflicting signals do not pick
const pad = W.resolveBare({ text: "Super Heavy booster rolled to Pad 2 for static fire.", at: "2026-12-08T12:00:00Z" }, ctx);
ok(pad.vehicle === "B23", `Pad 2 static-fire prep → B23 (${pad.vehicle})`);
const both = W.resolveBare({ text: "Booster moved horizontally to Pad 2 in the Gigabay.", at: "2026-12-08T12:00:00Z" }, ctx);
ok(both.vehicle === null && both.review, `Florida-bound and Pad 2 signals disagree → review (${both.vehicle})`);
// same-day trusted post + the single targeted search budget
const sd = W.resolveBare({ text: "The booster transport is under way.", at: "2026-12-05T10:00:00Z" }, { road, fleet, seenPosts: [{ text: "Booster 24 transport begins", created_at: "2026-12-05T09:30:00Z" }] });
ok(sd.vehicle === "B24" && /same day/.test(sd.via), `same-day trusted post resolves (${sd.via})`);
let calls = 0; const sctx = { road, fleet, search: () => { calls++; return null; } };
W.resolveBare({ text: "The booster is on the move.", at: "2026-12-08T12:00:00Z" }, sctx); W.resolveBare({ text: "The booster is on the move.", at: "2026-12-08T12:00:00Z" }, sctx);
ok(calls === 1, `at most one targeted search per post context (${calls})`);
// the stored row 326 is corrected without losing data
const row = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "notifications.json"), "utf8")).pushes.find((r) => r.url === "https://x.com/SpaceX/status/2129243969599254697");
ok(row && row.key === "B24|other|5 Dec" && row.key_corrected_from === "B23|other|5 Dec" && row.verdict === "sent" && row.delivery.success === 9, "notifications.json row for the 5 Dec Gigabay post: key B24, old key and delivery kept");
// a bare booster in a recap of an older flight is never pinned on the current booster
const old = pp.classify({ title: "x", body: "Super Heavy booster static fire at Pad 2 before Flight 15.", at: "2026-10-25T12:00:00Z" }, { vehicles: ["B23", "S43"], flight: 16, fleet });
ok(!/^B23\|/.test(old.key), `older-flight row stays off B23 (${old.key})`);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
