/* ─────────────────────────────────────────────────────────────
   One shared send path for every push (Road, mission-update, news,
   status merges, Launch date, scheduled "Road to Flight N", flight-checker).
   Invariant: a push is sent ONLY if the exact same item (title, body,
   source link, timestamp) is already written somewhere the app shows it:
     where "road"    → road.categories[box].history entry (Road card + Updates feed)
     where "mission" → road.mission_updates[flight] line (Next flight card)
     where "feed"    → road.feed_items (Updates feed, tap-to-jump via ?feed=1&item=<id>)
   Every attempt (sent / blocked / not-sent-test) is logged to notifications.json.
   ───────────────────────────────────────────────────────────── */
const fs = require("fs");
const path = require("path");
const SITE = "https://8costinha8.github.io/starship-tracker/";
const LOG_KEEP = 500;
const FEED_KEEP = 40;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// UK (Europe/London) calendar day of an ISO time: "22 Oct"
const ukDay = (iso) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "numeric", timeZone: "Europe/London" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value])); return `${Number(p.day)} ${MON[p.month - 1]}`; };

// The visible copy of a push: what the app renders for it.
function visibleFor(road, n, fleet = null) {
  const v = n.visible || {};
  if (v.where === "fleet") return fleet ? require("./fleet.js").visibleFor(fleet, n) : null; // data/vehicles.json event (Page 2 Future vehicles)
  if (v.where === "road") {
    const c = (road.categories || []).find((x) => x.id === v.box);
    const h = c && (c.history || []).find((e) => e.id === v.id);
    return h && { title: h.push && h.push.title, body: (h.push && h.push.body) || h.log_text || h.x_text || h.text, url: h.push && h.push.url, at: h.push && h.push.at, unconfirmed: !!(h.push && h.push.unconfirmed) }; // push.body: only set for unconfirmed Road pushes (likely wording)
  }
  if (v.where === "mission") {
    const u = ((road.mission_updates || {})[v.flight] || []).find((x) => x.line === n.body);
    return u && { title: `Flight ${v.flight} update`, body: u.line, url: u.url, at: u.at };
  }
  if (v.where === "feed") {
    const f = (road.feed_items || []).find((x) => x.id === v.id);
    return f && { title: f.title, body: f.body, url: f.url, at: f.at };
  }
  return null;
}
// Why a push may not be sent ("" = it may).
function checkVisible(road, n, fleet = null) {
  for (const k of ["title", "body", "at"]) if (!n[k]) return `push has no ${k}`;
  if (!Number.isFinite(Date.parse(n.at))) return "push timestamp is not a real time";
  // Rollover handover push (Bernardo, 15 Nov): sent without a Road feed card.
  if ((n.visible || {}).where === "handover" && n.kind === "notice") return "";
  const vis = visibleFor(road, n, fleet);
  if (!vis) return `no visible entry (${JSON.stringify(n.visible || null)})`;
  for (const k of ["title", "body", "url", "at"]) if ((vis[k] || "") !== (n[k] || "")) return `visible ${k} differs: "${vis[k] || ""}" vs push "${n[k] || ""}"`;
  return "";
}

// Adds a push to the Updates feed (news, scheduled notices, flight-checker pushes). Returns the push with its visible pointer.
// App text never names public data sources (credit stays in the @handle label). Idempotent.
const SOURCE_NAMES = /\s*(?:[·•|—–-]\s*|,?\s*(?:per|via|according to)\s+)?\b(?:NSF|NASA ?Spaceflight(?:\.com)?|Spaceflight Now|SpaceNews|Teslarati|Launch Library(?: 2)?|LL2|Spaceflight News API)\b(?:\s*(?:reports?|says|said)\b)?/gi;
const cleanText = (s) => typeof s === "string" ? s.replace(/\((?:per |via )?(?:NSF|NASA ?Spaceflight)(?:, )?/gi, "(").replace(/\(\s*\)/g, "").replace(SOURCE_NAMES, "").replace(/\(\s*,\s*/g, "(").replace(/\s{2,}/g, " ").replace(/\s+([.,;:)])/g, "$1").trim() : s;
function addFeedItem(road, { title, body, url, at, kind, flight, source_text, event_at, hold_key, likely, statement }) {
  title = cleanText(title); body = cleanText(body);
  const id = `${kind || "news"}-${Date.parse(at).toString(36)}-${require("crypto").createHash("sha1").update(title + body).digest("hex").slice(0, 6)}`;
  const list = (road.feed_items = road.feed_items || []);
  if (!list.some((x) => x.id === id)) {
    const item = { id, kind: kind || "news", title, body, ...(url ? { url } : {}), at, date: ukDay(event_at && Number.isFinite(Date.parse(event_at)) ? event_at : at) }; // date = the day the source points to when it says "yesterday" (at stays the post time)
    if (statement) { item.statement = true; item.statement_key = statement.key; if (statement.lead) item.statement_lead = statement.lead; if (Number.isInteger(statement.flight)) item.statement_flight = statement.flight; } // fix 10: a forward statement: filed on its flight's Road card, never a NET
    if (likely) item.likely = true; // fix 9: an unconfirmed claim's feed entry exists (the push needs a visible copy) but is never rendered
    if (Number.isInteger(flight)) item.flight = flight;
    else if ((kind || "news") === "news") {
      const tag = require("./scope.js").feedFlight(road, body, source_text || "");
      if (Number.isInteger(tag.flight)) { item.flight = tag.flight; if (tag.other) item.later_flight = true; }
    } else item.flight = road.flight;
    list.unshift(item);
  }
  list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)); require("./compact.js").archiveOverflow(road, FEED_KEEP); // overflow is archived in road.feed_archive, not deleted
  return { title, body, url, at, link: `${SITE}?feed=1&item=${encodeURIComponent(id)}`, kind: kind || "news", visible: { where: "feed", id }, ...(hold_key ? { hold_key } : {}), ...(likely ? { likely } : {}), ...(statement ? { statement } : {}) }; // PREVIEW p16: the checker's hold key rides to sendPush (push-log row key)
}
// Stamps a Road entry with its push (title/link/source/time), so the entry and push are one item.
function stampRoadEntry(box, entry, n) {
  entry.push = { title: n.title, ...(n.url ? { url: n.url } : {}), at: n.at };
  if (n.unconfirmed && n.body) { entry.push.body = n.body; entry.push.unconfirmed = true; } // 8 Dec: an unconfirmed Road push carries its own likely wording; the card keeps its text
  return { ...n, visible: { where: "road", box: box.id, id: entry.id, ...(n.unconfirmed ? { unconfirmed: true } : {}) } };
}

function readLog(p) { try { const j = JSON.parse(fs.readFileSync(p, "utf8")); return Array.isArray(j.pushes) ? j : { pushes: [] }; } catch { return { pushes: [] }; } }
function writeLog(p, rows) {
  rows = rows.filter((r) => !r._written);
  if (!rows.length) return;
  const j = readLog(p); j.pushes.push(...rows); j.pushes = j.pushes.slice(-LOG_KEEP);
  fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
}

/* sendPush: the only function allowed to call the real sender.
   road = the road.json that is ALREADY saved/committed (read it back from disk in live runs). */
/* gate (optional, push-gate.js): { state, seenPosts, refetch(url), rewrite(n, editedText) → n with the card updated,
   mediaOnly(n) } — hold / staleness / corrections / big news / re-read before send. shadow: log "would push", send nothing. */
async function sendPush(n, { road, send, save = true, logRows, log = console.log, now = Date.now, history = [], policy = true, gate = null, shadow = null, guards = true, onRow = null, fleet = null }) {
  const allHist = [...(history || []), ...(logRows || [])];
  let g = null;
  if (gate && policy) {
    g = await require("./push-gate.js").evaluate(n, { history: allHist, state: gate.state || {}, now: now(), seenPosts: gate.seenPosts || [], vehicles: (road && road.vehicles) || [], flight: road && road.flight, refetch: gate.refetch || null });
    if (g.action === "hold") { log(`(held) "${n.title}" — ${g.reason}`); return { title: n.title, body: n.body, verdict: `held: ${g.reason}`, held: true }; } // not logged: decided on a later run
    if (g.action === "drop" || g.action === "media_only") {
      if (g.action === "media_only" && gate.mediaOnly) { try { await gate.mediaOnly(n); } catch {} }
      const row = { title: n.title, body: n.body, link: n.link || "", url: n.url || "", at: n.at || "", sent_at: new Date(now()).toISOString(), where: (n.visible || {}).where || "", verdict: `silent: ${g.action === "media_only" ? "media-only update of a known event" : "stale"} — ${g.reason}`, stale: true };
      log(`(stale, no push) "${n.title}" — ${g.reason}`); if (logRows) logRows.push(row); return row;
    }
    if (g.edited && gate.rewrite) { n = (await gate.rewrite(g.n, g.n.source_text)) || n; log(`source post edited before send → card + push now say: ${n.body}`); }
    else n = g.n;
  }
  if (shadow === null) shadow = require("./push-gate.js").shadowOn({ now: now() });
  const why = checkVisible(road, n, fleet);
  const row = { title: n.title, body: n.body, link: n.link || "", url: n.url || "", at: n.at || "", sent_at: new Date(now()).toISOString(), where: (n.visible || {}).where || "", verdict: "" };
  // shared policy for every feed: dedupe (vehicle + event type + UK day), milestones push, minor updates silent unless 24h quiet
  const pol = n.statement && policy && !why ? require("./statements.js").decide(n, allHist) : n.likely && policy && !why ? require("./likely-claim.js").decide({ ...n, date: ukDay(n.at) }, allHist, { now: now() }) : policy && !why ? require("./push-policy.js").decide(n, allHist, { now: now(), vehicles: (road && road.vehicles) || [], big: !!(g && g.big), flight: road && road.flight, live: !!(road && road.mission_alerts && road.mission_alerts.liftoff_actual), liftoffAt: require("./push-policy.js").recordedLiftoff(road, now()) }) : null; // W1: losses count from the recorded liftoff, not only the liftoff push
  if (g) row.gate = g.reason;
  if (pol) row.key = pol.cls.key;
  if (n.likely) { row.likely = true; row.claim_key = n.likely.claimKey; }
  if (n.statement) row.statement_key = n.statement.key;
  if (n.fleet_key) row.fleet_key = n.fleet_key; // one push per vehicle + milestone (fleet.js), any flight
  // push-guards.js (batch 1 / P1): idempotency, recap, cross-flight, plan claim, night. Only ever turns a push into in-app-only.
  const guard = guards && policy && !why ? require("./push-guards.js").evaluate(n, { history: allHist, now: now(), road, sourceText: n.source_text || (g && g.n && g.n.source_text) || "" }) : null;
  if (guard && guard.would) row.guard = `${guard.rule}${guard.action === "silent" ? "" : " (warn)"}: ${guard.reason}`;
  if (guard && guard.action === "silent") { row.verdict = `silent: guard ${guard.rule} — ${guard.reason}`; log(`(silent, guard ${guard.rule}) "${n.title}" — ${guard.reason}`); }
  else if (pol && !pol.push) { row.verdict = `silent: ${pol.reason}`; log(`(silent, in-app only) "${n.title}" — ${pol.reason}`); }
  else if (why) { row.verdict = `blocked: ${why}`; log(`PUSH BLOCKED "${n.title}" — ${why}`); }
  else if (shadow) { row.verdict = "shadow: would push"; log(`(shadow mode, not sent) push: ${n.title} — ${n.body}`); }
  else if (!save) { row.verdict = "not sent (test mode)"; log(`(not sent) push: ${n.title} — ${n.body}`); }
  else {
    try { const d = await send(n); row.verdict = "sent"; if (d && typeof d === "object" && Number.isFinite(d.success)) row.delivery = { tokens: d.tokens, success: d.success, failure: d.failure, removed: d.removed || 0, ...(d.failed_codes ? { failed_codes: d.failed_codes } : {}) }; } catch (e) { row.verdict = `failed: ${e.message}`; log(`push failed "${n.title}": ${e.message}`); }
  }
  if (logRows) logRows.push(row);
  // write-through: the row is on disk right after its send (a crash before the end-of-run log write can no longer lose it)
  if (onRow) { try { onRow(row); } catch (e) { log(`push log write-through failed: ${e.message}`); } }
  return row;
}
// Append ONE row to the push log now. Marks it so the end-of-run writeLog does not add it twice.
function appendLogRow(p, row) { if (row._written) return; const { _written, ...clean } = row; writeLog(p, [clean]); row._written = true; }

// Pushes handed over by check-flights.js (same job): runner temp file, read once by check-road.js.
const QUEUE = () => path.join(process.env.RUNNER_TEMP || require("os").tmpdir(), "starship-push-queue.json");
function queuePush(n, file = QUEUE()) { let q = []; try { q = JSON.parse(fs.readFileSync(file, "utf8")); } catch {} q.push(n); fs.writeFileSync(file, JSON.stringify(q)); }
function takeQueue(file = QUEUE()) { try { const q = JSON.parse(fs.readFileSync(file, "utf8")); fs.unlinkSync(file); return Array.isArray(q) ? q : []; } catch { return []; } }

module.exports = { appendLogRow, cleanText, queuePush, takeQueue, sendPush, checkVisible, visibleFor, addFeedItem, stampRoadEntry, writeLog, readLog, ukDay, SITE, FEED_KEEP };
