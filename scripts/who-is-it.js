/* Which vehicle does a post mean? (8 Dec 2026, B23 audit fix 4; Bernardo yes + amendment: "you should be able to tell and find what is that
   about"). A bare "Super Heavy booster" / "the booster" / "the ship" is no longer guessed as the current flight's vehicle. The vehicle is worked
   out from context, in this order, and the reasoning is returned (and stored on the row):
     1 the quoted / replied post and any linked update text      4 the flight the post refers to (vehicle -> flight assignment)
     2 the image alt text and the caption                          5 trusted posts already fetched the same day (and at most ONE targeted search)
     3 each vehicle's known state and location (registry):
         Florida-bound / horizontal in the Gigabay / transport -> the vehicle whose events say it is headed to Florida (B24);
         Pad 2 static-fire prep / ringwall to the pad -> the current flight's vehicle of that type (B23)
   A vehicle is chosen only when the evidence clearly points to exactly one. Otherwise { vehicle: null, review: true }: needs-review, retried on
   the next run (retryUnresolved). Pure: no network (the optional ctx.search is called at most once per post and only when given). */
"use strict";
const fs = require("fs"), path = require("path");
const TA = require("./test-article.js");
const NAMED = /\b(?:(?:Booster|B)\s*(\d{2,3})|(?:Ship|S)\s*(\d{2,3}))(?!\.\d)\b/gi;
const FLORIDA = /\b(?:florida|cape canaveral|\bksc\b|kennedy|space coast|lc-?39a|slc-?37|canaveral|turn basin|to the cape)\b/i;
const FL_STATE = /\bpositioned horizontally\b|\bhorizontal(?:ly)?\b|\btransport\w*\b[^.]{0,40}\b(?:florida|ksc|cape)|\bbarge\b|\bgigabay\b|\bgiga bay\b|\bjourney\b|\bheaded to (?:the )?(?:florida|cape|ksc)/i;
const PAD_STATE = /\bpad[- ]?2\b|\bstatic[- ]?fire\b|\bdeluge\b|\bringwall\b|\brolled? (?:out )?to (?:the )?(?:pad|launch)/i;
const kind = (t) => (/\bship\b/i.test(t) && !/\bbooster\b|super heavy/i.test(t) ? "S" : /\bbooster\b|super heavy/i.test(t) ? "B" : null);
const named = (t) => [...new Set([...String(t || "").matchAll(NAMED)].map((m) => (m[1] ? "B" + m[1] : "S" + m[2])).concat(TA.flightVehiclesIn(String(t || ""))))].filter((v) => /^[BS]\d+$/.test(v));
function loadFleet() { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "vehicles.json"), "utf8")); } catch { return null; } }
const flightOf = (v, road, fleet) => { const h = road && road.hardware_flights && road.hardware_flights[v]; if (Number.isInteger(h)) return h; const f = fleet && fleet.vehicles && fleet.vehicles[v]; return f && Number.isInteger(f.flight) ? f.flight : null; };
const unflown = (f) => !!f && f.state !== "flight";
function floridaBound(fleet, k) {
  return Object.entries((fleet && fleet.vehicles) || {}).filter(([id, v]) => v && unflown(v) && (!k || id[0] === k) && (v.events || []).some((e) => FLORIDA.test(`${e.text || ""} ${e.place || ""}`))).map(([id]) => id);
}
/* post: { text, quoted_text, reply_text, link_text, alt_text, at, url } */
function resolveBare(post, ctx = {}) {
  const road = ctx.road || {}, fleet = ctx.fleet === undefined ? loadFleet() : ctx.fleet, why = [];
  const text = String((post && post.text) || ""), k = kind(text);
  const done = (vehicle, via) => ({ vehicle, flight: flightOf(vehicle, road, fleet), via: via.join("; "), review: false });
  const unique = (arr) => { const u = [...new Set(arr)]; return u.length === 1 ? u[0] : null; };
  // 1 quoted / replied / linked text, 2 alt text + caption
  for (const [label, t] of [["quoted post", post.quoted_text], ["replied-to post", post.reply_text], ["linked update", post.link_text], ["image alt text", post.alt_text]]) {
    const v = unique(named(t).filter((x) => !k || x[0] === k));
    if (v) return done(v, [`${label} names ${v}`]);
    if (named(t).length > 1 && !k) why.push(`${label} names several vehicles`);
  }
  // 3 state and location
  const t3 = `${text} ${post.alt_text || ""}`;
  const cand = [];
  if (FLORIDA.test(t3) || FL_STATE.test(t3)) { const fb = floridaBound(fleet, k); if (fb.length) cand.push({ ids: fb, via: `the post is about a Florida-bound vehicle in the Gigabay (${fb.join("/")} is the only ${k === "S" ? "ship" : k === "B" ? "booster" : "vehicle"} whose known events say it is headed to Florida)` }); }
  if (PAD_STATE.test(t3)) { const cur = (road.vehicles || []).map(String).filter((v) => !k || v[0] === k); if (cur.length) cand.push({ ids: cur, via: `Pad 2 / static-fire prep belongs to this flight's ${k === "S" ? "ship" : "booster"} (${cur.join("/")})` }); }
  // 3b the flight is in the air (liftoff inside the live window): a bare booster / ship is this flight's own
  if (ctx.live) { const cur = (road.vehicles || []).map(String).filter((v) => !k || v[0] === k); if (cur.length) cand.push({ ids: cur, via: `Flight ${road.flight} is in the air, so this is its own ${k === "S" ? "ship" : "booster"} (${cur.join("/")})` }); }
  // 4 flight named in the post
  const fm = text.match(/\bflight (\d{1,3})\b/i);
  if (fm) { const ids = Object.keys((fleet && fleet.vehicles) || {}).filter((id) => (!k || id[0] === k) && flightOf(id, road, fleet) === +fm[1] && unflown(fleet.vehicles[id])); if (ids.length) cand.push({ ids, via: `the post names Flight ${fm[1]} (${ids.join("/")})` }); }
  // 5 same-day trusted posts already fetched
  const day = Date.parse(post.at || ""), seen = (ctx.seenPosts || []).filter((p) => Number.isFinite(day) && Math.abs(Date.parse(p.created_at || p.at) - day) <= 24 * 3600000);
  const words = (t) => new Set(String(t).toLowerCase().match(/horizontal\w*|gigabay|giga bay|transport\w*|florida|rollout|static|pad|massey\w*|cryo\w*|ringwall|barge/g) || []);
  const mine = words(text);
  const sv = seen.filter((p) => { const w = words(p.text || p.body); return [...mine].some((x) => w.has(x)); }).flatMap((p) => named(p.text || p.body).filter((x) => !k || x[0] === k));
  if (unique(sv)) cand.push({ ids: [unique(sv)], via: `a trusted post the same day names ${unique(sv)} for the same event` });
  // choose: every signal must agree on one vehicle
  const pools = cand.map((c) => c.ids);
  if (pools.length) {
    const inter = pools.reduce((a, b) => a.filter((x) => b.includes(x)));
    if (inter.length === 1) return done(inter[0], cand.filter((c) => c.ids.includes(inter[0])).map((c) => c.via));
    const strong = cand.filter((c) => c.ids.length === 1).map((c) => c.ids[0]);
    if (strong.length && unique(strong) && !cand.some((c) => !c.ids.includes(unique(strong)) && c.ids.length === 1)) return done(unique(strong), cand.filter((c) => c.ids.includes(unique(strong))).map((c) => c.via));
    why.push(`signals disagree (${cand.map((c) => c.ids.join("/")).join(" vs ")})`);
  } else why.push("no quoted post, alt text, vehicle state, flight or same-day post identifies it");
  // at most ONE targeted search for an unresolved post (only when the caller gave one; inside the checker's existing caps)
  if (typeof ctx.search === "function" && !ctx._searched) { ctx._searched = true; const t = ctx.search(post); const v = t && unique(named(typeof t === "string" ? t : (t.text || "")).filter((x) => !k || x[0] === k)); if (v) return done(v, [`one targeted search found a post naming ${v}`]); why.push("one targeted search found nothing"); }
  return { vehicle: null, flight: null, via: why.join("; "), review: true, retry: true };
}
// needs-review entries are retried on every run: resolved ones leave the list, the rest stay (retry: true)
function retryUnresolved(list, ctx) { const resolved = [], pending = []; for (const r of list || []) { const x = resolveBare({ text: r.text, quoted_text: r.quoted_text, alt_text: r.alt_text, at: r.at }, ctx); (x.vehicle ? resolved : pending).push(x.vehicle ? { ...r, vehicle: x.vehicle, via: x.via } : { ...r, retry: true, via: x.via }); } return { resolved, pending }; }
module.exports = { resolveBare, retryUnresolved, named, floridaBound };
