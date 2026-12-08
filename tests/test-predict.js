// Prediction layer P1–P6 + guardrails G1–G7 (SPEC section 5, 8 Dec 2026). Frozen: the 10:05 UK road.json + the 12:57 registry + the day's posts.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
globalThis.RoadRules = require("../scripts/road-rules.js");
const RR = require("../scripts/review-rules.js"), P = require("../scripts/predict-seq.js");
const { appFns } = require("../scripts/app-fns-test-helper.js");
const F = path.join(__dirname, "fixtures"), ROOT = path.join(__dirname, "..");
const J = (...p) => JSON.parse(fs.readFileSync(path.join(F, ...p), "utf8"));
const fresh = () => { const road = J("prep-moves", "road.json"); RR.applyToRoad(road, { sources: J("prep-moves", "review-sources.json").sources, extraFeedItems: [], log: () => {} }); return road; };
const sources = J("predict", "review-sources.json").sources, regFix = () => J("registry-backfill", "vehicles.json");
const NOW = Date.parse("2026-12-08T13:30:00Z");
const ev = (o) => P.evaluate({ road: fresh(), reg: regFix(), sources, log: [], seq: P.buildSequence(regFix()), now: NOW, mode: "quiet", ...o });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
// P1 sequence knowledge
const seq = P.buildSequence(regFix());
ok(seq.gaps["booster:engines_installed>static_fire"] && seq.gaps["ship:static_fire>rollback"] && seq.gaps["ship:static_fire>rollback"].days >= 1, "P1: sequence gaps exist (seed from the tracker's own history until enough pairs)");
ok(P.CHAINS.florida_booster[0] === "shipped" && P.CHAINS.florida_booster.includes("tanking_tests"), "P1: the Florida booster chain follows SpaceX's stated plan");
// P2 + G4: B23 today → shown; confidence = 0.4 + ringwall 0.3 (+ doubt only from a trusted spotter)
const r = ev({}), b23 = r.predictions.find((p) => p.vehicle === "B23");
ok(b23 && b23.step === "static_fire" && b23.confidence >= 0.6, `B23 shown: ${JSON.stringify(b23 && [b23.step, b23.confidence])}`);
ok(b23 && b23.signals.some((s) => s.kind === "ringwall_or_mb_exit" && /2130240992095744105/.test(s.url)), "P2: the signal is the RGV ringwall post");
// G2: one per vehicle, next step only, 'likely' wording, no brackets
ok(r.predictions.filter((p) => p.vehicle === "B23").length === 1 && /\b(likely|expected)\b/.test(b23.text) && !/[()\[\]]/.test(b23.text) && !/unofficial|predicted/i.test(b23.text), `G2: ${b23 && b23.text}`);
ok(new Set(r.predictions.map((p) => p.vehicle)).size === r.predictions.length, "G2: never two lines for one vehicle");
// G5: no finer timing than 'in the coming days' without a dated source
ok(!/\b(mon|tues|wednes|thurs|fri|satur|sun)day\b|\btoday\b|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(b23.text), "G5: no weekday / date / 'today' without a dated source");
ok(/today/.test(P.wording("B23", "rollout", [{ kind: "road_delay", dated: true }])) && !/today/.test(P.wording("B23", "rollout", [{ kind: "road_delay", dated: false }])), "G5: 'today' only when a dated road-delay source gives the day");
// G5 (8 Dec): the arrival step has no attribution and no finer timing than 'in the coming days'
{ const w = P.wording("B24", "arrival", []);
  ok(w === "Arrival in Florida likely in the coming days.", `G5: arrival wording: ${w}`);
  ok(!/according to|SpaceX|within a week|[()\[\]]/i.test(w) && !/\b(?:today|tomorrow)\b|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(w), "G5: arrival has no attribution, no 'within a week', no date, no brackets");
  const b24 = r.predictions.find((p) => p.vehicle === "B24");
  ok(!b24 || (b24.step === "arrival" ? b24.text === w : true), "G5: the live B24 arrival line uses that wording"); }
// G4: never on history alone (S44 'static fire early January' has no fresh signal); S43 has none either
ok(!r.predictions.some((p) => p.vehicle === "S44") && !r.predictions.some((p) => p.vehicle === "S43"), "G4: S44 / S43 have no fresh signal → no prediction");
ok(ev({ sources: [] }).predictions.length === 0, "G4: with no fresh posts at all nothing is shown (history alone is never enough)");
ok(ev({ now: NOW + 5 * 86400000 }).predictions.length === 0, "G4: signals older than 48 h are not fresh");
// P3 wording
ok(b23.text === "Static fire likely in the coming days.", "P3: the line the SPEC names");
// P4 / G3 / P6: confirmation → gone the same run, logged as a hit
const shown = r.log.filter((e) => e.type === "shown");
ok(shown.length >= 1 && shown.every((e) => e.vehicle && e.step && e.confidence && e.shown_at && Array.isArray(e.signals)), "P6: a shown entry is logged with vehicle, step, time, confidence, signals");
const reg2 = regFix(); reg2.vehicles.B23 = reg2.vehicles.B23 || { id: "B23", events: [] };
reg2.vehicles.B23.events = [...(reg2.vehicles.B23.events || []), { id: "x", key: "B23|static_fire", vehicle: "B23", type: "static_fire", milestone: true, at: "2026-12-08T20:00:00.000Z", date: "8 Dec", text: "Booster 23 completed a static fire." }];
const conf = P.evaluate({ road: fresh(), reg: reg2, sources, log: shown, seq, now: Date.parse("2026-12-08T21:00:00Z"), mode: "quiet" });
ok(!conf.predictions.some((p) => p.vehicle === "B23" && p.step === "static_fire"), "G3/P4: confirmed → the prediction is gone in the same run");
ok(conf.log.some((e) => e.type === "outcome" && e.outcome === "hit" && e.vehicle === "B23" && e.lag_h > 0), "P6: logged as a hit with its lag");
const exp = P.evaluate({ road: fresh(), reg: regFix(), sources: [], log: shown, seq, now: NOW + 3 * 86400000, mode: "quiet" });
ok(!exp.predictions.some((p) => p.vehicle === "B23") && exp.log.some((e) => e.outcome === "expired" && e.vehicle === "B23"), "G3: three days later with no confirmation → gone, logged expired");
// G6: auto-hide a step type below 75% over its last 10 (needs ≥ 4 resolved)
const seed = (hits, n) => Array.from({ length: n }, (_, i) => [{ type: "shown", id: `s${i}`, vehicle: "B22", step: "static_fire", shown_at: "2026-11-01T00:00:00Z" }, { type: "outcome", id: `s${i}`, outcome: i < hits ? "hit" : "miss" }]).flat();
ok(!ev({ log: seed(2, 4) }).predictions.some((p) => p.step === "static_fire"), "G6: 2 of 4 → static fire predictions hidden");
ok(ev({ log: seed(4, 4) }).predictions.some((p) => p.step === "static_fire"), "G6: 4 of 4 → shown");
ok(ev({ log: seed(1, 3) }).predictions.some((p) => p.step === "static_fire"), "G6: fewer than 4 resolved → not hidden yet");
ok(P.hitRates(seed(3, 4)).static_fire.rate === 0.75, "P6: hit rate over the last resolved predictions");
// G7: quiet mode by default, off means nothing at all
ok(ev({ mode: "off" }).predictions.length === 0 && ev({ mode: "off" }).log.length === 0, "G7: PREDICT_MODE=off shows and logs nothing");
ok(String(process.env.PREDICT_MODE || "quiet") === "quiet" && P.MODE() === "quiet", "G7: the default mode is quiet");
// G1: cards only. Run the hook in a temp copy: notifications, vehicles and milestones are byte-identical with and without a prediction
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pr-")); fs.mkdirSync(path.join(tmp, "data"));
const road = fresh(), reg = regFix(), notif = JSON.stringify(J("b23-gate-flight", "notifications.json")), vjson = JSON.stringify(reg);
fs.writeFileSync(path.join(tmp, "notifications.json"), notif); fs.writeFileSync(path.join(tmp, "data", "vehicles.json"), vjson); fs.writeFileSync(path.join(tmp, "data", "review-sources.json"), JSON.stringify({ sources }));
const ms0 = JSON.stringify(road.milestones || null), fl0 = JSON.stringify(require("../scripts/flightlog.js").boxes ? require("../scripts/flightlog.js").boxes(road) : null);
const app = P.apply(road, { root: tmp, reg, sources, now: NOW });
ok(app.predictions.length >= 1 && (road.predictions || []).length >= 1, "G1 setup: a prediction is on the road data");
ok(fs.readFileSync(path.join(tmp, "notifications.json"), "utf8") === notif && fs.readFileSync(path.join(tmp, "data", "vehicles.json"), "utf8") === vjson && JSON.stringify(reg) === vjson, "G1: notifications.json and vehicles.json are byte-identical");
ok(JSON.stringify(road.milestones || null) === ms0 && JSON.stringify(require("../scripts/flightlog.js").boxes ? require("../scripts/flightlog.js").boxes(road) : null) === fl0, "G1: milestones and the Flight Log boxes are unchanged");
for (const f of ["push-sync.js", "push-gate.js", "push-policy.js", "likely-claim.js", "statements.js"]) ok(!/predict-seq|road\.predictions/.test(fs.readFileSync(path.join(ROOT, "scripts", f), "utf8")), `G1: scripts/${f} never reads a prediction`);
ok(JSON.parse(fs.readFileSync(path.join(tmp, "data", "predict-log.json"), "utf8")).entries.length >= 1 && fs.existsSync(path.join(tmp, "data", "sequence.json")), "P6: the log and sequence.json are written");
const again = P.apply(road, { root: tmp, reg, sources, now: NOW + 15 * 60000 });
ok(JSON.parse(fs.readFileSync(path.join(tmp, "data", "predict-log.json"), "utf8")).entries.filter((e) => e.type === "shown" && e.vehicle === "B23").length === 1, "P6: run twice → the same prediction is logged once (append-only, idempotent)");
// the card: one 'Likely' line under the lead; replaced when confirmed; never on a Complete card
appFns(["rtfRows"], (A) => {
  const cards = (rd) => { const o = {}; let on = false; for (const x of A.rtfRows(rd).rows) { if (x.section) { on = x.section.n === rd.flight; continue; } if (on && x.post) o[x.post.id] = x.post; } return o; };
  const withP = cards(road), noP = cards(fresh());
  ok(withP["rtf-static-B23"] && withP["rtf-static-B23"].h.likely === "Static fire likely in the coming days.", `card: B23 Static shows the Likely line (${withP["rtf-static-B23"] && withP["rtf-static-B23"].h.likely})`);
  ok(!noP["rtf-static-B23"].h.likely, "card: without a prediction there is no Likely line");
  ok((withP["rtf-static-B23"].h.card_text || withP["rtf-static-B23"].h.text) === (noP["rtf-static-B23"].h.card_text || noP["rtf-static-B23"].h.text), "card: the lead text is untouched by the prediction");
  ok(Object.values(withP).filter((p) => p.h.likely).every((p) => !p.done), "card: never on a Complete card");
  const src = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  ok(/post-likely-pill">Likely</.test(src), "card: the pill reads 'Likely'");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
});
