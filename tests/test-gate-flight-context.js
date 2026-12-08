/* 8 Dec 2026, B23 audit fix 1 (Bernardo yes, 12:26 UK): push-gate.js staleCheck re-keys stored history rows that have no key. It passed no
   flight, so B22's 25 Oct "Full duration static fire completed for booster preparing for flight 15" was re-keyed as B23|static_fire|25 Oct
   and a real Booster 23 static fire was dropped as "already pushed 25 Oct". With the CURRENT flight passed (as push-policy does) it is B22's.
   Frozen fixture: tests/fixtures/b23-gate-flight/notifications.json (the live push log of 8 Dec 12:20 UK). Offline; nothing is sent.
   Proves (a) B23's static fire is not deduped against B22's row, (b) S43's 5 Dec dedupe is unchanged, (c) the OLD code fails (a).
   node tests/test-gate-flight-context.js */
"use strict";
process.env.PUSH_SHADOW = "0"; process.env.PUSH_TIERS = "0"; delete process.env.PUSH_GUARDS;
const fs = require("fs"), path = require("path"), Module = require("module");
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✅ ${m}`); } else { fail++; console.log(`❌ ${m}`); } };
const hist = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/b23-gate-flight/notifications.json"), "utf8")).pushes;
const VEH = ["B23", "S43"], FLIGHT = 16;
const row25 = hist.find((r) => /Full duration static fire completed for booster preparing for flight 15/.test(r.body || ""));
ok(!!row25 && !row25.key && row25.verdict === "sent", "fixture holds B22's 25 Oct row with no stored key (the row the old code mis-keyed)");
const s43 = hist.filter((r) => r.key === "S43|static_fire|5 Dec");
ok(s43.length >= 3 && s43.some((r) => r.verdict === "sent"), `fixture holds S43's 5 Dec static-fire rows (${s43.length})`);
const load = (src) => { const m = new Module(path.join(ROOT, "scripts", "push-gate.js"), module); m.filename = path.join(ROOT, "scripts", "push-gate.js"); m.paths = Module._nodeModulePaths(path.join(ROOT, "scripts")); m._compile(src, m.filename); return m.exports; };
const srcNew = fs.readFileSync(path.join(ROOT, "scripts/push-gate.js"), "utf8");
const FIXED = "pp.classify(r, { vehicles, flight })";
const OLD = "pp.classify(r, { vehicles })";
ok(srcNew.includes(FIXED), "push-gate.js passes the current flight when it re-keys a stored row");
const gateNew = load(srcNew), gateOld = load(srcNew.replace(FIXED, OLD));
const mk = (who, body, at) => ({ title: "💥 Static fires · Flight 16", body, at, url: `https://x.com/${who}/status/999`, source_text: body, author: who, visible: { where: "road", box: "static", id: "x-999" } });
async function verdict(gate, who, body, at) {
  const n = mk(who, body, at), state = { pending: [] }, now0 = Date.parse(at) + 15 * 60000;
  let g = await gate.evaluate(n, { history: hist, state, now: now0, seenPosts: [], vehicles: VEH, flight: FLIGHT }), runs = 1;
  while (g.action === "hold" && runs < 4) { runs++; g = await gate.evaluate(n, { history: hist, state, now: now0 + runs * 15 * 60000, seenPosts: [], vehicles: VEH, flight: FLIGHT }); }
  return g;
}
(async () => {
  const B23 = [["SpaceX", "Booster 23 completed a 33-engine static fire at Pad 2."], ["NASASpaceflight", "Booster 23 has completed a full duration 33 engine static fire at Pad 2 ahead of Flight 16."], ["LabPadre", "Booster 23 completed its static fire at Pad 2."]];
  for (const [who, body] of B23) {
    const g = await verdict(gateNew, who, body, "2026-12-09T12:00:00Z"), o = await verdict(gateOld, who, body, "2026-12-09T12:00:00Z");
    ok(g.action === "send" && !/already pushed 25 Oct/.test(g.reason || ""), `(a) NEW: ${who} "${body}" → ${g.action}${g.reason ? " (" + g.reason + ")" : ""}`);
    ok(o.action !== "send" && /already pushed 25 Oct/.test(o.reason || ""), `(c) OLD code drops it: ${o.action} (${o.reason})`);
  }
  // (b) S43's dedupe is unchanged: a next-day recap of the 5 Dec six-engine firing is still stale, old and new code agree
  for (const [who, body] of [["SpaceX", "Ship 43 completed a full duration six-engine static fire."], ["NASASpaceflight", "Ship 43 fired all six engines in a full duration static fire at Massey's."]]) {
    const g = await verdict(gateNew, who, body, "2026-12-09T12:00:00Z"), o = await verdict(gateOld, who, body, "2026-12-09T12:00:00Z");
    ok(g.action !== "send" && /already pushed 5 Dec/.test(g.reason || ""), `(b) NEW: S43 recap "${body}" → ${g.action} (${g.reason})`);
    ok(g.action === o.action && g.reason === o.reason, `(b) S43 verdict identical on old and new code (${o.action}: ${o.reason})`);
  }
  // (b) the 5 Dec rows themselves: every S43 static-fire key in the log resolves identically with and without the flight context
  const pp = require(path.join(ROOT, "scripts/push-policy.js"));
  let same = 0, diff = [];
  for (const r of hist.filter((x) => x.key && /^S43\|static_fire/.test(x.key))) same++;
  ok(same >= 3, `S43 static-fire rows keep their stored keys (${same}), the re-key only touches rows with no key`);
  for (const r of hist.filter((x) => !x.key && x.body)) { const a = pp.classify(r, { vehicles: VEH }), b = pp.classify(r, { vehicles: VEH, flight: FLIGHT }); if (a.key !== b.key && a.type === "static_fire") diff.push(`${r.at.slice(0, 10)} ${a.key} → ${b.key}`); }
  ok(diff.length >= 1 && diff.every((d) => /^2026-10-2[0-9]/.test(d) && /B23\|static_fire/.test(d.split("→")[0])), `only older keyless static-fire rows change key, none of them S43's: ${diff.join("; ")}`);
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
