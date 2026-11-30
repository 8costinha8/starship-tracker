/* Proof HOLD ANNOUNCE test (Scripto brief 30 Nov 15:09 UK + Proto's 15:09 steering). NOT in tests/suites.json.
   GATE (Round 4, Scripto 16:23 UK / Tusk): HOLD_ANNOUNCE_NEXT=1 is REQUIRED. Unset or any other value → prints
   "❌ HOLD_ANNOUNCE_NEXT is not 1 — refusing to pass silently (nothing checked)." and EXITS 1, for direct runs and suite runs
   alike, so no runner can count it as a pass without the checks running. (The prod runner scripts/run-tests.js sets no
   suite-marker env to key on — its child env is process.env + PUSH_SHADOW=0 + TZ=UTC — so the gate always fails closed.)
   Runs the target's own check-flights.js run() on a stubbed 15-min clock over FROZEN synthetic Launch Library timelines
   (tests/fixtures/hold-announce, MANIFEST.json), and sends each checker push through the target's own push-sync sendPush
   (push-policy / push-gate / push-guards) the way check-road sends check-flights pushes. Pushes are counted by a send() stub.
   OFFLINE: FCM / firebase / test-push / send-oneoff / fcm-send loads blocked, fetch blocked, child_process blocked, fs writes
   blocked, PUSH_TIERS=0, PUSH_SHADOW=0. Nothing is sent, written or committed.
     HOLD_ANNOUNCE_NEXT=1 HOLD_APP_DIR=<full-app dir> node tests/test-hold-announce.js
   Hold push = a SENT push whose title or body says "hold". Exact hold wording (Proto via Scripto, 16:01 UK): title "⚠️ Launch on hold",
   body "New time TBC". Round 3 adds Proto's frozen sims (fixtures/hold-announce/proto-92db285, MANIFEST) and replays them. */
if (process.env.HOLD_ANNOUNCE_NEXT !== "1") { console.log("❌ HOLD_ANNOUNCE_NEXT is not 1 — refusing to pass silently (nothing checked)."); process.exit(1); }
const fs = require("fs"), path = require("path");
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; delete process.env.CI;
for (const k of Object.keys(process.env)) if (/XAI|ANTHROPIC|X_BEARER|FIREBASE|GITHUB_TOKEN|GH_TOKEN|API_KEY|SECRET|FCM/i.test(k)) delete process.env[k];
const APP = path.resolve(process.env.HOLD_APP_DIR || path.join(__dirname, ".."));
const FIX = path.join(__dirname, "fixtures", "hold-announce");
const side = { fcm: 0, fetch: 0, git: 0, cp: 0, write: 0 }, blocked = [];
const Module = require("module"), origLoad = Module._load;
Module._load = function (req, ...a) { if (/firebase|test-push|send-oneoff|fcm-send/.test(req)) { side.fcm++; blocked.push(req); throw new Error("BLOCKED " + req); } return origLoad.call(this, req, ...a); };
const origFetch = globalThis.fetch; globalThis.fetch = async (u) => { side.fetch++; blocked.push("fetch " + u); throw new Error("network blocked"); };
const cp = require("child_process");
for (const k of ["execSync", "exec", "spawn", "spawnSync", "execFile", "execFileSync", "fork"]) cp[k] = (...a) => { side.cp++; if (/git/.test(String(a[0]) + String(a[1] || ""))) side.git++; blocked.push("child_process " + String(a[0]).slice(0, 60)); throw new Error("BLOCKED child_process"); };
for (const k of ["writeFileSync", "appendFileSync", "renameSync", "unlinkSync", "mkdirSync", "rmSync", "copyFileSync"]) { const o = fs[k]; fs[k] = (...a) => { side.write++; blocked.push(`fs.${k} ${String(a[0]).slice(0, 80)}`); throw new Error("BLOCKED fs write"); }; fs[k]._orig = o; }

const CF = require(path.join(APP, "scripts", "check-flights.js")), PS = require(path.join(APP, "scripts", "push-sync.js"));
let pass = 0, fail = 0;
const check = (ok, msg) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${msg}`); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const J = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), "utf8"));
const BASE = J("base-ll2-launch.json").launch, ROAD = J("base-road.json").road;
const isHold = (r) => /\bhold\b/i.test(`${r.title || ""} ${r.body || ""}`);
const isScrub = (r) => /🚧/.test(r.title || "");
const isLiftoff = (r) => /🚀 Liftoff!/.test(r.title || "");
const isResched = (r) => /Launch delayed|Launch time confirmed|New estimated/.test(r.title || "");
const show = (rows) => JSON.stringify(rows.map((r) => `${r.run} ${r.title} / ${r.body} [${r.verdict}]`));

let sendCount = 0;
// one checker run + check-road's send path for its queued pushes. ctx = { road, history } (mutated); returns { saved, rows }
async function runOnce(fx, ctx, run, loadFrom) {
  const at = Date.parse(run.at), l = { ...clone(fx.base || BASE), net: run.ll.net, status: { abbrev: run.ll.status }, net_precision: { abbrev: run.ll.prec } };
  let saved = clone(loadFrom); const got = [];
  const deps = { now: () => at, fetchJson: async (u) => (/^mock:/.test(u) ? l : { results: [l] }), loadState: async () => clone(saved), saveState: async (s) => { saved = clone(s); },
    push: async (n) => got.push(n), readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({ headline: "x" }),
    readRoad: () => clone(ctx.road), readPushes: () => clone(ctx.history), flagReview: () => {} };
  const lg = console.log; console.log = () => {}; let err = null;
  try { await CF.run(deps); } catch (e) { err = e; } finally { console.log = lg; }
  if (err) check(false, `[${fx.name}] checker run ${run.at} threw: ${err.message}`);
  const rows = [];
  for (const n of got) {
    const fi = PS.addFeedItem(ctx.road, { ...n, kind: "flight", at: n.at || new Date(at).toISOString() });
    const before = sendCount;
    const r = await PS.sendPush({ ...fi, kind: "flight" }, { road: ctx.road, send: async () => { sendCount++; return null; }, save: true, logRows: ctx.history, history: [], now: () => at, gate: { state: {}, seenPosts: [] }, shadow: false, log: () => {} });
    rows.push({ ...r, run: run.at, stubSent: sendCount - before });
  }
  return { saved, rows };
}
async function play(fx) {
  const ctx = { road: clone(ROAD), history: [] }; let state = null; const sendsBefore = sendCount; const states = [], snaps = [];
  const all = [];
  for (const run of fx.runs) {
    const prevState = state;
    const r = await runOnce(fx, ctx, run, state); state = r.saved; all.push(...r.rows); states.push(clone(state));
    snaps.push({ run, state: clone(state), road: clone(ctx.road), history: clone(ctx.history), rows: r.rows });
    if (fx.rerun === run.at) { const r2 = await runOnce(fx, ctx, { ...run, at: new Date(Date.parse(run.at) + 60000).toISOString() }, prevState); state = r2.saved; states.push(clone(state)); all.push(...r2.rows.map((x) => ({ ...x, rerun: true }))); }
  }
  const sent = all.filter((r) => r.verdict === "sent");
  return { all, sent, history: ctx.history, states, snaps, state, stubSends: sendCount - sendsBefore };
}
// Scripto 15:16 (d): the key must EXIST right after the first hold push, AND be what stops a second one. Control: the same hold
// run repeated (+1 min) from the state saved after the first hold push → no hold push; the same repeat with the key removed from
// the saved state and the push log (wherever it is) → the hold push goes out again.
const hasKey = (o, key) => JSON.stringify(o === undefined ? null : o).includes(key);
function stripKey(o, key) {
  if (Array.isArray(o)) return o.filter((x) => !hasKey(x, key)).map((x) => stripKey(x, key)); // a push-log row / list entry carrying the key is dropped
  if (o && typeof o === "object") { const out = {}; for (const [k, v] of Object.entries(o)) { if (k.includes(key) || (typeof v === "string" && v.includes(key))) continue; out[k] = stripKey(v, key); } return out; }
  return o;
}
async function keyControl(fx, res) {
  const tag = `[${fx.check}/${fx.name}]`;
  const i = res.snaps.findIndex((s) => s.rows.some((r) => r.verdict === "sent" && isHold(r)));
  if (i < 0) { check(false, `${tag} key ${fx.key} exists right after the first hold push (no hold push was sent)`); check(false, `${tag} control: the key is what stops a second hold push (no hold push was sent, nothing to control)`); return; }
  const s = res.snaps[i];
  const pk = s.state && s.state.pushKeys && Object.prototype.hasOwnProperty.call(s.state.pushKeys, fx.key) ? s.state.pushKeys[fx.key] : null;
  const stateOk = !!(pk && /^(sent|suppressed)$/.test(pk.verdict) && Number.isFinite(Date.parse(pk.at || "")));
  const logOk = (s.history || []).some((r) => r && r.key === fx.key && r.verdict === "sent");
  check(stateOk || logOk, `${tag} key ${fx.key} exists right after the first hold push (${s.run.at}) in Proto's shape: checker state pushKeys["${fx.key}"] = {verdict: sent|suppressed, at} (got ${JSON.stringify(pk)}) OR a sent push-log row with key exactly "${fx.key}" (${logOk})`);
  const rep = { ...s.run, at: new Date(Date.parse(s.run.at) + 60000).toISOString() };
  const withKey = await runOnce(fx, { road: clone(s.road), history: clone(s.history) }, rep, s.state);
  const noKey = await runOnce(fx, { road: clone(s.road), history: stripKey(s.history, fx.key) }, rep, stripKey(s.state, fx.key));
  const w = withKey.rows.filter((r) => r.verdict === "sent" && isHold(r)).length, n = noKey.rows.filter((r) => r.verdict === "sent" && isHold(r)).length;
  check(w === 0 && n === 1, `${tag} control: the key is what stops a second hold push — repeat of the ${s.run.at} run with the key present → 0 hold pushes (got ${w}); with the key removed from saved state + push log → 1 (got ${n})`);
}
// Scripto 15:16: the hold push must NOT be silenced by the quiet window (it goes through like a date slip) even when another push
// went out 0.5 h before ("silent: minor other … quiet window 24h" is the bug).
function quietWindow(fx, res, holdFrom) {
  const tag = `[${fx.check}/${fx.name}]`;
  const earlier = res.sent.filter((r) => Date.parse(r.run) < Date.parse(holdFrom) && Date.parse(holdFrom) - Date.parse(r.run) <= 60 * 60000);
  check(earlier.length >= 1, `${tag} precondition: another push went out within 1 h before the hold (${show(earlier)})`);
  const silenced = res.all.filter((r) => isHold(r) && r.verdict !== "sent");
  check(silenced.length === 0, `${tag} the hold push is not silenced (quiet window or otherwise) (got ${show(silenced)})`);
  const firstRun = res.all.filter((r) => r.run === holdFrom);
  check(firstRun.some((r) => isHold(r) && r.verdict === "sent"), `${tag} the hold push is SENT by the first run that sees the hold (${holdFrom}), 0.5 h after the previous push (got ${show(firstRun)})`);
}
// Scripto 15:16: repeat runs during the same hold send no repeat push (nothing at all from the 2nd hold run on, while still on hold)
function repeatRuns(fx, res, holdFrom) {
  const tag = `[${fx.check}/${fx.name}]`;
  const holdRuns = fx.runs.filter((r) => r.ll.status === "Hold" && Date.parse(r.at) > Date.parse(holdFrom)).map((r) => r.at);
  const got = res.sent.filter((r) => holdRuns.includes(r.run));
  check(holdRuns.length >= 1 && got.length === 0, `${tag} repeat runs during the same hold (${holdRuns.length}) send no push (got ${show(got)})`);
}
const after = (rows, iso) => rows.filter((r) => Date.parse(r.run) >= Date.parse(iso));
const keyStored = (res, key) => JSON.stringify(res.states).includes(key) || JSON.stringify(res.history).includes(key); // info only (same-run case)
const HOLD_TITLE = "⚠️ Launch on hold", HOLD_BODY = "New time TBC"; // exact words, Proto 16:01 UK via Scripto
const NO_REASON = /\b(because|due to|weather|wind|winds|technical|issue|problem|anomaly|abort|scrub|leak|range|boat|vessel|FTS|ground system|sensor|valve|engine|reason)\b/i;
const NO_TIME = /\b\d{1,2}:\d{2}\b|\b\d{1,2}\s?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\b|\bT[-–]\s?\d|\b(today|tonight|tomorrow|am|pm|UTC|GMT)\b/i;
function common(fx, res, holdFrom) {
  const tag = `[${fx.check}/${fx.name}]`;
  check(res.stubSends === res.sent.length, `${tag} send() stub count ${res.stubSends} = sent rows ${res.sent.length}`);
  const unsent = res.all.filter((r) => r.verdict !== "sent"); if (unsent.length) console.log(`ℹ️ ${tag} (info, not counted) not sent: ${show(unsent)}`);
  const holds = res.sent.filter(isHold);
  check(holds.length === 1, `${tag} exactly one hold push sent (got ${holds.length}: ${show(holds)})`);
  for (const h of holds) {
    check(/\bon hold\b/i.test(`${h.title} ${h.body}`) && /\bTBC\b|to be confirmed/i.test(`${h.title} ${h.body}`), `${tag} hold push says on hold + new time TBC (got "${h.title} / ${h.body}")`);
    check(h.title === HOLD_TITLE && h.body === HOLD_BODY, `${tag} hold push words are exactly "${HOLD_TITLE}" / "${HOLD_BODY}" (got "${h.title}" / "${h.body}")`);
    check(!NO_REASON.test(`${h.title} ${h.body}`), `${tag} hold push gives no invented reason (got "${h.title} / ${h.body}")`);
    check(!NO_TIME.test(`${h.title} ${h.body}`), `${tag} hold push gives no invented time or date (got "${h.title} / ${h.body}")`);
  }
  const byRun = {}; for (const r of res.sent) (byRun[r.run] = byRun[r.run] || []).push(r);
  check(Object.values(byRun).every((rs) => rs.length <= 1), `${tag} no double push in any one checker run (${show(res.sent)})`);
  check(!Object.values(byRun).some((rs) => rs.some(isHold) && rs.some((x) => isScrub(x) || isLiftoff(x))), `${tag} never a hold push and a 🚧 / liftoff push in one run`);
  return holds;
}
// Round 3: Proto's sims, frozen from 92db285 (all 4 files each + SIM_NOW). polls.json is NOT taken as truth: it is checked against
// Scripto's rulings, and its poll sequence is replayed through the target's checker + send path and compared with what is actually sent.
const PROTO = path.join(FIX, "proto-92db285");
const STATED_SIM_NOW = { "hold-then-resched": "2026-12-01T11:52:00Z", "hold-then-launch": "2026-12-01T12:03:00Z", "hold-then-scrub": "2026-12-01T11:55:00Z", "hold-clears-same-window": "2026-12-01T11:50:00Z" }; // Proto 16:01 via Scripto
async function protoSims() {
  const crypto = require("crypto"), PJ = (f) => JSON.parse(fs.readFileSync(path.join(PROTO, f), "utf8"));
  const mf = PJ("MANIFEST.json");
  check(mf.frozen_from === "92db28507163df682b7481f6f4932b4e15d1536f" && mf.files.length === 17, `[proto] MANIFEST: frozen from 92db285, 17 files (4 sims × 4 + sim-now.json) (got ${mf.frozen_from && mf.frozen_from.slice(0, 7)}, ${mf.files.length})`);
  for (const f of mf.files) check(crypto.createHash("sha256").update(fs.readFileSync(path.join(PROTO, f.file))).digest("hex") === f.sha256, `[proto] ${f.file} matches MANIFEST sha256 (blob ${f.blob.slice(0, 7)})`);
  const SN = PJ("sim-now.json").sim_now;
  const isResched2 = (t) => /^(🚧 Launch delayed|✅ Launch time confirmed|📅 New estimated)/.test(t || "");
  for (const name of Object.keys(STATED_SIM_NOW)) {
    const tag = `[proto/${name}]`, ll = PJ(`${name}/ll2.json`), road = PJ(`${name}/road.json`), veh = PJ(`${name}/vehicles.json`), pl = PJ(`${name}/polls.json`);
    const polls = pl.polls || [], L = (ll.results || [])[0] || {}, fl = Number(((L.name || "").match(/Flight (\d+)/) || [])[1]);
    const firstHold = polls.findIndex((p) => p.status === "Hold"), held = firstHold >= 0 ? polls[firstHold].net : null;
    const key = held ? `hold:F${fl}:${new Date(held).toISOString().replace(/\.000Z$/, "Z")}` : null;
    // self-consistency
    check(SN[name] === STATED_SIM_NOW[name], `${tag} SIM_NOW in 92db285 app.js = ${SN[name]} (Proto stated ${STATED_SIM_NOW[name]})`);
    check((ll.results || []).length === 1 && L.status && L.status.abbrev === "Hold" && L.net === held, `${tag} ll2.json: one launch, status Hold at the held T-0 (${L.status && L.status.abbrev} ${L.net}; held ${held})`);
    check(fl === 16 && road.flight === fl && pl.seed && pl.seed.n === fl && pl.seed.date === held, `${tag} flight ${fl}: road.json flight ${road.flight}, polls seed n ${pl.seed && pl.seed.n}, seed date ${pl.seed && pl.seed.date} = held T-0`);
    check(polls.length >= 3 && polls.every((p, i) => i === 0 || Date.parse(p.at) > Date.parse(polls[i - 1].at)) && Date.parse(polls[0].at) > Date.parse(pl.seed.checkedAt), `${tag} polls in time order after the seed (${polls.map((p) => p.at.slice(11, 16)).join(", ")})`);
    const atSim = polls.filter((p) => Date.parse(p.at) <= Date.parse(SN[name])).pop();
    check(!!atSim && atSim.status === "Hold" && atSim.net === held, `${tag} SIM_NOW ${SN[name]} falls inside the hold (poll in effect ${atSim ? atSim.at + " " + atSim.status : "none"}), matching ll2.json`);
    check(polls.every((p) => p.expect === null || (Array.isArray(p.expect) && p.expect.length === 2 && p.expect.every((x) => typeof x === "string"))), `${tag} each poll expects null or exactly one push [title, body] (so never two pushes in one run)`);
    check(veh && (Array.isArray(veh) ? veh.length : Object.keys(veh).length) > 0 && Array.isArray(road.vehicles) && road.vehicles.length > 0, `${tag} vehicles.json and road.json parse and are non-empty`);
    // polls.json expected pushes vs Scripto's rulings
    const ex = polls.map((p, i) => ({ i, at: p.at, status: p.status, net: p.net, e: p.expect })).filter((x) => x.e);
    const hx = ex.filter((x) => /hold/i.test(x.e.join(" ")));
    check(hx.length === 1 && hx[0].i === firstHold && hx[0].e[0] === HOLD_TITLE && hx[0].e[1] === HOLD_BODY, `${tag} polls.json: exactly one hold push, at the first Hold poll, exactly "${HOLD_TITLE}" / "${HOLD_BODY}" (got ${JSON.stringify(hx.map((x) => [x.at, ...x.e]))})`);
    check(polls.slice(firstHold + 1).filter((p) => p.status === "Hold" && p.net === held).every((p) => p.expect === null), `${tag} polls.json: repeat polls during the same hold expect no push`);
    const rest = ex.filter((x) => x.i > firstHold);
    if (name === "hold-then-resched") check(rest.length === 1 && isResched2(rest[0].e[0]) && polls[rest[0].i].net !== held, `[a/${tag.slice(1)} polls.json: after the hold only the existing reschedule push for the new time, no second hold (got ${JSON.stringify(rest.map((x) => x.e))})`);
    if (name === "hold-then-launch") check(rest.length === 1 && rest[0].e[0] === "🚀 Liftoff!" && rest[0].status === "In Flight", `[b/${tag.slice(1)} polls.json: after the hold only "🚀 Liftoff!" (got ${JSON.stringify(rest.map((x) => x.e))})`);
    if (name === "hold-then-scrub") check(rest.length === 1 && /^🚧/.test(rest[0].e[0]) && !rest.some((x) => /hold/i.test(x.e.join(" "))), `[c/${tag.slice(1)} polls.json: after the hold only the existing 🚧 push, never a hold and a 🚧 in one run (got ${JSON.stringify(rest.map((x) => x.e))})`);
    if (name === "hold-clears-same-window") {
      const clearIdx = polls.findIndex((p, i) => i > firstHold && p.status === "Go" && p.net === held);
      const lift = polls.findIndex((p, i) => i > firstHold && p.status === "In Flight");
      check(clearIdx > firstHold && !ex.some((x) => /Launch time confirmed/.test(x.e[0])), `[d/${tag.slice(1)} polls.json: the hold clears (Go, same T-0) with no "✅ Launch time confirmed" anywhere`);
      check(rest.filter((x) => lift < 0 || x.i < lift).length === 0, `[d/${tag.slice(1)} polls.json: nothing follows the hold push while it clears (up to the next Launch Library status change) (got ${JSON.stringify(rest.filter((x) => lift < 0 || x.i < lift).map((x) => x.e))})`);
      const after = rest.filter((x) => lift >= 0 && x.i >= lift);
      if (after.length) console.log(`ℹ️ ${tag} FINDING (not counted, ruling wanted): polls.json goes on past the clear to an In Flight poll at ${polls[lift].at} and expects ${JSON.stringify(after.map((x) => x.e))}. Ruling 5 says "nothing else follows"; this test reads that as nothing caused by the hold/clear, with the later normal liftoff push as a separate event.`);
    }
    // replay Proto's poll sequence through the target's checker + send path, from Proto's seed, Proto's road.json, empty push log
    const fx = { name: `proto-${name}`, check: "proto", base: L, key, runs: polls.map((p) => ({ at: p.at, ll: { status: p.status, net: p.net, prec: p.precision } })) };
    const ctx = { road: clone(road), history: [] }; let state = clone(pl.seed); const perPoll = [];
    for (const run of fx.runs) { const r = await runOnce(fx, ctx, run, state); state = r.saved; perPoll.push(r.rows.filter((x) => x.verdict === "sent").map((x) => [x.title, x.body])); }
    const mism = polls.map((p, i) => ({ at: p.at, expect: p.expect, sent: perPoll[i] })).filter((x) => JSON.stringify(x.expect ? [x.expect] : []) !== JSON.stringify(x.sent));
    check(mism.length === 0, `${tag} replay on the target: what is actually sent at each poll equals polls.json expect (mismatches ${JSON.stringify(mism)})`);
    const sentAll = perPoll.flatMap((x, i) => x.map((y) => ({ i, t: y[0], b: y[1] })));
    check(sentAll.filter((x) => x.t === HOLD_TITLE).length === 1 && sentAll.some((x) => x.t === HOLD_TITLE && x.b === HOLD_BODY && x.i === firstHold), `${tag} replay: exactly one hold push, sent by the first Hold poll, exact words`);
    check(perPoll.every((x) => x.length <= 1), `${tag} replay: never two pushes in one run`);
    const pk = state && state.pushKeys && state.pushKeys[key];
    check(!!pk && pk.verdict === "sent" && Number.isFinite(Date.parse(pk.at || "")), `${tag} replay: saved state pushKeys["${key}"] = {verdict: "sent", at} (got ${JSON.stringify(pk || null)})`);
  }
}
(async () => {
  console.log(`HOLD_ANNOUNCE_NEXT: app dir ${APP}`);
  const mf = J("MANIFEST.json"), crypto = require("crypto");
  for (const f of mf.files) check(crypto.createHash("sha256").update(fs.readFileSync(path.join(FIX, f.file))).digest("hex") === f.sha256, `fixture ${f.file} matches MANIFEST sha256 (frozen from ${mf.frozen_from.slice(0, 7)})`);
  // (a) hold-then-resched
  { const fx = J("hold-then-resched.json"), res = await play(fx), holdFrom = fx.runs.find((r) => r.ll.status === "Hold").at;
    common(fx, res, holdFrom); quietWindow(fx, res, holdFrom); repeatRuns(fx, res, holdFrom); await keyControl(fx, res); const seq = after(res.sent, holdFrom);
    check(seq.length === 2 && isHold(seq[0]) && isResched(seq[1]) && !isHold(seq[1]), `[a/${fx.name}] from the hold on: the hold push, then only the existing reschedule push (got ${show(seq)})`);
    check(res.sent.filter((r) => isResched(r) && Date.parse(r.run) >= Date.parse(holdFrom)).length === 1, `[a/${fx.name}] exactly one reschedule push for the new time`); }
  // (b) hold-then-launch
  { const fx = J("hold-then-launch.json"), res = await play(fx), holdFrom = fx.runs.find((r) => r.ll.status === "Hold").at;
    common(fx, res, holdFrom); quietWindow(fx, res, holdFrom); repeatRuns(fx, res, holdFrom); await keyControl(fx, res); const seq = after(res.sent, holdFrom);
    check(seq.length === 2 && isHold(seq[0]) && isLiftoff(seq[1]), `[b/${fx.name}] from the hold on: the hold push, then only "🚀 Liftoff!" (got ${show(seq)})`); }
  // (c) hold-then-scrub
  { const fx = J("hold-then-scrub.json"), res = await play(fx), holdFrom = fx.runs.find((r) => r.ll.status === "Hold").at;
    common(fx, res, holdFrom); quietWindow(fx, res, holdFrom); repeatRuns(fx, res, holdFrom); await keyControl(fx, res); const seq = after(res.sent, holdFrom);
    check(seq.length === 2 && isHold(seq[0]) && isScrub(seq[1]), `[c/${fx.name}] from the hold on: the hold push, then only the existing 🚧 push (got ${show(seq)})`);
    check(res.sent.filter(isScrub).length === 1, `[c/${fx.name}] exactly one 🚧 push`); }
  { const fx = J("hold-and-scrub-same-run.json"), res = await play(fx), from = fx.runs.find((r) => r.ll.status === "Hold").at; const seq = after(res.sent, from);
    check(seq.length === 1 && isScrub(seq[0]) && !seq.some(isHold), `[c/${fx.name}] hold + scrub due in the same run: only the 🚧 push, the hold push is suppressed (got ${show(seq)})`);
    console.log(`ℹ️ [c/${fx.name}] (info, not counted) key stored: ${keyStored(res, fx.key)}; pushKeys after the run: ${JSON.stringify((res.state || {}).pushKeys || null)}`); }
  // (d) repeat runs / hold clears in the same window
  { const fx = J("hold-clears-same-window.json"), res = await play(fx), holdFrom = fx.runs.find((r) => r.ll.status === "Hold").at;
    common(fx, res, holdFrom); quietWindow(fx, res, holdFrom); await keyControl(fx, res); const seq = after(res.sent, holdFrom);
    check(!res.all.some((r) => /Launch time confirmed/.test(r.title || "") && r.verdict === "sent" && Date.parse(r.run) >= Date.parse(holdFrom)), `[d/${fx.name}] the hold clears on the same T-0: "✅ Launch time confirmed" does NOT fire (got ${show(after(res.sent, holdFrom).filter((r) => /Launch time confirmed/.test(r.title || "")))})`);
    check(seq.length === 1 && isHold(seq[0]), `[d/${fx.name}] hold clears (Go, same T-0, no new time): nothing after the hold push (got ${show(seq)})`); }
  { const fx = J("hold-flap-same-key.json"), res = await play(fx);
    check(res.sent.filter(isHold).length === 1, `[d/${fx.name}] Hold → Go → Hold on the same T-0: one hold push for ${fx.key} (got ${show(res.sent.filter(isHold))})`);
    const from = fx.runs.find((r) => r.ll.status === "Hold").at; check(after(res.sent, from).filter((r) => !isHold(r)).length === 0, `[d/${fx.name}] nothing else sent while the hold flaps (got ${show(after(res.sent, from))})`); }
  { const fx = J("hold-rerun-same-key.json"), res = await play(fx);
    check(res.sent.filter(isHold).length === 1, `[d/${fx.name}] the hold run re-run with the same saved state: no second hold push for ${fx.key} (got ${show(res.sent.filter(isHold))})`);
    check(after(res.sent, fx.rerun).length === 1 && isHold(after(res.sent, fx.rerun)[0] || {}), `[d/${fx.name}] from the hold run on (re-run and repeat runs included): exactly one push, the hold push (got ${show(after(res.sent, fx.rerun))})`); }
  { const fx = J("hold-unsampled.json"), res = await play(fx);
    check(res.sent.length === 0 && res.stubSends === 0, `[d/${fx.name}] hold and clear inside one checker window (${(fx.hold_between || []).join(" – ")}, never sampled): ZERO pushes (got ${res.stubSends} send() calls: ${show(res.sent)})`);
    check(!res.all.some(isHold), `[d/${fx.name}] no hold push is even attempted for a hold never sampled (got ${show(res.all.filter(isHold))})`); }
  await protoSims();
  check(side.fcm === 0 && side.fetch === 0 && side.git === 0 && side.cp === 0 && side.write === 0, `zero real side effects (FCM ${side.fcm}, fetch ${side.fetch}, git ${side.git}, child_process ${side.cp}, fs writes ${side.write})${blocked.length ? " " + JSON.stringify(blocked.slice(0, 5)) : ""}`);
  console.log(fail ? `❌ HOLD_ANNOUNCE_NEXT: ${fail} of ${pass + fail} failed` : `✅ HOLD_ANNOUNCE_NEXT: all ${pass} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(`❌ HOLD_ANNOUNCE_NEXT: harness error ${e && e.stack}`); process.exit(1); });
