/* 8 Dec 2026, B23 audit fix 3 (Bernardo yes, 12:28-12:29 UK): static-fire wording. Frozen cases, offline, nothing is sent.
     - SpaceX-style captions with no verb ("Static fire of Booster 23", "Booster 23 static fire") are completed static fires
     - "fires all 33 Raptors in a static fire" is a static fire, never Raptors installed (the old regex read "all 33 Raptors in")
     - "Raptors installed" needs the word "installed"
     - hedged / planned / scrubbed / noun-phrase wording stays exactly as before (minor, never a firing)
     - with fix 1 + 3, a B23 firing caption is SENT by the real gate on the frozen 8 Dec push log; the OLD code types it "other" and it is not a milestone
   node tests/test-static-fire-wording.js */
"use strict";
process.env.PUSH_SHADOW = "0"; process.env.PUSH_TIERS = "0"; delete process.env.PUSH_GUARDS;
const fs = require("fs"), path = require("path"), Module = require("module");
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✅ ${m}`); } else { fail++; console.log(`❌ ${m}`); } };
const SRC = fs.readFileSync(path.join(ROOT, "scripts/push-policy.js"), "utf8");
const loadFrom = (src, name) => { const f = path.join(ROOT, "scripts", name); const m = new Module(f, module); m.filename = f; m.paths = Module._nodeModulePaths(path.dirname(f)); m._compile(src, f); return m.exports; };
const NEW = loadFrom(SRC, "push-policy.js");
const NEW_RAPTORS = 'raptors_installed", /\\b(all (?:\\d+ )?(?:raptors?|engines?) installed|engines? installed|raptors? installed|full set of (?:raptors?|engines?))\\b/i';
const OLD_RAPTORS = 'raptors_installed", /\\b(all (?:\\d+ )?(?:raptors?|engines?) (?:installed|in)|engines? in\\b|raptors? installed|full set of (?:raptors?|engines?))\\b/i';
ok(SRC.includes(NEW_RAPTORS), "push-policy.js: raptors_installed needs the word installed");
ok(SRC.includes("(?:fired|fires|lit|ignited|"), "push-policy.js: the present-tense headline verb 'fires' counts as a firing verb");
ok(SRC.includes('if (!type && isStaticFireHeadline(t)) type = "static_fire";'), "push-policy.js: the bare static-fire headline rule is in classify");
const OLDSRC = SRC.replace(NEW_RAPTORS, OLD_RAPTORS).replace("(?:fired|fires|lit|ignited|", "(?:fired|lit|ignited|").replace('if (!type && isStaticFireHeadline(t)) type = "static_fire";', "");
const OLD = loadFrom(OLDSRC, "push-policy.js");
const V = ["B23", "S43"], at = "2026-12-09T12:00:00Z";
const cls = (pp, body) => pp.classify({ title: "x", body, at }, { vehicles: V, flight: 16 });
// completed static fires
for (const b of ["Static fire of Booster 23", "Booster 23 static fire", "Static fire of the Super Heavy booster", "Static fire of Super Heavy Booster 23 at Pad 2", "Booster 23 fires all 33 Raptors in a static fire at Starbase", "Ship 43 fires all six Raptors in a static fire", "Ship 43 static fire", "Full duration static fire of Ship 43"]) {
  const c = cls(NEW, b), o = cls(OLD, b);
  ok(c.type === "static_fire" && c.milestone, `NEW: "${b}" → ${c.key} (milestone)`);
  if (!/fires all/.test(b)) ok(!(o.type === "static_fire" && o.milestone) || b === "Full duration static fire of Ship 43", `OLD code: "${b}" → ${o.type}${o.milestone ? "*" : ""} (not a static-fire milestone)`);
}
ok(cls(OLD, "Booster 23 fires all 33 Raptors in a static fire at Starbase").type === "raptors_installed", "OLD code typed 'fires all 33 Raptors in a static fire' as raptors_installed (the bug)");
// Raptors installed needs "installed"
for (const b of ["Booster 23 all 33 Raptors installed", "Booster 23 raptors installed", "Ship 43 has all six Raptors installed"]) ok(cls(NEW, b).type === "raptors_installed" && cls(NEW, b).milestone, `NEW: "${b}" → raptors_installed`);
for (const b of ["Booster 23 ready with all 33 Raptors in", "Booster 23 has all 33 Raptors in place"]) ok(cls(NEW, b).type !== "raptors_installed", `NEW: "${b}" is no longer raptors_installed (${cls(NEW, b).type})`);
// unchanged: hedged / planned / scrubbed / noun phrases
for (const b of ["Booster 23 preparing for static fire", "Booster 23 static fire tomorrow", "Booster 23 static fire scrubbed", "Booster 23 could static fire this week", "Static fire stand moved inside Mega Bay 2", "Booster 23 static fire prep under way", "Booster 23 rolled to Pad 2 for static fire", "Road closed ahead of static fire test."]) {
  const c = cls(NEW, b), o = cls(OLD, b);
  ok(c.type !== "static_fire" && c.type === o.type && c.milestone === o.milestone, `unchanged: "${b}" → ${c.type}${c.milestone ? "*" : ""} (same as old)`);
}
// S43's 5 Dec keys are untouched
const hist = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/b23-gate-flight/notifications.json"), "utf8")).pushes;
const gateSrc = fs.readFileSync(path.join(ROOT, "scripts/push-gate.js"), "utf8");
const loadGate = (pp) => { const f = path.join(ROOT, "scripts/push-gate.js"); const m = new Module(f, module); m.filename = f; m.paths = Module._nodeModulePaths(path.dirname(f)); const req = m.require.bind(m); m.require = (id) => (/push-policy(\.js)?$/.test(id) ? pp : req(id)); m._compile(gateSrc, f); return m.exports; };
const gNew = loadGate(NEW), gOld = loadGate(OLD);
async function ev(gate, who, body) { const n = { title: "💥 Static fires · Flight 16", body, at, url: `https://x.com/${who}/status/999`, source_text: body, author: who, visible: { where: "road", box: "static", id: "x-999" } }, st = { pending: [] }, t0 = Date.parse(at) + 900000; let g = await gate.evaluate(n, { history: hist, state: st, now: t0, seenPosts: [], vehicles: V, flight: 16 }), r = 1; while (g.action === "hold" && r < 4) { r++; g = await gate.evaluate(n, { history: hist, state: st, now: t0 + r * 900000, seenPosts: [], vehicles: V, flight: 16 }); } return g; }
(async () => {
  for (const [who, b] of [["SpaceX", "Static fire of Booster 23"], ["SpaceX", "Booster 23 fires all 33 Raptors in a static fire at Starbase"]]) {
    const g = await ev(gNew, who, b), o = await ev(gOld, who, b);
    ok(g.action === "send", `gate NEW sends ${who} "${b}" → ${g.action} (${g.reason})`);
    ok(o.action !== "send" || !/static_fire/.test(String(o.reason)), `gate OLD does not treat it as a static fire → ${o.action} (${o.reason})`);
  }
  const s43 = await ev(gNew, "SpaceX", "Ship 43 completed a full duration six-engine static fire."), s43o = await ev(gOld, "SpaceX", "Ship 43 completed a full duration six-engine static fire.");
  ok(s43.action === s43o.action && s43.reason === s43o.reason && /already pushed 5 Dec/.test(s43.reason || ""), `S43's 5 Dec dedupe unchanged: ${s43.action} (${s43.reason})`);
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
