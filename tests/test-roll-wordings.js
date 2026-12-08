// 8 Dec 2026 (Tusk live check of c0c7eea):
//  1. a trusted X spotter RELAYING a livestream ("LIVE:", "livestream shows", "Starbase Live stream", "on the stream") is a fix 9 likely claim only:
//     no card switch, no confirmed push, and a relay of a claim already pushed sends nothing;
//  2. arrival wordings ("B23 is now at the pad", "Booster 23 has made it to Pad 2", "Booster 23 lifted onto the OLM at Pad 2") are a confirmed Pad 2 roll
//     (the OLM one was filed as a move "headed to the launch site" and hid the B23 Pad card);
//  3. the confirmed-rollout push fallback only fires for a post from the last 6 hours;
//  4. "on the move to Pad 2" / "left … headed for Pad 2" stay confirmed, like "is rolling to Pad 2".
// Frozen fixture: tests/fixtures/real-roll/. Offline runs of the real checker: tests/real-roll-e2e/run.js (network blocked, deps.push records only).
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const root = path.join(__dirname, "..");
globalThis.RoadRules = require("../scripts/road-rules.js");
try { globalThis.RoadMoveRoute = require("../scripts/move-route.js"); } catch {}
const R = globalThis.RoadRules, F = require("../scripts/fleet.js"), LC = require("../scripts/likely-claim.js");
const { appFns } = require("../scripts/app-fns-test-helper.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const FX = path.join(root, "tests", "fixtures", "real-roll");
const rd = (n) => JSON.parse(fs.readFileSync(path.join(FX, n), "utf8"));
const RELAYS = ["LIVE: Booster 23 is rolling to Pad 2.", "The Starbase Live stream shows Booster 23 rolling out to Pad 2.", "Livestream shows Booster 23 on the move to Pad 2.", "On the stream, Booster 23 has rolled out to Pad 2."];
const ARRIVALS = ["B23 is now at the pad.", "Booster 23 has made it to Pad 2.", "Booster 23 lifted onto the OLM at Pad 2."];
const CONFIRMED = ["Booster 23 is on the move to Pad 2.", "Booster 23 left the production site headed for Pad 2.", "Booster 23 is rolling to Pad 2."];
const LIKELY = "Booster 23 expected to roll to Pad 2 soon, likely for its static fire.";

// classification (fleet typing + relay detection)
for (const t of RELAYS) {
  ok(LC.isStreamRelay(t), `relay detected: "${t}"`);
  const c = LC.relayClaim(t, "B23", { road: rd("road.json") });
  ok(c && c.line === LIKELY, `relay → likely line "${c && c.line}": "${t}"`);
}
for (const t of ["Ship 43 has entered Highway 4 and is headed to Massey's for engine testing ahead of Flight 16. Watch live: https://t.co/x", "📷 NSF | Starbase Live | https://t.co/x", "Booster 23 has rolled out to Pad 2."]) ok(!LC.isStreamRelay(t), `not a relay: "${t}"`);
for (const t of ARRIVALS) { const e = F.eventsIn(t); ok(e.length === 1 && e[0].type === "rollout" && e[0].place === "Pad 2", `arrival → rollout @ Pad 2: "${t}" → ${JSON.stringify(e)}`); }
ok(!F.eventsIn("Booster 23 may now be at the pad.").some((e) => e.type === "rollout"), "hedged arrival is not a rollout");
for (const t of CONFIRMED) { const e = F.eventsIn(t); ok(e.length === 1 && e[0].type === "rollout" && e[0].place === "Pad 2" && !e[0].pending_roll, `stays a confirmed rollout @ Pad 2: "${t}" → ${JSON.stringify(e)}`); }

// registry ingest on the frozen fixture
const ingest = (t, id = "2999000000000000005") => { const reg = rd("data-vehicles.json"); F.ingest(reg, [{ post_id: id, url: `https://x.com/NASASpaceflight/status/${id}`, text: t, created_at: "2026-12-08T19:10:00.000Z", author: { username: "NASASpaceflight" }, media: [] }], { road: rd("road.json"), now: Date.parse("2026-12-08T19:15:00Z"), log: () => {} }); return reg; };
for (const t of RELAYS) { const reg = ingest(t); ok(!R.confirmedRoll(reg, "B23"), `registry: relay makes no confirmed pad roll: "${t}"`); }
for (const t of [...ARRIVALS, ...CONFIRMED]) { const reg = ingest(t); const cr = R.confirmedRoll(reg, "B23"); ok(cr && cr.type === "rollout" && cr.place === "Pad 2", `registry: confirmed pad roll recorded: "${t}" (${cr && cr.id})`); }

// offline end-to-end through the real checker
const tmpBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const work = fs.mkdtempSync(path.join(tmpBase, "roll-wordings-"));
const tree = (name) => { const d = path.join(work, name); fs.mkdirSync(d);
  for (const f of cp.execSync("git ls-files -z", { cwd: root }).toString().split("\0").filter(Boolean)) { const s = path.join(root, f); if (!fs.existsSync(s) || !fs.statSync(s).isFile() || /\.git\b/.test(f)) continue; fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); try { fs.linkSync(s, path.join(d, f)); } catch { fs.copyFileSync(s, path.join(d, f)); } }
  for (const f of ["road.json", "notifications.json", "data/vehicles.json", "data/needs-review.json", "data/health.json", "data/photo-credits.json", "push-shadow.json", "data/needs-review-archive.json"]) { const t = path.join(d, f); if (fs.existsSync(t)) { fs.unlinkSync(t); fs.copyFileSync(path.join(root, f), t); } }
  fs.copyFileSync(path.join(FX, "road.json"), path.join(d, "road.json")); fs.copyFileSync(path.join(FX, "notifications.json"), path.join(d, "notifications.json")); fs.copyFileSync(path.join(FX, "data-vehicles.json"), path.join(d, "data", "vehicles.json")); return d; };
const runE2E = (d, kind, id, text, at, now, stored) => { let out = ""; const env = { ...process.env, E2E_KIND: kind, E2E_ID: id, E2E_POSTS: JSON.stringify([{ id, at, text: `${text} #${id}` }]), ...(stored ? { E2E_STORED: stored } : {}) };
  try { out = cp.execSync(`node ${JSON.stringify(path.join(root, "tests", "real-roll-e2e", "run.js"))} ${JSON.stringify(d)} ${kind} ${now}`, { env, stdio: ["ignore", "pipe", "pipe"] }).toString(); } catch (e) { out = String(e.stdout || "") + String(e.stderr || ""); } return out; };
const sentOf = (out) => { const m = out.match(/SENT via deps\.push: (\d+) (.*)/); return m ? { n: +m[1], list: JSON.parse(m[2]) } : { n: -1, list: [] }; };
const storedOf = (out) => (out.match(/^STORED (.*)$/m) || [])[1];
const cards = (d) => { const out = {}; appFns(["rtfRows", "fleetRoad"], (A) => { const road = JSON.parse(fs.readFileSync(path.join(d, "road.json"), "utf8")), reg = JSON.parse(fs.readFileSync(path.join(d, "data", "vehicles.json"), "utf8")); const r2 = A.fleetRoad(road, reg, road.flight); let on = false; for (const x of A.rtfRows(r2).rows) { if (x.section) { on = x.section.n === r2.flight; continue; } if (on && x.post) out[x.post.id] = x.post.h; } }, fs.readFileSync(path.join(d, "app.js"), "utf8")); return out; };
const lead = (c) => (c && (c.card_text || c.text)) || "";
let k = 0;
try {
  // 1. relays: one likely push, no card switch
  for (const t of RELAYS) for (const kind of ["road", "starship-news"]) {
    const d = tree(`relay${k++}`), out = runE2E(d, kind, "2999000000000000005", t, "2026-12-08T19:10:00.000Z", "2026-12-08T19:15:00Z");
    const s = sentOf(out), c = cards(d);
    ok(s.n === 1 && s.list[0][1] === LIKELY, `e2e relay ${kind}: one likely push "${s.list[0] && s.list[0][1]}" (${s.n}) for "${t}"`);
    ok(lead(c["rtf-static-B23"]) === "Booster 23 preparing for static fire testing ahead of Flight 16." && lead(c["rtf-pad-B23"]) === "Booster 23 is preparing to roll to Pad 2.", `e2e relay ${kind}: no card switch (Static "${lead(c["rtf-static-B23"])}", Pad "${lead(c["rtf-pad-B23"])}")`);
  }
  // 1b. a second relay of the same claim sends nothing; a later real trusted roll still sends the confirmed push
  { const d = tree("seq");
    const o1 = runE2E(d, "starship-news", "2999000000000000005", RELAYS[0], "2026-12-08T19:10:00.000Z", "2026-12-08T19:15:00Z");
    ok(sentOf(o1).n === 1, `sequence: relay → ${sentOf(o1).n} likely push`);
    const o2 = runE2E(d, "starship-news", "2999000000000000006", RELAYS[3], "2026-12-08T19:25:00.000Z", "2026-12-08T19:30:00Z", storedOf(o1));
    ok(sentOf(o2).n === 0 && /duplicate likely claim/.test(o2), `sequence: second relay of the same claim → nothing (${sentOf(o2).n})`);
    const o3 = runE2E(d, "starship-news", "2999000000000000007", "Booster 23 has rolled out to Pad 2 for its static fire test ahead of Flight 16.", "2026-12-08T19:40:00.000Z", "2026-12-08T19:45:00Z", storedOf(o2));
    const s3 = sentOf(o3);
    ok(s3.n === 1 && s3.list[0][1] === "Booster 23 rolled out to Pad 2.", `sequence: the real trusted roll after a likely relay → one confirmed push (${s3.n}: ${JSON.stringify(s3.list)})`);
  }
  // 2 + 4. arrivals and the kept-confirmed wordings: confirmed rollout, cards switch, one confirmed push
  for (const t of [...ARRIVALS, ...CONFIRMED]) for (const kind of ["road", "starship-news"]) {
    const d = tree(`conf${k++}`), out = runE2E(d, kind, "2999000000000000005", t, "2026-12-08T19:10:00.000Z", "2026-12-08T19:15:00Z");
    const s = sentOf(out), c = cards(d), road = JSON.parse(fs.readFileSync(path.join(d, "road.json"), "utf8"));
    ok(!!(road.confirmed_rolls && road.confirmed_rolls.B23), `e2e ${kind}: confirmed_rolls.B23 set for "${t}"`);
    ok(lead(c["rtf-static-B23"]) === "Booster 23 rolled out to Pad 2 for its static fire.", `e2e ${kind}: Static lead "${lead(c["rtf-static-B23"])}" for "${t}"`);
    ok(lead(c["rtf-pad-B23"]) === "Booster 23 rolled out to Pad 2.", `e2e ${kind}: Pad card present, lead "${lead(c["rtf-pad-B23"])}" for "${t}"`);
    ok(s.n === 1 && s.list[0][1] === "Booster 23 rolled out to Pad 2.", `e2e ${kind}: one confirmed push (${s.n}: ${JSON.stringify(s.list)}) for "${t}"`);
  }
  // 3. fallback age limit: a real roll post 11h old gets no fallback push
  { const d = tree("old"), out = runE2E(d, "starship-news", "2999000000000000001", "Booster 23 has rolled out to Pad 2 for its static fire test ahead of Flight 16.", "2026-12-08T08:00:00.000Z", "2026-12-08T19:15:00Z");
    ok(sentOf(out).n === 0 && /older than 6h/.test(out), `fallback: an 11h-old roll post gets no fallback push (${sentOf(out).n})`); }
  { const d = tree("fresh"), out = runE2E(d, "starship-news", "2999000000000000001", "Booster 23 has rolled out to Pad 2 for its static fire test ahead of Flight 16.", "2026-12-08T19:10:00.000Z", "2026-12-08T19:15:00Z");
    ok(sentOf(out).n === 1 && sentOf(out).list[0][1] === "Booster 23 rolled out to Pad 2.", `fallback: a fresh roll post still gets the one confirmed push (${sentOf(out).n})`); }
} finally { fs.rmSync(work, { recursive: true, force: true }); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
