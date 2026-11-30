/* PREVIEW (full-app) hand-off follow-up (Tusk / Scripto, 30 Nov), every flight N -> N+1. No network, nothing sent or written.
   node scripts/test-handoff-review.js   (ROOT_DIR=<full-app dir> runs it against another tree's app.js, handover.js and sim/, e.g. 6e947b7)
   R  roll() keeps road.review's shape for N+1: same categories and status pills, every status not-done, the review block
      carried with none of flight N's text / dates / vehicles / photos; review data the checker wrote for N+1 replaces it.
      Exact structure: 8 pills (cryo x3, raptor x2, static x1, pad x2), the same box + Ship / Booster slots as before the roll.
   D  not-done ruling: only an item about an N+1 vehicle (Ship 44 / Booster 24) may mark an N+1 box done; a flight N vehicle
      item (Ship 43 / Booster 23), even filed under flight N+1, never does.
   T  bare ?sim=after-handoff / -partial / -failure (no t=): SIM_NOW has a time for each, past the 2 h grace, card on N+1.
   W  result sentence (Tusk / Scripto 30 Nov, every flight): "while" only joins two different outcomes; the same outcome for
      both vehicles merges ("Booster 23 and Ship 43 were both lost."), for any outcome, not only a loss.
   S  every after-handoff sim fixture loads on its own (?sim=<name>: its own road.json + vehicles.json + ll2.json) and its
      result lines match its Launch Library outcome: no "caught" / success wording on a Partial or Failure card or hero. */
const fs = require("fs"), path = require("path");
const ROOT = process.env.ROOT_DIR ? path.resolve(process.env.ROOT_DIR) : path.join(__dirname, "..");
const H = require(path.join(process.env.ROOT_DIR ? path.resolve(process.env.ROOT_DIR) : path.join(__dirname, ".."), "scripts", "handover.js")), FL = require("./flightlog.js");
const APP = path.join(ROOT, "app.js");
let pass = 0, fail = 0; const check = (ok, name) => { if (ok) { pass++; console.log(`✅ ${name}`); } else { fail++; console.log(`❌ ${name}`); } };
const SIMDIR = path.join(ROOT, "tests", "fixtures", "flight-day-sim"); // prod port: fixtures live under tests/, never under sim/ (no ?sim on prod)
const J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
function app(wantList) {
  const src = fs.readFileSync(APP, "utf8").replace(/^const nowMs = .*$/m, "const nowMs = () => globalThis.__SIM_NOW;");
  const lines = src.split("\n"), starts = [];
  lines.forEach((l, i) => { const m = l.match(/^(?:async\s+)?(?:const|let|function)\s+([A-Za-z_$][\w$]*)/); if (m) starts.push({ name: m[1], i }); });
  const decl = (name) => { const k = starts.findIndex((s) => s.name === name); if (k < 0) return null;
    let end = lines.length; for (let j = starts[k].i + 1; j < lines.length; j++) if (/^(?:\S)/.test(lines[j]) && !/^[}\])]/.test(lines[j])) { end = j; break; }
    return lines.slice(starts[k].i, end).join("\n"); };
  const names = new Set(starts.map((x) => x.name));
  const want = wantList.filter((n) => names.has(n));
  const have = new Set(), parts = [];
  const add = (n) => { if (have.has(n)) return true; const d = decl(n); if (!d) return false; have.add(n); parts.unshift(d); return true; };
  want.forEach(add);
  for (let k = 0; k < parts.length; k++) for (const w of new Set(parts[k].match(/[A-Za-z_$][\w$]*/g) || [])) { if (!names.has(w) || have.has(w)) continue; const d = decl(w); if (!d || /className=|<\/[a-z]|^\s*<[A-Za-z]/m.test(d)) continue; have.add(w); parts.unshift(d); k = -1; break; }
  const window = { RoadPick: require("./road-pick.js"), RoadFlightLog: FL, RoadHandover: H, RoadCleanup: require("./cleanup.js"), addEventListener() {}, dispatchEvent() {}, location: { search: "" } };
  const React = { createElement() { return null; } }, document = {}, localStorage = { getItem() { return null; }, setItem() {} };
  const ret = `return { ${want.join(", ")}, lastLogged: () => LAST_LOGGED_N };`;
  for (let tries = 0; tries < 400; tries++) {
    try { return new Function("window", "React", "document", "localStorage", `${parts.join("\n")}\n${ret}`)(window, React, document, localStorage); }
    catch (e) { const m = String(e.message).match(/^(\w+) is not defined/) || String(e.message).match(/Cannot access '(\w+)' before initialization/);
      if (!m) throw e;
      if (/before initialization/.test(e.message)) { const i = parts.findIndex((p) => new RegExp(`^(?:const|let|function)\\s+${m[1]}\\b`).test(p)); const [p] = parts.splice(i, 1); parts.unshift(p); continue; }
      if (!add(m[1])) throw new Error(`no top-level ${m[1]} in app.js`); }
  }
  throw new Error("could not load app.js functions");
}

const ex = (p) => fs.existsSync(p), SIM_NOW_STR = (x) => (x ? JSON.stringify(x) : "missing");
const base = J(path.join(SIMDIR, "after-handoff", "road.json")), N = base.flight, NEXT = N + 1;
const oldV = (base.vehicles || []).map((v) => String(v).toUpperCase());
const names = (v) => [v, /^B/.test(v) ? `Booster ${v.slice(1)}` : `Ship ${v.slice(1)}`];
const BAD = new RegExp(`\\b(Flight ${N}|F${N}|${oldV.flatMap(names).join("|")})\\b`);
console.log(`tree: ${ROOT}; Flight ${N} → ${NEXT}; forbidden in Flight ${NEXT}'s upcoming pills: ${BAD}`);
const A = app(["heroAfterHandoff", "flightFromLL2", "placeholderFlight", "roadForHero", "heroMissionLines", "FLIGHTS", "LAST_LOGGED_N", "fleetRoad", "ROAD_STATUS_TEXT"]);
const STATUS_PILLS = (r) => (r.categories || []).map((c) => c.id);
for (const [variant, abbrev] of [["after-handoff", "Success"], ["after-handoff-partial", "Partial Failure"], ["after-handoff-failure", "Failure"]]) {
  const tag = `[R ${abbrev}]`, dir = path.join(SIMDIR, variant);
  const road = ex(path.join(dir, "road.json")) ? J(path.join(dir, "road.json")) : base;
  const before = road.review, rolled = H.roll(JSON.parse(JSON.stringify(road)), N);
  check(rolled && rolled.flight === NEXT && !!rolled.review && typeof rolled.review === "object", `${tag} Flight ${NEXT}'s Road keeps a review block (got ${rolled && rolled.review ? Object.keys(rolled.review).join(",") : "none"})`);
  check(JSON.stringify(STATUS_PILLS(rolled)) === JSON.stringify(STATUS_PILLS(road)), `${tag} same categories / status pills as before the roll (${STATUS_PILLS(road).length}: ${STATUS_PILLS(road).join(" ")} → ${STATUS_PILLS(rolled).join(" ")})`);
  check((rolled.categories || []).every((c) => c.status === "none"), `${tag} every status not-done after the roll (${(rolled.categories || []).map((c) => c.id + ":" + c.status).join(" ")})`);
  const rv = rolled.review || {}, txt = JSON.stringify({ pills: rv.pills || [], beats: rv.beats || [] });
  check(!!before && Object.keys(before).filter((k) => typeof before[k] !== "object").every((k) => rv[k] === before[k]), `${tag} review settings carried (${Object.keys(before || {}).filter((k) => typeof before[k] !== "object").join(", ")})`);
  check(!BAD.test(txt) && !/images\//.test(txt) && !/\b\d{1,2}(?:–\d{1,2})? (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\b20\d\d-\d\d/.test(txt) && (rv.pills || []).every((p) => Number(p.flight) > N), `${tag} zero Flight ${N} / ${oldV.join("/")} strings, dates or photos in Flight ${NEXT}'s upcoming pills (${(rv.pills || []).length} pills, ${(rv.beats || []).length} beats carried)`);
  const cnt = (ps) => { const o = {}; for (const p of ps) o[p.box] = (o[p.box] || 0) + 1; return o; }, slot = (p) => (/^(B\d+|Booster\b)/.test(p.vehicleId || p.vehicle) ? "booster" : /^(S\d+|Ship\b)/.test(p.vehicleId || p.vehicle) ? "ship" : "other");
  const was = ((before && before.pills) || []).filter((p) => Number(p.flight) === N), got = rv.pills || [];
  const WANT = { cryo: 3, raptor: 2, static: 1, pad: 2 }, gc = cnt(got);
  check(got.length === 8 && Object.keys(WANT).every((k) => gc[k] === WANT[k]) && Object.keys(gc).length === 4, `${tag} exactly 8 pills after the roll: cryo x3, raptor x2, static x1, pad x2 (got ${got.length}: ${JSON.stringify(gc)})`);
  const sig = (ps) => ps.map((p) => p.box + ":" + slot(p)).sort().join(" ");
  check(was.length === 8 && sig(got) === sig(was), `${tag} same box + vehicle slots as road.review before the roll (${sig(was)} → ${sig(got)})`);
  check(got.every((p) => p.label === "Not yet" && !p.url && !p.sources && !p.beatId), `${tag} every carried pill is not-done ("Not yet"), with no link, source or beat of flight ${N}`);
  // as the app shows it: registry vehicles fold in and name the slots
  globalThis.__SIM_NOW = Date.parse("2026-12-01T14:30:00Z");
  const fleet = J(path.join(ex(path.join(dir, "vehicles.json")) ? dir : path.join(SIMDIR, "after-handoff"), "vehicles.json"));
  const shown = A.fleetRoad ? A.fleetRoad(H.roll(JSON.parse(JSON.stringify(road)), N), fleet, NEXT) : null; if (shown && H.fillSlots) H.fillSlots(H.syncStatuses(shown));
  const names2 = shown ? [...new Set(((shown.review || {}).pills || []).map((p) => p.vehicle))].sort() : [];
  check(!!shown && JSON.stringify(names2) === JSON.stringify(["Booster 24", "Pad 2", "Ship 44"]), `${tag} with the registry the slots read Flight ${NEXT}'s own vehicles (${names2.join(", ")})`);
  const bx = shown ? FL.boxes(shown) : {}, doneBy = (shown ? shown.categories : []).filter((c) => c.status === "done").map((c) => [c.id, ((bx[c.id] && bx[c.id].cards) || []).map((k) => k.vehicle)]);
  check(!!shown && doneBy.every(([, vs]) => vs.length && vs.every((v) => !oldV.includes(String(v).toUpperCase()))), `${tag} as shown: any done box is done only from Flight ${NEXT} vehicles, none from ${oldV.join("/")} (${shown ? shown.categories.map((c) => c.id + ":" + c.status).join(" ") : "-"}; done from ${JSON.stringify(doneBy)})`);
}
{ // D: not-done ruling, both directions
  const item = (hw, name) => ({ id: `t-${hw}-cryo`, date: "20 Dec", at: "2026-12-20T12:00:00.000Z", text: `${name} completed a cryo proof test at Massey's.`, x_text: `${name} completed a cryo proof test at Massey's.`, src: "@NASASpaceflight", source: "NASASpaceflight", url: `https://x.com/NASASpaceflight/status/9${hw.slice(1)}0000`, trust: "trusted", flight: NEXT, stage: "cryo", hardware: hw, milestone: { hardware: hw, event: "cryo", phase: "completed" }, complete: true });
  const withItems = (a, b) => { const r = JSON.parse(JSON.stringify(base)); r.categories.find((c) => c.id === "cryo").history.unshift(item(...a), item(...b)); return r; };
  const yes = H.roll(withItems(["S44", "Ship 44"], ["B24", "Booster 24"]), N), no = H.roll(withItems(["S43", "Ship 43"], ["B23", "Booster 23"]), N);
  const st = (r) => r.categories.find((c) => c.id === "cryo").status;
  check(st(yes) === "done", `[D] Ship 44 + Booster 24 cryo items (N+1 vehicles) may mark Flight ${NEXT}'s cryo done (got ${st(yes)})`);
  check(st(no) === "none" && !JSON.stringify(no.categories).match(/Ship 43|Booster 23/), `[D] Ship 43 + Booster 23 cryo items (flight ${N} vehicles, even filed under Flight ${NEXT}) never mark it done or reach it (got ${st(no)})`);
}
if (false) { // T: bare sim URLs (no t=) — prod port: preview-only (?sim SIM_NOW entries are not ported)
  const src = fs.readFileSync(APP, "utf8"), m = src.match(/const SIM_NOW = (\{[\s\S]*?\});/);
  let SN = {}; try { SN = m ? new Function(`return ${m[1]}`)() : {}; } catch (e) { SN = {}; }
  const l = J(path.join(SIMDIR, "after-handoff", "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N);
  for (const v of ["after-handoff", "after-handoff-partial", "after-handoff-failure"]) {
    const t = Date.parse(SN[v] || ""), r = ex(path.join(SIMDIR, v, "road.json")) ? J(path.join(SIMDIR, v, "road.json")) : base, T0 = Date.parse(r.mission_alerts.liftoff_actual || l.net);
    let n = null; if (Number.isFinite(t)) { const E = app(["heroAfterHandoff", "flightFromLL2", "placeholderFlight"]); globalThis.__SIM_NOW = t; const ll = J(path.join(SIMDIR, v, "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N); n = E.heroAfterHandoff(E.flightFromLL2(ll), r, t).n; }
    check(Number.isFinite(t) && t - T0 >= H.GRACE_MS && n === NEXT, `[T] bare ?sim=${v}: SIM_NOW ${SIM_NOW_STR(SN[v])}, ${Number.isFinite(t) ? Math.round((t - T0) / 60000) + " min after liftoff" : "no time (the app throws)"}, card Flight ${n}`);
  }
}
{ // the checker's own N+1 review data wins over the carried-over structure
  const road = JSON.parse(JSON.stringify(base)), own = { box: "cryo", vehicle: "Ship 44", vehicleId: "S44", flight: NEXT, id: "pill-S44-cryo-test", label: "Round 1 · test", text: "Ship 44 completed a cryo proof test." };
  road.review = { ...(road.review || {}), pills: [...((road.review || {}).pills || []), own] };
  const rolled = H.roll(road, N);
  const rp = (rolled.review && rolled.review.pills) || [], cryoP = rp.filter((p) => p.box === "cryo"), restP = rp.filter((p) => p.box !== "cryo");
  check(cryoP.length === 1 && cryoP[0].id === own.id && restP.length === 5 && restP.every((p) => p.carried), `[R checker N+1] the checker's own Flight ${NEXT} cryo pill replaces the carried cryo slots; other boxes keep their slots (cryo ${cryoP.map((p) => p.id).join(", ")}; others ${restP.length} carried)`);
  const ckr = { ...JSON.parse(JSON.stringify(base)), flight: NEXT, vehicles: ["B24", "S44"], review: { generated: true, pills: [own], beats: [] } };
  check(H.roll(ckr, N) === ckr, `[R checker N+1] a road.json the checker rolled itself (flight ${NEXT}, its own review) is used as is`);
}
{ // 2 h grace unchanged: before T-0 + 2 h the card stays on Flight N, after it moves to N+1
  const l = J(path.join(SIMDIR, "after-handoff", "ll2.json")).results.find((x) => / Flight \d+/.test(x.name) && Number(x.name.match(/Flight (\d+)/)[1]) === N);
  const T0 = Date.parse(base.mission_alerts.liftoff_actual || l.net);
  const B = app(["heroAfterHandoff", "flightFromLL2", "placeholderFlight"]); globalThis.__SIM_NOW = T0 + H.GRACE_MS - 60000;
  const h1 = B.heroAfterHandoff(B.flightFromLL2(l), base, T0 + H.GRACE_MS - 60000);
  const C = app(["heroAfterHandoff", "flightFromLL2", "placeholderFlight"]); globalThis.__SIM_NOW = T0 + H.GRACE_MS + 60000;
  const h2 = C.heroAfterHandoff(C.flightFromLL2(l), base, T0 + H.GRACE_MS + 60000);
  check(h1.n === N && h2.n === NEXT, `[grace] T+1h59 card Flight ${h1.n}; T+2h01 card Flight ${h2.n}`);
}
// S: self-consistent fixtures
const WIN = /\b(caught|catch(?:es)?|succeed(?:s|ed)?|success(?:ful(?:ly)?)?|nominal|landed (?:safely|on target))\b/i;
for (const [variant, abbrev, outcome] of [["after-handoff-partial", "Partial Failure", "partial"], ["after-handoff-failure", "Failure", "failure"]]) {
  const tag = `[S ${variant}]`, dir = path.join(SIMDIR, variant);
  const has = ["road.json", "vehicles.json", "ll2.json"].filter((f) => ex(path.join(dir, f)));
  check(has.length === 3, `${tag} loads on its own via bare ?sim=${variant}: road.json, vehicles.json, ll2.json (has ${has.join(", ") || "none"})`);
  const road = has.includes("road.json") ? J(path.join(dir, "road.json")) : null;
  check(!!road && road.flight === N && Array.isArray(road.categories) && road.categories.length === 6, `${tag} its road.json has Flight ${N}'s Road data (${road ? road.categories.length + " categories" : "missing"})`);
  const l = J(path.join(dir, "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N);
  check(l && l.status.abbrev === abbrev, `${tag} its Launch Library result is ${abbrev}`);
  const r = road || base, T0 = Date.parse(r.mission_alerts.liftoff_actual || l.net);
  const D = app(["heroAfterHandoff", "flightFromLL2", "placeholderFlight", "heroMissionLines", "FLIGHTS", "LAST_LOGGED_N"]);
  const inFlight = { ...D.flightFromLL2(l), status: "inflight", outcome: null }, tIn = T0 + 30 * 60000; globalThis.__SIM_NOW = tIn;
  const heroLine = (D.heroMissionLines(r, N, D.flightFromLL2(l), T0 + 60 * 60000) || [])[0] || "";
  check(!!heroLine && !WIN.test(heroLine), `${tag} hero result line fits ${abbrev}, no success wording: "${heroLine}"`);
  const now = T0 + H.GRACE_MS + 30 * 60000; globalThis.__SIM_NOW = now;
  D.heroAfterHandoff(D.flightFromLL2(l), r, now);
  const f = D.FLIGHTS.find((x) => x.n === N);
  const story = f ? f.story : "", head = f ? f.headline : "";
  check(!!f && f.outcome === outcome && !!story && !WIN.test(story), `${tag} Flight Log card story fits ${abbrev}: "${story}"`);
  check(!!f && !/\bcaught\b/i.test(head) && !(outcome === "failure" ? WIN : /(?<!partly )\bsucceeds\b|\bsuccess\b/i).test(head), `${tag} Flight Log card headline fits ${abbrev}: "${head}"`);
  check(!/\breleased\b/i.test(JSON.stringify(r.mission_updates || {})), `${tag} satellites "deployed", never "released"`);
}
{ // W: one sentence per outcome pair
  const W = app(["composeHeroParagraph", "heroMissionLines", "flightFromLL2"]);
  const o = (stage, name, clause) => ({ stage, kind: "result", name, clause, line: `${name} ${clause}.` });
  const para = (b, sh, extra) => (W.composeHeroParagraph ? W.composeHeroParagraph([o("booster", ...b), o("ship", ...sh), ...(extra || [])], base) : "");
  const cases = [
    ["both lost", ["Booster 23", "was lost"], ["Ship 43", "was lost"], (t) => !/\bwhile\b/.test(t) && /\bboth lost\b/.test(t) && t === "Booster 23 and Ship 43 were both lost."],
    ["both lost (any flight)", ["Booster 31", "was lost"], ["Ship 51", "was lost."], (t) => t === "Booster 31 and Ship 51 were both lost."],
    ["both caught (non-loss pair merges)", ["Booster 24", "was caught by the tower"], ["Ship 44", "was caught by the tower"], (t) => t === "Booster 24 and Ship 44 were both caught by the tower."],
    ["both splashed down (non-loss pair merges)", ["Booster 24", "splashed down in the Gulf"], ["Ship 44", "splashed down in the Gulf"], (t) => t === "Booster 24 and Ship 44 both splashed down in the Gulf."],
    ["mixed: lost / splashed down keeps while", ["Booster 23", "was lost"], ["Ship 43", "splashed down in the Indian Ocean"], (t) => t === "Booster 23 was lost, while Ship 43 splashed down in the Indian Ocean."],
    ["mixed: caught / lost keeps while", ["Booster 23", "was caught by the tower"], ["Ship 43", "was lost"], (t) => /\bwhile\b/.test(t) && !/\bboth\b/.test(t)],
  ];
  for (const [name, b, sh, ok] of cases) { const t = para(b, sh); check(!!t && ok(t), `[W] ${name}: "${t}"`); }
  // the failure fixture as the app writes it
  const dir = path.join(SIMDIR, "after-handoff-failure");
  if (ex(path.join(dir, "road.json"))) { const r = J(path.join(dir, "road.json")), l = J(path.join(dir, "ll2.json")).results.find((x) => Number((x.name.match(/Flight (\d+)/) || [])[1]) === N);
    const T0 = Date.parse(r.mission_alerts.liftoff_actual || l.net); globalThis.__SIM_NOW = T0 + 3600000;
    const line = (W.heroMissionLines(r, N, W.flightFromLL2(l), T0 + 3600000) || [])[0] || "";
    check(!/\bwhile\b/.test(line) && /\bboth lost\b/.test(line), `[W] after-handoff-failure story: no "while", "both lost": "${line}"`); }
  else check(false, `[W] after-handoff-failure story: no road.json`);
}
console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
process.exit(fail ? 1 : 0);
