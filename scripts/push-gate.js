/* Push gate (accuracy layer in front of push-policy; used by sendPush and the X-first card step).
   A. Hold: a push waits until a SECOND trusted source (different account) reports the same vehicle + event,
      or HOLD_RUNS checker runs (15 min each) have passed. SpaceX / Elon posts and corrections of an earlier MILESTONE
      push never wait; a post contradicting an earlier MINOR push is held like any other (p19, Scripto 18:13 UK).
      Right before a held push is sent, the source post is re-read (refetch); if it was edited, the card and the push
      take the edited text (an edit is never reported as "minor").
   B. Staleness: a recap ("Starship Update", "recap", weekly round-up…) or a post about a milestone that already
      PUSHED on an earlier UK day (same vehicle + event, no "second/another/new" wording) never pushes and never
      makes a new card. If it carries media it is a media-only update: the existing card may take the better
      picture via the media cascade (tier climb), keeping its date and wording.
   C. Big news: SpaceX / Elon posts about Flight N milestones skip the 6h minor-update quiet window (push-policy MINOR_QUIET_MS) (dedupe and staleness still apply).
   D. Corrections: a trusted post that contradicts a MILESTONE push already SENT (same vehicle, within CORRECTION_H,
      the location changed launch site ↔ production site / Megabay) takes the immediate path: pushes as "Correction"
      (big) and updates the card. A post contradicting an earlier MINOR push is not a milestone: it is held, re-read and
      corroborated as in A, and sends with its own title (never "Correction"). A prior row that is missing or can't be
      classified as a milestone fails closed onto that hold path.
   Shadow mode: push-shadow.json { "until": ISO } in the repo root (or PUSH_SHADOW=1) → sendPush logs
   "shadow: would push" rows to notifications.json and sends nothing. No workflow change needed. */
const fs = require("fs"), path = require("path");
const pp = require("./push-policy.js");
const HOLD_RUNS = 1, RUN_MS = 15 * 60000, CORROBORATE_H = 6, CORRECTION_H = 3;
const OFFICIAL = new Set(["spacex", "spacexstarship", "starbase", "elonmusk"]);
const TRUSTED = new Set(["nasaspaceflight", "labpadre", "rgvaerialphotos", "starbasesurfer", "csi_starbase", "blobifie", "trackingthesb", "starshipgazer", "efraser77", "nicans", "zackgolden_", "starship_spring", ...OFFICIAL]);
const RECAP = /\b(starship update|recap|round-?up|week in review|weekly|this week at starbase|max evans|static fire galore|is flight nearly here)\b/i;
const BIG = /\b(flight \d+|catch\w*|launch\w*|lift ?off|static fire|wet dress|wdr|stack\w*|licen[cs]e|net)\b/i; // a Flight N milestone in a SpaceX / Elon post
const NEW_TEST = /\b(another|second|third|again|repeat\w*|re-?test\w*|additional|new)\b/i;
const LAUNCH_SITE = /\b(launch site|pad \d|pad-\d|launch pad|olm|orbital launch)\b/i;
const PROD_SITE = /\b(production site|mega ?bay|build site|high bay|sanchez|massey'?s?)\b/i;
const lc = (s) => String(s || "").toLowerCase();
const handleOf = (n) => lc(n.author || (String(n.url || "").match(/x\.com\/([^/]+)\/status/i) || [])[1] || (n.src || "").replace(/^@|^X @/g, ""));
const isOfficial = (n) => OFFICIAL.has(handleOf(n));
const ms = (iso) => Date.parse(iso || "");
const textOf = (n) => `${n.body || ""} ${n.source_text || ""}`;

function shadowOn({ root = path.join(__dirname, ".."), env = process.env, now = Date.now() } = {}) {
  if (env.PUSH_SHADOW === "0") return false; // explicit off (offline tests pin this so a live push-shadow.json does not change them)
  if (env.PUSH_SHADOW === "1") return true;
  try { const j = JSON.parse(fs.readFileSync(path.join(root, "push-shadow.json"), "utf8")); return !!j && ms(j.until) > now; } catch { return false; }
}
// a recap / source text that only summarises earlier events
// Batch 1 (22 Nov audit): also recap WORDING in the push body or the source ("last week", "their first Starship", "highlights", "relive" …), for official accounts too.
const isRecap = (n) => RECAP.test(`${n.source_text || ""} ${n.title_src || ""}`) || pp.RECAP_LEX.test(`${n.body || ""} ${n.source_text || ""} ${n.title_src || ""}`) || /youtube\.com|youtu\.be/.test(n.url || "") && RECAP.test(n.source_text || "");
const OUTCOME_EVENTS = new Set(["flight_results", "catch", "launch"]);
// an outcome claim ("splashed down", "caught", "launched") that names only an OLDER flight is a recap of it, whoever posts it
const olderFlightOutcome = (cls, n, flight) => { if (!Number.isInteger(flight) || !OUTCOME_EVENTS.has(cls.type)) return null; const nums = pp.FLIGHT_NUMS(textOf(n)); return nums.length && !nums.includes(flight) && Math.max(...nums) < flight ? Math.max(...nums) : null; };
// B. stale: milestone already pushed on an earlier UK day (sent rows; for static fires also earlier-day 'silent: duplicate' rows; a silent backfill only blocks its own day)
function staleCheck(n, history, { vehicles = [], flight = undefined } = {}) {
  const cls = pp.classify(n, { vehicles, flight });
  const recap = isRecap(n);
  const older = olderFlightOutcome(cls, n, flight);
  if (older) return { stale: true, reason: `recap of Flight ${older} (a finished flight; current is ${flight})`, cls };
  if (!cls.milestone) return recap ? { stale: true, reason: "recap (summary of earlier news)", cls } : { stale: false, cls };
  // static fires (static-fire-dedupe, LOCAL CANDIDATE): stale only if an earlier-day ALERT covered the same firing variant; a different
  // firing (single → six-engine) on a later day is news. A generic / unresolved ("any") static fire keeps the old rule (any earlier day).
  const sf = cls.type === "static_fire" ? pp.resolveStaticFire(n, cls, history, { vehicles }) : null;
  if (sf) cls.date = sf.day;
  // E3b (Tusk HOLD, Scripto 18:21 UK): for static fires an earlier-day row silenced as "silent: duplicate" is a KNOWN firing too (live 5 Dec
  // 16:15 six-engine row), so a later recap of it is stale. Never dedupe_only back-fill rows (they would break the real S42 28 Oct alert).
  const known = (r) => r.verdict === "sent" || (cls.type === "static_fire" && r.dedupe_only !== true && /^silent: duplicate\b/.test(r.verdict || ""));
  const earlier = (history || []).filter((r) => r && !r.retracted && known(r)).reverse().map((r) => ({ r, c: r.key ? { key: r.key } : pp.classify(r, { vehicles, flight }) })) // 8 Dec (Bernardo yes, B23 audit fix 1): a stored row with no key is re-keyed with the CURRENT flight context, as push-policy does, so B22's 25 Oct firing is never read as B23's
    .find(({ r, c }) => { const [v, t, d] = String(c.key).split("|"); if (!(v === cls.vehicle && t === cls.type && d !== cls.date && ms(r.sent_at || r.at) < ms(n.at || n.sent_at) + 3600000)) return false;
      if (sf && sf.bareFull) return false; // R5 (Scripto 18:06 UK): a bare full duration is that event day's multi firing — never stale against a previous day's firing
      if (!sf || sf.variants.includes("any")) return true; const row = pp.sfRow(r, vehicles); return !!row && sf.variants.every((x) => pp.sfCovers(row, x)); });
  if (earlier && !NEW_TEST.test(n.body || "")) return { stale: true, reason: `already pushed ${earlier.c.key.split("|")[2]} (${cls.vehicle} ${cls.type})${recap ? " — recap" : ""}`, cls, media_only: !!n.has_media && !recap };
  if (recap) return { stale: true, reason: "recap of a known milestone", cls };
  return { stale: false, cls };
}
// A. corroboration: another trusted account reported the same vehicle + event within CORROBORATE_H
function corroborated(n, seenPosts, { vehicles = [] } = {}) {
  const cls = pp.classify(n, { vehicles }), me = handleOf(n);
  return (seenPosts || []).some((p) => { const h = handleOf(p); if (!TRUSTED.has(h) || h === me) return false; const c = pp.classify({ body: p.text || p.body, at: p.created_at || p.at }, { vehicles }); return c.vehicle === cls.vehicle && c.type === cls.type && Math.abs(ms(p.created_at || p.at) - ms(n.at)) <= CORROBORATE_H * 3600000; });
}
// D. correction: does this post contradict a push already sent? (location flip, same vehicle, close in time)
const where = (t) => (PROD_SITE.test(t) && /\b(back|return\w*|arriv\w*|rolled back)\b/i.test(t) ? "prod" : LAUNCH_SITE.test(t) ? "launch" : PROD_SITE.test(t) ? "prod" : null);
function correctionOf(n, history, { vehicles = [] } = {}) {
  const v = pp.vehicleOf(n.body, vehicles), w = where(n.body || ""); if (!w) return null;
  return (history || []).filter((r) => r && r.verdict === "sent" && !r.retracted && !/^Correction/.test(r.title || "")).reverse()
    .find((r) => pp.vehicleOf(r.body, vehicles) === v && Math.abs(ms(n.at) - ms(r.at)) <= CORRECTION_H * 3600000 && where(r.body || "") && where(r.body || "") !== w) || null;
}
/* evaluate one push. ctx: { history, state (state.pushGate), now, seenPosts, vehicles, refetch(url) → text|null }.
   Returns { action: send|hold|drop|media_only, n (possibly edited), reason, big, correction } */
async function evaluate(n, { history = [], state = {}, now = Date.now(), seenPosts = [], vehicles = [], refetch = null, flight = undefined } = {}) {
  const pend = (state.pending = state.pending || []);
  const key = n.url || n.body;
  // PREVIEW p19 (Scripto 18:13 UK): only a contradiction of an earlier MILESTONE push keeps the immediate correction path. A post
  // contradicting a MINOR push is not a milestone by itself: it is held, re-read, then corroborated like any other tracker post.
  const corr0 = correctionOf(n, history, { vehicles });
  const corr = corr0 && pp.classify(corr0, { vehicles }).milestone ? corr0 : null;
  // decided this run (correction / stale): leave the held list, or it is re-queued and re-logged every run (10 Nov loop)
  if (corr || staleCheck(n, history, { vehicles, flight }).stale) state.pending = pend.filter((x) => x.key !== key);
  if (corr) return { action: "send", n: { ...n, title: `Correction · ${n.title.replace(/^Correction · /, "")}` }, reason: `corrects "${corr.body}" (${corr.sent_at})`, correction: true, big: true };
  if (n.statement) return { action: "send", n, reason: "forward statement from Musk / SpaceX (fix 10)", statement: n.statement };
  const st = staleCheck(n, history, { vehicles, flight });
  if (st.stale) return { action: st.media_only ? "media_only" : "drop", n, reason: `stale: ${st.reason}` };
  if (n.likely) return { action: "send", n, reason: "likely wording: unconfirmed claim from a non-X source (fix 9)", likely: n.likely };
  const big = isOfficial(n) && (st.cls.milestone || BIG.test(`${n.body || ""} ${n.source_text || ""}`));
  if (n.kind === "notice" || n.where === "mission-scheduled" || isOfficial(n) || !/x\.com\//.test(n.url || "")) return { action: "send", n, reason: isOfficial(n) ? "official source" : "not an X tracker post", big };
  let p = pend.find((x) => x.key === key);
  // first-of-a-kind TEST milestone (cryo, static fire, engines, stacking, WDR…) from a trusted tracker, no earlier push of this vehicle + event on any day: no one-run wait
  if (TRUSTED.has(handleOf(n)) && (n.fleet_key || st.cls.milestone) && !p) {
    const kind = n.fleet_key || `${st.cls.vehicle}|${st.cls.type}`;
    const before = (history || []).some((r) => r && /^(sent|shadow)/.test(r.verdict || "") && !r.retracted && (r.fleet_key === kind || (!n.fleet_key && String(r.key || "").split("|").slice(0, 2).join("|") === kind)));
    // location claims (rollout / "heads to the launch site") keep the hold: the 29 Oct "launch site" post was edited to "production site" minutes later
    if (!before && /^[BS]\d{1,3}\|/.test(kind) && !/\|(?:rollout|transport)/.test(kind)) return { action: "send", n, reason: `first-of-a-kind milestone ${kind} from a trusted source (no hold)`, big };
  }
  const ok = corroborated(n, seenPosts, { vehicles });
  // a post already older than the hold (e.g. found late after an outage) does not wait again — it is still re-read below
  const waited = p ? now - ms(p.first) >= HOLD_RUNS * RUN_MS : now - ms(n.at) >= 2 * HOLD_RUNS * RUN_MS;
  if (!ok && !waited) { if (!p) pend.push({ key, first: new Date(now).toISOString(), n }); return { action: "hold", n, reason: `held for a second source or ${HOLD_RUNS} run(s)` }; }
  state.pending = pend.filter((x) => x.key !== key);
  // re-read the source right before sending: an edit replaces the text
  let out = n, edited = false;
  if (refetch) { try { const t = await refetch(n.url); if (t && n.source_text && t.trim() !== n.source_text.trim() && !require("./condense.js").sameText(t, n.source_text)) { edited = true; out = { ...n, source_text: t, edited_from: n.source_text }; } } catch {} }
  return { action: "send", n: out, edited, reason: ok ? "second trusted source agrees" : p ? `hold passed (${HOLD_RUNS} run)` : "post already older than the hold", big: big || edited };
}
module.exports = { evaluate, staleCheck, corroborated, correctionOf, isRecap, isOfficial, shadowOn, where, HOLD_RUNS, RUN_MS, RECAP };
