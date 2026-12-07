/* Same-claim collapse (5 Dec, Tusk: three 4 Dec rows on Static fires · Ship 43 told one roll to Massey's — "rolled to
   Massey's for static fire", "rolled to Massey for static fire tests", "left Mega Bay 2 heading to Massey's").
   Rule (every flight, every test box): history rows of ONE box about the SAME vehicle and the SAME event are one row.
     - same event = the same-event cache (data/same-event-cache.json, media-watch Grok verdicts keyed "<post id>|<row id>")
       says same:true between a post of one row and the other row, in either direction, AND both rows make the same class
       of claim (road-rules claimKey: a move/roll, a completion …) within that claim's window (move 3 days, done 36 h,
       instant 2 h). A verdict alone never merges a roll with a test, or two rolls a week apart.
     - the kept row: the one carrying a milestone (a milestone is never demoted or dropped; two different milestones never
       merge), else the best source (road-rules sourceRank), else the earliest. Its wording, milestone and picture stay.
     - the EARLIEST report's time and day win, with that report's link and credit (url, src, x_post), so a row's time is
       always its link's post time (test-trip-live). The kept row's own post stays as a same_event update (own_post: true).
     - every other row becomes an update of the kept row, whole (text, link, credit, picture), marked same_event: true and
       folded_from: <its id>; its own updates follow it. The kept row's updates that the cache says are the same event (and
       the same claim class) are marked same_event too. The app shows a same_event update as a link on its row, never as a
       row of its own (app.js rtfCards, scripts/move-route.js). Nothing is deleted.
     - status lines, placeholders, check rows, unconfirmed rows and PENDING rows never take part.
   Pure apart from the cache object passed in; idempotent (a collapsed group is one row, so a second pass changes nothing).
   Node only (the checker calls it every run); no network, never a push. */
"use strict";
const RR = require("./road-rules.js");
const TA = require("./test-article.js");

const BOXES = ["cryo", "raptor", "static", "pad"];
const H = 3600e3;
const WIN = { move: 3 * 864e5, done: 36 * H, instant: 2 * H };
const ms = (x) => Date.parse((x && x.at) || "") || 0;

function vehicleOf(h) {
  const hw = String((h && h.hardware) || "").toUpperCase().replace(/^SHIP\s*/, "S").replace(/^BOOSTER\s*/, "B");
  if (/^[SB]\d{2,3}$/.test(hw)) return hw;
  const t = TA.stripTestArticles(`${(h && (h.card_text || h.text)) || ""}`);
  const vs = [...new Set([...t.matchAll(/\b(?:(B|S)(\d{2,3})|(Booster|Ship)\s+(\d{2,3}))\b(?!\.\d)/gi)].map((x) => ((x[1] || x[3])[0]).toUpperCase() + (x[2] || x[4])))];
  return vs.length === 1 ? vs[0] : null;
}
function claimClass(u) {
  const k = RR.claimKey(u);
  if (!k) return null;
  return /^(to|from|at):/.test(k) ? "move" : k;
}
function winOf(cls) { return cls === "move" ? WIN.move : /_done$/.test(cls) ? WIN.done : WIN.instant; }
// every X post id a row or update stands for
function postIds(h) {
  const ids = new Set();
  const add = (v) => { const m = String(v || "").match(/(\d{15,20})/); if (m) ids.add(m[1]); };
  if (!h) return ids;
  add(h.url); add(h.id); if (h.x_post) add(h.x_post.post_id || h.x_post.url);
  for (const p of h.x_posts || []) add(p);
  return ids;
}
const entriesOf = (cache) => (cache && cache.entries) || cache || {};
function verdict(entries, a, b) { // same:true between a post of `a` and row id of `b`, or the reverse
  if (!a || !b) return false;
  for (const p of postIds(a)) { const e = b.id && entries[`${p}|${b.id}`]; if (e && e.same === true) return true; }
  for (const p of postIds(b)) { const e = a.id && entries[`${p}|${a.id}`]; if (e && e.same === true) return true; }
  return false;
}
function eligible(h) {
  return !!(h && h.id && h.text && h.at && !RR.isStatusOrPlaceholder(h) && h.trust !== "unconfirmed" && !h.feed_hide && !RR.PENDING.has(h.id) && !h.test_trip && !h.pad_trip);
}
function milestoneKey(h) { return (h && h.milestone && (h.milestone.key || h.milestone.type)) || null; }

// groups of same-event rows in one box (each group ≥ 2 rows); input order kept for ties
function groupsOf(history, cache) {
  const entries = entriesOf(cache);
  const rows = (history || []).filter(eligible).map((h) => ({ h, v: vehicleOf(h), c: claimClass(h) })).filter((x) => x.v && x.c);
  rows.sort((a, b) => ms(a.h) - ms(b.h));
  const groups = [];
  for (const r of rows) {
    const g = groups.find((g) => g.v === r.v && g.c === r.c
      && g.rows.some((x) => verdict(entries, x.h, r.h) && Math.abs(ms(x.h) - ms(r.h)) <= winOf(r.c))
      && !(milestoneKey(r.h) && g.rows.some((x) => milestoneKey(x.h) && milestoneKey(x.h) !== milestoneKey(r.h))));
    if (g) g.rows.push(r); else groups.push({ v: r.v, c: r.c, rows: [r] });
  }
  return groups.filter((g) => g.rows.length > 1).map((g) => g.rows.map((x) => x.h));
}
function keptOf(group) {
  const ms1 = group.filter((h) => milestoneKey(h));
  if (ms1.length) return ms1.sort((a, b) => ms(a) - ms(b))[0];
  return group.slice().sort((a, b) => (RR.sourceRank(a) - RR.sourceRank(b)) || (ms(a) - ms(b)))[0];
}

function collapseBox(box, entries, log) {
  const groups = groupsOf(box.history, entries);
  const out = [];
  for (const group of groups) {
    const kept = keptOf(group), first = group.slice().sort((a, b) => ms(a) - ms(b))[0];
    const others = group.filter((h) => h !== kept);
    const before = { id: kept.id, at: kept.at, date: kept.date };
    const ups = [...(kept.updates || [])];
    for (const o of others) {
      const { updates: oUps, ...row } = o;
      ups.push({ ...row, same_event: true, folded_from: o.id });
      for (const u of oUps || []) ups.push(u);
    }
    // the kept row's (and folded rows') own updates that the cache says are this same event
    for (let i = 0; i < ups.length; i++) {
      const u = ups[i];
      if (!u || u.same_event) continue;
      if (claimClass(u) === claimClass(kept) && group.some((g) => verdict(entries, { ...u, id: null }, g))) ups[i] = { ...u, same_event: true };
    }
    ups.sort((a, b) => ms(a) - ms(b));
    kept.updates = ups;
    if (first !== kept && ms(first) < ms(kept)) {
      // the kept row's own post stays on the row as a same_event update (its link and credit are not lost)
      ups.push({ date: kept.date, ...(kept.log_date ? { log_date: kept.log_date } : {}), at: kept.at, text: kept.text, ...(kept.card_text ? { card_text: kept.card_text } : {}),
        url: kept.url, src: kept.src, ...(kept.x_post ? { x_post: kept.x_post } : {}), ...(kept.tier != null ? { tier: kept.tier } : {}), same_event: true, folded_from: kept.id, own_post: true });
      ups.sort((a, b) => ms(a) - ms(b));
      kept.at = first.at; if (first.date) kept.date = first.date; if (first.log_date) kept.log_date = first.log_date;
      kept.url = first.url; kept.src = first.src; if (first.review_source) kept.review_source = first.review_source;
      kept.x_posts = [...new Set([...(kept.x_posts || []), ...postIds(first)])];
      if (first.x_post) kept.x_post = first.x_post; else delete kept.x_post;
      if (first.time_known !== undefined) kept.time_known = first.time_known;
      kept.first_report = first.id;
    }
    kept.folded_rows = [...new Set([...(kept.folded_rows || []), ...others.map((o) => o.id)])];
    const drop = new Set(others);
    box.history = box.history.filter((h) => !drop.has(h));
    out.push({ box: box.id, kept: kept.id, folded: others.map((o) => o.id), at: { from: before.at, to: kept.at } });
    if (log) log(`same claim: [${box.id}] ${kept.id} keeps ${others.length} same-event row(s) as updates (${others.map((o) => o.id).join(", ")}); time ${before.at} → ${kept.at}`);
  }
  return out;
}

// road: the Road data (mutated). cache: same-event cache ({ entries } or the entries object). Returns the list of collapses.
function collapseSameEvent(road, cache, opts = {}) {
  const entries = entriesOf(cache);
  const out = [];
  for (const c of (road && road.categories) || []) if (BOXES.includes(c.id)) out.push(...collapseBox(c, entries, opts.log));
  return out;
}

// ── Newest milestone leads its card (6 Dec, Tusk/Bernardo) ──────────────────────────────────────────────────────────
// A static fire is a milestone, but a single-engine firing and a later all-engine (full-duration) firing are two different
// events. The checker had filed every report of the 5 Dec six-engine firing under the earlier single-engine row (feed items
// with event_card = that row), so the card still led with the single-engine test. Rule (every vehicle, every flight):
//   - reports in the Static box (row updates, feed items, and review sources passed in) of a DIFFERENT firing class than
//     their row (single vs all-engine), newer than it and within 4 days, are ONE new event row of their own;
//   - the event's time/day is the earliest report's; its link and credit are the earliest report's (a row's time is its link's time); the strongest source (SpaceX first, then a
//     tier-1 outlet, then the rest; the earliest wins a tie); every report is kept as a same_event update;
//   - the row carries the same milestone (never a new push key), so the history's newest-first order makes it lead and the
//     older firing becomes an earlier row. Idempotent: a second pass finds the row by id and only adds missing reports.
const MULTI_RE = /\b(?:six|6|three|3|33|all[- ](?:six|6|three|3|33))[- ]engines?\b|\bfull[- ]duration\b|\bfull[- ]length\b|\ball (?:six|6|three|3|33) (?:engines|raptors)\b/i;
const SINGLE_RE = /\b(?:single|one|1)[- ]engine\b|\bdeorbit burn\b/i;
function fireClass(t) { const s = String(t || ""); if (MULTI_RE.test(s)) return "multi"; if (SINGLE_RE.test(s)) return "single"; return null; }
const NUMW = { "6": "six", "3": "three", "33": "33" };
function engineWord(texts, veh) {
  for (const t of texts) { const m = String(t).match(/\b(six|6|three|3|33)[- ]engines?\b|\ball (six|6|three|3|33)\b/i); if (m) { const w = (m[1] || m[2]).toLowerCase(); return NUMW[w] || w; } }
  return /^S/.test(veh || "") ? "six" : "33";
}
const vName = (v) => (/^S/.test(v) ? "Ship " : "Booster ") + String(v).slice(1);
const handleOf = (u) => String((u && (u.src || u.handle_or_outlet || (u.x_post && u.x_post.author && u.x_post.author.username))) || "").replace(/^@/, "")
  || ((String((u && u.url) || "").match(/x\.com\/([^/]+)\/status/) || [])[1] || "");
function strength(u) { const h = handleOf(u).toLowerCase(); if (h === "spacex") return 0; if (Number(u && u.tier) === 1 || /nasaspaceflight|nsf\b/i.test(h)) return 1; return 2; }
const ukDay = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" }) : ""; };
function namesVehicle(t, veh) { const n = String(veh).slice(1), k = veh[0] === "S" ? "(?:Ship|Starship|S)" : "(?:Booster|Super Heavy|B)"; return new RegExp("\\b" + k + "\\s*" + n + "\\b(?!\\.\\d)", "i").test(TA.stripTestArticles(String(t || ""))); }
function leadNewestMilestone(road, opts = {}) {
  const out = [], log = opts.log || (() => {});
  const box = ((road && road.categories) || []).find((c) => c && c.id === "static");
  if (!box) return out;
  const feed = (road.feed_items || []);
  for (const row of [...(box.history || [])]) {
    if (!row || !row.milestone || row.milestone.type !== "static_fire" || row.split_from) continue;
    const veh = vehicleOf(row), rc = fireClass(row.card_text || row.text);
    if (!veh || !rc) continue;
    const t0 = ms(row), until = t0 + 4 * 864e5;
    const other = (t) => { const c = fireClass(t); return c && c !== rc; };
    const reps = [];
    const add = (r) => { if (!r || !r.url || reps.some((x) => samePost(x.url, r.url))) return; reps.push(r); };
    for (const u of row.updates || []) if (other(u.card_text || u.text) && ms(u) > t0) add({ at: u.at, text: u.card_text || u.text, url: u.url, src: u.src, tier: u.tier, from: "update" });
    for (const f of feed) if (f && f.box === "static" && other(f.body || f.text) && namesVehicle(f.body || f.text, veh) && ms(f) > t0 && ms(f) <= until)
      add({ at: f.at, text: f.body || f.text, url: f.url, src: f.src, from: "feed", feed_id: f.id });
    for (const s0 of opts.sources || []) { const t = s0.text || ""; const at = s0.published_utc || s0.at;
      if (s0.kind === "x_post" && other(t) && namesVehicle(t, veh) && Date.parse(at) > t0 && Date.parse(at) <= until && t.length < 400)
        add({ at, text: t.replace(/\s*https?:\/\/\S+/g, "").replace(/[\u2190-\u21FF\u2B00-\u2BFF\u{1F300}-\u{1FAFF}\uFE0F]/gu, "").replace(/^[A-Z ]{4,}:\s*/, "").trim(), url: s0.url, src: "@" + (s0.handle_or_outlet || handleOf(s0)), tier: Number(s0.tier) || 2, from: "source" }); }
    if (!reps.length) continue;
    reps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const first = reps[0], lead = reps.slice().sort((a, b) => strength(a) - strength(b) || Date.parse(a.at) - Date.parse(b.at))[0];
    const id = "x-" + (String(first.url).match(/(\d{15,20})/) || [])[1];
    const full = reps.some((r) => /\bfull[- ](?:duration|length)\b/i.test(r.text));
    const text = `${vName(veh)} fired all ${engineWord(reps.map((r) => r.text), veh)} engines in a ${full ? "full-length " : ""}static fire.`;
    let ev = box.history.find((h) => h && h.id === id), changed = false;
    if (!ev) { changed = true;
      ev = { id, date: ukDay(first.at), log_date: ukDay(first.at), at: first.at, time_known: true, text, card_text: text, log_text: text, x_text: text,
        status_line: `${vName(veh)} static fire done.`, url: first.url, src: first.src, best_source: { url: lead.url, src: lead.src }, trust: "trusted", stage: "static", hardware: veh, flight: row.flight, // the row's time is its link's post time (test-trip-live); the strongest source (SpaceX) is best_source
        milestone: { ...row.milestone, phase: "completed", firing: rc === "single" ? "multi" : "single" }, complete: true,
        first_report: first.url, split_from: row.id, lead_rule: "newest-milestone", no_push: true, updates: [] };
      box.history.push(ev);
    }
    for (const r of reps) if (!(ev.updates || []).some((u) => samePost(u.url, r.url)) && (changed = true))
      ev.updates.push({ date: ukDay(r.at), at: r.at, text: r.text, card_text: r.text, url: r.url, src: r.src, ...(r.tier ? { tier: r.tier } : {}), same_event: true, ...(samePost(r.url, ev.url) ? { own_post: true } : {}) });
    ev.updates.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    ev.x_posts = [...new Set([...(ev.x_posts || []), ...reps.map((r) => (String(r.url).match(/(\d{15,20})/) || [])[1]).filter(Boolean)])];
    const keep = (row.updates || []).filter((u) => !(other(u.card_text || u.text) && ms(u) > t0));
    if (keep.length !== (row.updates || []).length) { row.updates = keep; changed = true; }
    for (const f of feed) if (reps.some((r) => r.feed_id === f.id) && f.event_card !== ev.id) { f.event_card = ev.id; changed = true; }
    if (!changed) continue;
    out.push({ box: "static", vehicle: veh, lead: ev.id, from: row.id, reports: reps.length, link: ev.url, best: lead.url });
    log(`newest milestone: [static] ${ev.id} (${text}) leads ${veh}; ${reps.length} report(s), link ${ev.url}, strongest ${lead.url}; ${row.id} becomes an earlier row`);
  }
  if (out.length) box.history.sort((a, b) => ms(b) - ms(a));
  syncLeadPills(road, box);
  return out;
}
// The card headline and Page 1 pill come from road.review (regenerated every run before this step), so every lead row also
// gets its own review pill as the vehicle's next round ("Round 2 · 5 Dec | Ship 43 fired all six engines …"), linked to the
// lead row. Idempotent; review data only, never a push.
function syncLeadPills(road, box) {
  const pills = road && road.review && Array.isArray(road.review.pills) ? road.review.pills : null;
  if (!pills) return 0;
  let n = 0;
  for (const ev of box.history || []) {
    if (!ev || ev.lead_rule !== "newest-milestone" || !ev.hardware) continue;
    const veh = ev.hardware, fl = ev.flight, id = `pill-${veh}-static-f${fl}-lead-${ev.id}`;
    const mine = pills.filter((p) => p && p.box === "static" && p.vehicleId === veh && Number(p.flight) === Number(fl) && p.id !== id);
    const round = 1 + mine.reduce((m, p) => Math.max(m, Number((String(p.label || "").match(/Round (\d+)/) || [])[1]) || 1), 0);
    const pill = { id, box: "static", vehicle: vName(veh), vehicleId: veh, flight: fl, label: `Round ${round} · ${ev.date}`, text: ev.card_text || ev.text, url: ev.url, links: 1,
      at: ev.at, endAt: ev.at, sources: [{ url: ev.url }], sourceId: ev.id, sourceDate: ev.date, cardId: `rtf-static-${veh}`, beatId: ev.id, beatDate: ev.date, lead_rule: "newest-milestone" };
    const i = pills.findIndex((p) => p && p.id === id);
    if (i < 0) { pills.push(pill); n++; } else if (JSON.stringify(pills[i]) !== JSON.stringify(pill)) { pills[i] = pill; n++; }
  }
  // the Page 1 box line follows the newest lead too, when it still names the older firing ("Ship 43 completed a single-engine…")
  const newest = (box.history || []).filter((h) => h && h.lead_rule === "newest-milestone").sort((a, b) => ms(b) - ms(a))[0];
  if (newest && newest.milestone && box.latest && fireClass(box.latest) && fireClass(box.latest) !== newest.milestone.firing && namesVehicle(box.latest, newest.hardware)) {
    const m = String(newest.text).match(/^(.*? fired all \S+ engines)/), line = m ? m[1] + "." : newest.text;
    if (box.latest !== line) { box.latest = line; n++; }
  }
  return n;
}
// ── Rollback confirmation (7 Dec, S43) ─────────────────────────────────────────────────────────────────────────────
// "Ship 43 expected to roll back" / "heads back to production site" is a trip in progress: it stays a non-card row (display
// notify_only), its status line never says the rollback is done. Only a later post that SAYS it happened ("Ship 43 rolled back
// to the Production Site after its static fire campaign at Massey's.", feed news-mxcqrgy0-f2142b) confirms it: that report is
// kept under the trip row as a history_only update and the row's status line becomes "Ship 43 rolled back to the production
// site." It never leads the test card and never moves the box summary (latest / log_latest). Data only, never a push.
const BACK_DONE = /\b(?:rolled back|arrived back|is back|was back|returned)\b/i;
const BACK_HEDGE = /\b(?:expected|due to|set to|about to|preparing|ahead of|soon|will|could|may|might|heads?|headed|heading|going|returning|en route|on (?:its|the) way)\b/i;
const BACK_PLACE = /\b(production site|build site|mega ?bay ?\d?|high bay)\b/i;
function backPlace(t) { const m = String(t || "").match(BACK_PLACE); if (!m) return null; const p = m[1].toLowerCase().replace(/mega ?bay ?(\d?)/, (x, n) => `Mega Bay${n ? " " + n : ""}`); return /^Mega/.test(p) ? p : `the ${p}`; }
function confirmRollbacks(road, opts = {}) {
  const RRs = require("./road-rules.js"), log = opts.log || (() => {}), out = [];
  const feed = (road && road.feed_items) || [];
  for (const box of ((road && road.categories) || []).filter((c) => c && (c.id === "static" || c.id === "cryo"))) {
    for (const h of box.history || []) {
      if (!h || !h.hardware || !RRs.isReturnText(h.text)) continue;
      const done = BACK_DONE.test(h.text) && !BACK_HEDGE.test(h.text);
      const want = done ? "history_only" : (RRs.testBoxDisplay(box.id, h.text) || "notify_only");
      let changed = false;
      if (!h.display) { h.display = want; changed = true; }
      if (done || h.rollback_confirmed) { if (changed) out.push({ box: box.id, id: h.id, tag: h.display }); continue; }
      const veh = h.hardware, t0 = ms(h);
      const hit = feed.filter((f) => f && f.body && namesVehicle(f.body, veh) && BACK_DONE.test(f.body) && !BACK_HEDGE.test(f.body) && ms(f) >= t0 - 3600e3 && ms(f) <= t0 + 48 * 3600e3)
        .sort((a, b) => ms(a) - ms(b))[0];
      if (!hit) { // unconfirmed: the status line may not claim the trip is over
        if (h.status_line && /\b(?:rolled back|returned|is back|done|complete\w*)\b/i.test(h.status_line)) { h.status_line = `${vName(veh)} heading back${backPlace(h.text) ? " to " + backPlace(h.text) : ""}.`; changed = true; }
        if (changed) out.push({ box: box.id, id: h.id, tag: h.display });
        continue;
      }
      if (!(h.updates || []).some((u) => samePost(u.url, hit.url) && u.rollback_confirmed))
        h.updates = [...(h.updates || []), { date: ukDay(hit.at), at: hit.at, text: hit.body, card_text: hit.body, url: hit.url, src: hit.src, phase: "completed", same_event: true, display: "history_only", rollback_confirmed: true }];
      const place = backPlace(hit.body) || backPlace(h.text);
      h.status_line = `${vName(veh)} rolled back${place ? " to " + place : ""}.`;
      h.rollback_confirmed = { url: hit.url, at: hit.at };
      out.push({ box: box.id, id: h.id, confirmed_by: hit.id || hit.url, status_line: h.status_line });
      log(`rollback confirmed: [${box.id}] ${h.id} (${veh}) by ${hit.id || hit.url}; status line "${h.status_line}"; never the card lead, no push`);
    }
  }
  return out;
}
function samePost(a, b) { const x = (String(a || "").match(/(\d{15,20})/) || [])[1], y = (String(b || "").match(/(\d{15,20})/) || [])[1]; return !!x && x === y; }

module.exports = { confirmRollbacks, collapseSameEvent, groupsOf, vehicleOf, claimClass, postIds, verdict, eligible, WIN, leadNewestMilestone, fireClass, syncLeadPills };
