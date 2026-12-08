/* Fix 9 (8 Dec 2026, Bernardo 12:36: "booster x to leave the x place soon likely for x activity"). An UNCONFIRMED claim from a livestream, a website or
   another non-X, non-official source still notifies right away, but in likely / soon wording, never past tense:
     "Booster 23 expected to roll to Pad 2 soon, likely for its static fire."
   When SpaceX or a trusted spotter confirms it on X, the normal short confirmed push follows ("Booster 23 rolled out to Pad 2."): that path is
   unchanged. Each claim gets at most ONE likely push and ONE confirmed push (decide below; confirmed is deduped by the existing policy).
   Cards show confirmed items only: the feed item of a likely push is flagged likely:true and is never rendered. No brackets. Pure. */
"use strict";
const RR = require("./road-rules.js");
const ROLL = /\broll(?:ed|ing|s)?\b[^.]{0,60}\bto\b[^.]{0,30}\b(?:pad ?(\d)|launch (?:site|pad))\b/i;
const LEAVE = /\b(?:leav(?:e|es|ing)|left|depart(?:s|ed|ing)?|moved? out of|rolled out of)\b[^.]{0,20}\b(?:the )?(giga ?bay|mega ?bay ?\d?|megabay ?\d?|ring yard|mb-?\d|production site)\b/i;
const placeName = (p) => { p = String(p).toLowerCase().replace(/\s+/g, ""); if (/^giga/.test(p)) return "the Gigabay"; if (/^(mega|mb)/.test(p)) { const n = (p.match(/\d/) || [""])[0]; return n ? `Mega Bay ${n}` : "the Mega Bay"; } if (/ringyard/.test(p)) return "the Ring Yard"; return "the production site"; };
const vName = (v) => `${v[0] === "S" ? "Ship" : "Booster"} ${v.slice(1)}`;
const hasSF = (road, v) => { const m = road && road.milestones && road.milestones[v] && road.milestones[v].static_fire; return !!(m && Number(m.count) >= 1); };
const floridaBound = (fleet, v) => !!(fleet && fleet.vehicles && fleet.vehicles[v] && (fleet.vehicles[v].events || []).some((e) => /florida|cape|ksc|space coast/i.test(`${e.text || ""} ${e.place || ""}`)));
/* text: the claim as the source words it. vehicle: resolved vehicle id ("B23"). Returns null when it is not a movement claim. */
function claim(text, vehicle, { road = null, fleet } = {}) {
  if (fleet === undefined) { try { fleet = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "data", "vehicles.json"), "utf8")); } catch { fleet = null; } }
  const t = String(text || "");
  if (!/^[BS]\d+$/.test(String(vehicle || ""))) return null;
  if (/\b(?:expected|likely|could|may|might|soon|plans? to|set to|scheduled|will)\b|\?/i.test(t)) return null; // already hedged: normal path
  let m = t.match(ROLL);
  if (m) {
    const dest = m[1] ? `Pad ${m[1]}` : "the launch site";
    const purpose = m[1] && !hasSF(road, vehicle) ? ", likely for its static fire" : "";
    return { vehicle, kind: "roll_to_pad", dest, claimKey: `${vehicle}|roll_to_pad|${dest}`, line: `${vName(vehicle)} expected to roll to ${dest} soon${purpose}.` };
  }
  m = t.match(LEAVE);
  if (m) {
    const place = placeName(m[1]);
    const purpose = floridaBound(fleet, vehicle) ? ", likely for transport to Florida" : "";
    return { vehicle, kind: "leave", dest: place, claimKey: `${vehicle}|leave|${place}`, line: `${vName(vehicle)} expected to leave ${place} soon${purpose}.` };
  }
  return null;
}
/* 8 Dec (Tusk live check of c0c7eea): a trusted X spotter that RELAYS a livestream ("LIVE:", "livestream shows", "Starbase Live stream",
   "on the stream") reports what the stream shows, not a confirmation: it gets the fix 9 likely push only (no card switch, no confirmed push),
   the same as the 12:20 YouTube case. A "Watch live:" link or a "📷 … | Starbase Live |" photo credit is not a relay. */
const RELAY = /(?:^|\n)\s*(?:🔴\s*)?LIVE(?:STREAM)?\s*[:\-–—|]|\blive ?stream(?:s|ing)?\s+(?:show|shows|showed|showing|caught|captures?|captured|feed)\b|\bstarbase\s+live\s*stream\b|\bon\s+(?:the\s+)?(?:live\s*)?stream\b/i;
function isStreamRelay(text) { return RELAY.test(String(text || "")); }
/* the likely claim of a relayed post: a roll to a pad (or leaving a building) counts even when the post already says "expected"; */
function relayClaim(text, vehicle, { road = null, fleet } = {}) {
  if (!isStreamRelay(text)) return null;
  const t = String(text || "").replace(RELAY, " ");
  const c = claim(t, vehicle, { road, fleet });
  if (c) return c;
  if (!/^[BS]\d+$/.test(String(vehicle || ""))) return null;
  const m = t.match(/\b(?:roll\w*|head\w*|on the move|move|moving|arriv\w*|made it)\b[^.]{0,40}\b(?:pad ?(\d)|launch (?:site|pad))\b/i) || t.match(/\b(?:pad ?(\d))\b/i);
  if (!m) return null;
  const dest = m[1] ? `Pad ${m[1]}` : "the launch site";
  const purpose = m[1] && !hasSF(road, vehicle) ? ", likely for its static fire" : "";
  return { vehicle, kind: "roll_to_pad", dest, claimKey: `${vehicle}|roll_to_pad|${dest}`, line: `${vName(vehicle)} expected to roll to ${dest} soon${purpose}.` };
}
/* 8 Dec (Tusk check of 23edadb): a Road push whose entry is unconfirmed gets no "(unconfirmed)" in its title; its body says the item is likely instead.
   Movement claims use the fix 9 line ("Booster 23 expected to roll to Pad 2 soon, likely for its static fire."); other lines get a clear "likely":
   "<Vehicle> likely <verb> …". A line that already hedges (likely / expected / may …) is kept. No brackets. */
const LIKELY_RULES = [
  [/\bcompleted (?:a |an |its |another |the )?((?:\w+[- ])*?static[- ]fire(?: test)?)/i, (m) => `likely completed ${/^(?:a|an|its|the)\b/i.test(m[1]) ? "" : "a "}${m[1]}`],
  [/\b(?:fired|fires) (all \w+ engines|\w+ engines?|its engines?)/i, (m) => `likely fired ${m[1]}`],
  [/\b(?:completed|finished) (?:a |an |its |another |the )?((?:(?!\b(?:one|two|three|\d+)\b)\w+ )*?(?:cryo\w*|proof)(?: test\w*)?)/i, (m) => `likely completed ${/^(?:a|an|its|the)\b/i.test(m[1]) ? "" : "a "}${m[1]}`],
  [/\b(?:(?:was|has been|had been|been) )?stacked (on|atop|onto) /i, (m) => `is likely stacked ${m[1].toLowerCase()} `],
  [/\b(?:is |are |was |were )?(?:heads|headed|head|heading) (to|back|for) /i, (m) => `is likely heading ${m[1].toLowerCase()} `],
  [/\breturned (to) /i, () => "likely returned to "],
  [/\b(?:(?:was|has been|had been|been) )?lift(?:ed)? (onto|on) /i, (m) => `was likely lifted ${m[1].toLowerCase()} `],
];
function likelyBody(body, vehicle, { road = null, box = null } = {}) {
  const b = String(body || "").trim();
  if (!b) return b;
  if (/\b(?:likely|expected|could|may|might|reportedly|possibly)\b/i.test(b)) return b;
  const v = /^[BS]\d+$/.test(String(vehicle || "")) ? vehicle : null;
  if (v) { const c = claim(b, v, { road }); if (c) return c.line; }
  for (const [re, fn] of LIKELY_RULES) { const m = re.exec(b); if (m) return (b.slice(0, m.index) + fn(m) + b.slice(m.index + m[0].length)).replace(/\s{2,}/g, " "); }
  // no verb rule matched: one clear "likely" sentence for the box, naming the vehicle when known
  const BOX_LIKELY = { cryo: "cryo test progress", static: "static fire activity", raptor: "Raptor work", pad: "pad activity" };
  const what = BOX_LIKELY[box];
  if (!what) return b;
  return v ? `${vName(v)} is likely to see ${what}.` : `Likely ${what}.`;
}
const DAY = 24 * 3600000;
/* one likely push per claim; none once the confirmed push for the same vehicle + event already went out (24h) */
function decide(n, history, { now = Date.now() } = {}) {
  const c = n.likely, key = `${c.vehicle}|${c.kind}_likely|${n.date || ""}`;
  const rows = (history || []).filter((r) => r && !r.retracted && /^sent/.test(r.verdict || ""));
  const prior = rows.find((r) => r.likely && r.claim_key === c.claimKey && now - Date.parse(r.sent_at || r.at) < 36 * 3600000);
  if (prior) return { push: false, reason: `duplicate likely claim ${c.claimKey}`, cls: { key, milestone: false, type: `${c.kind}_likely`, vehicle: c.vehicle } };
  const confirmed = rows.find((r) => !r.likely && String(r.key || "").startsWith(`${c.vehicle}|${c.kind === "roll_to_pad" ? "rollout" : "transport"}|`) && now - Date.parse(r.sent_at || r.at) < DAY);
  if (confirmed) return { push: false, reason: `already confirmed (${confirmed.key})`, cls: { key, milestone: false, type: `${c.kind}_likely`, vehicle: c.vehicle } };
  return { push: true, reason: "likely claim from an unconfirmed source", cls: { key, milestone: false, type: `${c.kind}_likely`, vehicle: c.vehicle } };
}
module.exports = { claim, decide, isStreamRelay, relayClaim, likelyBody };
