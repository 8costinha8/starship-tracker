// 8 Dec 2026 (Tusk check of 23edadb), two fixes:
//  1. no brackets in pushes: an unconfirmed Road push has the plain box title ("💥 Static fires", never "💥 Static fires (unconfirmed)") and a likely body;
//     news headlines lose "(…)" / "[…]" pieces cleanly (finishHeadline → stripBrackets). Every push sent by the offline checker scenarios has no "(" or ")".
//  2. 6h age limit for Road-pipeline pushes: a Road card push or Starship news push from a post older than 6h is skipped (card update kept);
//     the confirmed-rollout fallback keeps its own 6h limit. 11h → 0 pushes, fresh → 1.
// Frozen fixture: tests/fixtures/real-roll/. Offline runs of the real checker: tests/real-roll-e2e/run.js (network blocked, deps.push records only).
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const root = path.join(__dirname, "..");
globalThis.RoadRules = require("../scripts/road-rules.js");
try { globalThis.RoadMoveRoute = require("../scripts/move-route.js"); } catch {}
const CR = require("../scripts/check-road.js"), NEWS = require("../scripts/news.js"), LC = require("../scripts/likely-claim.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const FX = path.join(root, "tests", "fixtures", "real-roll");
const rd = (n) => JSON.parse(fs.readFileSync(path.join(FX, n), "utf8"));
const BR = /[()]/;
const LIKELY = "Booster 23 expected to roll to Pad 2 soon, likely for its static fire.";

// ── 1a. push builder: unconfirmed Road entries (the four "(unconfirmed)" pushes that went out 26 Oct – 14 Nov) ──
const road = rd("road.json");
const build = (cid, txt, hw) => { const box = road.categories.find((c) => c.id === cid); const entry = { id: "x-1", trust: "unconfirmed", text: txt, hardware: hw, at: "2026-12-08T19:10:00.000Z", url: "https://x.com/a/status/1" };
  return CR.notificationFor(road, { box, entry, from: box.status, to: box.status }); };
const UNC = [
  ["static", "Starship Flight 15 static fire activity noted.", null, "💥 Static fires", "Likely static fire activity."],
  ["pad", "Booster 22 heads to preparation in Mega Bay 1.", "B22", "🏗️ Pad activity", "Booster 22 is likely heading to preparation in Mega Bay 1."],
  ["pad", "Ship 42 stacked on Booster 22 at Pad 2.", "S42", "🏗️ Pad activity", "Ship 42 is likely stacked on Booster 22 at Pad 2."],
  ["pad", "Ship 42 heads back after pad activity at Pad 2.", "S42", "🏗️ Pad activity", "Ship 42 is likely heading back after pad activity at Pad 2."],
];
for (const [cid, txt, hw, title, body] of UNC) { const n = build(cid, txt, hw);
  ok(n.title === title, `builder ${cid}: unconfirmed title "${n.title}" (want "${title}")`);
  ok(n.body === body, `builder ${cid}: unconfirmed body "${n.body}" (want "${body}")`);
  ok(!BR.test(n.title) && !BR.test(n.body) && /\blikely\b|\bexpected\b/i.test(n.body), `builder ${cid}: no brackets, body says likely/expected`);
}
{ const box = road.categories.find((c) => c.id === "static"); const entry = { id: "x-2", trust: "trusted", text: "Booster 23 rolled out to Pad 2.", hardware: "B23", at: "2026-12-08T19:10:00.000Z", url: "https://x.com/a/status/2" };
  const n = CR.notificationFor(road, { box, entry, from: box.status, to: box.status });
  ok(!n.unconfirmed && /Flight \d+/.test(n.title) && n.body === "Booster 23 rolled out to Pad 2.", `builder: a trusted Road push is unchanged "${n.title}" / "${n.body}"`); }

// ── 1b. news headline bracket strip ──
const STRIP = [
  ["Ship 43 stacked on Booster 22 (video).", "Ship 43 stacked on Booster 22."],
  ["Booster 22 [photo] completed cryo.", "Booster 22 completed cryo."],
  ["(LIVE) Booster 23 fires all six engines", "Booster 23 fired all six engines."],
  ["Booster 23 (unconfirmed) rolled out.", "Booster 23 rolled out."],
  ["Ship 43, (video), was stacked.", "Ship 43 was stacked."],
  ["Ship 43 was stacked (video), then moved.", "Ship 43 was stacked then moved."],
  ["Starship (Flight 16) rolled out - ", "Starship Flight 16 rolled out."],
  ["Flight 16 (NET 15 Dec) is set.", "Flight 16 NET 15 Dec is set."],
];
for (const [s, want] of STRIP) { const r = NEWS.finishHeadline(s);
  ok(r.text === want && !BR.test(r.text), `news headline ${JSON.stringify(s)} → ${JSON.stringify(r.text)} (want ${JSON.stringify(want)})`); }

// ── 1c. likely body wording (fix 9 style) ──
ok(LC.likelyBody("Booster 23 rolled out to Pad 2.", "B23", { road, box: "static" }) === LIKELY, "likelyBody: movement → fix 9 line");

// ── offline end-to-end through the real checker ──
const tmpBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
const work = fs.mkdtempSync(path.join(tmpBase, "nobrackets-6h-"));
const tree = (name) => { const d = path.join(work, name); fs.mkdirSync(d);
  for (const f of cp.execSync("git ls-files -z", { cwd: root }).toString().split("\0").filter(Boolean)) { const s = path.join(root, f); if (!fs.existsSync(s) || !fs.statSync(s).isFile() || /\.git\b/.test(f)) continue; fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); try { fs.linkSync(s, path.join(d, f)); } catch { fs.copyFileSync(s, path.join(d, f)); } }
  for (const f of ["road.json", "notifications.json", "data/vehicles.json", "data/needs-review.json", "data/health.json", "data/photo-credits.json", "push-shadow.json", "data/needs-review-archive.json"]) { const t = path.join(d, f); if (fs.existsSync(t)) { fs.unlinkSync(t); fs.copyFileSync(path.join(root, f), t); } }
  fs.copyFileSync(path.join(FX, "road.json"), path.join(d, "road.json")); fs.copyFileSync(path.join(FX, "notifications.json"), path.join(d, "notifications.json")); fs.copyFileSync(path.join(FX, "data-vehicles.json"), path.join(d, "data", "vehicles.json")); return d; };
const runE2E = (d, o) => { let out = ""; const id = o.id || "2999000000000000005";
  const env = { ...process.env, E2E_KIND: o.kind, E2E_ID: id, E2E_POSTS: JSON.stringify([{ id, at: o.at, text: `${o.text} #${id}` }]), ...(o.inferred ? { E2E_INFERRED: "1" } : {}), ...(o.newsPush ? { E2E_NEWS_PUSH: o.newsPush } : {}), ...(o.stored ? { E2E_STORED: o.stored } : {}) };
  try { out = cp.execSync(`unshare -rn node ${JSON.stringify(path.join(root, "tests", "real-roll-e2e", "run.js"))} ${JSON.stringify(d)} ${o.kind} ${o.now}`, { env, stdio: ["ignore", "pipe", "pipe"] }).toString(); } catch (e) { out = String(e.stdout || "") + String(e.stderr || ""); } return out; };
const sentOf = (out) => { const m = out.match(/SENT via deps\.push: (\d+) (.*)/); return m ? { n: +m[1], list: JSON.parse(m[2]) } : { n: -1, list: [] }; };
const roadHas = (d, id) => { const r = JSON.parse(fs.readFileSync(path.join(d, "road.json"), "utf8")); let k = 0; for (const c of r.categories) for (const h of c.history || []) if (String(h.id).includes(id)) k++; return k; };
const feedHas = (d, body) => { const r = JSON.parse(fs.readFileSync(path.join(d, "road.json"), "utf8")); return (r.feed_items || []).some((f) => f && f.body === body); };
const noBrackets = (s, label) => { for (const [t, b] of s.list) ok(!BR.test(t) && !BR.test(b), `${label}: no brackets in sent push "${t}" / "${b}"`); };
const FRESH = "2026-12-08T19:10:00.000Z", OLD = "2026-12-08T08:00:00.000Z", NOW = "2026-12-08T19:15:00Z";
const ROLL = "Booster 23 has rolled out to Pad 2 for its static fire test ahead of Flight 16.";
let k = 0;
try {
  // 1d. offline checker: unconfirmed Road items (X-first inferred) → plain title + likely body, exactly one push, no confirmed fallback
  for (const text of ["Booster 23 is at the pad area getting ready."]) {
    const d = tree(`unc${k++}`), out = runE2E(d, { kind: "road", text, at: FRESH, now: NOW, inferred: true });
    const s = sentOf(out);
    ok(s.n === 1 && s.list[0][0] === "💥 Static fires" && s.list[0][1] === LIKELY, `e2e unconfirmed: one likely push ${JSON.stringify(s.list)} for "${text}"`);
    ok(!/confirmed rollout push B23: the Road pipeline sent none/.test(out), `e2e unconfirmed: no confirmed fallback push for "${text}"`);
    noBrackets(s, "e2e unconfirmed");
  }
  // 1d-2. an unconfirmed Road item whose post the registry recorded as a confirmed pad rollout keeps the confirmed rollout wording (as live at 23edadb, via the fallback)
  for (const text of ["Booster 23 is on the move to Pad 2.", "B23 is now at the pad."]) {
    const d = tree(`uncr${k++}`), out = runE2E(d, { kind: "road", text, at: FRESH, now: NOW, inferred: true });
    const s = sentOf(out);
    ok(s.n === 1 && s.list[0][1] === "Booster 23 rolled out to Pad 2." && !BR.test(s.list[0][0]), `e2e unconfirmed + registry confirmed roll: one confirmed push ${JSON.stringify(s.list)} for "${text}"`);
  }
  // 1e. confirmed rolls, relays and news: no brackets in any sent push
  const SCN = [
    { label: "confirmed roll (road)", kind: "road", text: ROLL },
    { label: "confirmed roll (news → fallback)", kind: "starship-news", text: ROLL },
    { label: "relay", kind: "starship-news", text: "LIVE: Booster 23 is rolling to Pad 2." },
    { label: "arrival", kind: "road", text: "Booster 23 has made it to Pad 2." },
    { label: "news headline with (video)", kind: "starship-news", id: "2999000000000000009", text: "Ship 44 completed a cryogenic proof test at Masseys today.", newsPush: "Ship 44 completed a cryogenic proof test at Masseys (video)." },
  ];
  for (const o of SCN) { const d = tree(`scn${k++}`), s = sentOf(runE2E(d, { ...o, at: FRESH, now: NOW }));
    ok(s.n >= 1, `e2e ${o.label}: sent ${s.n}`); noBrackets(s, `e2e ${o.label}`); }
  // 2a. Road-pipeline 6h skip: an 11h-old Road post → 0 pushes, the Road card entry is kept; fresh → 1
  { const d = tree("roadold"), out = runE2E(d, { kind: "road", text: ROLL, at: OLD, now: NOW });
    ok(sentOf(out).n === 0 && /Road push skipped: source post older than 6h \(11\.3h\)/.test(out), `Road 6h: an 11h-old Road post sends 0 (${sentOf(out).n}); skip logged`);
    ok(roadHas(d, "2999000000000000005") >= 1, "Road 6h: the card update is kept"); }
  { const d = tree("roadfresh"), s = sentOf(runE2E(d, { kind: "road", text: ROLL, at: FRESH, now: NOW }));
    ok(s.n === 1, `Road 6h: a fresh Road post sends 1 (${s.n})`); }
  // 2b. Starship news 6h skip
  const NEWSITEM = { kind: "starship-news", id: "2999000000000000009", text: "Ship 44 completed a cryogenic proof test at Masseys today.", newsPush: "Ship 44 completed a cryogenic proof test at Masseys." };
  { const d = tree("newsold"), out = runE2E(d, { ...NEWSITEM, at: OLD, now: NOW });
    ok(sentOf(out).n === 0 && /news push skipped: source post older than 6h \(11\.3h\)/.test(out), `news 6h: an 11h-old news item sends 0 (${sentOf(out).n}); skip logged`);
    ok(feedHas(d, "Ship 44 completed a cryogenic proof test at Masseys."), "news 6h: the Updates feed entry is kept"); }
  { const d = tree("newsfresh"), s = sentOf(runE2E(d, { ...NEWSITEM, at: FRESH, now: NOW }));
    ok(s.n === 1, `news 6h: a fresh news item sends 1 (${s.n})`); }
  // 2c. confirmed-rollout fallback 6h limit
  { const d = tree("fbold"), out = runE2E(d, { kind: "starship-news", text: ROLL, at: OLD, now: NOW });
    ok(sentOf(out).n === 0 && /confirmed rollout push B23: .* older than 6h/.test(out), `fallback 6h: an 11h-old roll post sends 0 (${sentOf(out).n})`); }
  { const d = tree("fbfresh"), s = sentOf(runE2E(d, { kind: "starship-news", text: ROLL, at: FRESH, now: NOW }));
    ok(s.n === 1 && s.list[0][1] === "Booster 23 rolled out to Pad 2.", `fallback 6h: a fresh roll post sends 1 (${s.n}: ${JSON.stringify(s.list)})`); }
} finally { fs.rmSync(work, { recursive: true, force: true }); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
