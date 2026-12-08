"use strict";
/* Prediction layer (SPEC section 5, Batch B, 8 Dec 2026). CARDS ONLY: a prediction never pushes, never enters the Flight Log, vehicle history, vehicles.json events or
   milestones, and never counts toward a Complete pill (G1). It reads only posts the checker has already read: no new X reads, no schedule change.
   PREDICT_MODE=quiet (default): cards + data/predict-log.json, no mention anywhere else. PREDICT_MODE=off: nothing.
   P1 sequence knowledge → data/sequence.json · P2 signals + confidence · P3 wording · P4 replacement · P6 accuracy log. Guardrails G1–G7 are tested in tests/test-predict.js. */
const fs = require("fs"), path = require("path");
const DAY = 86400000;
// P1: chains (what happens, in order) and the seed gaps from the tracker's own history (days; overridden by real medians once enough pairs exist)
const CHAINS = {
  booster: ["cryo_done", "engines_installed", "static_fire", "rollback", "stacked"],
  ship: ["cryo_done", "engines_installed", "static_fire", "rollback", "rollout", "stacked"],
  florida_booster: ["shipped", "arrival", "tanking_tests", "engines_installed", "static_fire"],
};
const SEED_GAP_DAYS = { "booster:cryo_done>engines_installed": 35, "booster:engines_installed>static_fire": 1, "booster:static_fire>rollback": 1, "booster:rollback>stacked": 15, "ship:cryo_done>engines_installed": 20, "ship:engines_installed>static_fire": 1, "ship:static_fire>rollback": 2, "ship:rollback>rollout": 14, "florida_booster:shipped>arrival": 7 };
const STEP_LABEL = { static_fire: "static fire", rollback: "rollback", stacked: "stacking", rollout: "rollout to the pad", arrival: "arrival in Florida", engines_installed: "engine installation", tanking_tests: "tanking tests", cryo_done: "cryo testing" };
const MIN_CONF = 0.6, EXPIRE_FACTOR = 1, HIT_FACTOR = 2, HITRATE_MIN = 0.75, HITRATE_WINDOW = 10, HITRATE_NEED = 4;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const kindOf = (v) => (String(v)[0] === "B" ? "booster" : "ship");
const nameOf = (v) => `${kindOf(v) === "booster" ? "Booster" : "Ship"} ${String(v).slice(1)}`;
// P1: medians from the registry's milestone events (backfill included), per chain pair; at least 3 pairs, else the seed
function buildSequence(reg, { now = Date.now() } = {}) {
  const gaps = {};
  for (const v of Object.values((reg && reg.vehicles) || {})) {
    const k = kindOf(v.id), ev = (v.events || []).filter((e) => e.milestone && Number.isFinite(Date.parse(e.at)));
    const at = (t) => { const x = ev.filter((e) => e.type === t).map((e) => Date.parse(e.at)).sort((a, b) => a - b)[0]; return x; };
    const ch = CHAINS[k];
    for (let i = 0; i < ch.length - 1; i++) { const a = at(ch[i]), b = at(ch[i + 1]); if (a != null && b != null && b >= a) (gaps[`${k}:${ch[i]}>${ch[i + 1]}`] = gaps[`${k}:${ch[i]}>${ch[i + 1]}`] || []).push((b - a) / DAY); }
  }
  const out = {};
  for (const key of new Set([...Object.keys(SEED_GAP_DAYS), ...Object.keys(gaps)])) { const m = gaps[key] && gaps[key].length >= 3 ? median(gaps[key]) : null; out[key] = { days: m != null ? Math.round(m * 10) / 10 : SEED_GAP_DAYS[key], n: (gaps[key] || []).length, from: m != null ? "tracker history" : "seed (tracker's own F15/F16 history)" }; }
  return { updated: new Date(now).toISOString(), chains: CHAINS, gaps: out };
}
// the vehicle's observed steps with their times (registry milestones, the implied Raptors from road.json's review layer, road rows that show a completed static fire or a
// rollback). A step only counts when it happened AFTER the steps before it in the chain (an October pad test never makes a December ship "already stacked").
const ROLLBACK_RE = /\broll(?:ed|ing)? back\b|\bheads? back to (?:the )?(?:production|mega ?bay|mb)\b|\breturned to (?:the )?(?:production site|mega ?bay|mb)\b|\bback (?:at|to|inside) (?:the )?(?:production site|mega ?bay)\b/i;
const SF_DONE_RE = /\bstatic fire\b[^.]*\b(?:completed|fired)|fired all|completed (?:its|a) (?:first )?(?:single|full)/i;
function observedAt(v, reg, road) {
  const at = {}, put = (t, iso) => { const ms = Date.parse(iso); if (Number.isFinite(ms) && (at[t] == null || ms < at[t])) at[t] = ms; };
  for (const e of ((reg.vehicles || {})[v] || {}).events || []) if (e.milestone) put(e.type, e.at);
  for (const c of road.categories || []) for (const h of c.history || []) {
    if (!h || h.hardware !== v) continue;
    if (h.implied_by) put("engines_installed", h.at);
    if (c.id === "static" && SF_DONE_RE.test(String(h.text || ""))) put("static_fire", h.at);
  }
  const sf = at.static_fire;
  if (sf != null) for (const c of road.categories || []) for (const h of c.history || []) if (h && h.hardware === v && ROLLBACK_RE.test(String(h.text || "")) && Date.parse(h.at) >= sf) put("rollback", h.at);
  return at;
}
const observed = (v, reg, road) => new Set(Object.keys(observedAt(v, reg, road)));
function nextStep(v, reg, road) {
  const evs = ((reg.vehicles || {})[v] || {}).events || [];
  const k = evs.some((e) => e.type === "barge_loaded" || e.type === "shipping") ? "florida_booster" : kindOf(v);
  const at = observedAt(v, reg, road), ch = CHAINS[k];
  if (k === "florida_booster") return at.static_fire != null ? null : { kind: k, step: "arrival", prev: "shipped" };
  let last = -1, lastAt = -Infinity;
  for (let i = 0; i < ch.length; i++) if (at[ch[i]] != null && at[ch[i]] >= lastAt - 3 * 3600000) { last = i; lastAt = Math.max(lastAt, at[ch[i]]); }
  if (last < 1 || at.engines_installed == null) return null; // needs the Raptors in to know where it is
  return last + 1 < ch.length ? { kind: k, step: ch[last + 1], prev: ch[last] } : null;
}
// P2: fresh signals (≤ 48 h) from posts already read. weights as specced; a long-window TFR counts once.
const STEP_WORDS = { static_fire: /static fire|spin prime|\bSF\b/i, rollout: /roll(?:ed|ing)? (?:out )?(?:to|for)|rollout|\bpad\b/i, rollback: /roll(?:ed|ing)? back|back to (?:the )?production/i, stacked: /stack/i, arrival: /arriv|turn basin|florida|cape/i };
const TRUSTED_SPOTTER = /^@?(NASASpaceflight|LabPadre|RGVaerialphotos|TrackingTheSB|StarshipGazer|StarbaseSurfer|Blobifie|SpaceX|StarbaseInfos|VickiCocks15|Flight2Starship)$/i;
function signalsFor(v, sources, { now = Date.now(), step } = {}) {
  const nm = new RegExp(`\\b(?:${nameOf(v)}|${v})\\b`, "i"), sig = []; let tfr = false;
  for (const s of sources || []) {
    const t = String(s.text || ""), at = Date.parse(s.published_utc || s.at || ""); if (!Number.isFinite(at) || now - at > 48 * 3600000 || at > now + 3600000) continue;
    if (/\bstarbase this week\b|\bthis week at starbase\b|\bweek in review\b|\bweekly\b|\bround-?up\b|\brecap\b/i.test(t.slice(0, 200)) || t.length > 600) continue; // digests / recaps are not fresh signals
    const who = String(s.handle_or_outlet || s.handle || "").replace(/^@/, "");
    const named = nm.test(t), url = s.url || null;
    if (/\broad (?:delay|closure)s?\b[^.]{0,80}\b(?:production|starbase)\b[^.]{0,30}\b(?:pad|massey)/i.test(t) || /\bproduction\b[^.]{0,20}(?:→|->|to)\s*pad\b[^.]{0,60}\b(?:delay|closure)/i.test(t)) { sig.push({ kind: "road_delay", weight: 0.3, url, at: s.published_utc, dated: /\b\d{1,2}:\d{2}\b/.test(t) }); continue; }
    if (named && kindOf(v) === "booster" && (step === "static_fire" || step === "rollout") && /\btransport (?:ring ?wall|stand)\b|\bleft (?:mb|mega ?bay)\b|\bring yard\b/i.test(t)) { sig.push({ kind: "ringwall_or_mb_exit", weight: 0.3, url, at: s.published_utc }); continue; }
    if (named && TRUSTED_SPOTTER.test(who) && who.toLowerCase() === "spacex" && step && new RegExp(STEP_LABEL[step] || step, "i").test(t)) { sig.push({ kind: "official_post", weight: 0.4, url, at: s.published_utc }); continue; }
    if (named && TRUSTED_SPOTTER.test(who) && /\bahead of\b|\bin preparation for\b/i.test(t) && step && STEP_WORDS[step] && STEP_WORDS[step].test(t)) { sig.push({ kind: "spotter_ahead_of", weight: 0.2, url, at: s.published_utc }); continue; }
    if (/\b(?:marine|navigational|maritime) (?:notice|warning)\b|\bnotice to mariners\b/i.test(t) && (named || /barge|YTML|You['’]ll Thank Me Later/i.test(t))) { sig.push({ kind: "marine_notice", weight: 0.2, url, at: s.published_utc }); continue; }
    if (named && /\b(?:departing|departed|left) the port\b|\bbarge\b[^.]{0,40}\b(?:left|departed|en route)\b|\ben route to (?:the )?(?:cape|ksc|florida)\b/i.test(t) && TRUSTED_SPOTTER.test(who)) { sig.push({ kind: "marine_notice", weight: 0.2, url, at: s.published_utc }); continue; }
    if ((/\bTFRs?\b|\bNOTAMs?\b|temporary flight restriction/i.test(t)) && named && !tfr) { tfr = true; sig.push({ kind: "tfr", weight: 0.1, url, at: s.published_utc }); continue; }
    if (named && TRUSTED_SPOTTER.test(who) && /\b(?:broken|damaged|scrub(?:bed)?|not getting|idk if|delay(?:ed)?)\b/i.test(t) && /\b(?:static fire|SF|deluge|rollout|launch)\b/i.test(t) && step && ((STEP_WORDS[step] && STEP_WORDS[step].test(t)) || (/deluge/i.test(t) && (step === "static_fire" || step === "rollout")))) { sig.push({ kind: "doubt", weight: -0.2, url, at: s.published_utc }); continue; }
  }
  { const byKind = new Map(); for (const x of sig) { const p = byKind.get(x.kind); if (!p || String(x.at) > String(p.at)) byKind.set(x.kind, x); } sig.length = 0; sig.push(...byKind.values()); } // one signal per kind (the newest)
  // a road delay names the route, not the vehicle: it only counts for a vehicle that is visibly on its way (ringwall / left the Mega Bay)
  if (!sig.some((x) => x.kind === "ringwall_or_mb_exit")) return sig.filter((x) => x.kind !== "road_delay");
  return sig;
}
const confidence = (base, sig) => Math.max(0, Math.min(1, Math.round((base + sig.reduce((a, s) => a + s.weight, 0)) * 100) / 100));
// P3 / G5: wording. "likely" / "expected" only; no timing finer than "in the coming days" unless a dated source gives it (then "today" is allowed for a rollout).
function wording(v, step, sig) {
  const dated = sig.some((s) => s.kind === "road_delay" && s.dated);
  if (step === "static_fire") return dated ? `${nameOf(v)} is likely heading for a static fire.` : "Static fire likely in the coming days.";
  if (step === "rollout") return dated ? "Rollout to the pad expected today." : "Rollout to the pad likely in the coming days.";
  if (step === "arrival") return "Arrival in Florida likely in the coming days."; // no attribution and no finer timing: nothing dated is attached to this step (G5)
  if (step === "rollback") return `${nameOf(v)} is likely to roll back to the production site soon.`;
  return `${nameOf(v)}: ${STEP_LABEL[step] || step} likely next.`;
}
// P6: log is append-only: { type:"shown", id, vehicle, step, shown_at, confidence, signals[] } and { type:"outcome", id, outcome: hit|miss|expired, outcome_at, lag_h }
function hitRates(log) {
  const shown = new Map(); const out = {};
  for (const e of log || []) if (e.type === "shown") shown.set(e.id, e);
  const res = (log || []).filter((e) => e.type === "outcome" && shown.has(e.id));
  const byStep = {};
  for (const o of res) { const s = shown.get(o.id).step; (byStep[s] = byStep[s] || []).push(o); }
  for (const [step, arr] of Object.entries(byStep)) { const last = arr.slice(-HITRATE_WINDOW); const hits = last.filter((o) => o.outcome === "hit").length; out[step] = { hits, resolved: last.length, rate: Math.round((hits / last.length) * 100) / 100 }; }
  return out;
}
const stepHidden = (rates, step) => !!(rates[step] && rates[step].resolved >= HITRATE_NEED && rates[step].rate < HITRATE_MIN); // G6
const gapDays = (seq, kind, prev, step) => ((seq.gaps || {})[`${kind}:${prev}>${step}`] || {}).days || 1;
// one run. Returns { predictions, log (new entries only), health }. Pure: the caller decides whether to write.
function evaluate({ road, reg, sources, log = [], seq, now = Date.now(), mode = "quiet" }) {
  const preds = [], newLog = [];
  if (mode === "off") return { predictions: [], log: [], health: {} };
  const rates = hitRates(log), openShown = new Map();
  const resolved = new Set((log || []).filter((e) => e.type === "outcome").map((e) => e.id));
  for (const e of log || []) if (e.type === "shown" && !resolved.has(e.id)) openShown.set(`${e.vehicle}|${e.step}`, e);
  const nextFl = Number.isInteger(road.flight) ? Object.values(reg.vehicles || {}).filter((x) => x && x.flight === road.flight + 1).map((x) => x.id) : [];
  const vehicles = [...new Set([...(road.vehicles || []), ...nextFl])].filter((v) => reg.vehicles && reg.vehicles[v] && !["flight", "caught", "expended", "retired", "scrapped"].includes(reg.vehicles[v].state));
  // P4 / G3: resolve the open predictions first (confirmed → hit; older than the typical gap window → expired)
  for (const [key, e] of openShown) {
    const [v, step] = key.split("|"), got = observed(v, reg, road);
    const ev = ((reg.vehicles[v] || {}).events || []).filter((x) => x.type === step && Date.parse(x.at) >= Date.parse(e.shown_at) - 6 * 3600000).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
    const confirmedAt = ev ? Date.parse(ev.at) : (got.has(step) && step !== "engines_installed" ? now : null);
    const gd = gapDays(seq, e.kind, e.prev, e.step);
    if (confirmedAt) { const lag = (confirmedAt - Date.parse(e.shown_at)) / 3600000; newLog.push({ type: "outcome", id: e.id, vehicle: v, step, outcome: lag <= HIT_FACTOR * gd * 24 ? "hit" : "miss", outcome_at: new Date(confirmedAt).toISOString(), lag_h: Math.round(lag * 10) / 10 }); }
    else if (now - Date.parse(e.shown_at) > EXPIRE_FACTOR * HIT_FACTOR * gd * DAY) newLog.push({ type: "outcome", id: e.id, vehicle: v, step, outcome: "expired", outcome_at: new Date(now).toISOString(), lag_h: null });
  }
  const closed = new Set(newLog.map((e) => e.id));
  for (const v of vehicles) {
    const ns = nextStep(v, reg, road); if (!ns) continue;
    if (stepHidden(rates, ns.step)) continue; // G6
    const sig = signalsFor(v, sources, { now, step: ns.step });
    if (!sig.some((s) => s.weight > 0)) continue; // G4: never on history alone
    const conf = confidence(0.4, sig); if (conf < MIN_CONF) continue; // G4
    const prior = openShown.get(`${v}|${ns.step}`);
    if (prior && closed.has(prior.id)) continue; // confirmed or expired this run: gone (G3), not re-shown
    const id = prior ? prior.id : `${v}|${ns.step}|${new Date(now).toISOString().slice(0, 10)}`;
    const text = wording(v, ns.step, sig);
    preds.push({ vehicle: v, card: `rtf-${ns.step === "static_fire" || ns.step === "rollback" ? "static" : "pad"}-${v}`, step: ns.step, text, confidence: conf, signals: sig.map((s) => ({ kind: s.kind, weight: s.weight, url: s.url })), shown_at: prior ? prior.shown_at : new Date(now).toISOString() });
    if (!prior) newLog.push({ type: "shown", id, vehicle: v, step: ns.step, kind: ns.kind, prev: ns.prev, shown_at: new Date(now).toISOString(), confidence: conf, signals: sig.map((s) => ({ kind: s.kind, weight: s.weight, url: s.url })) });
  }
  // G2: one per vehicle, next step only (the loop already yields one); keep the first if ever duplicated
  const one = []; const seen = new Set(); for (const p of preds) if (!seen.has(p.vehicle)) { seen.add(p.vehicle); one.push(p); }
  const allLog = [...(log || []), ...newLog];
  return { predictions: one, log: newLog, health: { predictions: { mode, shown: one.length, hit_rates: hitRates(allLog) } } };
}
const MODE = () => String(process.env.PREDICT_MODE || "quiet").toLowerCase();
// the checker's hook: writes data/sequence.json, data/predict-log.json (append-only) and sets road.predictions (cards read it). Never touches notifications, vehicles.json or milestones.
function apply(road, { root, reg, sources, now = Date.now(), write = true, mode = MODE() } = {}) {
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(root, f), "utf8")); } catch { return d; } };
  reg = reg || read("data/vehicles.json", { vehicles: {} }); sources = sources || (read("data/review-sources.json", { sources: [] }).sources || []);
  const logFile = read("data/predict-log.json", { entries: [] }), seq = buildSequence(reg, { now });
  const r = evaluate({ road, reg, sources, log: logFile.entries || [], seq, now, mode });
  const before = JSON.stringify(road.predictions || []);
  if (mode === "off") delete road.predictions; else road.predictions = r.predictions;
  const changed = before !== JSON.stringify(road.predictions || []);
  if (write && mode !== "off") {
    if (r.log.length) fs.writeFileSync(path.join(root, "data", "predict-log.json"), JSON.stringify({ _about: "Append-only prediction accuracy log (scripts/predict-seq.js, P6). Never edited, never read by any push path.", entries: [...(logFile.entries || []), ...r.log] }, null, 2) + "\n");
    const old = read("data/sequence.json", {}); if (JSON.stringify(old.gaps) !== JSON.stringify(seq.gaps)) fs.writeFileSync(path.join(root, "data", "sequence.json"), JSON.stringify(seq, null, 2) + "\n");
  }
  return { changed, ...r, files: [...(r.log.length ? ["data/predict-log.json"] : []), "data/sequence.json"] };
}
module.exports = { CHAINS, SEED_GAP_DAYS, buildSequence, observed, nextStep, signalsFor, confidence, wording, hitRates, stepHidden, evaluate, apply, MIN_CONF, MODE };
