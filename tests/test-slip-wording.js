// 8 Dec 2026 (Bernardo 12:17: "no need for the wording unofficial"): the estimated-date push and the self-check date line carry no "unofficial" and no brackets;
// the trigger is unchanged; an already-stored item with the old wording is still recognised as the same slip (no second push).
"use strict";
const P = require("../scripts/predicted.js"), PS = require("../scripts/push-sync.js"), G = require("../scripts/guards.js"), PP = require("../scripts/push-policy.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const slip = P.slipPush({ flight: 15, from: "2026-11-08", to: "2026-11-12" }, 0), first = P.slipPush({ flight: 16, from: null, to: "2026-12-16" }, 0);
ok(slip.body === "Flight 15 now NET 12 Nov, moved from 8 Nov", `slip: ${slip.body}`);
ok(first.body === "Flight 16 estimated NET 16 Dec", `first: ${first.body}`);
ok(![slip, first].some((n) => /unofficial|[()\[\]·]/i.test(n.body)), "no 'unofficial', no brackets, no separator dot");
const old = ["Flight 15 now NET 12 Nov (was 8 Nov) · unofficial", "Flight 16 estimated NET 16 Dec · unofficial"];
const cls = (b) => PP.classify({ title: "📅 Flight", body: b }, { vehicles: ["B22", "S42"] });
ok(cls(old[0]).key === cls(slip.body).key && cls(old[1]).key === cls(first.body).key && cls(first.body).type === "launch_date", "push-policy: same type and same dedupe key as the old wording (trigger unchanged)");
const road = () => ({ flight: 15, vehicles: ["B22", "S42"], categories: [], feed_items: [{ id: "launch_date-old", kind: "launch_date", title: "📅 Flight 15", body: old[0], at: "2026-10-29T10:00:00Z", flight: 15 }], predicted: { flight: 15, net: "2026-11-12" }, flightlog_pins: [] });
const prev = { ...road(), predicted: { flight: 15, net: "2026-11-08" } };
let g; try { g = G.run(road(), { prev, log: () => {}, slipPush: P.slipPush, addFeedItem: PS.addFeedItem, now: Date.parse("2026-10-29T12:00:00Z") }); } catch (e) { g = { err: e.message }; }
ok(g && !g.err && g.pushes.length === 0, `old-wording slip item is not pushed again (${g && (g.err || g.pushes.length)})`);
const r2 = road(); r2.feed_items = [];
let g2; try { g2 = G.run(r2, { prev, log: () => {}, slipPush: P.slipPush, addFeedItem: PS.addFeedItem, now: Date.parse("2026-10-29T12:00:00Z") }); } catch (e) { g2 = { err: e.message }; }
ok(g2 && !g2.err && g2.pushes.length === 1 && g2.pushes[0].body === slip.body, `a genuinely missing slip is still added and pushed once (${g2 && (g2.err || g2.pushes.length)})`);
const SC = require("fs").readFileSync(require("path").join(__dirname, "..", "scripts", "self-check.js"), "utf8");
ok(!/\(unofficial\)/.test(SC) && /estimated NET \$\{label\}/.test(SC), "self-check date-line rewrite is bracket-free and has no 'unofficial'");
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
