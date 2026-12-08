// 8 Dec 2026 (Tusk live check of 202ebe6, BLOCKER): the pending B23 roll fv-682fe5c4ba still had the key "B23|rollout", so a real trusted post
// "Booster 23 has rolled out to Pad 2…" was attached to it as a source: no rollout event, confirmed_rolls.B23 null, Pad card still "preparing to roll".
// Frozen fixture: tests/fixtures/real-roll/ (origin/main 2916bfe, before the re-key). Offline end-to-end runs of the real checker: tests/real-roll-e2e/run.js.
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const root = path.join(__dirname, "..");
globalThis.RoadRules = require("../scripts/road-rules.js");
try { globalThis.RoadMoveRoute = require("../scripts/move-route.js"); } catch {}
const R = globalThis.RoadRules, F = require("../scripts/fleet.js");
const { appFns } = require("../scripts/app-fns-test-helper.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const FX = path.join(root, "tests", "fixtures", "real-roll");
const fxReg = () => JSON.parse(fs.readFileSync(path.join(FX, "data-vehicles.json"), "utf8"));
const fxRoad = () => JSON.parse(fs.readFileSync(path.join(FX, "road.json"), "utf8"));
const REAL = { post_id: "2999000000000000001", url: "https://x.com/NASASpaceflight/status/2999000000000000001", text: "Booster 23 has rolled out to Pad 2 for its static fire test ahead of Flight 16.", created_at: "2026-12-08T19:10:00.000Z", author: { username: "NASASpaceflight" }, media: [] };
const cards = (road, reg) => { const out = {}; appFns(["rtfRows", "fleetRoad"], (A) => { const rd = A.fleetRoad(road, reg, road.flight); let on = false; for (const x of A.rtfRows(rd).rows) { if (x.section) { on = x.section.n === rd.flight; continue; } if (on && x.post) out[x.post.id] = x.post.h; } }); return out; };
const lead = (c) => (c && (c.card_text || c.text)) || "";

// 0. fixture: the pending move still owns the milestone key; the registry's pushed record is the 13:20 "Road pipeline pushes it" decision for it
const f0 = fxReg(), pend0 = f0.vehicles.B23.events.find((e) => e.id === "fv-682fe5c4ba");
ok(pend0 && pend0.key === "B23|rollout" && pend0.pending_roll === true, "fixture: pending roll fv-682fe5c4ba has key B23|rollout");
ok(f0.pushed["B23|rollout"] && f0.pushed["B23|rollout"].event === "fv-682fe5c4ba" && /Road pipeline pushes it/.test(f0.pushed["B23|rollout"].why), "fixture: pushed[B23|rollout] is the 13:20 record for the pending roll");

// 1. stored registry in the repo: the pending event is re-keyed, id kept
const live = JSON.parse(fs.readFileSync(path.join(root, "data", "vehicles.json"), "utf8"));
const pendL = live.vehicles.B23.events.find((e) => e.id === "fv-682fe5c4ba");
ok(pendL && pendL.key === "B23|move|Pad 2|8 Dec" && pendL.pending_roll === true, `repo registry: fv-682fe5c4ba re-keyed to B23|move|Pad 2|8 Dec, still pending (${pendL && pendL.key})`);

// 2. fleet ingest of the real roll, on the fixture as it was (key B23|rollout): ingest must not attach it to the pending roll
for (const rekey of [true, false]) {
  const reg = fxReg();
  if (rekey) reg.vehicles.B23.events.find((e) => e.id === "fv-682fe5c4ba").key = "B23|move|Pad 2|8 Dec";
  const res = F.ingest(reg, [REAL], { road: fxRoad(), now: Date.parse("2026-12-08T19:15:00Z"), log: () => {} });
  const evs = reg.vehicles.B23.events;
  const rolls = evs.filter((e) => e.type === "rollout" && !e.pending_roll);
  const pend = evs.find((e) => e.id === "fv-682fe5c4ba");
  const tag = rekey ? "re-keyed" : "old key B23|rollout (guard only)";
  ok(rolls.length === 1 && rolls[0].id !== "fv-682fe5c4ba" && rolls[0].key === "B23|rollout", `${tag}: a separate rollout event is created (${rolls.map((e) => e.id + ":" + e.key).join(", ")})`);
  ok(pend && pend.type === "move" && pend.pending_roll === true, `${tag}: the pending roll stays a pending move`);
  const cr = R.confirmedRoll(reg, "B23");
  ok(cr && rolls[0] && cr.id === rolls[0].id, `${tag}: confirmedRoll B23 = the real rollout (${cr && cr.id})`);
  ok(!(res.pushes || []).some((p) => p.push), `${tag}: the fleet side queues no push (tracked-flight vehicle); the Road pipeline decides`);
}

// 3. offline end-to-end: the real checker on the fixture (re-keyed pending event, as in the repo)
const tmpBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const work = fs.mkdtempSync(path.join(tmpBase, "real-roll-"));
const tree = (name) => { const d = path.join(work, name); fs.mkdirSync(d); const files = cp.execSync("git ls-files -z", { cwd: root }).toString().split("\0").filter(Boolean); for (const f of files) { const s = path.join(root, f); if (!fs.existsSync(s) || !fs.statSync(s).isFile()) continue; fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.copyFileSync(s, path.join(d, f)); }
  fs.copyFileSync(path.join(FX, "road.json"), path.join(d, "road.json")); fs.copyFileSync(path.join(FX, "notifications.json"), path.join(d, "notifications.json"));
  const reg = fxReg(); reg.vehicles.B23.events.find((e) => e.id === "fv-682fe5c4ba").key = "B23|move|Pad 2|8 Dec"; fs.mkdirSync(path.join(d, "data"), { recursive: true }); fs.writeFileSync(path.join(d, "data", "vehicles.json"), JSON.stringify(reg, null, 2) + "\n"); return d; };
const runE2E = (d, kind, now, stored) => { let out = ""; try { out = cp.execSync(`node ${JSON.stringify(path.join(root, "tests", "real-roll-e2e", "run.js"))} ${JSON.stringify(d)} ${kind} ${now}`, { env: { ...process.env, ...(stored ? { E2E_STORED: stored } : {}) }, stdio: ["ignore", "pipe", "pipe"] }).toString(); } catch (e) { out = String(e.stdout || "") + String(e.stderr || ""); } return out; };
const sentOf = (out) => { const m = out.match(/SENT via deps\.push: (\d+) (.*)/); return m ? { n: +m[1], list: JSON.parse(m[2]) } : { n: -1, list: [] }; };
try {
  for (const kind of ["road", "starship-news"]) {
    const d = tree(kind), out = runE2E(d, kind, "2026-12-08T19:15:00Z");
    const reg = JSON.parse(fs.readFileSync(path.join(d, "data", "vehicles.json"), "utf8")), road = JSON.parse(fs.readFileSync(path.join(d, "road.json"), "utf8"));
    const rolls = reg.vehicles.B23.events.filter((e) => e.type === "rollout" && !e.pending_roll);
    ok(rolls.length === 1, `e2e ${kind}: one real rollout event (${rolls.map((e) => e.id).join(", ")})`);
    ok(road.confirmed_rolls && rolls[0] && road.confirmed_rolls.B23 && road.confirmed_rolls.B23.id === rolls[0].id, `e2e ${kind}: road.confirmed_rolls.B23 set`);
    const c = cards(road, reg);
    ok(lead(c["rtf-static-B23"]) === "Booster 23 rolled out to Pad 2 for its static fire.", `e2e ${kind}: Static lead "${lead(c["rtf-static-B23"])}"`);
    ok(lead(c["rtf-pad-B23"]) === "Booster 23 rolled out to Pad 2.", `e2e ${kind}: Pad lead "${lead(c["rtf-pad-B23"])}"`);
    const s = sentOf(out);
    ok(s.n === 1 && s.list[0][1] === "Booster 23 rolled out to Pad 2.", `e2e ${kind}: exactly one push, body "Booster 23 rolled out to Pad 2." (${s.n}: ${JSON.stringify(s.list)})`);
    ok(/fleet: B23\|rollout — earlier decision "tracked-flight vehicle: the Road pipeline pushes it" was for the pending roll fv-682fe5c4ba/.test(out), `e2e ${kind}: the 13:20 pushed[B23|rollout] record is treated as stale`);
    const log = JSON.parse(fs.readFileSync(path.join(d, "notifications.json"), "utf8")); const rows = log.pushes || log;
    const sentRows = rows.filter((r) => r.verdict === "sent" && Date.parse(r.sent_at) >= Date.parse("2026-12-08T19:00:00Z"));
    ok(sentRows.length === 1 && /^B23\|rollout/.test(sentRows[0].key || ""), `e2e ${kind}: push log has one new sent row, key ${sentRows.map((r) => r.key).join(",")}`);
    ok(rows.some((r) => r.verdict === "sent" && r.key === "B23|pad_work|8 Dec"), `e2e ${kind}: the 12:20 YouTube push (B23|pad_work|8 Dec) is still there and did not block the rollout`);
    // next run, same post: no second push
    const st = (out.match(/^STORED (.*)$/m) || [])[1];
    const out2 = runE2E(d, kind, "2026-12-08T19:30:00Z", st);
    ok(sentOf(out2).n === 0, `e2e ${kind}: the next run sends nothing more (${sentOf(out2).n})`);
  }
} finally { fs.rmSync(work, { recursive: true, force: true }); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
