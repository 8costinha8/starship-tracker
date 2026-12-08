/* Road display + data rules shared by the app (window.RoadRules) and the checker (require). Pure. 24 Nov 2026,
   tracker-2026-11-24-road-list-consistency (Tusk sweep #1–#6, Bernardo's STICKY COMPLETE rule). Every rule is general (all flights).
   1. headlineEligible: an unverified / single-source update, or an arrival / move, never becomes a card's headline or a
      completion; category rows read the category summary (app.js boxLine).
   1b. STICKY COMPLETE: once a test box (cryo, raptor, static) is Complete it stays Complete; a later extra run or a later
      unverified post only lands in Updates (mergeStatus for display, stickyRoad for the checker's write).
   2. photoFits: a picture attached to an event comes from a post within PHOTO_WIN of the event and before the vehicle's next
      milestone; rowUrl: a history row links to the post that states its text; photoIso: a photo is dated by its own post.
   3. direction / directionFlip: moves read direction ("left …", "… exit", "from …" = away; "to / headed / arrived" = towards);
      a rewrite that flips the source's direction is held for needs-review.
   5. statusText / mergeStatus: ONE status → label mapping (hero, Page 2 headers, cards).
   6. mergeRows: the same vehicle + the same action within MERGE_MS (2 h) is one row (earliest time, its post); the same move to
      the same destination within MOVE_MERGE_MS (3 days) is one row too. Rows stay in strict time order (newest first).
   PENDING: entries Bernardo is still deciding on are never moved, merged or dropped by these rules. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.RoadRules = factory(); })(typeof self !== "undefined" ? self : this, function () {
  // S43 Pad card (26–28 Oct): the merge (headline = chopstick lift at Pad 2) is on the preview pending Bernardo's yes (24 Nov 13:11);
  // until then no rule, guard or lock audit moves, merges, drops or edits these entries.
  const PENDING = new Set(["f16-s43-2115315741709001123", "f16-s43-2115205843880992791", "f16-s43-2114880263264346277", "f16-s43-2114798577293635905"]);
  const H = 3600e3, MERGE_MS = 2 * H, MOVE_MERGE_MS = 3 * 864e5, PHOTO_WIN = 36 * H, PHOTO_LEAD = 12 * H;
  const TEST_BOXES = ["cryo", "raptor", "static"]; // STICKY applies to test categories (cryo, engines, static fire); Pad activity is ongoing work, not a test
  const RANK = { none: 0, pending: 0, progress: 1, done: 2, complete: 2 };
  const STATUS_TEXT = { none: "Not yet", pending: "Not yet", progress: "In progress", done: "Complete", complete: "Complete" };
  const DONE_LABEL = { cryo: "Complete", raptor: "Installed", static: "Complete", pad: "Complete", faa: "Confirmed", date: "Confirmed" };
  function statusText(status, id) { return status === "done" || status === "complete" ? (DONE_LABEL[id] || "Complete") : (STATUS_TEXT[status] || status || "Not yet"); }
  // display: the box's own data status and the Flight Log's status, the stronger wins for a test box (sticky, never downgraded)
  function mergeStatus(dataStatus, flogStatus, id) {
    if (!TEST_BOXES.includes(id) && id !== "pad") return flogStatus || dataStatus; // pad: one mapping too (data "progress" = In progress), see #5
    const a = RANK[dataStatus] ?? -1, b = RANK[flogStatus] ?? -1;
    return a >= b ? (dataStatus || flogStatus) : flogStatus;
  }
  // checker: next road.json never downgrades a test box that was Complete in the previous one
  function stickyRoad(prev, next) {
    const kept = [];
    if (!prev || !next || prev.flight !== next.flight) return kept;
    for (const c of next.categories || []) {
      if (!TEST_BOXES.includes(c.id)) continue;
      const p = (prev.categories || []).find((x) => x.id === c.id);
      if (p && (p.status === "done" || p.status === "complete") && !(c.status === "done" || c.status === "complete")) { kept.push({ cat: c.id, from: c.status, to: p.status }); c.status = p.status; if (p.latest && /nothing reported/i.test(String(c.latest || ""))) c.latest = p.latest; }
    }
    return kept;
  }
  const MOVE_RE = /\b(arriv\w*|headed|heading|heads|moved?|moving|rolled|rolls?|left|leav\w*|return\w*|entered|transport\w*|is (?:now )?at|back (?:at|to|in))\b/i;
  const isMoveText = (t) => MOVE_RE.test(String(t || "")) && !/\b(cryo|static fire|stacked|installed|fired)\b.*\b(complet|done|finish)/i.test(String(t || ""));
  const unverified = (u) => !!(u && (u.unverified === true || /single[- ]source/i.test(String(u.note || "")) || u.trust === "unconfirmed"));
  function headlineEligible(u) { return !!u && !unverified(u) && !NONEVENT.test(String(u.card_text || u.text || "")); } // 8 Dec (R5): a non-event ("no visible testing") never takes the headline
  // an arrival / move is never a completion
  function fixMovePhase(u) { if (u && u.phase === "completed" && /\b(arriv\w*|headed|moved|rolled|left|is at|returned)\b/i.test(String(u.text || "")) && !/\b(complet\w*|finish\w*|done)\b/i.test(String(u.text || ""))) { u.phase = "progress"; return true; } return false; }
  const PLACE = /massey'?s?|mega ?bay ?\d?|pad ?\d|launch (?:site|pad|mount)|production(?: site)?|build site|cryo (?:stand|station)|highway ?4|rocket garden|sanchez|starfactory/i;
  // { dir: "to" | "from" | null, place }
  function direction(text) {
    const t = String(text || "");
    let m = t.match(new RegExp(`\\b(?:to|towards?)\\s+(?:the\\s+)?(${PLACE.source})(?:'s)?\\s+(?:exit|gate)\\b`, "i")) || t.match(new RegExp(`\\b(?:left|leaving|leaves|departed|exited|out of|from|away from)\\s+(?:the\\s+)?(${PLACE.source})`, "i"));
    if (m) return { dir: "from", place: norm(m[1]) };
    const all = [...t.matchAll(new RegExp(`\\b(?:to|towards?|for|at|into|onto|entered|arrived (?:at|in)|reached)\\s+(?:the\\s+)?(${PLACE.source})`, "ig"))];
    m = all.length ? all[all.length - 1] : null; // the final destination ("entered Highway 4 for Massey's" → Massey's)
    if (m && MOVE_RE.test(t)) return { dir: "to", place: norm(m[1]) };
    return { dir: null, place: null };
  }
  const norm = (p) => String(p || "").toLowerCase().replace(/'s?$/, "").replace(/\s+/g, " ").replace(/^mega ?bay/, "mega bay").replace(/^massey'?s?/, "massey");
  // a rewrite whose direction contradicts its source (same place): true
  function directionFlip(source, rewrite) {
    const a = direction(source), b = direction(rewrite);
    if (!a.dir || !b.dir || a.dir === b.dir) return false;
    return !a.place || !b.place || a.place.split(" ")[0] === b.place.split(" ")[0];
  }
  // X status id → ms (snowflake); null if not an X status URL
  function snowMs(url) { const m = String(url || "").match(/status\/(\d{15,20})/); if (!m) return null; try { return Number((BigInt(m[1]) >> 22n) + 1288834974657n); } catch { return null; } }
  function photoIso(postUrl) { const t = snowMs(postUrl); return t ? new Date(t).toISOString() : null; }
  // the picture's post is close to the event and before this vehicle's next milestone
  function photoFits(e, events, photoUrl) {
    const t = snowMs(photoUrl || (e && e.x_post && e.x_post.url) || (e && e.image_src)), at = Date.parse((e && e.at) || "");
    if (!t || !Number.isFinite(at)) return true;
    if (t < at - PHOTO_LEAD || t > at + PHOTO_WIN) return false;
    const nextMs = (events || []).filter((x) => x && x.milestone && x.id !== e.id && Date.parse(x.at) > at).map((x) => Date.parse(x.at)).sort((a, b) => a - b)[0];
    return !(nextMs && t > nextMs);
  }
  // history row link: the post that states the text
  function rowUrl(h, photoUrl) { return (h && h.url) || photoUrl || ""; }
  // action key for one vehicle's history rows
  function actionKey(text) {
    const t = String(text || "").toLowerCase();
    if (/\bcryo\b/.test(t) && /\b(began|begun|begin|started|start|under ?way|in progress|underway|kicked off)\b/.test(t)) return "cryo_start";
    if (/\b(placed|lifted|set|installed|moved)\b.*\b(on|onto)\b.*\b(cryo )?stand\b/.test(t)) return "on_stand";
    if (/\b(completed|finished|wrapped up|done with)\b.*\bcryo\b/.test(t)) return "cryo_done";
    const d = direction(text);
    if (d.dir === "to" && /\b(arriv\w*|reached|is (?:now )?at)\b/.test(t)) return "at:" + d.place;
    if (d.dir) return d.dir + ":" + d.place;
    if (/\b(rolled out|entered highway ?4|headed|moved|heading)\b/.test(t) && /massey/.test(t)) return "to:massey";
    return null;
  }
  const rowMs = (u) => Date.parse((u && (u.at || u.iso)) || "") || 0;
  // rows: one card's history rows (one vehicle, one box). Returns { rows (newest first), merged: [[keptId|url, droppedUrl]] }
  function mergeRows(rows) {
    const asc = (rows || []).slice().sort((a, b) => rowMs(a) - rowMs(b)), out = [], merged = [];
    for (const u of asc) {
      const k = PENDING.has(u && u.id) ? null : actionKey(u && (u.card_text || u.text));
      const win = k && /^(to|from):/.test(k) ? MOVE_MERGE_MS : MERGE_MS;
      const isMove = (x) => /^(to|from|at):/.test(x || "");
      // a move merges only with the latest move row (no other move in between: a real second trip stays)
      const cand = k && isMove(k) ? out.slice().reverse().find((x) => isMove(x._k)) : k ? out.slice().reverse().find((x) => x._k === k) : null;
      const prev = cand && cand._k === k && rowMs(u) - rowMs(cand) <= win && !cand.done_row && !u.done_row && !u.event_row && !PENDING.has(cand.id) ? cand : null;
      if (prev) { merged.push([prev.url || prev.text, u.url || u.text]); if (!prev.url && u.url) prev.url = u.url; continue; }
      out.push({ ...u, _k: k });
    }
    return { rows: out.map(({ _k, ...u }) => u).sort((a, b) => rowMs(b) - rowMs(a)), merged };
  }
  // 7. condenseRows (29 Nov, Bernardo: "semi synthesized" Earlier updates; every flight, every card). ONE pool of a card's
  //    Earlier-updates rows (review beats, history, raw updates, single-source rows, in any mix) is condensed ONCE, after
  //    every row has been added. Two rows are one when they make the same claim (claimKey) on the same card (the caller
  //    passes one card's rows: one vehicle + one box) and
  //      - both timed: within the claim's window — CLAIM_WIN.instant 2 h (on stand, test started …), CLAIM_WIN.move 3 days
  //        (to / from / at a place), CLAIM_WIN.done 36 h (completions), or
  //      - either is day-only (no clock time): the same UK calendar day,
  //    or, with no claim class, they read the same words (identical normalised text) within 36 h (same or next UK day).
  //    Kept row = best source (review beat > NSF > other > single source), then earliest; its own text, link and time stay
  //    together, and every dropped row's link is carried on the kept row's `merged` list (nothing silently lost).
  //    PENDING rows, a demoted completing headline (done_row) and a completion record (event_row) are never dropped.
  //    Output keeps the input order (callers sort for display).
  const CLAIM_WIN = { instant: MERGE_MS, move: MOVE_MERGE_MS, done: 36 * H, same_text: 36 * H };
  const ukDayFmt = typeof Intl !== "undefined" ? new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }) : null;
  const MON3 = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const isTimed = (u) => !!(u && u.at && String(u.at).length > 10 && Number.isFinite(Date.parse(u.at)) && u.time_known !== false);
  // UK calendar day as "MM-DD" (year-agnostic: one card's rows are weeks apart, never a year)
  function ukDay(u) {
    if (!u) return null;
    if (isTimed(u) && ukDayFmt) { const p = ukDayFmt.formatToParts(new Date(u.at)); const g = (t) => (p.find((x) => x.type === t) || {}).value; return `${g("month")}-${g("day")}`; }
    const iso = String(u.at || "").match(/^\d{4}-(\d\d)-(\d\d)$/);
    if (iso) return `${iso[1]}-${iso[2]}`;
    const m = String(u.date || u.log_date || "").match(/(\d{1,2})(?:[–-]\d{1,2})?\s+([A-Za-z]{3})/);
    if (m && MON3.includes(m[2].toLowerCase())) return `${String(MON3.indexOf(m[2].toLowerCase()) + 1).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
    return null;
  }
  const dayIndex = (d) => { if (!d) return null; const [mm, dd] = d.split("-").map(Number); return Date.UTC(2000, mm - 1, dd) / 864e5; };
  const textOf = (u) => String((u && (u.card_text || u.text)) || "");
  const normText = (t) => String(t || "").toLowerCase().replace(/^\d{1,2}(?:[–-]\d{1,2})? [a-z]{3}:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim();
  // claim class for condensing: actionKey, plus completions in either word order ("Cryo proof testing completed …")
  function claimKey(u) {
    const t = textOf(u).toLowerCase();
    if (/\bcryo\b[^.]*\b(completed|complete|finished|wrapped up|done)\b|\b(completed|finished|wrapped up|done with)\b[^.]*\bcryo\b/.test(t)) return "cryo_done";
    if (/\bstatic fire\b[^.]*\b(completed|complete|finished|done)\b|\b(completed|finished)\b[^.]*\bstatic fire\b/.test(t)) return "static_done";
    return actionKey(textOf(u));
  }
  const claimWin = (k) => (/_done$/.test(k) ? CLAIM_WIN.done : /^(to|from|at):/.test(k) ? CLAIM_WIN.move : CLAIM_WIN.instant);
  const NSF_RE = /nasaspaceflight|\bnsf\b/i;
  const singleSource = (u) => !!(u && (u.single_source || unverified(u) || /^single source$/i.test(String(u.review_source || ""))));
  // 0 beat (review layer) · 1 NSF · 2 other · 3 single source
  function sourceRank(u) {
    if (!u) return 9;
    if (singleSource(u)) return 3;
    if (/^beat-/.test(String(u.id || "")) || u.beat === true) return 0;
    if (NSF_RE.test(`${u.review_source || ""} ${u.handle || ""} ${u.src || ""} ${u.url || ""}`)) return 1;
    return 2;
  }
  const sticky = (u) => !!(u && (u.done_row || u.event_row || PENDING.has(u.id)));
  function sameClaim(a, b) {
    if (a === b) return false;
    const ta = isTimed(a), tb = isTimed(b);
    const na = normText(textOf(a)), nb = normText(textOf(b));
    const ka = claimKey(a), kb = claimKey(b);
    // the same words: one row within the claim's own window (a real repeat days later stays), 36 h when no claim class
    if (na && na === nb && !ka) {
      if (!ta || !tb) { const da = dayIndex(ukDay(a)), db = dayIndex(ukDay(b)); return da != null && db != null && Math.abs(da - db) <= 1; }
      return Math.abs(rowMs(a) - rowMs(b)) <= CLAIM_WIN.same_text;
    }
    if (!ka || ka !== kb) return false;
    // a pill-headline span (at→endAt, or span_start/span_end) covers a same-claim row on any day in the visit
    // (S43 "Completed two cryo proof tests… 22–26 Oct" vs the 23 Oct "Cryo proof testing completed…" beat)
    const spans = [spanDaysOf(a), spanDaysOf(b)];
    if (spans[0] || spans[1]) {
      const da = ukDay(a), db = ukDay(b);
      if (spans[0] && db && db >= spans[0][0] && db <= spans[0][1]) return true;
      if (spans[1] && da && da >= spans[1][0] && da <= spans[1][1]) return true;
    }
    if (!ta || !tb) { const da = ukDay(a), db = ukDay(b); return !!da && da === db; }
    return Math.abs(rowMs(a) - rowMs(b)) <= claimWin(ka);
  }
  function spanDaysOf(u) {
    if (!u) return null;
    const a = u.span_start || (u.endAt && u.at) || null, b = u.span_end || u.endAt || null;
    if (!a || !b) return null;
    const da = ukDay({ at: a }), db = ukDay({ at: b });
    if (!da || !db) return null;
    return da <= db ? [da, db] : [db, da];
  }
  function condenseRows(rows) {
    const list = (rows || []).filter(Boolean);
    const order = list.map((u, i) => ({ u, i })).sort((x, y) => ((sticky(y.u) ? 1 : 0) - (sticky(x.u) ? 1 : 0)) || (sourceRank(x.u) - sourceRank(y.u))
      || ((isTimed(x.u) ? rowMs(x.u) : Infinity) - (isTimed(y.u) ? rowMs(y.u) : Infinity)) || (x.i - y.i));
    const groups = [];
    for (const { u, i } of order) {
      const g = PENDING.has(u.id) ? null : groups.find((g) => !PENDING.has(g.lead.id) && !(sticky(u) && sticky(g.lead)) && g.rows.some((x) => sameClaim(x, u)));
      if (g) g.rows.push(u); else groups.push({ lead: u, i, rows: [u] });
    }
    const dropped = [];
    const out = groups.sort((a, b) => a.i - b.i).map((g) => {
      if (g.rows.length === 1) return g.lead;
      const extra = g.rows.slice(1).flatMap((x) => [{ url: x.url || "", text: textOf(x), at: x.at || x.date || "" }, ...((x.merged || []).filter((m) => m && typeof m === "object"))]); // a dropped row's own merged links travel too
      dropped.push(...extra.map((x) => [g.lead.url || textOf(g.lead), x.url || x.text]));
      const seenUrl = new Set([g.lead.url, ...((g.lead.merged || []).map((m) => (m && m.url) || m))].filter(Boolean));
      const merged = [...(g.lead.merged || []), ...extra.filter((x) => !x.url || !seenUrl.has(x.url))];
      return { ...g.lead, merged };
    });
    return { rows: out, merged: dropped };
  }
  // 8. Pad scope (29 Nov, Bernardo: Page 1 Pad box said "Work continued on Pad 1." on Flight 16). The Pad box's summary and status come
  //    from the CURRENT flight's pad (road.pad, default "Pad 2") and never from another pad's items. Same rule as app.js rtfCards
  //    `otherPad` and review-rules detectVehicle: text/hardware that names a pad number which is not this flight's pad is another pad's.
  //    padScoped(road, cat) is pure (render time, app.js useRoad); fixPadSummary(road, log) writes it (checker, every run).
  const padName = (road) => String((road && road.pad) || "Pad 2");
  const padRe = (road) => new RegExp("\\b" + padName(road).replace(/\s+/, "[- ]?") + "\\b", "i");
  const isOtherPad = (text, road, hardware) => { const t = `${hardware || ""} ${text || ""}`; return /\bpad[- ]?(\d)\b/i.test(t) && !padRe(road).test(t); };
  function padScoped(road, cat) {
    if (!cat || cat.id !== "pad") return null;
    const mine = (cat.history || []).filter((h) => h && h.kind !== "check" && !h.feed_hide && h.trust !== "unconfirmed" && !(Number.isInteger(h.flight) && Number.isInteger(road.flight) && h.flight > road.flight)
      && !isOtherPad(`${h.text || ""} ${h.card_text || ""}`, road, h.hardware));
    const newest = mine.slice().sort((a, b) => rowMs(b) - rowMs(a))[0] || null;
    const bad = (t) => !!t && isOtherPad(t, road);
    const latest = cat.latest, logLatest = cat.log_latest;
    const out = { latest, log_latest: logLatest, status: cat.status };
    if (bad(latest)) out.latest = newest ? String(newest.text || newest.card_text).slice(0, 160) : "Nothing reported yet";
    if (bad(logLatest)) out.log_latest = newest ? String(newest.status_line || newest.log_text || newest.text || newest.card_text).slice(0, 160) : "Nothing reported yet";
    // status: In progress only when this flight's pad has an item (a status set by another pad's post is not this box's)
    if (!newest && (cat.status === "progress") && (bad(latest) || bad(logLatest))) out.status = "none";
    return out;
  }
  function fixPadSummary(road, log) {
    let changed = false;
    for (const c of (road && road.categories) || []) {
      const f = padScoped(road, c); if (!f) continue;
      for (const k of ["latest", "log_latest", "status"]) if (f[k] !== c[k]) { if (log) log(`pad scope: [pad] ${k} "${String(c[k]).slice(0, 50)}" is another pad's → "${String(f[k]).slice(0, 50)}"`); c[k] = f[k]; changed = true; }
    }
    return changed;
  }

  // 8. Headline relevance (29 Nov, Bernardo: "the latest update being just returned to mega at
  //    make so the card text on the main card at the top is nothing relevant to the cryo, how can
  //    we fix this? So the text at the top always stays relevant?"). Page 2 current-flight card
  //    main text = the newest Page 1 review pill for that card (pill.cardId === card id, same
  //    flight), never categories[].latest. A newest post that is only a return / roll / move does
  //    not take the top line just because it is newest. PENDING or unverified / single-source
  //    pills are not used (Pad · Ship 43 stays as today).
  const BOX_RELEVANT = {
    cryo: /\bcryo\b|\bproof tests?\b|\bambient pressure test\b/i,
    raptor: /\braptors?\b|\bengines?\b|\binstallation\b/i,
    static: /\bstatic fires?\b/i,
    pad: /\bpad\b|\bchopsticks?\b|\bpusher\b|\btower\b|\bdeluge\b|\blaunch mount\b/i
  };
  function isOffCategoryMove(text, box) {
    const t = String(text || "");
    if (!isMoveText(t)) return false;
    const re = BOX_RELEVANT[box];
    return !(re && re.test(t));
  }
  // 8 Dec (SPEC R5, D6): a non-event ("showed no visible testing", "nothing seen", "still waiting") never leads a card while a real event exists.
  const NONEVENT = /\b(?:no visible (?:testing|activity|progress)|showed no visible|nothing (?:seen|visible|to report)|still waiting|no (?:update|news|activity) (?:yet|seen))\b/i;
  // 8 Dec (SPEC R4/R6, D4/D6/D8): once a card's step is done, the rows that were only preparation for it ("fuelling started ahead of ...", TFR / airspace
  // closures, "preparing", "lifted onto the cryo stand", "due to receive ...", "under way", "potential ...") fold away (history_only in effect: kept in the data,
  // not shown), and a card shows at most 3 rows. Display only: stored rows are never edited or deleted.
  const PREP_ROW = /\b(?:fuel(?:l)?ing|propellant loading|tanking|TFRs?|temporary flight restrictions?|airspace closures?|road closures?|preparing|preparation|potential|ahead of|lifted onto the cryo stand|moved to the cryo stand|due to (?:receive|get|be)|will (?:receive|get|be)|expected to|under way|underway|heads? to|headed to)\b/i;
  const MAX_ROWS = 3;
  // 8 Dec (SPEC D10): the rows that report one chopstick lift ("rolled to Pad 2 for chopstick tests", "lifted ... to the top of the tower", "airborne on the chopsticks") are one
  // item: two or more of them show as ONE row (the newest one's date and link, "<Vehicle> lifted on the chopsticks at Pad 2."). Display only: stored rows are untouched.
  const CHOP_LIFT = /\bchopsticks?\b/i, CHOP_ACT = /\b(?:lift\w*|airborne|hung|hanging|roll\w*)\b/i;
  const isChopLift = (r) => { const t = String(r.card_text || r.text || ""); return CHOP_LIFT.test(t) && CHOP_ACT.test(t); };
  function mergeChopLift(rows) {
    const lifts = rows.filter(isChopLift); if (lifts.length < 2) return rows;
    const newest = lifts.slice().sort((a, b) => (Date.parse(b.at || "") || 0) - (Date.parse(a.at || "") || 0))[0];
    const who = (String(lifts.map((r) => r.card_text || r.text).join(" ")).match(/\b(Ship|Booster) \d{1,3}\b/) || [])[0];
    const text = who ? `${who} lifted on the chopsticks at Pad 2.` : String(newest.card_text || newest.text);
    const merged = { ...newest, text, ...(newest.card_text ? { card_text: text } : {}), merged_from: lifts.length, merged: [...(newest.merged || []), ...lifts.filter((r) => r !== newest).flatMap((r) => [r, ...(r.merged || [])]).map((r) => ({ id: r.id, at: r.at, date: r.date, text: r.text, url: r.url, src: r.src }))] }; // the folded posts stay on the row (same convention as condenseRows)
    let placed = false; const out = [];
    for (const r of rows) { if (!isChopLift(r)) out.push(r); else if (!placed) { out.push(merged); placed = true; } } // the merged row takes the first (newest) lift row's place
    return out;
  }
  function tidyRows(rows, { done = false } = {}) {
    let out = (rows || []).filter((r) => r && !(r.display === "history_only") && !(NONEVENT.test(String(r.card_text || r.text || ""))));
    if (done) out = out.filter((r) => !PREP_ROW.test(String(r.card_text || r.text || "")));
    out = mergeChopLift(out);
    return out.slice(0, MAX_ROWS);
  }
  function newestPillForCard(pills, cardId, flight) {
    let mine = (pills || []).filter((p) => p && p.cardId === cardId && p.text
      && (p.flight == null || flight == null || Number(p.flight) === Number(flight)));
    { const real = mine.filter((p) => !NONEVENT.test(String(p.text))); if (real.length) mine = real; }
    mine.sort((a, b) => String(b.endAt || b.at || "").localeCompare(String(a.endAt || a.at || "")));
    return mine[0] || null;
  }
  function pillHeadlineOk(pill, main) {
    if (!pill || !String(pill.text || "").trim()) return false;
    const ids = [pill.beatId, pill.sourceId, pill.id, main && main.id].filter(Boolean);
    if (ids.some((id) => PENDING.has(id))) return false;
    if (pill.unverified || pill.single_source || unverified(pill)) return false;
    return true;
  }
  function pillDateSpan(pill) {
    if (!pill) return "";
    const lab = String(pill.label || "");
    const cut = lab.split(" · ");
    if (cut.length > 1) return cut[cut.length - 1].trim();
    if (lab) return lab.trim();
    const a = (pill.at || "").slice(0, 10), b = (pill.endAt || pill.at || "").slice(0, 10);
    if (!a) return "";
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const fmt = (iso) => { const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${Number(m[3])} ${mon[Number(m[2]) - 1]}` : iso; };
    if (!b || a === b) return lab.startsWith("From ") ? lab : fmt(a);
    const [ya, ma, da] = a.split("-"), [yb, mb, db] = b.split("-");
    if (ma === mb) return `${Number(da)}–${Number(db)} ${mon[Number(ma) - 1]}`;
    return `${fmt(a)}–${fmt(b)}`;
  }
  function lastRelevantCategoryRow(rows, box) {
    const re = BOX_RELEVANT[box];
    if (!re) return null;
    const list = (rows || []).filter((u) => u && re.test(String(u.card_text || u.text || "")) && !isOffCategoryMove(u.card_text || u.text, box));
    const rowTime = (u) => {
      const t = Date.parse(u.at || u.endAt || "");
      if (Number.isFinite(t) && t) return t;
      const d = ukDay(u);
      if (d) { const [mm, dd] = d.split("-").map(Number); return Date.UTC(2026, mm - 1, dd); }
      return 0;
    };
    const score = (u) => {
      const t = String(u.card_text || u.text || "");
      const done = /(completed|complete|finished|done)/i.test(t) ? 2 : /(proof tests?|static fire|installed)/i.test(t) ? 1 : 0;
      return done * 1e15 + rowTime(u);
    };
    list.sort((a, b) => score(b) - score(a));
    return list[0] || null;
  }
  function sameClaimText(a, b) {
    if (!a || !b) return false;
    const soft = (t) => normText(String(t || "").replace(/\b(was|were|is|are|has been|have been)\b/gi, " "));
    if (soft(a) && soft(a) === soft(b)) return true;
    return condenseRows([{ text: a, at: "2026-01-01T12:00:00.000Z", url: "u-a" }, { text: b, at: "2026-01-01T12:00:00.000Z", url: "u-b" }]).rows.length === 1;
  }

  // 29 Nov (Bernardo: Flight 17 Earlier updates are "just so clean I love them. Information
  // should be structured like that clean and short"). Earlier rows and the matching P1 pill /
  // P2 headline use the short Flight 17 pattern (vehicle name + short status). No long
  // narrative or stacked caveats in those lines.
  function vehicleNameOf(text, hint) {
    const m = String(text || "").match(/\b((?:Ship|Booster)\s+\d+)\b/i);
    if (m) return (/^ship/i.test(m[1]) ? "Ship " : "Booster ") + m[1].match(/\d+/)[0];
    const h = String(hint || "").trim();
    const id = h.match(/^([SB])(\d+)$/i);
    if (id) return (id[1].toUpperCase() === "S" ? "Ship " : "Booster ") + id[2];
    const n = h.match(/^(Ship|Booster)\s+(\d+)$/i);
    if (n) return (/^ship/i.test(n[1]) ? "Ship " : "Booster ") + n[2];
    return h;
  }
  function shortStatusText(text, vehicleHint) {
    const raw = String(text || "").replace(/[’']/g, "'").trim()
      .replace(/\bhad no visible testing \(unconfirmed\)/i, "showed no visible testing"); // 6 Dec: stored lines lose the bracket too
    if (!raw) return raw;
    const V = vehicleNameOf(raw, vehicleHint);
    const stacked = /\bthen\b|\bafter an overnight\b|\bNSF reports\b|\bmost likely\b|\bSpaceX has not\b|\bof about 12 hours\b|\bahead of the trip\b|\bthe purpose is unconfirmed\b|\ban ambient pressure test is unconfirmed\b|\bfor (?:Ship|Booster) \d+ cryo testing/i.test(raw)
      || !/^(Ship|Booster)\s+\d+/i.test(raw)
      || (raw.match(/[.!?]/g) || []).length > 1
      || raw.length > 110;
    if (V && /^(Ship|Booster)\s+\d+/i.test(raw) && !stacked) {
      return /[.!?]$/.test(raw) ? raw : raw + ".";
    }
    if (!V) return raw;
    const visitLead = /^(?:A visit|Second visit|Visit \d+) to Massey's/i.test(raw)
      || (/visit to Massey's/i.test(raw) && /unconfirmed/i.test(raw) && !/left Massey's/i.test(raw));
    if (visitLead || (/no visible testing/i.test(raw) && !/left Massey's/i.test(raw))) {
      const n = /second visit/i.test(raw) ? "second visit" : (/visit\s+(\d+)/i.test(raw) ? ("visit " + RegExp.$1) : "visit");
      return V + "'s " + n + " to Massey's showed no visible testing."; // 6 Dec (Bernardo): no "(unconfirmed)" bracket
    }
    if (/two cryo proof tests|NSF reports two tests|two tests that day/i.test(raw)) {
      return V + " completed two cryo proof tests at Massey's.";
    }
    if (/third cryo proof test/i.test(raw)) {
      return /engines were removed/i.test(raw)
        ? V + " completed a third cryo proof test after its engines were removed."
        : V + " completed a third cryo proof test at Massey's.";
    }
    if (/extended cryo proof test|about 12 hours/i.test(raw)) {
      return V + " completed one extended cryo proof test at Massey's.";
    }
    if (/completed (cryo proof testing|cryo testing)|cryo proof testing completed/i.test(raw)) {
      return V + " completed cryo testing at Massey's.";
    }
    if (/left Massey's/i.test(raw)) return V + " left Massey's.";
    const mb = raw.match(/(?:back inside|returned to|is at)\s+(Mega\s*Bay\s*[12])/i);
    if (mb) {
      const place = mb[1].replace(/mega\s*bay/i, "Mega Bay");
      if (/engine installation/i.test(raw)) return V + " returned to " + place + " for engine installation.";
      return V + " is at " + place + ".";
    }
    const ret = raw.match(/returned to\s+([^.,;]+)/i);
    if (ret) {
      const place = ret[1].replace(/\s+from\s+.*$/, "").trim();
      if (/engine installation/i.test(raw) && place) return V + " returned to " + place + " for engine installation.";
      if (place) return V + " is at " + place + ".";
    }
    if (/rolled out to Massey's/i.test(raw)) {
      const rn = Number((raw.match(/\(round\s+(\d+)\)/i) || [])[1] || 0);
      return (rn > 1) ? (V + " rolled out to Massey's (round " + rn + ").") : (V + " rolled out to Massey's.");
    }
    if (/arrived at Massey's/i.test(raw)) return V + " is at Massey's.";
    if (/began cryo testing|cryo proof test was under way|first cryo proof test was under way/i.test(raw)) {
      return V + " began cryo testing at Massey's.";
    }
    if (/lifted onto the (?:booster )?cryo stand/i.test(raw)) {
      const place = ((raw.match(/at\s+(Mega\s*Bay\s*[12])/i) || [])[1] || "").replace(/mega\s*bay/i, "Mega Bay");
      return place ? V + " lifted onto the cryo stand at " + place + "." : V + " lifted onto the cryo stand.";
    }
    if (/Due to receive all six Raptor/i.test(raw)) {
      const place = (raw.match(/at\s+(.+?)\.?$/) || [])[1];
      return place ? V + " is due to receive all six Raptors at " + place + "." : V + " is due to receive all six Raptors.";
    }
    if (/^A visit to Massey's/i.test(raw)) return V + " is at Massey's.";
    return raw;
  }

  // 10. Status and placeholder lines are never history rows (5 Dec, Tusk: "Static fires: In progress (4 Dec)" showed as an
  //     Earlier-updates row on Static fires · Ship 43). check-road statusLine() writes "<Box name>: <label> (<day>)" entries
  //     (kind "status") as push link targets; the Road cards never show them, nor a placeholder ("Nothing reported yet").
  const STATUS_LINE_RE = /^\s*[A-Z][A-Za-z0-9 '’-]{1,30}:\s*(?:not yet|in progress|complete|completed|installed|confirmed|expected|pending|done)(?:\s*\([^)]{1,24}\))?\s*\.?\s*$/i;
  const PLACEHOLDER_RE = /^\s*(?:nothing reported yet|nothing yet|no updates? yet|no news yet|date to be confirmed|no (?:official )?flight \d+ (?:licen[cs]e|date) yet|tb[ac]|n\/a|[—–-])\s*\.?\s*$/i;
  function isStatusOrPlaceholder(h) {
    if (!h) return false;
    if (h.kind === "status" || h.kind === "check") return true;
    return [h.text, h.card_text, h.x_text].some((t) => typeof t === "string" && t.trim() && (STATUS_LINE_RE.test(t) || PLACEHOLDER_RE.test(t)));
  }
  // 11. A box's summary line stays about that box (5 Dec, Tusk: Cryo tests read "TFRs issued at Starbase."). A TFR / road
  //     closure notice is static-fire or launch build-up, never the Cryo summary. Callers keep the old line when false.
  const TFR_RE = /\bTFRs?\b|\btemporary flight restrictions?\b/i;
  function latestAllowed(boxId, text) {
    if (!text) return false;
    if (boxId === "cryo" && TFR_RE.test(String(text))) return false;
    if (/(?:\u2026|\.{3})\s*$/.test(String(text))) return false; // 8 Dec (fix 5): a cut-off line (trailing ellipsis) is never stored as a box line
    // 7 Dec (S43 recap fix): a test box's summary is the test's outcome, never a trip. A location-only move ("Ship 43 heads back
    // to production site.") or a return / rollback ("expected to roll back", "rolled back to the production site") is kept
    // as a row and a notification, never the box's status line. Read lazily: isLocationOnly is declared further down.
    if (["cryo", "static"].includes(boxId) && (isLocationOnly(text, false) || RETURN_RE.test(String(text)))) return false;
    return true;
  }
  const RETURN_RE = /\b(?:heads?|headed|heading|going|went|is|was) back\b|\breturn(?:s|ed|ing)? (?:to|from)\b|\broll(?:s|ed|ing)? back\b|\b(?:expected|due|set|about) to roll back\b/i;

  // 6 Dec (Tusk): a headline whose date line is "From <date>" never repeats that date as "from / on <date>" in its text.
  // 6 Dec (later, Tusk VERIFY.md fix-forward 3): "under way since 30 Oct" is the wording that was live and is NOT in the agreed
  // list, so "since <date>" stays ("From 30 Oct | Engine installation under way since 30 Oct.").
  function noRepeatFromDate(label, text) {
    const t = String(text || "");
    const m = String(label || "").match(/(?:^|·\s*)From\s+(\d{1,2}\s+[A-Z][a-z]{2})\b/);
    if (!m || !t) return t;
    const d = m[1].replace(/\s+/, "\\s+");
    const re = new RegExp("\\s*(?:,\\s*)?(?:\\(\\s*)?\\b(?:from|on)\\s+" + d + "\\b(?:\\s*\\))?", "i");
    const out = t.replace(re, "").replace(/\s+([.,;!?])/g, "$1").trim();
    return out || t;
  }

  // F (6 Dec, Bernardo via Tusk, every Road card): plain words, no jargon. Display only; the stored text is untouched.
  // Abbreviations become words, "STATIC FIRE:"-style shouting prefixes go, test-site nicknames read naturally.
  const PLAIN_SUBS = [
    [/^\s*(?:STATIC FIRE|CRYO(?: TEST)?|ROLLOUT|UPDATE|BREAKING|NEW)\s*[:!-]+\s*/i, ""],
    [/\bTFRs\b/g, "airspace closures"], [/\bTFR\b/g, "airspace closure"],
    [/\bWDRs?\b/g, "fuelling rehearsal"], [/\bwet dress rehearsal\b/gi, "fuelling rehearsal"],
    [/\bSFs\b/g, "static fires"], [/\bSF\b/g, "static fire"],
    [/\bOLM\b/g, "launch mount"], [/\bOLP\b/g, "launch pad"], [/\bQD arm\b/gi, "fuelling arm"], [/\bQD\b/g, "fuelling arm"],
    [/\bGSE\b/g, "ground equipment"], [/\bLOX\b/g, "liquid oxygen"], [/\bCH4\b/g, "methane"],
    [/\bspin[- ]prime\b/gi, "engine spin-up test"], [/\bprop(?:ellant)? load(?:ing)?\b/gi, "fuelling"],
    [/\bdetank(?:ed|ing)?\b/gi, (m) => /ing$/i.test(m) ? "draining the propellant" : /ed$/i.test(m) ? "drained of propellant" : "drain the propellant"],
    [/\b(?:the )?Massey(?:'s)? outpost\b/gi, "Massey's"], [/\bMassey\b(?!['’]s)/g, "Massey's"], [/\bMegabay[- ]?(\d)\b/gi, "Mega Bay $1"],
    [/\bsingle engine\b/gi, "single-engine"], [/\bstatic fire test\b/gi, "static fire"],
  ];
  function plainWords(text, opts) {
    const original = String(text == null ? "" : text);
    let t = original;
    if (!t) return t;
    for (const [re, to] of PLAIN_SUBS) t = t.replace(re, to);
    t = stripBrackets(t, opts); // 6 Dec (Bernardo): no brackets in any card text (7 Dec: a date-only one keeps its day when the date field lacks it)
    t = t.replace(/\s{2,}/g, " ").trim();
    t = t ? t[0].toUpperCase() + t.slice(1) : t;
    // Doubled trailing "!!" is tidied when it is our wording (we rewrote the line, or we introduced the bangs).
    // A verbatim source quote that already ended with "!!" is left as it is.
    if (/!{2,}\s*$/.test(t)) {
      const stem = (x) => x.replace(/!+\s*$/, "").trim();
      if (stem(t) !== stem(original) || !/!{2,}\s*$/.test(original)) t = t.replace(/!{2,}\s*$/, ".");
    }
    return t;
  }

  // 6 Dec (Tusk VERIFY.md fix-forward 5, Bernardo: plain words a non-expert understands): extra swaps for PAST-FLIGHT / Flight Log
  // text and the Updates feed ONLY (RoadFlightLog output, past-flight Road boxes, buildFeed news posts). Never the upcoming Road
  // card wording (plainWords above is the only table the Road cards use). Display only; stored text untouched.
  const testTank = (m, n, d) => `Ship ${n}'s test tank${d === "1" ? "" : " " + d}`;
  const LOG_SUBS = [
    [/\bNSF\b/g, "NASASpaceflight"],
    [/\bSpaceX has not stated a result\b/g, "SpaceX has not said what the result was"],
    [/\bthe production site\b/g, "the Starbase build site"],
    [/\bPad (\d)(?:'s)? deluge system part-testing completed\b/gi, "Pad $1's water-spray system, which protects the launch mount, was partly tested"],
    [/\bdeluge system\b/gi, "water-spray system"], [/\bpart-testing\b/gi, "partial testing"],
    [/\bKSC\b/g, "Kennedy Space Center"],
    [/\b[Tt]est tank (?:S|Ship |Starship )(\d{2,3})\.(\d)\b/g, (m, n, d) => testTank(m, n, d)],
    [/\b(?:S|Starship )(\d{2,3})\.(\d)\b/g, (m, n, d) => testTank(m, n, d)],
    [/\bHwy ?4\b/gi, "Highway 4"],
  ];
  function plainWordsLog(text, opts) {
    let t = String(text == null ? "" : text);
    if (!t) return t;
    for (const [re, to] of LOG_SUBS) t = t.replace(re, to);
    return plainWords(t, opts);
  }


  // ── 6 Dec (Bernardo, 19:27–19:31 UK): ONE classification per update, stored as `display` ─────────────────────────────
  //   card         a status milestone: easy-to-read progress that stays on its category card
  //                (cryo start/done, static fire, rollout to the launch site, stacked/destacked, positioned horizontally,
  //                transport or shipping, Raptors installed, lifts, catches, FAA / launch date …)
  //   notify_only  a location-only move ("headed to X", "left X", "is at X", "rolled to a site"): kept in the data and as a
  //                notification, never a card row. TAG ONLY: nothing about what is sent changes (push-policy / push-gate untouched)
  //   history_only a duplicate of a card row (same vehicle + same claim): kept in the data, never a second row
  // Display only; stored text is never edited here. Brackets never reach a card (stripBrackets).
  const VEH_RE = /\b(?:(?:super heavy\s+)?booster|ship|starship|[BS])\s?-?\d{1,3}\b/i;
  const MOTION_RE = /\b(?:head(?:ed|ing|s)|left|leaves?|leaving|(?:is|are|was|were) (?:now )?(?:at|in|inside|outside)|moved?|moving|enter(?:ed|ing|s)|together (?:at|in)|arriv(?:ed|es|ing)|return(?:ed|s|ing)|roll(?:ed|ing|s)?|went|goes|back (?:at|in|to|inside)|towed|relocated|transferred|taken (?:to|back)|spotted (?:at|in|outside))\b/i;
  const MILESTONE_RE = /\b(?:cryo\w*|proof tests?|static[- ]?fir\w*|raptors?|engines? (?:installed|fitted)|(?:de|un)?stack\w*|horizontal\w*|transport\w*|shipp\w*|rolled out to (?:the )?(?:launch|pad|lc)|rolled back|launch (?:site|mount)|lifted|lifts?|caught|catch|chopsticks?|fired|ignit\w*|complet\w*|began|started|licen[cs]e|approved|net\b|tested|testing|passed|failed|splash\w*|stacked)\b/i;
  const stripPurpose = (t) => String(t || "").replace(/\s+(?:for|ahead of|before|in preparation for|prior to|to (?:prepare|begin|start|undergo|conduct))\b[^.]*\.?\s*$/i, "");
  // 8 Dec (Bernardo yes, B23 audit fix 5: "Keep moves off the Static fires card"): a prep / location move ("placed on a transport ringwall
  // or stand", "departed MB1", "staged in the Ring Yard", "out of MB1") is notify_only: a display tag only. It never opens a Static round,
  // never becomes a box status line and never flips a "From" label into "Round N". Nothing about what is sent changes.
  const PREP_LOCATION_RE = /\b(?:placed|set|put|lifted|sit(?:s|ting)?|stored|parked|stationed|staged|stag(?:es|ing)|departed|departs|depart)\b[^.]{0,70}\b(?:ring ?wall|ring yard|transport (?:stand|ringwall)|booster transport|stand|MB-?1|mega ?bay ?1|megabay ?1|production site)\b|\b(?:departed|departs)\s+(?:MB-?\d|mega ?bay ?\d|megabay ?\d|the (?:mega ?bay|production site))|\bstaged in the ring yard\b|\bout of (?:MB-?\d|mega ?bay ?\d|megabay ?\d)\b/i;
  // 8 Dec (Bernardo yes, B23 audit fix 6: "Show only real pad rollouts on cards"): only a real roll to a pad or the launch site ("Booster 23
  // rolled out to Pad 2.", "rolling to the launch site") is a rollout milestone card row. A move between buildings (Gigabay, Mega Bay, Ring
  // Yard, MB1) is notify_only, a display tag only, and is never worded "rolled out" (wordMove).
  const ROLL_TO_PAD_RE = /\broll(?:ed|ing|s)?(?: out)?(?: back)? to (?:the )?(?:launch (?:site|pad|mount)|pad ?\d?|lc-?\d+\w*)\b/i;
  const BUILDING_MOVE_RE = /\b(?:giga ?bay|mega ?bay ?\d?|megabay ?\d?|mb-?\d|ring yard|high ?bay|mid ?bay|production site|build site)\b/i;
  const isBuildingMove = (t) => BUILDING_MOVE_RE.test(String(t || "")) && !ROLL_TO_PAD_RE.test(String(t || ""));
  const wordMove = (line, source) => (isBuildingMove(source || line) ? String(line || "").replace(/\brolled out (?=of\b)/gi, "moved out ").replace(/\brolled out (?=(?:to|into|from)\b)/gi, "moved ").replace(/\brolled out\b/gi, "moved").replace(/\brolls out (?=(?:to|into|from)\b)/gi, "moves ").replace(/\brolls out\b/gi, "moves").replace(/\brolling out\b/gi, "moving") : String(line || ""));
  // 8 Dec (Bernardo, B23 audit fix 8: "Road closures seems more like a notification only update"): a road closure / delay naming a vehicle is
  // notify_only (a display tag only): no card row, no Static round. Its push text is one short sentence (closure-line.js).
  const ROAD_CLOSURE_RE = /\broad (?:closure|delay|closed)s?\b[^.]{0,80}\b(?:production to pad|production (?:site )?to (?:the )?pad|to (?:the )?(?:launch|pad)|pad)\b|\b(?:production to pad|production (?:site )?to (?:the )?pad)\b[^.]{0,60}\broad (?:closure|delay)|\broad (?:closure|delay)s?\b[^.]{0,60}\b(?:for|ahead of)\b[^.]{0,40}\b(?:booster|ship|b\d{2}|s\d{2})/i;
  const isRoadClosureFor = (t) => ROAD_CLOSURE_RE.test(String(t || "")) && VEH_RE.test(String(t || "")) && !/\b(?:rolled|arrived|reached)\b[^.]{0,30}\b(?:pad|launch site)\b/i.test(String(t || "")) && !/\b(?:fired|ignit\w*|static[- ]?fire (?:complet\w*|conduct\w*))\b/i.test(String(t || ""));
  function isLocationOnly(text, inVehicleCard) { // inVehicleCard: the row sits on a vehicle's own card, so it need not repeat the vehicle's name
    const t0 = String(text || "").trim();
    if (t0 && isRoadClosureFor(t0)) return true; // fix 8: a road closure tied to a named vehicle is notify_only
    if (!t0 || (!inVehicleCard && !VEH_RE.test(t0.slice(0, 40)))) return false;      // starts with a vehicle (pad work and posts about no vehicle are never "location only")
    const t = stripPurpose(t0);
    if (PREP_LOCATION_RE.test(t) && !stateKindOf(t) && !/\b(?:static[- ]?fire (?:complet\w*|conduct\w*|test\w* complet\w*)|fired|ignit\w*|cryo\w*|complet\w*|spin[- ]?prime|began|started)\b/i.test(t)) return true; // fix 5
    if (!MOTION_RE.test(t)) return false;
    if (ROLL_TO_PAD_RE.test(t)) return false;                                           // a real roll to the pad / launch site is the rollout milestone
    return !MILESTONE_RE.test(t.replace(/\b(?:massey'?s?(?: exit)?|mega ?bay|pad ?\d|production|build site|cryo (?:station|stand)|launch (?:site|pad|mount))\b/gi, "X"));
  }
  // positioned horizontally / transport / rollback / destack: a vehicle STATE or milestone the official account words in plain text
  const STATE_KINDS = [
    ["horizontal", /\b(?:position(?:ed)?|laid|lay(?:ing)?|lifted|placed|rotated|tilted|moved|taken|put)\b[^.]{0,40}\bhorizontal\w*|\bhorizontal(?:ly)?\b/i],
    ["transport", /\b(?:transport|shipp(?:ed|ing)|ship(?:ped)?)\b[^.]{0,40}\b(?:to )?(?:florida|ksc|kennedy|lc-?39a|the cape|cape canaveral)\b|\btransport(?:ed|ing)? (?:to|from)\b/i],
    ["rollback", /\broll(?:ed|ing)? back\b/i],
    ["destack", /\b(?:de|un)stack\w*/i],
  ];
  const stateKindOf = (t) => { const s = String(t || ""); for (const [k, re] of STATE_KINDS) if (re.test(s)) return k; return null; };
  // 7 Dec: a DATE-ONLY parenthetical ("(13 Nov)", "(on 5 Dec, 16:15 UK)") keeps its information when that day is not already the
  // row's date field: it is written without brackets (" on 13 Nov"). When the date field already shows that day it is dropped.
  // Anything else in brackets ("(round 2)", "(StarshipGazer, 14 Nov)") is dropped. opts.date = the row's date field, if known.
  const DATE_PAREN = /\s*[(\[]\s*(?:on\s+)?(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:\s+(20\d\d))?(?:,?\s*(\d{1,2}:\d{2})(?:\s*UK)?)?\s*[)\]]/gi;
  function dateInField(day, mon, field) {
    const f = String(field || "");
    if (!f) return false;
    return new RegExp("\\b" + mon.slice(0, 3), "i").test(f) && (new RegExp("(?:^|\\D)" + Number(day) + "(?:\\D|$)").test(f));
  }
  function stripBrackets(text, opts) {
    let t = String(text == null ? "" : text);
    if (!/[()\[\]]/.test(t)) return t;
    t = t.replace(DATE_PAREN, (m, d, mon, y, hm) => (dateInField(d, mon, opts && opts.date) ? "" : ` on ${Number(d)} ${mon[0].toUpperCase()}${mon.slice(1, 3).toLowerCase()}${y ? " " + y : ""}${hm ? " at " + hm + " UK" : ""}`));
    for (let i = 0; i < 4 && /[(\[][^()\[\]]*[)\]]/.test(t); i++) t = t.replace(/\s*[(\[][^()\[\]]*[)\]]/g, "");
    t = t.replace(/[()\[\]]/g, "").replace(/\s{2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim();
    return t;
  }
  const stripLeadId = (u) => String((u && (u.vehicle || u.hardware || u.vehicleId)) || "");
  // classify one update: an explicit stored `display` wins; official state posts (official_state) are always cards
  function classify(u, opts) {
    if (u && typeof u === "object" && ["card", "notify_only", "history_only"].includes(u.display)) return u.display;
    if (u && typeof u === "object" && u.official_state) return "card";
    const t = typeof u === "string" ? u : textOf(u);
    return isLocationOnly(t, opts && opts.vehicle) ? "notify_only" : "card";
  }
  // tag a list of one vehicle's updates (registry events or Road entries): classify each, then mark later same-claim card
  // rows as history_only (the earliest report stays). Returns the number of tags changed. Never edits text.
  function tagDisplay(list) {
    let n = 0; const seen = new Map();
    const arr = (list || []).filter((u) => u && typeof u === "object").slice().sort((a, b) => (Date.parse(a.at || "") || 0) - (Date.parse(b.at || "") || 0));
    for (const u of arr) {
      if (u.display_locked === true && ["card", "notify_only", "history_only"].includes(u.display)) continue; // 8 Dec: a display set on purpose (backfilled history, a corrected row) is not re-derived from the text each run
      let d = classify({ ...u, display: undefined });
      if (d === "card") { const k = `${stripLeadId(u)}|${normText(stripBrackets(textOf(u)))}`; if (normText(textOf(u)) && seen.has(k)) d = "history_only"; else seen.set(k, true); }
      if (u.display !== d) { u.display = d; n++; }
    }
    return n;
  }
  // 8 Dec (D9 confirmed-roll step, Bernardo approved 12:38 UK): a confirmed rollout of a vehicle to a launch pad (registry event type "rollout", shown on cards,
  // from SpaceX or a trusted tier-1/2 X source) leads the Static fires card: "<Vehicle> rolled out to Pad N for its static fire." Never from building moves (fix 6).
  const CR_BUILDING = /\b(?:giga ?bay|mega ?bay ?\d?|megabay ?\d?|mb-?\d|ring yard|high ?bay|mid ?bay|production site|build site|port of)\b/i;
  const CR_NOT_SF = /\b(?:chopsticks?|catch|stack\w*|launch rehearsal|wet dress|WDR)\b/i;
  const CR_TRUSTED = /^@?(?:SpaceX|NASASpaceflight|LabPadre|RGVaerialphotos|TrackingTheSB|StarshipGazer|StarbaseSurfer|Blobifie|StarbaseInfos|VickiCocks15|Flight2Starship)$/i;
  const CR_FUTURE_ROLL = /\b(?:prepar(?:ing|es|ed)|schedul(?:ed|e)|expect(?:ed|s)|due|set|about|getting ready|ready|going|plan(?:s|ning)?|slated|to be)\s+to\s+(?:roll|head|move)\b|\bwill\s+(?:roll|head|move)\b|\bto\s+roll(?:\s+out)?\s+to\b/i;
  function crPad(e) {
    const m = /\bPad ?(\d)\b/i.exec(String(e.place || "")) || /\bPad ?(\d)\b/i.exec(String(e.text || ""));
    if (m) return `Pad ${m[1]}`;
    if (/\b(?:LC-?)?39A\b/i.test(`${e.place || ""} ${e.text || ""}`)) return "Pad 39A";
    return null;
  }
  function isConfirmedPadRoll(e) {
    if (!e || e.type !== "rollout" || e.backfill || e.display !== "card") return false;
    const tier = e.tier != null && e.tier !== "" && Number.isFinite(Number(e.tier)) ? Number(e.tier) : (CR_TRUSTED.test(String(e.src || "")) ? 2 : 3);
    if (tier > 2) return false;
    const t = String(e.text || "");
    if (CR_BUILDING.test(t) || CR_NOT_SF.test(t) || /\broll(?:ed|ing)? back\b/i.test(t)) return false;
    // 8 Dec (Tusk live check of c46fd2f): the registry rewrites the text ("rolled out"), so check the ORIGINAL source post text when it is stored (e.source_text):
    // a roll still ahead ("preparing to roll", "scheduled to roll", "to roll to", ...) is not a confirmed pad roll. A pending_roll flag also disqualifies.
    if (e.pending_roll === true) return false;
    const src = String(e.source_text || "");
    if (src && CR_FUTURE_ROLL.test(src)) return false;
    if (!src && CR_FUTURE_ROLL.test(t)) return false;
    return !!crPad(e) && Number.isFinite(Date.parse(e.at || ""));
  }
  function confirmedRoll(reg, v) {
    const evs = (((reg && reg.vehicles) || {})[v] || {}).events || [];
    return evs.filter(isConfirmedPadRoll).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] || null;
  }
  const crLeadText = (v, e) => `${v[0] === "S" ? "Ship" : "Booster"} ${v.slice(1)} rolled out to ${crPad(e)} for its static fire.`;
  const onCard = (u, opts) => classify(u, opts) === "card";
  // 7 Dec (S43 recap fix): the display class a NEW Cryo / Static row is stored with. A location-only move is notify_only; a
  // return or rollback (even a completed one: "Ship 43 rolled back to the production site after its static fire campaign")
  // is history_only: kept on the vehicle's history, never the test card's lead. null = no stored class (the render decides).
  function testBoxDisplay(boxId, text) {
    if (!["cryo", "static"].includes(boxId) || !text) return null;
    if (isLocationOnly(text, false)) return "notify_only";
    if (RETURN_RE.test(String(text))) return "history_only";
    return null;
  }
  const isReturnText = (t) => RETURN_RE.test(String(t || ""));

  return { padScoped, fixPadSummary, isOtherPad, condenseRows, claimKey, sourceRank, CLAIM_WIN, PENDING, MERGE_MS, MOVE_MERGE_MS, PHOTO_WIN, PHOTO_LEAD, TEST_BOXES, statusText, mergeStatus, stickyRoad, headlineEligible, unverified, fixMovePhase, isMoveText,
    direction, directionFlip, snowMs, photoIso, photoFits, rowUrl, actionKey, mergeRows,
    isOffCategoryMove, confirmedRoll, isConfirmedPadRoll, crLeadText, NONEVENT, PREP_ROW, tidyRows, mergeChopLift, newestPillForCard, pillHeadlineOk, pillDateSpan, lastRelevantCategoryRow, sameClaimText, shortStatusText, vehicleNameOf,
    isStatusOrPlaceholder, latestAllowed, noRepeatFromDate, plainWords, plainWordsLog, isLocationOnly, isRoadClosureFor, ROAD_CLOSURE_RE, ROLL_TO_PAD_RE, BUILDING_MOVE_RE, isBuildingMove, wordMove, stateKindOf, STATE_KINDS, stripBrackets, classify, tagDisplay, onCard, testBoxDisplay, isReturnText, LOG_SUBS, PLAIN_SUBS, STATUS_LINE_RE, PLACEHOLDER_RE, TFR_RE, sameClaim };
});
