// 6 Dec (Bernardo 19:27–19:31 UK): ONE classification per update (card | notify_only | history_only), cards show status milestones only,
// each update lives on ONE category card, official state posts lead their vehicle's card in near-verbatim words, no brackets anywhere.
// FROZEN fixtures only (road.json / data/vehicles.json / road-media.json at 66f7d22, the SpaceX post from data/review-sources.json).
// Offline: no network, no sends, nothing written.   node tests/test-card-display.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), FX = path.join(__dirname, "fixtures", "b24-lead");
const { appFns } = require(path.join(ROOT, "scripts", "app-fns-test-helper.js"));
globalThis.RoadPick = require(path.join(ROOT, "scripts", "road-pick.js"));
globalThis.RoadMoveRoute = require(path.join(ROOT, "scripts", "move-route.js"));
const RR = globalThis.RoadRules = require(path.join(ROOT, "scripts", "road-rules.js"));
try { globalThis.RoadFlightLog = require(path.join(ROOT, "scripts", "flightlog.js")); } catch { /* optional */ }
const F = require(path.join(ROOT, "scripts", "fleet.js"));
const J = (f) => JSON.parse(fs.readFileSync(path.join(FX, f), "utf8")), clone = (x) => JSON.parse(JSON.stringify(x));
const road0 = J("road-live-66f7d22.json"), reg0 = J("vehicles-live-66f7d22.json"), media = path.join(FX, "road-media-66f7d22.json");
const spx = J("review-sources-spacex-66f7d22.json").sources[0];
const POST = { post_id: spx.id, url: spx.url, text: spx.text, created_at: spx.published_utc, author: { username: "SpaceX" }, media: [] };
const NOW = Date.parse("2026-12-06T19:40:00Z"), ties = F.loadTies(media);
const ingest = (reg, posts, extra = {}) => F.ingest(reg, posts, { road: road0, now: NOW, backfill: true, ties, log: () => {}, ...extra });
const res = []; const ok = (c, m) => res.push([c, m]);
const BR = /[()\[\]]/;
const SPACEX_CAPTION = "Booster 24 positioned horizontally in the Starbase Gigabay, in preparation for its transport to Florida.";

// ── A. the classifier (frozen cases) ──
const CASES = [
  ["Booster 24 headed to the Gigabay.", "notify_only"], ["Booster 24 left Massey's.", "notify_only"], ["Booster 24 is at Mega Bay 1.", "notify_only"],
  ["Ship 43 rolled to Massey's for static fire tests.", "notify_only"], ["Ship 43 arrived back at the production site.", "notify_only"],
  ["Booster 23 returned to Mega Bay 1 for engine installation.", "notify_only"], ["Ship 44 and Booster 24 were together at Massey's for testing.", "notify_only"],
  ["Booster 23 rolled out to Massey's (round 2).", "notify_only"],
  ["Booster 24 rolled out to the launch site.", "card"], [SPACEX_CAPTION, "card"], ["Ship 44 completed cryo testing.", "card"], ["Booster 24 began cryo testing at Massey's.", "card"],
  ["Ship 43 completed a single-engine static fire at Massey's.", "card"], ["Ship 43 lifted on the chopsticks at Pad 2.", "card"], ["Booster 23 was stacked.", "card"],
  ["Ship 43 has all its engines installed.", "card"], ["Pad 2 work has resumed.", "card"], ["Airspace closures active for potential Flight 16 static fires.", "card"],
];
for (const [t, want] of CASES) ok(RR.classify(t) === want, `classify "${t}" = ${want} (got ${RR.classify(t)})`);
ok(RR.classify({ text: "Booster 24 headed to the Gigabay.", display: "card" }) === "card", "a stored display wins over the text guess");
ok(RR.classify({ text: "Booster 24 positioned horizontally in the Gigabay.", official_state: true }) === "card", "an official state post is always a card");
{ const l = [{ id: "a", vehicle: "B24", at: "2026-12-04T04:00:00Z", text: "Booster 24 rolled out to the launch site." }, { id: "b", vehicle: "B24", at: "2026-12-05T04:00:00Z", text: "Booster 24 rolled out to the launch site." },
  { id: "c", vehicle: "B24", at: "2026-12-05T05:00:00Z", text: "Booster 24 left the Gigabay." }];
  RR.tagDisplay(l); ok(l[0].display === "card" && l[1].display === "history_only" && l[2].display === "notify_only", `tagDisplay: first report stays card, the repeat is history_only, a move is notify_only (${l.map((x) => x.display)})`); }
ok(RR.stripBrackets("Booster 23 rolled out to Massey's (round 2).") === "Booster 23 rolled out to Massey's.", "stripBrackets removes a bracketed note and tidies the space");
ok(!BR.test(RR.plainWords("Ship 43 [S43.1] fired (six engines) (unconfirmed)")), "plainWords (every Road card) never leaves a bracket");

// ── B. the pipeline: official state post → the vehicle's card lead ──
{
  const reg = clone(reg0), r = ingest(reg, [POST]);
  const ev = reg.vehicles.B24.events.find((e) => e.type === "status");
  ok(r.events.length === 1 && ev && ev.text === SPACEX_CAPTION, `ingest: SpaceX post → "${ev && ev.text}"`);
  ok(ev && ev.official_state && ev.display === "card" && ev.milestone === false && ev.src === "@SpaceX" && ev.date === "5 Dec", "the event is a card, never a push milestone, credited @SpaceX, dated 5 Dec");
  ok(ev && ev.media_override && ev.media_override.image === "images/b24-gigabay-spacex.jpg" && ev.media_override.keep_image && /Bernardo/.test(ev.media_override.picked_by), "Bernardo's recorded photo pick travels with the event, never swapped");
  ok(r.pushes.length === 0, "no push decision is created (alerts untouched)");
  const again = ingest(reg, [POST]); ok(again.events.length === 0 && reg.vehicles.B24.events.filter((e) => e.type === "status").length === 1, "the same post twice never makes a second event");
  const nope = clone(reg0), r2 = ingest(nope, [{ ...POST, post_id: "1", url: "https://x.com/SpaceX/status/1" }]);
  ok(r2.events.length === 0 && (r2.review || []).length === 1 && r2.review[0].type === "state_unmapped", "no tie to a vehicle → needs-review item, no event, no guess");
  const trk = clone(reg0), r3 = ingest(trk, [{ ...POST, author: { username: "LabPadre" } }]);
  ok(r3.events.length === 0 && !(r3.review || []).length, "a tracker's post of the same words is not an official state lead");
  const ship = clone(reg0), r4 = ingest(ship, [{ ...POST, post_id: "2", url: "https://x.com/SpaceX/status/2", text: "Starship positioned horizontally in the Starbase Megabay for transport" }], { ties: { 2: { vehicle: "S44", post_id: "2" } } });
  ok(r4.events.length === 1 && r4.events[0].vehicle === "S44" && !reg0.vehicles.B24.events.some((e) => e.type === "status"), "another vehicle's post lands on that vehicle only");
  const wrong = clone(reg0), r5 = ingest(wrong, [{ ...POST, post_id: "3", url: "https://x.com/SpaceX/status/3" }], { ties: { 3: { vehicle: "S44", post_id: "3" } } });
  ok(r5.events.length === 0 && r5.review.length === 1, "a booster caption tied to a ship is held for review, not guessed");
}

// ── C. rendering on frozen data ──
appFns(["rtfCards", "roadForFlight", "fleetRoad", "upcomingFlight"], (A) => {
  const reg = clone(reg0); ingest(reg, [POST]); F.tagRegistry(reg);
  const line = (u) => `${u.date} ${u.card_text || u.text}`;
  const f17 = A.upcomingFlight(road0, 17, reg).posts, f16 = A.rtfCards(road0).filter((p) => p && !p.empty && p.h);
  const cat = (cards, name) => cards.find((p) => p.cat.name === name);
  const pad = cat(f17, "Pad activity · Booster 24"), cryo = cat(f17, "Cryo tests · Booster 24");
  // B24 Pad activity
  ok(pad && (pad.h.card_text || pad.h.text) === SPACEX_CAPTION && pad.h.date === "5 Dec" && pad.h.src === "@SpaceX" && /SpaceX\/status\/2129243969599254697/.test(pad.h.url), `B24 Pad lead is exactly the SpaceX caption, 5 Dec, @SpaceX (${pad && line(pad.h)})`);
  ok(pad && !BR.test(pad.h.card_text || pad.h.text), "no bracket in the B24 lead; date and source are fields, not text");
  ok(pad && pad.h.media_override && pad.h.media_override.image === "images/b24-gigabay-spacex.jpg", "B24 keeps Bernardo's photo images/b24-gigabay-spacex.jpg");
  ok(pad && JSON.stringify(pad.h.updates.map(line)) === JSON.stringify(["4 Dec Booster 24 rolled out to the launch site."]), `B24 Pad earlier rows: only the rollout (${pad && pad.h.updates.map(line).join(" | ")})`);
  ok(cryo && JSON.stringify([cryo.h.card_text || cryo.h.text, ...cryo.h.updates.map((u) => u.card_text || u.text)]) === JSON.stringify(["Booster 24 completed its first round of cryo testing at Massey's.", "Booster 24 began cryo testing at Massey's."]), `B24 Cryo card: lead + earlier rows are cryo only (${cryo && cryo.h.updates.map(line).join(" | ")})`);
  // location-only never renders, anywhere; and stays in the data
  const all = [...f17.map((p) => ["F17", p]), ...f16.map((p) => ["F16", p])];
  const rows = (p) => [p.h, ...(p.h.updates || [])];
  const bad = all.flatMap(([f, p]) => rows(p).filter((u) => RR.isLocationOnly(u.card_text || u.text)).map((u) => `${f} ${p.cat.name}: ${u.card_text || u.text}`));
  ok(bad.length === 0, `no rendered lead or row is a location-only move (${bad.join(" | ") || "none"})`);
  const moves = reg.vehicles.B24.events.filter((e) => /headed to the Gigabay|left the Gigabay|headed to Massey|is at Mega Bay 1/.test(e.text));
  ok(moves.length >= 5 && moves.every((e) => e.display === "notify_only"), `B24's ${moves.length} location moves are kept in the data, tagged notify_only`);
  ok(reg.vehicles.B24.events.some((e) => e.id === "fv-cd8a234e59" && e.text === "Booster 24 headed to the Gigabay." && e.display === "notify_only"), "the 4 Dec 08:54 'headed to the Gigabay' event is still in data/vehicles.json (hidden, not deleted)");
  // brackets: nothing rendered carries one (Page 2 cards, rows, covered lines)
  const brk = all.flatMap(([f, p]) => [...rows(p).map((u) => u.card_text || u.text), p.h.x_text].filter((t) => t && BR.test(t)).map((t) => `${f} ${p.cat.name}: ${t}`));
  ok(brk.length === 0, `no rendered card text contains ( ) [ ] (${brk.join(" | ") || "none"})`);
  const planted = clone(road0); let hit = 0;
  for (const c of planted.categories) for (const h of c.history || []) for (const k of ["text", "card_text", "x_text", "log_text"]) if (typeof h[k] === "string" && /Pad 2 work has resumed/.test(h[k])) { h[k] = "Pad 2 work has resumed (tower crew) [update]."; hit++; }
  const pc = A.rtfCards(planted).filter((p) => p && !p.empty && p.h).flatMap((p) => rows(p).map((u) => u.card_text || u.text));
  ok(hit > 0 && pc.some((t) => /^Pad 2 work has resumed/.test(t)) && !pc.some((t) => BR.test(t)), `a planted bracketed caption renders without brackets (${pc.filter((t) => /Pad 2 work/.test(t)).join(" | ")})`);
  // Flight Log (past-flight / box lines)
  if (globalThis.RoadFlightLog && globalThis.RoadFlightLog.boxes) {
    const b = globalThis.RoadFlightLog.boxes(road0), txt = JSON.stringify(b).match(/"(?:text|line|latest)":"([^"]*)"/g) || [];
    ok(txt.length > 0 && !txt.some((t) => BR.test(RR.plainWordsLog(t.replace(/^"[a-z]+":"|"$/g, "")))), `Flight Log box lines render without brackets (${txt.length} lines)`);
  }
  // no update on two category cards (same vehicle: same link or same words)
  const seen = new Map(), dup = [];
  for (const [f, p] of all) { const veh = p.cat.name.split(" · ")[1]; for (const u of rows(p)) for (const k of [u.url, (u.card_text || u.text)].filter(Boolean)) { const key = `${f}|${veh}|${k}`; if (seen.has(key) && seen.get(key) !== p.cat.name) dup.push(`${k} on ${seen.get(key)} and ${p.cat.name}`); else seen.set(key, p.cat.name); } }
  ok(dup.length === 0, `no update appears on two category cards (${dup.join(" | ") || "none"})`);
  // categories: routing uses the existing six only
  const names = new Set(["Cryo tests", "Raptor engines", "Static fires", "Pad activity", "FAA licence", "Launch date"]);
  ok(all.every(([, p]) => names.has(p.cat.name.split(" · ")[0])), "every card is in one of the six existing categories");
  ok(F.ROAD_BOX.status === "pad" && F.ROAD_BOX.cryo_done === "cryo" && F.ROAD_BOX.static_fire === "static" && F.ROAD_BOX.engines_installed === "raptor", "routing: state/transport/rollout/stack → Pad activity, cryo → Cryo, static fire → Static fires, Raptors → Raptor engines");
  // Page 2 stays right when a later minor move arrives, and when a newer genuine milestone arrives
  const minor = clone(reg); ingest(minor, [{ post_id: "900", url: "https://x.com/LabPadre/status/900", text: "Booster 24 headed to Massey's.", created_at: "2026-12-06T08:00:00.000Z", author: { username: "LabPadre" }, media: [] }], { backfill: false }); F.tagRegistry(minor);
  const m2 = cat(A.upcomingFlight(road0, 17, minor).posts, "Pad activity · Booster 24");
  ok(m2 && (m2.h.card_text || m2.h.text) === SPACEX_CAPTION, "a LATER 'headed to X' (any source) does not displace the SpaceX lead");
  const ms = clone(reg); ingest(ms, [{ post_id: "901", url: "https://x.com/SpaceX/status/901", text: "Booster 24 is being shipped to Florida.", created_at: "2026-12-07T08:00:00.000Z", author: { username: "SpaceX" }, media: [] }], { backfill: false });
  F.tagRegistry(ms);
  const m3 = cat(A.upcomingFlight(road0, 17, ms).posts, "Pad activity · Booster 24");
  ok(m3 && (m3.h.card_text || m3.h.text) === "Booster 24 is being shipped to Florida." && m3.h.date === "7 Dec" && m3.h.updates.some((u) => (u.card_text || u.text) === SPACEX_CAPTION), `a newer genuine milestone (shipping to Florida, 7 Dec) leads and the horizontal caption becomes the first earlier row (${m3 && line(m3.h)})`);
  // another vehicle's post never leads B24's card
  const oth = clone(reg); ingest(oth, [{ post_id: "902", url: "https://x.com/SpaceX/status/902", text: "Starship positioned horizontally in the Starbase Megabay for transport", created_at: "2026-12-06T09:00:00.000Z", author: { username: "SpaceX" }, media: [] }], { ties: { 902: { vehicle: "S44", post_id: "902" } }, backfill: false });
  const o2 = A.upcomingFlight(road0, 17, oth).posts;
  ok((cat(o2, "Pad activity · Booster 24").h.card_text || "") === SPACEX_CAPTION && /Ship 44 positioned horizontally/.test((cat(o2, "Pad activity · Ship 44") || { h: {} }).h.card_text || ""), "a Ship 44 post leads Ship 44's own card and never B24's");
  // survives two checker / review rebuilds: ingest + tag again, and the review rebuild twice
  const RV = require(path.join(ROOT, "scripts", "review-rules.js"));
  const rb = clone(reg), roadR = clone(road0);
  for (let i = 0; i < 2; i++) { ingest(rb, [POST]); F.tagRegistry(rb); try { RV.applyToRoad(roadR, { sources: J("review-sources-spacex-66f7d22.json").sources, log: () => {} }); } catch { /* review rebuild is covered by its own test; the lead lives in the registry */ } }
  const rr = cat(A.upcomingFlight(road0, 17, rb).posts, "Pad activity · Booster 24");
  ok(rr && (rr.h.card_text || rr.h.text) === SPACEX_CAPTION && rb.vehicles.B24.events.filter((e) => e.type === "status").length === 1, "after two more checker passes the lead is unchanged and there is still one event");
  // card rows come back identical with the stored display tags removed (the render falls back to the same classifier)
  const raw = clone(reg); for (const v of Object.values(raw.vehicles)) for (const e of v.events) if (e.display !== "card" || !e.official_state) delete e.display;
  const rw = cat(A.upcomingFlight(road0, 17, raw).posts, "Pad activity · Booster 24");
  ok(rw && JSON.stringify(rw.h.updates.map(line)) === JSON.stringify(pad.h.updates.map(line)), "stored tags and the render-time fallback agree");
});
let fails = 0; for (const [c, m] of res) { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; }
console.log(fails ? `FAILED ${fails}` : "all passed"); process.exit(fails ? 1 : 0);
