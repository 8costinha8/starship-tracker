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

module.exports = { collapseSameEvent, groupsOf, vehicleOf, claimClass, postIds, verdict, eligible, WIN };
